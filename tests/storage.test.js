import test from 'node:test';
import assert from 'node:assert/strict';
import { createStorage, parseBackup } from '../src/storage.js';

function record(id, score = 100) {
  return { id, source: 'play2048.co', endedAt: '2026-12-01T12:00:00.000Z', score, maxTile: 128 };
}

function memoryApi() {
  const values = new Map();
  let failKey = null;
  let failDeleteKey = null;
  return {
    values,
    failOn(key) { failKey = key; },
    failDeleteOn(key) { failDeleteKey = key; },
    getValue(key, fallback) { return values.has(key) ? values.get(key) : fallback; },
    setValue(key, value) {
      if (key === failKey) throw new Error('存储不可写');
      values.set(key, structuredClone(value));
    },
    deleteValue(key) {
      if (key === failDeleteKey) throw new Error('存储不可删');
      values.delete(key);
    },
    listValues() { return [...values.keys()]; }
  };
}

test('a malformed record rejects the entire import before any write', () => {
  const api = memoryApi();
  const storage = createStorage(api);
  const invalid = { schemaVersion: 1, records: [record('ok'), { ...record('bad'), maxTile: 3 }] };
  assert.throws(() => storage.importBackup(JSON.stringify(invalid)), /第 2 条.*最大数字/);
  assert.deepEqual(storage.listRecords(), []);
  assert.throws(() => parseBackup('{'), /JSON/);
  assert.throws(() => parseBackup(JSON.stringify({ schemaVersion: 2, records: [] })), /版本/);
});

test('import merges by ID, reports duplicates and conflicts, and exports only records', () => {
  const storage = createStorage(memoryApi());
  const backup = JSON.stringify({ schemaVersion: 1, records: [
    record('a'), record('a'), record('a', 200), record('b', 300)
  ] });
  assert.deepEqual(storage.importBackup(backup),
    { added: 2, skipped: 1, conflicts: 1, incomplete: false, error: null });
  assert.deepEqual(storage.importBackup(JSON.stringify({ schemaVersion: 1, records: [
    record('a'), record('b', 400)
  ] })), { added: 0, skipped: 1, conflicts: 1, incomplete: false, error: null });
  storage.setTrackingState({ id: 'temporary', fingerprint: 'private-board' });
  const exported = JSON.parse(storage.exportBackup());
  assert.deepEqual(exported.records.map((item) => item.id), ['a', 'b']);
  assert.equal(JSON.stringify(exported).includes('private-board'), false);
  storage.deleteRecord('a');
  assert.deepEqual(storage.listRecords().map((item) => item.id), ['b']);
});

test('partial storage failure reports progress and a repeated import finishes', () => {
  const api = memoryApi();
  const storage = createStorage(api);
  const backup = JSON.stringify({ schemaVersion: 1, records: [record('a'), record('b')] });
  api.failOn('record:b');
  const partial = storage.importBackup(backup);
  assert.equal(partial.added, 1);
  assert.equal(partial.incomplete, true);
  assert.match(partial.error, /存储不可写/);
  api.failOn(null);
  assert.deepEqual(storage.importBackup(backup),
    { added: 1, skipped: 1, conflicts: 0, incomplete: false, error: null });
});

test('corrupt stored records cause a read error instead of an empty history', () => {
  const api = memoryApi();
  api.values.set('record:broken', { score: 0 });
  assert.throws(() => createStorage(api).listRecords(), /字段/);
});

