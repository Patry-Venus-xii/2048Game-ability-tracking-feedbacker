import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACHIEVEMENTS, createGameAchievementState, advanceGameAchievements,
  evaluateTerminalAchievements, calculateAchievementProgress, recommendAchievements
} from '../src/achievements.js';

const empty = Array.from({ length: 4 }, () => [null, null, null, null]);
const fullWithMoves = Array.from({ length: 4 }, () => [4, 4, 4, 4]);
const dead = [
  [2, 4, 8, 16],
  [32, 64, 128, 256],
  [4, 8, 16, 32],
  [64, 128, 256, 512]
];

function record(index, extras = {}) {
  return {
    id: `game-${String(index).padStart(4, '0')}`, source: 'test',
    endedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
    score: 0, maxTile: 2, qualified: true, ...extras
  };
}

function status(records, id, unlocked = []) {
  return calculateAchievementProgress(records, unlocked).find((item) => item.id === id);
}

function step(state, operationId, overrides = {}) {
  return advanceGameAchievements(state, {
    operationId, beforeBoard: empty, afterBoard: empty, mergeProducts: [], score: 0,
    ...overrides
  });
}

test('all 30 achievements have stable unique IDs and the specified groups', () => {
  assert.equal(ACHIEVEMENTS.length, 30);
  assert.equal(new Set(ACHIEVEMENTS.map((item) => item.id)).size, 30);
  assert.deepEqual(['games', 'tile', 'score', 'special'].map((category) =>
    ACHIEVEMENTS.filter((item) => item.category === category).length), [6, 6, 6, 12]);
});

test('six game milestones unlock at their exact eligible count and exclude old records', () => {
  for (const target of [10, 50, 100, 200, 500, 1000]) {
    const records = Array.from({ length: target }, (_, index) => record(index));
    assert.equal(status(records.slice(0, -1), `games-${target}`).unlocked, false);
    assert.equal(status(records, `games-${target}`).unlocked, true);
    assert.equal(status(records, `games-${target}`).current, target);
  }
  assert.equal(status([record(0, { qualified: undefined })], 'games-10').current, 0);
});

test('six tile and six score milestones unlock at exact thresholds', () => {
  for (const target of [512, 1024, 2048, 4096, 8192, 16384]) {
    assert.equal(status([record(0, { maxTile: target / 2 })], `tile-${target}`).unlocked, false);
    assert.equal(status([record(0, { maxTile: target })], `tile-${target}`).unlocked, true);
    assert.equal(status([record(0, { maxTile: target })], `tile-${target}`).current, null);
  }
  for (const target of [5000, 15000, 30000, 60000, 120000, 200000]) {
    assert.equal(status([record(0, { score: target - 1 })], `score-${target}`).unlocked, false);
    assert.equal(status([record(0, { score: target })], `score-${target}`).unlocked, true);
    assert.equal(status([record(0, { score: target })], `score-${target}`).current, target);
  }
});

test('tile milestones unlock during an operation at each threshold and remain unlocked', () => {
  let state = createGameAchievementState();
  for (const target of [512, 1024, 2048, 4096, 8192, 16384]) {
    const below = empty.map((row) => [...row]);
    below[0][0] = target / 2;
    const before = step(state, `before-${target}`, { afterBoard: below });
    assert.equal(before.unlocked.includes(`tile-${target}`), false);
    state = before.state;
    const reached = empty.map((row) => [...row]);
    reached[0][0] = target;
    const result = step(state, `reach-${target}`, { beforeBoard: below, afterBoard: reached });
    assert.equal(result.unlocked.includes(`tile-${target}`), true);
    state = result.state;
    assert.equal(step(state, `repeat-${target}`, { afterBoard: reached }).unlocked.includes(`tile-${target}`), false);
  }
  assert.equal(state.unlocked.filter((id) => id.startsWith('tile-')).length, 6);
});

test('score milestones use the settled operation score and persist each threshold once', () => {
  let state = createGameAchievementState();
  for (const target of [5000, 15000, 30000, 60000, 120000, 200000]) {
    const before = step(state, `before-score-${target}`, { score: target - 1 });
    assert.equal(before.unlocked.includes(`score-${target}`), false);
    state = before.state;
    const reached = step(state, `reach-score-${target}`, { score: target });
    assert.equal(reached.unlocked.includes(`score-${target}`), true);
    state = reached.state;
    assert.equal(step(state, `repeat-score-${target}`, { score: target }).unlocked.includes(`score-${target}`), false);
  }
  assert.equal(state.unlocked.filter((id) => id.startsWith('score-')).length, 6);
});

