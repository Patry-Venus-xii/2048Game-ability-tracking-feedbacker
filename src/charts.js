const SVG_NS = 'http://www.w3.org/2000/svg';
const decimal = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function svgElement(name, attributes = {}) {
  const element = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  return element;
}

function coordinate(value, min, max, start, end) {
  return start + ((value - min) / (max - min)) * (end - start);
}

export function renderTrendChart(container, points, { average, recent100Average }, onSelect) {
  container.replaceChildren();
  if (!points.length) {
    container.textContent = '暂无成绩变化数据。';
    return;
  }

  const width = 700;
  const height = 240;
  const left = 58;
  const right = 20;
  const top = 18;
  const bottom = 35;
  const values = points.map((point) => point.score);
  if (average !== null) values.push(average);
  if (recent100Average !== null) values.push(recent100Average);
  const valueMin = Math.min(...values);
  const valueMax = Math.max(...values);
  const padding = Math.max(1, (valueMax - valueMin || Math.abs(valueMax)) * 0.1);
  const min = valueMin < 0 ? valueMin - padding : Math.max(0, valueMin - padding);
  const max = valueMax + padding;
  const firstIndex = points[0].index;
  const lastIndex = points[points.length - 1].index;
  const x = (point) => firstIndex === lastIndex ? (left + width - right) / 2 :
    coordinate(point.index, firstIndex, lastIndex, left, width - right);
  const y = (value) => coordinate(value, min, max, height - bottom, top);
  const chart = svgElement('svg', { viewBox: `0 0 ${width} ${height}`, role: 'group',
    'aria-label': '成绩变化图。聚焦后可用左右方向键查看对局。', tabindex: 0 });

  for (const [value, label] of [[max, Math.round(max)], [min, Math.round(min)]]) {
    const line = svgElement('line', { x1: left, y1: y(value), x2: width - right, y2: y(value), class: 'grid-line' });
    const text = svgElement('text', { x: left - 8, y: y(value) + 4, 'text-anchor': 'end', class: 'axis-label' });
    text.textContent = String(label);
    chart.append(line, text);
  }

  const sharedAverage = average !== null && average === recent100Average;
  const references = sharedAverage
    ? [{ value: average, lineClass: 'shared-average-line', labelClass: 'global-average-label',
      label: `全局 / 近 100 局均值 ${decimal.format(average)}`, anchor: 'start', labelX: left + 6 }]
    : [
      { value: average, lineClass: 'global-average-line', labelClass: 'global-average-label',
        label: average === null ? '' : `全局均值 ${decimal.format(average)}`, anchor: 'start', labelX: left + 6 },
      { value: recent100Average, lineClass: 'recent-average-line', labelClass: 'recent-average-label',
        label: recent100Average === null ? '' : `近 100 局均值 ${decimal.format(recent100Average)}`,
        anchor: 'end', labelX: width - right - 6 }
    ];
  for (const reference of references) {
    if (reference.value === null) continue;
    const lineY = y(reference.value);
    const line = svgElement('line', { x1: left, y1: lineY, x2: width - right, y2: lineY,
      class: reference.lineClass });
    const label = svgElement('text', { x: reference.labelX,
      y: lineY + (reference.lineClass === 'recent-average-line' && lineY <= height - bottom - 16 ? 14 : -6),
      'text-anchor': reference.anchor, class: reference.labelClass });
    label.textContent = reference.label;
    chart.append(line, label);
  }

  if (points.length > 1) {
    const scorePath = svgElement('path', {
      d: points.map((point, index) => `${index ? 'L' : 'M'} ${x(point)} ${y(point.score)}`).join(' '),
      class: 'score-line'
    });
    chart.append(scorePath);
  }

  let selected = points.length - 1;
  const dots = points.map((point, index) => {
    const dot = svgElement('circle', { cx: x(point), cy: y(point.score), r: points.length === 1 ? 5 : 3,
      class: 'score-dot' });
    dot.addEventListener('pointerenter', () => select(index));
    dot.addEventListener('click', () => select(index));
    chart.append(dot);
    return dot;
  });

  function select(index) {
    selected = index;
    dots.forEach((dot, position) => dot.setAttribute('r', position === index ? '6' : '3'));
    onSelect(points[index]);
  }
  chart.addEventListener('focus', () => select(selected));
  chart.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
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
}

export function renderDistributionChart(container, groups) {
  container.replaceChildren();
  if (!groups.length) {
    container.textContent = '暂无最大数字分布数据。';
    return;
  }

  const width = 700;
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
