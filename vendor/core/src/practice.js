'use strict';

const MODES = ['off', 'loop', '2', '3', '5', 'selection'];
const GAPS = ['0', '1', '2', '3', 'match'];

const { sentenceRanges } = require('./semantic-chunker');
function practiceSentences(text) {
  return sentenceRanges(text).map(({start,end})=>text.slice(start,end).trim());
}

// One instance per reading. The only retained selection data is a duration
// and a pass number. The host must verify its own audio cache before looping.
class Practice {
  constructor(options = {}, selection = false) {
    this.selection = selection === true;
    this.mode = 'off';
    this.pass = 1;
    this.selectionMs = 0;
    this.selectionPass = 1;
    this.cacheOnly = false;
    this.configure(options);
  }
  get sentences() { return this.mode !== 'off' && this.mode !== 'selection'; }
  get replayingSelection() { return this.mode === 'selection' && this.selectionPass > 1; }
  get waiting() { return !!this.delay; }
  configure({ mode, gap }) {
    this.gap = GAPS.includes(String(gap)) ? String(gap) : '1';
    const next = MODES.includes(String(mode)) && (String(mode) !== 'selection' || this.selection) ? String(mode) : 'off';
    if (next === this.mode) return;
    this.mode = next;
    this.selectionPass = 1;
    this.selectionMs = 0;
    this.pass = 1;
    this.interrupt();
    this.binding?.change();
  }
  get count() { return this.mode === 'loop' ? Infinity : this.sentences ? Number(this.mode) : 1; }
  gapMs(durationMs) {
    return this.gap === 'match'
      ? (Number.isFinite(durationMs) && durationMs > 0 ? Math.min(2147483647, Math.round(durationMs)) : 1000)
      : Number(this.gap) * 1000;
  }
  interrupt() { this.delay?.finish(false); }
  skipGap() {
    if (!this.delay || this.delay.paused) return false;
    this.delay.finish(true);
    return true;
  }
  pause(value) {
    const d = this.delay;
    if (!d || d.paused === value) return;
    d.paused = value;
    if (value) {
      clearTimeout(d.timer);
      d.remaining = Math.max(0, d.remaining - (Date.now() - d.start));
    } else d.schedule();
  }
  wait(ms) {
    this.interrupt();
    if (!ms) return Promise.resolve(true);
    return new Promise(resolve => {
      const d = this.delay = { remaining: ms, paused:false,
        finish: ok => {
          if (this.delay !== d) return;
          clearTimeout(d.timer);
          this.delay = null;
          resolve(ok);
        },
        schedule: () => {
          d.start = Date.now();
          d.timer = setTimeout(() => d.finish(true), d.remaining);
        },
      };
      d.schedule();
    });
  }
  async repeatSelection(ready, onMissing, update) {
    if (this.mode !== 'selection') return false;
    if (!ready()) { onMissing(); return false; }
    const gap = this.wait(this.gapMs(this.selectionMs));
    update();
    if (!await gap || this.mode !== 'selection') return false;
    if (!ready()) { onMissing(); return false; }
    // Once replay begins, even switching modes must not silently buy missing audio.
    this.cacheOnly = true;
    this.selectionPass++;
    this.selectionMs = 0;
    return true;
  }
}

// Only a contiguous, strictly increasing cue list can delimit playback.
// Without it the current audio part is the smallest safe repeat unit.
function reliableCues(cues) {
  return Array.isArray(cues) && cues.length > 1 && cues.every((c, i) =>
    Number.isFinite(c.time) && c.time >= 0 && Number.isFinite(c.until) && c.until > c.time
    && (!i || cues[i-1].until === c.time)) ? cues : null;
}

// The same media element stays alive for every pass. No synthesis callback
// is available here. Internal pauses must not be treated as OS interruptions.
function bindPracticeAudio(practice, audio, { cues, current, play, complete, fail, update }) {
  const spans = reliableCues(cues);
  let cursor = 0, timer, disposed = false, holding = false, revision = 0;
  const live = () => !disposed && current();
  const clear = () => { clearTimeout(timer); timer = null; };
  const locate = () => {
    cursor = spans ? spans.findIndex(c => audio.currentTime < c.until) : 0;
    if (cursor < 0) cursor = spans.length - 1;
  };
  const schedule = () => {
    clear();
    if (!live() || !practice.sentences || !spans || holding || audio.paused || audio.ended || audio.seeking) return;
    if (cursor + 1 === spans.length) return;
    const left = (spans[cursor].until - audio.currentTime) * 1000 / (audio.playbackRate || 1);
    if (left <= 0) boundary(false);
    else timer = setTimeout(schedule, Math.max(10, Math.ceil(left)));
  };
  function boundary(ended) {
    clear();
    if (!live() || holding) return true;
    if (!practice.sentences) return false;
    const span = spans?.[cursor];
    const repeat = practice.pass < practice.count;
    if (!repeat) {
      if (ended) return false;
      cursor++;
      practice.pass = 1;
      update();
      schedule();
      return true;
    }
    const start = span?.time || 0;
    const length = (span?.until ?? audio.duration) - start;
    const ms = practice.gapMs(length * 1000 / (audio.playbackRate || 1));
    const id = ++revision;
    holding = true;
    audio.pause();
    const gap = practice.wait(ms);
    if (ms) update();
    gap.then(ok => {
      if (id !== revision || !live()) return;
      holding = false;
      if (!ok) {
        if (ended) { complete(); return; }
        locate();
      } else {
        practice.pass++;
        audio.currentTime = start;
      }
      update();
      if (live()) play();
    }).catch(fail);
    return true;
  }
  practice.pass = 1;
  const binding = practice.binding = {
    get holding() { return holding; },
    get heldCue() { return holding && spans ? spans[cursor] : null; },
    adjacent(delta) {
      if (!live() || !spans) return null;
      const at = holding ? cursor : spans.findIndex(c => audio.currentTime < c.until);
      return at < 0 ? null : spans[at + delta] || null;
    },
    get hasCues() { return !!spans; },
    change() { if (!holding) { locate(); schedule(); } },
    seek() {
      ++revision;
      const restart = holding;
      holding = false;
      practice.interrupt();
      practice.pass = 1;
      locate();
      schedule();
      if (restart && live()) play();
    },
    tick: schedule,
    ended() {
      if (boundary(true)) return true;
      if (practice.selection && Number.isFinite(audio.duration))
        practice.selectionMs += audio.duration * 1000 / (audio.playbackRate || 1);
      return false;
    },
    dispose() {
      clear();
      disposed = true;
      if (practice.binding === binding) {
        practice.binding = null;
        practice.interrupt();
      }
    },
  };
  locate();
  return binding;
}

module.exports = { Practice, practiceSentences, bindPracticeAudio };