test('a retained score unlock supplies a labeled lower bound after its game is invalidated', () => {
  const achieved = status([], 'score-5000', ['score-5000']);
  assert.equal(achieved.unlocked, true);
  assert.equal(achieved.current, 5000);
  assert.equal(achieved.currentIsLowerBound, true);
  const measured = status([record(0, { score: 8000 })], 'score-5000', ['score-5000']);
  assert.equal(measured.current, 8000);
  assert.equal(measured.currentIsLowerBound, false);
});

test('hundred 2048 games and longest ten-game streak use valid terminal order', () => {
  const hundred = Array.from({ length: 100 }, (_, index) => record(index, { maxTile: 2048 }));
  assert.equal(status(hundred.slice(0, -1), 'hundred-2048').unlocked, false);
  assert.equal(status(hundred, 'hundred-2048').unlocked, true);
  assert.equal(status(hundred, 'hundred-2048').current, 100);
  const streak = Array.from({ length: 10 }, (_, index) => record(index, { maxTile: 2048 }));
  assert.equal(status(streak.slice(0, -1), 'streak-10').unlocked, false);
  assert.equal(status([...streak, record(10)].reverse(), 'streak-10').unlocked, true);
  assert.equal(status([...streak, record(10)], 'streak-10').current, 10);
  assert.equal(status([...streak.slice(0, 5), record(5), ...streak.slice(6)], 'streak-10').unlocked, false);
});

test('three 1024 products before the first 2048 satisfy 群龙无首, including later 2048', () => {
  let result = step(createGameAchievementState(), 'a', { mergeProducts: [1024, 1024] });
  result = step(result.state, 'b', { mergeProducts: [1024] });
  assert.deepEqual(result.unlocked, ['three-1024']);
  result = step(result.state, 'c', { mergeProducts: [2048] });
  assert.equal(result.state.unlocked.includes('three-1024'), true);
  let tied = step(createGameAchievementState(), 'a', { mergeProducts: [1024, 1024] });
  tied = step(tied.state, 'b', { mergeProducts: [1024, 2048] });
  assert.equal(tied.state.unlocked.includes('three-1024'), false);
});

test('游龙 requires the first 2048 merge at no more than 20048 post-operation points', () => {
  assert.equal(step(createGameAchievementState(), 'a', {
    mergeProducts: [2048, 4], score: 20048
  }).unlocked.includes('under-20000'), true);
  assert.equal(step(createGameAchievementState(), 'a', {
    mergeProducts: [2048], score: 20049
  }).unlocked.includes('under-20000'), false);
  assert.equal(step(createGameAchievementState(), 'a', {
    mergeProducts: [1024], score: 9000
  }).unlocked.includes('under-20000'), false);
  assert.equal(step({ ...createGameAchievementState(), hasMerged2048: true }, 'a', {
    mergeProducts: [2048], score: 20048
  }).unlocked.includes('under-20000'), false);
});

test('双子星 requires two equal merge products of at least 128 in one operation', () => {
  for (const products of [[64, 64], [128, 256], [2048]]) {
    assert.equal(step(createGameAchievementState(), 'a', { mergeProducts: products })
      .unlocked.includes('double-2048'), false);
  }
  for (const products of [[128, 128], [256, 64, 256], [2048, 2048]]) {
    assert.equal(step(createGameAchievementState(), 'a', { mergeProducts: products })
      .unlocked.includes('double-2048'), true);
  }
  let one = step(createGameAchievementState(), 'a', { mergeProducts: [128] });
  one = step(one.state, 'b', { mergeProducts: [128] });
  assert.equal(one.state.unlocked.includes('double-2048'), false);
  const unlocked = step(one.state, 'c', { mergeProducts: [128, 128] });
  assert.deepEqual(unlocked.unlocked, ['double-2048']);
  assert.deepEqual(step(unlocked.state, 'c', { mergeProducts: [128, 128] }).unlocked, []);
  assert.equal(status([], 'double-2048', ['double-2048']).unlocked, true);
});

