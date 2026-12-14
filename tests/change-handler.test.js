import test from 'node:test';
import assert from 'node:assert/strict';
import { createChangeHandler } from '../src/change-handler.js';

function fakePanel() {
  const calls = [];
  const panel = {
    setStatus(change) { calls.push(['status', change.status, change.record?.id ?? null]); },
    refresh(options) { calls.push(['refresh', options?.savedRecordId ?? null]); },
    showToast(achievement) { calls.push(['achievement', achievement.id]); }
  };
  return { panel, calls };
}

test('saved event refreshes once and queues terminal achievements after saved status', () => {
  const { panel, calls } = fakePanel();
  const { onChange } = createChangeHandler(() => panel);
  const saved = { status: 'saved', record: { id: 'game-1' },
    unlocked: ['streak-10', 'games-10'] };
  onChange(saved);
  assert.deepEqual(calls, [
    ['status', 'saved', 'game-1'],
    ['refresh', 'game-1'],
    ['achievement', 'streak-10'],
    ['achievement', 'games-10']
  ]);
  calls.length = 0;
  onChange(saved);
  assert.deepEqual(calls, [
    ['status', 'saved', null]
  ]);
});

test('immediate unlock remains ahead of later saved event; failures and invalidation do not celebrate', () => {
  const { panel, calls } = fakePanel();
  const { onChange } = createChangeHandler(() => panel);
  onChange({ status: 'tracking', unlocked: ['tile-512'] });
  onChange({ status: 'save-error', unlocked: [] });
  onChange({ status: 'invalidated', unlocked: [] });
  onChange({ status: 'saved', record: { id: 'game-2' }, unlocked: [] });
  assert.deepEqual(calls, [
    ['status', 'tracking', null], ['refresh', null], ['achievement', 'tile-512'],
    ['status', 'save-error', null],
    ['status', 'invalidated', null], ['refresh', null],
    ['status', 'saved', 'game-2'], ['refresh', 'game-2']
  ]);
});

test('clearing data allows a new saved result with a reused ID', () => {
  const { panel, calls } = fakePanel();
  const { onChange, reset } = createChangeHandler(() => panel);
  onChange({ status: 'saved', record: { id: 'game-1' } });
  reset();
  onChange({ status: 'saved', record: { id: 'game-1' } });
  assert.deepEqual(calls.filter(([kind]) => kind === 'refresh'),
    [['refresh', 'game-1'], ['refresh', 'game-1']]);
});
