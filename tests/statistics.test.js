import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateStatistics, calculateRating, calculateRatingFeedback, RATING_BANDS } from '../src/statistics.js';

function record(id, score, maxTile, day = 1) {
  return { id, score, maxTile, qualified: true,
    endedAt: `2026-12-${String(day).padStart(2, '0')}T12:00:00.000Z` };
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
  for (const key of ['average', 'recent10Average', 'recent100Average', 'median', 'bestScore', 'maxTile', 'rate2048', 'rate4096']) {
    assert.equal(result[key], null);
  }
  assert.deepEqual(result.trend, []);
});

function sequentialRecords(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `game-${String(index).padStart(3, '0')}`,
    score: index + 1,
    maxTile: 2,
    qualified: true,
    endedAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString()
  }));
}

test('recent averages use the latest 10 and 100 eligible games', () => {
  for (const count of [1, 9, 10, 11, 99, 100, 101]) {
    const result = calculateStatistics(sequentialRecords(count).reverse());
    assert.equal(result.average, (count + 1) / 2);
    assert.equal(result.recent10Average, count <= 10 ? result.average : count - 4.5);
    assert.equal(result.recent100Average, count <= 100 ? result.average : 51.5);
    assert.equal(result.trend.length, count);
    assert.ok(result.trend.every((point) => !Object.hasOwn(point, 'movingAverage')));
  }
  const result = calculateStatistics(sequentialRecords(101));
  assert.equal(result.average, 51);
  assert.equal(result.recent10Average, 96.5);
  assert.equal(result.recent100Average, 51.5);
  assert.equal(result.trend.slice(-100)[0].index, 2);
});

test('ineligible records are excluded from statistics', () => {
  const eligible = record('eligible', 100, 512);
  const ineligible = { ...record('ineligible', 999999, 16384), qualified: false };
  const result = calculateStatistics([ineligible, eligible]);
  assert.equal(result.count, 1);
  assert.equal(result.bestScore, 100);
  assert.deepEqual(result.history.map((item) => item.id), ['eligible']);
});

test('rating waits for 10 eligible records, then uses the latest 10 by time and ID', () => {
  assert.deepEqual(calculateRating([]), { grade: null, average: null, sampleCount: 0, rated: false });
  assert.deepEqual(calculateRating(sequentialRecords(9)), { grade: null, average: null, sampleCount: 9, rated: false });
  const ten = sequentialRecords(10).map((item) => ({ ...item, score: 2000 }));
  assert.deepEqual(calculateRating(ten), { grade: 'C-', average: 2000, sampleCount: 10, rated: true });
  const older = { ...record('older', 1000000, 2), endedAt: '2025-01-01T00:00:00.000Z' };
  assert.equal(calculateRating([...ten, older]).average, 2000);
  const tied = sequentialRecords(11).map((item) => ({ ...item, endedAt: '2026-01-01T00:00:00.000Z', score: 2000 }));
  tied[0].score = 1000000;
  assert.equal(calculateRating(tied.reverse()).average, 2000);
  assert.equal(calculateRating([...ten, { ...older, qualified: false }]).sampleCount, 10);
});

test('first-rating sample count follows eligible records across the 0, 1, 9, 10 boundary', () => {
  const records = sequentialRecords(10);
  const ineligible = { ...record('invalid', 999999, 16384), qualified: false };
  for (const count of [0, 1, 9, 10, 9, 0]) {
    const current = [...records.slice(0, count), ineligible];
    assert.equal(calculateStatistics(current).count, count);
    const feedback = calculateRatingFeedback(current);
    assert.equal(feedback.rating.sampleCount, count);
    assert.equal(feedback.rating.rated, count >= 10);
    assert.equal(feedback.remainingGames, Math.max(0, 10 - count));
  }
});

