import test from 'node:test';
import assert from 'node:assert/strict';
import { renderDistributionChart, renderTrendChart, trendRange } from '../src/charts.js';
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
  getBoundingClientRect() { return { left: 0, width: 700 }; }
  focus() {
    this.focused = true;
    this.listeners.get('focus')?.();
  }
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

function legendKeys(element) {
  return descendants(element, 'path').filter((child) =>
    child.getAttribute('data-legend-key') === 'true');
}

function valueTicks(element) {
  return descendants(element, 'text').filter((child) =>
    child.getAttribute('class') === 'axis-label' && child.getAttribute('x') === '50');
}

function draw(points, averages, options = {}, width = 700) {
  const originalDocument = globalThis.document;
  globalThis.document = { createElementNS: (_namespace, name) => new Element(name) };
  const container = new Element('div');
  container.clientWidth = width;
  const selected = [];
  try {
    const selectedId = renderTrendChart(container, points, averages,
      (point) => selected.push(point.index), options);
    return { container, selected, selectedId };
  } finally {
    globalThis.document = originalDocument;
  }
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
  assert.deepEqual(valueTicks(container).map((tick) => tick.textContent), ['0', '1', '2']);
  assert.deepEqual(selected, [1]);
});

test('equal scores have intermediate grouped ticks and legend keys match plotted lines', () => {
  const { container } = draw([point(1, 1000), point(2, 1000)],
    { average: 1000, recent100Average: 1000 });
  const ticks = valueTicks(container);
  assert.ok(ticks.length >= 3);
  assert.ok(ticks.some((tick) => tick.textContent === '1,000'));
  assert.ok(ticks.some((tick) => Number(tick.textContent.replaceAll(',', '')) < 1000));
  assert.ok(ticks.some((tick) => Number(tick.textContent.replaceAll(',', '')) > 1000));
  const keys = legendKeys(container);
  assert.deepEqual(keys.map((key) => key.getAttribute('class')),
    ['score-line', 'shared-average-line']);
  assert.equal(byClass(container, 'shared-average-line').length, 1);
  assert.equal(descendants(container, 'path').filter((path) =>
    path.getAttribute('class') === 'score-line' && !path.getAttribute('data-legend-key')).length, 1);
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
  assert.deepEqual(legendKeys(container).map((key) => key.getAttribute('class')),
    ['score-line', 'global-average-line', 'recent-average-line']);
});

test('reference text stays above points for close averages on narrow and wide charts', () => {
  for (const width of [320, 700]) {
    const { container } = draw([point(1, 1000), point(2, 1001)],
      { average: 1000.01, recent100Average: 1000.02 }, {}, width);
    const dots = descendants(container, 'circle');
    const lowestDotY = Math.min(...dots.map((dot) => Number(dot.getAttribute('cy'))));
    for (const labelClass of ['global-average-label', 'recent-average-label']) {
      const label = byClass(container, labelClass)[0];
      assert.ok(label);
      assert.ok(Number(label.getAttribute('y')) + 8 < lowestDotY,
        `${labelClass} covers a point at width ${width}`);
    }
  }
});

