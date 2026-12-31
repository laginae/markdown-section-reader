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

// Text items and PDF drawing commands use unrotated PDF coordinates, not
// viewport pixels. Avoid guessing the reading direction on rotated sheets.
function pdfPageBounds(viewport) {
  if (!viewport || Number(viewport.rotation || 0) % 360 !== 0) return null;
  const box = viewport.viewBox;
  const [x, y, right, top] = box || [0, 0, viewport.width, viewport.height];
  if (![x, y, right, top].every(Number.isFinite) || right <= x || top <= y) return null;
  return { x, y, width: right - x, height: top - y };
}

// Slice original line spans before filtering. The same text can occur in a
// running header, a table and ordinary prose. Offsets are UTF-16 like slice().
function splitPdfLines(text, selected, layout, start, omitted = new Set()) {
  const body = [], notes = [];
  const result = () => ({body:body.join('\n').trim(),notes:notes.join('\n').trim()});
  if (!layout?.lines?.length) {
    // Older callers may have only a list of notes. Never match a substring
    // or choose arbitrarily between duplicate complete lines.
    const rows = text.split('\n'), counts = new Map();
    for (const row of rows) counts.set(row.trim(),(counts.get(row.trim())||0)+1);
    const values = new Set(selected.map(line=>line.text.trim()));
    for (const row of rows) (values.has(row.trim()) && counts.get(row.trim())===1 ? notes : body).push(row);
    return result();
  }
  const source = layout.text, keep = {body:text,notes:''};
  if (!text) return keep;
  if (start == null) {
    start = source.indexOf(text);
    if (start < 0 || start !== source.lastIndexOf(text)) return keep;
  }
  if (start < 0 || !source.startsWith(text,start)) return keep;
  const wanted = new Set(selected), end = start+text.length;
  let offset = 0, joined = false, previous;
  for (let i=0; i<layout.lines.length && offset<end; i++) {
    const line = layout.lines[i], next = layout.lines[i+1];
    const wrap = /[A-Za-z]-$/.test(line.text) && /^[a-z]/.test(next?.text || '');
    const value = wrap ? line.text.slice(0,-1) : line.text;
    if (!source.startsWith(value,offset)) return keep;
    const stop = offset+value.length;
    const target = omitted.has(line) ? null : wanted.has(line) ? notes : body;
    if (target && stop>start) {
      const piece = source.slice(Math.max(start,offset),Math.min(end,stop));
      if (joined && previous===target && target.length) target[target.length-1]+=piece;
      else target.push(piece);
    }
    previous = target;
    joined = wrap;
    offset = stop+(wrap ? 0 : 1);
  }
  return offset < end ? keep : result();
}

const series = v => Array.isArray(v) || ArrayBuffer.isView(v);

// Decode only straight subpaths. PDF.js used parallel code/coordinate arrays
// before switching to [paint, [packed path], bounds].
function pathRules(args, next, ops, transform, rules) {
  const [codes, coords] = args;
  const packed = typeof codes === 'number';
  const paint = packed ? codes : next;
  const is = (...names) => paint != null && names.some(name => ops[name] === paint);
  if (is('clip','eoClip','endPath')) return;
  const fill = is('fill','eoFill','fillStroke','eoFillStroke','closeFillStroke','closeEOFillStroke');
  if (packed && !fill && !is('stroke','closeStroke') && paint !== 20 && paint !== 21) return;
  const [sx,sy,tx,ty] = transform;
  const add = (x1,y1,x2,y2,box) => {
    const x = tx + Math.min(sx*x1,sx*x2), width = Math.abs(sx*(x2-x1));
    const y = ty + Math.min(sy*y1,sy*y2), thickness = Math.abs(sy*(y2-y1));
    if (!Number.isFinite(x+y+width+thickness) || width <= 0 || rules.length > 20000) return;
    if (box ? thickness > 2 || width < thickness*4 : fill || thickness >= .6) return;
    rules.push({ x, end:x+width, y, width, thickness:box ? thickness : 0, filled:box && fill });
  };
  const decode = (opsArray, values, oldClose) => {
    let index = 0, points = [];
    const finish = () => {
      if (points.length === 2) add(...points[0],...points[1],false);
      if (points.length === 5 && points[4][0] === points[0][0] && points[4][1] === points[0][1]) points.pop();
      if (points.length === 4) {
        const [[a,b],[c,d],[e,f],[g,h]] = points;
        if ((a === c && d === f && e === g && h === b) || (a === g && b === d && c === e && f === h))
          add(a,b,e,f,true);
      }
      points = [];
    };
    for (let i=0; i<opsArray.length; i++) {
      const code = opsArray[i];
      if (packed) index = i+1;
      if (code === (packed ? 0 : ops.moveTo)) {
        finish(); points.push([values[index++],values[index++]]);
      } else if (code === (packed ? 1 : ops.lineTo)) {
        if (points.length && points.length < 6) points.push([values[index++],values[index++]]);
        else index += 2;
      } else if (packed ? code === 2 : code === ops.curveTo) {
        // A straight prefix of a curve is not a rule. Ignore lineTo until
        // the next moveTo, but keep decoding independent subpaths.
        points = [];
        index += 6;
      } else if (packed ? code === 3 && !oldClose : code === ops.curveTo2 || code === ops.curveTo3) {
        points = [];
        index += 4;
      } else if (!packed && code === ops.rectangle) {
        finish();
        const x = values[index++], y = values[index++];
        add(x,y,x+values[index++],y+values[index++],true);
      } else if (packed ? code === (oldClose ? 3 : 4) : code === ops.closePath) {
        // A lone moveTo after 3 can also be a truncated quadratic.
        if (oldClose && index < values.length && (values[index] !== 0 || index+3 >= values.length)) return false;
        finish();
      } else return false;
      if (packed) i = index-1;
    }
    if (index !== values.length) return false;
    finish();
    return true;
  };
  const read = (opsArray, values) => {
    if (!series(opsArray) || !series(values) || opsArray.length > 65536) return;
    // DrawOPS 3 is quadratic in v6. Coordinates can themselves look like
    // commands, so only retry legacy closePath on a failed whole stream.
    const start = rules.length;
    if (decode(opsArray,values,false)) return;
    rules.length = start;
    if (packed && !decode(opsArray,values,true)) rules.length = start;
  };
  if (!packed) read(codes,coords);
  else if (series(coords) && typeof coords[0] === 'number') read(coords,coords);
  else if (Array.isArray(coords)) for (const path of coords) read(path,path);
}

