'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const { readerHost, tick, deferred } = require('./helpers/reader-host.cjs');

test('the timer stops after the current segment without preparing another one', async t => {
  const f = readerHost({ text: '# Public\n\n' + 'Another short test sentence. '.repeat(100),
    quickPick: async picks => picks.find(p => p.afterSegment) });
  t.after(() => f.dispose());
  await f.api.startReading('from'); await tick();
  const { token } = f.messages.findLast(m => m.type === 'audio');
  assert.ok(f.api.getState().session.segments > 1);
  await f.receive({ type: 'playing', token });
  await f.commands.get('mdReader.sleepTimer')();
  await f.receive({ type: 'ended', token });
  await tick();
  assert.equal(f.api.getState().state, 'idle');
  assert.equal(f.calls.syntheses, 1);
});

test('a pending timer picker cannot stop a later session', async t => {
  const wait = deferred();
  const f = readerHost({ quickPick: () => wait.promise });
  t.after(() => f.dispose());
  await f.api.startReading('from'); await tick();
  const pending = f.commands.get('mdReader.sleepTimer')();
  await f.commands.get('mdReader.stop')();
  await f.api.startReading('from'); await tick();
  wait.resolve({ afterSegment: true }); await pending;
  const { token } = f.messages.findLast(m => m.type === 'audio');
  await f.receive({ type: 'playing', token });
  await f.receive({ type: 'ended', token }); await tick();
  assert.equal(f.api.getState().state, 'complete');
});

test('a minute timer can be cancelled before it fires', async t => {
  let pick = 0, cancelled = false;
  const f = readerHost({ quickPick: async items => {
    if (!pick++) return items.find(v => v.minutes === 15);
    cancelled = items.at(-1).label === '取消定时';
    return items.at(-1);
  } });
  t.after(() => f.dispose());
  await f.api.startReading('from'); await tick();
  await f.commands.get('mdReader.sleepTimer')();
  await f.commands.get('mdReader.sleepTimer')();
  assert.ok(cancelled);
  assert.deepEqual(f.errors, []);
});
