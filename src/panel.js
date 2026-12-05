import styles from './styles.css';
import { calculateStatistics } from './statistics.js';
import { renderDistributionChart, renderTrendChart } from './charts.js';

const PAGE_SIZE = 20;
const integer = new Intl.NumberFormat('zh-CN');
const decimal = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });

function dateTime(value) {
  return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function metric(value, formatter = integer) {
  return value === null ? '暂无数据' : formatter.format(value);
}

function createCell(label, value) {
  const cell = document.createElement('td');
  cell.dataset.label = label;
  cell.textContent = value;
  return cell;
}

export function createPanel(storage, onRetry) {
  const host = document.createElement('div');
  host.id = 'tracker-panel-host';
  const column = document.querySelector('#sidebar-placeholder-left + div');
  if (column) {
    column.insertBefore(host, column.children[1] ?? null);
  } else {
    document.querySelector('#app')?.append(host);
  }
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = styles;
  shadow.append(style);

  const root = document.createElement('div');
  root.innerHTML = `
    <div class="entry">
      <button class="open-button" type="button">我的战绩</button>
      <span class="entry-status" role="status">等待新局</span>
      <span class="toast" role="status" hidden></span>
    </div>
    <div class="overlay" hidden>
      <div class="backdrop"></div>
      <div class="sheet" role="dialog" aria-modal="true" aria-label="我的 2048 战绩" tabindex="-1">
        <header class="panel-header">
          <div><p class="eyebrow">本地战绩</p><h2>我的 2048 战绩</h2><p class="panel-status">等待新局</p></div>
          <button class="close-button" type="button" aria-label="关闭战绩面板">关闭</button>
        </header>
        <div class="content">
          <p class="message" role="status" hidden></p>
          <section aria-labelledby="overview-heading">
            <h3 id="overview-heading">全量概览</h3>
            <div class="metrics"></div>
            <p class="scope-note">统计仅包含正常结束的对局。请在单个游戏标签页中使用。</p>
          </section>
          <section aria-labelledby="trend-heading">
            <div class="section-heading"><h3 id="trend-heading">成绩变化</h3>
              <div class="segmented" aria-label="成绩变化范围">
                <button type="button" data-range="recent" aria-pressed="true">最近 100 局</button>
                <button type="button" data-range="all" aria-pressed="false">全部</button>
              </div>
            </div>
            <p class="chart-note">横轴为有效对局序号；参考线显示全局和近 100 局平均分。</p>
            <div class="legend"><span><i class="legend-score"></i>单局分数</span><span class="legend-global"><i class="legend-global-average"></i><span class="legend-label"></span></span><span class="legend-recent"><i class="legend-recent-average"></i><span class="legend-label"></span></span></div>
            <div class="trend-chart chart"></div><p class="point-detail" role="status"></p>
          </section>
          <section aria-labelledby="distribution-heading">
            <h3 id="distribution-heading">每局最大数字</h3>
            <p class="chart-note">每局只计入恰好达到的最大数字分组。</p>
            <div class="distribution-chart chart"></div>
          </section>
          <section aria-labelledby="history-heading">
            <h3 id="history-heading">历史战绩</h3>
            <p class="empty-history" hidden>还没有战绩。完成一局后，这里会自动记录。</p>
            <div class="table-wrap"><table><thead><tr><th scope="col">结束时间</th><th scope="col">分数</th><th scope="col">最大数字</th><th scope="col">操作</th></tr></thead><tbody></tbody></table></div>
            <div class="pagination"><button class="previous" type="button">上一页</button><span class="page-label"></span><button class="next" type="button">下一页</button></div>
          </section>
          <section aria-labelledby="backup-heading">
            <h3 id="backup-heading">备份与恢复</h3>
            <p class="scope-note">数据仅保存在当前浏览器的脚本存储中。清理脚本数据前请先导出备份。</p>
            <div class="backup-actions"><button class="export" type="button">导出 JSON 备份</button><label class="import-label">导入 JSON 备份<input class="import" type="file" accept=".json,application/json"></label></div>
          </section>
        </div>
      </div>
    </div>`;
  shadow.append(root);

  const find = (selector) => root.querySelector(selector);
  const overlay = find('.overlay');
  const entryButton = find('.open-button');
  const message = find('.message');
  const toast = find('.toast');
  let opened = false;
  let page = 0;
  let showAll = false;
  let pendingDelete = null;
  let statistics = calculateStatistics([]);
  let toastTimer = null;
  let averageNumber = null;
  const averageSizeObserver = new ResizeObserver(fitAverageNumber);

  function fitAverageNumber() {
    if (!averageNumber || averageNumber.clientWidth === 0) return;
    averageNumber.style.fontSize = '';
    if (averageNumber.scrollWidth <= averageNumber.clientWidth) return;

    let fittingSize = 1;
    let oversizedSize = parseFloat(getComputedStyle(averageNumber).fontSize);
    for (let step = 0; step < 10; step++) {
      const candidate = (fittingSize + oversizedSize) / 2;
      averageNumber.style.fontSize = `${candidate}px`;
      if (averageNumber.scrollWidth <= averageNumber.clientWidth) fittingSize = candidate;
      else oversizedSize = candidate;
    }
    averageNumber.style.fontSize = `${fittingSize}px`;
  }

  void document.fonts?.ready.then(fitAverageNumber);

  function announce(text, isError = false) {
    message.hidden = !text;
    message.textContent = text;
    message.classList.toggle('error', isError);
  }

  function showToast(text) {
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 4000);
  }

  function renderMetrics() {
    const definitions = [
      ['有效局数', integer.format(statistics.count)],
      ['累计得分', integer.format(statistics.totalScore)],
      ['历史最高分', metric(statistics.bestScore)],
      ['历史最高数字', metric(statistics.maxTile)],
      ['全局平均分 / 近 100 局平均分',
        `${metric(statistics.average, decimal)} / ${metric(statistics.recent100Average, decimal)}`, 'metric-average'],
      ['中位数', metric(statistics.median, decimal)],
      ['达到至少 2048', metric(statistics.rate2048, percent)],
      ['达到至少 4096', metric(statistics.rate4096, percent)]
    ];
    const list = find('.metrics');
    averageSizeObserver.disconnect();
    averageNumber = null;
    list.replaceChildren();
    for (const [label, value, extraClass] of definitions) {
      const item = document.createElement('div');
      item.className = extraClass ? `metric ${extraClass}` : 'metric';
      const name = document.createElement('span');
      name.textContent = label;
      const number = document.createElement('strong');
      number.textContent = value;
      item.append(name, number);
      list.append(item);
      if (extraClass === 'metric-average') {
        averageNumber = number;
        averageSizeObserver.observe(item);
      }
    }
    fitAverageNumber();
  }

  function renderLegend() {
    const global = find('.legend-global');
    const recent = find('.legend-recent');
    const same = statistics.average !== null && statistics.average === statistics.recent100Average;
    global.querySelector('.legend-label').textContent = same
      ? `全局平均分 / 近 100 局平均分相同：${metric(statistics.average, decimal)}`
      : `全局平均分：${metric(statistics.average, decimal)}`;
    recent.hidden = same;
    if (!same) {
      recent.querySelector('.legend-label').textContent = `近 100 局平均分：${metric(statistics.recent100Average, decimal)}`;
    }
  }

  function renderHistory() {
    const totalPages = Math.max(1, Math.ceil(statistics.history.length / PAGE_SIZE));
    page = Math.min(page, totalPages - 1);
    const rows = statistics.history.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    const body = find('tbody');
    body.replaceChildren();
    find('.empty-history').hidden = statistics.count !== 0;
    find('.table-wrap').hidden = statistics.count === 0;
    find('.pagination').hidden = statistics.count === 0;
    rows.forEach((record) => {
      const row = document.createElement('tr');
      row.append(createCell('结束时间', dateTime(record.endedAt)),
        createCell('分数', integer.format(record.score)),
        createCell('最大数字', integer.format(record.maxTile)));
      const action = document.createElement('td');
      action.dataset.label = '操作';
      if (pendingDelete === record.id) {
        const prompt = document.createElement('span');
        prompt.className = 'delete-prompt';
        prompt.textContent = `删除 ${dateTime(record.endedAt)} 的 ${integer.format(record.score)} 分战绩？`;
        const confirm = document.createElement('button');
        confirm.type = 'button';
        confirm.textContent = '确认删除';
        confirm.addEventListener('click', () => {
          try {
            storage.deleteRecord(record.id);
            pendingDelete = null;
            refresh();
            announce('已删除这条战绩。');
          } catch (error) {
            announce(`删除失败：${error.message}`, true);
          }
        });
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.textContent = '取消';
        cancel.addEventListener('click', () => { pendingDelete = null; renderHistory(); });
        action.append(prompt, confirm, cancel);
      } else {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = '删除';
        remove.setAttribute('aria-label', `删除 ${dateTime(record.endedAt)} 的 ${integer.format(record.score)} 分战绩`);
        remove.addEventListener('click', () => { pendingDelete = record.id; renderHistory(); });
        action.append(remove);
      }
      row.append(action);
      body.append(row);
    });
    find('.page-label').textContent = `第 ${page + 1} / ${totalPages} 页`;
    find('.previous').disabled = page === 0;
    find('.next').disabled = page + 1 >= totalPages;
  }

  function render() {
    if (!opened) return;
    renderMetrics();
    renderLegend();
    const points = showAll ? statistics.trend : statistics.trend.slice(-100);
    find('.point-detail').textContent = '';
    renderTrendChart(find('.trend-chart'), points, statistics, (point) => {
      find('.point-detail').textContent = `第 ${point.index} 局 · ${dateTime(point.endedAt)} · ${integer.format(point.score)} 分 · 最大数字 ${integer.format(point.maxTile)}`;
    });
    renderDistributionChart(find('.distribution-chart'), statistics.distribution);
    renderHistory();
  }

  function refresh() {
    try {
      statistics = calculateStatistics(storage.listRecords());
      render();
    } catch (error) {
      announce(`读取历史失败：${error.message}`, true);
    }
  }

  function isolateKeyboard(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
    event.stopPropagation();
  }

  function open() {
    if (opened) return;
    opened = true;
    overlay.hidden = false;
    shadow.addEventListener('keydown', isolateKeyboard);
    shadow.addEventListener('keyup', isolateKeyboard);
    refresh();
    find('.sheet').focus();
  }

  function close() {
    if (!opened) return;
    opened = false;
    overlay.hidden = true;
    averageSizeObserver.disconnect();
    shadow.removeEventListener('keydown', isolateKeyboard);
    shadow.removeEventListener('keyup', isolateKeyboard);
    entryButton.focus();
  }

  entryButton.addEventListener('click', open);
  find('.close-button').addEventListener('click', close);
  find('.backdrop').addEventListener('click', close);
  find('.previous').addEventListener('click', () => { page--; renderHistory(); });
  find('.next').addEventListener('click', () => { page++; renderHistory(); });
  findAll('[data-range]').forEach((button) => button.addEventListener('click', () => {
    showAll = button.dataset.range === 'all';
    findAll('[data-range]').forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
    render();
  }));

  function findAll(selector) { return [...root.querySelectorAll(selector)]; }

  find('.export').addEventListener('click', () => {
    try {
      const blob = new Blob([storage.exportBackup()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = '2048-tracker-backup.json';
      shadow.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      announce('备份已导出。');
    } catch (error) {
      announce(`导出失败：${error.message}`, true);
    }
  });

  find('.import').addEventListener('change', async (event) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const report = storage.importBackup(await file.text());
      refresh();
      const summary = `新增 ${report.added} 条，重复跳过 ${report.skipped} 条，冲突 ${report.conflicts} 条。`;
      announce(report.incomplete ? `导入未完成：${summary}${report.error}` : `导入完成：${summary}`, report.incomplete);
    } catch (error) {
      announce(`导入失败：${error.message}`, true);
    } finally {
      input.value = '';
    }
  });

  function setStatus({ status, record = null }) {
    const short = {
      waiting: '等待新局', tracking: '记录中', saved: '已保存',
      'read-error': '读取失败', 'save-error': '保存失败'
    }[status] ?? '等待新局';
    find('.entry-status').textContent = short;
    const full = {
      waiting: '等待新局。', tracking: '正在记录当前对局。', saved: '本局已保存。',
      'read-error': '暂时无法读取游戏状态，本局尚未记录。',
      'save-error': '本局保存失败，请保留页面并重试。'
    }[status] ?? short;
    const statusElement = find('.panel-status');
    statusElement.replaceChildren(document.createTextNode(full));
    if (status === 'save-error') {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = '重试保存';
      retry.addEventListener('click', onRetry);
      statusElement.append(document.createTextNode(' '), retry);
    }
    if (record) {
      showToast(`已记录：${integer.format(record.score)} 分 · 最大数字 ${integer.format(record.maxTile)}`);
      if (opened) refresh();
    }
  }

  return { setStatus, refresh, open, close, host };
}
