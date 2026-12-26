'use strict';
const { test }=require('node:test'), assert=require('node:assert/strict');
const {readerHost,tick}=require('./helpers/reader-host.cjs');

async function setup(t) {
  const host=readerHost();t.after(()=>host.dispose());await host.open();
  const revision=host.api.getState().revision;
  host.setup=(mode,gap='0')=>host.receive({type:'practiceSetup',revision,mode,gap});
  host.read=mode=>host.receive({type:'read',revision,mode});
  host.audio=()=>host.messages.filter(m=>m.type==='audio');
  host.control=action=>host.receive({type:'practiceControl',action,revision,sessionId:host.api.getState().session.id});
  host.finish=async()=>{
    const token=host.audio().at(-1).token;
    await host.receive({type:'playing',token});
    await host.receive({type:'ended',token,time:10});
    await host.receive({type:'ended',token,time:10});
    await tick();
  };
  return host;
}

test('three plays reuse each prepared result, and the next session is ordinary',async t=>{
  const f=await setup(t);
  await f.setup('3');await f.read('section');await tick();
  const length=f.api.getState().session.total;
  assert.ok(length>=2);
  for(let i=0;i<length*3;i++)await f.finish();
  assert.equal(f.api.getState().state,'complete');
  assert.equal(f.calls.syntheses,length);
  assert.equal(f.audio().length,length*3);
  assert.equal(new Set(f.audio().map(m=>m.token)).size,length*3);
  await f.read('section');await tick();assert.equal(f.api.getState().practice,null);
});

test('a paused gap cannot skip or revive audio after Stop',async t=>{
  const f=await setup(t);
  await f.setup('loop','3');await f.read('section');await tick();
  await f.finish();
  assert.ok(f.api.getState().practice.waiting);
  await f.receive({type:'pause'});await f.control('skipGap');await tick();
  assert.equal(f.audio().length,1);
  await f.receive({type:'pause'});await f.control('skipGap');await tick();
  assert.equal(f.audio().length,2);assert.equal(f.calls.syntheses,1);
  await f.finish();await f.receive({type:'stop'});await tick();
  assert.equal(f.api.getState().state,'idle');assert.equal(f.audio().length,2);
});

test('local previews and loops never widen or retain an editor selection',async t=>{
  const f=await setup(t);
  const revision=f.api.getState().revision;
  await f.receive({type:'spokenPreview',mode:'section',revision});
  assert.match(f.messages.at(-1).text,/Public chapter/);
  await f.setup('selection');await f.read('section');await f.read('selection');await tick();
  assert.equal(f.calls.syntheses,0);assert.equal(f.calls.voices,0);
  const from=f.doc.getText().indexOf('public example'),to=from+'public example'.length;
  f.doc.offsetAt=p=>p.character;
  f.editor.selection={start:{character:from},end:{character:to}};
  await f.receive({type:'spokenPreview',mode:'selection',revision});
  assert.equal(f.messages.at(-1).text,'public example');
  assert.equal(f.calls.syntheses,0);
  await f.read('selection');await tick();
  const s=f.api.getState().session;
  assert.deepEqual([s.from,s.to],[from,to]);
  await f.finish();assert.equal(f.api.getState().practice.pass,2);
  assert.equal(f.calls.syntheses,1);
  await f.control('exitPractice');await f.finish();assert.equal(f.api.getState().state,'complete');
});

test('invalid or stale commands cannot arm practice or write arbitrary preferences',async t=>{
  const f=await setup(t);
  await f.receive({type:'practiceSetup',mode:'loop',gap:'1',revision:-1});
  await f.setup('anything');
  assert.equal(f.api.getState().nextPractice,undefined);
  for(const value of ['bad','constructor',null]) await f.receive({type:'setting',name:'floatingAction1',value});
  assert.equal(f.calls.writes.length,0);
  await f.receive({type:'setting',name:'floatingAction1',value:'replay'});
  assert.equal(f.api.getState().preferences.quickActions[0],'replay');
});
