'use strict';
const { estimateGain } = require('../core/src/playback-gain');

// Probe a silent, detached element. Some WebViews ignore volume writes
// without throwing, even though the property is present.
let probedAudio, writable;
function supportsPlaybackVolume() {
  const Audio = globalThis.Audio;
  const factory = typeof Audio === 'function' ? Audio : globalThis.document?.createElement;
  if (!factory) return true;
  if (probedAudio === factory) return writable;
  let probe;
  try { probe = factory === Audio ? new Audio() : document.createElement('audio'); } catch { return true; }
  probedAudio = factory;
  try {
    const target = probe.volume === 0.5 ? 0.25 : 0.5;
    probe.volume = target;
    writable = probe.volume === target;
  } catch { writable = false; }
  return writable;
}

async function suggestPlaybackGain(bytes) {
  if (!supportsPlaybackVolume()) return 1;
  return estimateGain(bytes, globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext);
}

const gains = new WeakMap();
function effectiveVolume(audio, volume) {
  return volume * (gains.get(audio) ?? 1);
}

// The timer writes absolute element volumes. Supply its fade and restore
// paths with the same per-element baseline as the user's volume controls.
function withPlaybackLevels(timer) {
  const current = timer.current;
  timer.current = () => {
    const frame = current();
    return frame && gains.has(frame.audio)
      ? { ...frame, volume: effectiveVolume(frame.audio, frame.volume) } : frame;
  };
  return timer;
}

function applyPlaybackVolume(audio, volume, timer, gain) {
  if (globalThis.document?.createElement && !supportsPlaybackVolume()) return false;
  if (gain !== undefined) {
    if (gain > 0 && gain < 1) gains.set(audio, gain);
    else gains.delete(audio);
  }
  if (timer?.faded?.audio === audio) {
    timer.check();
    return;
  }
  const target = effectiveVolume(audio, volume);
  try {
    audio.volume = target;
    return Math.abs(audio.volume - target) < 0.0001;
  } catch { return false; }
}

module.exports = { suggestPlaybackGain, withPlaybackLevels, applyPlaybackVolume, supportsPlaybackVolume };
