'use strict';

const styled = /[\u{1d400}-\u{1d7ff}]/u;
const atom = c => styled.test(c) && /^[A-Za-z\u0391-\u03c9]$/u.test(c.normalize('NFKC'));
const { pdfDrawingEvidence } = require('./pdf-paper');

function pdfBarOffsets(items, list, ops, evidence) {
  const marks = new Map();
  if (!list?.fnArray || !ops || !items.some(i => styled.test(i.str))) return marks;
  const bars = new Map(), above = new Map(), widths = new Map(), candidates = [];
  const insert = (map,y,v) => { const k=Math.floor(y/8); if (!map.has(k)) map.set(k,[]); map.get(k).push(v); };
  const nearby = (map,lo,hi,visit) => {
    for (let k=Math.floor(lo/8); k<=Math.floor(hi/8); k++) for (const v of map.get(k)||[]) if (visit(v)) return true;
    return false;
  };
  for (const rule of (evidence || pdfDrawingEvidence(list,ops)).rules) {
    if (rule.filled && rule.thickness > 0) insert(bars,rule.y,rule);
  }
  if (!bars.size) return marks;
  for (const item of items) {
    const t=item.transform, s=item.str?.trim();
    if (!s || !t || !Number.isFinite(t[4]+t[5]) || Math.abs(t[5])>1e7 || t[1] || t[2] || !(item.width>0) || !(item.height>0) || item.height>200) continue;
    const x=t[4], y=t[5], h=item.height, w=item.width;
    if (s.length<24 && (styled.test(s) || /^[a-zA-Z0-9]$/.test(s))) insert(above,y,{x,y,w,h});
    if (!styled.test(s)) continue;
    const chars=[...s], first=chars[0], last=chars.at(-1), pad=item.str.indexOf(s);
    const key=c=>(item.fontName||'')+':'+c;
    if (chars.length===1 && atom(first)) {
      widths.set(key(first),w/h);
      candidates.push({item,c:first,idx:pad,side:'solo',x,y,h,w,key:key(first)});
    } else {
      if (atom(first) && /^[\s=+\-−<>≤≥\u0d45-\u0d52]/u.test(s.slice(first.length)))
        candidates.push({item,c:first,idx:pad,side:'left',x,y,h,w,key:key(first)});
      if (atom(last) && /[\s=+\-−<>≤≥\u0d45-\u0d52]$/u.test(s.slice(0,-last.length)))
        candidates.push({item,c:last,idx:pad+s.length-last.length,side:'right',x,y,h,w,key:key(last)});
    }
  }
  for (const v of candidates) {
    // Never estimate the position of a letter inside a compound text span.
    // At a span edge require the measured width of the same glyph and font.
    const w=v.side==='solo'?v.w:widths.get(v.key)*v.h;
    if (!(w>=v.h*.24 && w<=v.h*1.15)) continue;
    const x=v.side==='right'?v.x+v.w-w:v.x, lo=v.y+v.h*.65, hi=v.y+v.h*1.1;
    nearby(bars,lo,hi,b=>{
      if (b.y<lo || b.y>hi || b.thickness>v.h*.14 || Math.abs(b.width-w)>w*.25
        || Math.abs(b.x-x)>v.h*.14 || Math.abs(b.x+b.width-x-w)>v.h*.14) return false;
      // A second math atom above a short rule is evidence for a fraction.
      if (nearby(above,b.y,b.y+v.h*1.25,a=>a.y>b.y && a.y<b.y+v.h*1.25 && a.x<x+w*.8 && a.x+a.w>x+w*.2)) return false;
      if (!marks.has(v.item)) marks.set(v.item,[]);
      marks.get(v.item).push(v.idx); return true;
    });
  }
  return marks;
}

module.exports = { pdfBarOffsets };
