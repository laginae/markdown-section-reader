'use strict';
globalThis.MarkdownReaderPreviewControls = ({ content, send, player, clearHeadingSelection }) => {
  const root = document.createElement('div'); root.id = 'floating-reader'; root.hidden = true;
  root.setAttribute('role', 'group'); root.setAttribute('aria-label', '悬浮朗读控制');
  const button = (parent, id, text, label) => {
    const el = document.createElement('button'); el.type = 'button'; el.id = id; el.textContent = text;
    el.title = label; el.setAttribute('aria-label', label); parent.append(el); return el;
  };
  const primary = button(root, 'floating-toggle', '▶', '从本节开始朗读');
  const extra = document.createElement('div'); extra.className = 'floating-extra'; root.append(extra);
  const back = button(extra, 'floating-backward', '−5', '后退五秒');
  const forward = button(extra, 'floating-forward', '+5', '前进五秒');
  const stop = button(extra, 'floating-stop', '■', '停止朗读');
  const optional = [
    ['previous','|◀','上一句或小段'],['next','▶|','下一句或小段'],['replay','↺','重听当前小段'],
    ['locate','◎','定位朗读位置'],['skipGap','»','跳过间隔'],['exitPractice','×','退出跟读']
  ].map(([action,symbol,label])=>[button(extra,'floating-'+action,symbol,label),action]);
  document.body.append(root);
  const cat=globalThis.CozyCat;
  const pin=pos=>{
    const width=primary.offsetWidth;
    const x=Math.min(window.innerWidth-width-12,Math.max(Math.min(window.innerWidth-width-12,216),pos.x));
    root.style.right=Math.max(6,window.innerWidth-width-x-4)+'px';
    root.style.bottom=Math.min(Math.max(6,window.innerHeight-pos.bottom-4),Math.max(6,window.innerHeight-root.offsetHeight-8))+'px';
  };
  cat?.bindPetDrag(primary,pin);
  window.addEventListener('resize',()=>{if(root.style.right)pin(primary.getBoundingClientRect());});
  let shortcutOrder = '';
  let state = {}, pending = false, pointerSession, lastFeedback = '';
  function paint() {
    const active = ['playing', 'paused', 'ready', 'loading'].includes(state.state) && !!state.session;
    root.hidden = state.sameDocument !== true || state.preferences?.floatingButton === false;
    root.dataset.state = state.state || 'idle';
    const heading = state.headings?.find(h => h.id === state.selected);
    const label = active ? state.state === 'paused' ? '继续朗读' : state.state === 'ready' ? '播放朗读' : '暂停朗读'
      : `从${heading ? '“' + heading.title + '”' : '文档开头'}开始朗读`;
    primary.title = active ? `${label}（空格）` : label; primary.setAttribute('aria-label', label);
    const prefs=state.preferences||{};
    const paused=state.state==='paused' || state.state==='ready';
    if(primary.dataset.catPhase!=='idle' && state.state==='complete') cat?.finishPet(primary);
    const phase=!active?'idle':paused?'paused':state.practice?.waiting?'resting':state.state==='loading'?'loading':'playing';
    const target=cat?.floatingIconTarget(primary,active?prefs.floatingButtonStyle:'standard',phase,prefs)||primary;
    if(!prefs.catDrag || primary.dataset.cozyCat!=='cat-full') {root.style.right='';root.style.bottom='';}
    target.textContent = active && ['playing', 'loading'].includes(state.state) ? 'Ⅱ' : '▶';
    primary.disabled = pending || state.state === 'loading' && !state.session;
    extra.hidden = !active;
    back.disabled = forward.disabled = pending || !['playing', 'paused'].includes(state.state);
    stop.disabled = pending || !active;
    const selected=state.preferences?.quickActions || [];
    if (shortcutOrder!==selected.join()) {
      shortcutOrder=selected.join();
      for (const id of new Set(selected)) {
        const entry=optional.find(pair=>pair[1]===id);
        if (entry) extra.append(entry[0]);
      }
    }
    for(const [el,id] of optional) {
      el.hidden=!selected.includes(id);
      el.disabled=pending || !active || el.hidden
        || (id==='previous' && (state.session.index<=0 || state.practice && !state.practice.canPrevious))
        || (id==='next' && state.session.index+1>=state.session.total)
        || (id==='skipGap' && (!state.practice?.waiting || state.state==='paused'))
        || (id==='exitPractice' && !state.practice)
        || (id==='replay' && state.state==='loading');
    }
    if (state.practice?.waiting) back.disabled=forward.disabled=true;
    const feedback = { visible: !root.hidden, doubleClickRead: state.preferences?.doubleClickRead !== false,
      action: active ? 'pause' : 'read', label, active, canSeek: !back.disabled };
    const signature = JSON.stringify([state.revision, feedback]);
    if (signature !== lastFeedback) { lastFeedback = signature; send('previewControlsRendered', feedback); }
  }
  function action(name, e, source = 'floating') {
    if (pending || state.sameDocument !== true || source === 'floating' && root.hidden) return;
    if (e.detail && pointerSession !== state.session?.id) return;
    player.prime();
    const active = ['playing', 'paused', 'ready', 'loading'].includes(state.state) && !!state.session;
    if (name === 'toggle' && active && state.state === 'ready' && state.session.surface === 'preview') { player.resume(); return; }
    pending = true; paint();
    send('previewControl', { action: name === 'toggle' ? active ? 'pause' : 'read' : name, sessionId: state.session?.id, id: state.selected,
      ...(source === 'keyboard' ? { source: 'keyboard' } : {}) });
  }
  for (const [el, name] of [[primary, 'toggle'], [back, 'seekBackward'], [forward, 'seekForward'], [stop, 'stop'],...optional]) {
    el.addEventListener('pointerdown', e => { if (e.button === 0) { pointerSession = state.session?.id; e.preventDefault(); } });
    el.addEventListener('pointercancel', () => { pointerSession = undefined; });
    el.addEventListener('click', e => { e.stopPropagation(); action(name, e); });
    el.addEventListener('keydown', e => { if ([' ', 'Enter'].includes(e.key) && e.repeat) e.preventDefault(); });
  }
  window.addEventListener('keydown', e => {
    if (!['Space'].includes(e.code) && ![' ', 'Spacebar'].includes(e.key)) return;
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const target = e.target?.closest ? e.target : document.activeElement;
    if (target?.closest('button,a,input,select,textarea,summary,audio,video,[role="button"],[role="link"],[role="textbox"],[role="combobox"],[role="slider"],[role="spinbutton"],[role="switch"],[role="checkbox"],[role="radio"]')) return;
    const editable = target?.closest('[contenteditable]');
    if (editable && editable.getAttribute('contenteditable') !== 'false') return;
    if (state.sameDocument !== true || !state.session || !['playing', 'paused', 'ready', 'loading'].includes(state.state)) return;
    // 暂停/继续与悬浮控件使用同一入口；悬浮按钮隐藏时仍可用，长按也不重复切换或滚动。
    e.preventDefault();
    if (!e.repeat) action('toggle', e, 'keyboard');
  });
  content.addEventListener('dblclick', e => {
    const heading = e.target.closest('[data-heading]');
    if (!heading || state.sameDocument !== true || state.preferences?.doubleClickRead === false || e.button !== 0
      || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.target.closest('a,button,input,select,textarea,[contenteditable="true"]')) return;
    e.preventDefault(); player.prime(); clearHeadingSelection(); send('readHeading', { id: heading.dataset.heading });
  });
  return { update: m => { state = m; pending = false; paint(); } };
};