test('large score ranges keep grouped, readable y-axis ticks', () => {
  const { container } = draw([point(1, 0), point(2, 1_000_000_000)],
    { average: 500_000_000, recent100Average: 500_000_001 });
  const ticks = valueTicks(container);
  assert.ok(ticks.length >= 3 && ticks.length <= 6);
  assert.ok(ticks.some((tick) => tick.textContent.includes(',')));
  assert.ok(ticks.every((tick) => !tick.textContent.includes('e+')));
  assert.match(byClass(container, 'global-average-label')[0].textContent, /500,000,000\.0/);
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

test('range copy and point selection follow 100, 101, all, 100, 101 records', () => {
  const makeStatistics = (count, firstScore = 2424) => calculateStatistics(Array.from({ length: count }, (_, index) => ({
    id: String(index + 1), score: index === 0 ? firstScore : 1212, maxTile: 2, qualified: true,
    endedAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString()
  })));
  const hundred = trendRange(makeStatistics(100), false);
  assert.equal(hundred.scope, '全部 100 局');
  assert.deepEqual([hundred.points[0].index, hundred.points.at(-1).index], [1, 100]);
  const statistics = makeStatistics(101);
  const recent = trendRange(statistics, hundred.showAll);
  assert.equal(recent.scope, '最近 100 局，共 101 局');
  assert.equal(recent.points.length, 100);
  assert.deepEqual([recent.points[0].index, recent.points.at(-1).index], [2, 101]);
  assert.equal(statistics.average, 1224);
  assert.equal(statistics.recent100Average, 1212);
  const references = draw(recent.points, statistics).container;
  assert.equal(byClass(references, 'global-average-line').length, 1);
  assert.equal(byClass(references, 'recent-average-line').length, 1);
  const all = trendRange(statistics, true);
  assert.equal(all.scope, '全部 101 局');
  assert.deepEqual([all.points[0].index, all.points.at(-1).index], [1, 101]);
  assert.equal(trendRange(makeStatistics(100), all.showAll).showAll, false);
  assert.equal(trendRange(statistics, false).scope, '最近 100 局，共 101 局');
  const equalStatistics = makeStatistics(101, 1212);
  assert.equal(equalStatistics.average, 1212);
  assert.equal(byClass(draw(trendRange(equalStatistics, false).points, equalStatistics).container,
    'shared-average-line').length, 1);
});

test('101 game selection falls back outside range and persists when visible', () => {
  const statistics = calculateStatistics(Array.from({ length: 101 }, (_, index) => ({
    id: String(index + 1), score: index + 1, maxTile: 2, qualified: true,
    endedAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString()
  })));
  const all = draw(trendRange(statistics, true).points, statistics, { selectedId: '1' });
  assert.equal(all.selectedId, '1');
  const recent = draw(trendRange(statistics, false).points, statistics, { selectedId: all.selectedId });
  assert.equal(recent.selectedId, '101');
  assert.equal(recent.selected.at(-1), 101);
  const selected = draw(trendRange(statistics, false).points, statistics, { selectedId: '50' });
  assert.equal(draw(trendRange(statistics, true).points, statistics,
    { selectedId: selected.selectedId }).selectedId, '50');
});

test('pointer and keyboard selection expose the same point details', () => {
  const { container, selected } = draw([point(1, 100), point(2, 200), point(3, 300)],
    { average: 200, recent100Average: 200 });
  const chart = descendants(container, 'svg')[0];
  assert.match(chart.getAttribute('aria-label'), /有效对局序号/);
  chart.listeners.get('pointerdown')({ clientX: 370 });
  assert.equal(selected.at(-1), 2);
  assert.match(chart.getAttribute('aria-label'), /当前第 2 局，200\.0 分/);
  const event = { key: 'ArrowRight', prevented: false, stopped: false,
    preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
  chart.listeners.get('keydown')(event);
  assert.equal(selected.at(-1), 3);
  assert.equal(event.prevented, true);
  assert.equal(event.stopped, true);
  descendants(container, 'circle')[0].listeners.get('pointerenter')();
  assert.equal(selected.at(-1), 1);
});

test('range redraw retains a selected game and restores chart focus when requested', () => {
  const averages = { average: 200, recent100Average: 200 };
  const all = draw([point(1, 100), point(2, 200), point(3, 300)], averages,
    { selectedId: '2', restoreFocus: true });
  assert.equal(all.selectedId, '2');
  assert.equal(all.selected.at(-1), 2);
  assert.equal(descendants(all.container, 'svg')[0].focused, true);
  const recent = draw([point(2, 200), point(3, 300)], averages, { selectedId: all.selectedId });
  assert.equal(recent.selectedId, '2');
  assert.equal(recent.selected.at(-1), 2);
  assert.equal(descendants(recent.container, 'svg')[0].focused, undefined);
  const missing = draw([point(3, 300)], averages, { selectedId: '2' });
  assert.equal(missing.selectedId, '3');
  assert.equal(missing.selected.at(-1), 3);
});

test('a saved point is highlighted only for its requested render', () => {
  const points = [point(1, 100), point(2, 200)];
  const averages = { average: 150, recent100Average: 150 };
  const saved = draw(points, averages, { highlightId: '2' }).container;
  assert.equal(descendants(saved, 'circle').filter((dot) =>
    dot.getAttribute('class')?.includes('new-point')).length, 1);
  const ordinary = draw(points, averages).container;
  assert.equal(descendants(ordinary, 'circle').filter((dot) =>
    dot.getAttribute('class')?.includes('new-point')).length, 0);
});

test('narrow charts keep readable SVG coordinates and compact reference labels', () => {
  const { container } = draw([point(1, 100), point(2, 200)],
    { average: 150, recent100Average: 175 }, {}, 320);
  const chart = descendants(container, 'svg')[0];
  assert.equal(chart.getAttribute('viewBox'), '0 0 320 240');
  assert.match(byClass(container, 'global-average-label')[0].textContent, /^全局 /);
  assert.match(byClass(container, 'recent-average-label')[0].textContent, /^近百局 /);

  const distribution = new Element('div');
  distribution.clientWidth = 320;
  const originalDocument = globalThis.document;
  globalThis.document = { createElementNS: (_namespace, name) => new Element(name) };
  try {
    renderDistributionChart(distribution, [{ tile: 2048, games: 12 }]);
  } finally {
    globalThis.document = originalDocument;
  }
  const bars = descendants(distribution, 'svg');
  assert.equal(bars[0].getAttribute('viewBox'), '0 0 320 48');
  const count = byClass(distribution, 'bar-count')[0];
  assert.equal(count.textContent, '12 局');
  assert.ok(Number(count.getAttribute('x')) < 320);
});
