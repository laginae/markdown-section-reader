'use strict';

const { splitOpeningAudioParts } = require('./semantic-chunker');
const { estimateTextSeconds } = require('./playback-estimate');
const { applyTerms, fitSpeechParts } = require('./speech-options');
const { splitContinuousParts, MAX_FUTURE_CHARS } = require('./listening-buffer');
const { splitBridge } = require('./adaptive-audio');
const { paceParts } = require('./listening-comfort');
const { practiceSentences } = require('../core/src/practice');

function makeParts(session, index, quick) {
  const text = session.chunks[index], settings = session.synthesisSettings || {};
  const changed = applyTerms(text, settings) !== text;
  const practice = session.practice?.sentences && !session.settingsPreview && session.kind !== 'audio-export';
  const opening = practice ? practiceSentences(text)
    : quick && !changed ? splitOpeningAudioParts(text, session.rapidQuickStart === true) : [text];
  const continuous = !practice && session.bufferMode === 'continuous' && session.kind !== 'audio-export';
  const providerLimit = session.speechPartLimit || 100000;
  // Fit the spoken text before publishing part keys. A later poll must not
  // have to repartition an in-flight part to make it eligible for prefetch.
  const bounded = continuous && session.practice?.mode !== 'selection' && !session.settingsPreview;
  const speechLimit = bounded ? Math.min(providerLimit, MAX_FUTURE_CHARS) : providerLimit;
  let grouped = continuous ? opening.flatMap(value => splitContinuousParts(value)) : opening;
  const limit = session.bridgeLimits?.[index];
  if (continuous && limit && !quick && !changed) {
    const oversized = speechLimit < providerLimit && grouped[0]?.length > speechLimit;
    const [first, rest] = splitBridge(text, limit, oversized);
    if (rest && first.length < grouped[0].length) {
      const short = [first, ...splitContinuousParts(rest, limit)];
      const next = short.length <= grouped.length + 1 ? short : [first, ...splitContinuousParts(rest)];
      if (next.length <= grouped.length + 1) grouped = next;
    }
  }
  const parts = grouped.flatMap(value => {
    const slices=fitSpeechParts(value, settings, speechLimit);
    if (practice && slices.length>1) slices.forEach((slice,i)=>{slice.sliceNumber=(i+1)+'/'+slices.length;});
    return slices;
  });
  if (practice) (session.practiceSlices ||= {})[index]=parts.map(p=>p.sliceNumber);
  if (settings.naturalPauses && session.kind !== 'audio-export' && !session.settingsPreview) {
    paceParts(parts, session.rhythm?.[index], speechLimit);
    (session.partGaps ||= {})[index] = parts.map(p => p.gap);
  }
  session.audioSpeechParts ||= {};
  session.audioSpeechParts[index] = parts.map(part => part.text);
  return parts.map(part => part.source);
}

function getSpeechParts(session, index) {
  const text = session?.chunks?.[index];
  if (typeof text !== 'string') return [];
  session.audioParts ||= {};
  if (!session.audioParts[index]) {
    session.audioParts[index] = makeParts(session, index, index === 0 && session.smartQuickStart !== false && session.kind !== 'audio-export');
  }
  return session.audioParts[index];
}

// Freeze the plan before the first request. Timing/highlight queries may have
// populated an estimate, but must never cause an in-flight request to be split.
function planSpeechParts(session, index, foreground = false,
  opening = (index === 0 || foreground) && session.smartQuickStart !== false && session.kind !== 'audio-export') {
  session.plannedAudioParts ||= new Set();
  if (!session.plannedAudioParts.has(index)) {
    session.audioParts ||= {};
    session.audioParts[index] = makeParts(session, index, opening);
    if (opening) (session.openingChunks ||= new Set()).add(index);
    session.plannedAudioParts.add(index);
  }
  return getSpeechParts(session, index);
}

function adjacentSpeechPart(session, index, part, delta) {
  const parts = getSpeechParts(session, index);
  if (delta > 0) {
    if (part + 1 < parts.length) return { index, part: part + 1 };
    if (index + 1 < session.chunks.length) return { index: index + 1, part: 0 };
  } else {
    if (part > 0) return { index, part: part - 1 };
    if (index > 0) return { index: index - 1, part: getSpeechParts(session, index - 1).length - 1 };
  }
  return null;
}

function getSpeechPartTiming(session, index, part = 0, time = 0, speed = 1) {
  const durations = getSpeechParts(session, index).map((text, p) => {
    const measured = session.partDurations?.[`${index}:${p}`];
    return measured > 0 ? measured : Math.max(0.1, estimateTextSeconds(text, session.synthesisSpeeds?.[index] || speed));
  });
  const offset = durations.slice(0, part).reduce((sum, value) => sum + value, 0);
  const duration = durations.reduce((sum, value) => sum + value, 0);
  return { durations, offset, duration, current: Math.min(duration, offset + Math.max(0, time)) };
}

module.exports = { getSpeechParts, planSpeechParts, adjacentSpeechPart, getSpeechPartTiming };
