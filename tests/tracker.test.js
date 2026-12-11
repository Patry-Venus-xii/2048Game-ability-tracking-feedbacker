import test from 'node:test';
import assert from 'node:assert/strict';
import { createStorage } from '../src/storage.js';
import { createTracker } from '../src/tracker.js';

const freshBoard = [[2, 2, null, null], [null, null, null, null],
  [null, null, null, null], [null, null, null, null]];
const movedBoard = [[4, 2, null, null], [null, null, null, null],
  [null, null, null, null], [null, null, null, null]];
const endedBoard = [[4, 2, 2, null], [null, null, null, null],
  [null, null, null, null], [null, null, null, null]];

function fixture() {
  const values = new Map();
  let failKey = null;
  let failDeleteKey = null;
  const changes = [];
  const api = {
    getValue(key, fallback) { return values.has(key) ? values.get(key) : fallback; },
    setValue(key, value) {
      if (key === failKey) throw new Error('write failed');
      values.set(key, structuredClone(value));
    },
    deleteValue(key) {
      if (key === failDeleteKey) throw new Error('delete failed');
      values.delete(key);
    },
    listValues() { return [...values.keys()]; }
  };
  const storage = createStorage(api);
  let counter = 0;
  const makeTracker = () => createTracker(storage, {
    makeId: () => 'game-' + ++counter,
    now: () => '2026-12-01T12:00:00.000Z',
    onChange: (event) => changes.push(event)
  });
  return { storage, values, changes, makeTracker, failOn(key) { failKey = key; },
    failDeleteOn(key) { failDeleteKey = key; } };
}
function snapshot(kind = 'fresh', moveCount = 0, extras = {}) {
  const board = moveCount === 0 ? freshBoard : moveCount === 1 ? movedBoard : endedBoard;
  return {
    kind, siteGameId: 'site-1', score: moveCount * 4, maxTile: 4,
    fingerprint: 'board-' + moveCount, board, moveCount,
    skillUsed: false, action: moveCount ? 'move' : null,
    mergeProducts: moveCount ? [4] : [], ...extras
  };
}

test('only a complete fresh game saves a qualified terminal result', () => {
  const { storage, makeTracker } = fixture();
  const tracker = makeTracker();
  assert.equal(tracker.observe(snapshot('over', 2)), 'waiting');
  assert.equal(tracker.observe(snapshot('playing', 1)), 'waiting');
  tracker.observe(snapshot());
  tracker.observe(snapshot('playing', 1));
  assert.equal(tracker.observe(snapshot('over', 2)), 'saved');
  const [record] = storage.listRecords();
  assert.equal(record.qualified, true);
  assert.equal(record.maxTile, 4);
  assert.deepEqual(record.evidence.terminalBoard, endedBoard);
  assert.deepEqual(record.evidence.operationAchievements, []);
  assert.equal(tracker.observe(snapshot('over', 2)), 'saved');
  assert.equal(storage.listRecords().length, 1);
});

test('winning and continuing remains one game; restart discards prior unfinished game', () => {
  const { storage, makeTracker } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  tracker.observe(snapshot('won', 1));
  assert.equal(storage.listRecords().length, 0);
  tracker.observe(snapshot('fresh', 0, { siteGameId: 'site-2' }));
  tracker.observe(snapshot('over', 1, { siteGameId: 'site-2' }));
  assert.equal(storage.listRecords().length, 1);
  assert.equal(storage.listRecords()[0].id, 'game-2');
});

test('refresh only resumes an identical persisted state; skipped moves invalidate', () => {
  const { storage, makeTracker } = fixture();
  makeTracker().observe(snapshot());
  const resumed = makeTracker();
  assert.equal(resumed.observe(snapshot()), 'tracking');
  resumed.observe(snapshot('playing', 1));
  resumed.observe(snapshot('over', 2));
  assert.equal(storage.listRecords().length, 1);
  const other = fixture();
  other.makeTracker().observe(snapshot());
  const missed = other.makeTracker();
  assert.equal(missed.observe(snapshot('playing', 1)), 'invalidated');
  missed.observe(snapshot('over', 2));
  assert.equal(other.storage.listRecords().length, 0);
});

test('a move count gap or board change without move invalidates the game', () => {
  const { storage, makeTracker } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  assert.equal(tracker.observe(snapshot('playing', 2)), 'invalidated');
  tracker.observe(snapshot('over', 2));
  assert.equal(storage.listRecords().length, 0);
  const other = fixture();
  const second = other.makeTracker();
  second.observe(snapshot());
  assert.equal(second.observe(snapshot('playing', 0, { fingerprint: 'changed' })), 'invalidated');
});

