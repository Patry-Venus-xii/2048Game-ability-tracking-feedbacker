import test from 'node:test';
import assert from 'node:assert/strict';
import { findGameManager, normalizeGame } from '../src/play2048.js';

function game(state = 'playing') {
  const board = Array.from({ length: 4 }, () => [null, null, null, null]);
  board[0][0] = { id: 'tile-a', value: 2, position: { x: 0, y: 0 } };
  board[2][3] = { id: 'tile-b', value: 4096, position: { x: 3, y: 2 } };
  return { id: 'site-game-1', score: 50000, state, board, highestReachedTile: 8192 };
}

test('normalizes current site manager state without using the drawn canvas or historical peak', () => {
  const result = normalizeGame(game('gameOver'));
  assert.equal(result.siteGameId, 'site-game-1');
  assert.equal(result.kind, 'over');
  assert.equal(result.score, 50000);
  assert.equal(result.maxTile, 4096);
  assert.equal(result.fingerprint, '0,0:2|3,2:4096');
  assert.equal(normalizeGame(game('gameWon')).kind, 'won');
  assert.equal(normalizeGame(game('selecting')).kind, 'playing');
});

test('malformed board and unknown states are read failures', () => {
  const duplicate = game();
  duplicate.board[3][3] = { value: 2, position: { x: 0, y: 0 } };
  assert.equal(normalizeGame(duplicate), null);
  assert.equal(normalizeGame({ ...game(), state: 'unknown' }), null);
  assert.equal(normalizeGame({ ...game(), score: NaN }), null);
});

test('locates the manager by its interface rather than a minified export name', () => {
  const manager = { subscribe() {}, move() {}, sanitize() {} };
  assert.equal(findGameManager({ unrelated: {}, renamedExport: manager }), manager);
  assert.equal(findGameManager({ unrelated: {} }), null);
});
