import { byEndTime } from './statistics.js';

const gameMilestones = [
  [10, '小试牛刀'], [50, '游刃有余'], [100, '轻车熟路'],
  [200, '行云流水'], [500, '炉火纯青'], [1000, '出神入化']
];
const tileMilestones = [
  [512, '初出茅庐'], [1024, '崭露头角'], [2048, '功成名就'],
  [4096, '更胜一筹'], [8192, '登峰造极'], [16384, '天外飞仙']
];
const scoreMilestones = [
  [5000, '渐入佳境'], [15000, '锋芒毕露'], [30000, '高山仰止'],
  [60000, '独占鳌头'], [120000, '封狼居胥'], [200000, '九天揽月']
];

const specialAchievements = [
  ['hundred-2048', '挑灯看剑', '百局磨砺，百次登临 2048。', 'count', 100, false],
  ['streak-10', '凌波微步', '连续十局，局局合成 2048。', 'count', 10, false],
  ['three-1024', '群龙无首', '一局之中，未见 2048，先聚三枚 1024。', 'special', null, true],
  // Keep the existing ID so stored permanent unlocks and backups remain readable.
  ['under-20000', '游龙', '一局之中，首次合成 2048 的操作结算后总分不高于 20048。', 'special', null, true],
  ['under-256', '出师未捷', '一局落幕，尚未触及 256。', 'special', null, true],
  ['nine-escapes', '九尾', '一局之中，九度从满盘困局中脱身。', 'special', null, true],
  ['first-full-dead', '天妒', '初次满盘，便已无路可走。', 'special', null, true],
  ['one-two', '圆寂', '终局之时，盘上至多留下一枚 2。', 'special', null, true],
  ['eight-128', '满天星', '终局之时，至少八枚数字达到 128。', 'special', null, true],
  ['center-small', '画地为牢', '终局时，同一种不小于 8 的数字在每行、每列都至少出现一次。', 'special', null, true],
  ['double-2048', '双子星', '一次操作中，至少合成两枚相同且不小于 128 的数字。', 'special', null, true],
  ['straight-four', '穿云箭', '一局之中，四枚至少为 16 的相同数字，连成一行或一列。', 'special', null, true]
];

export const ACHIEVEMENTS = Object.freeze([
  ...gameMilestones.map(([target, name]) => ({
    id: `games-${target}`, name, category: 'games', description: `完成 ${target} 局有效对局。`,
    hidden: false, kind: 'count', target
  })),
  ...tileMilestones.map(([target, name]) => ({
    id: `tile-${target}`, name, category: 'tile', description: `单局最大数字达到 ${target}。`,
    hidden: false, kind: 'tile', target
  })),
  ...scoreMilestones.map(([target, name]) => ({
    id: `score-${target}`, name, category: 'score', description: `单局分数达到 ${target}。`,
    hidden: false, kind: 'score', target
  })),
  ...specialAchievements.map(([id, name, description, kind, target, hidden]) => ({
    id, name, category: 'special', description, hidden, kind, target
  }))
]);


function isBoard(board) {
  return Array.isArray(board) && board.length === 4 &&
    board.every((row) => Array.isArray(row) && row.length === 4);
}

function isFull(board) {
  return isBoard(board) && board.every((row) => row.every((tile) => tile != null && tile !== 0));
}

function hasLegalMove(board) {
  if (!isFull(board)) return true;
  for (let row = 0; row < 4; row += 1) {
    for (let column = 0; column < 4; column += 1) {
      const tile = board[row][column];
      if (column < 3 && tile === board[row][column + 1]) return true;
      if (row < 3 && tile === board[row + 1][column]) return true;
    }
  }
  return false;
}

function hasStraightFour(board) {
  if (!isBoard(board)) return false;
  for (let index = 0; index < 4; index += 1) {
    const row = board[index];
    const column = board.map((line) => line[index]);
    if ([row, column].some((line) => line[0] >= 16 && line.every((tile) => tile === line[0]))) return true;
  }
  return false;
}

export function createGameAchievementState() {
  return {
    merged1024: 0,
    hasMerged2048: false,
    escapes: 0,
    hasSeenFullBoard: false,
    firstFullBoardNoMoves: false,
    lastOperationId: null,
    unlocked: []
  };
}

