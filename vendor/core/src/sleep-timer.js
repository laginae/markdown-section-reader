'use strict';

const { minutes, chapterEnd, createSleepPlan, sleepTiming, beyondTarget } = require('./sleep-plan');

class SleepTimer {
  constructor(current, stop, refresh, translate = en => en) {
    this.translate = translate;
    this.current = current;
    this.stop = stop;
    this.refresh = refresh;
  }

  start(mode) {
    const job = createSleepPlan(this.current(), mode, Date.now());
    if (!job) return;
    this.cancel();
    this.job = job;
    this.tick(job);
    this.refresh();
  }

  clearJob() {
    clearTimeout(this.timeout);
    this.timeout = null;
    this.job = null;
  }

  cancel() {
    this.clearJob();
    this.restore();
  }

  async expire({ id, audio }) {
    // stopReading can call cancel synchronously. Detach the fade before it does.
    this.clearJob();
    this.faded = null;
    if (audio) {
      try { audio.volume = 0; } catch { /* Some devices manage volume. */ }
      try { if (audio.volume !== 0) audio.muted = true; } catch {}
    }
    try { await this.stop(); }
    catch {
      // Do not let a late rejection affect a new session or a replacement timer.
      if (this.job) return;
      try {
        const current = this.current();
        if (current?.id === id && current?.audio === audio) audio?.pause?.();
      } catch { /* The player may already be disposed. */ }
      try { this.refresh(); } catch { /* The view may have closed. */ }
    }
  }

  restore() {
    if (!this.faded) return;
    const { audio, volume } = this.faded;
    this.faded = null;
    try {
      const frame = this.current();
      audio.volume = frame?.audio === audio ? frame.volume : volume;
    } catch { /* The player may already be disposed. */ }
  }

  sync() {
    if (this.job && this.current()?.id !== this.job.id) this.cancel();
  }

  beyond(index, part = 0) {
    const target = this.job?.target;
    return !!target && beyondTarget(this.current(), target, index, part);
  }

  // Also run synchronously between parts: background timers may be throttled.
  check(ended = false) {
    const job = this.job;
    if (!job) return false;
    const frame = this.current();
    if (frame?.id !== job.id) { this.cancel(); return false; }
    const { left, fade, target } = sleepTiming(frame, job, ended, Date.now());
    if (target) job.target = target;
    if (left <= 0) {
      void this.expire(frame);
      return true;
    }
    const audio = frame.audio;
    if (this.faded && (audio !== this.faded.audio || left >= fade)) this.restore();
    if (audio && left < fade) {
      this.faded = { audio, volume: frame.volume };
      try { audio.volume = frame.volume * left / fade; } catch {}
    }
    job.left = left;
    return false;
  }

  tick(job) {
    if (this.job !== job || this.check() || !this.job) return;
    const label = this.status(false);
    if (job.label && job.label !== label) this.refresh();
    job.label = label;
    if (this.job === job) this.timeout = setTimeout(() => this.tick(job),
      Math.min(job.left, job.left < 5000 ? 80 : job.target ? 250 : 1000));
  }

  status(zh, prefix = zh ? '定时 ' : this.translate('Sleep') + ' ') {
    const job = this.job;
    if (!job) return '';
    if (job.target?.segment) return zh ? '读完本段停' : this.translate('Stop after segment');
    if (job.target) return zh ? '读完本章停' : this.translate('Stop after chapter');
    const seconds = Math.max(0, Math.ceil((job.deadline - Date.now()) / 1000));
    return prefix + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  }

  label(zh) {
    const name = zh ? '睡眠定时' : this.translate('Sleep timer');
    return this.job ? name + ' · ' + this.status(zh, '') : name;
  }

  menuChoices(frame, zh) {
    const entries = minutes.map(n => [n, zh ? n + ' 分钟' : this.translate('{count} minutes').replace('{count}', n)]);
    if (frame.timeline?.chunks?.[frame.index] != null) {
      entries.push(['chapter', chapterEnd(frame).segment
        ? (zh ? '读完本段停（未识别章节）' : this.translate('Stop after segment (no chapter found)'))
        : (zh ? '读完当前章节停' : this.translate('Stop after current chapter'))]);
    }
    if (this.job) entries.push([null, (zh ? '取消定时' : this.translate('Cancel timer')) + ' · ' + this.status(zh)]);
    return entries;
  }
}

module.exports = { SleepTimer, chapterEnd };
