'use strict';

const { groupItemsIntoLines } = require('./pdf-layout');
const { academicOptions, skipTable, mathSpeech } = require('./academic-speech');
const { formatTableForSpeech } = require('./text-cleaning');
const figureTitle = /^(?:fig(?:ure)?\.?\s*\d+[a-z]?\s*[:.：]|图\s*\d+\s*[.:：\s])/i;
const tableTitle = /^(?:table\s+(?:\d+|[IVXLCDM]+)|表\s*[\d一二三四五六七八九十]+)\s*(?:[.:：]|$)/i;
const compact = s => s.normalize('NFKC').replace(/[\s\u00ad]/g, '');
const signature = s => [...compact(s)].sort().join('');
const joinLines = lines => lines.map(l => l.text).join('\n').replace(/([A-Za-z])-\n(?=[a-z])/g, '$1');

// A narrow article-information rail can start far from the page midpoint.
// Split only parallel baselines with a verified gap at the abstract heading.
function separateAbstract(layout, items) {
  const { lines, pageWidth: width } = layout;
  if (!width || !lines?.length) return layout;
  const start = lines.findIndex(l => /^(?:articleinfo(?:rmation)?|keywords?:?)abstract$/i.test(compact(l.text)));
  if (start < 0) return layout;
  const header = lines[start];
  const right = items.find(i => i.transform && Math.abs(i.transform[5] - header.y) < 3 && /^abstract$/i.test(compact(i.str || '')));
  const split = right?.transform[4];
  if (!(split > width * .22 && split < width * .65)) return layout;
  const leftLines = [], rightLines = [];
  let end = start;
  while (end < lines.length && end - start < 64) {
    const line = lines[end];
    if ((end > start && (lines[end - 1].y - line.y > 26 || lines[end - 1].y < line.y))
      || line.xMin >= split - 3 || line.xMax <= split) break;
    const spans = items.filter(i => i.transform && i.str?.trim() && Math.abs(i.transform[5] - line.y) < 4);
    const left = spans.filter(i => i.transform[4] < split - 3);
    const body = spans.filter(i => i.transform[4] >= split - 3);
    if (!left.length || !body.length || left.some(i => i.transform[4] + i.width > split - 6)) break;
    const make = part => part.length === 1 ? [{text:part[0].str.trim(), xMin:part[0].transform[4],
      xMax:part[0].transform[4]+part[0].width, y:part[0].transform[5]}] : groupItemsIntoLines(part,width,{splitColumns:false});
    const a = make(left), b = make(body);
    if (a.length !== 1 || b.length !== 1 || compact(a[0].text+b[0].text) !== compact(line.text)) return layout;
    leftLines.push(a[0]); rightLines.push(b[0]); end++;
  }
  if (leftLines.length < 3 || !leftLines.some(l => /keywords?:?/i.test(compact(l.text)))) return layout;
  const ordered = [...lines.slice(0,start), ...leftLines, ...rightLines, ...lines.slice(end)];
  return { ...layout, lines:ordered, text:joinLines(ordered) };
}

function needsGraphics(layout) {
  return layout.lines.some(l => tableTitle.test(l.text) || figureTitle.test(l.text));
}

function horizontal(args, ops) {
  const [codes, points] = args;
  if (typeof codes === 'number') {
    const path = points?.[0];
    if (points?.length === 1 && path?.length === 6 && path[0] === 0 && path[3] === 1) return [path[1],path[2],path[4],path[5]];
  } else if (codes?.length === 2 && codes[0] === ops.moveTo && codes[1] === ops.lineTo && points?.length === 4) return points;
  return null;
}

