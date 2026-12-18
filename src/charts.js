const SVG_NS = 'http://www.w3.org/2000/svg';
const decimal = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const integer = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });

function svgElement(name, attributes = {}) {
  const element = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  return element;
}

function coordinate(value, min, max, start, end) {
  return start + ((value - min) / (max - min)) * (end - start);
}

function chartWidth(container) {
  const available = container.clientWidth || (globalThis.innerWidth ? globalThis.innerWidth - 64 : 700);
  return Math.min(700, Math.max(280, available));
}

function axisBounds(values) {
  const lowest = Math.min(...values);
  const highest = Math.max(...values);
  const padding = Math.max(1, (highest - lowest || Math.abs(highest)) * 0.1);
  const lower = lowest < 0 ? lowest - padding : Math.max(0, lowest - padding);
  const upper = highest + padding;
  const roughStep = Math.max(1, (upper - lower) / 4);
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const scaled = roughStep / magnitude;
  const step = (scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10) * magnitude;
  const min = Math.floor(lower / step) * step;
  const max = Math.max(Math.ceil(upper / step) * step, min + 2 * step);
  return { min, max, step };
}

function appendLegend(chart, x, y, lineClass, labelClass, label) {
  const key = svgElement('path', { d: `M ${x} ${y - 4} L ${x + 24} ${y - 4}`,
    class: lineClass, 'data-legend-key': 'true' });
  const text = svgElement('text', { x: x + 30, y, class: labelClass });
  text.textContent = label;
  chart.append(key, text);
}

export function trendRange(statistics, requestedShowAll) {
  const showAll = statistics.trend.length > 100 && requestedShowAll;
  const points = showAll ? statistics.trend : statistics.trend.slice(-100);
  const scope = statistics.trend.length <= 100
    ? `全部 ${points.length} 局`
    : showAll
      ? `全部 ${points.length} 局`
      : `最近 ${points.length} 局，共 ${statistics.trend.length} 局`;
  return { showAll, points, scope };
}

