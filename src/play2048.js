const PLAYING_STATES = new Set(['fresh', 'playing', 'selecting']);

export function normalizeGame(game) {
  if (!game || typeof game !== 'object' ||
      (typeof game.id !== 'string' && typeof game.id !== 'number') ||
      !String(game.id) || !Number.isSafeInteger(game.score) || game.score < 0 ||
      !Array.isArray(game.board) || game.board.length !== 4 ||
      !game.board.every((row) => Array.isArray(row) && row.length === 4)) return null;

  const kind = game.state === 'gameOver' ? 'over' :
    game.state === 'gameWon' ? 'won' :
      PLAYING_STATES.has(game.state) ? 'playing' : null;
  if (!kind) return null;

  const cells = [];
  const positions = new Set();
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
      maxTile = Math.max(maxTile, value);
    }
  }
  if (!cells.length) return null;
  cells.sort();
  return {
    siteGameId: String(game.id),
    kind,
    score: game.score,
    maxTile,
    fingerprint: cells.join('|')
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