// Inspect only drawing primitives: never evaluate PDF actions, links or scripts.
function drawingEvidence(list, ops) {
  const forms = [], rules = [], stack = [];
  let transform = [1,1,0,0], form = null, depth = 0;
  for (let i = 0; i < list.fnArray.length; i++) {
    const op = list.fnArray[i], args = list.argsArray[i] || [];
    if (op === ops.paintFormXObjectBegin) {
      if (!depth++) form = { paths:0, runs:0, text:'' };
    } else if (op === ops.paintFormXObjectEnd && depth) {
      if (!--depth && form.paths >= 4 && form.runs >= 3 && form.text.length >= 8 && form.text.length <= 24000) forms.push(compact(form.text));
    } else if (depth) {
      if (op === ops.constructPath) form.paths++;
      if (op === ops.showText && Array.isArray(args[0]) && form.text.length <= 24000) {
        form.text += args[0].map(glyph => glyph?.unicode || '').join('');
        form.runs++;
      }
    } else if (op === ops.save) stack.push(transform);
    else if (op === ops.restore) transform = stack.pop() || null;
    else if (op === ops.transform && transform) {
      const [sx,sy,tx,ty] = transform, [a,b,c,d,e,f] = args;
      transform = !b && !c && a>0 && d>0 ? [sx*a,sy*d,tx+sx*e,ty+sy*f] : null;
    } else if (op === ops.constructPath && transform) {
      const segment = horizontal(args,ops);
      if (!segment) continue;
      const [a,b,c,d] = segment, [sx,sy,tx,ty] = transform;
      if (Math.abs(b-d)*sy < .6 && Math.abs(a-c)*sx > 8) rules.push({ x:tx+sx*Math.min(a,c), end:tx+sx*Math.max(a,c), y:ty+sy*b });
    }
  }
  return { forms, rules };
}

function figureRows(layout, items, forms) {
  const captions = layout.lines.filter(l => figureTitle.test(l.text));
  const found = new Set();
  if (!captions.length || !forms.length) return found;
  let text = '';
  const offsets = new Map();
  for (let i=0; i<items.length; i++) { offsets.set(text.length,i); text += compact(items[i].str); }
  offsets.set(text.length,items.length);
  for (const form of forms.slice(0,64)) {
    const start = text.indexOf(form);
    if (!form || start < 0 || start !== text.lastIndexOf(form) || !offsets.has(start) || !offsets.has(start+form.length)) continue;
    const subset = items.slice(offsets.get(start),offsets.get(start+form.length));
    if (subset.length < 3 || subset.length>24000) continue;
    const bottom = Math.min(...subset.map(i=>i.transform[5])), top = Math.max(...subset.map(i=>i.transform[5]));
    const left = Math.min(...subset.map(i=>i.transform[4])), right = Math.max(...subset.map(i=>i.transform[4]+i.width));
    if (!captions.some(c => bottom>c.y && bottom-c.y < 64 && c.xMin < right && c.xMax > left)) continue;
    const selected = layout.lines.filter(l => l.y >= bottom-4 && l.y <= top+4 && l.xMin >= left-3 && l.xMax <= right+3);
    // Layout may reorder columns or rotate axis ticks. All characters must still be accounted for.
    if (signature(selected.map(l=>l.text).join('')) !== signature(form)) continue;
    for (const line of selected) found.add(line);
  }
  return found;
}

function cellText(items) {
  const lines = [];
  for (const item of items.slice().sort((a,b) => b.transform[5]-a.transform[5])) {
    const row = lines.at(-1);
    if (row && row[0].transform[5]-item.transform[5] < 4) row.push(item);
    else lines.push([item]);
  }
  return lines.map(row => row.sort((a,b)=>a.transform[4]-b.transform[4]).map(i=>i.str.trim()).join(' '))
    .join('\n').replace(/([A-Za-z])-\n(?=[a-z])/g,'$1').replace(/\s+/g,' ').normalize('NFKC')
    .replace(/\s+([,.;:])/g,'$1').replace(/(\d)\.\s+(?=\d)/g,'$1.')
    .replace(/([−-])\s+(?=\d)/g,'$1').trim();
}