export function renderTrendChart(container, points, { average, recent100Average }, onSelect,
  { selectedId = null, restoreFocus = false, highlightId = null } = {}) {
  container.replaceChildren();
  if (!points.length) {
    container.textContent = '暂无成绩变化数据。';
    return null;
  }

  const width = chartWidth(container);
  const compact = width < 480;
  const height = 240;
  const left = 58;
  const right = 20;
  const top = compact ? 62 : 46;
  const bottom = 35;
  const values = points.map((point) => point.score);
  if (average !== null) values.push(average);
  if (recent100Average !== null) values.push(recent100Average);
  const { min, max, step } = axisBounds(values);
  const firstIndex = points[0].index;
  const lastIndex = points[points.length - 1].index;
  const x = (point) => firstIndex === lastIndex ? (left + width - right) / 2 :
    coordinate(point.index, firstIndex, lastIndex, left, width - right);
  const y = (value) => coordinate(value, min, max, height - bottom, top);
  const chart = svgElement('svg', { viewBox: `0 0 ${width} ${height}`, role: 'group',
    'aria-label': '成绩变化图，横轴为有效对局序号。使用左右方向键查看对局。', tabindex: 0 });

  for (let value = min; value <= max + step / 2; value += step) {
    const line = svgElement('line', { x1: left, y1: y(value), x2: width - right, y2: y(value), class: 'grid-line' });
    const text = svgElement('text', { x: left - 8, y: y(value) + 4, 'text-anchor': 'end', class: 'axis-label' });
    text.textContent = integer.format(value);
    chart.append(line, text);
  }

  const sharedAverage = average !== null && average === recent100Average;
  const references = sharedAverage
    ? [{ value: average, lineClass: 'shared-average-line', labelClass: 'global-average-label',
      label: compact ? `全局/近百局 ${decimal.format(average)}` : `全局 / 近 100 局均值 ${decimal.format(average)}` }]
    : [
      { value: average, lineClass: 'global-average-line', labelClass: 'global-average-label',
        label: average === null ? '' : `${compact ? '全局' : '全局均值'} ${decimal.format(average)}` },
      { value: recent100Average, lineClass: 'recent-average-line', labelClass: 'recent-average-label',
        label: recent100Average === null ? '' : `${compact ? '近百局' : '近 100 局均值'} ${decimal.format(recent100Average)}` }
    ];
  appendLegend(chart, 12, 16, 'score-line', 'axis-label', '单局分数');
  let legendRow = 0;
  for (const reference of references) {
    if (reference.value === null) continue;
    const lineY = y(reference.value);
    const line = svgElement('line', { x1: left, y1: lineY, x2: width - right, y2: lineY,
      class: reference.lineClass });
    const legendX = compact || legendRow > 0 ? 12 : 150;
    const legendY = compact ? 32 + legendRow * 16 : legendRow > 0 ? 34 : 16;
    appendLegend(chart, legendX, legendY, reference.lineClass, reference.labelClass, reference.label);
    chart.append(line);
    legendRow++;
  }

  if (points.length > 1) {
    const scorePath = svgElement('path', {
      d: points.map((point, index) => `${index ? 'L' : 'M'} ${x(point)} ${y(point.score)}`).join(' '),
      class: 'score-line'
    });
    chart.append(scorePath);
  }

  const previousIndex = points.findIndex((point) => point.id === selectedId);
  let selected = previousIndex < 0 ? points.length - 1 : previousIndex;
  const dots = points.map((point, index) => {
    const dot = svgElement('circle', { cx: x(point), cy: y(point.score), r: points.length === 1 ? 5 : 3,
      class: point.id === highlightId ? 'score-dot new-point' : 'score-dot', 'aria-hidden': 'true' });
    dot.addEventListener('pointerenter', () => select(index));
    chart.append(dot);
    return dot;
  });

  function select(index) {
    selected = index;
    dots.forEach((dot, position) => dot.setAttribute('r', position === index ? '6' : '3'));
    chart.setAttribute('aria-label', `成绩变化图，横轴为有效对局序号，当前第 ${points[index].index} 局，${decimal.format(points[index].score)} 分。使用左右方向键切换对局。`);
    onSelect(points[index]);
  }
  chart.addEventListener('pointerdown', (event) => {
    const bounds = chart.getBoundingClientRect();
    if (!bounds.width) return;
    const position = (event.clientX - bounds.left) / bounds.width * width;
    const nearest = points.reduce((best, point, index) =>
      Math.abs(x(point) - position) < Math.abs(x(points[best]) - position) ? index : best, 0);
    select(nearest);
  });
  chart.addEventListener('focus', () => select(selected));
  chart.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      select(Math.max(0, Math.min(points.length - 1, selected + (event.key === 'ArrowRight' ? 1 : -1))));
    }
  });
  select(selected);

  const firstLabel = svgElement('text', { x: left, y: height - 7, class: 'axis-label' });
  firstLabel.textContent = String(firstIndex);
  const lastLabel = svgElement('text', { x: width - right, y: height - 7,
    'text-anchor': 'end', class: 'axis-label' });
  lastLabel.textContent = String(lastIndex);
  chart.append(firstLabel, lastLabel);
  container.append(chart);
  if (restoreFocus) chart.focus();
  return points[selected].id;
}

export function renderDistributionChart(container, groups) {
  container.replaceChildren();
  if (!groups.length) {
    container.textContent = '暂无最大数字分布数据。';
    return;
  }

  const width = chartWidth(container);
  const rowHeight = 36;
  const height = groups.length * rowHeight + 12;
  const labelWidth = 78;
  const barWidth = width - labelWidth - 70;
  const largest = Math.max(...groups.map((group) => group.games));
  const chart = svgElement('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img',
    'aria-label': '每局最大数字分布图' });
  groups.forEach(({ tile, games }, index) => {
    const y = index * rowHeight + 8;
    const label = svgElement('text', { x: labelWidth - 12, y: y + 19,
      'text-anchor': 'end', class: 'bar-label' });
    label.textContent = String(tile);
    const bar = svgElement('rect', { x: labelWidth, y, width: Math.max(3, games / largest * barWidth),
      height: 26, rx: 4, class: 'distribution-bar' });
    const count = svgElement('text', { x: labelWidth + games / largest * barWidth + 10,
      y: y + 19, class: 'bar-count' });
    count.textContent = `${games} 局`;
    chart.append(label, bar, count);
  });
  container.append(chart);
}
