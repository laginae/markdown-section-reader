'use strict';

// Sample at most 96k frames in short windows. Exclude silent gaps and only
// attenuate: the estimate never authorizes a boost, even if a peak was missed.
function measure(frames, rate, sample) {
  if (!Number.isInteger(frames) || frames < 1 || !(rate >= 8000 && rate <= 192000)) return 1;
  const width = Math.min(frames, Math.round(rate * 0.04));
  const blocks = Math.floor(Math.min(frames, 96000) / width);
  let energy = 0, active = 0, peak = 0;
  for (let n = 0; n < blocks; n++) {
    const start = blocks === 1 ? 0 : Math.floor(n * (frames - width) / (blocks - 1));
    let sum = 0;
    for (let i = start; i < start + width; i++) {
      const value = sample(i);
      if (!Number.isFinite(value)) return 1;
      sum += value * value;
      peak = Math.max(peak, Math.abs(value));
    }
    if (sum > width * 0.0001) { energy += sum; active += width; }
  }
  if (!active) return 1;
  const rms = Math.sqrt(energy / active);
  return Math.min(1, 0.95 / peak, Math.max(0.4, 0.125 / rms));
}

function pcmGain(view) {
  let channels, rate;
  for (let at = 12; at + 8 <= Math.min(view.byteLength, 65536);) {
    const tag = view.getUint32(at);
    const size = view.getUint32(at + 4, true);
    const start = at + 8;
    if (start + size > view.byteLength) return 1;
    if (tag === 0x666d7420) { // fmt
      if (size < 16 || view.getUint16(start, true) !== 1 || view.getUint16(start + 14, true) !== 16) return 1;
      channels = view.getUint16(start + 2, true);
      rate = view.getUint32(start + 4, true);
      if (![1, 2].includes(channels) || view.getUint16(start + 12, true) !== channels * 2) return 1;
    } else if (tag === 0x64617461 && channels) { // data
      return measure(size / (channels * 2), rate, i => {
        const offset = start + i * channels * 2;
        const left = Math.abs(view.getInt16(offset, true));
        return (channels === 1 ? left : Math.max(left, Math.abs(view.getInt16(offset + 2, true)))) / 32768;
      });
    }
    at = start + size + (size & 1);
  }
  return 1;
}

// Web Audio cannot cancel a decode. Allow a replacement after a timeout,
// but throttle further attempts while the browser still owes us results.
const decoders = new WeakMap();
async function decodePrefix(Decoder, data) {
  let state = decoders.get(Decoder);
  if (!state) {
    state = { busy: false, pending: 0, retryAt: 0 };
    decoders.set(Decoder, state);
  }
  if (state.busy || (state.pending >= 2 && Date.now() < state.retryAt)) return null;
  state.busy = true;
  let timeout;
  try {
    const decoder = new Decoder(1, 1, 16000);
    const result = decoder.decodeAudioData(data.slice(0, 96 * 1024).buffer);
    if (!result?.then) return null;
    state.pending++;
    const ready = Promise.resolve(result).finally(() => { state.pending--; });
    return await Promise.race([ready, new Promise(resolve => {
      timeout = setTimeout(() => {
        state.retryAt = Date.now() + Math.min(300000, 1000 * 2 ** (state.pending - 2));
        resolve(null);
      }, 75);
    })]);
  } finally {
    clearTimeout(timeout);
    state.busy = false;
  }
}

async function estimateGain(bytes, Decoder) {
  try {
    const data = ArrayBuffer.isView(bytes)
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes);
    if (data.byteLength < 12) return 1;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57415645) return pcmGain(view);

    // Offline decoding never connects to speakers. Transfer only a private
    // prefix, not the bytes used by playback, practice or future replays.
    if (!Decoder) return 1;
    const audio = await decodePrefix(Decoder, data);
    if (!audio || ![1, 2].includes(audio.numberOfChannels)) return 1;
    const left = audio.getChannelData(0);
    const right = audio.numberOfChannels === 2 ? audio.getChannelData(1) : null;
    return measure(audio.length, audio.sampleRate, i => right
      ? Math.max(Math.abs(left[i]), Math.abs(right[i])) : left[i]);
  } catch { return 1; }
}

module.exports = { estimateGain };