export function advanceGameAchievements(previous, step) {
  const state = previous ?? createGameAchievementState();
  if (step.operationId != null && state.lastOperationId === step.operationId) {
    return { state, unlocked: [] };
  }
  const mergeProducts = step.mergeProducts ?? [];
  const highestTile = isBoard(step.afterBoard) ? Math.max(...step.afterBoard.flat().filter((tile) => tile !== null)) : 0;
  const merged2048 = mergeProducts.includes(2048);
  const merged1024 = mergeProducts.filter((tile) => tile === 1024).length;
  const afterFull = isFull(step.afterBoard);
  const firstFullBoardNoMoves = !state.hasSeenFullBoard && afterFull &&
    !hasLegalMove(step.afterBoard);
  const next = {
    ...state,
    merged1024: state.merged1024 + merged1024,
    hasMerged2048: state.hasMerged2048 || merged2048,
    escapes: state.escapes + Number(isFull(step.beforeBoard) && !afterFull),
    hasSeenFullBoard: state.hasSeenFullBoard || afterFull,
    firstFullBoardNoMoves: state.firstFullBoardNoMoves || firstFullBoardNoMoves,
    lastOperationId: step.operationId ?? null
  };
  const achieved = [];
  for (const [target] of tileMilestones) {
    if (highestTile >= target) achieved.push(`tile-${target}`);
  }
  for (const [target] of scoreMilestones) {
    if (step.score >= target) achieved.push(`score-${target}`);
  }
  if (!state.hasMerged2048 && !merged2048 && next.merged1024 >= 3) achieved.push('three-1024');
  if (!state.hasMerged2048 && merged2048 && step.score <= 20048) achieved.push('under-20000');
  if (next.escapes >= 9) achieved.push('nine-escapes');
  if (mergeProducts.some((tile, index) => tile >= 128 && mergeProducts.indexOf(tile) < index)) {
    achieved.push('double-2048');
  }
  if (hasStraightFour(step.afterBoard)) achieved.push('straight-four');
  const unlocked = achieved.filter((id) => !state.unlocked.includes(id));
  next.unlocked = [...state.unlocked, ...unlocked];
  return { state: next, unlocked };
}

export function evaluateTerminalAchievements(record) {
  if (record.qualified !== true) return [];
  const board = record.evidence?.terminalBoard;
  const result = [];
  if (record.maxTile < 256) result.push('under-256');
  if (!isBoard(board)) return result;
  if (record.evidence.firstFullBoardNoMoves === true && isFull(board) && !hasLegalMove(board)) {
    result.push('first-full-dead');
  }
  const cells = board.flat();
  if (cells.filter((tile) => tile === 2).length <= 1) result.push('one-two');
  if (cells.filter((tile) => tile >= 128).length >= 8) result.push('eight-128');
  for (const tile of new Set(cells)) {
    if (tile >= 8 && board.every((row) => row.includes(tile)) &&
      board[0].every((_, column) => board.some((row) => row[column] === tile))) {
      result.push('center-small');
      break;
    }
  }
  return result;
}

export function calculateAchievementProgress(records, permanentUnlocked = []) {
  const ordered = records.filter((record) => record.qualified === true).sort(byEndTime);
  const unlocked = new Set(permanentUnlocked);
  const unlockedScoreFloor = Math.max(0, ...scoreMilestones
    .filter(([target]) => unlocked.has(`score-${target}`)).map(([target]) => target));
  let reached2048 = 0;
  let streak = 0;
  let longestStreak = 0;
  let bestScore = 0;
  let bestTile = 0;
  for (const record of ordered) {
    bestScore = Math.max(bestScore, record.score);
    bestTile = Math.max(bestTile, record.maxTile);
    if (record.maxTile >= 2048) {
      reached2048 += 1;
      streak += 1;
      longestStreak = Math.max(longestStreak, streak);
    } else {
      streak = 0;
    }
    for (const id of evaluateTerminalAchievements(record)) unlocked.add(id);
  }
  for (const [target] of gameMilestones) if (ordered.length >= target) unlocked.add(`games-${target}`);
  for (const [target] of tileMilestones) if (bestTile >= target) unlocked.add(`tile-${target}`);
  for (const [target] of scoreMilestones) if (bestScore >= target) unlocked.add(`score-${target}`);
  if (reached2048 >= 100) unlocked.add('hundred-2048');
  if (longestStreak >= 10) unlocked.add('streak-10');
  return ACHIEVEMENTS.map((achievement) => {
    let current = null;
    if (achievement.category === 'games') current = ordered.length;
    else if (achievement.category === 'score') current = Math.max(bestScore, unlockedScoreFloor);
    else if (achievement.id === 'hundred-2048') current = reached2048;
    else if (achievement.id === 'streak-10') current = longestStreak;
    return { ...achievement, current, currentIsLowerBound:
      achievement.category === 'score' && unlockedScoreFloor > bestScore,
    unlocked: unlocked.has(achievement.id) };
  });
}

export function recommendAchievements(progress) {
  const definitionOrder = new Map(ACHIEVEMENTS.map((item, index) => [item.id, index]));
  return progress.filter((item) => !item.unlocked && !item.hidden &&
    item.id !== 'streak-10' && !item.currentIsLowerBound &&
    typeof item.current === 'number' && item.current > 0 &&
    typeof item.target === 'number' && item.target > 0 && item.current < item.target)
    .sort((a, b) => b.current / b.target - a.current / a.target ||
      definitionOrder.get(a.id) - definitionOrder.get(b.id))
    .slice(0, 3);
}
