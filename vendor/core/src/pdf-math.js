'use strict';
const { pdfDisplayBlocks } = require('./pdf-display-blocks');

const { academicOptions, contextualMathOptions, mathSpeech, omission, formulaNoticeWithPause, formulaNoticeEnding, complexListeningMath } = require('./academic-speech');
const { structuredMathSpeech } = require('./structured-math');
const { conciseMathLabels } = require('./math-variable-labels');
const { greekMathCommands } = require('./math-symbols');

const mathGlyph = /[\u{1d400}-\u{1d7ff}\u220f\u2211\u221a\u222b-\u2233]|(?:^|[^\p{Script=Greek}\p{M}])[\u0391-\u03c9](?![\p{Script=Greek}\p{M}])/u;
const mathOperator = /[=+\-\u2212<>\u2264\u2265\u2248\u2260\u00d7\u00f7\u00b1\u2213\u2208\u2209*/|]/;
const prose = value => /[\u3400-\u9fff]/u.test(value)
  || /\p{Script=Greek}{2,}/u.test(value)
  || (value.match(/[A-Za-z]{4,}/g) || []).some(word => !/^(?:sqrt|sinh|cosh|tanh|sin|cos|tan|log|exp|lim)$/i.test(word));

// Some embedded Cambria subsets expose glyph codes as unrelated Unicode scripts.
// Require a multi-script signature in one font, never replace these in plain text.
const encodedMath = new Map(Object.entries({
  '\u123a':'(', '\u123b':')', '\u123c':'{', '\u123d':'}',
  '\u0d4c':'=', '\u0b40':'=', '\u0d46':'-', '\u0d45':'+',
  '\u0d4f':'<', '\u0d50':'>', '\u0d51':'\u2264', '\u0d52':'\u2265',
  '\u123e':'[', '\u123f':']', '\u0dcd':'\u2211', '\u0da8':'\u221a', '\u0db1':'\u222b'
}));
// Script-style alternates in the same Cambria Math glyph order. These are
// NOT evidence of math by themselves: the code points also occur in real text.
const encodedScripts = new Map([['\u0b3f', '-']]);
for (const [first, base, count] of [
  [0xb34,48,10], [0xb45,65,26], [0xb5f,97,26], [0xbba,65,26], [0xbd4,97,26],
  [0xc2c,48,10], [0xc3d,65,26], [0xc57,97,26], [0xcb2,65,26], [0xccc,97,26],
]) for (let i = 0; i < count; i++) encodedScripts.set(String.fromCharCode(first+i), String.fromCharCode(base+i));
const encodingScript = /[\u0b00-\u0dff\u1200-\u137f]/u;
function encodedMathFonts(items, known = new Set()) {
  const evidence = new Map();
  for (const item of items) {
    const key = item.fontName || '';
    const data = evidence.get(key) || { chars: new Set(), scripts: new Set(), prose: false, mixedAtom: false };
    let operators = 0;
    for (const char of item.str) {
      if (encodedMath.has(char)) {
        operators++;
        data.chars.add(char);
        data.scripts.add(char.codePointAt(0) >= 0x1200 ? 'ethiopic' : char.codePointAt(0) >= 0x0d80 ? 'sinhala' : char.codePointAt(0) >= 0x0d00 ? 'malayalam' : 'oriya');
      } else if (encodingScript.test(char) && /\p{L}/u.test(char) && !encodedScripts.has(char)) data.prose = true;
    }
    if (operators && /[\u{1d400}-\u{1d7ff}]/u.test(item.str) && !prose(item.str)) data.mixedAtom = true;
    evidence.set(key, data);
  }
  return new Set([...evidence].filter(([font, data]) => !data.prose
    && ((font && known.has(font)) || data.mixedAtom || (data.chars.size >= 3 && data.scripts.size >= 2))).map(([font]) => font));
}

// Infer a dedicated math font only when its glyphs support it. Italic prose,
// dates, percentages and ordinary numbers alone are not formula evidence.
function mathFonts(items, names = {}) {
  const fonts = new Map();
  for (const item of items) {
    if (!item.fontName) continue;
    const value = fonts.get(item.fontName) || { signals: 0, prose: false };
    if (mathGlyph.test(item.str)) value.signals++;
    value.prose ||= prose(item.str);
    fonts.set(item.fontName, value);
  }
  return new Set([...fonts].filter(([name, value]) => !value.prose && (value.signals >= 2
    || /Math|CM(?:MI|SY|EX|R|BX)\d|MS[AB]M\d/i.test(names[name] || ''))).map(([name]) => name));
}