test('九尾 counts an escape only when the spawned after-board has an empty cell, once per operation', () => {
  const after = fullWithMoves.map((row) => [...row]);
  after[0][0] = null;
  let state = createGameAchievementState();
  for (let index = 0; index < 8; index += 1) {
    state = step(state, index, { beforeBoard: fullWithMoves, afterBoard: after }).state;
  }
  assert.equal(state.escapes, 8);
  const ninth = step(state, 8, { beforeBoard: fullWithMoves, afterBoard: after });
  assert.deepEqual(ninth.unlocked, ['nine-escapes']);
  const duplicate = step(ninth.state, 8, { beforeBoard: fullWithMoves, afterBoard: after });
  assert.equal(duplicate.state.escapes, 9);
  assert.deepEqual(duplicate.unlocked, []);
  assert.equal(step(createGameAchievementState(), 1, {
    beforeBoard: fullWithMoves, afterBoard: fullWithMoves
  }).state.escapes, 0);
});

test('穿云箭 requires four equal cells of at least 16 in a post-operation row or column', () => {
  for (const value of [2, 4, 8]) {
    const below = empty.map((row) => [...row]);
    below[0] = [value, value, value, value];
    assert.deepEqual(step(createGameAchievementState(), `below-${value}`, { afterBoard: below }).unlocked, []);
  }
  const row = empty.map((line) => [...line]);
  row[0] = [16, 16, 16, 16];
  assert.deepEqual(step(createGameAchievementState(), 'row', { afterBoard: row }).unlocked,
    ['straight-four']);
  const column = empty.map((row) => [...row]);
  for (const row of column) row[2] = 32;
  assert.deepEqual(step(createGameAchievementState(), 'a', { afterBoard: column }).unlocked,
    ['straight-four']);
});

test('changed achievement descriptions state the v2.1 thresholds', () => {
  assert.equal(ACHIEVEMENTS.find((item) => item.name === '游龙').description,
    '一局之中，首次合成 2048 的操作结算后总分不高于 20048。');
  assert.equal(ACHIEVEMENTS.find((item) => item.name === '穿云箭').description,
    '一局之中，四枚至少为 16 的相同数字，连成一行或一列。');
  assert.equal(status([], 'under-20000', ['under-20000']).unlocked, true);
});

test('v2.11 achievement descriptions state the equal-product and row-column rules', () => {
  assert.equal(ACHIEVEMENTS.find((item) => item.id === 'double-2048').description,
    '一次操作中，至少合成两枚相同且不小于 128 的数字。');
  assert.equal(ACHIEVEMENTS.find((item) => item.id === 'center-small').description,
    '终局时，同一种不小于 8 的数字在每行、每列都至少出现一次。');
});

test('five terminal special achievements require their exact board evidence', () => {
  assert.equal(evaluateTerminalAchievements(record(0, { maxTile: 128 })).includes('under-256'), true);
  assert.equal(evaluateTerminalAchievements(record(0, { maxTile: 256 })).includes('under-256'), false);
  assert.equal(evaluateTerminalAchievements(record(0, { maxTile: 2, qualified: false })).length, 0);
  assert.equal(evaluateTerminalAchievements(record(0, { maxTile: 512,
    evidence: { terminalBoard: dead, firstFullBoardNoMoves: true }
  })).includes('first-full-dead'), true);
  assert.equal(evaluateTerminalAchievements(record(0, { maxTile: 512,
    evidence: { terminalBoard: dead, firstFullBoardNoMoves: false }
  })).includes('first-full-dead'), false);
  assert.equal(evaluateTerminalAchievements(record(0, { maxTile: 512,
    evidence: { terminalBoard: empty }
  })).includes('one-two'), true);
  const twoTwos = empty.map((row) => [...row]);
  twoTwos[0][0] = 2;
  twoTwos[0][1] = 2;
  assert.equal(evaluateTerminalAchievements(record(0, { maxTile: 512,
    evidence: { terminalBoard: twoTwos }
  })).includes('one-two'), false);
  const eight = empty.map((row) => [...row]);
  eight[0] = [128, 128, 128, 128];
  eight[1] = [128, 128, 128, 128];
  assert.equal(evaluateTerminalAchievements(record(0, { maxTile: 128,
    evidence: { terminalBoard: eight }
  })).includes('eight-128'), true);
  eight[1][3] = 64;
  assert.equal(evaluateTerminalAchievements(record(0, { maxTile: 128,
    evidence: { terminalBoard: eight }
  })).includes('eight-128'), false);
});

