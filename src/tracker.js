import { SOURCE, sameRecord } from './storage.js';
import { advanceGameAchievements, calculateAchievementProgress, createGameAchievementState } from './achievements.js';

function validSnapshot(s) {
  return s && ['fresh', 'playing', 'won', 'over'].includes(s.kind) &&
    typeof s.siteGameId === 'string' && s.siteGameId.length > 0 &&
    Number.isSafeInteger(s.score) && s.score >= 0 &&
    Number.isSafeInteger(s.maxTile) && s.maxTile >= 2 &&
    typeof s.fingerprint === 'string' && s.fingerprint.length > 0 &&
    Number.isSafeInteger(s.moveCount) && s.moveCount >= 0 &&
    typeof s.skillUsed === 'boolean' &&
    (s.action === null || typeof s.action === 'string') &&
    Array.isArray(s.mergeProducts) && Array.isArray(s.board) && s.board.length === 4 &&
    s.board.every((row) => Array.isArray(row) && row.length === 4 &&
      row.every((tile) => tile === null || Number.isSafeInteger(tile) && tile >= 2));
}

function unlockedIds(records, permanent) {
  return calculateAchievementProgress(records, permanent)
    .filter((achievement) => achievement.unlocked).map((achievement) => achievement.id);
}

export function createTracker(storage, options = {}) {
  const makeId = options.makeId ?? (() => crypto.randomUUID());
  const now = options.now ?? (() => new Date().toISOString());
  const notify = options.onChange ?? (() => {});
  let state = storage.getTrackingState();
  let firstObservation = true;
  let status = 'waiting';
  let lastObservedGameId = null;
  let ignoredGameId = null;

  if (state && (!['active', 'pending', 'saved', 'invalidating', 'invalidated'].includes(state.stage) ||
      typeof state.id !== 'string' || typeof state.siteGameId !== 'string')) {
    throw new Error('临时跟踪状态无效');
  }
  // Pre-v1 tracking state has no proof of a complete, skill-free game.
  if (state && !Number.isSafeInteger(state.moveCount)) state = null;

  function setStatus(next, record = null, unlocked = []) {
    status = next;
    try { notify({ status, record, unlocked }); } catch { /* View failure must not block saving. */ }
  }
  function persist(next) {
    storage.setTrackingState(next);
    state = next;
  }
  function start(s) {
    if (s.kind !== 'fresh' || s.moveCount !== 0 || s.score !== 0 || s.skillUsed) {
      setStatus('waiting');
      return;
    }
    persist({
      stage: 'active', id: makeId(), siteGameId: s.siteGameId,
      fingerprint: s.fingerprint, board: s.board, score: s.score, maxTile: s.maxTile,
      moveCount: 0, achievements: createGameAchievementState(), pendingUnlocks: []
    });
    setStatus('tracking');
  }
  function flushUnlocks() {
    if (!state?.pendingUnlocks?.length) return true;
    try {
      const previous = storage.getUnlocks();
      const unlocked = state.pendingUnlocks.filter((id) => !previous.includes(id));
      if (unlocked.length) {
        const alreadyDisplayed = new Set(unlockedIds(storage.listRecords(), previous));
        storage.setUnlocks([...previous, ...unlocked]);
        setStatus(state.stage === 'invalidated' ? 'invalidated' : 'tracking', null,
          unlocked.filter((id) => !alreadyDisplayed.has(id)));
      }
      persist({ ...state, pendingUnlocks: [] });
      if (!unlocked.length && status === 'save-error') {
        setStatus(state.stage === 'invalidated' ? 'invalidated' : 'tracking');
      }
      return true;
    } catch {
      setStatus('save-error');
      return false;
    }
  }
  function invalidate() {
    try {
      state = { ...state, stage: 'invalidating' };
      storage.invalidateRecord(state.id);
      persist({ ...state, stage: 'invalidated' });
      setStatus('invalidated');
      return true;
    } catch {
      setStatus('save-error');
      return false;
    }
  }
  function finishPending() {
    try { storage.setTrackingState(state); }
    catch { setStatus('save-error'); return false; }
    if (!flushUnlocks()) return false;
    const record = state.record;
    try {
      if (storage.getInvalidated().includes(state.id)) return invalidate();
      if (!state.terminalUnlocks) {
        const before = unlockedIds(storage.listRecords(), storage.getUnlocks());
        const after = unlockedIds([...storage.listRecords(), record], storage.getUnlocks());
        persist({ ...state, terminalUnlocks: after.filter((id) => !before.includes(id)) });
      }
      const existing = storage.getRecord(state.id);
      if (existing && !sameRecord(existing, record)) throw new Error('已有相同 ID 的不同战绩');
      if (!existing) storage.putRecord(record);
      const { record: _record, ...tracked } = state;
      persist({ ...tracked, stage: 'saved' });
      setStatus('saved', record, state.terminalUnlocks ?? []);
      return true;
    } catch {
      setStatus('save-error');
      return false;
    }
  }
  function advance(s) {
    if (s.action !== 'move') return invalidate() && false;
    const result = advanceGameAchievements(state.achievements, {
      operationId: s.siteGameId + ':' + s.moveCount, beforeBoard: state.board,
      afterBoard: s.board, mergeProducts: s.mergeProducts, score: s.score, kind: s.kind
    });
    const next = { ...state, fingerprint: s.fingerprint, board: s.board, score: s.score,
      maxTile: Math.max(state.maxTile, s.maxTile), moveCount: s.moveCount,
      achievements: result.state,
      pendingUnlocks: [...new Set([...state.pendingUnlocks, ...result.unlocked])] };
    try { persist(next); }
    catch (error) {
      if (s.kind !== 'over') throw error;
      state = next;
    }
    if (s.kind !== 'over') {
      if (!flushUnlocks()) return false;
      setStatus('tracking');
    }
    return true;
  }
  function observe(s) {
    if (storage.hasPendingClear()) {
      setStatus('clear-error');
      return status;
    }
    if (!validSnapshot(s)) {
      if (state?.stage === 'active') {
        try { persist({ ...state, stage: 'invalidated' }); }
        catch { setStatus('save-error'); return status; }
      }
      setStatus('read-error');
      return status;
    }
    lastObservedGameId = s.siteGameId;
    if (s.siteGameId === ignoredGameId) {
      setStatus('waiting');
      return status;
    }
    ignoredGameId = null;
    try {
      if (firstObservation) {
        firstObservation = false;
        if (state?.stage === 'active' && state.siteGameId === s.siteGameId &&
            (state.moveCount !== s.moveCount || state.fingerprint !== s.fingerprint ||
              state.score !== s.score || state.maxTile !== s.maxTile)) invalidate();
      }
      if (state?.siteGameId === s.siteGameId &&
          (s.skillUsed || state.stage === 'saved' && s.kind !== 'over') &&
          state.stage !== 'invalidated' && !invalidate()) return status;
      if (state?.stage === 'invalidating' && !invalidate()) return status;
      if (state?.stage === 'pending' && !finishPending()) return status;
      if (state?.pendingUnlocks?.length && s.kind !== 'over' && !flushUnlocks()) return status;
      if (!state || state.siteGameId !== s.siteGameId) {
        state = null;
        start(s);
        return status;
      }
      if (state.stage === 'saved' || state.stage === 'invalidated') {
        setStatus(state.stage === 'saved' ? 'saved' : 'invalidated');
        return status;
      }
      if (s.moveCount < state.moveCount || s.moveCount > state.moveCount + 1) {
        invalidate();
        return status;
      }
      if (s.moveCount === state.moveCount + 1 && !advance(s)) return status;
      if (s.moveCount === state.moveCount &&
          (s.fingerprint !== state.fingerprint || s.score !== state.score)) {
        invalidate();
        return status;
      }
      if (s.kind === 'over') {
        const record = {
          id: state.id, source: SOURCE, endedAt: now(), score: s.score,
          maxTile: state.maxTile, qualified: true,
          evidence: {
            terminalBoard: s.board,
            firstFullBoardNoMoves: state.achievements.firstFullBoardNoMoves,
            operationAchievements: state.achievements.unlocked
          }
        };
        state = { ...state, stage: 'pending', record };
        finishPending();
      } else setStatus('tracking');
    } catch {
      setStatus('save-error');
    }
    return status;
  }
  function clearData() {
    try {
      storage.clearAllData();
      ignoredGameId = lastObservedGameId ?? state?.siteGameId ?? null;
      state = null;
      firstObservation = true;
      setStatus('waiting');
      return status;
    } catch (error) {
      setStatus('clear-error');
      throw error;
    }
  }
  return {
    observe,
    clearData,
    retry() {
      if (storage.hasPendingClear()) {
        try { return clearData(); }
        catch { return status; }
      }
      if (state?.stage === 'invalidating') invalidate();
      if (state?.stage === 'pending') finishPending();
      if (state?.pendingUnlocks?.length) flushUnlocks();
      return status;
    },
    getStatus() { return status; }
  };
}
