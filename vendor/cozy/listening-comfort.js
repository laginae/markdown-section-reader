'use strict';

const { supportsPlaybackVolume } = require('./playback-level');

const pauseTimes = new WeakMap();
function markPaused(audio, now = Date.now()) {
  if (audio && !pauseTimes.has(audio)) pauseTimes.set(audio, { at:now, time:audio.currentTime });
}
function cancelRewind(audio) { if (audio) pauseTimes.delete(audio); }
function resumeWithContext(audio, seconds, now = Date.now()) {
  const stamp = pauseTimes.get(audio);
  cancelRewind(audio);
  if (![1,2].includes(seconds) || !stamp || now - stamp.at < 30000 || audio.ended
    || !Number.isFinite(stamp.time) || !(stamp.time > 0) || audio.seeking
    || Math.abs(audio.currentTime - stamp.time) > .1) return;
  try { audio.currentTime = Math.max(0, stamp.time - seconds); } catch { /* Unseekable audio resumes normally. */ }
}

function normalizeComfort(settings) {
  settings.resumeRewindSeconds = [1,2].includes(settings.resumeRewindSeconds) ? settings.resumeRewindSeconds : 0;
  settings.naturalPauses = settings.naturalPauses === true;
  settings.volumeLeveling = settings.volumeLeveling === true;
}
function addComfortSettings(parent, plugin, Setting) {
  const zh = plugin.settings.settingsLanguage === 'chinese';
  const writable = supportsPlaybackVolume();
  const deviceVolume = zh
    ? '请用设备按键调节音量。此设备不支持播放器调音量、音量均衡和定时渐弱。睡眠定时仍会按时停止，已保存的偏好不变。'
    : 'Use the device volume controls. Player volume, leveling and sleep timer fade-out are unavailable here. The timer still stops playback. Saved preferences are unchanged.';
  new Setting(parent).setName(zh ? '音量均衡' : 'Volume leveling')
    .setDesc(!writable ? deviceVolume : zh ? '从下一段起，在本机降低偏响片段的音量。不放大轻声，不改音量设置或导出文件。不支持时原样播放。'
      : 'From the next audio part, soften loud passages locally without boosting quiet speech. Volume settings and exports stay unchanged. Unsupported audio plays normally.')
    .addToggle(t => {
      t.setValue(plugin.settings.volumeLeveling === true);
      if (!writable) { t.setDisabled?.(true); return; }
      t.onChange(async value => {
        plugin.settings.volumeLeveling = value === true;
        await plugin.saveSettings();
      });
    });
  new Setting(parent).setName(zh ? '长暂停后回听' : 'Rewind after a long pause')
    .setDesc(zh ? '暂停至少 30 秒后继续，回退同一份可定位音频中的几秒。手动跳转后不回退。'
      : 'On resume after 30 seconds, rewind within the same seekable audio part. Skipped after manual seeking.')
    .addDropdown(d => d.addOption('0',zh?'关闭':'Off').addOption('1',zh?'1 秒':'1 second').addOption('2',zh?'2 秒':'2 seconds')
      .setValue(String(plugin.settings.resumeRewindSeconds || 0)).onChange(async v => {
        plugin.settings.resumeRewindSeconds = [1,2].includes(Number(v)) ? Number(v) : 0;
        await plugin.saveSettings();
      }));
  new Setting(parent).setName(zh ? '自然停顿' : 'Natural pauses')
    .setDesc(zh ? '在可识别的标题、段落、列表和公式后调整停顿。音频内用标点提示，效果因音色而异。下次朗读生效，不影响导出。'
      : 'Pace recognized headings, paragraphs, list items and formulas. Pauses within audio use punctuation and vary by voice. Applies next session, not to exports.')
    .addToggle(t => t.setValue(plugin.settings.naturalPauses === true).onChange(async value => {
      plugin.settings.naturalPauses = value; await plugin.saveSettings();
    }));
}

const compact = value => value.replace(/\s/g,'');
const formula = /(?:公式[。！？]?|\bformula[.!?]?)$/i;
function blockKind(block) {
  if (block.kind === 'heading' || /^\s*#{1,6}\s/.test(block.text)) return 'heading';
  if (block.kind === 'list' || /^\s*(?:[-*+]|\d+[.)])\s/.test(block.text)) return 'list';
  return formula.test(block.text.trimEnd()) || /^\s*\$\$/.test(block.text) ? 'formula' : 'paragraph';
}

// Only anchor structural pauses when the spoken stream matches the ordered
// source blocks. Never infer a new paragraph from a PDF line wrap.
function buildRhythm(chunks, blocks, start = 0) {
  if (!blocks?.length) return null;
  const speech = chunks.map(compact);
  const source = blocks.map(b => b.speech).join('');
  if (source.slice(start) !== speech.join('')) return null;
  const ends = new Map();
  let offset = -start;
  for (const block of blocks) {
    offset += block.speech.length;
    if (block.speech && offset > 0) ends.set(offset, blockKind(block));
  }
  offset = 0;
  return speech.map(text => {
    const cues = new Map();
    for (let i=1;i<=text.length;i++) if (ends.has(offset+i)) cues.set(i,ends.get(offset+i));
    offset += text.length;
    return cues;
  });
}

function paceParts(parts, cues, limit) {
  let offset = 0;
  for (const part of parts) {
    const raw = part.source;
    const base = offset;
    offset += compact(raw).length;
    const kind = cues?.get(offset) || (formula.test(raw.trimEnd()) ? 'formula' : '');
    part.gap = ({ heading:340, paragraph:180, list:110, formula:230 })[kind] || 0;
    if (raw !== part.text || !raw.includes('\n')) continue;
    let at = base, last = 0;
    const spoken = raw.replace(/\s*\n\s*/g, (separator, index) => {
      const line = raw.slice(last, index);
      last = index + separator.length;
      at += compact(line).length;
      const type = cues?.get(at) || (formula.test(line) ? 'formula' : separator.includes('\n\n') ? 'paragraph' : '');
      if (!type || !line || last >= raw.length) return separator;
      const cn = /[\u3400-\u9fff]/.test(line);
      const punct = /[。！？.!?;；,:，：、][”’"')）]*$/.test(line) ? ''
        : type === 'list' ? (cn ? '；' : ';') : (cn ? '。' : '.');
      return punct + (type === 'heading' || type === 'formula' ? '\n\n' : separator);
    });
    if (spoken.length <= limit) part.text = spoken;
  }
  return parts;
}

// A preparation stall already supplies the pause. Waiting is interruptible.
function waitForGap(owner, gapUntil) {
  const remaining = Math.min(340, gapUntil - Date.now());
  if (!(remaining > 0)) return null;
  return new Promise(resolve => {
    const end = () => { clearTimeout(timer); if (owner.cancelGap === end) owner.cancelGap = null; resolve(); };
    const timer = setTimeout(end, remaining);
    owner.cancelGap = end;
  });
}
module.exports = { markPaused, cancelRewind, resumeWithContext, normalizeComfort, addComfortSettings, buildRhythm, paceParts, waitForGap };
