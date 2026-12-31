'use strict';

const { spawn } = require('child_process');
const { windowsSpeechFiles, resolvePowerShellExecutable, speechEnvironment } = require('./local-process');

const MAX_FRAME = 128 * 1024;
const MAX_PENDING = 8;
const MAX_REQUESTS = 128;
const IDLE_MS = 30000;
const MAX_TIMEOUT_MS = 120000;
const MAX_ORPHANS = 2; // One stalled worker and one stalled fallback.

// A successful kill is not proof of exit. Bound the wait and release our own
// pipe handles even when the OS never delivers close.
function killSpeechProcess(child, expired) {
  const closed = () => clearTimeout(timer);
  const timer = setTimeout(() => {
    child.off('close', closed);
    expired();
    for (const stream of [child.stdin, child.stdout, child.stderr]) {
      try { stream?.destroy?.(); } catch { /* Continue releasing other handles. */ }
    }
    try { child.unref?.(); } catch { /* Already detached. */ }
  }, 1000);
  child.once('close', closed);
  try { child.kill(); } catch { /* Wait for close or the cleanup deadline. */ }
}

function ignoreLateError() {}

function detachSpeechErrors(child, handler) {
  for (const source of [child, child.stdin, child.stdout, child.stderr]) {
    if (!source) continue;
    source.off('error', handler);
    // A late pipe error must not retain the request or become unhandled.
    source.on('error', ignoreLateError);
  }
}

// Shared with the one-shot command. Only numeric progress fields leave SAPI.
const BOUNDARY_SCRIPT = `Add-Type -ReferencedAssemblies ([System.Speech.Synthesis.SpeechSynthesizer].Assembly.Location) -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Speech.Synthesis;
public class NoteReaderWord {
  public int Start { get; set; }
  public int Length { get; set; }
  public double Time { get; set; }
}
public class NoteReaderBoundaries {
  public List<NoteReaderWord> Words = new List<NoteReaderWord>();
  public bool Complete = true;
  public void Speak(SpeechSynthesizer synth, string text) {
    EventHandler<SpeakProgressEventArgs> handler = (sender, e) => {
      if (Words.Count >= 1024) { Complete = false; return; }
      Words.Add(new NoteReaderWord { Start = e.CharacterPosition, Length = e.CharacterCount, Time = e.AudioPosition.TotalSeconds });
    };
    synth.SpeakProgress += handler;
    try { synth.Speak(text); } finally { synth.SpeakProgress -= handler; }
  }
  public int SpeakFile(SpeechSynthesizer synth, string path) {
    string text = System.IO.File.ReadAllText(path, System.Text.Encoding.UTF8);
    Speak(synth, text);
    return text.Length;
  }
}
'@`;

