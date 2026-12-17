import styles from './styles.css';
import { calculateStatistics, calculateRatingFeedback, RATING_BANDS } from './statistics.js';
import { calculateAchievementProgress, recommendAchievements } from './achievements.js';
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

export function createPanel(storage, onRetry, onClear) {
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
      <span class="rating-badge" data-rating-group="unrated">未评级</span><span class="entry-status" role="status">等待新局</span>
      <div class="toast" role="status" aria-live="polite" aria-atomic="true" hidden><span class="toast-title"></span><strong class="toast-text"></strong><span class="toast-description" hidden></span><span class="toast-tiles" aria-hidden="true"><i></i><i></i><i></i><i></i></span><span class="toast-timer" aria-hidden="true"></span></div>
    </div>
    <div class="overlay" hidden>
      <div class="backdrop"></div>
      <div class="sheet" role="dialog" aria-modal="true" aria-label="我的 2048 战绩" tabindex="-1">
        <header class="panel-header">
          <div><p class="eyebrow">本地战绩</p><h2>我的 2048 战绩</h2></div>
          <button class="close-button" type="button" aria-label="关闭战绩面板">关闭</button>
        </header>
        <div class="tabs" role="tablist" aria-label="面板页签" data-selected="records"><span class="tab-indicator" aria-hidden="true"></span><button id="records-tab" type="button" role="tab" aria-selected="true" aria-controls="records-panel" tabindex="0" data-tab="records">战绩</button><button id="achievements-tab" type="button" role="tab" aria-selected="false" aria-controls="achievements-panel" tabindex="-1" data-tab="achievements">成就</button></div>
        <div class="content"><div id="records-panel" class="records-view" role="tabpanel" aria-labelledby="records-tab"><p class="panel-status" role="status">等待新局</p>
          <section class="rating-overview" data-rating-group="unrated" aria-labelledby="rating-heading"><h3 id="rating-heading">近期评级</h3><p class="rating-summary"><strong class="rating-grade">未评级</strong><span class="rating-summary-detail"></span></p><p class="rating-current-summary"></p><p class="rating-comparison"></p><div class="rating-progress-wrap" hidden><progress class="rating-progress"></progress><div class="rating-progress-limits"><span class="rating-min"></span><span class="rating-max"></span></div></div><div class="key-metrics" aria-label="关键战绩"></div><details><summary>查看评级标准</summary><p class="scope-note">横轴按档位顺序排列；下方显示所选档的实际分数区间。</p><div class="rating-scale"><div class="rating-scale-labels" aria-hidden="true"></div><input class="rating-range" type="range" min="0" step="1" aria-label="查看评级档位" aria-describedby="rating-selection"><output class="rating-selection" id="rating-selection"></output></div></details></section>
          <p class="message" role="status" hidden></p>
          <section class="first-run" hidden><h3>从新局开始记录</h3><p>打开一局新游戏，完整游玩至正常结束，且不要使用撤销等技能。完成 10 局有效终局后形成近期评级。</p><p>成就和备份功能现在也可以使用。</p></section>
          <section class="trend-section" aria-labelledby="trend-heading">
            <div class="section-heading"><h3 id="trend-heading">成绩变化</h3>
              <div class="segmented" aria-label="成绩变化范围">
                <button type="button" data-range="recent" aria-pressed="true">最近 100 局</button>
                <button type="button" data-range="all" aria-pressed="false">全部</button>
              </div>
            </div>
            <p class="chart-note trend-scope">横轴为有效对局序号；参考线显示全局和近 100 局平均分。</p>
            <div class="trend-chart chart"></div><p class="point-detail" role="status"></p>
          </section>
          <section class="overview-section" aria-labelledby="overview-heading">
            <h3 id="overview-heading">全量概览</h3>
            <dl class="metrics"></dl>
            <p class="scope-note">统计仅包含正常结束的对局。请在单个游戏标签页中使用。</p>
          </section>
          <section class="distribution-section" aria-labelledby="distribution-heading">
            <h3 id="distribution-heading">每局最大数字</h3>
            <p class="chart-note">每局只计入恰好达到的最大数字分组。</p>
            <div class="distribution-chart chart"></div>
          </section>
          <section class="history-section" aria-labelledby="history-heading">
            <h3 id="history-heading">历史战绩</h3>
            <p class="empty-history" hidden>还没有战绩。完成一局后，这里会自动记录。</p>
            <div class="table-wrap"><table><thead><tr><th scope="col">结束时间</th><th scope="col">分数</th><th scope="col">最大数字</th></tr></thead><tbody></tbody></table></div>
            <div class="pagination"><button class="previous" type="button">上一页</button><span class="page-label"></span><button class="next" type="button">下一页</button></div>
          </section>
          <section aria-labelledby="backup-heading">
            <h3 id="backup-heading">备份与恢复</h3>
            <p class="scope-note">数据仅保存在当前浏览器的脚本存储中。清理脚本数据前请先导出备份。</p>
            <div class="backup-actions"><button class="export" type="button">导出 JSON 备份</button><label class="import-label">导入 JSON 备份<input class="import" type="file" accept=".json,application/json"></label></div>
            <p class="backup-feedback" role="status" hidden></p>
            <div class="clear-data"><button class="clear-open" type="button" aria-expanded="false" aria-controls="clear-confirmation">清除数据</button>
              <div id="clear-confirmation" class="clear-confirmation" hidden>
                <p>将清除全部战绩、成就和当前追踪数据，此操作不可撤销。需要保留有效战绩和成就时，请先导出备份。</p>
                <p class="clear-active-warning" role="status" hidden><strong>当前对局尚未结束：确认清除后，本局已记录的数据会被删除，后续产生的数据也不会再被本脚本追踪或记录。</strong></p>
                <div class="clear-actions"><button class="clear-confirm" type="button">确认清除所有数据</button><button class="clear-cancel" type="button">取消</button></div>
                <p class="clear-error" role="alert" hidden></p>
              </div>
            </div>
          </section>
        </div><div id="achievements-panel" class="achievements-view" role="tabpanel" aria-labelledby="achievements-tab" hidden></div></div>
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
  let statistics = calculateStatistics([]);
  let toastTimer = null;
  const toastQueue = [];
  let toastEpoch = 0;
  let importEpoch = 0;
  let records = [];
  let selectedTrendId = null;
  let hasRenderedOpen = false;
  let previousKeyMetrics = null;
  let keyMetricFrames = [];
  let selectedRatingIndex = null;
  let openingTimer = null;
  let ratingChangeTimer = null;
  let achievementFilter = 'all';
  let achievementCategory = 'all';
  let historyReadFailed = false;

  function announce(text, isError = false) {
    message.hidden = !text;
    message.textContent = text;
    message.classList.toggle('error', isError);
  }

  function backupFeedback(text, isError = false) {
    const feedback = find('.backup-feedback');
    feedback.hidden = !text;
    feedback.textContent = text;
    feedback.classList.toggle('error', isError);
    feedback.setAttribute('role', isError ? 'alert' : 'status');
  }

  function queueToast(title, text, description = '', kind = '') {
    toastQueue.push({ title, text, description, kind });
    if (toastTimer) return;
    const epoch = toastEpoch;
    const next = () => {
      if (epoch !== toastEpoch) return;
      if (!toastQueue.length) { toast.hidden = true; toastTimer = null; return; }
      const item = toastQueue.shift();
      toast.classList.toggle('achievement-toast', item.kind === 'achievement');
      toast.querySelector('.toast-title').textContent = item.title;
      toast.querySelector('.toast-text').textContent = item.text;
      const description = toast.querySelector('.toast-description');
      description.textContent = item.description;
      description.hidden = !item.description;
      const timer = document.createElement('span');
      timer.className = 'toast-timer';
      timer.setAttribute('aria-hidden', 'true');
      toast.querySelector('.toast-timer').replaceWith(timer);
      toast.classList.remove('toast-exit');
      toast.hidden = false;
      toastTimer = setTimeout(() => {
        toast.classList.add('toast-exit');
        toastTimer = setTimeout(() => {
          toast.hidden = true;
          requestAnimationFrame(next);
        }, 500);
      }, 4000);
    };
    next();
  }

  function showToast(achievement) {
    queueToast('成就解锁', achievement.name, achievement.description, 'achievement');
  }

  function ratingRange(band) {
    return `均分 ≥${integer.format(band.min)}${band.max === null ? '' : `，<${integer.format(band.max)}`}`;
  }

  function ratingGroup(grade) {
    return grade ? grade[0].toLowerCase() : 'unrated';
  }

  function updateRatingSelection(currentGrade) {
    const index = selectedRatingIndex ?? 0;
    const band = RATING_BANDS[index];
    const range = find('.rating-range');
    const text = `${band.grade} 档：${ratingRange(band)}`;
    range.value = String(index);
    range.setAttribute('aria-valuetext', `${band.grade} 档，${ratingRange(band)}`);
    find('.rating-selection').textContent = `所选 ${text}${band.grade === currentGrade ? '（当前评级）' : ''}`;
  }

  function renderRatingAndAchievements(savedRecordId = null) {
    const feedback = calculateRatingFeedback(records);
    const rating = feedback.rating;
    const label = rating.rated ? rating.grade : '未评级';
    const badge = find('.rating-badge');
    const previousGrade = badge.dataset.grade ?? '';
    badge.textContent = label;
    badge.dataset.grade = rating.grade ?? '';
    badge.dataset.ratingGroup = ratingGroup(rating.grade);
    if (savedRecordId !== null && previousGrade !== badge.dataset.grade) {
      badge.classList.remove('rating-change');
      void badge.offsetWidth;
      badge.classList.add('rating-change');
      clearTimeout(ratingChangeTimer);
      ratingChangeTimer = setTimeout(() => badge.classList.remove('rating-change'), 700);
    }
    find('.rating-overview').dataset.ratingGroup = ratingGroup(rating.grade);
    find('.rating-grade').textContent = label;
    find('.rating-summary-detail').textContent = rating.rated
      ? `近 10 局均分 ${decimal.format(rating.average)}`
      : `${rating.sampleCount} / 10 局`;
    const currentBand = RATING_BANDS.find((band) => band.grade === rating.grade);
    find('.rating-current-summary').textContent = currentBand
      ? feedback.nextBand
        ? `近 10 局均分再提高 ${integer.format(feedback.gap)} 分可达 ${feedback.nextBand.grade}。`
        : '已达到最高档 SSS。'
      : `再完成 ${feedback.remainingGames} 局有效终局后形成评级。`;
    const comparison = feedback.comparison;
    find('.rating-comparison').textContent = comparison
      ? `较前 10 局${{ up: '上升', down: '下降', flat: '持平' }[comparison.direction]} ${decimal.format(comparison.difference)} 分`
      : '';
    const progressWrap = find('.rating-progress-wrap');
    progressWrap.hidden = feedback.progress === null;
    if (feedback.progress !== null) {
      const progress = find('.rating-progress');
      progress.max = 1;
      progress.value = feedback.progress;
      progress.setAttribute('aria-label', `${label} 档内进度：${integer.format(currentBand.min)} 至 ${integer.format(currentBand.max)} 分`);
      find('.rating-min').textContent = integer.format(currentBand.min);
      find('.rating-max').textContent = integer.format(currentBand.max);
    }
    const labels = find('.rating-scale-labels');
    labels.replaceChildren();
    RATING_BANDS.forEach((band) => {
      const item = document.createElement('span');
      item.className = 'rating-scale-label';
      item.textContent = band.grade;
      if (band.grade === rating.grade) {
        item.classList.add('current-band');
        const current = document.createElement('span');
        current.className = 'rating-current';
        current.textContent = '当前';
        item.append(current);
      }
      labels.append(item);
    });
    find('.rating-range').max = String(RATING_BANDS.length - 1);
    if (selectedRatingIndex === null) selectedRatingIndex = Math.max(0, RATING_BANDS.findIndex((band) => band.grade === rating.grade));
    updateRatingSelection(rating.grade);
    renderAchievements();
  }

  function renderAchievements() {
    const view = find('.achievements-view');
    view.replaceChildren();
    const categories = { games: '对局积累', tile: '数字突破', score: '分数突破', special: '特殊成就' };
    const achievements = calculateAchievementProgress(records, storage.getUnlocks());
    const count = document.createElement('h3');
    count.textContent = `成就 ${achievements.filter((item) => item.unlocked).length} / ${achievements.length}`;
    view.append(count);
    const filters = document.createElement('div'); filters.className = 'achievement-filters';
    for (const [value, label] of [['all', '全部'], ['locked', '未解锁'], ['unlocked', '已解锁']]) {
      const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
      button.setAttribute('aria-pressed', String(achievementFilter === value));
      button.addEventListener('click', () => { achievementFilter = value; renderAchievements(); view.querySelector(`.achievement-filters [data-filter="${value}"]`)?.focus(); });
      button.dataset.filter = value; filters.append(button);
    }
    view.append(filters);
    const categoryOptions = achievements.filter((item) => achievementFilter === 'all' || item.unlocked === (achievementFilter === 'unlocked'));
    if (achievementCategory !== 'all' && !categoryOptions.some((item) => item.category === achievementCategory)) achievementCategory = 'all';
    const categoriesNav = document.createElement('div'); categoriesNav.className = 'achievement-categories';
    for (const [value, label] of [['all', '全部分类'], ...Object.entries(categories).filter(([category]) => categoryOptions.some((item) => item.category === category))]) {
      const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
      button.setAttribute('aria-pressed', String(achievementCategory === value));
      button.addEventListener('click', () => { achievementCategory = value; renderAchievements(); view.querySelector(`.achievement-categories [data-category="${value}"]`)?.focus(); });
      button.dataset.category = value; categoriesNav.append(button);
    }
    view.append(categoriesNav);
    const visible = achievements.filter((item) => (achievementFilter === 'all' || item.unlocked === (achievementFilter === 'unlocked')) && (achievementCategory === 'all' || item.category === achievementCategory));
    if (achievementFilter === 'all' && achievementCategory === 'all') {
      const recommended = recommendAchievements(achievements);
      if (recommended.length) {
        const section = document.createElement('section'); section.className = 'recommended-achievements';
        section.setAttribute('aria-labelledby', 'recent-goals-heading');
        const heading = document.createElement('h3'); heading.id = 'recent-goals-heading'; heading.textContent = '近期目标';
        const list = document.createElement('ol'); list.className = 'recommended-goals';
        section.append(heading, list);
        for (const item of recommended) {
          const entry = document.createElement('li'); entry.className = 'recommended-goal';
          const title = document.createElement('div'); title.className = 'goal-heading';
          const name = document.createElement('strong'); name.className = 'goal-name'; name.textContent = item.name;
          const measure = document.createElement('span'); measure.className = 'goal-measure';
          measure.textContent = `${integer.format(item.current)} / ${integer.format(item.target)}`;
          title.append(name, measure);
          const description = document.createElement('p'); description.className = 'goal-description';
          description.textContent = item.description;
          const progress = document.createElement('progress'); progress.className = 'goal-progress';
          progress.max = item.target; progress.value = item.current;
          progress.setAttribute('aria-label', `${item.name}进度`);
          const remaining = document.createElement('span'); remaining.className = 'goal-remaining';
          remaining.textContent = `还差 ${integer.format(item.target - item.current)}`;
          entry.append(title, description, progress, remaining);
          list.append(entry);
        }
        view.append(section);
      }
    }
    if (!visible.length) {
      const empty = document.createElement('section');
      empty.append(document.createTextNode('当前筛选没有成就。 '));
      const reset = document.createElement('button'); reset.type = 'button'; reset.textContent = '返回全部';
      reset.addEventListener('click', () => { achievementFilter = 'all'; achievementCategory = 'all'; renderAchievements(); view.querySelector('.achievement-filters button')?.focus(); });
      empty.append(reset); view.append(empty);
    }
    for (const [category, title] of Object.entries(categories)) {
      const items = visible.filter((item) => item.category === category);
      if (!items.length) continue;
      const section = document.createElement('section');
      const heading = document.createElement('h3'); heading.textContent = title; section.append(heading);
      for (const achievement of items) {
        const item = document.createElement('div'); item.className = 'achievement';
        const state = document.createElement('span'); state.className = 'achievement-state';
        state.textContent = achievement.unlocked ? '已完成' : '未解锁';
        const name = document.createElement('strong');
        name.className = 'achievement-name';
        name.textContent = achievement.name;
        item.classList.toggle('unlocked', achievement.unlocked);
        item.append(state, name);
        if (achievement.hidden && !achievement.unlocked) {
          const secret = document.createElement('p'); secret.className = 'achievement-secret';
          const mark = document.createElement('span'); mark.className = 'achievement-secret-mark'; mark.setAttribute('aria-hidden', 'true'); mark.textContent = '?';
          const hint = document.createElement('span'); hint.className = 'achievement-secret-hint'; hint.textContent = '（解锁后揭晓）';
          secret.append(mark, hint); item.append(secret);
        } else {
          const description = document.createElement('p'); description.textContent = achievement.description; item.append(description);
        }
        if (typeof achievement.target === 'number' && typeof achievement.current === 'number') {
          const progress = document.createElement('progress'); progress.max = achievement.target; progress.value = Math.min(achievement.current, achievement.target);
          progress.setAttribute('aria-label', `${achievement.name}进度`);
          const amount = `${achievement.currentIsLowerBound ? '≥' : ''}${integer.format(achievement.current)}`;
          const summary = achievement.unlocked
            ? `已完成 · ${integer.format(achievement.target)}${achievement.category === 'games' || achievement.id === 'hundred-2048' || achievement.id === 'streak-10' ? ' 局' : ''}`
            : `${amount} / ${integer.format(achievement.target)}${achievement.currentIsLowerBound ? '' : `，还差 ${integer.format(Math.max(0, achievement.target - achievement.current))}${achievement.category === 'games' || achievement.id === 'hundred-2048' ? ' 局' : ''}`}`;
          item.append(progress, document.createTextNode(` ${summary}`));
        }
        section.append(item);
      }
      view.append(section);
    }
  }

  function renderMetrics() {
    const definitions = [
      ['累计得分', integer.format(statistics.totalScore)],
      ['全局平均分数', metric(statistics.average, decimal)],
      ['历史最高数字', metric(statistics.maxTile)],
      ['得分中位数', metric(statistics.median, decimal)],
      ['≥ 2048 达成率', metric(statistics.rate2048, percent)],
      ['≥ 4096 达成率', metric(statistics.rate4096, percent)]
    ];
    const list = find('.metrics');
    list.replaceChildren();
    for (const [label, value] of definitions) {
      const item = document.createElement('div');
      const name = document.createElement('dt');
      name.textContent = label;
      const number = document.createElement('dd');
      number.textContent = value;
      item.append(name, number);
      list.append(item);
    }
  }

  function renderKeyMetrics() {
    const values = [statistics.count, statistics.bestScore, statistics.average];
    const definitions = [
      ['有效局数', values[0], integer],
      ['历史最高分', values[1], integer],
      ['全局平均分', values[2], decimal]
    ];
    keyMetricFrames.forEach(cancelAnimationFrame);
    keyMetricFrames = [];
    const animate = hasRenderedOpen && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const list = find('.key-metrics');
    list.replaceChildren();
    definitions.forEach(([label, value, formatter], index) => {
      const item = document.createElement('div'); item.className = 'metric';
      const name = document.createElement('span'); name.textContent = label;
      const number = document.createElement('strong');
      number.textContent = metric(value, formatter);
      item.append(name, number);
      list.append(item);
      const previous = previousKeyMetrics?.[index];
      if (!animate || value === null || previous === null || previous === undefined || previous === value) return;
      const start = performance.now();
      const frame = (now) => {
        const progress = Math.min(1, (now - start) / 500);
        const eased = 1 - (1 - progress) ** 3;
        const intermediate = previous + (value - previous) * eased;
        number.textContent = formatter.format(formatter === integer ? Math.round(intermediate) : intermediate);
        if (progress < 1) keyMetricFrames.push(requestAnimationFrame(frame));
        else number.textContent = formatter.format(value);
      };
      keyMetricFrames.push(requestAnimationFrame(frame));
    });
    previousKeyMetrics = values;
  }

  function renderHistory(savedRecordId = null) {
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
      if (record.id === savedRecordId) row.classList.add('history-new');
      row.append(createCell('结束时间', dateTime(record.endedAt)),
        createCell('分数', integer.format(record.score)),
        createCell('最大数字', integer.format(record.maxTile)));
      body.append(row);
    });
    find('.page-label').textContent = `第 ${page + 1} / ${totalPages} 页`;
    find('.previous').disabled = page === 0;
    find('.next').disabled = page + 1 >= totalPages;
  }

  function render(savedRecordId = null) {
    if (!opened) return;
    const empty = statistics.count === 0 && !historyReadFailed;
    find('.first-run').hidden = !empty;
    find('.trend-section').hidden = empty;
    find('.distribution-section').hidden = empty;
    find('.history-section').hidden = empty;
    find('.segmented').hidden = statistics.count <= 100;
    find('.trend-scope').textContent = `当前展示 ${showAll ? statistics.count : Math.min(statistics.count, 100)} 局有效终局；评级看近 10 局，图表最多看近 100 局；参考线分别为全局均分和近 100 局均分。`;
    renderKeyMetrics();
    renderMetrics();
    if (empty) { hasRenderedOpen = true; return; }
    const points = showAll ? statistics.trend : statistics.trend.slice(-100);
    const chartHadFocus = shadow.activeElement === find('.trend-chart svg');
    find('.point-detail').textContent = '';
    selectedTrendId = renderTrendChart(find('.trend-chart'), points, statistics, (point) => {
      selectedTrendId = point.id;
      find('.point-detail').textContent = `第 ${point.index} 局 · ${dateTime(point.endedAt)} · ${integer.format(point.score)} 分 · 最大数字 ${integer.format(point.maxTile)}`;
    }, { selectedId: selectedTrendId, restoreFocus: chartHadFocus, highlightId: savedRecordId });
    renderDistributionChart(find('.distribution-chart'), statistics.distribution);
    renderHistory(savedRecordId);
    hasRenderedOpen = true;
  }

  function refresh({ savedRecordId = null } = {}) {
    try {
      records = storage.listRecords().filter((record) => record.qualified === true);
      historyReadFailed = false;
      find('.rating-overview').hidden = false;
      find('.overview-section').hidden = false;
      statistics = calculateStatistics(records);
      renderRatingAndAchievements(savedRecordId);
      render(savedRecordId);
      announce('');
    } catch {
      historyReadFailed = true;
      find('.rating-overview').hidden = true;
      find('.overview-section').hidden = true;
      find('.first-run').hidden = true;
      find('.trend-section').hidden = true;
      find('.distribution-section').hidden = true;
      find('.history-section').hidden = true;
      find('.achievements-view').textContent = '暂时无法读取历史战绩和成就。请检查脚本存储权限，然后刷新页面重试。';
      announce('暂时无法读取历史战绩。请检查脚本存储权限，然后重新打开面板或刷新页面重试。', true);
    }
  }

  function isolateKeyboard(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.type === 'keydown' && event.key === 'Tab') {
      const focusable = findAll('.sheet button, .sheet input, .sheet summary, .sheet a[href], .sheet [tabindex="0"]')
        .filter((element) => element.tabIndex >= 0 && !element.disabled && !element.closest('[hidden]') &&
          (!element.closest('details:not([open])') || element.tagName === 'SUMMARY') &&
          element.getClientRects().length > 0);
      if (focusable.length) {
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = shadow.activeElement;
        if (active === find('.sheet') || event.shiftKey && active === first || !event.shiftKey && active === last) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    }
    event.stopPropagation();
  }

  function open() {
    if (opened) return;
    opened = true;
    overlay.hidden = false;
    hasRenderedOpen = false;
    selectedRatingIndex = null;
    const recordsView = find('.records-view');
    recordsView.classList.remove('opening');
    if (!recordsView.hidden) recordsView.classList.add('opening');
    clearTimeout(openingTimer);
    openingTimer = setTimeout(() => recordsView.classList.remove('opening'), 650);
    shadow.addEventListener('keydown', isolateKeyboard);
    shadow.addEventListener('keyup', isolateKeyboard);
    refresh();
    find('.sheet').focus();
  }

  function close() {
    if (!opened) return;
    opened = false;
    hideClearConfirmation(false);
    overlay.hidden = true;
    keyMetricFrames.forEach(cancelAnimationFrame);
    keyMetricFrames = [];
    clearTimeout(openingTimer);
    find('.records-view').classList.remove('opening');
    shadow.removeEventListener('keydown', isolateKeyboard);
    shadow.removeEventListener('keyup', isolateKeyboard);
    entryButton.focus();
  }

  function activateTab(button) {
    findAll('[data-tab]').forEach((item) => {
      item.setAttribute('aria-selected', String(item === button));
      item.tabIndex = item === button ? 0 : -1;
    });
    find('.tabs').dataset.selected = button.dataset.tab;
    find('.records-view').hidden = button.dataset.tab !== 'records';
    find('.achievements-view').hidden = button.dataset.tab !== 'achievements';
    find('.sheet').scrollTop = 0;
    if (button.dataset.tab === 'records' && opened) render();
  }
  findAll('[data-tab]').forEach((button) => {
    button.addEventListener('click', () => activateTab(button));
    button.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const tabs = findAll('[data-tab]');
      const index = tabs.indexOf(button);
      const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      activateTab(next);
      next.focus();
    });
  });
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
  find('.rating-range').addEventListener('input', (event) => {
    selectedRatingIndex = Number(event.currentTarget.value);
    updateRatingSelection(find('.rating-badge').dataset.grade);
  });

  function findAll(selector) { return [...root.querySelectorAll(selector)]; }

  function hideClearConfirmation(restoreFocus = true) {
    find('.clear-confirmation').hidden = true;
    find('.clear-open').setAttribute('aria-expanded', 'false');
    find('.clear-error').hidden = true;
    if (restoreFocus) find('.clear-open').focus();
  }

  find('.clear-open').addEventListener('click', () => {
    find('.clear-confirmation').hidden = false;
    find('.clear-open').setAttribute('aria-expanded', 'true');
    find('.clear-cancel').focus();
  });
  find('.clear-cancel').addEventListener('click', () => hideClearConfirmation());
  find('.clear-confirm').addEventListener('click', () => {
    importEpoch++;
    try {
      onClear();
      toastEpoch++;
      clearTimeout(toastTimer);
      toastTimer = null;
      toastQueue.length = 0;
      toast.hidden = true;
      page = 0;
      refresh();
      hideClearConfirmation();
      announce('');
      backupFeedback('');
      queueToast('清除完成', '所有数据已清除。');
    } catch {
      const detail = find('.clear-error');
      detail.textContent = '清除未完成。请检查脚本存储权限，然后重试。';
      detail.hidden = false;
    }
  });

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
      backupFeedback('');
      queueToast('导出完成', 'JSON 备份已下载。');
    } catch {
      backupFeedback('导出失败。请检查浏览器下载权限和脚本存储状态，然后重试。', true);
    }
  });

  find('.import').addEventListener('change', async (event) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    const epoch = importEpoch;
    try {
      const text = await file.text();
      if (epoch !== importEpoch) return;
      const report = storage.importBackup(text);
      refresh();
      const summary = `新增 ${report.added} 条，跳过 ${report.skipped} 条，冲突 ${report.conflicts} 条。`;
      backupFeedback(report.incomplete
        ? `导入部分完成：${summary}请检查备份文件与脚本存储状态，然后重新选择文件。`
        : `导入完成：${summary}`, report.incomplete);
    } catch {
      backupFeedback('导入失败。请检查 JSON 备份文件格式与脚本存储权限，然后重试。', true);
    } finally {
      input.value = '';
    }
  });

  function setStatus({ status, record = null }) {
    const short = {
      waiting: '等待新局', tracking: '记录中', saved: '已保存', invalidated: '本局已失格',
      'read-error': '读取失败', 'startup-error': '读取失败', 'save-error': '保存失败', 'clear-error': '清除未完成'
    }[status] ?? '等待新局';
    find('.entry-status').textContent = short;
    const full = {
      waiting: '等待新局。请从新局开始，在单个游戏标签页中完整追踪，且不要使用撤销等技能。',
      tracking: '正在记录当前对局。正常结束且未使用撤销等技能后可计入战绩。',
      saved: '本局已保存并计入战绩。',
      invalidated: '本局已失去战绩资格。请从新局开始完整追踪，且不要使用撤销等技能。',
      'read-error': '暂时无法读取游戏状态，本局尚未记录。',
      'startup-error': '读取本地追踪状态失败，追踪尚未启动。',
      'save-error': '本局保存失败，请保留页面并重试。',
      'clear-error': '数据清除未完成，请在备份区重试清除。'
    }[status] ?? short;
    const statusElement = find('.panel-status');
    statusElement.replaceChildren(document.createTextNode(full));
    if (status === 'save-error' || status === 'startup-error') {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = status === 'save-error' ? '重试保存' : '重试读取';
      retry.addEventListener('click', onRetry);
      statusElement.append(document.createTextNode(' '), retry);
    }
    if (record) {
      queueToast('战绩已保存', `${integer.format(record.score)} 分 · 最大数字 ${integer.format(record.maxTile)}`);
    }
  }

  function setGameKind(kind) {
    find('.clear-active-warning').hidden = !['fresh', 'playing', 'won'].includes(kind);
  }

  refresh();
  return { setStatus, setGameKind, refresh, open, close, host, showToast };
}
