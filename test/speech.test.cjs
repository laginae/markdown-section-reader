'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildMimoRequestBody, decodeMimoAudio } = require('../vendor/cozy/mimo-tts');
const { synthesize } = require('../src/speech.cjs');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { createSystemSpeechWorker } = require('../vendor/cozy/system-tts');
test('MiMo 使用官方模型和指定音色，原文作为输入', () => {
  const b = JSON.parse(buildMimoRequestBody('测试原文', { mimoVoice: '冰糖', speed: 1 }));
  assert.equal(b.model, 'mimo-v2.5-tts'); assert.equal(b.audio.voice, '冰糖');
  assert.equal(b.messages[1].content, '测试原文');
});
test('拒绝不完整生成，错误中不泄漏供应商返回内容', () => {
  const secret = 'DO-NOT-ECHO-THIS';
  for (const b of [{ error: { message: secret } }, { choices: [{ finish_reason: 'length', message: { content: secret } }] }]) {
    assert.throws(() => decodeMimoAudio(Buffer.from(JSON.stringify(b))), e => !e.message.includes(secret));
  }
});
test('停止状态不发起合成', async () => {
  const abort = new AbortController(); abort.abort();
  await assert.rejects(synthesize('测试', { engine: 'mimo' }, abort.signal, 'unused'), /已停止/);
});
test('没有密钥时在发送前失败', async () => {
  await assert.rejects(synthesize('测试', { engine: 'mimo' }, new AbortController().signal), /密钥/);
});

function isolatedSpeech({ platform = 'win32', system = {}, fetch } = {}) {
  const filename = require.resolve('../src/speech.cjs'), local = createRequire(filename), loaded = { exports: {} };
  const cleaned = [], fs = {
    mkdtemp: async dir => dir + 'example', writeFile: async () => {},
    readFile: async () => Buffer.from('one-shot'), rm: async dir => cleaned.push(dir)
  };
  const mocks = { 'node:fs/promises': fs, 'node:os': { tmpdir: () => 'C:\\Example' },
    'node:path': require('node:path').win32, '../vendor/cozy/system-tts': system, 'node:child_process': {} };
  new Function('require', 'module', 'process', 'fetch', require('node:fs').readFileSync(filename, 'utf8'))(
    id => Object.hasOwn(mocks, id) ? mocks[id] : local(id), loaded, { platform }, fetch);
  return { ...loaded.exports, cleaned };
}

test('Windows 按需复用同一 worker，管道损坏时由桌面模块降级，卸载后拒绝新任务', async t => {
  const children = [], requests = [];
  function spawnImpl(_exe, _args, options) {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(),
      stderr: new PassThrough(), kill() { queueMicrotask(() => child.emit('close', 1)); } });
    child.on('close', () => { child.closed = true; });
    children.push(child);
    if (options.stdio[0] === 'ignore') queueMicrotask(() => child.emit('close', 0));
    else {
      child.stdin.on('end', () => child.emit('close', 0));
      child.stdin.on('data', frame => {
        const request = JSON.parse(frame); requests.push(request);
        child.stdout.write(request.id === 3 ? 'invalid\n' :
          JSON.stringify({ id: request.id, complete: true, words: [], sourceLength: 2 }) + '\n');
      });
    }
    return child;
  }
  let workers = 0;
  const speech = isolatedSpeech({ system: {
    createSystemSpeechWorker: () => { workers++; return createSystemSpeechWorker({ platform: 'win32', spawnImpl }); },
    synthesizeSystemSpeech: async params => {
      assert.equal(params.reuseBytes, true);
      await params.worker.run(params);
      return { audioBytes: Buffer.from('sample'), duration: 1, boundaries: [] };
    }
  } });
  const service = speech.createSpeechService(); t.after(() => service.dispose());
  assert.equal(workers, 0);
  const read = () => service.synthesize('样例', { engine: 'system', systemVoice: 'Example' }, new AbortController().signal);
  assert.equal((await read()).audio.toString(), 'sample'); await read();
  assert.equal(workers, 1); assert.equal(children.length, 1);
  assert.equal(requests.length, 2); assert.doesNotMatch(JSON.stringify(requests), /样例/);
  await read();
  assert.equal(children.length, 2); assert.equal(speech.cleaned.length, 3);
  await service.dispose(); assert.ok(children.every(c => c.closed));
  await assert.rejects(read(), /已停止/); assert.equal(workers, 1);
  const next = speech.createSpeechService();
  await next.synthesize('样例', { engine: 'system' }, new AbortController().signal);
  assert.equal(workers, 2); assert.ok(!children.at(-1).closed);
  await next.dispose(); assert.ok(children.at(-1).closed);
});

test('macOS、独立调用和 worker 创建失败均可走单次本机合成', async () => {
  for (const platform of ['darwin', 'win32']) {
    let attempts = 0;
    const speech = isolatedSpeech({ platform, system: {
      createSystemSpeechWorker() { attempts++; throw new Error('simulated'); },
      async synthesizeSystemSpeech({ worker }) { assert.ok(!worker); return { duration: 1 }; }
    } });
    const service = speech.createSpeechService();
    for (const read of [speech.synthesize, service.synthesize]) {
      const result = await read('样例', { engine: 'system' }, new AbortController().signal);
      assert.equal(result.audio.toString(), 'one-shot');
    }
    assert.equal(attempts, platform === 'win32' ? 1 : 0);
    assert.equal(speech.cleaned.length, 2); await service.dispose();
  }
});

test('MiMo 取消后丢弃迟到响应，流错误不转发原始信息', async () => {
  const controller = new AbortController();
  let cancelled = false;
  const speech = isolatedSpeech({ fetch: async () => {
    controller.abort();
    return { ok: true, body: { cancel() { cancelled = true; } } };
  } });
  await assert.rejects(speech.synthesize('样例', { engine: 'mimo' }, controller.signal, 'fake'), { name: 'AbortError' });
  assert.equal(cancelled, true);
  const broken = isolatedSpeech({ fetch: async () => ({ ok: true,
    body: (async function* () { throw new Error('fictional-response'); })() }) });
  await assert.rejects(broken.synthesize('样例', { engine: 'mimo' }, new AbortController().signal, 'fake'),
    e => /接收失败/.test(e.message) && !e.message.includes('fictional-response'));
});
