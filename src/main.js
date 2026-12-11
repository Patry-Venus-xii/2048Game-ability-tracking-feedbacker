import { createStorage } from './storage.js';
import { createTracker } from './tracker.js';
import { createPanel } from './panel.js';
import { watchGame } from './play2048.js';
import { ACHIEVEMENTS } from './achievements.js';

if (location.origin === 'https://play2048.co' && ['/', '/classic'].includes(location.pathname)) {
  const storage = createStorage({
    getValue: (key, fallback) => GM_getValue(key, fallback),
    setValue: (key, value) => GM_setValue(key, value),
    deleteValue: (key) => GM_deleteValue(key),
    listValues: () => GM_listValues()
  });

  function start() {
    let tracker = null;
    let panel = null;
    let suspended = false;
    let watching = false;

    function onChange(change) {
        if (!panel) return;
        panel.setStatus(change);
        if (change.record || change.status === 'invalidated' || change.unlocked?.length) panel.refresh();
        for (const id of change.unlocked ?? []) {
          const achievement = ACHIEVEMENTS.find((item) => item.id === id);
          if (achievement) panel.showToast(achievement);
        }
    }

    function activateTracking() {
      tracker = createTracker(storage, { onChange });
      suspended = false;
      if (!watching) {
        watching = true;
        void watchGame((snapshot) => {
          if (!suspended) tracker.observe(snapshot);
          panel?.setGameKind(snapshot?.kind);
        });
      }
    }

    function clearData() {
      suspended = true;
      if (tracker) {
        tracker.clearData();
        suspended = false;
      } else {
        storage.clearAllData();
        activateTracking();
      }
    }

    let recoveryFailed = false;
    try { if (storage.hasPendingClear()) storage.clearAllData(); }
    catch { recoveryFailed = true; suspended = true; }
    try { panel = createPanel(storage, () => {
      if (suspended) return;
      if (tracker) tracker.retry();
      else {
        try { activateTracking(); panel?.setStatus({ status: 'waiting' }); }
        catch { panel?.setStatus({ status: 'startup-error' }); }
      }
    }, clearData); }
    catch { /* Tracking remains available. */ }
    if (recoveryFailed) {
      panel?.setStatus({ status: 'clear-error' });
      return;
    }
    try { activateTracking(); }
    catch { panel?.setStatus({ status: 'startup-error' }); }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}
