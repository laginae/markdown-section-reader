'use strict';
const MarkdownIt = require('markdown-it');
const { maskMarkdownNonSpeech } = require('../vendor/cozy/markdown-syntax');
const { chooseChunkCut } = require('../vendor/core/src/semantic-chunker');
const mathPlugin = require('./math.cjs');

function markdownInput(text, { from = 0, to = text.length, preserveCode = false } = {}) {
  // 先在完整原文上识别注释，再截取选区。行偏移只取自等长遮罩。
  const masked = maskMarkdownNonSpeech(text, { preserveCode }).slice(from, to);
  const starts = [0];
  for (const nl of masked.matchAll(/\r\n?|\n/g)) starts.push(nl.index + nl[0].length);
  // 注释结束后补出的行首空格不能把同一行的正文变成缩进代码块。
  const source = masked.replace(/^[ \t]+(?=\S)/gm, (indent, offset) =>
    text.startsWith(indent, from + offset) ? indent : '');
  return { source, starts, masked };
}

function createMarkdown() {
  const parser = new MarkdownIt({ html: false, linkify: false }).use(mathPlugin);
  // 短脚注会被 MarkdownIt 当作链接定义吞掉。保留正文及续行，位置仍从定义行算起。
  parser.block.ruler.before('reference', 'reader_note', (state, start, end, silent) => {
    const pos = state.bMarks[start] + state.tShift[start];
    if (state.src[pos] !== '[' || state.sCount[start] - state.blkIndent >= 4) return false;
    const label = /^\[\^[^\s\[\]]{1,128}\]:[ \t]*/.exec(state.src.slice(pos, state.eMarks[start]));
    if (!label) return false;
    if (silent) return true;
    let next = start + 1;
    while (next < end && state.sCount[next] >= state.blkIndent + 4) next++;
    const map = [start, next];
    state.push('paragraph_open', 'p', 1).map = map;
    const inline = state.push('inline', '', 0);
    inline.map = map;
    inline.content = state.getLines(start, next, state.blkIndent, false).trimStart().slice(label[0].length).trim();
    inline.children = [];
    state.push('paragraph_close', 'p', -1);
    state.line = next;
    return true;
  }, { alt: ['paragraph'] });
  parser.inline.ruler.before('link', 'reader_note_ref', (state, silent) => {
    const pos = state.pos;
    if (state.src.startsWith('[^', pos)) {
      const label = /^\[\^[^\s\[\]]{1,128}\]/.exec(state.src.slice(pos, state.posMax));
      if (!label) return false;
      state.pos += label[0].length;
      return true;
    }
    if (!state.src.startsWith('^[', pos) || /\w/.test(state.src[pos - 1] || '')) return false;
    const note = /^\^\[[^\[\]\n]+\]/.exec(state.src.slice(pos, state.posMax));
    if (!note) return false;
    if (!silent) {
      const max = state.posMax;
      state.pos = pos + 2;
      state.posMax = pos + note[0].length - 1;
      state.md.inline.tokenize(state);
      state.posMax = max;
    }
    state.pos = pos + note[0].length;
    return true;
  });
  return parser;
}
const md = createMarkdown();

function inlineText(children = [], preserveMath = false) {
  return children.map(t => {
    if (t.type === 'image') return t.content || '';
    if (t.type === 'softbreak' || t.type === 'hardbreak') return ' ';
    if (t.type === 'math_inline' && preserveMath) return t.markup + t.content + (t.markup === '\\(' ? '\\)' : '$');
    return ['text', 'code_inline', 'math_inline'].includes(t.type) ? t.content : '';
  }).join('').replace(/^\[[ xX]\]\s+/, '').trim();
}

function parseMarkdown(text, range) {
  const { source, starts, masked } = markdownInput(text, range);
  const length = masked.length;
  const tokens = md.parse(source, {}), headings = [], blocks = [];
  tokens.forEach((t, i) => {
    if (t.type === 'table_open' && t.map) {
      const rows = []; let row;
      for (let j = i + 1; j < tokens.length && tokens[j].type !== 'table_close'; j++) {
        if (tokens[j].type === 'tr_open') rows.push(row = []);
        if (tokens[j].type === 'inline' && row) row.push(inlineText(tokens[j].children, true));
      }
      blocks.push({ kind: 'table', text: rows.flat().join(' '), headers: rows[0] || [], rows: rows.slice(1),
        from: starts[t.map[0]], to: starts[t.map[1]] ?? length, line: t.map[0], endLine: t.map[1] });
      return;
    }
    if (!['inline', 'math_block'].includes(t.type) || !t.map) return;
    const speech = t.type === 'math_block' ? t.content.trim() : inlineText(t.children);
    if (!speech) return;
    const from = starts[t.map[0]], to = starts[t.map[1]] ?? length;
    const open = tokens[i - 1];
    blocks.push({ text: speech, speechSource: t.type === 'math_block' ? '$$' + t.content.trim() + '$$' : inlineText(t.children, true),
      kind: t.type === 'math_block' ? 'math' : open?.type === 'heading_open' ? 'heading' : 'paragraph',
      from, to, line: t.map[0], endLine: t.map[1] });
    if (open?.type === 'heading_open') headings.push({
      id: String(from), title: speech.replace(/[ \t]+/g, ' '), level: Number(open.tag.slice(1)), from, line: t.map[0]
    });
  });
  // 与 Cozy 的 outlineSections 相同：本节包含子节，在下一个同级或更高级标题前结束。
  headings.forEach((h, i) => { h.to = headings.slice(i + 1).find(n => n.level <= h.level)?.from ?? length; });
  return { headings, blocks, length };
}

function sectionAt(parsed, offset) {
  return parsed.headings.filter(h => h.from <= offset).at(-1) || { id: 'intro', title: '文档开头', from: 0, to: parsed.headings[0]?.from ?? parsed.length, level: 0, line: 0 };
}

function makeQueue(parsed, section, mode, limit = 200) {
  const end = mode === 'from' ? parsed.length : section.to;
  return parsed.blocks.filter(b => b.from >= section.from && b.from < end).flatMap(b => {
    const chunks = []; let rest = b.text;
    while (rest) {
      let cut = rest.length <= limit ? rest.length : chooseChunkCut(rest, limit);
      // 不拆开 UTF-16 代理对。
      if (cut < rest.length && /[\uD800-\uDBFF]/.test(rest[cut - 1])) cut--;
      cut = Math.max(1, cut);
      const text = rest.slice(0, cut).trim(); rest = rest.slice(cut).trimStart();
      if (text) chunks.push({ ...b, text });
    }
    return chunks;
  });
}
module.exports = { parseMarkdown, sectionAt, makeQueue, createMarkdown, markdownInput };
