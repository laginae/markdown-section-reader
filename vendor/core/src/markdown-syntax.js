'use strict';

const blank = value => value.replace(/[^\r\n]+/g, run => ' '.repeat(run.length));

function escaped(text, at) {
  let n = 0;
  while (text[at - n - 1] === '\\') n++;
  return n % 2 !== 0;
}

// Search in source order, remembering missing closers too. Unmatched openers
// must not rescan the rest of a long note on every occurrence.
function mathCloser(text) {
  const next = new Map();
  return (start, mark) => {
    const close = mark === '\\(' ? '\\)' : mark === '\\[' ? '\\]' : mark;
    const from = start + mark.length;
    if (mark === '$' && /\s/.test(text[from] || '')) return -1;
    let end = next.get(close) ?? -1;
    if (end < from) {
      end = text.indexOf(close, from);
      while (end !== -1 && escaped(text, end)) end = text.indexOf(close, end + 1);
      if (end === -1) end = Infinity;
      next.set(close, end);
    }
    if (end === Infinity) return -1;
    if (mark === '$' && (end === from || /\s/.test(text[end - 1]) || /[$\d]/.test(text[end + 1] || '')
      || /[\r\n]/.test(text.slice(from, end)))) return -1;
    return end + close.length;
  };
}

function* mathRanges(text) {
  const token = /\\[^]|\$\$?/g, close = mathCloser(text);
  let match;
  while ((match = token.exec(text))) {
    const mark = match[0], start = match.index;
    if (mark[0] !== '$' && mark !== '\\(' && mark !== '\\[') continue;
    const end = close(start, mark);
    if (end < 0) continue;
    token.lastIndex = end;
    yield { start, end, content: text.slice(start + mark.length, end - mark.length), inline: mark === '$' || mark === '\\(' };
  }
}

function inlineCloser(text) {
  const runs = /`+|[\r\n]/g, pairs = new Map();
  let scanned = 0;
  return (from, width) => {
    if (from <= scanned) return pairs.get(from) ?? -1;
    pairs.clear();
    runs.lastIndex = from;
    const last = new Map([[width, from]]);
    let run;
    while ((run = runs.exec(text)) && run[0][0] === '`') {
      const size = run[0].length;
      if (size === width) return runs.lastIndex;
      if (last.has(size)) pairs.set(last.get(size), runs.lastIndex);
      last.set(size, runs.lastIndex);
    }
    // No closing run: keep the other pairs for the rest of this line.
    scanned = run ? runs.lastIndex : text.length;
    return -1;
  };
}