function tableGrid(title, bands, items, layout, options) {
  const top = bands.find(b => b.y < title.y && title.y-b.y < 64 && b.parts.length >= 2
    && Math.abs(b.parts[0].x-title.xMin) < 14 && b.parts.every((p,i,a)=>!i || Math.abs(p.x-a[i-1].end)<1));
  if (!top || top.parts.length > 24) return null;
  const cols = top.parts, left = cols[0].x, right = cols.at(-1).end;
  const barriers = [top];
  for (const b of bands) {
    if (b.y >= top.y) continue;
    const parts = b.parts.filter(p => p.x >= left-1 && p.end <= right+1);
    if (!parts.length) continue;
    const borders = cols.map(c => parts.some(p=>Math.abs(c.x-p.x)<1 && Math.abs(c.end-p.end)<1));
    if (barriers.at(-1).y-b.y>180 || !borders.some(Boolean) || barriers.length === 1 && !borders.every(Boolean)) break;
    barriers.push({y:b.y,borders});
  }
  if (barriers.length < 3 || !barriers.at(-1).borders.every(Boolean)) return null;
  const bottom = barriers.at(-1).y, headerBottom = barriers[1].y;
  const inside = items.filter(i=>i.transform[5]<top.y && i.transform[5]>bottom && i.transform[4]>=left-1 && i.transform[4]<right);
  if (inside.length > 5000 || barriers.length > 200) return null;
  const rows = layout.lines.filter(l => l.y<top.y && l.y>bottom && l.xMin>=left-2 && l.xMax<=right+2);
  if (!rows.length || layout.lines.indexOf(rows.at(-1))-layout.lines.indexOf(rows[0])+1 !== rows.length) return null;
  // A clipped layout must never recover additional cells from the full text layer.
  const source = rows.map(row=>row.text).join(''), raw = inside.map(item=>item.str).join('');
  if (source.length>64000 || raw.length>64000 || signature(source)!==signature(raw)) return null;
  const cells = Array.from({length:barriers.length-1},()=>cols.map(()=>[]));
  for (const item of inside) {
    const col = cols.findIndex(c=>item.transform[4]>=c.x-1 && item.transform[4]+item.width<=c.end+1);
    const row = barriers.findIndex(b=>b.y<item.transform[5])-1;
    if (col<0 || row<0) return null;
    cells[row][col].push(item);
  }
  const headers = cells[0].map(cellText);
  if (headers.some(s=>!s) || !headers.some(s=>/\p{L}/u.test(s))) return null;
  let data, starts;
  if (barriers.length === 3) {
    // With no inner rules, every column must agree on the same row baselines.
    const ys = [];
    for (const y of inside.map(i=>i.transform[5]).filter(y=>y<headerBottom).sort((a,b)=>b-a))
      if (!ys.length || ys.at(-1)-y>4) ys.push(y);
    if (ys.length<2 || ys.length>150) return null;
    starts = [top.y,headerBottom,...ys.slice(1).map((y,i)=>(y+ys[i])/2),bottom];
    data = ys.map(y=>cells[1].map(col=>cellText(col.filter(i=>y>=i.transform[5] && y-i.transform[5]<=4))));
    if (data.some(row=>row.some(value=>!value))) return null;
  } else {
    starts = barriers.map(b=>b.y);
    data = cells.slice(1).map((row,i)=>row.map((_,j)=>{
      // Missing inner rulings identify a row-spanning cell, even if its text is vertically centered.
      let first=i+1,last=i+1;
      while (!barriers[first].borders[j]) first--;
      while (!barriers[last+1].borders[j]) last++;
      const merged = cells.slice(first,last+1).flatMap(r=>r[j]);
      return cellText(merged);
    }));
  }
  if (data.some(row=>row.filter(Boolean).length<2)) return null;
  const skip = skipTable(headers,data,options);
  const zh = /[\u3400-\u9fff]/.test(headers.join(''));
  const speech = skip ? [] : formatTableForSpeech(headers,data,{...options,academicTableMode:'all'}).split('\n')
    .map(row=>row.replace(/\b[A-Za-z]\s*[≥≤]\s*[A-Za-z]\b/g,
      expr=>mathSpeech(expr,{ ...options, mathReadingLanguage:zh?'chinese':'english', academicMathMode:'all' }))
      .replace(/≈\s*(?=[−-]?\d)/g,zh?'约为':'approximately ').replace(/−(?=\d)/g,zh?'负':'minus '));
  if (speech.length>rows.length) return null;
  return {rows, speech, starts, left, right};
}

