import { ACHIEVEMENTS } from './achievements.js';

export function createChangeHandler(getPanel) {
  const announcedRecords = new Set();
  const announcedAchievements = new Set();
  return {
    onChange(change) {
      const panel = getPanel();
      if (!panel) return;
      const recordId = change.status === 'saved' ? change.record?.id : null;
      const savedRecordId = recordId && !announcedRecords.has(recordId) ? recordId : null;
      if (savedRecordId) announcedRecords.add(savedRecordId);
      const unlocked = (change.unlocked ?? [])
        .filter((id) => !announcedAchievements.has(id))
        .map((id) => ACHIEVEMENTS.find((item) => item.id === id))
        .filter(Boolean);
      for (const achievement of unlocked) announcedAchievements.add(achievement.id);
      panel.setStatus({ ...change, record: savedRecordId ? change.record : null });
      if (savedRecordId || change.status === 'invalidated' || unlocked.length) {
        panel.refresh(savedRecordId ? { savedRecordId } : undefined);
      }
      for (const achievement of unlocked) panel.showToast(achievement);
    },
    reset() { announcedRecords.clear(); announcedAchievements.clear(); }
  };
}