test('画地为牢 requires one eligible tile value in every final row and column', () => {
  const diagonal = [
    [8, 2, 4, 16], [2, 8, 16, 4], [4, 16, 8, 2], [16, 4, 2, 8]
  ];
  const hasAchievement = (board, qualified = true) =>
    evaluateTerminalAchievements(record(0, { maxTile: 16, qualified,
      evidence: { terminalBoard: board } })).includes('center-small');
  assert.equal(hasAchievement(diagonal), true);
  assert.equal(hasAchievement(diagonal, false), false);
  assert.equal(status([record(0, { maxTile: 16, evidence: { terminalBoard: diagonal } })],
    'center-small').unlocked, true);
  const oneColumn = diagonal.map((row) => [...row]);
  for (let row = 0; row < 4; row += 1) {
    oneColumn[row][0] = 8;
    if (row !== 0) oneColumn[row][row] = 4;
  }
  assert.equal(hasAchievement(oneColumn), false);
  const differentValues = empty.map((row, index) => {
    const line = [...row];
    line[index] = 8 * 2 ** index;
    return line;
  });
  assert.equal(hasAchievement(differentValues), false);
  assert.equal(hasAchievement(fullWithMoves), false);
});

test('first full board determines 天妒 and later dead full board cannot replace it', () => {
  let state = step(createGameAchievementState(), 'a', { afterBoard: fullWithMoves }).state;
  state = step(state, 'b', { beforeBoard: fullWithMoves, afterBoard: dead }).state;
  assert.equal(state.firstFullBoardNoMoves, false);
  state = step(createGameAchievementState(), 'a', { afterBoard: dead, kind: 'over' }).state;
  assert.equal(state.firstFullBoardNoMoves, true);
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state);
});

test('real-time unlocks come only from the permanent store', () => {
  const good = record(0, { evidence: { operationAchievements: ['three-1024'] } });
  assert.equal(status([good], 'three-1024').unlocked, false);
  assert.equal(status([{ ...good, qualified: undefined }], 'three-1024').unlocked, false);
  assert.equal(status([], 'three-1024', ['three-1024']).unlocked, true);
  assert.equal(status([good], 'three-1024').hidden, true);
  assert.equal(status([good], 'nine-escapes').target, null);
});

test('recommendations rank exact positive public progress and retain definition order for ties', () => {
  const records = Array.from({ length: 36 }, (_, index) => record(index, { score: 3000 }));
  const progress = calculateAchievementProgress(records);
  assert.deepEqual(recommendAchievements(progress).map((item) => item.id),
    ['games-50', 'score-5000', 'games-100']);
  assert.equal(recommendAchievements(progress)[0].current, 36);
  const tied = progress.map((item) => item.id === 'score-5000'
    ? { ...item, current: 3600 } : item);
  assert.deepEqual(recommendAchievements(tied).slice(0, 2).map((item) => item.id),
    ['games-50', 'score-5000']);
});

test('recommendations exclude permanent unlocks, lower bounds, unknown and historical streaks', () => {
  const records = Array.from({ length: 36 }, (_, index) => record(index, {
    score: 3000, maxTile: index < 9 ? 2048 : 2
  }));
  const progress = calculateAchievementProgress(records, ['games-50', 'score-15000']);
  const recommendations = recommendAchievements(progress);
  assert.equal(recommendations.some((item) => item.id === 'games-50'), false);
  assert.equal(recommendations.some((item) => item.category === 'score'), false);
  assert.equal(recommendations.some((item) => item.id === 'streak-10'), false);
  assert.equal(recommendations.some((item) => item.category === 'tile'), false);
  assert.deepEqual(recommendAchievements(calculateAchievementProgress([])), []);
  assert.deepEqual(recommendAchievements(progress.map((item) => ({ ...item, unlocked: true }))), []);
});
