import test from 'node:test';
import assert from 'node:assert/strict';
import { renderTrendChart } from '../src/charts.js';
import { calculateStatistics } from '../src/statistics.js';

class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.attributes = new Map();
    this.children = [];
    this.listeners = new Map();
    this.textContent = '';
  }

  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name); }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) {
    this.children = children;
    this.textContent = '';
  }
  addEventListener(name, listener) { this.listeners.set(name, listener); }
}

function descendants(element, tagName) {
  return element.children.flatMap((child) => [
    ...(child.tagName === tagName ? [child] : []), ...descendants(child, tagName)
  ]);
}

function byClass(element, className) {
  return [...descendants(element, 'line'), ...descendants(element, 'text')]
    .filter((child) => child.getAttribute('class')?.split(' ').includes(className));
}

function draw(points, averages) {
  const originalDocument = globalThis.document;
  globalThis.document = { createElementNS: (_namespace, name) => new Element(name) };
  const container = new Element('div');
  const selected = [];
  try {
    renderTrendChart(container, points, averages, (point) => selected.push(point.index));
  } finally {
    globalThis.document = originalDocument;
  }
  return { container, selected };
}

function point(index, score) {
  return { index, score, id: String(index), maxTile: 2, endedAt: '2026-01-01T00:00:00.000Z' };
}

test('empty trend shows an empty state without reference lines', () => {
  const { container } = draw([], { average: null, recent100Average: null });
  assert.equal(container.textContent, '暂无成绩变化数据。');
  assert.equal(descendants(container, 'svg').length, 0);
});

test('one zero-score game has a dot and one shared, labeled average line', () => {
  const { container, selected } = draw([point(1, 0)], { average: 0, recent100Average: 0 });
  const lines = byClass(container, 'shared-average-line');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].getAttribute('x1'), '58');
  assert.equal(lines[0].getAttribute('x2'), '680');
  assert.equal(lines[0].getAttribute('y1'), lines[0].getAttribute('y2'));
  assert.ok(Number(lines[0].getAttribute('y1')) >= 18);
  assert.ok(Number(lines[0].getAttribute('y1')) <= 205);
  assert.match(byClass(container, 'global-average-label')[0].textContent, /全局 \/ 近 100 局均值 0\.0/);
  assert.equal(descendants(container, 'circle').length, 1);
  assert.deepEqual(selected, [1]);
});

test('both full-history averages remain inside the plot when visible scores are narrow', () => {
  const { container } = draw([point(100, 1000), point(101, 1001)],
    { average: 51, recent100Average: 1000.5 });
  for (const className of ['global-average-line', 'recent-average-line']) {
    const line = byClass(container, className)[0];
    assert.ok(line);
    assert.equal(line.getAttribute('x1'), '58');
    assert.equal(line.getAttribute('x2'), '680');
    const y = Number(line.getAttribute('y1'));
    assert.ok(y >= 18 && y <= 205, `${className} is outside the plot: ${y}`);
  }
  assert.equal(byClass(container, 'shared-average-line').length, 0);
  assert.match(byClass(container, 'global-average-label')[0].textContent, /51\.0/);
  assert.match(byClass(container, 'recent-average-label')[0].textContent, /1,000\.5/);
});

test('raw unequal averages use two lines even when their displayed values round equally', () => {
  const { container } = draw([point(1, 50), point(2, 51)],
    { average: 50.01, recent100Average: 50.02 });
  const global = byClass(container, 'global-average-line')[0];
  const recent = byClass(container, 'recent-average-line')[0];
  assert.ok(global);
  assert.ok(recent);
  assert.notEqual(global.getAttribute('y1'), recent.getAttribute('y1'));
  assert.equal(byClass(container, 'shared-average-line').length, 0);
});

test('changing visible range keeps both full-history reference values', () => {
  const records = Array.from({ length: 101 }, (_, index) => ({
    id: String(index), score: index + 1, maxTile: 2, qualified: true,
    endedAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString()
  }));
  const statistics = calculateStatistics(records);
  const all = draw(statistics.trend, statistics).container;
  const recent = draw(statistics.trend.slice(-100), statistics).container;
  for (const labelClass of ['global-average-label', 'recent-average-label']) {
    assert.equal(byClass(all, labelClass)[0].textContent, byClass(recent, labelClass)[0].textContent);
  }
  assert.equal(descendants(all, 'circle').length, 101);
  assert.equal(descendants(recent, 'circle').length, 100);
});
