'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readerHost, deferred, tick } = require('./helpers/reader-host.cjs');
const sample = { audio: Buffer.alloc(16), duration: 1 };
const changed = { key: 'mimo-api-key' };
const played = f => f.messages.filter(m => m.type === 'audio');

test('打开面板或收到密钥通知不读取密钥；离线朗读不受影响', async t => {
  let reads = 0;
  const f = readerHost({ secrets: { get: async () => { reads++; } } });
  t.after(() => f.dispose());
  await f.open(); await f.api.startReading('from'); await tick();
  const id = f.api.getState().session.id;
  f.events.secret(changed);
  assert.equal(f.api.getState().session.id, id);
  assert.equal(reads, 0); assert.equal(played(f).length, 1);
});

test('等待视图或密钥期间外部更换密钥使原启动失效', async t => {
  for (const waitView of [true, false]) {
    const gate = deferred();
    let reads = 0;
    const f = readerHost({ settings: { engine: 'mimo' }, viewGate: waitView ? gate : undefined,
      secrets: { get: async () => { reads++; return gate.promise; } } });
    t.after(() => f.dispose());
    const start = f.api.startReading('from'); await tick();
    f.events.secret(changed); gate.resolve('fake-old'); await start; await tick();
    assert.equal(reads, waitView ? 0 : 1); assert.equal(f.calls.syntheses, 0);
    assert.equal(f.api.getState().state, 'idle'); assert.equal(played(f).length, 0);
  }
});

test('移除前先终止 MiMo 在途和排队任务，写入期间不能使用旧密钥', async t => {
  const late = deferred(), removed = deferred(), signals = [];
  let reads = 0, deletes = 0;
  const f = readerHost({ settings: { engine: 'mimo', buffering: 'continuous', chunkLimit: 120 },
    text: '# Example\n\n' + 'This is only a fictional test sentence. '.repeat(30), confirm: '移除',
    secrets: { get: async () => { reads++; return 'fictional-key'; },
      delete: async key => { assert.equal(key, changed.key); deletes++; await removed.promise; } },
    synthesize: async (_, settings, signal) => { signals.push(signal); return late.promise; } });
  t.after(() => f.dispose());
  await f.api.startReading('from'); await tick();
  assert.equal(signals.length, 2); assert.ok(f.api.getState().session.total > 2);
  f.events.secret({ key: 'unrelated' }); assert.ok(signals.every(s => !s.aborted));
  const deleting = f.commands.get('mdReader.removeKey')(); await tick();
  assert.equal(deletes, 1); assert.ok(signals.every(s => s.aborted));
  await f.api.startReading('from'); assert.equal(reads, 1);
  late.resolve(sample); removed.resolve(); await deleting; await tick();
  assert.equal(f.api.getState().mimoKeyConfigured, false);
  assert.equal(played(f).length, 0); assert.equal(signals.length, 2);
  assert.equal(f.api.getState().trace.some(e => e.type === 'synthesized'), false);
  assert.doesNotMatch(JSON.stringify([f.messages, f.api.getState()]), /fictional-key|fictional test sentence/);
});

test('替换后即使换回同一密钥也不能复用旧音频；旧导入不得覆盖新设置', async t => {
  const imported = deferred(), writes = [];
  const f = readerHost({ settings: { engine: 'mimo' }, input: 'fake-second', importKey: () => imported.promise,
    secrets: { get: async () => 'fake-first', store: async (_, value) => writes.push(value) } });
  t.after(() => f.dispose());
  await f.api.startReading('from'); await tick(); assert.equal(played(f).length, 1);
  const importing = f.commands.get('mdReader.importObsidianKey')();
  await f.commands.get('mdReader.setKey')();
  assert.equal(f.api.getState().session, null); assert.equal(f.api.getState().mimoKeyConfigured, true);
  imported.resolve('fake-outdated'); await importing;
  assert.deepEqual(writes, ['fake-second']); assert.deepEqual(f.calls.writes, []);
  f.events.secret(changed);
  await f.api.startReading('from'); await tick();
  assert.equal(f.calls.syntheses, 2); assert.equal(played(f).length, 2);
  assert.doesNotMatch(JSON.stringify([f.messages, f.api.getState(), f.errors]), /fake-/);
});

test('卸载时中断在途合成并等待释放，不再启动或播放', async () => {
  const late = deferred(), closing = deferred();
  let active;
  const f = readerHost({ synthesize: async (_, settings, signal) => { active = signal; return late.promise; },
    disposeSpeech: () => closing.promise });
  await f.api.startReading('from'); await tick();
  const done = f.deactivate(); assert.ok(active.aborted); assert.equal(done, closing.promise);
  late.resolve(sample); closing.resolve(); await done; await tick();
  await f.api.startReading('from');
  assert.equal(f.calls.syntheses, 1); assert.equal(played(f).length, 0);
  f.dispose();
});

test('暂停期间外部移除密钥：不能恢复旧音频或接受旧播放器事件', async t => {
  const f = readerHost({ settings: { engine: 'mimo' }, secrets: { get: async () => 'fake-first' } });
  t.after(() => f.dispose());
  await f.api.startReading('from'); await tick();
  const { token } = played(f)[0];
  await f.receive({ type: 'playing', token }); await f.commands.get('mdReader.pause')();
  assert.equal(f.api.getState().state, 'paused');
  f.events.secret(changed);
  await f.commands.get('mdReader.pause')(); await f.receive({ type: 'ended', token }); await tick();
  assert.equal(f.api.getState().session, null); assert.equal(f.api.getState().state, 'idle');
  assert.equal(played(f).length, 1); assert.equal(f.messages.some(m => m.type === 'resume'), false);
});
