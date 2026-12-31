'use strict';

function seekStep(data) {
  const n = data?.seekOffset;
  return Number.isFinite(n) ? Math.max(1, Math.min(60, n)) : 5;
}

// A displaced handler can remain installed in the host. Keep only a revocable
// callback in it so it cannot retain a plugin instance or control a later read.
function handlerFor(slot, name) {
  return data => slot.dispatch?.(name, data);
}

class ReaderMediaSession {
  constructor(owner, handlers, media, Metadata) {
    this.owner = owner;
    this.handlers = handlers;
    this.media = media;
    this.Metadata = Metadata;
  }

  owns(slot) {
    try { return this.slot === slot && this.media.metadata === slot.metadata; }
    catch { return false; }
  }

  update(audio, paused) {
    const id = this.owner(), media = this.media;
    if (this.slot && id !== this.slot.id) this.dispose();
    if (id == null || !media || !this.Metadata || this.displaced === id) return;
    if (this.slot && !this.owns(this.slot)) {
      this.displaced = id;
      this.dispose();
      return;
    }
    if (!this.slot) {
      if (!audio || paused || audio.paused || audio.ended) return;
      try {
        // Never replace another player's controls, including a paused player.
        if (media.metadata != null || (media.playbackState && media.playbackState !== 'none')) {
          this.displaced = id;
          return;
        }
        const metadata = new this.Metadata({ title: 'CozyCat Read Aloud', artist: '', album: '' });
        media.metadata = metadata;
        const slot = this.slot = { id, metadata, actions: [] };
        if (!this.owns(slot)) { this.displaced = id; this.dispose(); return; }
        slot.dispatch = (name, data) => {
          if (!this.owns(slot) || this.owner() !== id) return;
          try { Promise.resolve(this.handlers[name](data)).catch(() => {}); } catch {}
        };
        for (const name of Object.keys(this.handlers)) {
          try { media.setActionHandler(name, handlerFor(slot, name)); slot.actions.push(name); } catch {}
        }
      } catch { this.dispose(); return; }
    }
    try { media.playbackState = paused ? 'paused' : 'playing'; } catch {}
    try {
      if (Number.isFinite(audio?.duration) && audio.duration > 0 && Number.isFinite(audio.currentTime)) {
        media.setPositionState?.({
          duration: audio.duration, position: Math.max(0, Math.min(audio.duration, audio.currentTime)),
          playbackRate: Number.isFinite(audio.playbackRate) && audio.playbackRate > 0 ? audio.playbackRate : 1,
        });
      } else media.setPositionState?.();
    } catch {}
  }

  dispose() {
    const slot = this.slot;
    if (!slot) return;
    slot.dispatch = null;
    if (this.owns(slot)) {
      for (const name of slot.actions) {
        try { this.media.setActionHandler(name, null); } catch {}
      }
      try { this.media.setPositionState?.(); } catch {}
      try { this.media.playbackState = 'none'; } catch {}
      try { this.media.metadata = null; } catch {}
    }
    this.slot = null;
  }
}

module.exports = { ReaderMediaSession, seekStep };
