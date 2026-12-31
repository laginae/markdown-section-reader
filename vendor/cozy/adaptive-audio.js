'use strict';

// Only uncached completions can tell us how fast this voice is being prepared.
function recordPreparation(samples, elapsedMs, characters) {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0 || !(characters >= 16)) return;
  // A fixed per-request overhead disproportionately affects short openings.
  samples.push(elapsedMs / (characters + 24));
  if (samples.length > 12) samples.shift();
}

// Reserve a little of the remaining playback for loading. A lower bound
// prevents a slow connection turning every sentence into a new request.
function transitionLimit(samples, rate, secondsLeft) {
  if (!(rate >= 1.5) || !(secondsLeft >= 0) || !samples || samples.length < 2) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const cost = sorted[Math.floor(sorted.length / 2)];
  const affordable = Math.floor(Math.max(0, secondsLeft - .35) * 1000 / cost) - 24;
  if (!Number.isFinite(affordable) || affordable >= 200) return 0;
  return Math.max(132, Math.floor(affordable / 10) * 10);
}

function splitBridge(value, limit, oversized = false) {
  if (!limit || value.length <= limit || typeof Intl.Segmenter !== 'function') return [value];
  let end = 0;
  for (const { segment, index } of new Intl.Segmenter(undefined, { granularity:'sentence' }).segment(value)) {
    const cut = index + segment.trimEnd().length;
    if (cut > limit) break;
    if (cut >= 80 && /[。！？!?.][”’"')）]*$/.test(segment.trimEnd())
      && !/\b(?:Dr|Mr|Mrs|Prof|Fig|Eq|No|vs|etc)\.$/i.test(segment.trimEnd())) end = cut;
  }
  // Only a sentence that already needs a hard split may use a clause or
  // grapheme boundary. Ordinary transitions still require a complete sentence.
  if (!end && oversized) {
    let boundary = 0;
    for (const {segment,index} of new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(value)) {
      const cut = index + segment.length;
      if (cut > limit) break;
      if (cut < 80) continue;
      end = cut;
      if (/[\s,;:，；：、]/u.test(segment)) boundary = cut;
    }
    end = boundary || end;
  }
  return end && value.length - end >= 36 ? [value.slice(0, end), value.slice(end).trimStart()] : [value];
}

module.exports = { recordPreparation, transitionLimit, splitBridge };
