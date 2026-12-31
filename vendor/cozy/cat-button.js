'use strict';

function floatingStyle(value) {
  return value === 'cat-static' || value === 'cat-animated' || value === 'cat-full' ? value : 'standard';
}

// Self-contained artwork: no image URLs, HTML parsing or document-wide IDs.
// Use the button's own document so pop-out windows work too.
function catFace(doc) {
  const ink = '#442831';
  function node(parent, tag, attrs) {
    const el = doc.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
    if (parent) parent.appendChild(el);
    return el;
  }
  const face = node(null, 'svg', { viewBox:'0 0 64 64', class:'cozy-cat-face',
    'aria-hidden':'true', focusable:'false', 'stroke-linecap':'round', 'stroke-linejoin':'round' });
  const path = (parent, d, fill, width=0) => node(parent, 'path',
    { d, fill, stroke:width ? ink : 'none', 'stroke-width':width });
  const band = 'M7 35C7 -6 57 -6 57 35';
  path(face, band, 'none', 8);
  node(face, 'path', { d:band, fill:'none', stroke:'#ff8071', 'stroke-width':3.4 });
  path(face, 'M10 27Q7 8 12 8Q16 7 24 15Q32 13 40 15Q48 7 52 8Q57 8 54 27Q61 40 53 50Q46 59 32 59Q18 59 11 50Q3 40 10 27Z', '#ffb057', 3);
  path(face, 'M13 23L12.5 13Q15 12 20 18Z M51 23L51.5 13Q49 12 44 18Z', '#ff8471');
  path(face, 'M29 15.5Q32 15 35 15.5L34 23Q32 27 30 23Z M21 19L25 17L27 22Q26 26 23 23Z M43 19L39 17L37 22Q38 26 41 23Z', '#dc6728');
  path(face, 'M14 48Q18 41 26 43Q32 37 38 43Q46 41 50 48Q45 57.5 32 57.5Q19 57.5 14 48Z', '#fff1d6');
  path(face, 'M16 33Q20.5 39 25 33 M39 33Q43.5 39 48 33', 'none', 3).setAttribute('class','cozy-cat-listen');
  const awake = node(face, 'g', { class:'cozy-cat-awake' });
  for (const x of [20.5,43.5]) {
    node(face,'ellipse',{cx:x,cy:41,rx:4,ry:2,fill:'#f58357'});
    node(awake,'ellipse',{cx:x,cy:33,rx:3.6,ry:4.5,fill:ink});
    node(awake,'circle',{cx:x-1,cy:31.5,r:1.2,fill:'#fff'});
  }
  path(face, 'M29 40Q32 38.5 35 40Q35 42 32 43Q29 42 29 40Z', ink);
  path(face, 'M25 45Q28 49 32 44Q36 49 39 45', 'none', 2.35);
  const pads = node(face,'g',{class:'cozy-cat-earphones'});
  for (const x of [7,57]) {
    const pad = node(pads,'g',{transform:'rotate('+(x<32?5:-5)+' '+x+' 36)'});
    node(pad,'rect',{x:x-4.75,y:25,width:9.5,height:22,rx:4.6,fill:'#fa635e',stroke:ink,'stroke-width':2.8});
    node(pad,'path',{d:'M'+(x-1.5)+' 30v6',stroke:'#ffb5a0','stroke-width':2.1});
  }
  return face;
}

// Keep the button and its event handlers stable across progress and state updates.
function petSettings(s={}) {
  return {
    catSize:[48,64,80].includes(s.catSize)?s.catSize:64,
    catMotion:['off','gentle','lively'].includes(s.catMotion)?s.catMotion:'gentle',
    catDrag:s.catDrag===true, catSleep:s.catSleep!==false,
  };
}

function fullCat(doc) {
  const root=doc.createElementNS('http://www.w3.org/2000/svg','svg');
  for(const [key,value] of Object.entries({viewBox:'0 0 80 80',class:'cozy-cat-face cozy-pet','aria-hidden':'true',
    focusable:'false',stroke:'#442831','stroke-width':2.3,'stroke-linejoin':'round','stroke-linecap':'round'})) root.setAttribute(key,value);
  const draw=(d,fill,parent=root,width=2.3)=>{
    const p=doc.createElementNS(root.namespaceURI,'path');
    p.setAttribute('d',d);p.setAttribute('fill',fill);p.setAttribute('stroke-width',width);parent.append(p);
  };
  const group=name=>{
    const g=doc.createElementNS(root.namespaceURI,'g');g.setAttribute('class',name);root.append(g);return g;
  };
  const tail=group('cozy-pet-tail');
  draw('M47 64Q64 67 68 52C69 44 78 47 77 55Q75 75 47 73Z','#ffaf4c',tail);
  draw('M67 56L75 59M64 62L69 67','none',tail,2.7);
  draw('M16 71Q8 65 16 52L22 36H49L55 51Q65 73 49 73Z','#f89436');
  draw('M19 66Q25 37 43 42Q53 52 52 67Z','#fff0cf');
  draw('M13 71C12 62 26 62 26 72Q25 76 17 75Q12 75 13 71M43 72C43 63 57 62 57 71Q57 76 48 75Q43 75 43 72','#ffca81');
  const head=group('cozy-pet-head'),portrait=catFace(doc);
  portrait.setAttribute('x','9');portrait.setAttribute('y','-1');
  portrait.setAttribute('width','52');portrait.setAttribute('height','52');
  portrait.setAttribute('class','cozy-pet-portrait');portrait.setAttribute('stroke','none');head.append(portrait);
  const book=group('cozy-pet-book');
  draw('M35 53Q25 47 12 49L15 66Q26 66 35 71Q44 66 55 66L58 49Q44 47 35 53Z','#55b1a7',book);
  draw('M35 54V70M15 51Q25 51 32 55M38 55Q45 51 55 51','none',book,1.6);
  draw('M23 57L28 59M23 61L28 63','none',book,1.3);
  draw('M11 55C19 50 23 59 18 62Q11 66 10 59ZM59 55C51 50 47 59 52 62Q59 66 60 59Z','#ffe0a3',book);
  return root;
}

