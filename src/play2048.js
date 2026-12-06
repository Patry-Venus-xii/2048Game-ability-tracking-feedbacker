const PLAYING_STATES = new Set(['playing', 'selecting']);

function powerupUses(powerups) {
  if (!powerups || typeof powerups !== 'object' || Array.isArray(powerups)) return null;
  let total = 0;
  for (const value of Object.values(powerups)) {
    if (!value || !Number.isSafeInteger(value.usesCount) || value.usesCount < 0) return null;
    total += value.usesCount;
  }
  return Number.isSafeInteger(total) ? total : null;
}

export function normalizeGame(game) {
  if (!game || typeof game !== 'object' ||
      (typeof game.id !== 'string' && typeof game.id !== 'number') ||
      !String(game.id) || !Number.isSafeInteger(game.score) || game.score < 0 ||
      !Number.isSafeInteger(game.moveCount) || game.moveCount < 0 ||
      !Array.isArray(game.changes) || powerupUses(game.powerups) === null ||
      !Array.isArray(game.board) || game.board.length !== 4 ||
      !game.board.every((row) => Array.isArray(row) && row.length === 4)) return null;

  const kind = game.state === 'gameOver' ? 'over' :
    game.state === 'gameWon' ? 'won' :
      game.state === 'fresh' ? 'fresh' :
        PLAYING_STATES.has(game.state) ? 'playing' : null;
  if (!kind) return null;

  const cells = [];
  const board = Array.from({ length: 4 }, () => Array(4).fill(null));
  const positions = new Set();
  const tileValues = new Map();
  let maxTile = 0;
  for (const row of game.board) {
    for (const cell of row) {
      if (cell == null) continue;
      const x = cell.position?.x;
      const y = cell.position?.y;
      const value = cell.value;
      if (!Number.isInteger(x) || x < 0 || x > 3 || !Number.isInteger(y) || y < 0 || y > 3 ||
          positions.has(`${x},${y}`) || !Number.isSafeInteger(value) || value < 2 ||
          !Number.isInteger(Math.log2(value))) return null;
      positions.add(`${x},${y}`);
      cells.push(`${x},${y}:${value}`);
      board[y][x] = value;
      if (cell.id != null) tileValues.set(cell.id, value);
      maxTile = Math.max(maxTile, value);
    }
  }
  if (!cells.length) return null;
  cells.sort();
  const mergeProducts = [];
  for (const change of game.changes) {
    if (change?.type !== 'tileMerged') continue;
    const value = tileValues.get(change.resultingTile?.tileId);
    if (!Number.isSafeInteger(value) || value < 4 || !Number.isInteger(Math.log2(value))) return null;
    mergeProducts.push(value);
  }
  const action = game.lastAction;
  if (action !== null && action !== undefined &&
      (!action || typeof action !== 'object' || typeof action.type !== 'string')) return null;
  return {
    siteGameId: String(game.id),
    kind,
    score: game.score,
    maxTile,
    fingerprint: cells.join('|'),
    board,
    moveCount: game.moveCount,
    skillUsed: powerupUses(game.powerups) > 0,
    action: action?.type ?? null,
    mergeProducts
  };
}

export function findGameManager(module) {
  return Object.values(module).find((value) => value &&
    typeof value.subscribe === 'function' &&
    typeof value.move === 'function' &&
    typeof value.sanitize === 'function') ?? null;
}

export async function watchGame(onSnapshot) {
  try {
    const scripts = [...document.querySelectorAll('script[type="module"][src]')]
      .filter((script) => new URL(script.src).origin === location.origin);
    for (const script of scripts) {
      const module = await import(script.src);
      const manager = findGameManager(module);
      if (manager) return manager.subscribe((game) => onSnapshot(normalizeGame(game)));
    }
  } catch {
    // A missing or changed game module is a read failure, not an empty game.
  }
  onSnapshot(null);
  return null;
}