function pdfFontNames(page, items) {
  const names = {};
  for (const font of new Set(items.map(item => item.fontName).filter(Boolean))) {
    try {
      // Optional PDF.js font metadata; glyph evidence remains the fallback.
      if (page.commonObjs?.has?.(font)) names[font] = String(page.commonObjs.get(font)?.name || '');
    } catch (_) { /* Unavailable font metadata must not stop reading. */ }
  }
  return names;
}

// A wrapped numeric reference can occupy a whole PDF line. Do not send it
// through the formula reader before the normal citation formatter sees it.
function referenceMarkerLine(text) {
  if (text.length > 160 || !/^[ \t\u3000]*[\[\uFF3B]/.test(text)) return null;
  const value = text.normalize('NFKC').trim();
  if (!/^\[[ \t]*[1-9]\d{0,2}[ \t]*\](?:[ \t]*(?:[,;–—-][ \t]*)?\[[ \t]*[1-9]\d{0,2}[ \t]*\])*[ \t]*[.,;:!?。、！？]?$/.test(value)) return null;
  return value.replace(/\[[ \t]*(\d+)[ \t]*\]/g, '[$1]');
}

function normalizePdfReferenceRows(text) {
  if (!/\[[ \t]|[ \t]\]|[\u3000\uFF10-\uFF19\uFF3B\uFF3D]/.test(text)) return text;
  return text.split('\n').map(line => referenceMarkerLine(line) ?? line).join('\n');
}

function pdfMathChanges(layout, items, settings = {}, names = {}, encodingContext = new Set(), bars = new Map()) {
  const options = academicOptions(settings);
  const skipAll = options.academicMathMode === 'skip' || options.mathReadingLanguage === 'skip';
  const filtering = skipAll || options.academicMathMode === 'smart';
  const positioned = items.filter(item => item.str?.trim() && item.transform?.length >= 6);
  if (!positioned.length || !layout.lines.length) return [];
  const heights = positioned.map(item => Math.max(1, Math.abs(item.height || item.transform[3]))).sort((a, b) => a - b);
  const height = heights[Math.floor(heights.length / 2)], tolerance = Math.max(2, height * .5);
  const encodedFonts = encodedMathFonts(positioned, encodingContext);
  // Callers may reuse evidence only within the same loaded PDF.
  for (const font of encodedFonts) if (font) encodingContext.add(font);
  const decodeChar = char => encodedMath.get(char) || encodedScripts.get(char) || (encodingScript.test(char) ? '\ufffd' : char);
  const decoded = item => encodedFonts.has(item.fontName || '') ? [...item.str].map(decodeChar).join('') : item.str;
  const fonts = mathFonts(positioned.map(item => ({ ...item, str: decoded(item) })), names), groups = layout.lines.map(() => []);
  for (const item of positioned) {
    let nearest = -1, distance = Infinity;
    layout.lines.forEach((line, index) => {
      const delta = Math.abs(item.transform[5] - line.y);
      if (delta < distance && delta <= tolerance && item.transform[4] >= line.xMin - 2
        && item.transform[4] + Math.abs(item.width) <= line.xMax + 2) { nearest = index; distance = delta; }
    });
    if (nearest >= 0) groups[nearest].push(item);
  }
  const rows = layout.lines.map((line, index) => {
    const tokens = groups[index].sort((a, b) => a.transform[4] - b.transform[4]);
    let cursor = 0;
    const mapped = tokens.map(item => {
      const value = item.str.replace(/[ \t]+/g, ' ').trim();
      const start = line.text.indexOf(value, cursor);
      if (start >= 0) cursor = start + value.length;
      const speechText = decoded(item).replace(/[ \t]+/g, ' ').trim();
      const marks = bars.get(item) || item.mathBarOffsets;
      let decorated = '';
      if (marks?.length) {
        let offset = 0;
        for (const char of item.str) {
          decorated += marks.includes(offset) ? '\\bar{' + char.normalize('NFKC') + '}'
            : encodedFonts.has(item.fontName || '') ? decodeChar(char) : char;
          offset += char.length;
        }
      }
      return { item, start, end: start + value.length, speechText, decorated, repaired: speechText !== value, unsafe: speechText.includes('\ufffd'),
        math: fonts.has(item.fontName) || (mathGlyph.test(speechText) && !prose(speechText)) || speechText !== value };
    });
    if (!mapped.length || mapped.some(token => token.start < 0)
      || (referenceMarkerLine(line.text) !== null && !mapped.some(token => token.math))) {
      return { line, mapped: [], display: false, analysisText: '' };
    }
    // Text-layer selections can expose one shared fallback font. Recover short
    // script labels only from their smaller size and proximity to a math atom.
    mapped.forEach((token, i) => {
      let previous = mapped[i - 1];
      const label = token.item.str.trim();
      const shortMark = options.academicMathStyle === 'concise' && /^(?:[*∗⋆⊤′″]|'{1,2})$/.test(label);
      if (!previous || label.length > 12) return;
      const parenthesized = options.academicMathStyle === 'concise' && /^\(\s*(?:[A-Za-zα-ωΑ-Ω]|\d+)\s*\)$/u.test(token.speechText.normalize('NFKC'));
      // Either script may come first in the text layer; use the shared baseline.
      const anchor = previous.script && mapped[i - 2];
      if (anchor && ((parenthesized && previous.script === '_')
        || (previous.parenthesizedUpper && token.item.transform[5] < anchor.item.transform[5]))) previous = anchor;
      if (!parenthesized && !shortMark && !/^[A-Za-z0-9]+(?:\s*[,+−-]\s*[A-Za-z0-9]+)*$/.test(label)) return;
      const base = previous.item, script = token.item;
      if (parenthesized && (!previous.math || !/^[A-Za-zα-ωΑ-Ω]$/u.test(previous.speechText.normalize('NFKC'))
        || script.transform[5] <= base.transform[5])) return;
      const baseHeight = Math.abs(base.height || base.transform[3]);
      const scriptHeight = Math.abs(script.height || script.transform[3]);
      const gap = script.transform[4] - base.transform[4] - Math.abs(base.width);
      const shift = Math.abs(script.transform[5] - base.transform[5]);
      if ((previous.math || /^[A-Za-z]$/.test(base.str.trim())) && scriptHeight < baseHeight * .85
        && gap >= -baseHeight * .3 && gap <= baseHeight * .7 && shift > baseHeight * .02 && shift < baseHeight * .7) {
        previous.math = true;
        token.math = true;
        token.script = script.transform[5] < base.transform[5] ? '_' : '^';
        token.parenthesizedUpper = parenthesized;
      }
    });
    // Shared fallback fonts also hide operators and script digits. Join them
    // only inside a math-anchored run; ordinary prose still ends the run.
    let candidates = [];
    const finishCandidates = () => {
      if (candidates.some(token => token.math)
        && candidates.some(token => mathOperator.test(token.speechText))) {
        candidates.forEach((token, index) => {
          // Do not absorb a prose article such as "a" before a styled variable.
          if (!token.math && /^[A-Za-z]$/.test(token.item.str.trim())
            && !mathOperator.test(candidates[index - 1]?.speechText || '')
            && !mathOperator.test(candidates[index + 1]?.speechText || '')
            && candidates[index - 1]?.speechText !== '('
            && candidates[index + 1]?.speechText !== ')') return;
          token.math = true;
        });
      }
      candidates = [];
    };
    for (const token of mapped) {
      if (token.math || /^[A-Za-z]$/.test(token.item.str.trim())
        || /^(?:[A-Za-z]\s*)?\(\s*(?:[A-Za-z\u0391-\u03c9]|\d+)\s*\)$/.test(token.speechText)
        || /^[\s\d()[\]{}+*\-\u2212=<>/|\u2264\u2265\u2248\u2260\u00d7\u00f7\u00b1\u2213\u2208\u2209]+$/.test(token.speechText)) candidates.push(token);
      else finishCandidates();
    }
    finishCandidates();
    // Plain-font standalone equations need an operator and no prose words.
    const analysisText = mapped.map(token => token.speechText).join(' ');
    const plainEquation = /[=\u2264\u2265\u2248\u2260]/.test(analysisText)
      && /[A-Za-z\u0370-\u03ff\u{1d400}-\u{1d7ff}]/u.test(analysisText) && !prose(analysisText)
      && (analysisText.match(/[A-Za-z]+/g) || []).every(word => word.length === 1 || /^(?:min|max|sin|cos|tan|log|exp|lim|sqrt)$/i.test(word));
    const neutral = value => /^[\s\d()[\]{},.;:+*\-\u2212=<>/|\u2264\u2265\u2248\u2260\u00d7\u00f7\u00b1\u2213\u2208\u2209]+$/.test(value);
    const mathFunction = value => /^(?:min|max|sin|cos|tan|log|exp|lim|sqrt)$/.test(value.trim());
    const display = plainEquation || mapped.every(token => token.math || neutral(token.speechText) || mathFunction(token.speechText));
    if (display) mapped.forEach(token => { token.math = true; });
    return { line, mapped, display, analysisText, repaired: mapped.some(token => token.repaired), equation: plainEquation || /[=\u2264\u2265\u2248\u2260\u222b-\u2233]/.test(analysisText),
      supported: plainEquation || mapped.some(token => token.repaired || fonts.has(token.item.fontName) || mathGlyph.test(token.item.str)) };
  });
  const complex = text => {
    if (structuredMathSpeech(text.trim().replace(/[,;.]$/, ''), false, true) !== null) return false;
    const value = text.normalize('NFKC').replace(/\s/g, '');
    return complexListeningMath(text) || value.length > 24 || /[\u220f\u2211\u222b-\u2233]/.test(value)
      || (/\|[^|]+\|/.test(value) && (value.match(/[=<>\u2264\u2265\u2248\u2260]/g) || []).length > 1)
      || (value.length > 16 && (value.match(/[=+\-\u2212\u2264\u2265/|]/g) || []).length >= 3);
  };
  // Recover limits, numerators and equation numbers around damaged display math.
  // Grow only through adjacent, short math-only rows in the same column.
  const satellite = row => row.mapped.length && !prose(row.analysisText)
    && /^[\sA-Za-z\d\u0370-\u03ff\u2200-\u22ff\ufffd()[\]{},.;:+*/=<>-]+$/.test(row.analysisText)
    && (row.analysisText.match(/[A-Za-z]+/g) || []).every(word => word.length <= 2);
  for (let i = 0; i < rows.length; i++) {
    if (!rows[i].display || !rows[i].repaired) continue;
    const anchor = rows[i].line;
    for (const step of [-1, 1]) {
      let previous = anchor;
      for (let j = i + step; j >= 0 && j < rows.length; j += step) {
        const row = rows[j], line = row.line;
        const number = /^\(\d{1,3}\)$/.test(row.analysisText.replace(/\s/g, ''));
        if (!satellite(row) || Math.abs(previous.y - line.y) > height * 2.6
          || line.xMax < anchor.xMin - height || line.xMin > anchor.xMax + (number ? height * 10 : height)) break;
        row.display = true; row.mapped.forEach(token => { token.math = true; });
        previous = line;
      }
    }
  }
  // Group adjacent display rows within one column before deciding complexity;
  // fractions, limits and equation numbers must not leak as isolated audio.
  for (const indices of pdfDisplayBlocks(rows, { height, twoColumn: layout.twoColumn, pageWidth: layout.pageWidth })) {
    const block = indices.map(i => rows[i]);
    if (filtering && block.some(row => row.supported) && block.some(row => row.equation)
      && (skipAll || block.length > 1 || complex(block.map(row => row.analysisText).join(' ')))) {
      block.forEach((row, i) => { row.skipDisplay = true; row.continuation = i > 0; });
    }
  }
  const { markNumberedDisplays, addProseRuns } = require('./pdf-numbered-displays');
  markNumberedDisplays(rows, height, options, complex, layout);
  // Prefer the same line or preceding prose. A page starting with formulas
  // uses the following prose; formula glyphs alone do not identify a language.
  let context = '';
  for (const row of rows) {
    if (!row.display && prose(row.line.text)) context = row.line.text;
    row.noticeContext = context;
  }
  context = '';
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (!row.display && prose(row.line.text)) context = row.line.text;
    row.noticeContext ||= context;
  }
  const changes = [];
  for (const row of rows) {
    const { line, mapped } = row;
    const runs = [];
    for (const token of mapped) {
      if (token.start >= row.labelStart) continue;
      if (!token.math) continue;
      const last = runs.at(-1);
      if (last && !line.text.slice(last.end, token.start).trim()) last.end = token.end;
      else runs.push({ start: token.start, end: token.end });
    }
    const selected = runs.filter(run => {
      const tokens = mapped.filter(token => token.start >= run.start && token.end <= run.end);
      const source = tokens.map(token => token.speechText).join(' ');
      const expression = tokens.map(token => token.script ? `${token.script}{${token.decorated || token.speechText}}` : token.decorated || token.speechText).join(' ');
      run.omit = row.skipDisplay || tokens.some(token => token.unsafe) || (skipAll && row.supported !== false)
        || (filtering && !row.display && complex(expression.replace(/\\bar\{([^{}]+)\}/g,'$1')));
      if (run.omit) return true;
      const shortLabel = options.academicMathStyle === 'concise' && conciseMathLabels(greekMathCommands(source)).changed;
      const local = contextualMathOptions(options, line.text.slice(0, run.start) || row.noticeContext, line.text.slice(run.end));
      const bracketed = /^[\[({]/.test(source.trim());
      if (!mathOperator.test(source) && !tokens.some(token => token.repaired || token.script || token.decorated) && !shortLabel && !bracketed) return false;
      const spoken = mathSpeech(expression, { ...local, academicMathMode:'all', academicSkipNotice:true, literalMathSets:true });
      if (!spoken || spoken === 'Formula.' || spoken === '公式。') return false;
      run.speech = spoken;
      return true;
    });
    if (row.labelStart != null) selected.push({ start: row.labelStart, end: line.text.length, speech: '' });
    if (options.academicMathStyle === 'concise' && !row.skipDisplay) addProseRuns(line, selected);
    if (!selected.length) continue;
    const notice = row.continuation ? '' : omission('formula', options, row.noticeContext);
    let text = '', offset = 0;
    const edits = [];
    for (const run of selected) {
      text += line.text.slice(offset, run.start);
      const before = text.trim() ? text : rows[rows.indexOf(row) - 1]?.line.text || '';
      const prefix = run.omit && notice ? text.trimEnd().length : text.length;
      offset = run.end;
      if (!run.omit) text += ' ' + run.speech + ' ';
      else if (notice) {
        const ending = formulaNoticeEnding(notice, line.text.slice(offset));
        const spoken = formulaNoticeWithPause(notice, before).replace(notice, ending.notice);
        text = text.trimEnd() + spoken.replace(/^(?=Formula|公式)/, ' ') + ' ';
        offset += ending.consumed;
      } else text += ' ';
      edits.push({ start: run.start, end: offset, text: text.slice(prefix),
        omitted: run.omit, notice: omission('formula', options, row.noticeContext) });
    }
    text = (text + line.text.slice(offset)).replace(/[ \t]+/g, ' ').trim();
    changes.push({ source: line.text, text, edits, xMin: line.xMin, y: line.y,
      omitted: mapped.filter(token => selected.some(run => run.omit && token.start >= run.start && token.end <= run.end))
        .map(token => ({ str: token.item.str, x: token.item.transform[4], y: token.item.transform[5] })) });
  }
  // Extraction may already have joined a hyphenated word across these rows.
  // Keep an exact whole-line alias, never replace an uncertain prose substring.
  for (let i = 0; i < rows.length; i++) {
    const group = [rows[i].line];
    while (i + 1 < rows.length && /[A-Za-z]-$/.test(rows[i].line.text) && /^[a-z]/.test(rows[i + 1].line.text)) group.push(rows[++i].line);
    if (group.length < 2) continue;
    const transformed = group.map(line => changes.find(change => change.source === line.text && change.y === line.y && change.xMin === line.xMin));
    const join = lines => lines.join('\n').replace(/([A-Za-z])-\n(?=[a-z])/g, '$1');
    for (const change of transformed.filter(Boolean)) {
      change.joinedSource = join(group.map(line => line.text));
      change.joinedText = join(group.map((line, index) => transformed[index]?.text ?? line.text));
    }
  }
  return changes;
}

function applyPdfMathChanges(text, changes = []) {
  // Replace verified complete source lines after outline/selection/footnote
  // filtering. Keep uncertain partial matches instead of deleting nearby prose.
  const bySource = new Map();
  for (const change of changes) {
    for (const [source, replacement] of [[change.source, change.text], [change.joinedSource, change.joinedText]]) {
      if (typeof source !== 'string') continue;
      if (bySource.has(source) && bySource.get(source) !== replacement) bySource.set(source, null);
      else if (!bySource.has(source)) bySource.set(source, replacement);
    }
  }
  return String(text).split('\n').map(line => {
    const trimmed = line.trim();
    const replacement = bySource.get(trimmed);
    if (typeof replacement === 'string') return replacement;
    // Layout extraction joins hyphenated prose across PDF lines. Preserve that
    // join when an inline formula earlier on the same line was transformed.
    const joined = changes.filter(change => /[A-Za-z]-$/.test(change.source)
      && trimmed.startsWith(change.source.slice(0, -1)) && /^[a-z]/.test(trimmed.slice(change.source.length - 1)));
    if (joined.length === 1) return joined[0].text.replace(/-$/, '') + trimmed.slice(joined[0].source.length - 1);
    return line;
  }).join('\n').trim();
}

module.exports = { pdfMathChanges, applyPdfMathChanges, pdfFontNames, normalizePdfReferenceRows, encodedMathFonts };
