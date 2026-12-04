import test from 'node:test';
import assert from 'node:assert/strict';
import { createStorage, parseBackup } from '../src/storage.js';

function record(id, score = 100) {
  return { id, source: 'play2048.co', endedAt: '2026-12-01T12:00:00.000Z', score, maxTile: 128 };
}

function memoryApi() {
  const values = new Map();
  let failKey = null;
  return {
    values,
    failOn(key) { failKey = key; },
    getValue(key, fallback) { return values.has(key) ? values.get(key) : fallback; },
    setValue(key, value) {
      if (key === failKey) throw new Error('存储不可写');
      values.set(key, structuredClone(value));
    },
    deleteValue(key) { values.delete(key); },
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
