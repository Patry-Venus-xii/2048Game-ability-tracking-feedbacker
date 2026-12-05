// ==UserScript==
// @name         2048 游戏能力追踪反馈器
// @namespace    https://play2048.co/
// @version      0.3.0
// @description  自动记录正常结束的 2048 对局并在本地展示统计
// @match        https://play2048.co/
// @run-at       document-end
// @sandbox      raw
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_listValues
// ==/UserScript==

(() => {
  // src/storage.js
  var SOURCE = "play2048.co";
  var RECORD_PREFIX = "record:";
  var TRACKING_KEY = "tracking:current";
  var RECORD_FIELDS = ["id", "source", "endedAt", "score", "maxTile"];
  function plainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  function validateRecord(record) {
    if (!plainObject(record) || Object.keys(record).sort().join(",") !== [...RECORD_FIELDS].sort().join(",")) {
      throw new Error("战绩字段不完整或包含未知字段");
    }
    if (typeof record.id !== "string" || record.id.length === 0 || record.id.length > 200) {
      throw new Error("战绩 ID 必须是非空字符串");
    }
    if (record.source !== SOURCE) throw new Error("战绩来源不受支持");
    if (typeof record.endedAt !== "string" || Number.isNaN(Date.parse(record.endedAt)) || new Date(record.endedAt).toISOString() !== record.endedAt) {
      throw new Error("结束时间必须是有效的 UTC ISO 时间");
    }
    if (!Number.isSafeInteger(record.score) || record.score < 0) {
      throw new Error("分数必须是非负安全整数");
    }
    if (!Number.isSafeInteger(record.maxTile) || record.maxTile < 2 || !Number.isInteger(Math.log2(record.maxTile))) {
      throw new Error("最大数字必须是至少为 2 的 2 的整数次幂");
    }
    return record;
  }
  function sameRecord(a, b) {
    return RECORD_FIELDS.every((field) => a[field] === b[field]);
  }
  function parseBackup(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error("备份不是有效的 JSON");
    }
    if (!plainObject(data) || Object.keys(data).sort().join(",") !== "records,schemaVersion" || data.schemaVersion !== 1 || !Array.isArray(data.records)) {
      throw new Error("备份格式或版本不受支持");
    }
    data.records.forEach((record, index) => {
      try {
        validateRecord(record);
      } catch (error) {
        throw new Error(`第 ${index + 1} 条战绩无效：${error.message}`);
      }
    });
    return data.records;
  }
  function createStorage(api) {
    function getRecord(id) {
      const value = api.getValue(`${RECORD_PREFIX}${id}`, null);
      return value === null ? null : validateRecord(value);
    }
    function listRecords() {
      return api.listValues().filter((key) => key.startsWith(RECORD_PREFIX)).map((key) => {
        const record = validateRecord(api.getValue(key, null));
        if (key !== `${RECORD_PREFIX}${record.id}`) throw new Error("战绩存储键与 ID 不一致");
        return record;
      });
    }
    function putRecord(record) {
      validateRecord(record);
      const existing = getRecord(record.id);
      if (existing) {
        if (!sameRecord(existing, record)) throw new Error("战绩 ID 冲突");
        return false;
      }
      api.setValue(`${RECORD_PREFIX}${record.id}`, record);
      return true;
    }
    function importBackup(text) {
      const records = parseBackup(text);
      const report = { added: 0, skipped: 0, conflicts: 0, incomplete: false, error: null };
      const seen = /* @__PURE__ */ new Map();
      for (const record of records) {
        const prior = seen.get(record.id);
        if (prior) {
          if (sameRecord(prior, record)) report.skipped++;
          else report.conflicts++;
          continue;
        }
        seen.set(record.id, record);
        try {
          const existing = getRecord(record.id);
          if (existing) {
            if (sameRecord(existing, record)) report.skipped++;
            else report.conflicts++;
          } else {
            api.setValue(`${RECORD_PREFIX}${record.id}`, record);
            report.added++;
          }
        } catch (error) {
          report.incomplete = true;
          report.error = error.message;
          break;
        }
      }
      return report;
    }
    return {
      getRecord,
      listRecords,
      putRecord,
      deleteRecord(id) {
        api.deleteValue(`${RECORD_PREFIX}${id}`);
      },
      getTrackingState() {
        return api.getValue(TRACKING_KEY, null);
      },
      setTrackingState(state) {
        api.setValue(TRACKING_KEY, state);
      },
      exportBackup() {
        return JSON.stringify({ schemaVersion: 1, records: listRecords().sort((a, b) => Date.parse(a.endedAt) - Date.parse(b.endedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) }, null, 2);
      },
      importBackup
    };
  }

  // src/tracker.js
  function validSnapshot(snapshot) {
    return snapshot && ["playing", "won", "over"].includes(snapshot.kind) && typeof snapshot.siteGameId === "string" && snapshot.siteGameId.length > 0 && Number.isSafeInteger(snapshot.score) && snapshot.score >= 0 && Number.isSafeInteger(snapshot.maxTile) && snapshot.maxTile >= 2 && Number.isInteger(Math.log2(snapshot.maxTile)) && typeof snapshot.fingerprint === "string" && snapshot.fingerprint.length > 0;
  }
  function createTracker(storage, options = {}) {
    const makeId = options.makeId ?? (() => crypto.randomUUID());
    const now = options.now ?? (() => (/* @__PURE__ */ new Date()).toISOString());
    const notify = options.onChange ?? (() => {
    });
    let state = storage.getTrackingState();
    let firstObservation = true;
    let status = "waiting";
    if (state !== null && (!state || typeof state !== "object" || !["active", "pending", "saved", "reviving"].includes(state.stage) || typeof state.id !== "string" || typeof state.siteGameId !== "string")) {
      throw new Error("临时跟踪状态无效");
    }
    function setStatus(next, record = null) {
      status = next;
      notify({ status, record });
    }
    function persist(next) {
      storage.setTrackingState(next);
      state = next;
    }
    function start(snapshot) {
      const next = {
        stage: "active",
        id: makeId(),
        siteGameId: snapshot.siteGameId,
        fingerprint: snapshot.fingerprint,
        score: snapshot.score,
        maxTile: snapshot.maxTile
      };
      persist(next);
      setStatus("tracking");
    }
    function finishPending() {
      const record = state.record;
      try {
        storage.setTrackingState(state);
        const existing = storage.getRecord(state.id);
        if (existing && (existing.score !== record.score || existing.maxTile !== record.maxTile || existing.endedAt !== record.endedAt || existing.source !== record.source)) {
          throw new Error("已有相同 ID 的不同战绩");
        }
        if (!existing) storage.putRecord(record);
        const { record: _pendingRecord, ...tracked } = state;
        persist({ ...tracked, stage: "saved" });
        setStatus("saved", record);
        return true;
      } catch {
        setStatus("save-error");
        return false;
      }
    }
    function finishReviving() {
      try {
        storage.setTrackingState(state);
        storage.deleteRecord(state.id);
        persist({ ...state, stage: "active" });
        setStatus("tracking");
        return true;
      } catch {
        setStatus("save-error");
        return false;
      }
    }
    function observe(snapshot) {
      if (!validSnapshot(snapshot)) {
        setStatus("read-error");
        return status;
      }
      try {
        if (state?.stage === "pending" && !finishPending()) return status;
        if (state?.stage === "reviving" && !finishReviving()) return status;
        if (firstObservation && state?.stage === "active") {
          let existing;
          try {
            existing = storage.getRecord(state.id);
          } catch {
            setStatus("read-error");
            return status;
          }
          if (existing) persist({ ...state, stage: "saved" });
        }
        if (firstObservation) {
          firstObservation = false;
          if (state && state.siteGameId !== snapshot.siteGameId) state = null;
        }
        if (state && state.siteGameId !== snapshot.siteGameId) state = null;
        if (!state) {
          if (snapshot.kind === "over") {
            setStatus("waiting");
          } else {
            start(snapshot);
          }
          return status;
        }
        if (state.stage === "saved") {
          if (snapshot.kind === "over") {
            setStatus("saved");
          } else {
            state = {
              ...state,
              stage: "reviving",
              fingerprint: snapshot.fingerprint,
              score: snapshot.score,
              maxTile: snapshot.maxTile
            };
            finishReviving();
          }
          return status;
        }
        if (snapshot.kind === "over") {
          const record = {
            id: state.id,
            source: SOURCE,
            endedAt: now(),
            score: snapshot.score,
            maxTile: snapshot.maxTile
          };
          state = {
            ...state,
            stage: "pending",
            fingerprint: snapshot.fingerprint,
            score: snapshot.score,
            maxTile: snapshot.maxTile,
            record
          };
          finishPending();
          return status;
        }
        if (state.fingerprint !== snapshot.fingerprint || state.score !== snapshot.score || state.maxTile !== snapshot.maxTile) {
          persist({
            ...state,
            fingerprint: snapshot.fingerprint,
            score: snapshot.score,
            maxTile: snapshot.maxTile
          });
        }
        setStatus("tracking");
      } catch {
        setStatus("save-error");
      }
      return status;
    }
    return {
      observe,
      retry() {
        if (state?.stage === "pending") finishPending();
        if (state?.stage === "reviving") finishReviving();
        return status;
      },
      getStatus() {
        return status;
      }
    };
  }

  // src/styles.css
  var styles_default = ':host { display: block; align-self: center; width: min(100%, 492px); padding: 0 12px; margin: 8px 0 0; font-family: Manrope, system-ui, sans-serif; color: #29231d; user-select: text; }\n* { box-sizing: border-box; }\nbutton, input { font: inherit; }\nbutton { cursor: pointer; border: 1px solid #b9aa97; border-radius: 8px; background: #fffdfa; color: #29231d; padding: 8px 12px; font-size: 14px; line-height: 20px; }\nbutton:hover, .import-label:hover { background: #efe8dc; }\nbutton:active, .import-label:active { transform: scale(.98); }\nbutton:focus-visible, input:focus-visible, svg:focus-visible, .import-label:focus-within { outline: 3px solid #346e86; outline-offset: 2px; }\nbutton:disabled { opacity: .45; cursor: default; }\nbutton:disabled:hover { background: #fffdfa; }\n[hidden] { display: none !important; }\n.entry { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 12px; font-size: 14px; line-height: 20px; }\n.open-button { border-color: #716353; background: #635548; color: #fff; font-weight: 600; }\n.open-button:hover { background: #4b4036; }\n.entry-status { color: #61574d; }\n.toast { flex-basis: 100%; color: #245d46; }\n.overlay { position: fixed; inset: 0; z-index: 99999; display: flex; justify-content: flex-end; }\n.backdrop { position: absolute; inset: 0; background: rgb(20 17 14 / 48%); }\n.sheet { position: relative; width: min(880px, 100vw); height: 100dvh; overflow: auto; overscroll-behavior: contain; background: #faf8f4; box-shadow: -8px 0 32px rgb(24 19 13 / 18%); }\n.panel-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 24px; padding: 24px 32px; background: #fffdfa; border-bottom: 1px solid #ddd2c3; }\n.eyebrow { margin: 0 0 4px; font-size: 12px; line-height: 16px; font-weight: 700; letter-spacing: .08em; color: #6c6256; }\nh2 { margin: 0; font-size: 24px; line-height: 32px; font-weight: 700; text-wrap: balance; }\nh3 { margin: 0 0 16px; font-size: 18px; line-height: 28px; font-weight: 700; text-wrap: balance; }\np { text-wrap: pretty; }\n.panel-status { margin: 8px 0 0; color: #61574d; font-size: 14px; line-height: 20px; }\n.panel-status button { padding: 4px 8px; }\n.content { display: grid; gap: 24px; padding: 24px 32px 48px; }\nsection { padding: 24px; border: 1px solid #e1d8cd; border-radius: 12px; background: #fffdfa; }\n.message { margin: 0; padding: 12px 16px; border-radius: 8px; background: #e9f2ed; color: #245d46; font-size: 14px; line-height: 20px; }\n.message.error { background: #f8e9e5; color: #8c3f2e; }\n.metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }\n.metric { min-width: 0; padding: 16px; border-radius: 8px; background: #f2eee8; }\n.metric span { display: block; color: #645a4f; font-size: 12px; line-height: 16px; }\n.metric strong { display: block; margin-top: 8px; overflow-wrap: anywhere; font-size: 20px; line-height: 28px; font-weight: 700; font-variant-numeric: tabular-nums; }\n.metric-average strong { white-space: nowrap; overflow-wrap: normal; }\n.scope-note, .chart-note { margin: 12px 0 0; color: #645a4f; font-size: 14px; line-height: 20px; }\n.section-heading { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; }\n.section-heading h3 { margin-bottom: 0; }\n.segmented { display: flex; gap: 4px; padding: 4px; border-radius: 8px; background: #f2eee8; }\n.segmented button { border: 0; background: transparent; }\n.segmented button[aria-pressed="true"] { background: #fffdfa; box-shadow: 0 1px 3px rgb(24 19 13 / 12%); }\n.legend { display: flex; flex-wrap: wrap; gap: 16px; margin: 16px 0 4px; color: #645a4f; font-size: 12px; line-height: 16px; }\n.legend span { display: flex; align-items: center; gap: 8px; }\n.legend i { display: inline-block; flex: none; width: 24px; height: 0; }\n.legend-score { border-top: 3px solid #346e86; }\n.legend-global-average { border-top: 3px dashed #bb7245; }\n.legend-recent-average { border-top: 3px dotted #8063a1; }\n.chart { width: 100%; min-height: 80px; color: #645a4f; font-size: 14px; line-height: 20px; }\n.chart svg { display: block; width: 100%; height: auto; overflow: visible; }\n.grid-line { stroke: #ded6cb; stroke-width: 1; }\n.axis-label, .bar-label, .bar-count { fill: #645a4f; font: 12px Manrope, system-ui, sans-serif; }\n.score-line { fill: none; stroke: #346e86; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }\n.global-average-line, .shared-average-line { stroke: #bb7245; stroke-width: 2.5; stroke-dasharray: 6 5; }\n.recent-average-line { stroke: #8063a1; stroke-width: 2.5; stroke-dasharray: 2 5; }\n.global-average-label { fill: #8c4e2b; font: 12px Manrope, system-ui, sans-serif; }\n.recent-average-label { fill: #624781; font: 12px Manrope, system-ui, sans-serif; }\n.score-dot { fill: #346e86; stroke: #fffdfa; stroke-width: 2; cursor: pointer; }\n.distribution-bar { fill: #346e86; }\n.point-detail { min-height: 20px; margin: 8px 0 0; color: #50483f; font-size: 14px; line-height: 20px; }\n.table-wrap { overflow-x: auto; }\ntable { width: 100%; border-collapse: collapse; font-size: 14px; line-height: 20px; }\nth { color: #645a4f; font-weight: 600; text-align: left; }\ntd, th { padding: 12px 8px; border-bottom: 1px solid #e7dfd5; }\ntd:nth-child(2), td:nth-child(3) { font-variant-numeric: tabular-nums; }\n.delete-prompt { display: block; margin-bottom: 8px; }\ntd button { margin: 2px 4px 2px 0; padding: 4px 8px; }\n.empty-history { margin: 0; padding: 24px; border-radius: 8px; background: #f2eee8; color: #645a4f; }\n.pagination { display: flex; align-items: center; justify-content: center; gap: 12px; margin-top: 16px; font-size: 14px; }\n.backup-actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 16px; }\n.import-label { display: inline-flex; align-items: center; position: relative; cursor: pointer; border: 1px solid #b9aa97; border-radius: 8px; background: #fffdfa; padding: 8px 12px; font-size: 14px; line-height: 20px; }\n.import-label input { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: pointer; }\n@media (max-width: 600px) {\n  .panel-header { padding: 16px; }\n  .content { padding: 16px 16px 32px; gap: 16px; }\n  section { padding: 16px; }\n  .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }\n  .metric { padding: 12px; }\n  .metric strong { font-size: 18px; line-height: 28px; }\n  thead { display: none; }\n  tr { display: grid; padding: 12px 0; border-bottom: 1px solid #e7dfd5; }\n  td { display: flex; justify-content: space-between; gap: 12px; border: 0; padding: 4px 0; text-align: right; }\n  td::before { content: attr(data-label); color: #645a4f; text-align: left; }\n  td:last-child { flex-wrap: wrap; }\n  .pagination { gap: 8px; }\n}\n';

  // src/statistics.js
  function byEndTime(a, b) {
    const timeDifference = Date.parse(a.endedAt) - Date.parse(b.endedAt);
    if (timeDifference !== 0) return timeDifference;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }
  function calculateStatistics(records) {
    const ordered = [...records].sort(byEndTime);
    const count = ordered.length;
    const totalScore = ordered.reduce((sum, record) => sum + record.score, 0);
    const recentRecords = ordered.slice(-100);
    const recentScore = recentRecords.reduce((sum, record) => sum + record.score, 0);
    const scores = ordered.map((record) => record.score).sort((a, b) => a - b);
    const maxTile = count ? Math.max(...ordered.map((record) => record.maxTile)) : null;
    const bestScore = count ? scores[count - 1] : null;
    const median = count ? count % 2 === 1 ? scores[(count - 1) / 2] : (scores[count / 2 - 1] + scores[count / 2]) / 2 : null;
    const trend = ordered.map((record, offset) => ({
      id: record.id,
      index: offset + 1,
      endedAt: record.endedAt,
      score: record.score,
      maxTile: record.maxTile
    }));
    const groups = /* @__PURE__ */ new Map();
    for (const record of ordered) {
      groups.set(record.maxTile, (groups.get(record.maxTile) ?? 0) + 1);
    }
    return {
      count,
      totalScore,
      bestScore,
      maxTile,
      average: count ? totalScore / count : null,
      recent100Average: count ? recentScore / recentRecords.length : null,
      median,
      rate2048: count ? ordered.filter((record) => record.maxTile >= 2048).length / count : null,
      rate4096: count ? ordered.filter((record) => record.maxTile >= 4096).length / count : null,
      trend,
      distribution: [...groups].sort(([a], [b]) => a - b).map(([tile, games]) => ({ tile, games })),
      history: ordered.reverse()
    };
  }

  // src/charts.js
  var SVG_NS = "http://www.w3.org/2000/svg";
  var decimal = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  function svgElement(name, attributes = {}) {
    const element = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
    return element;
  }
  function coordinate(value, min, max, start, end) {
    return start + (value - min) / (max - min) * (end - start);
  }
  function renderTrendChart(container, points, { average, recent100Average }, onSelect) {
    container.replaceChildren();
    if (!points.length) {
      container.textContent = "暂无成绩变化数据。";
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
    const x = (point) => firstIndex === lastIndex ? (left + width - right) / 2 : coordinate(point.index, firstIndex, lastIndex, left, width - right);
    const y = (value) => coordinate(value, min, max, height - bottom, top);
    const chart = svgElement("svg", {
      viewBox: `0 0 ${width} ${height}`,
      role: "group",
      "aria-label": "成绩变化图。聚焦后可用左右方向键查看对局。",
      tabindex: 0
    });
    for (const [value, label] of [[max, Math.round(max)], [min, Math.round(min)]]) {
      const line = svgElement("line", { x1: left, y1: y(value), x2: width - right, y2: y(value), class: "grid-line" });
      const text = svgElement("text", { x: left - 8, y: y(value) + 4, "text-anchor": "end", class: "axis-label" });
      text.textContent = String(label);
      chart.append(line, text);
    }
    const sharedAverage = average !== null && average === recent100Average;
    const references = sharedAverage ? [{
      value: average,
      lineClass: "shared-average-line",
      labelClass: "global-average-label",
      label: `全局 / 近 100 局均值 ${decimal.format(average)}`,
      anchor: "start",
      labelX: left + 6
    }] : [
      {
        value: average,
        lineClass: "global-average-line",
        labelClass: "global-average-label",
        label: average === null ? "" : `全局均值 ${decimal.format(average)}`,
        anchor: "start",
        labelX: left + 6
      },
      {
        value: recent100Average,
        lineClass: "recent-average-line",
        labelClass: "recent-average-label",
        label: recent100Average === null ? "" : `近 100 局均值 ${decimal.format(recent100Average)}`,
        anchor: "end",
        labelX: width - right - 6
      }
    ];
    for (const reference of references) {
      if (reference.value === null) continue;
      const lineY = y(reference.value);
      const line = svgElement("line", {
        x1: left,
        y1: lineY,
        x2: width - right,
        y2: lineY,
        class: reference.lineClass
      });
      const label = svgElement("text", {
        x: reference.labelX,
        y: lineY + (reference.lineClass === "recent-average-line" && lineY <= height - bottom - 16 ? 14 : -6),
        "text-anchor": reference.anchor,
        class: reference.labelClass
      });
      label.textContent = reference.label;
      chart.append(line, label);
    }
    if (points.length > 1) {
      const scorePath = svgElement("path", {
        d: points.map((point, index) => `${index ? "L" : "M"} ${x(point)} ${y(point.score)}`).join(" "),
        class: "score-line"
      });
      chart.append(scorePath);
    }
    let selected = points.length - 1;
    const dots = points.map((point, index) => {
      const dot = svgElement("circle", {
        cx: x(point),
        cy: y(point.score),
        r: points.length === 1 ? 5 : 3,
        class: "score-dot"
      });
      dot.addEventListener("pointerenter", () => select(index));
      dot.addEventListener("click", () => select(index));
      chart.append(dot);
      return dot;
    });
    function select(index) {
      selected = index;
      dots.forEach((dot, position) => dot.setAttribute("r", position === index ? "6" : "3"));
      onSelect(points[index]);
    }
    chart.addEventListener("focus", () => select(selected));
    chart.addEventListener("keydown", (event) => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        select(Math.max(0, Math.min(points.length - 1, selected + (event.key === "ArrowRight" ? 1 : -1))));
      }
    });
    select(selected);
    const firstLabel = svgElement("text", { x: left, y: height - 7, class: "axis-label" });
    firstLabel.textContent = String(firstIndex);
    const lastLabel = svgElement("text", {
      x: width - right,
      y: height - 7,
      "text-anchor": "end",
      class: "axis-label"
    });
    lastLabel.textContent = String(lastIndex);
    chart.append(firstLabel, lastLabel);
    container.append(chart);
  }
  function renderDistributionChart(container, groups) {
    container.replaceChildren();
    if (!groups.length) {
      container.textContent = "暂无最大数字分布数据。";
      return;
    }
    const width = 700;
    const rowHeight = 36;
    const height = groups.length * rowHeight + 12;
    const labelWidth = 78;
    const barWidth = width - labelWidth - 70;
    const largest = Math.max(...groups.map((group) => group.games));
    const chart = svgElement("svg", {
      viewBox: `0 0 ${width} ${height}`,
      role: "img",
      "aria-label": "每局最大数字分布图"
    });
    groups.forEach(({ tile, games }, index) => {
      const y = index * rowHeight + 8;
      const label = svgElement("text", {
        x: labelWidth - 12,
        y: y + 19,
        "text-anchor": "end",
        class: "bar-label"
      });
      label.textContent = String(tile);
      const bar = svgElement("rect", {
        x: labelWidth,
        y,
        width: Math.max(3, games / largest * barWidth),
        height: 26,
        rx: 4,
        class: "distribution-bar"
      });
      const count = svgElement("text", {
        x: labelWidth + games / largest * barWidth + 10,
        y: y + 19,
        class: "bar-count"
      });
      count.textContent = `${games} 局`;
      chart.append(label, bar, count);
    });
    container.append(chart);
  }

  // src/panel.js
  var PAGE_SIZE = 20;
  var integer = new Intl.NumberFormat("zh-CN");
  var decimal2 = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  var percent = new Intl.NumberFormat("zh-CN", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
  function dateTime(value) {
    return new Date(value).toLocaleString(void 0, { dateStyle: "medium", timeStyle: "short" });
  }
  function metric(value, formatter = integer) {
    return value === null ? "暂无数据" : formatter.format(value);
  }
  function createCell(label, value) {
    const cell = document.createElement("td");
    cell.dataset.label = label;
    cell.textContent = value;
    return cell;
  }
  function createPanel(storage, onRetry) {
    const host = document.createElement("div");
    host.id = "tracker-panel-host";
    const column = document.querySelector("#sidebar-placeholder-left + div");
    if (column) {
      column.insertBefore(host, column.children[1] ?? null);
    } else {
      document.querySelector("#app")?.append(host);
    }
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = styles_default;
    shadow.append(style);
    const root = document.createElement("div");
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
    const overlay = find(".overlay");
    const entryButton = find(".open-button");
    const message = find(".message");
    const toast = find(".toast");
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
      averageNumber.style.fontSize = "";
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
      message.classList.toggle("error", isError);
    }
    function showToast(text) {
      toast.textContent = text;
      toast.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        toast.hidden = true;
      }, 4e3);
    }
    function renderMetrics() {
      const definitions = [
        ["有效局数", integer.format(statistics.count)],
        ["累计得分", integer.format(statistics.totalScore)],
        ["历史最高分", metric(statistics.bestScore)],
        ["历史最高数字", metric(statistics.maxTile)],
        [
          "全局平均分 / 近 100 局平均分",
          `${metric(statistics.average, decimal2)} / ${metric(statistics.recent100Average, decimal2)}`,
          "metric-average"
        ],
        ["中位数", metric(statistics.median, decimal2)],
        ["达到至少 2048", metric(statistics.rate2048, percent)],
        ["达到至少 4096", metric(statistics.rate4096, percent)]
      ];
      const list = find(".metrics");
      averageSizeObserver.disconnect();
      averageNumber = null;
      list.replaceChildren();
      for (const [label, value, extraClass] of definitions) {
        const item = document.createElement("div");
        item.className = extraClass ? `metric ${extraClass}` : "metric";
        const name = document.createElement("span");
        name.textContent = label;
        const number = document.createElement("strong");
        number.textContent = value;
        item.append(name, number);
        list.append(item);
        if (extraClass === "metric-average") {
          averageNumber = number;
          averageSizeObserver.observe(item);
        }
      }
      fitAverageNumber();
    }
    function renderLegend() {
      const global = find(".legend-global");
      const recent = find(".legend-recent");
      const same = statistics.average !== null && statistics.average === statistics.recent100Average;
      global.querySelector(".legend-label").textContent = same ? `全局平均分 / 近 100 局平均分相同：${metric(statistics.average, decimal2)}` : `全局平均分：${metric(statistics.average, decimal2)}`;
      recent.hidden = same;
      if (!same) {
        recent.querySelector(".legend-label").textContent = `近 100 局平均分：${metric(statistics.recent100Average, decimal2)}`;
      }
    }
    function renderHistory() {
      const totalPages = Math.max(1, Math.ceil(statistics.history.length / PAGE_SIZE));
      page = Math.min(page, totalPages - 1);
      const rows = statistics.history.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
      const body = find("tbody");
      body.replaceChildren();
      find(".empty-history").hidden = statistics.count !== 0;
      find(".table-wrap").hidden = statistics.count === 0;
      find(".pagination").hidden = statistics.count === 0;
      rows.forEach((record) => {
        const row = document.createElement("tr");
        row.append(
          createCell("结束时间", dateTime(record.endedAt)),
          createCell("分数", integer.format(record.score)),
          createCell("最大数字", integer.format(record.maxTile))
        );
        const action = document.createElement("td");
        action.dataset.label = "操作";
        if (pendingDelete === record.id) {
          const prompt = document.createElement("span");
          prompt.className = "delete-prompt";
          prompt.textContent = `删除 ${dateTime(record.endedAt)} 的 ${integer.format(record.score)} 分战绩？`;
          const confirm = document.createElement("button");
          confirm.type = "button";
          confirm.textContent = "确认删除";
          confirm.addEventListener("click", () => {
            try {
              storage.deleteRecord(record.id);
              pendingDelete = null;
              refresh();
              announce("已删除这条战绩。");
            } catch (error) {
              announce(`删除失败：${error.message}`, true);
            }
          });
          const cancel = document.createElement("button");
          cancel.type = "button";
          cancel.textContent = "取消";
          cancel.addEventListener("click", () => {
            pendingDelete = null;
            renderHistory();
          });
          action.append(prompt, confirm, cancel);
        } else {
          const remove = document.createElement("button");
          remove.type = "button";
          remove.textContent = "删除";
          remove.setAttribute("aria-label", `删除 ${dateTime(record.endedAt)} 的 ${integer.format(record.score)} 分战绩`);
          remove.addEventListener("click", () => {
            pendingDelete = record.id;
            renderHistory();
          });
          action.append(remove);
        }
        row.append(action);
        body.append(row);
      });
      find(".page-label").textContent = `第 ${page + 1} / ${totalPages} 页`;
      find(".previous").disabled = page === 0;
      find(".next").disabled = page + 1 >= totalPages;
    }
    function render() {
      if (!opened) return;
      renderMetrics();
      renderLegend();
      const points = showAll ? statistics.trend : statistics.trend.slice(-100);
      find(".point-detail").textContent = "";
      renderTrendChart(find(".trend-chart"), points, statistics, (point) => {
        find(".point-detail").textContent = `第 ${point.index} 局 · ${dateTime(point.endedAt)} · ${integer.format(point.score)} 分 · 最大数字 ${integer.format(point.maxTile)}`;
      });
      renderDistributionChart(find(".distribution-chart"), statistics.distribution);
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
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
      event.stopPropagation();
    }
    function open() {
      if (opened) return;
      opened = true;
      overlay.hidden = false;
      shadow.addEventListener("keydown", isolateKeyboard);
      shadow.addEventListener("keyup", isolateKeyboard);
      refresh();
      find(".sheet").focus();
    }
    function close() {
      if (!opened) return;
      opened = false;
      overlay.hidden = true;
      averageSizeObserver.disconnect();
      shadow.removeEventListener("keydown", isolateKeyboard);
      shadow.removeEventListener("keyup", isolateKeyboard);
      entryButton.focus();
    }
    entryButton.addEventListener("click", open);
    find(".close-button").addEventListener("click", close);
    find(".backdrop").addEventListener("click", close);
    find(".previous").addEventListener("click", () => {
      page--;
      renderHistory();
    });
    find(".next").addEventListener("click", () => {
      page++;
      renderHistory();
    });
    findAll("[data-range]").forEach((button) => button.addEventListener("click", () => {
      showAll = button.dataset.range === "all";
      findAll("[data-range]").forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
      render();
    }));
    function findAll(selector) {
      return [...root.querySelectorAll(selector)];
    }
    find(".export").addEventListener("click", () => {
      try {
        const blob = new Blob([storage.exportBackup()], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "2048-tracker-backup.json";
        shadow.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1e3);
        announce("备份已导出。");
      } catch (error) {
        announce(`导出失败：${error.message}`, true);
      }
    });
    find(".import").addEventListener("change", async (event) => {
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
        input.value = "";
      }
    });
    function setStatus({ status, record = null }) {
      const short = {
        waiting: "等待新局",
        tracking: "记录中",
        saved: "已保存",
        "read-error": "读取失败",
        "save-error": "保存失败"
      }[status] ?? "等待新局";
      find(".entry-status").textContent = short;
      const full = {
        waiting: "等待新局。",
        tracking: "正在记录当前对局。",
        saved: "本局已保存。",
        "read-error": "暂时无法读取游戏状态，本局尚未记录。",
        "save-error": "本局保存失败，请保留页面并重试。"
      }[status] ?? short;
      const statusElement = find(".panel-status");
      statusElement.replaceChildren(document.createTextNode(full));
      if (status === "save-error") {
        const retry = document.createElement("button");
        retry.type = "button";
        retry.textContent = "重试保存";
        retry.addEventListener("click", onRetry);
        statusElement.append(document.createTextNode(" "), retry);
      }
      if (record) {
        showToast(`已记录：${integer.format(record.score)} 分 · 最大数字 ${integer.format(record.maxTile)}`);
        if (opened) refresh();
      }
    }
    return { setStatus, refresh, open, close, host };
  }

  // src/play2048.js
  var PLAYING_STATES = /* @__PURE__ */ new Set(["fresh", "playing", "selecting"]);
  function normalizeGame(game) {
    if (!game || typeof game !== "object" || typeof game.id !== "string" && typeof game.id !== "number" || !String(game.id) || !Number.isSafeInteger(game.score) || game.score < 0 || !Array.isArray(game.board) || game.board.length !== 4 || !game.board.every((row) => Array.isArray(row) && row.length === 4)) return null;
    const kind = game.state === "gameOver" ? "over" : game.state === "gameWon" ? "won" : PLAYING_STATES.has(game.state) ? "playing" : null;
    if (!kind) return null;
    const cells = [];
    const positions = /* @__PURE__ */ new Set();
    let maxTile = 0;
    for (const row of game.board) {
      for (const cell of row) {
        if (cell == null) continue;
        const x = cell.position?.x;
        const y = cell.position?.y;
        const value = cell.value;
        if (!Number.isInteger(x) || x < 0 || x > 3 || !Number.isInteger(y) || y < 0 || y > 3 || positions.has(`${x},${y}`) || !Number.isSafeInteger(value) || value < 2 || !Number.isInteger(Math.log2(value))) return null;
        positions.add(`${x},${y}`);
        cells.push(`${x},${y}:${value}`);
        maxTile = Math.max(maxTile, value);
      }
    }
    if (!cells.length) return null;
    cells.sort();
    return {
      siteGameId: String(game.id),
      kind,
      score: game.score,
      maxTile,
      fingerprint: cells.join("|")
    };
  }
  function findGameManager(module) {
    return Object.values(module).find((value) => value && typeof value.subscribe === "function" && typeof value.move === "function" && typeof value.sanitize === "function") ?? null;
  }
  async function watchGame(onSnapshot) {
    try {
      const scripts = [...document.querySelectorAll('script[type="module"][src]')].filter((script) => new URL(script.src).origin === location.origin);
      for (const script of scripts) {
        const module = await import(script.src);
        const manager = findGameManager(module);
        if (manager) return manager.subscribe((game) => onSnapshot(normalizeGame(game)));
      }
    } catch {
    }
    onSnapshot(null);
    return null;
  }

  // src/main.js
  if (location.origin === "https://play2048.co" && location.pathname === "/") {
    let start = function() {
      let tracker;
      const panel = createPanel(storage, () => tracker.retry());
      try {
        tracker = createTracker(storage, { onChange: panel.setStatus });
        void watchGame((snapshot) => tracker.observe(snapshot));
      } catch {
        panel.setStatus({ status: "read-error" });
      }
    };
    const storage = createStorage({
      getValue: (key, fallback) => GM_getValue(key, fallback),
      setValue: (key, value) => GM_setValue(key, value),
      deleteValue: (key) => GM_deleteValue(key),
      listValues: () => GM_listValues()
    });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
    else start();
  }
})();