test('all 12 rating bands use unrounded left-inclusive thresholds', () => {
  assert.deepEqual(RATING_BANDS, [
    { grade: 'C-', min: 0, max: 6000 },
    { grade: 'C', min: 6000, max: 12000 },
    { grade: 'C+', min: 12000, max: 18000 },
    { grade: 'B-', min: 18000, max: 24000 },
    { grade: 'B', min: 24000, max: 30000 },
    { grade: 'B+', min: 30000, max: 36000 },
    { grade: 'A-', min: 36000, max: 42000 },
    { grade: 'A', min: 42000, max: 48000 },
    { grade: 'A+', min: 48000, max: 54000 },
    { grade: 'S', min: 54000, max: 60000 },
    { grade: 'SS', min: 60000, max: 72000 },
    { grade: 'SSS', min: 72000, max: null }
  ]);
  const records = sequentialRecords(10);
  for (const band of RATING_BANDS) {
    const at = records.map((item) => ({ ...item, score: band.min }));
    assert.equal(calculateRating(at).grade, band.grade, `at ${band.min}`);
    if (band.min > 0) {
      const below = records.map((item) => ({ ...item, score: band.min }));
      below[0].score -= 1;
      assert.notEqual(calculateRating(below).grade, band.grade, `below ${band.min}`);
      assert.equal(calculateRating(below).average, band.min - 0.1);
    }
    if (band.max != null) {
      const beyond = records.map((item) => ({ ...item, score: band.max }));
      assert.notEqual(calculateRating(beyond).grade, band.grade, `after ${band.max}`);
    }
  }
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

test('rating feedback uses the raw recent mean for next-band gap and within-band progress', () => {
  const records = sequentialRecords(10).map((item) => ({ ...item, score: 29282 }));
  const feedback = calculateRatingFeedback(records);
  assert.equal(feedback.rating.grade, 'B');
  assert.equal(feedback.rating.average, 29282);
  assert.equal(feedback.gap, 718);
  assert.equal(feedback.nextBand.grade, 'B+');
  assert.equal(feedback.progress, (29282 - 24000) / 6000);
  assert.equal(feedback.comparison, null);
  assert.equal(calculateRatingFeedback(records.map((item) => ({ ...item, score: 30000 }))).rating.grade, 'B+');
  const fractional = records.map((item) => ({ ...item, score: 29282 }));
  fractional[0].score = 29283;
  assert.ok(Math.abs(calculateRatingFeedback(fractional).gap - 717.9) < 1e-9);
});

test('rating feedback waits for 10 games and compares only two complete eligible windows', () => {
  for (const count of [0, 1, 9]) {
    const feedback = calculateRatingFeedback(sequentialRecords(count));
    assert.equal(feedback.remainingGames, 10 - count);
    assert.equal(feedback.gap, null);
    assert.equal(feedback.comparison, null);
  }
  const ordered = sequentialRecords(20).map((item, index) => ({ ...item,
    score: index < 10 ? 28000 : 30000 }));
  assert.equal(calculateRatingFeedback(ordered.slice(0, 19)).comparison, null);
  const result = calculateRatingFeedback([...ordered].reverse().concat({
    ...record('disqualified', 1000000, 2), qualified: false
  }));
  assert.deepEqual(result.comparison, {
    direction: 'up', difference: 2000, recentAverage: 30000, previousAverage: 28000
  });
  assert.equal(result.rating.grade, 'B+');
  assert.equal(calculateRatingFeedback(ordered.map((item) => ({ ...item, score: 28000 }))).comparison.direction, 'flat');
  assert.deepEqual(calculateRatingFeedback(ordered.map((item, index) => ({ ...item,
    score: index < 10 ? 30000 : 28000 }))).comparison, {
    direction: 'down', difference: 2000, recentAverage: 28000, previousAverage: 30000
  });
});

test('rating feedback applies ID order to tied times and has no next band at SSS', () => {
  const tied = sequentialRecords(20).map((item, index) => ({ ...item,
    endedAt: '2026-01-01T00:00:00.000Z', score: index < 10 ? 20000 : 30000 }));
  const feedback = calculateRatingFeedback(tied.reverse());
  assert.equal(feedback.comparison.direction, 'up');
  assert.equal(feedback.comparison.difference, 10000);
  const top = calculateRatingFeedback(tied.map((item) => ({ ...item, score: 72000 })));
  assert.equal(top.rating.grade, 'SSS');
  assert.equal(top.nextBand, null);
  assert.equal(top.gap, null);
  assert.equal(top.progress, null);
});
