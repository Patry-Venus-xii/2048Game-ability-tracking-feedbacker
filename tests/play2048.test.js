import test from 'node:test';
import assert from 'node:assert/strict';
import { findGameManager, normalizeGame } from '../src/play2048.js';

function game(state = 'playing') {
  const board = Array.from({ length: 4 }, () => [null, null, null, null]);
  board[0][0] = { id: 'tile-a', value: 2048, position: { x: 0, y: 0 } };
  board[0][1] = { id: 'tile-c', value: 2048, position: { x: 1, y: 0 } };
  board[2][3] = { id: 'tile-b', value: 4096, position: { x: 3, y: 2 } };
  return {
    id: 'site-game-1', score: 50000, state, board, moveCount: 12,
    powerups: { undo: { usesCount: 0 } }, lastAction: { type: 'move' },
    changes: [{ type: 'tileMerged', resultingTile: { tileId: 'tile-a', position: { x: 0, y: 0 } } },
      { type: 'tileMerged', resultingTile: { tileId: 'tile-c', position: { x: 1, y: 0 } } },
      { type: 'tileAdded', value: 2 }], highestReachedTile: 8192
  };
}

test('normalizes immutable board, completed move and actual merge events', () => {
  const input = game('gameOver');
  const result = normalizeGame(input);
  assert.equal(result.siteGameId, 'site-game-1');
  assert.equal(result.kind, 'over');
  assert.equal(result.score, 50000);
  assert.equal(result.maxTile, 4096);
  assert.equal(result.fingerprint, '0,0:2048|1,0:2048|3,2:4096');
  assert.deepEqual(result.mergeProducts, [2048, 2048]);
  assert.equal(result.moveCount, 12);
  assert.equal(result.action, 'move');
  assert.equal(result.skillUsed, false);
  input.board[0][0].value = 4;
  assert.equal(result.board[0][0], 2048);
  assert.equal(normalizeGame(game('gameWon')).kind, 'won');
  assert.equal(normalizeGame(game('fresh')).kind, 'fresh');
});

test('persistent powerup usage disqualifies even when last action is a move', () => {
  const input = game();
  input.powerups.undo.usesCount = 1;
  assert.equal(normalizeGame(input).skillUsed, true);
});

test('malformed board, action evidence and unknown states are read failures', () => {
  const duplicate = game();
  duplicate.board[3][3] = { value: 2, position: { x: 0, y: 0 } };
  assert.equal(normalizeGame(duplicate), null);
  assert.equal(normalizeGame({ ...game(), state: 'unknown' }), null);
  assert.equal(normalizeGame({ ...game(), score: NaN }), null);
  assert.equal(normalizeGame({ ...game(), moveCount: undefined }), null);
  assert.equal(normalizeGame({ ...game(), powerups: null }), null);
  assert.equal(normalizeGame({ ...game(), changes: [{ type: 'tileMerged' }] }), null);
});

test('locates the manager by its interface rather than a minified export name', () => {
  const manager = { subscribe() {}, move() {}, sanitize() {} };
  assert.equal(findGameManager({ unrelated: {}, renamedExport: manager }), manager);
  assert.equal(findGameManager({ unrelated: {} }), null);
});