// Capture on the existing button. Suppress only the pointer click resulting
// from a drag, never a later keyboard activation.
function bindPetDrag(button,move) {
  let start,dragged=false;
  button.addEventListener('pointerdown',e=>{
    if(e.button!==0 || e.isPrimary===false)return;
    dragged=false;
    if(button.dataset.petDrag!=='true')return;
    const rect=button.getBoundingClientRect();
    start={id:e.pointerId,x:e.clientX,y:e.clientY,left:rect.left,bottom:rect.bottom};
    if (Number.isInteger(e.pointerId)) {
      try { button.setPointerCapture?.(e.pointerId); }
      catch (error) {
        if (error.name !== 'NotFoundError') throw error;
        start = null; // The pointer was released before capture.
      }
    }
  });
  button.addEventListener('pointermove',e=>{
    if(!start || start.id!==e.pointerId)return;
    const dx=e.clientX-start.x,dy=e.clientY-start.y;
    if(!dragged && Math.hypot(dx,dy)<6)return;
    dragged=true;
    move({x:start.left+dx,bottom:start.bottom+dy});
  });
  for(const type of ['pointerup','pointercancel','lostpointercapture'])button.addEventListener(type,e=>{
    if(e.pointerId===start?.id)start=null;
  });
  button.addEventListener('click',e=>{
    if(dragged && e.detail){e.preventDefault();e.stopImmediatePropagation();}
    dragged=false;
  },true);
}

function floatingIconTarget(button, value, phase, settings={}) {
  const style = floatingStyle(value);
  const pet=style==='cat-full';
  if (pet !== (button.dataset?.cozyCat==='cat-full') && button.dataset?.cozyCat) {
    button.replaceChildren();
    delete button.dataset.cozyCat;
    delete button.dataset.catPhase;
    delete button.dataset.petDrag;
    delete button.dataset.petMotion;
    delete button.dataset.petSleep;
    button.style.removeProperty('--cozy-pet-size');
  }
  if (pet) {
    const prefs=petSettings(settings);
    if(button.dataset.petMotion!==prefs.catMotion) button.dataset.petMotion=prefs.catMotion;
    if(button.dataset.petSleep!==String(prefs.catSleep))button.dataset.petSleep=String(prefs.catSleep);
    if(button.dataset.petDrag!==String(prefs.catDrag))button.dataset.petDrag=String(prefs.catDrag);
    const size=prefs.catSize+'px';
    if(button.style.getPropertyValue('--cozy-pet-size')!==size)button.style.setProperty('--cozy-pet-size',size);
  }
  if (style === 'standard') {
    if (button.dataset?.cozyCat) {
      button.replaceChildren();
      delete button.dataset.cozyCat;
      delete button.dataset.catPhase;
    }
    return button;
  }
  if (!button.dataset.cozyCat) {
    const badge = button.ownerDocument.createElement('span');
    badge.className = 'cozy-cat-action';
    badge.setAttribute('aria-hidden','true');
    button.replaceChildren(pet?fullCat(button.ownerDocument):catFace(button.ownerDocument),badge);
    delete button.dataset.icon;
  }
  if (button.dataset.cozyCat !== style) button.dataset.cozyCat = style;
  if (button.dataset.catPhase !== phase) button.dataset.catPhase = phase;
  return button.lastElementChild;
}

function finishPet(button) {
  if (!button || button.dataset.cozyCat!=='cat-full' || button.dataset.petMotion==='off') return;
  const doc=button.ownerDocument, win=doc.defaultView;
  if(doc.hidden || !win?.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) return;
  const r=button.getBoundingClientRect();
  if(!r.width || !r.height) return;
  const end=doc.createElement('span');
  end.setAttribute('aria-hidden','true');end.className='cozy-pet-finish';
  end.style.left=r.left+'px';end.style.top=r.top+'px';end.style.width=r.width+'px';
  end.appendChild(fullCat(doc)); doc.body.appendChild(end);
  win.setTimeout(()=>end.remove(),650);
}

module.exports = { finishPet, floatingStyle, floatingIconTarget, petSettings, bindPetDrag };