test('version 2 backup preserves qualified records and permanent unlocks, while old records remain unqualified', () => {
  const storage = createStorage(memoryApi());
  const old = record('old');
  const current = { ...record('new'), qualified: true, evidence: {
    terminalBoard: [[2, 4, null, null], [null, null, null, null],
      [null, null, null, null], [null, null, null, null]],
    firstFullBoardNoMoves: false, operationAchievements: []
  } };
  storage.importBackup(JSON.stringify({ schemaVersion: 1, records: [old] }));
  storage.putRecord(current);
  storage.setUnlocks(['three-1024']);
  const backup = JSON.parse(storage.exportBackup());
  assert.equal(backup.schemaVersion, 2);
  assert.deepEqual(backup.unlocks, ['three-1024']);
  assert.deepEqual(backup.invalidated, []);
  const restored = createStorage(memoryApi());
  assert.equal(restored.importBackup(JSON.stringify(backup)).incomplete, false);
  assert.equal(restored.listRecords().find((item) => item.id === 'old').qualified, undefined);
  assert.deepEqual(restored.listRecords().find((item) => item.id === 'new'), current);
  assert.deepEqual(restored.getUnlocks(), ['three-1024']);
  assert.equal(restored.importBackup(JSON.stringify(backup)).added, 0);
});

test('unlock write failure during import reports partial progress and retry completes', () => {
  const api = memoryApi();
  const storage = createStorage(api);
  const backup = JSON.stringify({ schemaVersion: 2, records: [record('a')], unlocks: ['three-1024'], invalidated: [] });
  api.failOn('achievements:unlocked');
  assert.equal(storage.importBackup(backup).incomplete, true);
  assert.deepEqual(storage.getUnlocks(), []);
  api.failOn(null);
  assert.equal(storage.importBackup(backup).incomplete, false);
  assert.deepEqual(storage.getUnlocks(), ['three-1024']);
  assert.equal(storage.listRecords().length, 1);
});

test('invalidation tombstone prevents an older backup restoring a disqualified result', () => {
  const storage = createStorage(memoryApi());
  const oldBackup = JSON.stringify({ schemaVersion: 1, records: [record('lost')] });
  storage.importBackup(oldBackup);
  storage.invalidateRecord('lost');
  assert.deepEqual(storage.listRecords(), []);
  assert.equal(storage.importBackup(oldBackup).added, 0);
  const restored = createStorage(memoryApi());
  restored.importBackup(storage.exportBackup());
  assert.deepEqual(restored.getInvalidated(), ['lost']);
  assert.equal(restored.importBackup(oldBackup).added, 0);
  assert.deepEqual(restored.listRecords(), []);
});

test('version 2 rejects malformed evidence and missing permanent real-time grants', () => {
  const storage = createStorage(memoryApi());
  const valid = { ...record('qualified'), qualified: true, evidence: {
    terminalBoard: [[2, 4, null, null], [null, null, null, null],
      [null, null, null, null], [null, null, null, null]],
    firstFullBoardNoMoves: false, operationAchievements: ['three-1024']
  } };
  assert.throws(() => storage.importBackup(JSON.stringify({
    schemaVersion: 2, records: [valid], unlocks: [], invalidated: []
  })), /实时解锁/);
  assert.throws(() => storage.importBackup(JSON.stringify({
    schemaVersion: 2, records: [{ ...valid, evidence: { operationAchievements: {} } }],
    unlocks: ['three-1024'], invalidated: []
  })), /过程证据/);
  assert.deepEqual(storage.listRecords(), []);
});

test('v1.1 tile grants round-trip and a failed grant import leaves no dependent record', () => {
  const api = memoryApi();
  const storage = createStorage(api);
  const current = { ...record('tile-win'), maxTile: 512, qualified: true, evidence: {
    terminalBoard: [[512, 2, null, null], [null, null, null, null],
      [null, null, null, null], [null, null, null, null]],
    firstFullBoardNoMoves: false, operationAchievements: ['tile-512']
  } };
  const backup = JSON.stringify({ schemaVersion: 2, records: [current],
    unlocks: ['tile-512'], invalidated: [] });
  api.failOn('achievements:unlocked');
  assert.equal(storage.importBackup(backup).incomplete, true);
  assert.deepEqual(storage.listRecords(), []);
  api.failOn(null);
  assert.equal(storage.importBackup(backup).incomplete, false);
  assert.deepEqual(storage.getUnlocks(), ['tile-512']);
  assert.deepEqual(JSON.parse(storage.exportBackup()).records, [current]);
});