const WORKER_SCRIPT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Speech
${BOUNDARY_SCRIPT}
$reader = [System.IO.StreamReader]::new([Console]::OpenStandardInput(), [System.Text.Encoding]::UTF8)
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  $voices = @($synth.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo.Name })
  $defaultVoice = $synth.Voice.Name
  $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
  $synth.Rate = 0
  while ($null -ne ($line = $reader.ReadLine())) {
    $request = ConvertFrom-Json -InputObject $line
    $voice = if ($request.voice) { $request.voice } else { $defaultVoice }
    if ($voices -cnotcontains $voice) { throw 'Voice unavailable' }
    if ($synth.Voice.Name -cne $voice) { $synth.SelectVoice($voice) }
    $boundaries = New-Object NoteReaderBoundaries
    $synth.SetOutputToWaveFile($request.outputPath, $format)
    try { $length = $boundaries.SpeakFile($synth, $request.inputPath) }
    finally { $synth.SetOutputToNull() }
    $result = @{ id = $request.id; sourceLength = $length; complete = $boundaries.Complete; words = @($boundaries.Words.ToArray()) }
    [Console]::WriteLine((ConvertTo-Json -InputObject $result -Compress -Depth 4))
    $request = $line = $boundaries = $result = $null
  }
} finally { $synth.Dispose(); $reader.Dispose() }
`;

function validReply(result, id) {
  return result?.id === id && Number.isSafeInteger(result.sourceLength) && result.sourceLength >= 0
    && typeof result.complete === 'boolean' && Array.isArray(result.words) && result.words.length <= 1024
    && result.words.every(word => Number.isSafeInteger(word?.Start) && Number.isSafeInteger(word.Length)
      && Number.isFinite(word.Time));
}

// One in-flight request per process. A broken stream is never reused; wait for
// file handles to close before allowing a retry or returning to cache cleanup.
function openWorker(spawnImpl, systemRoot, error, quarantine) {
  const child = spawnImpl(resolvePowerShellExecutable(systemRoot), [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(WORKER_SCRIPT, 'utf16le').toString('base64'),
  ], { windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'ignore'], env: speechEnvironment() });
  let pending, closing, closed = false, killTimer, finishClose;
  const done = new Promise(resolve => { finishClose = resolve; });
  const fail = () => {
    pending?.reject(error('command'));
    pending = null;
  };
  function finish(confirmed) {
    if (closed) return;
    closed = true;
    clearTimeout(killTimer);
    child.off('close', onClose);
    detachSpeechErrors(child, broken);
    child.stdout?.off('data', receive);
    child.stdout?.off('end', broken);
    fail();
    finishClose(confirmed);
  }
  function stop(force = false) {
    if (closed || closing) return done;
    closing = true;
    const files = pending?.files;
    fail();
    const kill = () => {
      clearTimeout(killTimer);
      if (closed) return;
      killSpeechProcess(child, () => {
        finish(false);
        quarantine(child, files);
      });
    };
    if (force) kill();
    else {
      killTimer = setTimeout(kill, 300);
      try { child.stdin.end(); } catch { kill(); }
    }
    return done;
  }
  const broken = () => stop(true);
  const onClose = () => finish(true);
  child.once('close', onClose);
  child.on('error', broken);
  child.stdin?.on('error', broken);
  child.stdout?.on('error', broken);
  child.stdout?.on('end', broken);
  child.stdout?.on('data', receive);
  function receive(chunk) {
    if (!pending || pending.bytes + chunk.length > MAX_FRAME) return broken();
    pending.bytes += chunk.length;
    const newline = chunk.indexOf(10);
    pending.chunks.push(chunk);
    if (newline < 0) return;
    if (newline !== chunk.length - 1) return broken();
    try {
      const output = Buffer.concat(pending.chunks).toString('utf8');
      const result = JSON.parse(output);
      if (!validReply(result, pending.id)) return broken();
      pending.resolve(output);
      pending = null;
    } catch { broken(); }
  }
  return {
    get unavailable() { return closed || closing; },
    stop,
    send(id, request, files) {
      if (!child.stdin || !child.stdout || closed || closing) return Promise.reject(error('command'));
      return new Promise((resolve, reject) => {
        const frame = JSON.stringify({ id, ...request }) + '\n';
        pending = { id, files, resolve, reject, bytes: 0, chunks: [] };
        try { child.stdin.write(frame, err => { if (err) broken(); }); }
        catch { broken(); }
      });
    },
  };
}

function createWindowsWorker({ spawnImpl = spawn, systemRoot, idleMs, maxRequests }, error, fallback) {
  const limit = Math.min(MAX_REQUESTS, Math.max(1, maxRequests || MAX_REQUESTS));
  const idle = Math.min(IDLE_MS, Math.max(1, idleMs || IDLE_MS));
  const queue = [];
  const orphans = new Map();
  let worker, active, idleTimer, disposed = false, count = 0, retryAfter = 0;
  function quarantine(child, files) {
    const release = () => orphans.delete(child);
    orphans.set(child, { release, ...files });
    child.once('close', release);
  }
  function conflicts({ input, output }) {
    if (orphans.size >= MAX_ORPHANS) return true;
    for (const held of orphans.values()) {
      if (input === held.output || output === held.input || output === held.output) return true;
    }
    return false;
  }
  function checkJob(job) {
    if (disposed || job.controller.signal.aborted) throw error('stopped');
    // A close or spawn callback can run ahead of an overdue timeout callback.
    if (Date.now() >= job.deadline) throw error('timeout');
  }
  async function retire(force) {
    clearTimeout(idleTimer);
    const current = worker;
    if (!current) return true;
    const closed = await current.stop(force);
    if (current === worker) worker = null;
    return closed;
  }
  async function execute(job) {
    const { signal } = job.controller;
    if (worker && (worker.unavailable || count >= limit)) await retire(false);
    checkJob(job);
    if (conflicts(job.files)) throw error('command');
    if (!orphans.size && Date.now() >= retryAfter) {
      try {
        if (!worker) {
          worker = openWorker(spawnImpl, systemRoot, error, quarantine);
          count = 0;
          checkJob(job);
        }
        const id = ++count;
        return await worker.send(id, job.request, job.files);
      } catch {
        const closed = await retire(true);
        checkJob(job);
        if (!closed) throw error('command');
        // Avoid repeatedly paying startup cost when persistent pipes are unavailable.
        retryAfter = Date.now() + IDLE_MS;
      }
    }
    return fallback({ ...job.request, signal, spawnImpl, systemRoot,
      onOrphan: child => quarantine(child, job.files) });
  }
  async function drain() {
    if (active) return;
    clearTimeout(idleTimer);
    while (queue.length) {
      const job = queue.shift();
      active = job;
      try {
        const output = await execute(job);
        if (job.cancelled) {
          await retire(true);
          throw job.cancelled;
        }
        job.resolve(output);
      } catch (failure) {
        job.reject(job.cancelled || failure);
      } finally {
        job.cleanup();
        active = null;
      }
    }
    if (worker && !disposed) {
      if (count >= limit) return retire(false);
      idleTimer = setTimeout(() => void retire(false), idle);
      idleTimer.unref?.();
    }
  }
  function run({ voice = '', inputPath, outputPath, signal, timeoutMs = MAX_TIMEOUT_MS }) {
    if (disposed || signal?.aborted) return Promise.reject(error('stopped'));
    const files = windowsSpeechFiles(inputPath, outputPath);
    if (queue.length + (active ? 1 : 0) >= MAX_PENDING || !files
      || typeof voice !== 'string' || voice.length > 200 || /[\x00-\x1f\x7f]/.test(voice)) return Promise.reject(error('command'));
    const duration = Math.min(timeoutMs, MAX_TIMEOUT_MS);
    if (!(duration > 0)) return Promise.reject(error('timeout'));
    const job = { request: { voice, inputPath, outputPath }, files, controller: new AbortController(),
      deadline: Date.now() + duration };
    job.promise = new Promise((resolve, reject) => {
      job.resolve = resolve;
      job.reject = reject;
      job.cancel = code => {
        if (job.cancelled) return;
        job.cancelled = error(code);
        if (active === job) {
          job.controller.abort();
          worker?.stop(true);
        } else {
          queue.splice(queue.indexOf(job), 1);
          job.cleanup();
          reject(job.cancelled);
        }
      };
      const abort = () => job.cancel('stopped');
      const timer = setTimeout(() => job.cancel('timeout'), duration);
      job.cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
      };
      signal?.addEventListener('abort', abort, { once: true });
    });
    queue.push(job);
    void drain();
    return job.promise;
  }
  async function dispose() {
    disposed = true;
    for (const job of [...queue]) job.cancel('stopped');
    active?.cancel('stopped');
    await Promise.allSettled([active?.promise, retire(!!active)]);
    for (const [child, held] of orphans) {
      child.off('close', held.release);
      if (!child.killed && child.exitCode == null && child.signalCode == null) {
        try { child.kill(); } catch { /* Only retry our own unconfirmed child on unload. */ }
      }
    }
    orphans.clear();
  }
  return { run, dispose };
}

module.exports = { BOUNDARY_SCRIPT, createWindowsWorker, killSpeechProcess, detachSpeechErrors };
