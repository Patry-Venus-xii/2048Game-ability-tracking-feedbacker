import { SOURCE } from './storage.js';

function validSnapshot(snapshot) {
  return snapshot && ['playing', 'won', 'over'].includes(snapshot.kind) &&
    typeof snapshot.siteGameId === 'string' && snapshot.siteGameId.length > 0 &&
    Number.isSafeInteger(snapshot.score) && snapshot.score >= 0 &&
    Number.isSafeInteger(snapshot.maxTile) && snapshot.maxTile >= 2 &&
    Number.isInteger(Math.log2(snapshot.maxTile)) &&
    typeof snapshot.fingerprint === 'string' && snapshot.fingerprint.length > 0;
}

export function createTracker(storage, options = {}) {
  const makeId = options.makeId ?? (() => crypto.randomUUID());
  const now = options.now ?? (() => new Date().toISOString());
  const notify = options.onChange ?? (() => {});
  let state = storage.getTrackingState();
  let firstObservation = true;
  let status = 'waiting';

  if (state !== null && (!state || typeof state !== 'object' ||
      !['active', 'pending', 'saved', 'reviving'].includes(state.stage) ||
      typeof state.id !== 'string' || typeof state.siteGameId !== 'string')) {
    throw new Error('临时跟踪状态无效');
  }

  function setStatus(next, record = null) {
    status = next;
    notify({ status, record });
  }

  function persist(next) {
    storage.setTrackingState(next);
    state = next;
  }

  function start(snapshot) {
    const next = {
      stage: 'active',
      id: makeId(),
      siteGameId: snapshot.siteGameId,
      fingerprint: snapshot.fingerprint,
      score: snapshot.score,
      maxTile: snapshot.maxTile
    };
    persist(next);
    setStatus('tracking');
  }

  function finishPending() {
    const record = state.record;
    try {
      // Preserve the frozen result before writing the formal record.
      storage.setTrackingState(state);
      const existing = storage.getRecord(state.id);
      if (existing && (existing.score !== record.score || existing.maxTile !== record.maxTile ||
          existing.endedAt !== record.endedAt || existing.source !== record.source)) {
        throw new Error('已有相同 ID 的不同战绩');
      }
      if (!existing) storage.putRecord(record);
      const { record: _pendingRecord, ...tracked } = state;
      persist({ ...tracked, stage: 'saved' });
      setStatus('saved', record);
      return true;
    } catch {
      setStatus('save-error');
      return false;
    }
  }

  function finishReviving() {
    try {
      storage.setTrackingState(state);
      storage.deleteRecord(state.id);
      persist({ ...state, stage: 'active' });
      setStatus('tracking');
      return true;
    } catch {
      setStatus('save-error');
      return false;
    }
  }

  function observe(snapshot) {
    if (!validSnapshot(snapshot)) {
      setStatus('read-error');
      return status;
    }

    try {
      if (state?.stage === 'pending' && !finishPending()) return status;
      if (state?.stage === 'reviving' && !finishReviving()) return status;
      if (firstObservation && state?.stage === 'active') {
        let existing;
        try {
          existing = storage.getRecord(state.id);
        } catch {
          setStatus('read-error');
          return status;
        }
        if (existing) persist({ ...state, stage: 'saved' });
      }

      if (firstObservation) {
        firstObservation = false;
        if (state && state.siteGameId !== snapshot.siteGameId) state = null;
      }
      if (state && state.siteGameId !== snapshot.siteGameId) state = null;

      if (!state) {
        if (snapshot.kind === 'over') {
          setStatus('waiting');
        } else {
          start(snapshot);
        }
        return status;
      }

      if (state.stage === 'saved') {
        if (snapshot.kind === 'over') {
          setStatus('saved');
        } else {
          state = { ...state, stage: 'reviving', fingerprint: snapshot.fingerprint,
            score: snapshot.score, maxTile: snapshot.maxTile };
          finishReviving();
        }
        return status;
      }

      if (snapshot.kind === 'over') {
        const record = {
          id: state.id,
          source: SOURCE,
          endedAt: now(),
          score: snapshot.score,
          maxTile: snapshot.maxTile
        };
        state = { ...state, stage: 'pending', fingerprint: snapshot.fingerprint,
          score: snapshot.score, maxTile: snapshot.maxTile, record };
        finishPending();
        return status;
      }

      if (state.fingerprint !== snapshot.fingerprint || state.score !== snapshot.score ||
          state.maxTile !== snapshot.maxTile) {
        persist({ ...state, fingerprint: snapshot.fingerprint, score: snapshot.score,
          maxTile: snapshot.maxTile });
      }
      setStatus('tracking');
    } catch {
      setStatus('save-error');
    }
    return status;
  }

  return { observe, retry() {
    if (state?.stage === 'pending') finishPending();
    if (state?.stage === 'reviving') finishReviving();
    return status;
  },
    getStatus() { return status; } };
}