test('any used powerup invalidates; a post-terminal undo tombstones saved result', () => {
  const { storage, makeTracker } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  assert.equal(tracker.observe(snapshot('playing', 1, { skillUsed: true })), 'invalidated');
  tracker.observe(snapshot('over', 2, { skillUsed: true }));
  assert.equal(storage.listRecords().length, 0);

  const other = fixture();
  const saved = other.makeTracker();
  saved.observe(snapshot());
  saved.observe(snapshot('over', 1));
  assert.equal(other.storage.listRecords().length, 1);
  assert.equal(saved.observe(snapshot('playing', 1, { skillUsed: true })), 'invalidated');
  assert.equal(other.storage.listRecords().length, 0);
  assert.deepEqual(other.storage.getInvalidated(), ['game-1']);
  saved.observe(snapshot('over', 2));
  assert.equal(other.storage.listRecords().length, 0);
});

test('real-time unlock persists before notice and remains after later disqualification', () => {
  const { storage, changes, makeTracker } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  const row = [16, 16, 16, 16];
  tracker.observe(snapshot('playing', 1, {
    board: [row, ...freshBoard.slice(1)], mergeProducts: [4],
    fingerprint: 'four-in-row'
  }));
  assert.deepEqual(storage.getUnlocks(), ['straight-four']);
  assert.equal(changes.some((event) => event.unlocked.includes('straight-four')), true);
  tracker.observe(snapshot('playing', 1, { skillUsed: true, board: [row, ...freshBoard.slice(1)],
    fingerprint: 'four-in-row' }));
  assert.deepEqual(storage.getUnlocks(), ['straight-four']);
});

test('tile breakthrough unlocks during a valid game and survives later skill use', () => {
  const { storage, changes, makeTracker } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  const board = freshBoard.map((row) => [...row]);
  board[0][0] = 2048;
  tracker.observe(snapshot('playing', 1, {
    board, maxTile: 2048, fingerprint: 'tile-2048', mergeProducts: [2048]
  }));
  assert.deepEqual(storage.getUnlocks().filter((id) => id.startsWith('tile-')),
    ['tile-512', 'tile-1024', 'tile-2048']);
  assert.equal(changes.filter((event) => event.unlocked.includes('tile-2048')).length, 1);
  tracker.observe(snapshot('playing', 1, {
    board, maxTile: 2048, fingerprint: 'tile-2048', skillUsed: true
  }));
  assert.equal(storage.listRecords().length, 0);
  assert.equal(storage.getUnlocks().includes('tile-2048'), true);
});

test('score breakthrough unlocks before terminal and remains after skill disqualification', () => {
  const { storage, changes, makeTracker } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  const board = movedBoard.map((row) => [...row]);
  tracker.observe(snapshot('playing', 1, {
    board, score: 15000, fingerprint: 'score-15000'
  }));
  assert.deepEqual(storage.getUnlocks().filter((id) => id.startsWith('score-')),
    ['score-5000', 'score-15000']);
  assert.equal(changes.filter((event) => event.unlocked.includes('score-15000')).length, 1);
  tracker.observe(snapshot('playing', 1, {
    board, score: 15000, fingerprint: 'score-15000', skillUsed: true
  }));
  assert.deepEqual(storage.listRecords(), []);
  assert.equal(storage.getUnlocks().includes('score-15000'), true);
});

test('v1.0 terminal-derived tile achievement does not notify again when persisted in v1.1', () => {
  const { storage, changes, makeTracker } = fixture();
  storage.putRecord({
    id: 'earlier-qualified', source: 'play2048.co', endedAt: '2026-11-30T12:00:00.000Z',
    score: 100, maxTile: 512, qualified: true,
    evidence: { terminalBoard: freshBoard, firstFullBoardNoMoves: false, operationAchievements: [] }
  });
  const tracker = makeTracker();
  tracker.observe(snapshot());
  const board = freshBoard.map((row) => [...row]);
  board[0][0] = 512;
  tracker.observe(snapshot('playing', 1, { board, maxTile: 512, fingerprint: 'tile-512' }));
  assert.equal(storage.getUnlocks().includes('tile-512'), true);
  assert.equal(changes.some((event) => event.unlocked.includes('tile-512')), false);
});

test('failed unlock write gives no notice and retry persists it once', () => {
  const { storage, changes, makeTracker, failOn } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  failOn('achievements:unlocked');
  const row = [16, 16, 16, 16];
  assert.equal(tracker.observe(snapshot('playing', 1, { board: [row, ...freshBoard.slice(1)],
    fingerprint: 'four-in-row' })), 'save-error');
  assert.equal(changes.some((event) => event.unlocked.includes('straight-four')), false);
  failOn(null);
  tracker.retry();
  assert.deepEqual(storage.getUnlocks(), ['straight-four']);
  assert.equal(changes.filter((event) => event.unlocked.includes('straight-four')).length, 1);
});

