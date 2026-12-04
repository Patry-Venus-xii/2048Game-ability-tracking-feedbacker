import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateStatistics } from '../src/statistics.js';

function record(id, score, maxTile, day = 1) {
  return { id, score, maxTile, endedAt: `2026-12-${String(day).padStart(2, '0')}T12:00:00.000Z` };
}

test('calculates the specified four-game example from the same ordered records', () => {
  const result = calculateStatistics([
    record('d', 400, 4096, 4), record('b', 200, 1024, 2),
    record('a', 100, 512, 1), record('c', 300, 2048, 3)
  ]);
  assert.equal(result.count, 4);
  assert.equal(result.totalScore, 1000);
  assert.equal(result.average, 250);
  assert.equal(result.recent100Average, 250);
  assert.equal(result.median, 250);
  assert.equal(result.bestScore, 400);
  assert.equal(result.maxTile, 4096);
  assert.equal(result.rate2048, 0.5);
  assert.equal(result.rate4096, 0.25);
  assert.deepEqual(result.distribution, [
    { tile: 512, games: 1 }, { tile: 1024, games: 1 },
    { tile: 2048, games: 1 }, { tile: 4096, games: 1 }
  ]);
  assert.deepEqual(result.trend.map((point) => point.score), [100, 200, 300, 400]);
  assert.deepEqual(result.history.map((item) => item.id), ['d', 'c', 'b', 'a']);
});

test('empty results have no invented averages or rates', () => {
  const result = calculateStatistics([]);
  assert.equal(result.count, 0);
  assert.equal(result.totalScore, 0);
  for (const key of ['average', 'recent100Average', 'median', 'bestScore', 'maxTile', 'rate2048', 'rate4096']) {
    assert.equal(result[key], null);
  }
  assert.deepEqual(result.trend, []);
});

function sequentialRecords(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `game-${String(index).padStart(3, '0')}`,
    score: index + 1,
    maxTile: 2,
    endedAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString()
  }));
}

test('recent average uses up to 100 latest games and trend has no moving average', () => {
  for (const count of [1, 99, 100, 101]) {
    const result = calculateStatistics(sequentialRecords(count).reverse());
    assert.equal(result.average, (count + 1) / 2);
    assert.equal(result.recent100Average, count <= 100 ? result.average : 51.5);
    assert.equal(result.trend.length, count);
    assert.ok(result.trend.every((point) => !Object.hasOwn(point, 'movingAverage')));
  }
  const result = calculateStatistics(sequentialRecords(101));
  assert.equal(result.average, 51);
  assert.equal(result.recent100Average, 51.5);
  assert.equal(result.trend.slice(-100)[0].index, 2);
});

test('recent average recalculates after adding or deleting results and stays zero for zero scores', () => {
  const original = sequentialRecords(100);
  const added = [...original, ...sequentialRecords(101).slice(-1)];
  assert.equal(calculateStatistics(original).recent100Average, 50.5);
  assert.equal(calculateStatistics(added).recent100Average, 51.5);
  assert.equal(calculateStatistics(added.slice(1)).recent100Average, 51.5);
  const zeros = sequentialRecords(101).map((item) => ({ ...item, score: 0 }));
  assert.equal(calculateStatistics(zeros).average, 0);
  assert.equal(calculateStatistics(zeros).recent100Average, 0);
});

test('equal timestamps sort by ID and deleting a record recalculates indexes', () => {
  const a = record('a', 7, 2);
  const b = record('b', 7, 4);
  assert.deepEqual(calculateStatistics([b, a]).trend.map((point) => point.id), ['a', 'b']);
  const afterDelete = calculateStatistics([b]);
  assert.equal(afterDelete.trend[0].index, 1);
  assert.equal(afterDelete.median, 7);
  assert.equal(afterDelete.recent100Average, 7);
});

test('a tied end time uses ID order at the 100-game window boundary', () => {
  const records = sequentialRecords(101).map((item) => ({ ...item, endedAt: '2026-01-01T00:00:00.000Z' }));
  const result = calculateStatistics(records.reverse());
  assert.equal(result.trend[0].id, 'game-000');
  assert.equal(result.trend[100].id, 'game-100');
  assert.equal(result.recent100Average, 51.5);
});
