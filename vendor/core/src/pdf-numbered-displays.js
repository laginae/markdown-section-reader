'use strict';

const number = /\(\s*\d{1,3}\s*[a-z]?\s*\)\s*$/i;
const relation = /[=<>≤≥≈≠∑∫∈∉⊂⊆]/u;
function mathOnly(row) {
  const text = row.line.text.normalize('NFKC').replace(number, '');
  return row.mapped.length && !/[\u3400-\u9fff]/.test(text) && text.length < 320
    && (text.match(/[a-z]{2,}/gi) || []).every(word => /^(?:and|or|if|for|min|max|sup|inf|exp|log|lim|sin|cos|tan|arg|det|sqrt|proj)$/i.test(word)
      || word.length <= 2 && /[\u{1d400}-\u{1d7ff}]/u.test(row.line.text));
}

function detachedLabel(row, height) {
  const match = row.line.text.match(number);
  if (!match) return false;
  if (!match.index) return true;
  const at = row.mapped.findIndex(token => token.start === match.index);
  if (at < 1) return false;
  const before = row.mapped[at - 1].item, after = row.mapped[at].item;
  return after.transform[4] - before.transform[4] - Math.abs(before.width) >= height * 1.3;
}

// A wide equation may have been split at the page midpoint, then ordered by
// column. Require an isolated number and a relation on the same physical band.
function markNumberedDisplays(rows, height, options, complex, layout) {
  const skip = options.academicMathMode === 'skip' || options.mathReadingLanguage === 'skip';
  const smart = options.academicMathMode === 'smart';
  let block = [];
  function finish() {
    const group = block;
    block = [];
    if (!group.length) return;
    const labels = group.filter(row => detachedLabel(row, height));
    if (!labels.length) return;
    const equations = group.filter(row => relation.test(row.line.text) && row.supported);
    // Midway numeric labels are handled by the stricter two-sided rule in pdf-math.
    // For an independent label across the gutter, require a shared baseline and
    // surrounding full-width content. Otherwise it might be part of another column.
    if (!equations.length || !labels.every(label => equations.some(row => {
      if (Math.abs(label.line.y-row.line.y) > height * .45 || label.line.xMax < row.line.xMax-height) return false;
      const middle = layout.pageWidth/2;
      if (!layout.twoColumn || row.line.xMin >= middle || label.line.xMin < middle) return true;
      return rows.some(({line})=>Math.abs(line.y-row.line.y)<height*6 && line.xMax-line.xMin > layout.pageWidth*.62);
    }))) return;
    const body = group.filter(row => !/^\(\s*\d{1,3}\s*[a-z]?\s*\)$/i.test(row.line.text));
    if (!body.length) return;
    const multi = body.length > 1;
    const omit = skip || smart && (multi || complex(body[0].line.text.replace(number, ''))
      || /\b(?:or|and|if|for)\b/i.test(body[0].line.text));
    if (omit) {
      group.forEach((row, i) => {
        row.skipDisplay = row.display = true;
        row.continuation = i !== 0;
        row.mapped.forEach(token => { token.math = true; });
      });
    } else if (options.academicMathStyle === 'concise') {
      for (const row of labels) row.labelStart = row.line.text.match(number).index;
    }
  }
  // A split label can follow the next paragraph in logical column order.
  // Reunite only nearby formula rows, never adjacent prose from another column.
  const ordered = rows.slice();
  for (let i = 1; i < ordered.length; i++) {
    const label = ordered[i];
    if (!/^\(\s*\d{1,3}\s*[a-z]?\s*\)$/i.test(label.line.text) || mathOnly(ordered[i - 1])) continue;
    const y = label.line.y;
    const nearby = ordered.slice(Math.max(0, i - 8), i).reverse();
    const index = nearby.findIndex(row => Math.abs(row.line.y - y) < height * .4 && row.equation && mathOnly(row));
    if (index < 0 || nearby.slice(0, index).some(row => Math.abs(row.line.y - y) < height && !mathOnly(row))) continue;
    const move = [label];
    if (ordered[i+1] && Math.abs(ordered[i+1].line.y-y) < height * 1.2 && mathOnly(ordered[i+1]) && !ordered[i+1].equation) move.push(ordered[i+1]);
    ordered.splice(i, move.length);
    ordered.splice(i-index, 0, ...move);
  }
  for (const row of ordered) {
    if (!mathOnly(row)) { finish(); continue; }
    if (block.length && !block.some(other => Math.abs(other.line.y - row.line.y) <= height * 3)) finish();
    block.push(row);
    if (block.length >= 64) finish();
  }
  finish();
}

function addProseRuns(line, selected) {
  if (/^a\s+b\s+s\s+t\s+r\s+a\s+c\s+t$/i.test(line.text) && !selected.length) {
    selected.push({start:0,end:line.text.length,speech:'Abstract.'});
    return;
  }
  // Retain in-text references; don't match arbitrary parenthetical values.
  const pattern = /(?:\b(?:Eqs?\.|equations?)|公式|式)\s*\(\s*\d{1,3}\s*[a-z]?\s*\)(?:\s*[-–—]\s*\(\s*\d{1,3}\s*[a-z]?\s*\))?/gi;
  for (const match of line.text.matchAll(pattern)) {
    const start = match.index, end = start + match[0].length;
    if (selected.some(r=>start<r.end && end>r.start)) continue;
    const chinese = match[0].includes('式');
    const numbers = [...match[0].matchAll(/\(\s*(\d{1,3})\s*([a-z]?)\s*\)/gi)].map(m=>(m[1]+' '+m[2]).trim());
    const label = chinese ? '式 ' : numbers.length > 1 || /^eq(?:uation)?s/i.test(match[0]) ? 'equations ' : 'equation ';
    selected.push({start,end,speech:label+numbers.join(chinese?' 到 ':' to ')});
  }
  if (selected.length>1) selected.sort((a,b)=>a.start-b.start);
}

module.exports = { markNumberedDisplays, addProseRuns };
