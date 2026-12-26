'use strict';

// Return source-row indices; never modify text, coordinates or the input rows.
function pdfDisplayBlocks(rows, { height = 12, twoColumn = false, pageWidth = 0 } = {}) {
  const labels = new Map(), attached = new Set();
  for (let i = 1; i + 1 < rows.length; i++) {
    const [above, label, below] = [rows[i - 1], rows[i], rows[i + 1]];
    if (!label.display || !/^\(\d{1,3}\)$/.test(label.analysisText.replace(/\s/g, ''))
      || ![above, below].every(row => row.display && row.equation && row.supported)) continue;
    const a = above.line, b = below.line, n = label.line;
    if (!(a.y >= n.y && n.y >= b.y && a.y - b.y <= height * 2.6)
      || Math.max(a.xMin, b.xMin) >= Math.min(a.xMax, b.xMax)
      || n.xMin < Math.max(a.xMax, b.xMax)
      || (twoColumn && (a.xMin < pageWidth / 2) !== (n.xMin < pageWidth / 2))) continue;
    labels.set(i - 1, i); attached.add(i);
  }
  const groups = [];
  let block = [];
  const finish = () => {
    if (block.length) groups.push(block.flatMap(i => labels.has(i) ? [i, labels.get(i)] : [i]));
    block = [];
  };
  rows.forEach((row, index) => {
    if (attached.has(index)) return;
    const previous = rows[block[block.length - 1]]?.line;
    const maxX = Math.max(...block.map(i => rows[i].line.xMax));
    if (!row.display || (previous && (previous.y - row.line.y < 0 || previous.y - row.line.y > height * 2.6
      || (maxX < row.line.xMin && !(block.some(i => rows[i].repaired)
        && /^\s*\(\d{1,3}\)\s*$/.test(row.line.text) && row.line.xMin - maxX <= height * 10))
      || Math.min(...block.map(i => rows[i].line.xMin)) > row.line.xMax))) finish();
    if (row.display) block.push(index);
  });
  finish();
  return groups;
}

module.exports = { pdfDisplayBlocks };