test('a terminal move is frozen before a failed real-time unlock write', () => {
  const { storage, values, makeTracker, failOn } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  failOn('achievements:unlocked');
  const row = [16, 16, 16, 16];
  assert.equal(tracker.observe(snapshot('over', 1, {
    board: [row, ...freshBoard.slice(1)], fingerprint: 'terminal-four'
  })), 'save-error');
  assert.equal(values.get('tracking:current').stage, 'pending');
  assert.equal(storage.listRecords().length, 0);
  failOn(null);
  assert.equal(tracker.retry(), 'saved');
  assert.equal(storage.listRecords().length, 1);
  assert.deepEqual(storage.getUnlocks(), ['straight-four']);
});

test('a failed first pending write keeps the terminal result across a new game', () => {
  const { storage, makeTracker, failOn } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  failOn('tracking:current');
  assert.equal(tracker.observe(snapshot('over', 1)), 'save-error');
  failOn(null);
  tracker.observe(snapshot('fresh', 0, { siteGameId: 'site-2' }));
  assert.deepEqual(storage.listRecords().map((record) => record.id), ['game-1']);
});

test('failed real-time unlock survives later skill use and retries after tombstone', () => {
  const { storage, changes, makeTracker, failOn } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  const row = [16, 16, 16, 16];
  failOn('achievements:unlocked');
  tracker.observe(snapshot('playing', 1, {
    board: [row, ...freshBoard.slice(1)], fingerprint: 'four-in-row'
  }));
  assert.equal(tracker.observe(snapshot('playing', 1, {
    board: [row, ...freshBoard.slice(1)], fingerprint: 'four-in-row', skillUsed: true
  })), 'save-error');
  assert.deepEqual(storage.getInvalidated(), ['game-1']);
  assert.deepEqual(storage.getUnlocks(), []);
  failOn(null);
  assert.equal(tracker.retry(), 'invalidated');
  assert.deepEqual(storage.getUnlocks(), ['straight-four']);
  assert.equal(changes.filter((event) => event.unlocked.includes('straight-four')).length, 1);
  assert.equal(storage.listRecords().length, 0);
});

test('unlock notice is not repeated if clearing its pending state fails', () => {
  const { storage, changes, makeTracker } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  const original = storage.setTrackingState;
  let failOnce = true;
  storage.setTrackingState = (next) => {
    if (next.moveCount === 1 && next.pendingUnlocks?.length === 0 && failOnce) {
      failOnce = false;
      throw new Error('state write failed');
    }
    original(next);
  };
  const row = [16, 16, 16, 16];
  assert.equal(tracker.observe(snapshot('playing', 1, {
    board: [row, ...freshBoard.slice(1)], fingerprint: 'four-in-row'
  })), 'save-error');
  assert.deepEqual(storage.getUnlocks(), ['straight-four']);
  storage.setTrackingState = original;
  assert.equal(tracker.retry(), 'tracking');
  assert.equal(changes.filter((event) => event.unlocked.includes('straight-four')).length, 1);
});

test('record write failure preserves frozen terminal and retries without duplicate', () => {
  const { storage, makeTracker, failOn } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  failOn('record:game-1');
  assert.equal(tracker.observe(snapshot('over', 1)), 'save-error');
  assert.equal(storage.listRecords().length, 0);
  failOn(null);
  assert.equal(tracker.retry(), 'saved');
  assert.equal(storage.listRecords().length, 1);
  assert.equal(tracker.retry(), 'saved');
  assert.equal(storage.listRecords().length, 1);
});

test('a pending valid result survives a switch to a fresh game', () => {
  const { storage, makeTracker, failOn } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  failOn('record:game-1');
  tracker.observe(snapshot('over', 1));
  failOn(null);
  tracker.observe(snapshot('fresh', 0, { siteGameId: 'site-2' }));
  assert.deepEqual(storage.listRecords().map((record) => record.id), ['game-1']);
  tracker.observe(snapshot('over', 1, { siteGameId: 'site-2' }));
  assert.deepEqual(storage.listRecords().map((record) => record.id), ['game-1', 'game-2']);
});