function paperChanges(layout, items, list, ops, settings) {
  const result = new Map();
  if (!list?.fnArray || !list.argsArray || !ops || !needsGraphics(layout) || items.length>50000 || list.fnArray.length>500000) return result;
  const visible = items.filter(i=>i.str?.trim() && i.transform?.length>=6);
  const { forms, rules } = drawingEvidence(list,ops);
  for (const row of figureRows(layout,visible,forms)) result.set(row,{text:'',kind:'figure'});
  const titles = layout.lines.filter(l=>tableTitle.test(l.text));
  if (!titles.length || rules.length>3000) return result;
  const bands = [];
  for (const part of rules.sort((a,b)=>b.y-a.y||a.x-b.x)) {
    if (!bands.length || bands.at(-1).y-part.y>.7) bands.push({ y:part.y, parts:[] });
    bands.at(-1).parts.push(part);
  }
  for (const band of bands) band.parts.sort((a,b)=>a.x-b.x);
  for (const title of titles.slice(0,12)) {
    const grid = tableGrid(title,bands,visible,layout,academicOptions(settings));
    if (!grid) continue;
    const source = joinLines(grid.rows);
    if (source.split('\n').length !== grid.rows.length) continue;
    let previous = -1;
    const marks = grid.rows.map(()=>({kind:'table',text:'',source}));
    for (const [i,text] of grid.speech.entries()) {
      const top = grid.starts[i], bottom = grid.starts[i+1];
      const index = grid.rows.findIndex((row,j)=>j>previous && row.y<top && row.y>bottom);
      if (index<0) { previous = -2; break; }
      marks[index] = {kind:'table',text,source,rect:[grid.left,bottom,grid.right,top]};
      previous = index;
    }
    if (previous !== -2) grid.rows.forEach((row,index)=>result.set(row,marks[index]));
  }
  return result;
}

// Keep original lines for selection, outlines and highlighting. Never expand a
// partial reading range into a reconstructed table outside its boundaries.
function mergePaperChanges(layout, paper, changes, range) {
  if (!paper?.size) return changes;
  const included = new Map(), replacements = new Map();
  const counts = new Map(), covered = new Map(), first = new Map(), ambiguous = new Set();
  for (const line of layout.lines) counts.set(line.text,(counts.get(line.text)||0)+1);
  for (const [line,mark] of paper) {
    covered.set(line.text,(covered.get(line.text)||0)+1);
    const prior = first.get(line.text);
    if (!prior) first.set(line.text,mark);
    else if (prior.kind !== mark.kind || prior.source !== mark.source || prior.text !== mark.text) ambiguous.add(line.text);
  }
  // Text-based replacement is safe when every occurrence has the same outcome
  // inside the same region, e.g. repeated values in a skipped numeric table.
  for (const [line,mark] of paper) {
    if (counts.get(line.text) !== covered.get(line.text)) ambiguous.add(line.text);
    if (mark.kind === 'table' && ambiguous.has(line.text)) included.set(mark.source,false);
  }
  const key = r => r.y+':'+r.xMin;
  for (const [line, mark] of paper) {
    if (ambiguous.has(line.text)) continue;
    if (mark.kind === 'table') {
      if (!included.has(mark.source)) included.set(mark.source, ('\n'+range+'\n').includes('\n'+mark.source+'\n'));
      if (!included.get(mark.source)) continue;
    }
    const text = mark.text;
    replacements.set(key(line), {source:line.text, text, y:line.y, xMin:line.xMin,
      paper:mark.kind, rect:mark.rect, omitted:[], edits:[{start:0,end:line.text.length,text}]});
  }
  return changes.filter(c=>!replacements.has(key(c))).concat([...replacements.values()]);
}

module.exports = { separateAbstract, needsGraphics, paperChanges, mergePaperChanges };
