'use strict';

const compact = text => String(text || '').replace(/\s/g, '');
const size = text => compact(text).length;
const minutes = Object.freeze([15, 30, 60]);

function partRange({ timeline: s, index, part }) {
  const parts = s.audioParts?.[index];
  if (!parts?.[part]) return { start: 0, end: size(s.chunks[index]) };
  let start = 0;
  for (let i = 0; i < part; i++) start += size(parts[i]);
  return { start, end: start + size(parts[part]) };
}

function position(frame) {
  const { timeline: s, index, audio } = frame;
  if (s.segmentOnly) {
    const text = s.chunks[index];
    return size(text.slice(0, Math.round((s.systemProgress || 0) * text.length)));
  }
  const { start, end } = partRange(frame);
  return start + (end - start) * (audio?.duration > 0 ? audio.currentTime / audio.duration : 0);
}

function boundary(s, index, offset) {
  // Use the preceding part for an exact join so it can fade before the next one.
  if (!offset && index > 0) return { index: index - 1, offset: size(s.chunks[index - 1]) };
  return { index, offset };
}

function pageAnchor(s, index, text) {
  const sample = compact(s.chunks[index]).slice(0, 80);
  const at = sample ? text.indexOf(sample) : -1;
  return at >= 0 && text.indexOf(sample, at + 1) < 0 ? at : -1;
}

function pageText(s, page) {
  return s.pdfOutline.pages?.find(p => (p.number || p.pageNumber) === page)?.text || '';
}

function pdfBoundary(s, target) {
  const text = compact(pageText(s, target.page));
  for (let i = target.from; i < s.chunks.length; i++) {
    const page = s.chunkPageNumbers[i];
    if (!page || page < target.page) continue;
    if (page > target.page || !target.offset) return boundary(s, i, 0);
    const at = pageAnchor(s, i, text);
    if (at < 0) return i === target.from ? { index: i, offset: size(s.chunks[i]) } : boundary(s, i, 0);
    if (at + size(s.chunks[i]) >= target.offset) return boundary(s, i, Math.max(0, target.offset - at));
  }
  // The progressive PDF producer has not reached this page yet.
  return { pending: target, length: s.chunks.length };
}

function chapterEnd(frame) {
  const { timeline: s, index } = frame;
  const source = s.markdownSource, range = source?.ranges?.[index];
  const here = position(frame);
  if (range && (source.mappingValid || source.partialMapping)) {
    const headings = source.blocks.filter(b => b.kind === 'heading' && (source.mappingValid || b.verified));
    const next = headings.find(b => b.start > range.start + here);
    if (next) {
      const i = source.ranges.findIndex(r => r.end > next.start);
      if (i >= 0) return boundary(s, i, next.start - source.ranges[i].start);
    }
    if (headings.length && source.mappingValid) return { last: true };
  }
  const page = s.chunkPageNumbers?.[index];
  if (page && s.pdfOutline?.entries?.length) {
    const raw = pageText(s, page);
    const at = pageAnchor(s, index, compact(raw));
    for (const entry of s.pdfOutline.entries) {
      if (entry.page < page) continue;
      const offset = size((entry.page === page ? raw : pageText(s, entry.page)).slice(0, entry.offset || 0));
      if (entry.page === page && (at < 0 || offset <= at + here)) continue;
      return pdfBoundary(s, { page: entry.page, offset, from: index });
    }
    return { last: true };
  }
  return { index, offset: size(s.chunks[index]), segment: true };
}

function chapterRemaining(frame, target, ended) {
  const { timeline: s, index, audio } = frame;
  if (target.pending || (target.last && (frame.streaming || s.productionComplete === false))) return Infinity;
  const last = s.chunks.length - 1;
  const { index: stop, offset } = target.last ? { index: last, offset: size(s.chunks[last]) } : target;
  if (index !== stop) return index > stop ? 0 : Infinity;
  if (s.segmentOnly) return ended || position(frame) >= offset ? 0 : Infinity;
  const { start, end } = partRange(frame);
  if (start >= offset || (ended && end >= offset)) return 0;
  if (end < offset || !Number.isFinite(audio?.duration) || !(audio.duration > 0)) return Infinity;
  const cue = audio.noteReaderSentenceCues?.find(c => size(s.chunks[index].slice(0, c.start)) === offset);
  const time = cue?.time ?? audio.duration * (offset - start) / (end - start);
  return (time - audio.currentTime) * 1000 / (audio.playbackRate || 1);
}

function createSleepPlan(frame, mode, now) {
  if (!frame || (!minutes.includes(mode) && mode !== 'chapter')) return null;
  return mode === 'chapter'
    ? { id: frame.id, mode, target: chapterEnd(frame) }
    : { id: frame.id, mode, deadline: now + mode * 60000 };
}

function sleepTiming(frame, job, ended, now) {
  if (!job.target) return { left: job.deadline - now, fade: 5000 };
  const { audio, timeline } = frame;
  const target = job.target.pending && job.target.length !== timeline.chunks.length
    ? pdfBoundary(timeline, job.target.pending) : job.target;
  return {
    target, left: chapterRemaining(frame, target, ended),
    fade: Math.min(2400, (audio?.duration || 0) * 250 / (audio?.playbackRate || 1)),
  };
}

function beyondTarget(frame, target, index, part) {
  if (!Number.isInteger(target?.index)) return false;
  if (index !== target.index) return index > target.index;
  return !!frame && partRange({ timeline: frame.timeline, index, part }).start >= target.offset;
}

module.exports = { minutes, chapterEnd, createSleepPlan, sleepTiming, beyondTarget };