// Inspect only drawing primitives: never evaluate PDF actions, links or scripts.
function pdfDrawingEvidence(list, ops) {
  const forms = [], rules = [], stack = [];
  if (!list?.fnArray || !list.argsArray || !ops || list.fnArray.length > 500000) return { forms, rules };
  let transform = [1,1,0,0], form = null, depth = 0, ignored = 0;
  for (let i = 0; i < list.fnArray.length; i++) {
    const op = list.fnArray[i], args = list.argsArray[i] || [];
    if (op == null) continue;
    if (op === ops.beginGroup || op === ops.beginAnnotation) { ignored++; continue; }
    if (op === ops.endGroup || op === ops.endAnnotation) { ignored = Math.max(0,ignored-1); continue; }
    if (ignored) continue;
    if (op === ops.paintFormXObjectBegin) {
      if (!depth++) form = { paths:0, runs:0, text:'' };
    } else if (op === ops.paintFormXObjectEnd && depth) {
      if (!--depth && form.paths >= 4 && form.runs >= 3 && form.text.length >= 8 && form.text.length <= 24000 && forms.length < 64) forms.push(compact(form.text));
    } else if (depth) {
      if (op === ops.constructPath) form.paths++;
      if (op === ops.showText && Array.isArray(args[0]) && form.text.length <= 24000) {
        form.text += args[0].map(glyph => glyph?.unicode || '').join('');
        form.runs++;
      }
    } else if (op === ops.save) stack.push(transform);
    else if (op === ops.restore && stack.length) transform = stack.pop();
    else if (op === ops.transform && transform) {
      const [sx,sy,tx,ty] = transform, [a,b,c,d,e,f] = series(args) ? args : [];
      transform = b === 0 && c === 0 && a && d && [a,d,e,f].every(Number.isFinite)
        ? [sx*a,sy*d,tx+sx*e,ty+sy*f] : null;
    } else if (op === ops.constructPath && transform && series(args)) {
      pathRules(args,list.fnArray[i+1],ops,transform,rules);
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

// Three full-width booktabs rules have no column boundaries. Accept only
// persistent whitespace gutters with one complete header and aligned rows.
function booktabs(title, bands, items) {
  const start = bands.findIndex(b => b.y < title.y && title.y-b.y < 64 && b.parts.length === 1
    && Math.abs(b.parts[0].x-title.xMin) < 14 && b.parts[0].end >= title.xMax-2);
  if (start < 0) return null;
  const {x:left,end:right} = bands[start].parts[0];
  const full = [];
  for (const band of bands.slice(start)) {
    const parts = band.parts.filter(p=>p.x < right-1 && p.end > left+1);
    if (!parts.length) continue;
    if (parts.length !== 1 || Math.abs(parts[0].x-left)>1 || Math.abs(parts[0].end-right)>1) return null;
    full.push(band);
    if (full.length === 3) break;
  }
  if (full.length !== 3 || full[0].y-full[1].y>64) return null;
  const inside = items.filter(i=>i.transform[5]<full[0].y && i.transform[5]>full[2].y
    && i.transform[4]>=left-1 && i.transform[4]<right);
  if (inside.length < 6 || inside.length > 5000) return null;
  const columns = [];
  for (const item of inside.sort((a,b)=>a.transform[4]-b.transform[4])) {
    const x = item.transform[4], end = x+item.width;
    if (!(end>x && end<=right+1)) return null;
    const last = columns.at(-1);
    if (!last || x-last.end >= 10) columns.push({x,end});
    else last.end = Math.max(last.end,end);
  }
  if (columns.length<2 || columns.length>24) return null;
  const edges = [left,...columns.slice(1).map((c,i)=>(c.x+columns[i].end)/2),right];
  const parts = columns.map((_,i)=>({x:edges[i],end:edges[i+1]}));
  return full.map(b=>({y:b.y,parts}));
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

function paperChanges(layout, items, list, ops, settings, evidence) {
  const result = new Map();
  if (!list?.fnArray || !list.argsArray || !ops || !needsGraphics(layout) || items.length>50000 || list.fnArray.length>500000) return result;
  const visible = items.filter(i=>i.str?.trim() && i.transform?.length>=6);
  const { forms, rules: strokes } = evidence || pdfDrawingEvidence(list,ops);
  const rules = strokes.filter(rule => rule.width > 8);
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
    const options = academicOptions(settings);
    let grid = tableGrid(title,bands,visible,layout,options);
    if (!grid) {
      const inferred = booktabs(title,bands,visible);
      if (inferred) grid = tableGrid(title,inferred,visible,layout,options);
    }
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

module.exports = { separateAbstract, needsGraphics, pdfDrawingEvidence, pdfPageBounds, splitPdfLines, paperChanges, mergePaperChanges };
