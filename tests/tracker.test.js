import test from 'node:test';
import assert from 'node:assert/strict';
import { createStorage } from '../src/storage.js';
import { createTracker } from '../src/tracker.js';

function fixture() {
  const values = new Map();
  let failKey = null;
  const api = {
    getValue(key, fallback) { return values.has(key) ? values.get(key) : fallback; },
    setValue(key, value) {
      if (key === failKey) throw new Error('write failed');
      values.set(key, structuredClone(value));
    },
    deleteValue(key) { values.delete(key); },
    listValues() { return [...values.keys()]; }
  };
  const storage = createStorage(api);
  let counter = 0;
  const makeTracker = () => createTracker(storage, {
    makeId: () => `game-${++counter}`,
    now: () => '2026-12-01T12:00:00.000Z'
  });
  return { storage, values, makeTracker, failOn(key) { failKey = key; } };
}

function snapshot(kind, fingerprint, extras = {}) {
  return { kind, fingerprint, score: 100, maxTile: 128, siteGameId: 'site-1', ...extras };
}

test('first seen at game over is ignored, while a later tracked game saves once', () => {
  const { storage, makeTracker } = fixture();
  const tracker = makeTracker();
  assert.equal(tracker.observe(snapshot('over', 'ended')), 'waiting');
  tracker.observe(snapshot('playing', 'board-a'));
  assert.equal(tracker.observe(snapshot('over', 'board-b')), 'saved');
  assert.equal(tracker.observe(snapshot('over', 'board-b')), 'saved');
  assert.equal(storage.listRecords().length, 1);
  assert.equal(storage.listRecords()[0].id, 'game-1');
});

test('winning and continuing stays one game; abandoning a game records nothing', () => {
  const { storage, makeTracker } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot('playing', 'a'));
  tracker.observe(snapshot('won', 'win', { score: 5000, maxTile: 2048 }));
  assert.equal(storage.listRecords().length, 0);
  tracker.observe(snapshot('playing', 'continue', { score: 5100, maxTile: 2048 }));
  tracker.observe(snapshot('over', 'end', { score: 6000, maxTile: 4096 }));
  assert.equal(storage.listRecords().length, 1);
  assert.equal(storage.listRecords()[0].maxTile, 4096);
  tracker.observe(snapshot('playing', 'new', { siteGameId: 'site-2', score: 0, maxTile: 2 }));
  tracker.observe(snapshot('playing', 'restart', { siteGameId: 'site-3', score: 0, maxTile: 2 }));
  tracker.observe(snapshot('over', 'second-end', { siteGameId: 'site-3' }));
  assert.equal(storage.listRecords().length, 2);
  assert.equal(storage.listRecords()[1].id, 'game-3');
});

test('refresh with the same site game ID reuses the record ID; a reset starts a new ID', () => {
  const { storage, makeTracker } = fixture();
  makeTracker().observe(snapshot('playing', 'a'));
  const restored = makeTracker();
  restored.observe(snapshot('playing', 'changed-after-refresh'));
  restored.observe(snapshot('over', 'end'));
  assert.equal(storage.listRecords()[0].id, 'game-1');
  const reset = makeTracker();
  reset.observe(snapshot('playing', 'fresh', { siteGameId: 'site-2', score: 0, maxTile: 2 }));
  reset.observe(snapshot('over', 'second-end', { siteGameId: 'site-2' }));
  assert.deepEqual(storage.listRecords().map((record) => record.id), ['game-1', 'game-2']);
});

test('a different site game ID creates a new record even with the same board and score', () => {
  const { storage, makeTracker } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot('playing', 'same'));
  tracker.observe(snapshot('playing', 'same', { siteGameId: 'site-2' }));
  tracker.observe(snapshot('over', 'end', { siteGameId: 'site-2' }));
  assert.equal(storage.listRecords()[0].id, 'game-2');
});

test('undo after game over removes the provisional result and later saves the final result once', () => {
  const { storage, makeTracker } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot('playing', 'a'));
  tracker.observe(snapshot('over', 'first-end', { score: 500 }));
  assert.equal(storage.listRecords().length, 1);
  tracker.observe(snapshot('playing', 'undone', { score: 490 }));
  assert.equal(storage.listRecords().length, 0);
  tracker.observe(snapshot('over', 'final-end', { score: 600 }));
  assert.equal(storage.listRecords().length, 1);
  assert.equal(storage.listRecords()[0].score, 600);
  assert.equal(storage.listRecords()[0].id, 'game-1');
});

test('write failure preserves the frozen result and retry does not duplicate', () => {
  const { storage, makeTracker, failOn } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot('playing', 'a'));
  failOn('record:game-1');
  assert.equal(tracker.observe(snapshot('over', 'end', { score: 500 })), 'save-error');
  assert.equal(storage.listRecords().length, 0);
  failOn(null);
  assert.equal(tracker.retry(), 'saved');
  assert.equal(storage.listRecords().length, 1);
  assert.equal(storage.listRecords()[0].score, 500);
});

test('first pending-state write failure keeps the original terminal result for retry', () => {
  const { storage, failOn } = fixture();
  let clock = 0;
  const tracker = createTracker(storage, {
    makeId: () => 'game-frozen',
    now: () => `2026-12-01T12:00:0${clock++}.000Z`
  });
  tracker.observe(snapshot('playing', 'a'));
  failOn('tracking:current');
  assert.equal(tracker.observe(snapshot('over', 'end', { score: 500 })), 'save-error');
  assert.equal(tracker.retry(), 'save-error');
  assert.equal(tracker.observe(snapshot('over', 'changed', { score: 999 })), 'save-error');
  assert.equal(storage.listRecords().length, 0);
  failOn(null);
  assert.equal(tracker.retry(), 'saved');
  assert.equal(tracker.retry(), 'saved');
  assert.deepEqual(storage.listRecords().map(({ id, score, endedAt }) => ({ id, score, endedAt })), [{
    id: 'game-frozen', score: 500, endedAt: '2026-12-01T12:00:00.000Z'
  }]);
});

test('undo-state write failure can be retried without retaining the old record', () => {
  const { storage, makeTracker, failOn } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot('playing', 'a'));
  tracker.observe(snapshot('over', 'end'));
  failOn('tracking:current');
  assert.equal(tracker.observe(snapshot('playing', 'undone')), 'save-error');
  assert.equal(storage.listRecords().length, 1);
  failOn(null);
  assert.equal(tracker.retry(), 'tracking');
  assert.equal(storage.listRecords().length, 0);
  assert.equal(tracker.observe(snapshot('over', 'later', { score: 600 })), 'saved');
  assert.equal(storage.listRecords()[0].score, 600);
});

test('record write followed by state write failure recovers from the ID', () => {
  const { storage, makeTracker, failOn, values } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot('playing', 'a'));
  const original = storage.setTrackingState;
  let writes = 0;
  storage.setTrackingState = (state) => {
    writes++;
    if (writes === 2) throw new Error('state write failed');
    original(state);
  };
  tracker.observe(snapshot('over', 'end'));
  assert.equal(storage.listRecords().length, 1);
  assert.equal(values.get('tracking:current').stage, 'pending');
  storage.setTrackingState = original;
  const afterRefresh = makeTracker();
  assert.equal(afterRefresh.observe(snapshot('over', 'end')), 'saved');
  assert.equal(storage.listRecords().length, 1);
});

test('unreadable snapshots never create a zero-score record', () => {
  const { storage, makeTracker } = fixture();
  const tracker = makeTracker();
  assert.equal(tracker.observe(null), 'read-error');
  assert.equal(storage.listRecords().length, 0);
});