test('v1.3 score grant survives backup round-trip and requires its permanent grant', () => {
  const current = { ...record('score-win', 15000), qualified: true, evidence: {
    terminalBoard: [[4, 2, null, null], [null, null, null, null],
      [null, null, null, null], [null, null, null, null]],
    firstFullBoardNoMoves: false, operationAchievements: ['score-5000', 'score-15000']
  } };
  const backup = JSON.stringify({ schemaVersion: 2, records: [current],
    unlocks: ['score-5000', 'score-15000'], invalidated: [] });
  const storage = createStorage(memoryApi());
  assert.equal(storage.importBackup(backup).incomplete, false);
  assert.deepEqual(storage.getUnlocks(), ['score-5000', 'score-15000']);
  const restored = createStorage(memoryApi());
  assert.equal(restored.importBackup(storage.exportBackup()).incomplete, false);
  assert.deepEqual(restored.getUnlocks(), ['score-5000', 'score-15000']);
  assert.throws(() => restored.importBackup(JSON.stringify({
    schemaVersion: 2, records: [current], unlocks: ['score-5000'], invalidated: []
  })), /实时解锁/);
});

test('clearAllData removes only tracker-owned data and returns empty original state', () => {
  const api = memoryApi();
  const storage = createStorage(api);
  api.values.set('other:setting', 'keep');
  storage.putRecord(record('old'));
  storage.setUnlocks(['tile-512']);
  storage.invalidateRecord('lost');
  storage.setTrackingState({ id: 'active-game' });
  storage.clearAllData();
  assert.equal(storage.hasPendingClear(), false);
  assert.deepEqual(storage.listRecords(), []);
  assert.deepEqual(storage.getUnlocks(), []);
  assert.deepEqual(storage.getInvalidated(), []);
  assert.equal(storage.getTrackingState(), null);
  assert.deepEqual([...api.values], [['other:setting', 'keep']]);
  storage.clearAllData();
  assert.deepEqual([...api.values], [['other:setting', 'keep']]);
});

test('partial deletion keeps a durable marker, blocks normal access and retries to completion', () => {
  const api = memoryApi();
  const storage = createStorage(api);
  storage.putRecord(record('a'));
  storage.putRecord(record('b'));
  storage.setUnlocks(['tile-512']);
  storage.setTrackingState({ id: 'active-game' });
  api.values.set('other:setting', 'keep');
  api.failDeleteOn('record:b');
  assert.throws(() => storage.clearAllData(), /存储不可删/);
  assert.equal(storage.hasPendingClear(), true);
  assert.throws(() => storage.listRecords(), /清除未完成/);
  assert.throws(() => storage.putRecord(record('c')), /清除未完成/);
  assert.throws(() => storage.importBackup(JSON.stringify({ schemaVersion: 1, records: [] })), /清除未完成/);
  assert.throws(() => storage.getTrackingState(), /清除未完成/);
  api.failDeleteOn(null);
  storage.clearAllData();
  assert.equal(storage.hasPendingClear(), false);
  assert.deepEqual(storage.listRecords(), []);
  assert.equal(storage.getTrackingState(), null);
  assert.equal(api.values.get('other:setting'), 'keep');
});

test('failure deleting the marker remains retryable after data keys are gone', () => {
  const api = memoryApi();
  const storage = createStorage(api);
  storage.putRecord(record('a'));
  api.failDeleteOn('reset:pending');
  assert.throws(() => storage.clearAllData(), /存储不可删/);
  assert.equal(storage.hasPendingClear(), true);
  api.failDeleteOn(null);
  storage.clearAllData();
  assert.equal(storage.hasPendingClear(), false);
  assert.deepEqual(storage.listRecords(), []);
});
