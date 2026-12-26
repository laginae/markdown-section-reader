'use strict';

const MAX_AUDIO_CHECKPOINT_CHARS = 8192;
function validAudioId(value) { return typeof value === 'string' && /^[a-f0-9]{32}$/.test(value); }
function normalizeAudioCheckpoint(value) {
  if (!value || !validAudioId(value.audioId) || typeof value.digest !== 'string' || !/^[a-f0-9]{64}$/.test(value.digest)
    || !Number.isSafeInteger(value.length) || value.length < 1 || value.length > MAX_AUDIO_CHECKPOINT_CHARS
    || !Number.isSafeInteger(value.partIndex) || value.partIndex < 0 || value.partIndex > 4095
    || !Number.isFinite(value.audioTime) || value.audioTime <= 0 || value.audioTime > 43200) return null;
  return { audioId: value.audioId, digest: value.digest, length: value.length,
    partIndex: value.partIndex, audioTime: value.audioTime };
}

function uniqueReadingSuffix(text, anchor) {
  const value = String(text || '');
  if (typeof anchor !== 'string' || !anchor || (anchor.length < 12 && anchor !== value)) return null;
  const index = value.indexOf(anchor);
  return index < 0 || value.indexOf(anchor, index + 1) >= 0 ? null : { index, text: value.slice(index) };
}

module.exports = { MAX_AUDIO_CHECKPOINT_CHARS, validAudioId, normalizeAudioCheckpoint, uniqueReadingSuffix };