function propertiesEnd(text) {
  const start = /^\uFEFF?---[ \t]*(?:\r\n?|\n)/.exec(text);
  if (!start) return 0;
  // A later horizontal rule is not proof of properties. Skip YAML comments
  // before testing the first field: a Markdown heading may itself contain ':'.
  const lines = /[^\r\n]+/g;
  lines.lastIndex = start[0].length;
  let properties = false, needsCloser = false, line;
  while ((line = lines.exec(text))) {
    // Even a comments-only closed block may contain private properties.
    if (/^(?:---|\.\.\.)[ \t]*$/.test(line[0])) return lines.lastIndex;
    if (properties || needsCloser) continue;
    const value = line[0].trimStart();
    if (!value || value.startsWith('#')) continue;
    properties = /^(?:[^:].*?:(?:\s|$)|[{\[])/.test(value);
    // A Markdown list after a rule is not an incomplete properties map.
    needsCloser = /^(?:[!&]|[-?](?:\s|$)|[|>][+-]?\d*\s*$)/.test(value);
    if (!properties && !needsCloser) return 0;
  }
  // Fail closed for an unterminated properties block.
  return properties ? text.length : 0;
}

// Preserve UTF-16 offsets, including CRLF, before slicing any selection.
function maskMarkdownNonSpeech(input, options = {}) {
  return maskSource(String(input ?? ''), options);
}

function maskSource(text, { preserveCode = false }, onCode) {
  const token = /^ {0,3}(?:`{3,}|~{3,})|\\[^]|<!--|%%|`+|\$\$?/gm;
  const closeMath = mathCloser(text), closeInline = inlineCloser(text);
  const result = [];
  let cursor = 0, mathStart = -1, mathEnd = 0, comment = -1;
  function hide(start, end) {
    result.push(text.slice(cursor, start), blank(text.slice(start, end)));
    cursor = token.lastIndex = end;
  }
  const props = propertiesEnd(text);
  if (props) hide(0, props);
  else if (text[0] === '\uFEFF') text = ' ' + text.slice(1);
  let match;
  while ((match = token.exec(text))) {
    const [value] = match, start = match.index;
    if (value[0] === '\\' || value[0] === '$') {
      if (start >= mathEnd && (value[0] === '$' || value === '\\(' || value === '\\[')) {
        mathStart = start;
        mathEnd = closeMath(start, value);
      }
      continue;
    }
    if (value === '<!--') {
      const end = text.indexOf('-->', token.lastIndex);
      token.lastIndex = end < 0 ? text.length : end + 3;
      if (comment < 0) hide(start, token.lastIndex);
      continue;
    }
    if (value === '%%') {
      if (comment >= 0) {
        // Math embedded in an outer comment cannot reopen the hidden text.
        if (start < mathEnd && comment < mathStart) continue;
        hide(comment, token.lastIndex);
        comment = -1;
      } else {
        if (start < mathEnd) {
          const next = text.indexOf('%%', token.lastIndex);
          // A lone percent pair in math is literal, but a nested $term$
          // inside a comment can look like the end of the outer formula.
          if (next < 0) continue;
          if (next >= mathEnd) {
            if (text[mathEnd - 1] !== '$' || !/^[\w\\{][^$\r\n]*\$[ \t]*$/.test(text.slice(mathEnd, next))) continue;
            mathEnd = next + 2;
          }
        }
        comment = start;
      }
      continue;
    }
    const mark = value.trim();
    const lineStart = start === 0 || /[\r\n]/.test(text[start - 1]);
    if (mark.length >= 3 && lineStart && (mark[0] === '~' || !/^[^\r\n`]*`/.test(text.slice(token.lastIndex)))) {
      const close = mark[0] === '~' ? /^ {0,3}(~{3,})[ \t]*$/gm : /^ {0,3}(`{3,})[ \t]*$/gm;
      close.lastIndex = token.lastIndex;
      let end;
      while ((end = close.exec(text)) && end[1].length < mark.length) { /* shorter fence */ }
      const after = end ? close.lastIndex : text.length;
      mathEnd = 0;
      if (preserveCode || comment >= 0) token.lastIndex = after;
      else hide(start, after);
    } else if (start >= mathEnd) {
      const end = closeInline(token.lastIndex, mark.length);
      if (end >= 0) {
        if (comment < 0) onCode?.(token.lastIndex - mark.length, end, mark.length);
        token.lastIndex = end;
      }
    }
  }
  if (comment >= 0) hide(comment, text.length);
  return result.length ? result.join('') + text.slice(cursor) : text;
}

function maskMarkdownRange(raw, source, offset, options) {
  const value = String(raw ?? '');
  if (typeof source !== 'string') return maskMarkdownNonSpeech(value, options);
  let start = offset;
  if (Number.isInteger(start) && start >= 0 && start <= source.length) {
    if (!source.startsWith(value, start)) {
      const spaces = /^\s*/.exec(source.slice(start))[0].length;
      if (source.startsWith(value, start + spaces)) start += spaces;
      else start = -1;
    }
  } else start = -1;
  if (start < 0 || start > source.length) {
    start = source.indexOf(value);
    if (start < 0 || source.indexOf(value, start + 1) >= 0) return '';
  }
  return maskMarkdownNonSpeech(source, options).slice(start, start + value.length);
}

// Keep inline code opaque through the speech pass (including tables, links
// and math). A caller using presentation cleanup alone keeps the backticks.
function cleanMarkdownPresentation(input, render) {
  const text = String(input ?? ''), code = [], math = [];
  let marker = '\uE000';
  while (text.includes(marker)) marker += marker;
  const spans = [];
  const masked = maskSource(text, {}, (start, end, width) => spans.push({ start, end, width }));
  function protect(source, ranges, kind, parts) {
    let result = '', cursor = 0;
    for (const { start, end, width } of ranges) {
      const trim = width && render ? width : 0;
      parts.push(source.slice(start + trim, end - trim));
      result += source.slice(cursor, start) + marker + kind + parts.length + marker;
      cursor = end;
    }
    return result + source.slice(cursor);
  }
  function restore(source, kind, parts) {
    if (!parts.length) return source;
    return source.replace(new RegExp(marker + kind + '(\\d+)' + marker, 'g'), (match, id) => parts[id - 1] ?? match);
  }
  const raw = protect(masked, spans, 'c', code);
  const value = protect(raw, mathRanges(raw), 'm', math)
    // Keep the note body where the author put it, without spelling the marker.
    .replace(/^ {0,3}\[\^[^\s\[\]]{1,128}\]:[ \t]*/gm, '')
    .replace(/(^|[^\\])(?:\[\^[^\s\[\]]{1,128}\])+/gm, '$1')
    .replace(/(^|[^\\\w])\^\[([^\[\]\n]+)\]/gm, '$1 $2 ')
    .replace(/(^|[^\w=])==(?=\S)((?:[^\n=]|=(?!=))*?[^\s=])==(?![\w=])/gm, '$1$2')
    .replace(/^[ \t]*(?:>(?!=)[ \t]*)+(?:\[![\w-]+\][+-]?[ \t]*)?/gm, '')
    .replace(/^([ \t]*[-+*][ \t]+)\[[ xX]\][ \t]+/gm, '$1')
    .replace(/^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,}|={3,})$/gm, '')
    .replace(/(?:^|[ \t])\^[\w-]+[ \t]*$/gm, '')
    .replace(/^ {0,3}\[(?!\^)[^\]\n]+\]:[ \t]+\S+[^\n]*$/gm, '')
    .replace(/(!?)\[([^\[\]\n]+)\]\((?:[^()\n]|\([^()\n]*\))*\)/g,
      (whole, image, label) => image ? ' ' : /^\d+(?:[\s,;–—\-]+\d+)*$/.test(label) ? '[' + label + ']' : label)
    .replace(/(!?)\[([^\[\]\n]+)\]\[([^\[\]\n]*)\]/g,
      (whole, image, label, id) => image ? ' ' : /^[\d,;–—\s-]+$/.test(label) || /^[\d,;–—\s-]+$/.test(id) ? whole : label);
  const presented = restore(value, 'm', math);
  return restore(render ? render(presented) : presented, 'c', code);
}

function stripPresentationMarks(value) {
  const closing = new Set(Array.from(value.matchAll(/<\/([a-z][\w-]*)\s*>/gi), match => match[1].toLowerCase()));
  return value.replace(/<\/?([A-Za-z][A-Za-z0-9-]*)(?:[ \t]+[A-Za-z_:][\w:.-]*[ \t]*=[^<>\n]*)?[ \t]*\/?>/g,
    (whole, tag) => closing.has(tag.toLowerCase()) || /[=/]/.test(whole) || /^(br|hr|img|wbr|input)$/i.test(tag) ? ' ' : whole)
    .replace(/\*+|~+|_+/g, (mark, start, raw) => {
      const left = raw[start - 1] || '', right = raw[start + mark.length] || '';
      if (mark === '*' && ((/[\w)]/.test(left) && /[\w(]/.test(right)) || (/\s/.test(left) && /\s/.test(right)))) return mark;
      if (mark === '~') return mark;
      return mark === '_' && /[A-Za-z0-9]/.test(left) && /[A-Za-z0-9]/.test(right) ? ' ' : '';
    });
}

module.exports = { maskMarkdownNonSpeech, maskMarkdownRange, cleanMarkdownPresentation, stripPresentationMarks, mathRanges };
