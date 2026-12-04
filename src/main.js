import { createStorage } from './storage.js';
import { createTracker } from './tracker.js';
import { createPanel } from './panel.js';
import { watchGame } from './play2048.js';

if (location.origin === 'https://play2048.co' && location.pathname === '/') {
  const storage = createStorage({
    getValue: (key, fallback) => GM_getValue(key, fallback),
    setValue: (key, value) => GM_setValue(key, value),
    deleteValue: (key) => GM_deleteValue(key),
    listValues: () => GM_listValues()
  });

  function start() {
    let tracker;
    const panel = createPanel(storage, () => tracker.retry());
    try {
      tracker = createTracker(storage, { onChange: panel.setStatus });
      void watchGame((snapshot) => tracker.observe(snapshot));
    } catch {
      panel.setStatus({ status: 'read-error' });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}