test('skill on a pending terminal result tombstones before any retry can save it', () => {
  const { storage, makeTracker, failOn } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  failOn('record:game-1');
  tracker.observe(snapshot('over', 1));
  failOn(null);
  assert.equal(tracker.observe(snapshot('playing', 1, { skillUsed: true })), 'invalidated');
  tracker.retry();
  assert.equal(storage.listRecords().length, 0);
  assert.deepEqual(storage.getInvalidated(), ['game-1']);
});

test('record written before state failure recovers and reports terminal unlock once', () => {
  const { storage, changes, makeTracker } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  const original = storage.setTrackingState;
  let failSavedOnce = true;
  storage.setTrackingState = (next) => {
    if (next.stage === 'saved' && failSavedOnce) {
      failSavedOnce = false;
      throw new Error('state write failed');
    }
    original(next);
  };
  assert.equal(tracker.observe(snapshot('over', 1)), 'save-error');
  assert.equal(storage.listRecords().length, 1);
  storage.setTrackingState = original;
  const restored = makeTracker();
  assert.equal(restored.observe(snapshot('over', 1)), 'saved');
  assert.equal(changes.filter((event) => event.unlocked.includes('under-256')).length, 1);
  assert.equal(storage.listRecords().length, 1);
});

test('tombstone write failure blocks invalidation until retry', () => {
  const { storage, makeTracker, failOn } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  tracker.observe(snapshot('over', 1));
  failOn('records:invalidated');
  assert.equal(tracker.observe(snapshot('playing', 1, { skillUsed: true })), 'save-error');
  assert.equal(storage.listRecords().length, 1);
  failOn(null);
  assert.equal(tracker.retry(), 'invalidated');
  assert.equal(storage.listRecords().length, 0);
});

test('read failure and missing action evidence cannot make an eligible result', () => {
  const { storage, makeTracker } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  assert.equal(tracker.observe(null), 'read-error');
  tracker.observe(snapshot('over', 1));
  assert.equal(storage.listRecords().length, 0);
  const other = fixture();
  const second = other.makeTracker();
  second.observe(snapshot());
  assert.equal(second.observe(snapshot('over', 1, { action: null })), 'invalidated');
  assert.equal(other.storage.listRecords().length, 0);
});

test('UI callback failure does not prevent durable record', () => {
  const { storage } = fixture();
  const tracker = createTracker(storage, {
    makeId: () => 'ui-test', now: () => '2026-12-01T12:00:00.000Z',
    onChange() { throw new Error('view failed'); }
  });
  tracker.observe(snapshot());
  assert.equal(tracker.observe(snapshot('over', 1)), 'saved');
  assert.equal(storage.listRecords().length, 1);
});

test('clearData forgets results and ignores the current game until a new game starts', () => {
  const { storage, makeTracker } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  tracker.observe(snapshot('over', 1));
  assert.equal(storage.listRecords().length, 1);
  assert.equal(tracker.clearData(), 'waiting');
  assert.deepEqual(storage.listRecords(), []);
  assert.deepEqual(storage.getUnlocks(), []);
  assert.deepEqual(storage.getInvalidated(), []);
  assert.equal(storage.getTrackingState(), null);
  assert.equal(tracker.observe(snapshot('over', 1)), 'waiting');
  assert.equal(tracker.observe(snapshot('fresh', 0)), 'waiting');
  tracker.observe(snapshot('fresh', 0, { siteGameId: 'site-2' }));
  tracker.observe(snapshot('over', 1, { siteGameId: 'site-2' }));
  assert.equal(storage.listRecords().length, 1);
});

test('clearData removes a pending terminal so retry cannot restore it', () => {
  const { storage, makeTracker, failOn } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  failOn('record:game-1');
  assert.equal(tracker.observe(snapshot('over', 1)), 'save-error');
  failOn(null);
  tracker.clearData();
  tracker.retry();
  tracker.observe(snapshot('over', 1));
  assert.deepEqual(storage.listRecords(), []);
});

test('failed clear suspends tracking and retry completes the durable reset', () => {
  const { storage, values, makeTracker, failDeleteOn } = fixture();
  const tracker = makeTracker();
  tracker.observe(snapshot());
  failDeleteOn('tracking:current');
  assert.throws(() => tracker.clearData(), /delete failed/);
  assert.equal(storage.hasPendingClear(), true);
  assert.equal(tracker.observe(snapshot('over', 1)), 'clear-error');
  assert.equal(values.has('record:game-1'), false);
  assert.throws(() => makeTracker(), /清除未完成/);
  failDeleteOn(null);
  assert.equal(tracker.retry(), 'waiting');
  assert.equal(storage.hasPendingClear(), false);
  assert.equal(tracker.observe(snapshot('over', 1)), 'waiting');
  assert.deepEqual(storage.listRecords(), []);
});
