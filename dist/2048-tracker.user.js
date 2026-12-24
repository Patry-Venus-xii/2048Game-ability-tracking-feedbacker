// ==UserScript==
// @name         2048 游戏能力追踪反馈器
// @namespace    https://play2048.co/
// @version      2.11.0
// @description  记录合格 2048 对局，展示统计、评级与成就
// @match        https://play2048.co/
// @match        https://play2048.co/classic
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
  var LEGACY_FIELDS = [...RECORD_FIELDS].sort().join(",");
  var CURRENT_FIELDS = [...RECORD_FIELDS, "qualified", "evidence"].sort().join(",");
  var UNLOCKS_KEY = "achievements:unlocked";
  var INVALIDATED_KEY = "records:invalidated";
  var RESET_KEY = "reset:pending";
  var REALTIME_ACHIEVEMENTS = /* @__PURE__ */ new Set([
    "three-1024",
    "under-20000",
    "nine-escapes",
    "double-2048",
    "straight-four",
    "tile-512",
    "tile-1024",
    "tile-2048",
    "tile-4096",
    "tile-8192",
    "tile-16384",
    "score-5000",
    "score-15000",
    "score-30000",
    "score-60000",
    "score-120000",
    "score-200000"
  ]);
  function plainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  function validateRecord(record) {
    const keys = plainObject(record) ? Object.keys(record).sort().join(",") : "";
    if (keys !== CURRENT_FIELDS) {
      throw new Error("战绩字段不完整或包含未知字段");
    }
    if (record.qualified !== true || !plainObject(record.evidence)) {
      throw new Error("有效战绩缺少资格或过程证据");
    }
    const { terminalBoard, firstFullBoardNoMoves, operationAchievements } = record.evidence;
    if (Object.keys(record.evidence).sort().join(",") !== "firstFullBoardNoMoves,operationAchievements,terminalBoard" || !Array.isArray(terminalBoard) || terminalBoard.length !== 4 || !terminalBoard.every((row) => Array.isArray(row) && row.length === 4 && row.every((tile) => tile === null || Number.isSafeInteger(tile) && tile >= 2 && Number.isInteger(Math.log2(tile)))) || typeof firstFullBoardNoMoves !== "boolean" || !Array.isArray(operationAchievements) || !operationAchievements.every((id) => REALTIME_ACHIEVEMENTS.has(id))) {
      throw new Error("有效战绩的过程证据无效");
    }
    validateRecordFields(record);
    return record;
  }
  function validateRecordFields(record) {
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
  }
  function isStoredLegacyRecord(record) {
    return plainObject(record) && Object.keys(record).sort().join(",") === LEGACY_FIELDS;
  }
  function validateStoredRecord(record) {
    if (isStoredLegacyRecord(record)) {
      validateRecordFields(record);
      return record;
    }
    return validateRecord(record);
  }
  function sameRecord(a, b) {
    const canonical = (value) => Array.isArray(value) ? value.map(canonical) : plainObject(value) ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
    return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
  }
  function parseBackup(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error("备份不是有效的 JSON");
    }
    if (!plainObject(data) || data.schemaVersion !== 2 || Object.keys(data).sort().join(",") !== "invalidated,records,schemaVersion,unlocks" || !Array.isArray(data.records) || !Array.isArray(data.unlocks) || !data.unlocks.every((id) => REALTIME_ACHIEVEMENTS.has(id)) || !Array.isArray(data.invalidated) || !data.invalidated.every((id) => typeof id === "string" && id.length > 0)) {
      throw new Error("备份格式或版本不受支持");
    }
    data.records.forEach((record, index) => {
      try {
        validateStoredRecord(record);
      } catch (error) {
        throw new Error(`第 ${index + 1} 条战绩无效：${error.message}`);
      }
    });
    const unlocks = new Set(data.unlocks);
    for (const record of data.records) {
      if (!isStoredLegacyRecord(record) && record.evidence.operationAchievements.some((id) => !unlocks.has(id))) {
        throw new Error("备份缺少已记录的实时解锁");
      }
    }
    return data;
  }
  function createStorage(api) {
    function hasPendingClear() {
      return api.getValue(RESET_KEY, null) !== null;
    }
    function ensureReady() {
      if (hasPendingClear()) throw new Error("数据清除未完成，请重试清除");
    }
    function clearAllData() {
      if (!hasPendingClear()) api.setValue(RESET_KEY, true);
      const keys = api.listValues().filter((key) => key.startsWith(RECORD_PREFIX) || key === TRACKING_KEY || key === UNLOCKS_KEY || key === INVALIDATED_KEY);
      for (const key of keys) api.deleteValue(key);
      api.deleteValue(RESET_KEY);
    }
    function getRecord(id) {
      ensureReady();
      const value = api.getValue(`${RECORD_PREFIX}${id}`, null);
      return value === null ? null : validateStoredRecord(value);
    }
    function listRecords() {
      ensureReady();
      const invalidated = new Set(getInvalidated());
      return api.listValues().filter((key) => key.startsWith(RECORD_PREFIX)).map((key) => {
        const record = validateStoredRecord(api.getValue(key, null));
        if (key !== `${RECORD_PREFIX}${record.id}`) throw new Error("战绩存储键与 ID 不一致");
        return isStoredLegacyRecord(record) ? null : record;
      }).filter((record) => record !== null && !invalidated.has(record.id));
    }
    function putRecord(record) {
      ensureReady();
      validateRecord(record);
      if (getInvalidated().includes(record.id)) return false;
      const existing = getRecord(record.id);
      if (existing) {
        if (!sameRecord(existing, record)) throw new Error("战绩 ID 冲突");
        return false;
      }
      api.setValue(`${RECORD_PREFIX}${record.id}`, record);
      return true;
    }
    function importBackup(text) {
      ensureReady();
      const backup = parseBackup(text);
      const records = backup.records;
      const report = { added: 0, skipped: 0, conflicts: 0, incomplete: false, error: null };
      const seen = /* @__PURE__ */ new Map();
      try {
        setInvalidated([.../* @__PURE__ */ new Set([...getInvalidated(), ...backup.invalidated])]);
        const unlocks = new Set(getUnlocks());
        for (const id of backup.unlocks) unlocks.add(id);
        setUnlocks([...unlocks]);
      } catch (error) {
        report.incomplete = true;
        report.error = error.message;
        return report;
      }
      for (const record of records) {
        if (isStoredLegacyRecord(record)) {
          report.skipped++;
          continue;
        }
        if (getInvalidated().includes(record.id)) {
          report.skipped++;
          continue;
        }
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
    function getUnlocks() {
      ensureReady();
      const value = api.getValue(UNLOCKS_KEY, []);
      if (!Array.isArray(value) || !value.every((id) => REALTIME_ACHIEVEMENTS.has(id))) {
        throw new Error("成就存储无效");
      }
      return value;
    }
    function setUnlocks(ids) {
      ensureReady();
      if (!Array.isArray(ids) || !ids.every((id) => REALTIME_ACHIEVEMENTS.has(id))) {
        throw new Error("成就数据无效");
      }
      api.setValue(UNLOCKS_KEY, [...new Set(ids)]);
    }
    function getInvalidated() {
      ensureReady();
      const value = api.getValue(INVALIDATED_KEY, []);
      if (!Array.isArray(value) || !value.every((id) => typeof id === "string" && id.length > 0)) {
        throw new Error("失格记录无效");
      }
      return value;
    }
    function setInvalidated(ids) {
      ensureReady();
      api.setValue(INVALIDATED_KEY, [...new Set(ids)]);
    }
    function invalidateRecord(id) {
      ensureReady();
      if (typeof id !== "string" || !id) throw new Error("战绩 ID 无效");
      setInvalidated([...getInvalidated(), id]);
    }
    return {
      hasPendingClear,
      clearAllData,
      getRecord,
      listRecords,
      putRecord,
      getUnlocks,
      setUnlocks,
      getInvalidated,
      invalidateRecord,
      deleteRecord(id) {
        ensureReady();
        api.deleteValue(`${RECORD_PREFIX}${id}`);
      },
      getTrackingState() {
        ensureReady();
        return api.getValue(TRACKING_KEY, null);
      },
      setTrackingState(state) {
        ensureReady();
        api.setValue(TRACKING_KEY, state);
      },
      exportBackup() {
        return JSON.stringify({
          schemaVersion: 2,
          records: listRecords().sort((a, b) => Date.parse(a.endedAt) - Date.parse(b.endedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
          unlocks: getUnlocks(),
          invalidated: getInvalidated()
        }, null, 2);
      },
      importBackup
    };
  }

  // src/statistics.js
  function byEndTime(a, b) {
    const timeDifference = Date.parse(a.endedAt) - Date.parse(b.endedAt);
    if (timeDifference !== 0) return timeDifference;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }
  function calculateStatistics(records) {
    const ordered = records.filter((record) => record.qualified === true).sort(byEndTime);
    const count = ordered.length;
    const totalScore = ordered.reduce((sum, record) => sum + record.score, 0);
    const recent10Records = ordered.slice(-10);
    const recent10Score = recent10Records.reduce((sum, record) => sum + record.score, 0);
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
      recent10Average: count ? recent10Score / recent10Records.length : null,
      recent100Average: count ? recentScore / recentRecords.length : null,
      median,
      rate2048: count ? ordered.filter((record) => record.maxTile >= 2048).length / count : null,
      rate4096: count ? ordered.filter((record) => record.maxTile >= 4096).length / count : null,
      trend,
      distribution: [...groups].sort(([a], [b]) => a - b).map(([tile, games]) => ({ tile, games })),
      history: ordered.reverse()
    };
  }
  var RATING_BANDS = Object.freeze([
    { grade: "C-", min: 0, max: 6e3 },
    { grade: "C", min: 6e3, max: 12e3 },
    { grade: "C+", min: 12e3, max: 18e3 },
    { grade: "B-", min: 18e3, max: 24e3 },
    { grade: "B", min: 24e3, max: 3e4 },
    { grade: "B+", min: 3e4, max: 36e3 },
    { grade: "A-", min: 36e3, max: 42e3 },
    { grade: "A", min: 42e3, max: 48e3 },
    { grade: "A+", min: 48e3, max: 54e3 },
    { grade: "S", min: 54e3, max: 6e4 },
    { grade: "SS", min: 6e4, max: 72e3 },
    { grade: "SSS", min: 72e3, max: null }
  ]);
  function calculateRating(records) {
    const recent = records.filter((record) => record.qualified === true).sort(byEndTime).slice(-10);
    const sampleCount = recent.length;
    if (sampleCount < 10) return { grade: null, average: null, sampleCount, rated: false };
    const average = recent.reduce((sum, record) => sum + record.score, 0) / 10;
    const grade = [...RATING_BANDS].reverse().find((band) => average >= band.min).grade;
    return { grade, average, sampleCount, rated: true };
  }
  function calculateRatingFeedback(records) {
    const ordered = records.filter((record) => record.qualified === true).sort(byEndTime);
    const rating = calculateRating(ordered);
    const remainingGames = Math.max(0, 10 - rating.sampleCount);
    if (!rating.rated) {
      return { rating, remainingGames, gap: null, nextBand: null, progress: null, comparison: null };
    }
    const bandIndex = RATING_BANDS.findIndex((band2) => band2.grade === rating.grade);
    const band = RATING_BANDS[bandIndex];
    const nextBand = RATING_BANDS[bandIndex + 1] ?? null;
    const gap = nextBand ? nextBand.min - rating.average : null;
    const progress = nextBand ? (rating.average - band.min) / (nextBand.min - band.min) : null;
    let comparison = null;
    if (ordered.length >= 20) {
      const previous = ordered.slice(-20, -10);
      const previousAverage = previous.reduce((sum, record) => sum + record.score, 0) / 10;
      const difference = rating.average - previousAverage;
      comparison = {
        direction: difference > 0 ? "up" : difference < 0 ? "down" : "flat",
        difference: Math.abs(difference),
        recentAverage: rating.average,
        previousAverage
      };
    }
    return { rating, remainingGames, gap, nextBand, progress, comparison };
  }

  // src/achievements.js
  var gameMilestones = [
    [10, "小试牛刀"],
    [50, "游刃有余"],
    [100, "轻车熟路"],
    [200, "行云流水"],
    [500, "炉火纯青"],
    [1e3, "出神入化"]
  ];
  var tileMilestones = [
    [512, "初出茅庐"],
    [1024, "崭露头角"],
    [2048, "功成名就"],
    [4096, "更胜一筹"],
    [8192, "登峰造极"],
    [16384, "天外飞仙"]
  ];
  var scoreMilestones = [
    [5e3, "渐入佳境"],
    [15e3, "锋芒毕露"],
    [3e4, "高山仰止"],
    [6e4, "独占鳌头"],
    [12e4, "封狼居胥"],
    [2e5, "九天揽月"]
  ];
  var specialAchievements = [
    ["hundred-2048", "挑灯看剑", "百局磨砺，百次登临 2048。", "count", 100, false],
    ["streak-10", "凌波微步", "连续十局，局局合成 2048。", "count", 10, false],
    ["three-1024", "群龙无首", "一局之中，未见 2048，先聚三枚 1024。", "special", null, true],
    // Keep the existing ID so stored permanent unlocks and backups remain readable.
    ["under-20000", "游龙", "一局之中，首次合成 2048 的操作结算后总分不高于 20048。", "special", null, true],
    ["under-256", "出师未捷", "一局落幕，尚未触及 256。", "special", null, true],
    ["nine-escapes", "九尾", "一局之中，九度从满盘困局中脱身。", "special", null, true],
    ["first-full-dead", "天妒", "初次满盘，便已无路可走。", "special", null, true],
    ["one-two", "圆寂", "终局之时，盘上至多留下一枚 2。", "special", null, true],
    ["eight-128", "满天星", "终局之时，至少八枚数字达到 128。", "special", null, true],
    ["center-small", "画地为牢", "终局时，同一种不小于 8 的数字在每行、每列都至少出现一次。", "special", null, true],
    ["double-2048", "双子星", "一次操作中，至少合成两枚相同且不小于 128 的数字。", "special", null, true],
    ["straight-four", "穿云箭", "一局之中，四枚至少为 16 的相同数字，连成一行或一列。", "special", null, true]
  ];
  var ACHIEVEMENTS = Object.freeze([
    ...gameMilestones.map(([target, name]) => ({
      id: `games-${target}`,
      name,
      category: "games",
      description: `完成 ${target} 局有效对局。`,
      hidden: false,
      kind: "count",
      target
    })),
    ...tileMilestones.map(([target, name]) => ({
      id: `tile-${target}`,
      name,
      category: "tile",
      description: `单局最大数字达到 ${target}。`,
      hidden: false,
      kind: "tile",
      target
    })),
    ...scoreMilestones.map(([target, name]) => ({
      id: `score-${target}`,
      name,
      category: "score",
      description: `单局分数达到 ${target}。`,
      hidden: false,
      kind: "score",
      target
    })),
    ...specialAchievements.map(([id, name, description, kind, target, hidden]) => ({
      id,
      name,
      category: "special",
      description,
      hidden,
      kind,
      target
    }))
  ]);
  function isBoard(board) {
    return Array.isArray(board) && board.length === 4 && board.every((row) => Array.isArray(row) && row.length === 4);
  }
  function isFull(board) {
    return isBoard(board) && board.every((row) => row.every((tile) => tile != null && tile !== 0));
  }
  function hasLegalMove(board) {
    if (!isFull(board)) return true;
    for (let row = 0; row < 4; row += 1) {
      for (let column = 0; column < 4; column += 1) {
        const tile = board[row][column];
        if (column < 3 && tile === board[row][column + 1]) return true;
        if (row < 3 && tile === board[row + 1][column]) return true;
      }
    }
    return false;
  }
  function hasStraightFour(board) {
    if (!isBoard(board)) return false;
    for (let index = 0; index < 4; index += 1) {
      const row = board[index];
      const column = board.map((line) => line[index]);
      if ([row, column].some((line) => line[0] >= 16 && line.every((tile) => tile === line[0]))) return true;
    }
    return false;
  }
  function createGameAchievementState() {
    return {
      merged1024: 0,
      hasMerged2048: false,
      escapes: 0,
      hasSeenFullBoard: false,
      firstFullBoardNoMoves: false,
      lastOperationId: null,
      unlocked: []
    };
  }
  function advanceGameAchievements(previous, step) {
    const state = previous ?? createGameAchievementState();
    if (step.operationId != null && state.lastOperationId === step.operationId) {
      return { state, unlocked: [] };
    }
    const mergeProducts = step.mergeProducts ?? [];
    const highestTile = isBoard(step.afterBoard) ? Math.max(...step.afterBoard.flat().filter((tile) => tile !== null)) : 0;
    const merged2048 = mergeProducts.includes(2048);
    const merged1024 = mergeProducts.filter((tile) => tile === 1024).length;
    const afterFull = isFull(step.afterBoard);
    const firstFullBoardNoMoves = !state.hasSeenFullBoard && afterFull && !hasLegalMove(step.afterBoard);
    const next = {
      ...state,
      merged1024: state.merged1024 + merged1024,
      hasMerged2048: state.hasMerged2048 || merged2048,
      escapes: state.escapes + Number(isFull(step.beforeBoard) && !afterFull),
      hasSeenFullBoard: state.hasSeenFullBoard || afterFull,
      firstFullBoardNoMoves: state.firstFullBoardNoMoves || firstFullBoardNoMoves,
      lastOperationId: step.operationId ?? null
    };
    const achieved = [];
    for (const [target] of tileMilestones) {
      if (highestTile >= target) achieved.push(`tile-${target}`);
    }
    for (const [target] of scoreMilestones) {
      if (step.score >= target) achieved.push(`score-${target}`);
    }
    if (!state.hasMerged2048 && !merged2048 && next.merged1024 >= 3) achieved.push("three-1024");
    if (!state.hasMerged2048 && merged2048 && step.score <= 20048) achieved.push("under-20000");
    if (next.escapes >= 9) achieved.push("nine-escapes");
    if (mergeProducts.some((tile, index) => tile >= 128 && mergeProducts.indexOf(tile) < index)) {
      achieved.push("double-2048");
    }
    if (hasStraightFour(step.afterBoard)) achieved.push("straight-four");
    const unlocked = achieved.filter((id) => !state.unlocked.includes(id));
    next.unlocked = [...state.unlocked, ...unlocked];
    return { state: next, unlocked };
  }
  function evaluateTerminalAchievements(record) {
    if (record.qualified !== true) return [];
    const board = record.evidence?.terminalBoard;
    const result = [];
    if (record.maxTile < 256) result.push("under-256");
    if (!isBoard(board)) return result;
    if (record.evidence.firstFullBoardNoMoves === true && isFull(board) && !hasLegalMove(board)) {
      result.push("first-full-dead");
    }
    const cells = board.flat();
    if (cells.filter((tile) => tile === 2).length <= 1) result.push("one-two");
    if (cells.filter((tile) => tile >= 128).length >= 8) result.push("eight-128");
    for (const tile of new Set(cells)) {
      if (tile >= 8 && board.every((row) => row.includes(tile)) && board[0].every((_, column) => board.some((row) => row[column] === tile))) {
        result.push("center-small");
        break;
      }
    }
    return result;
  }
  function calculateAchievementProgress(records, permanentUnlocked = []) {
    const ordered = records.filter((record) => record.qualified === true).sort(byEndTime);
    const unlocked = new Set(permanentUnlocked);
    const unlockedScoreFloor = Math.max(0, ...scoreMilestones.filter(([target]) => unlocked.has(`score-${target}`)).map(([target]) => target));
    let reached2048 = 0;
    let streak = 0;
    let longestStreak = 0;
    let bestScore = 0;
    let bestTile = 0;
    for (const record of ordered) {
      bestScore = Math.max(bestScore, record.score);
      bestTile = Math.max(bestTile, record.maxTile);
      if (record.maxTile >= 2048) {
        reached2048 += 1;
        streak += 1;
        longestStreak = Math.max(longestStreak, streak);
      } else {
        streak = 0;
      }
      for (const id of evaluateTerminalAchievements(record)) unlocked.add(id);
    }
    for (const [target] of gameMilestones) if (ordered.length >= target) unlocked.add(`games-${target}`);
    for (const [target] of tileMilestones) if (bestTile >= target) unlocked.add(`tile-${target}`);
    for (const [target] of scoreMilestones) if (bestScore >= target) unlocked.add(`score-${target}`);
    if (reached2048 >= 100) unlocked.add("hundred-2048");
    if (longestStreak >= 10) unlocked.add("streak-10");
    return ACHIEVEMENTS.map((achievement) => {
      let current = null;
      if (achievement.category === "games") current = ordered.length;
      else if (achievement.category === "score") current = Math.max(bestScore, unlockedScoreFloor);
      else if (achievement.id === "hundred-2048") current = reached2048;
      else if (achievement.id === "streak-10") current = longestStreak;
      return {
        ...achievement,
        current,
        currentIsLowerBound: achievement.category === "score" && unlockedScoreFloor > bestScore,
        unlocked: unlocked.has(achievement.id)
      };
    });
  }
  function recommendAchievements(progress) {
    const definitionOrder = new Map(ACHIEVEMENTS.map((item, index) => [item.id, index]));
    return progress.filter((item) => !item.unlocked && !item.hidden && item.id !== "streak-10" && !item.currentIsLowerBound && typeof item.current === "number" && item.current > 0 && typeof item.target === "number" && item.target > 0 && item.current < item.target).sort((a, b) => b.current / b.target - a.current / a.target || definitionOrder.get(a.id) - definitionOrder.get(b.id)).slice(0, 3);
  }

  // src/tracker.js
  function validSnapshot(s) {
    return s && ["fresh", "playing", "won", "over"].includes(s.kind) && typeof s.siteGameId === "string" && s.siteGameId.length > 0 && Number.isSafeInteger(s.score) && s.score >= 0 && Number.isSafeInteger(s.maxTile) && s.maxTile >= 2 && typeof s.fingerprint === "string" && s.fingerprint.length > 0 && Number.isSafeInteger(s.moveCount) && s.moveCount >= 0 && typeof s.skillUsed === "boolean" && (s.action === null || typeof s.action === "string") && Array.isArray(s.mergeProducts) && Array.isArray(s.board) && s.board.length === 4 && s.board.every((row) => Array.isArray(row) && row.length === 4 && row.every((tile) => tile === null || Number.isSafeInteger(tile) && tile >= 2));
  }
  function unlockedIds(records, permanent) {
    return calculateAchievementProgress(records, permanent).filter((achievement) => achievement.unlocked).map((achievement) => achievement.id);
  }
  function createTracker(storage, options = {}) {
    const makeId = options.makeId ?? (() => crypto.randomUUID());
    const now = options.now ?? (() => (/* @__PURE__ */ new Date()).toISOString());
    const notify = options.onChange ?? (() => {
    });
    let state = storage.getTrackingState();
    let firstObservation = true;
    let status = "waiting";
    let lastObservedGameId = null;
    let ignoredGameId = null;
    if (state && (!["active", "pending", "saved", "invalidating", "invalidated"].includes(state.stage) || typeof state.id !== "string" || typeof state.siteGameId !== "string")) {
      throw new Error("临时跟踪状态无效");
    }
    if (state && !Number.isSafeInteger(state.moveCount)) state = null;
    function setStatus(next, record = null, unlocked = []) {
      status = next;
      try {
        notify({ status, record, unlocked });
      } catch {
      }
    }
    function persist(next) {
      storage.setTrackingState(next);
      state = next;
    }
    function start(s) {
      if (s.kind !== "fresh" || s.moveCount !== 0 || s.score !== 0 || s.skillUsed) {
        setStatus("waiting");
        return;
      }
      persist({
        stage: "active",
        id: makeId(),
        siteGameId: s.siteGameId,
        fingerprint: s.fingerprint,
        board: s.board,
        score: s.score,
        maxTile: s.maxTile,
        moveCount: 0,
        achievements: createGameAchievementState(),
        pendingUnlocks: []
      });
      setStatus("tracking");
    }
    function flushUnlocks() {
      if (!state?.pendingUnlocks?.length) return true;
      try {
        const previous = storage.getUnlocks();
        const unlocked = state.pendingUnlocks.filter((id) => !previous.includes(id));
        if (unlocked.length) {
          const alreadyDisplayed = new Set(unlockedIds(storage.listRecords(), previous));
          storage.setUnlocks([...previous, ...unlocked]);
          setStatus(
            state.stage === "invalidated" ? "invalidated" : "tracking",
            null,
            unlocked.filter((id) => !alreadyDisplayed.has(id))
          );
        }
        persist({ ...state, pendingUnlocks: [] });
        if (!unlocked.length && status === "save-error") {
          setStatus(state.stage === "invalidated" ? "invalidated" : "tracking");
        }
        return true;
      } catch {
        setStatus("save-error");
        return false;
      }
    }
    function invalidate() {
      try {
        state = { ...state, stage: "invalidating" };
        storage.invalidateRecord(state.id);
        persist({ ...state, stage: "invalidated" });
        setStatus("invalidated");
        return true;
      } catch {
        setStatus("save-error");
        return false;
      }
    }
    function finishPending() {
      try {
        storage.setTrackingState(state);
      } catch {
        setStatus("save-error");
        return false;
      }
      if (!flushUnlocks()) return false;
      const record = state.record;
      try {
        if (storage.getInvalidated().includes(state.id)) return invalidate();
        if (!state.terminalUnlocks) {
          const before = unlockedIds(storage.listRecords(), storage.getUnlocks());
          const after = unlockedIds([...storage.listRecords(), record], storage.getUnlocks());
          persist({ ...state, terminalUnlocks: after.filter((id) => !before.includes(id)) });
        }
        const existing = storage.getRecord(state.id);
        if (existing && !sameRecord(existing, record)) throw new Error("已有相同 ID 的不同战绩");
        if (!existing) storage.putRecord(record);
        const { record: _record, ...tracked } = state;
        persist({ ...tracked, stage: "saved" });
        setStatus("saved", record, state.terminalUnlocks ?? []);
        return true;
      } catch {
        setStatus("save-error");
        return false;
      }
    }
    function advance(s) {
      if (s.action !== "move") return invalidate() && false;
      const result = advanceGameAchievements(state.achievements, {
        operationId: s.siteGameId + ":" + s.moveCount,
        beforeBoard: state.board,
        afterBoard: s.board,
        mergeProducts: s.mergeProducts,
        score: s.score,
        kind: s.kind
      });
      const next = {
        ...state,
        fingerprint: s.fingerprint,
        board: s.board,
        score: s.score,
        maxTile: Math.max(state.maxTile, s.maxTile),
        moveCount: s.moveCount,
        achievements: result.state,
        pendingUnlocks: [.../* @__PURE__ */ new Set([...state.pendingUnlocks, ...result.unlocked])]
      };
      try {
        persist(next);
      } catch (error) {
        if (s.kind !== "over") throw error;
        state = next;
      }
      if (s.kind !== "over") {
        if (!flushUnlocks()) return false;
        setStatus("tracking");
      }
      return true;
    }
    function observe(s) {
      if (storage.hasPendingClear()) {
        setStatus("clear-error");
        return status;
      }
      if (!validSnapshot(s)) {
        if (state?.stage === "active") {
          try {
            persist({ ...state, stage: "invalidated" });
          } catch {
            setStatus("save-error");
            return status;
          }
        }
        setStatus("read-error");
        return status;
      }
      lastObservedGameId = s.siteGameId;
      if (s.siteGameId === ignoredGameId) {
        setStatus("waiting");
        return status;
      }
      ignoredGameId = null;
      try {
        if (firstObservation) {
          firstObservation = false;
          if (state?.stage === "active" && state.siteGameId === s.siteGameId && (state.moveCount !== s.moveCount || state.fingerprint !== s.fingerprint || state.score !== s.score || state.maxTile !== s.maxTile)) invalidate();
        }
        if (state?.siteGameId === s.siteGameId && (s.skillUsed || state.stage === "saved" && s.kind !== "over") && state.stage !== "invalidated" && !invalidate()) return status;
        if (state?.stage === "invalidating" && !invalidate()) return status;
        if (state?.stage === "pending" && !finishPending()) return status;
        if (state?.pendingUnlocks?.length && s.kind !== "over" && !flushUnlocks()) return status;
        if (!state || state.siteGameId !== s.siteGameId) {
          state = null;
          start(s);
          return status;
        }
        if (state.stage === "saved" || state.stage === "invalidated") {
          setStatus(state.stage === "saved" ? "saved" : "invalidated");
          return status;
        }
        if (s.moveCount < state.moveCount || s.moveCount > state.moveCount + 1) {
          invalidate();
          return status;
        }
        if (s.moveCount === state.moveCount + 1 && !advance(s)) return status;
        if (s.moveCount === state.moveCount && (s.fingerprint !== state.fingerprint || s.score !== state.score)) {
          invalidate();
          return status;
        }
        if (s.kind === "over") {
          const record = {
            id: state.id,
            source: SOURCE,
            endedAt: now(),
            score: s.score,
            maxTile: state.maxTile,
            qualified: true,
            evidence: {
              terminalBoard: s.board,
              firstFullBoardNoMoves: state.achievements.firstFullBoardNoMoves,
              operationAchievements: state.achievements.unlocked
            }
          };
          state = { ...state, stage: "pending", record };
          finishPending();
        } else setStatus("tracking");
      } catch {
        setStatus("save-error");
      }
      return status;
    }
    function clearData() {
      try {
        storage.clearAllData();
        ignoredGameId = lastObservedGameId ?? state?.siteGameId ?? null;
        state = null;
        firstObservation = true;
        setStatus("waiting");
        return status;
      } catch (error) {
        setStatus("clear-error");
        throw error;
      }
    }
    return {
      observe,
      clearData,
      retry() {
        if (storage.hasPendingClear()) {
          try {
            return clearData();
          } catch {
            return status;
          }
        }
        if (state?.stage === "invalidating") invalidate();
        if (state?.stage === "pending") finishPending();
        if (state?.pendingUnlocks?.length) flushUnlocks();
        return status;
      },
      getStatus() {
        return status;
      }
    };
  }

  // src/styles.css
  var styles_default = `:host {
  --ink: #29231d;
  --surface: #fffdfa;
  --border-strong: #b9aa97;
  --hover: #efe8dc;
  --focus: #346e86;
  --brand-border: #716353;
  --brand: #635548;
  --brand-hover: #4b4036;
  --muted: #61574d;
  --canvas: #faf8f4;
  --border: #ddd2c3;
  --eyebrow: #6c6256;
  --card-border: #e1d8cd;
  --success-surface: #e9f2ed;
  --success: #245d46;
  --error-surface: #f8e9e5;
  --error: #8c3f2e;
  --soft: #f2eee8;
  --secondary: #645a4f;
  --global-line: #bb7245;
  --recent-line: #8063a1;
  --latest-point: #245d46;
  --grid: #ded6cb;
  --global-text: #8c4e2b;
  --recent-text: #624781;
  --detail: #50483f;
  --divider: #e7dfd5;
  --error-border: #d8b4aa;
  --danger-border: #a85d4d;
  --error-soft: #fff8f5;
  --rating-border: #d8cbbb;
  --current-surface: #e6f1eb;
  --metric-surface: #f7f4ef;
  --metric-border: #eee6dc;
  --achievement-border: #e6ddd0;
  --achievement-locked: #fbfaf8;
  --achievement-unlocked: #edf5ed;
  --achievement-unlocked-border: #9ebda5;
  --achievement-accent: #30694d;
  --rating-unrated-ink: #514b45;
  --rating-unrated-surface: #eeeae4;
  --rating-c-ink: #694b29;
  --rating-c-surface: #f4ead6;
  --rating-b-ink: #24546f;
  --rating-b-surface: #e4f0f5;
  --rating-a-ink: #205a4b;
  --rating-a-surface: #e2f2eb;
  --rating-s-ink: #60487b;
  --rating-s-surface: #eee8f6;
  --toast-ink: #3d3329;
  --white: #fff;
  --backdrop: rgb(20 17 14 / 48%);
  --shadow-panel: -8px 0 32px rgb(24 19 13 / 18%);
  --shadow-control: 0 1px 3px rgb(24 19 13 / 12%);
  --shadow-toast: 0 8px 24px rgb(24 19 13 / 25%);
  --radius-sm: 8px;
  --radius-md: 12px;
  --motion: cubic-bezier(.22, 1, .36, 1);
}
:host { display: block; align-self: center; width: min(100%, 492px); padding: 0 12px; margin: 8px 0 0; font-family: Manrope, system-ui, sans-serif; color: var(--ink); user-select: text; }
* { box-sizing: border-box; }
button, input { font: inherit; }
button { cursor: pointer; border: 1px solid var(--border-strong); border-radius: 8px; background: var(--surface); color: var(--ink); padding: 8px 12px; font-size: 14px; line-height: 20px; }
button:hover, .import-label:hover { background: var(--hover); }
button:active, .import-label:active { transform: scale(.98); }
button:focus-visible, input:focus-visible, svg:focus-visible, .import-label:focus-within { outline: 3px solid var(--focus); outline-offset: 2px; }
button:disabled { opacity: .45; cursor: default; }
button:disabled:hover { background: var(--surface); }
[hidden] { display: none !important; }
.entry { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 12px; font-size: 14px; line-height: 20px; }
.open-button { border-color: var(--brand-border); background: var(--brand); color: var(--white); font-weight: 600; }
.open-button:hover { background: var(--brand-hover); }
.entry-status { color: var(--muted); }
.overlay { position: fixed; inset: 0; z-index: 99999; display: flex; justify-content: flex-end; }
.backdrop { position: absolute; inset: 0; background: var(--backdrop); }
.sheet { position: relative; width: min(880px, 100vw); height: 100dvh; overflow: auto; overscroll-behavior: contain; background: var(--canvas); box-shadow: var(--shadow-panel); }
.panel-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 24px; padding: 24px 32px; background: var(--surface); border-bottom: 1px solid var(--border); }
.eyebrow { margin: 0 0 4px; font-size: 12px; line-height: 16px; font-weight: 700; letter-spacing: .08em; color: var(--eyebrow); }
h2 { margin: 0; font-size: 24px; line-height: 32px; font-weight: 700; text-wrap: balance; }
h3 { margin: 0 0 16px; font-size: 18px; line-height: 28px; font-weight: 700; text-wrap: balance; }
p { text-wrap: pretty; }
.panel-status { margin: 8px 0 0; color: var(--muted); font-size: 14px; line-height: 20px; }
.panel-status button { padding: 4px 8px; }
.content { display: grid; gap: 24px; padding: 24px 32px 48px; }
section { padding: 24px; border: 1px solid var(--card-border); border-radius: 12px; background: var(--surface); }
.message { margin: 0; padding: 12px 16px; border-radius: 8px; background: var(--success-surface); color: var(--success); font-size: 14px; line-height: 20px; }
.message.error { background: var(--error-surface); color: var(--error); }
.overview-section { container-type: inline-size; }
.metrics {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) repeat(5, minmax(0, 1fr));
  margin: 0;
  padding: 12px 0;
  border-block: 1px solid var(--border);
}
.metrics > div { min-width: 0; padding-inline: 12px; }
.metrics > div:first-child { padding-left: 0; }
.metrics > div:last-child { padding-right: 0; }
.metrics > div:nth-child(5) { border-left: 1px solid var(--border); padding-left: 20px; }
.metrics dt { font-size: 13px; line-height: 20px; color: var(--secondary); }
.metrics dd {
  margin: 4px 0 0;
  font-size: 20px;
  line-height: 28px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
@container (max-width: 660px) {
  .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .metrics > div, .metrics > div:nth-child(5) { padding: 0; border: 0; }
  .metrics dd { margin: 0; font-size: 18px; }
}
.metric { min-width: 0; padding: 16px; border: 1px solid var(--metric-border); border-radius: 8px; background: var(--metric-surface); }
.metric span { display: block; color: var(--secondary); font-size: 12px; line-height: 16px; }
.metric strong { display: block; margin-top: 8px; overflow-wrap: anywhere; font-size: 20px; line-height: 28px; font-weight: 700; font-variant-numeric: tabular-nums; }
.scope-note, .chart-note { margin: 12px 0 0; color: var(--secondary); font-size: 14px; line-height: 20px; }
.section-heading { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; }
.section-heading h3 { margin-bottom: 0; }
.segmented { display: flex; gap: 4px; padding: 4px; border-radius: 8px; background: var(--soft); }
.segmented button { border: 0; background: transparent; }
.segmented button[aria-pressed="true"] { background: var(--surface); box-shadow: var(--shadow-control); }
.legend { display: flex; flex-wrap: wrap; gap: 16px; margin: 16px 0 4px; color: var(--secondary); font-size: 12px; line-height: 16px; }
.legend span { display: flex; align-items: center; gap: 8px; }
.legend i { display: inline-block; flex: none; width: 24px; height: 0; }
.legend-score { border-top: 3px solid var(--focus); }
.legend-global-average { border-top: 3px dashed var(--global-line); }
.legend-recent-average { border-top: 3px dotted var(--recent-line); }
.chart { width: 100%; min-height: 80px; color: var(--secondary); font-size: 14px; line-height: 20px; }
.chart svg { display: block; width: 100%; height: auto; overflow: visible; }
.grid-line { stroke: var(--grid); stroke-width: 1; }
.axis-label, .bar-label, .bar-count { fill: var(--secondary); font: 12px Manrope, system-ui, sans-serif; }
.score-line { fill: none; stroke: var(--focus); stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; }
.global-average-line, .shared-average-line { stroke: var(--global-line); stroke-width: 2.5; stroke-dasharray: 6 5; }
.recent-average-line { stroke: var(--recent-line); stroke-width: 2.5; stroke-dasharray: 2 5; }
.global-average-label { fill: var(--global-text); font: 12px Manrope, system-ui, sans-serif; }
.recent-average-label { fill: var(--recent-text); font: 12px Manrope, system-ui, sans-serif; }
.score-dot { fill: var(--focus); stroke: var(--surface); stroke-width: 2.5; cursor: pointer; }
.score-dot.trend-latest { fill: var(--latest-point); stroke-width: 3; }
.distribution-bar { fill: var(--focus); }
.point-detail { min-height: 20px; margin: 8px 0 0; color: var(--detail); font-size: 14px; line-height: 20px; }
.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 14px; line-height: 20px; }
th { color: var(--secondary); font-weight: 600; text-align: left; }
td, th { padding: 12px 8px; border-bottom: 1px solid var(--divider); }
td:nth-child(2), td:nth-child(3) { font-variant-numeric: tabular-nums; }
.delete-prompt { display: block; margin-bottom: 8px; }
td button { margin: 2px 4px 2px 0; padding: 4px 8px; }
.empty-history { margin: 0; padding: 24px; border-radius: 8px; background: var(--soft); color: var(--secondary); }
.pagination { display: flex; align-items: center; justify-content: center; gap: 12px; margin-top: 16px; font-size: 14px; }
.backup-actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 16px; }
.clear-data { margin-top: 24px; }
.clear-open, .clear-confirm { color: var(--error); border-color: var(--danger-border); }
.clear-confirmation { margin-top: 12px; padding: 16px; border: 1px solid var(--error-border); border-radius: 8px; background: var(--error-soft); }
.clear-confirmation p { margin: 0; }
.clear-confirmation .clear-active-warning { margin-top: 12px; }
.clear-active-warning strong { font-weight: 700; }
.clear-actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 12px; }
.clear-error { color: var(--error); margin-top: 12px !important; }
.import-label { display: inline-flex; align-items: center; position: relative; cursor: pointer; border: 1px solid var(--border-strong); border-radius: 8px; background: var(--surface); padding: 8px 12px; font-size: 14px; line-height: 20px; }
.import-label input { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: pointer; }
@media (max-width: 600px) {
  .panel-header { padding: 16px; }
  .content { padding: 16px 16px 32px; gap: 16px; }
  section { padding: 16px; }
  .metric { padding: 12px; }
  .metric strong { font-size: 18px; line-height: 28px; }
  thead { display: none; }
  tr { display: grid; padding: 12px 0; border-bottom: 1px solid var(--divider); }
  td { display: flex; justify-content: space-between; gap: 12px; border: 0; padding: 4px 0; text-align: right; }
  td::before { content: attr(data-label); color: var(--secondary); text-align: left; }
  td:last-child { flex-wrap: wrap; }
  .pagination { gap: 8px; }
}

.tabs { display: flex; gap: 8px; padding: 12px 20px; }
.tabs [aria-selected="true"] { font-weight: 700; text-decoration: underline; }
.rating-scale { margin-top: 12px; }
.rating-scale-labels { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); align-items: end; gap: 0; }
.rating-scale-label { position: relative; min-width: 0; padding-bottom: 4px; color: var(--secondary); font-size: 12px; line-height: 16px; font-weight: 600; text-align: center; white-space: nowrap; }
.rating-scale-label.current-band { color: var(--success); font-weight: 800; }
.rating-current { display: block; font-size: 10px; line-height: 12px; font-weight: 700; }
.rating-range { display: block; width: 100%; margin: 0; accent-color: var(--focus); cursor: pointer; }
.rating-selection { display: block; min-height: 24px; margin-top: 6px; color: var(--ink); font-size: 14px; line-height: 24px; font-weight: 600; font-variant-numeric: tabular-nums; }
.achievement p { margin: 8px 0; color: var(--secondary); font-size: 14px; line-height: 20px; }
.toast { position: fixed; top: 16px; right: 16px; z-index: 100000; box-sizing: border-box; width: min(280px, calc(100vw - 32px)); padding: 16px 24px; background: var(--surface); border: 2px solid var(--brand-border); border-radius: 8px; box-shadow: var(--shadow-toast); color: var(--toast-ink); pointer-events: none; animation: toast-enter 500ms var(--motion) both; }
.toast-title { display: block; color: var(--success); font-size: 12px; font-weight: 700; letter-spacing: .08em; }
.toast-text { display: block; margin-top: 4px; font-size: 18px; line-height: 1.4; overflow-wrap: anywhere; }
.toast-description { display: block; margin-top: 8px; font-size: 14px; line-height: 1.4; color: var(--muted); overflow-wrap: anywhere; }
.toast.toast-exit { animation: toast-exit 500ms cubic-bezier(.22, 1, .36, 1) both; }
@keyframes toast-enter { from { opacity: 0; transform: translateY(-16px); } to { opacity: 1; transform: translateY(0); } }
@keyframes toast-exit { from { opacity: 1; transform: translateY(0); } to { opacity: 0; transform: translateY(-16px); } }
@media (prefers-reduced-motion: reduce) {
  @keyframes toast-enter { from { opacity: 0; } to { opacity: 1; } }
  @keyframes toast-exit { from { opacity: 1; } to { opacity: 0; } }
}

.entry { max-width: 100%; }
.rating-badge { display: inline-flex; flex: none; align-items: center; justify-content: center; min-width: 72px; min-height: 40px; padding: 4px 12px; border-radius: var(--radius-sm); background: var(--rating-unrated-surface); color: var(--rating-unrated-ink); font-size: 20px; line-height: 28px; font-weight: 700; white-space: nowrap; font-variant-numeric: tabular-nums; }
.rating-badge[data-rating-group="unrated"] { font-size: 14px; line-height: 20px; }
.rating-badge[data-rating-group="c"] { background: var(--rating-c-surface); color: var(--rating-c-ink); }
.rating-badge[data-rating-group="b"] { background: var(--rating-b-surface); color: var(--rating-b-ink); }
.rating-badge[data-rating-group="a"] { background: var(--rating-a-surface); color: var(--rating-a-ink); }
.rating-badge[data-rating-group="s"] { background: var(--rating-s-surface); color: var(--rating-s-ink); }
.sheet { max-width: 100vw; }
.content, .records-view, .achievements-view, section, .chart { min-width: 0; }
.records-view, .achievements-view { display: grid; gap: 24px; }
.rating-overview { border-color: var(--brand-border); background: var(--surface); }
.rating-summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; margin: 0; }
.rating-grade { display: inline-block; flex: none; color: var(--rating-unrated-ink); font-size: 36px; line-height: 40px; font-weight: 700; white-space: nowrap; font-variant-numeric: tabular-nums; }
.rating-overview[data-rating-group="unrated"] .rating-grade { font-size: 24px; line-height: 32px; }
.rating-overview[data-rating-group="c"] .rating-grade { color: var(--rating-c-ink); }
.rating-overview[data-rating-group="b"] .rating-grade { color: var(--rating-b-ink); }
.rating-overview[data-rating-group="a"] .rating-grade { color: var(--rating-a-ink); }
.rating-overview[data-rating-group="s"] .rating-grade { color: var(--rating-s-ink); }
.rating-summary-detail { min-width: 0; color: var(--secondary); font-size: 14px; line-height: 20px; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.rating-current-summary { margin: 8px 0 0; color: var(--secondary); font-size: 14px; line-height: 20px; }
.first-run { display: grid; gap: 8px; }
.first-run h3, .first-run > p { margin: 0; }
.first-run > .first-rating-progress { margin: 8px 0; }
.first-rating-progress { position: relative; display: grid; justify-items: center; gap: 8px; min-width: 0; }
.rating-dots { display: grid; grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 8px; width: min(100%, 232px); }
.rating-dot { display: block; justify-self: center; width: 100%; max-width: 16px; aspect-ratio: 1; border: 2px solid var(--brand-border); border-radius: 9999px; background: transparent; }
.rating-dot.filled { background: var(--brand); }
.rating-count { margin: 0; }
.rating-count-visible { margin: 0; color: var(--secondary); font-size: 14px; line-height: 20px; font-weight: 700; font-variant-numeric: tabular-nums; }
.rating-count-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
.rating-sample-progress { justify-items: start; margin-top: 8px; }
.rating-sample-progress .rating-dots { width: min(100%, 172px); gap: 4px; }
.rating-sample-progress .rating-dot { max-width: 12px; }
.history-jump { margin-left: auto; }
.summary-section .key-metrics { margin-top: 0; }
.distribution-details, .backup-details { min-width: 0; padding: 24px; border: 1px solid var(--card-border); border-radius: var(--radius-md); background: var(--surface); }
.distribution-details > summary, .backup-details > summary { cursor: pointer; font-size: 18px; line-height: 28px; font-weight: 700; text-wrap: balance; }
.distribution-details[open] > summary, .backup-details[open] > summary { margin-bottom: 16px; }
.section-heading .trend-scope { align-self: center; margin: 0; }
.key-metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-top: 16px; }
.key-metrics .metric { background: var(--surface); border-color: var(--border); }
.key-metrics .metric strong { font-size: 24px; line-height: 32px; font-variant-numeric: tabular-nums; }
.tabs { position: relative; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0; margin: 16px 32px 0; padding: 4px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--soft); }
.tab-indicator { position: absolute; top: 4px; bottom: 4px; left: 4px; width: calc(50% - 4px); border-radius: var(--radius-sm); background: var(--surface); box-shadow: var(--shadow-control); pointer-events: none; transition: transform 500ms var(--motion); }
.tabs[data-selected="achievements"] .tab-indicator { transform: translateX(100%); }
.tabs [role="tab"] { position: relative; z-index: 1; border: 0; background: transparent; font-size: 16px; line-height: 24px; font-weight: 600; }
.tabs [aria-selected="true"] { text-decoration: none; }
.backup-feedback { margin: 12px 0 0; padding: 12px 16px; border-radius: var(--radius-sm); background: var(--success-surface); color: var(--success); font-size: 14px; line-height: 20px; }
.backup-feedback.error { background: var(--error-surface); color: var(--error); }
.achievements-view section { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); align-content: start; gap: 12px; }
.achievements-view section h3 { grid-column: 1 / -1; margin-bottom: 4px; }
.achievement { min-width: 0; padding: 16px; border: 1px solid var(--achievement-border); border-radius: var(--radius-sm); background: var(--achievement-locked); }
.achievement.unlocked { border-color: var(--achievement-unlocked-border); background: var(--achievement-unlocked); }
.achievement-name { color: var(--ink); font-size: 16px; line-height: 24px; font-weight: 600; }
.achievement-state { display: block; width: fit-content; margin-bottom: 8px; padding: 4px 8px; border-radius: var(--radius-sm); background: var(--soft); color: var(--secondary); font-size: 12px; line-height: 16px; font-weight: 600; }
.achievement.unlocked .achievement-state { background: var(--success-surface); color: var(--achievement-accent); }
.achievement-name { display: block; }
.achievement p.achievement-secret { display: flex; align-items: center; gap: 9px; min-height: 32px; }
.achievement-secret-mark { position: relative; display: inline-grid; flex: none; place-items: center; width: 32px; height: 32px; border: 1px solid #51235f; border-radius: 6px; background: #51235f; box-shadow: inset 0 0 0 2px #865592; color: #fff6fc; font-family: Georgia, 'Times New Roman', serif; font-size: 23px; font-style: italic; font-weight: 700; line-height: 1; }
.achievement-secret-mark::before, .achievement-secret-mark::after { position: absolute; top: 6px; bottom: 6px; width: 1px; background: #b995c3; content: ''; }
.achievement-secret-mark::before { left: 5px; }
.achievement-secret-mark::after { right: 5px; }
.achievement-secret-hint { color: #6b626d; font-size: 12px; line-height: 16px; }
.achievement progress { display: block; width: 100%; max-width: 100%; height: 12px; margin: 12px 0 4px; accent-color: var(--achievement-accent); }
.panel-header { position: sticky; top: 0; z-index: 5; align-items: center; gap: 16px; padding: 10px 32px; }
.content { gap: 16px; padding-top: 16px; }
.tabs { position: sticky; top: 73px; z-index: 5; margin: 0; padding: 4px 32px; border-radius: 0; background: var(--surface); }
.key-metrics .metric { padding: 8px 0; background: transparent; border: 0; }
.rating-comparison { margin: 6px 0; color: var(--secondary); font-size: 14px; }
.rating-progress-wrap { margin-top: 10px; }
.rating-progress { display: block; width: 100%; height: 8px; margin: 0; accent-color: var(--focus); }
.rating-progress-limits { display: flex; justify-content: space-between; margin-top: 4px; color: var(--secondary); opacity: .9; font-size: 12px; line-height: 16px; font-variant-numeric: tabular-nums; }
.achievement-filters, .achievement-categories { display: flex; flex-wrap: wrap; gap: 8px; }
.achievement-filters button[aria-pressed="true"], .achievement-categories button[aria-pressed="true"] { background: var(--brand); color: var(--white); }
.achievements-view .recommended-achievements { display: block; border-color: var(--brand-border); background: var(--soft); }
.achievements-view .recommended-achievements h3 { margin-bottom: 16px; font-size: 24px; line-height: 32px; }
.recommended-goals { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px 24px; margin: 0; padding: 0; list-style: none; }
.recommended-goal { display: flex; flex-direction: column; min-width: 0; }
.recommended-goal:first-child { grid-column: 1 / -1; padding-bottom: 16px; border-bottom: 1px solid var(--border-strong); }
.recommended-goal:nth-child(2):last-child { grid-column: 1 / -1; }
.goal-heading { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; }
.goal-name { color: var(--ink); font-size: 16px; line-height: 24px; }
.goal-measure { color: var(--achievement-accent); font-size: 18px; line-height: 28px; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
.recommended-goal:first-child .goal-name { font-size: 20px; line-height: 28px; }
.recommended-goal:first-child .goal-measure { font-size: 24px; line-height: 32px; }
.goal-description { flex: 1; margin: 4px 0 12px; color: var(--secondary); font-size: 14px; line-height: 20px; }
.goal-progress { display: block; width: 100%; height: 8px; margin: 0 0 4px; accent-color: var(--achievement-accent); }
.goal-remaining { color: var(--secondary); font-size: 14px; line-height: 20px; }
@media (max-width: 600px) {
  .recommended-goals { grid-template-columns: 1fr; gap: 0; }
  .recommended-goal { grid-column: 1 / -1; }
  .recommended-goal:first-child { padding-bottom: 0; border-bottom: 0; }
  .recommended-goal + .recommended-goal { margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--border-strong); }
}
.sheet button:focus-visible, .sheet input:focus-visible, .sheet summary:focus-visible, .sheet #history-heading:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; scroll-margin-top: 130px; }
.sheet #history-heading { scroll-margin-top: 130px; }
@media (max-width: 600px) { .panel-header { padding: 8px 16px; } .tabs { top: 69px; padding: 4px 16px; } .key-metrics { gap: 4px; } .key-metrics .metric strong { font-size: 18px; } .distribution-details, .backup-details { padding: 16px; } }
.toast { overflow: hidden; }
.toast-timer { position: absolute; right: 0; bottom: 0; left: 0; height: 4px; background: var(--success); transform-origin: left center; animation: toast-timer 4s linear forwards; }
@keyframes toast-timer { to { transform: scaleX(0); } }
@media (max-width: 600px) {
  .tabs { margin: 12px 16px 0; }
  .records-view, .achievements-view { gap: 16px; }
  .key-metrics { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .rating-scale-label:not(.current-band):not(:nth-child(1)):not(:nth-child(4)):not(:nth-child(7)):not(:nth-child(10)):not(:nth-child(12)) { visibility: hidden; }
  .achievements-view section { grid-template-columns: 1fr; }
  .section-heading { align-items: stretch; }
  .segmented { width: 100%; }
  .segmented button { flex: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .tab-indicator { transition: none; }
  .toast-timer { animation: none; transform: none; }
}

.records-view.opening .rating-grade { animation: opening-rise 420ms var(--motion) both; }
.records-view.opening .key-metrics .metric strong { animation: opening-rise 440ms var(--motion) both; }
.records-view.opening .key-metrics .metric:nth-child(2) strong { animation-delay: 60ms; }
.records-view.opening .key-metrics .metric:nth-child(3) strong { animation-delay: 120ms; }
.records-view.opening .trend-latest { animation: point-arrive 500ms var(--motion) both; transform-box: fill-box; transform-origin: center; }
.rating-badge.rating-change { animation: rating-arrive 500ms var(--motion) both; }
.history-new { animation: row-arrive 650ms var(--motion) both; }
.score-dot.new-point { animation: point-arrive 650ms var(--motion) both; transform-box: fill-box; transform-origin: center; }
.toast.achievement-toast .toast-title { padding-right: 40px; }
.toast-tiles { display: none; position: absolute; top: 10px; right: 16px; width: 36px; height: 28px; pointer-events: none; }
.toast.achievement-toast .toast-tiles { display: block; }
.toast-tiles i { position: absolute; width: 10px; height: 10px; border: 1px solid var(--achievement-unlocked-border); border-radius: 2px; background: var(--achievement-unlocked); box-shadow: var(--shadow-control); }
.toast-tiles i:nth-child(1) { top: 4px; left: 8px; animation: tile-top-left 650ms var(--motion) both; }
.toast-tiles i:nth-child(2) { top: 4px; left: 18px; animation: tile-top-right 650ms var(--motion) both; }
.toast-tiles i:nth-child(3) { top: 14px; left: 8px; animation: tile-bottom-left 650ms var(--motion) both; }
.toast-tiles i:nth-child(4) { top: 14px; left: 18px; animation: tile-bottom-right 650ms var(--motion) both; }
@keyframes opening-rise { from { opacity: .25; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
@keyframes rating-arrive { from { opacity: .5; transform: scale(.92); } to { opacity: 1; transform: scale(1); } }
@keyframes row-arrive { from { opacity: .35; transform: translateY(5px); } to { opacity: 1; transform: translateY(0); } }
@keyframes point-arrive { from { opacity: .35; transform: scale(.55); } to { opacity: 1; transform: scale(1); } }
@keyframes tile-top-left { from { opacity: 0; transform: translate(-8px, -8px); } to { opacity: 1; transform: translate(0); } }
@keyframes tile-top-right { from { opacity: 0; transform: translate(8px, -8px); } to { opacity: 1; transform: translate(0); } }
@keyframes tile-bottom-left { from { opacity: 0; transform: translate(-8px, 8px); } to { opacity: 1; transform: translate(0); } }
@keyframes tile-bottom-right { from { opacity: 0; transform: translate(8px, 8px); } to { opacity: 1; transform: translate(0); } }
@media (prefers-reduced-motion: reduce) {
  .records-view.opening .rating-grade,
  .records-view.opening .key-metrics .metric strong,
  .records-view.opening .trend-latest,
  .rating-badge.rating-change,
  .history-new,
  .score-dot.new-point { animation: none; }
  .toast.achievement-toast .toast-tiles { display: none; }
}
`;

  // src/charts.js
  var SVG_NS = "http://www.w3.org/2000/svg";
  var decimal = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  var integer = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 });
  function svgElement(name, attributes = {}) {
    const element = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
    return element;
  }
  function coordinate(value, min, max, start, end) {
    return start + (value - min) / (max - min) * (end - start);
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
    const key = svgElement("path", {
      d: `M ${x} ${y - 4} L ${x + 24} ${y - 4}`,
      class: lineClass,
      "data-legend-key": "true"
    });
    const text = svgElement("text", { x: x + 30, y, class: labelClass });
    text.textContent = label;
    chart.append(key, text);
  }
  function trendRange(statistics, requestedShowAll) {
    const showAll = statistics.trend.length > 100 && requestedShowAll;
    const points = showAll ? statistics.trend : statistics.trend.slice(-100);
    const scope = statistics.trend.length <= 100 ? `全部 ${points.length} 局` : showAll ? `全部 ${points.length} 局` : `最近 ${points.length} 局，共 ${statistics.trend.length} 局`;
    return { showAll, points, scope };
  }
  function renderTrendChart(container, points, { average, recent100Average }, onSelect, { selectedId = null, restoreFocus = false, highlightId = null } = {}) {
    container.replaceChildren();
    if (!points.length) {
      container.textContent = "暂无成绩变化数据。";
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
    const x = (point) => firstIndex === lastIndex ? (left + width - right) / 2 : coordinate(point.index, firstIndex, lastIndex, left, width - right);
    const y = (value) => coordinate(value, min, max, height - bottom, top);
    const chart = svgElement("svg", {
      viewBox: `0 0 ${width} ${height}`,
      role: "group",
      "aria-label": "成绩变化图，横轴为有效对局序号。使用左右方向键查看对局。",
      tabindex: 0
    });
    for (let value = min; value <= max + step / 2; value += step) {
      const line = svgElement("line", { x1: left, y1: y(value), x2: width - right, y2: y(value), class: "grid-line" });
      const text = svgElement("text", { x: left - 8, y: y(value) + 4, "text-anchor": "end", class: "axis-label" });
      text.textContent = integer.format(value);
      chart.append(line, text);
    }
    const sharedAverage = average !== null && average === recent100Average;
    const references = sharedAverage ? [{
      value: average,
      lineClass: "shared-average-line",
      labelClass: "global-average-label",
      label: compact ? `全局/近百局 ${decimal.format(average)}` : `全局 / 近 100 局均值 ${decimal.format(average)}`
    }] : [
      {
        value: average,
        lineClass: "global-average-line",
        labelClass: "global-average-label",
        label: average === null ? "" : `${compact ? "全局" : "全局均值"} ${decimal.format(average)}`
      },
      {
        value: recent100Average,
        lineClass: "recent-average-line",
        labelClass: "recent-average-label",
        label: recent100Average === null ? "" : `${compact ? "近百局" : "近 100 局均值"} ${decimal.format(recent100Average)}`
      }
    ];
    appendLegend(chart, 12, 16, "score-line", "axis-label", "单局分数");
    let legendRow = 0;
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
      const legendX = compact || legendRow > 0 ? 12 : 150;
      const legendY = compact ? 32 + legendRow * 16 : legendRow > 0 ? 34 : 16;
      appendLegend(chart, legendX, legendY, reference.lineClass, reference.labelClass, reference.label);
      chart.append(line);
      legendRow++;
    }
    if (points.length > 1) {
      const scorePath = svgElement("path", {
        d: points.map((point, index) => `${index ? "L" : "M"} ${x(point)} ${y(point.score)}`).join(" "),
        class: "score-line"
      });
      chart.append(scorePath);
    }
    const previousIndex = points.findIndex((point) => point.id === selectedId);
    let selected = previousIndex < 0 ? points.length - 1 : previousIndex;
    const dots = points.map((point, index) => {
      const dot = svgElement("circle", {
        cx: x(point),
        cy: y(point.score),
        r: points.length === 1 ? 5 : 3,
        class: point.id === highlightId ? "score-dot new-point" : "score-dot",
        "aria-hidden": "true"
      });
      dot.addEventListener("pointerenter", () => select(index));
      chart.append(dot);
      return dot;
    });
    function select(index) {
      selected = index;
      dots.forEach((dot, position) => dot.setAttribute("r", position === index ? "6" : "3"));
      chart.setAttribute("aria-label", `成绩变化图，横轴为有效对局序号，当前第 ${points[index].index} 局，${decimal.format(points[index].score)} 分。使用左右方向键切换对局。`);
      onSelect(points[index]);
    }
    chart.addEventListener("pointerdown", (event) => {
      const bounds = chart.getBoundingClientRect();
      if (!bounds.width) return;
      const position = (event.clientX - bounds.left) / bounds.width * width;
      const nearest = points.reduce((best, point, index) => Math.abs(x(point) - position) < Math.abs(x(points[best]) - position) ? index : best, 0);
      select(nearest);
    });
    chart.addEventListener("focus", () => select(selected));
    chart.addEventListener("keydown", (event) => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        event.stopPropagation();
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
    if (restoreFocus) chart.focus();
    return points[selected].id;
  }
  function renderDistributionChart(container, groups) {
    container.replaceChildren();
    if (!groups.length) {
      container.textContent = "暂无最大数字分布数据。";
      return;
    }
    const width = chartWidth(container);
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
  var integer2 = new Intl.NumberFormat("zh-CN");
  var decimal2 = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  var percent = new Intl.NumberFormat("zh-CN", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
  function dateTime(value) {
    return new Date(value).toLocaleString(void 0, { dateStyle: "medium", timeStyle: "short" });
  }
  function metric(value, formatter = integer2) {
    return value === null ? "暂无数据" : formatter.format(value);
  }
  function createCell(label, value) {
    const cell = document.createElement("td");
    cell.dataset.label = label;
    cell.textContent = value;
    return cell;
  }
  function createPanel(storage, onRetry, onClear) {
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
          <p class="message" role="status" hidden></p>
          <section class="first-run" hidden><h3>开始你的能力追踪</h3><p>完成 10 局有效对局，即可获得首次评级。</p><div class="first-rating-progress"><div class="rating-dots" aria-hidden="true"></div><p class="rating-count"><span class="rating-count-visible" aria-hidden="true">0 / 10 局</span><span class="rating-count-sr">已完成 0 局，共需 10 局</span></p></div><p>从新游戏开始，完整游玩至正常结束。</p><p>使用撤销等技能的对局不会计入。</p></section>
          <section class="summary-section" aria-labelledby="summary-heading"><div class="section-heading"><h3 id="summary-heading">统计摘要</h3><button class="history-jump" type="button">查看历史战绩</button></div><div class="key-metrics" aria-label="关键战绩"></div></section>
          <section class="rating-overview" data-rating-group="unrated" aria-labelledby="rating-heading"><h3 id="rating-heading">近期评级</h3><p class="rating-summary"><strong class="rating-grade">未评级</strong><span class="rating-summary-detail"></span></p><div class="first-rating-progress rating-sample-progress" hidden><div class="rating-dots" aria-hidden="true"></div><p class="rating-count"><span class="rating-count-visible" aria-hidden="true">0 / 10 局</span><span class="rating-count-sr">已完成 0 局，共需 10 局</span></p></div><p class="rating-current-summary"></p><p class="rating-comparison"></p><div class="rating-progress-wrap" hidden><progress class="rating-progress"></progress><div class="rating-progress-limits"><span class="rating-min"></span><span class="rating-max"></span></div></div><details><summary>查看评级标准</summary><p class="scope-note">横轴按档位顺序排列；下方显示所选档的实际分数区间。</p><div class="rating-scale"><div class="rating-scale-labels" aria-hidden="true"></div><input class="rating-range" type="range" min="0" step="1" aria-label="查看评级档位" aria-describedby="rating-selection"><output class="rating-selection" id="rating-selection"></output></div></details></section>
          <section class="trend-section" aria-labelledby="trend-heading">
            <div class="section-heading"><h3 id="trend-heading">成绩变化</h3><p class="chart-note trend-scope"></p>
              <div class="segmented" aria-label="成绩变化范围">
                <button type="button" data-range="recent" aria-pressed="true">最近 100 局</button>
                <button type="button" data-range="all" aria-pressed="false">全部</button>
              </div>
            </div>
            <p class="chart-note trend-axis">横轴：有效对局序号</p>
            <div class="trend-chart chart"></div><p class="point-detail" role="status"></p>
          </section>
          <section class="overview-section" aria-labelledby="overview-heading">
            <h3 id="overview-heading">总体表现</h3>
            <dl class="metrics"></dl>
            <p class="scope-note">统计仅包含正常结束的对局。请在单个游戏标签页中使用。</p>
          </section>
          <details class="distribution-section distribution-details">
            <summary id="distribution-heading">数字分布</summary>
            <p class="chart-note">每局只计入恰好达到的最大数字分组。</p>
            <div class="distribution-chart chart"></div>
          </details>
          <section class="history-section" aria-labelledby="history-heading">
            <h3 id="history-heading" tabindex="-1">历史战绩</h3>
            <p class="empty-history" hidden>还没有战绩。完成一局后，这里会自动记录。</p>
            <div class="table-wrap"><table><thead><tr><th scope="col">结束时间</th><th scope="col">分数</th><th scope="col">最大数字</th></tr></thead><tbody></tbody></table></div>
            <div class="pagination"><button class="previous" type="button">上一页</button><span class="page-label"></span><button class="next" type="button">下一页</button></div>
          </section>
          <details class="backup-details">
            <summary id="backup-heading">备份与恢复</summary>
            <p class="scope-note">数据仅保存在当前浏览器的脚本存储中。清理脚本数据前请先导出备份。</p>
            <div class="backup-actions"><button class="export" type="button">导出 JSON 备份</button><label class="import-label">导入 JSON 备份<input class="import" type="file" accept=".json,application/json"></label></div>
            <div class="clear-data"><button class="clear-open" type="button" aria-expanded="false" aria-controls="clear-confirmation">清除数据</button>
              <div id="clear-confirmation" class="clear-confirmation" hidden>
                <p>将清除全部战绩、成就和当前追踪数据，此操作不可撤销。需要保留有效战绩和成就时，请先导出备份。</p>
                <p class="clear-active-warning" role="status" hidden><strong>当前对局尚未结束：确认清除后，本局已记录的数据会被删除，后续产生的数据也不会再被本脚本追踪或记录。</strong></p>
                <div class="clear-actions"><button class="clear-confirm" type="button">确认清除所有数据</button><button class="clear-cancel" type="button">取消</button></div>
                <p class="clear-error" role="alert" hidden></p>
              </div>
            </div>
          </details>
          <p class="backup-feedback" role="status" hidden></p>
        </div><div id="achievements-panel" class="achievements-view" role="tabpanel" aria-labelledby="achievements-tab" hidden></div></div>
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
    let statistics = calculateStatistics([]);
    let toastTimer = null;
    const toastQueue = [];
    let toastEpoch = 0;
    let importEpoch = 0;
    let records = [];
    let unlocks = [];
    let selectedTrendId = null;
    let hasRenderedOpen = false;
    let previousKeyMetrics = null;
    let keyMetricFrames = [];
    let selectedRatingIndex = null;
    let openingTimer = null;
    let ratingChangeTimer = null;
    let achievementFilter = "all";
    let achievementCategory = "all";
    let historyReadFailed = false;
    function announce(text, isError = false) {
      message.hidden = !text;
      message.textContent = text;
      message.classList.toggle("error", isError);
    }
    function backupFeedback(text, isError = false) {
      const feedback = find(".backup-feedback");
      feedback.hidden = !text;
      feedback.textContent = text;
      feedback.classList.toggle("error", isError);
      feedback.setAttribute("role", isError ? "alert" : "status");
    }
    function queueToast(title, text, description = "", kind = "") {
      toastQueue.push({ title, text, description, kind });
      if (toastTimer) return;
      const epoch = toastEpoch;
      const next = () => {
        if (epoch !== toastEpoch) return;
        if (!toastQueue.length) {
          toast.hidden = true;
          toastTimer = null;
          return;
        }
        const item = toastQueue.shift();
        toast.classList.toggle("achievement-toast", item.kind === "achievement");
        toast.querySelector(".toast-title").textContent = item.title;
        toast.querySelector(".toast-text").textContent = item.text;
        const description2 = toast.querySelector(".toast-description");
        description2.textContent = item.description;
        description2.hidden = !item.description;
        const timer = document.createElement("span");
        timer.className = "toast-timer";
        timer.setAttribute("aria-hidden", "true");
        toast.querySelector(".toast-timer").replaceWith(timer);
        toast.classList.remove("toast-exit");
        toast.hidden = false;
        toastTimer = setTimeout(() => {
          toast.classList.add("toast-exit");
          toastTimer = setTimeout(() => {
            toast.hidden = true;
            requestAnimationFrame(next);
          }, 500);
        }, 4e3);
      };
      next();
    }
    function showToast(achievement) {
      queueToast("成就解锁", achievement.name, achievement.description, "achievement");
    }
    function ratingRange(band) {
      return `均分 ≥${integer2.format(band.min)}${band.max === null ? "" : `，<${integer2.format(band.max)}`}`;
    }
    function ratingGroup(grade) {
      return grade ? grade[0].toLowerCase() : "unrated";
    }
    function updateRatingSelection(currentGrade) {
      const index = selectedRatingIndex ?? 0;
      const band = RATING_BANDS[index];
      const range = find(".rating-range");
      const text = `${band.grade} 档：${ratingRange(band)}`;
      range.value = String(index);
      range.setAttribute("aria-valuetext", `${band.grade} 档，${ratingRange(band)}`);
      find(".rating-selection").textContent = `所选 ${text}${band.grade === currentGrade ? "（当前评级）" : ""}`;
    }
    function renderFirstRatingProgress(container, completed) {
      const dots = container.querySelector(".rating-dots");
      dots.replaceChildren(...Array.from({ length: 10 }, (_, index) => {
        const dot = document.createElement("span");
        dot.className = index < completed ? "rating-dot filled" : "rating-dot";
        return dot;
      }));
      container.querySelector(".rating-count-visible").textContent = `${completed} / 10 局`;
      container.querySelector(".rating-count-sr").textContent = `已完成 ${completed} 局，共需 10 局`;
    }
    function renderRatingAndAchievements(savedRecordId = null) {
      const feedback = calculateRatingFeedback(records);
      const rating = feedback.rating;
      const label = rating.rated ? rating.grade : "未评级";
      const badge = find(".rating-badge");
      const previousGrade = badge.dataset.grade ?? "";
      badge.textContent = label;
      badge.dataset.grade = rating.grade ?? "";
      badge.dataset.ratingGroup = ratingGroup(rating.grade);
      if (savedRecordId !== null && previousGrade !== badge.dataset.grade) {
        badge.classList.remove("rating-change");
        void badge.offsetWidth;
        badge.classList.add("rating-change");
        clearTimeout(ratingChangeTimer);
        ratingChangeTimer = setTimeout(() => badge.classList.remove("rating-change"), 700);
      }
      find(".rating-overview").dataset.ratingGroup = ratingGroup(rating.grade);
      find(".rating-grade").textContent = label;
      const ratingAverage = find(".rating-summary-detail");
      ratingAverage.hidden = !rating.rated;
      ratingAverage.textContent = rating.rated ? `近 10 局均分 ${decimal2.format(rating.average)}` : "";
      const sampleProgress = find(".rating-sample-progress");
      sampleProgress.hidden = rating.rated || statistics.count === 0;
      if (!sampleProgress.hidden) renderFirstRatingProgress(sampleProgress, statistics.count);
      const currentBand = RATING_BANDS.find((band) => band.grade === rating.grade);
      const currentSummary = find(".rating-current-summary");
      currentSummary.hidden = !currentBand;
      currentSummary.textContent = currentBand ? feedback.nextBand ? `近 10 局均分再提高 ${integer2.format(feedback.gap)} 分可达 ${feedback.nextBand.grade}。` : "已达到最高档 SSS。" : "";
      const comparison = feedback.comparison;
      const comparisonSummary = find(".rating-comparison");
      comparisonSummary.hidden = !comparison;
      comparisonSummary.textContent = comparison ? `较前 10 局${{ up: "上升", down: "下降", flat: "持平" }[comparison.direction]} ${decimal2.format(comparison.difference)} 分` : "";
      const progressWrap = find(".rating-progress-wrap");
      progressWrap.hidden = feedback.progress === null;
      if (feedback.progress !== null) {
        const progress = find(".rating-progress");
        progress.max = 1;
        progress.value = feedback.progress;
        progress.setAttribute("aria-label", `${label} 档内进度：${integer2.format(currentBand.min)} 至 ${integer2.format(currentBand.max)} 分`);
        find(".rating-min").textContent = integer2.format(currentBand.min);
        find(".rating-max").textContent = integer2.format(currentBand.max);
      }
      const labels = find(".rating-scale-labels");
      labels.replaceChildren();
      RATING_BANDS.forEach((band) => {
        const item = document.createElement("span");
        item.className = "rating-scale-label";
        item.textContent = band.grade;
        if (band.grade === rating.grade) {
          item.classList.add("current-band");
          const current = document.createElement("span");
          current.className = "rating-current";
          current.textContent = "当前";
          item.append(current);
        }
        labels.append(item);
      });
      find(".rating-range").max = String(RATING_BANDS.length - 1);
      if (selectedRatingIndex === null) selectedRatingIndex = Math.max(0, RATING_BANDS.findIndex((band) => band.grade === rating.grade));
      updateRatingSelection(rating.grade);
      renderAchievements();
    }
    function renderAchievements() {
      const view = find(".achievements-view");
      const active = shadow.activeElement;
      const focusedInView = view.contains(active);
      const focusedFilter = focusedInView ? active?.dataset?.filter : null;
      const focusedCategory = focusedInView ? active?.dataset?.category : null;
      view.replaceChildren();
      const categories = { games: "对局积累", tile: "数字突破", score: "分数突破", special: "特殊成就" };
      const achievements = calculateAchievementProgress(records, unlocks);
      const count = document.createElement("h3");
      count.textContent = `成就 ${achievements.filter((item) => item.unlocked).length} / ${achievements.length}`;
      view.append(count);
      const filters = document.createElement("div");
      filters.className = "achievement-filters";
      for (const [value, label] of [["all", "全部"], ["locked", "未解锁"], ["unlocked", "已解锁"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.setAttribute("aria-pressed", String(achievementFilter === value));
        button.addEventListener("click", () => {
          achievementFilter = value;
          renderAchievements();
          view.querySelector(`.achievement-filters [data-filter="${value}"]`)?.focus();
        });
        button.dataset.filter = value;
        filters.append(button);
      }
      view.append(filters);
      const categoryOptions = achievements.filter((item) => achievementFilter === "all" || item.unlocked === (achievementFilter === "unlocked"));
      if (achievementCategory !== "all" && !categoryOptions.some((item) => item.category === achievementCategory)) achievementCategory = "all";
      const categoriesNav = document.createElement("div");
      categoriesNav.className = "achievement-categories";
      for (const [value, label] of [["all", "全部分类"], ...Object.entries(categories).filter(([category]) => categoryOptions.some((item) => item.category === category))]) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.setAttribute("aria-pressed", String(achievementCategory === value));
        button.addEventListener("click", () => {
          achievementCategory = value;
          renderAchievements();
          view.querySelector(`.achievement-categories [data-category="${value}"]`)?.focus();
        });
        button.dataset.category = value;
        categoriesNav.append(button);
      }
      view.append(categoriesNav);
      const visible = achievements.filter((item) => (achievementFilter === "all" || item.unlocked === (achievementFilter === "unlocked")) && (achievementCategory === "all" || item.category === achievementCategory));
      if (achievementFilter === "all" && achievementCategory === "all") {
        const recommended = recommendAchievements(achievements);
        if (recommended.length) {
          const section = document.createElement("section");
          section.className = "recommended-achievements";
          section.setAttribute("aria-labelledby", "recent-goals-heading");
          const heading = document.createElement("h3");
          heading.id = "recent-goals-heading";
          heading.textContent = "近期目标";
          const list = document.createElement("ol");
          list.className = "recommended-goals";
          section.append(heading, list);
          for (const item of recommended) {
            const entry = document.createElement("li");
            entry.className = "recommended-goal";
            const title = document.createElement("div");
            title.className = "goal-heading";
            const name = document.createElement("strong");
            name.className = "goal-name";
            name.textContent = item.name;
            const measure = document.createElement("span");
            measure.className = "goal-measure";
            measure.textContent = `${integer2.format(item.current)} / ${integer2.format(item.target)}`;
            title.append(name, measure);
            const description = document.createElement("p");
            description.className = "goal-description";
            description.textContent = item.description;
            const progress = document.createElement("progress");
            progress.className = "goal-progress";
            progress.max = item.target;
            progress.value = item.current;
            progress.setAttribute("aria-label", `${item.name}进度`);
            const remaining = document.createElement("span");
            remaining.className = "goal-remaining";
            remaining.textContent = `还差 ${integer2.format(item.target - item.current)}`;
            entry.append(title, description, progress, remaining);
            list.append(entry);
          }
          view.append(section);
        }
      }
      if (!visible.length) {
        const empty = document.createElement("section");
        empty.append(document.createTextNode("当前筛选没有成就。 "));
        const reset = document.createElement("button");
        reset.type = "button";
        reset.textContent = "返回全部";
        reset.addEventListener("click", () => {
          achievementFilter = "all";
          achievementCategory = "all";
          renderAchievements();
          view.querySelector(".achievement-filters button")?.focus();
        });
        empty.append(reset);
        view.append(empty);
      }
      for (const [category, title] of Object.entries(categories)) {
        const items = visible.filter((item) => item.category === category);
        if (!items.length) continue;
        const section = document.createElement("section");
        const heading = document.createElement("h3");
        heading.textContent = title;
        section.append(heading);
        for (const achievement of items) {
          const item = document.createElement("div");
          item.className = "achievement";
          const state = document.createElement("span");
          state.className = "achievement-state";
          state.textContent = achievement.unlocked ? "已完成" : "未解锁";
          const name = document.createElement("strong");
          name.className = "achievement-name";
          name.textContent = achievement.name;
          item.classList.toggle("unlocked", achievement.unlocked);
          item.append(state, name);
          if (achievement.hidden && !achievement.unlocked) {
            const secret = document.createElement("p");
            secret.className = "achievement-secret";
            const mark = document.createElement("span");
            mark.className = "achievement-secret-mark";
            mark.setAttribute("aria-hidden", "true");
            mark.textContent = "?";
            const hint = document.createElement("span");
            hint.className = "achievement-secret-hint";
            hint.textContent = "（解锁后揭晓）";
            secret.append(mark, hint);
            item.append(secret);
          } else {
            const description = document.createElement("p");
            description.textContent = achievement.description;
            item.append(description);
          }
          if (typeof achievement.target === "number" && typeof achievement.current === "number") {
            const progress = document.createElement("progress");
            progress.max = achievement.target;
            progress.value = Math.min(achievement.current, achievement.target);
            progress.setAttribute("aria-label", `${achievement.name}进度`);
            const amount = `${achievement.currentIsLowerBound ? "≥" : ""}${integer2.format(achievement.current)}`;
            const summary = achievement.unlocked ? `已完成 · ${integer2.format(achievement.target)}${achievement.category === "games" || achievement.id === "hundred-2048" || achievement.id === "streak-10" ? " 局" : ""}` : `${amount} / ${integer2.format(achievement.target)}${achievement.currentIsLowerBound ? "" : `，还差 ${integer2.format(Math.max(0, achievement.target - achievement.current))}${achievement.category === "games" || achievement.id === "hundred-2048" ? " 局" : ""}`}`;
            item.append(progress, document.createTextNode(` ${summary}`));
          }
          section.append(item);
        }
        view.append(section);
      }
      const focusTarget = focusedFilter ? view.querySelector(`.achievement-filters [data-filter="${focusedFilter}"]`) : focusedCategory ? view.querySelector(`.achievement-categories [data-category="${focusedCategory}"]`) : null;
      if (focusTarget) focusTarget.focus();
      else if (focusedInView) find("#achievements-tab").focus();
    }
    function renderMetrics() {
      const definitions = [
        ["累计得分", integer2.format(statistics.totalScore)],
        ["全局平均分数", metric(statistics.average, decimal2)],
        ["历史最高数字", metric(statistics.maxTile)],
        ["得分中位数", metric(statistics.median, decimal2)],
        ["≥ 2048 达成率", metric(statistics.rate2048, percent)],
        ["≥ 4096 达成率", metric(statistics.rate4096, percent)]
      ];
      const list = find(".metrics");
      list.replaceChildren();
      for (const [label, value] of definitions) {
        const item = document.createElement("div");
        const name = document.createElement("dt");
        name.textContent = label;
        const number = document.createElement("dd");
        number.textContent = value;
        item.append(name, number);
        list.append(item);
      }
    }
    function renderKeyMetrics() {
      const values = [statistics.count, statistics.bestScore, statistics.recent10Average];
      const definitions = [
        ["有效对局", values[0], integer2],
        ["历史最高分", values[1], integer2],
        ["近 10 局平均分", values[2], decimal2]
      ];
      keyMetricFrames.forEach(cancelAnimationFrame);
      keyMetricFrames = [];
      const animate = hasRenderedOpen && !matchMedia("(prefers-reduced-motion: reduce)").matches;
      const list = find(".key-metrics");
      list.replaceChildren();
      definitions.forEach(([label, value, formatter], index) => {
        const item = document.createElement("div");
        item.className = "metric";
        const name = document.createElement("span");
        name.textContent = label;
        const number = document.createElement("strong");
        number.textContent = metric(value, formatter);
        item.append(name, number);
        list.append(item);
        const previous = previousKeyMetrics?.[index];
        if (!animate || value === null || previous === null || previous === void 0 || previous === value) return;
        const start = performance.now();
        const frame = (now) => {
          const progress = Math.min(1, (now - start) / 500);
          const eased = 1 - (1 - progress) ** 3;
          const intermediate = previous + (value - previous) * eased;
          number.textContent = formatter.format(formatter === integer2 ? Math.round(intermediate) : intermediate);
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
      const body = find("tbody");
      body.replaceChildren();
      find(".empty-history").hidden = statistics.count !== 0;
      find(".table-wrap").hidden = statistics.count === 0;
      find(".pagination").hidden = statistics.count === 0;
      rows.forEach((record) => {
        const row = document.createElement("tr");
        if (record.id === savedRecordId) row.classList.add("history-new");
        row.append(
          createCell("结束时间", dateTime(record.endedAt)),
          createCell("分数", integer2.format(record.score)),
          createCell("最大数字", integer2.format(record.maxTile))
        );
        body.append(row);
      });
      find(".page-label").textContent = `第 ${page + 1} / ${totalPages} 页`;
      find(".previous").disabled = page === 0;
      find(".next").disabled = page + 1 >= totalPages;
    }
    function focusRecordsTabIfHidden(previousFocus) {
      if (previousFocus && (previousFocus.disabled || previousFocus.isConnected === false || previousFocus.closest?.("[hidden]"))) {
        find("#records-tab").focus();
      }
    }
    function render(savedRecordId = null) {
      if (!opened) return;
      const previousFocus = shadow.activeElement;
      const failed = historyReadFailed;
      const empty = statistics.count === 0 && !historyReadFailed;
      find(".first-run").hidden = !empty;
      if (empty) renderFirstRatingProgress(find(".first-run .first-rating-progress"), 0);
      for (const selector of [
        ".summary-section",
        ".rating-overview",
        ".trend-section",
        ".overview-section",
        ".distribution-section",
        ".history-section"
      ]) {
        find(selector).hidden = failed || empty;
      }
      if (failed || empty) {
        page = 0;
        showAll = false;
        selectedRatingIndex = null;
        findAll("[data-range]").forEach((button) => button.setAttribute(
          "aria-pressed",
          String(button.dataset.range === "recent")
        ));
        selectedTrendId = null;
        find(".point-detail").textContent = "";
        find(".trend-chart").replaceChildren();
        find(".distribution-chart").replaceChildren();
        previousKeyMetrics = null;
        focusRecordsTabIfHidden(previousFocus);
        hasRenderedOpen = true;
        return;
      }
      const range = trendRange(statistics, showAll);
      showAll = range.showAll;
      find(".segmented").hidden = statistics.count <= 100;
      findAll("[data-range]").forEach((button) => button.setAttribute(
        "aria-pressed",
        String(button.dataset.range === "all" === showAll)
      ));
      find(".trend-scope").textContent = range.scope;
      renderKeyMetrics();
      renderMetrics();
      renderHistory(savedRecordId);
      if (find(".records-view").hidden) {
        hasRenderedOpen = true;
        return;
      }
      const chartHadFocus = shadow.activeElement === find(".trend-chart svg");
      selectedTrendId = renderTrendChart(find(".trend-chart"), range.points, statistics, (point) => {
        selectedTrendId = point.id;
        find(".point-detail").textContent = `第 ${point.index} 局 · ${dateTime(point.endedAt)} · ${integer2.format(point.score)} 分 · 最大数字 ${integer2.format(point.maxTile)}`;
      }, { selectedId: selectedTrendId, restoreFocus: chartHadFocus, highlightId: savedRecordId });
      if (find(".distribution-details").open) renderDistributionChart(find(".distribution-chart"), statistics.distribution);
      if (!chartHadFocus) focusRecordsTabIfHidden(previousFocus);
      hasRenderedOpen = true;
    }
    function refresh({ savedRecordId = null } = {}) {
      try {
        const nextRecords = storage.listRecords().filter((record) => record.qualified === true);
        const nextUnlocks = storage.getUnlocks();
        const nextStatistics = calculateStatistics(nextRecords);
        records = nextRecords;
        unlocks = nextUnlocks;
        statistics = nextStatistics;
        historyReadFailed = false;
        renderRatingAndAchievements(savedRecordId);
        announce("");
        render(savedRecordId);
      } catch {
        historyReadFailed = true;
        statistics = calculateStatistics([]);
        records = [];
        unlocks = [];
        const badge = find(".rating-badge");
        badge.textContent = "读取失败";
        badge.dataset.grade = "";
        badge.dataset.ratingGroup = "unrated";
        find(".achievements-view").textContent = "暂时无法读取战绩或成就。请检查脚本存储权限，然后刷新页面重试。";
        announce("暂时无法读取战绩或成就。请检查脚本存储权限，然后重新打开面板或刷新页面重试。", true);
        render();
      }
    }
    function isolateKeyboard(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      } else if (event.type === "keydown" && event.key === "Tab") {
        const focusable = findAll('.sheet button, .sheet input, .sheet summary, .sheet a[href], .sheet [tabindex="0"]').filter((element) => element.tabIndex >= 0 && !element.disabled && !element.closest("[hidden]") && (!element.closest("details:not([open])") || element.tagName === "SUMMARY") && element.getClientRects().length > 0);
        if (focusable.length) {
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          const active = shadow.activeElement;
          if (active === find(".sheet") || event.shiftKey && active === first || !event.shiftKey && active === last) {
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
      const recordsView = find(".records-view");
      recordsView.classList.remove("opening");
      if (!recordsView.hidden) recordsView.classList.add("opening");
      clearTimeout(openingTimer);
      openingTimer = setTimeout(() => recordsView.classList.remove("opening"), 650);
      shadow.addEventListener("keydown", isolateKeyboard);
      shadow.addEventListener("keyup", isolateKeyboard);
      refresh();
      if (find(".records-view").hidden) activateTab(find("#records-tab"));
      find(".sheet").focus();
    }
    function close() {
      if (!opened) return;
      opened = false;
      hideClearConfirmation(false);
      overlay.hidden = true;
      keyMetricFrames.forEach(cancelAnimationFrame);
      keyMetricFrames = [];
      clearTimeout(openingTimer);
      find(".records-view").classList.remove("opening");
      shadow.removeEventListener("keydown", isolateKeyboard);
      shadow.removeEventListener("keyup", isolateKeyboard);
      entryButton.focus();
    }
    function activateTab(button) {
      findAll("[data-tab]").forEach((item) => {
        item.setAttribute("aria-selected", String(item === button));
        item.tabIndex = item === button ? 0 : -1;
      });
      find(".tabs").dataset.selected = button.dataset.tab;
      find(".records-view").hidden = button.dataset.tab !== "records";
      find(".achievements-view").hidden = button.dataset.tab !== "achievements";
      find(".sheet").scrollTop = 0;
      if (button.dataset.tab === "records" && opened) render();
    }
    findAll("[data-tab]").forEach((button) => {
      button.addEventListener("click", () => activateTab(button));
      button.addEventListener("keydown", (event) => {
        if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
        event.preventDefault();
        const tabs = findAll("[data-tab]");
        const index = tabs.indexOf(button);
        const next = tabs[(index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
        activateTab(next);
        next.focus();
      });
    });
    entryButton.addEventListener("click", open);
    find(".close-button").addEventListener("click", close);
    find(".backdrop").addEventListener("click", close);
    find(".history-jump").addEventListener("click", () => {
      const sheet = find(".sheet");
      const heading = find("#history-heading");
      const stickyHeight = find(".panel-header").getBoundingClientRect().height + find(".tabs").getBoundingClientRect().height + 12;
      sheet.scrollTop += heading.getBoundingClientRect().top - sheet.getBoundingClientRect().top - stickyHeight;
      heading.focus({ preventScroll: true });
    });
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
      render();
    }));
    find(".distribution-details").addEventListener("toggle", () => {
      if (find(".distribution-details").open && opened && !find(".records-view").hidden && !historyReadFailed && statistics.count) {
        renderDistributionChart(find(".distribution-chart"), statistics.distribution);
      }
    });
    find(".backup-details").addEventListener("toggle", () => {
      const details = find(".backup-details");
      if (details.open) return;
      const active = shadow.activeElement;
      if (active && details.contains(active) && active !== details.querySelector("summary")) {
        details.querySelector("summary").focus();
      }
      hideClearConfirmation(false);
    });
    find(".rating-range").addEventListener("input", (event) => {
      selectedRatingIndex = Number(event.currentTarget.value);
      updateRatingSelection(find(".rating-badge").dataset.grade);
    });
    function findAll(selector) {
      return [...root.querySelectorAll(selector)];
    }
    function hideClearConfirmation(restoreFocus = true) {
      find(".clear-confirmation").hidden = true;
      find(".clear-open").setAttribute("aria-expanded", "false");
      find(".clear-error").hidden = true;
      if (restoreFocus) find(".clear-open").focus();
    }
    find(".clear-open").addEventListener("click", () => {
      find(".clear-confirmation").hidden = false;
      find(".clear-open").setAttribute("aria-expanded", "true");
      find(".clear-cancel").focus();
    });
    find(".clear-cancel").addEventListener("click", () => hideClearConfirmation());
    find(".clear-confirm").addEventListener("click", () => {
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
        if (!historyReadFailed) announce("");
        backupFeedback("");
        queueToast("清除完成", "所有数据已清除。");
      } catch {
        const detail = find(".clear-error");
        detail.textContent = "清除未完成。请检查脚本存储权限，然后重试。";
        detail.hidden = false;
      }
    });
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
        backupFeedback("");
        queueToast("导出完成", "JSON 备份已下载。");
      } catch {
        backupFeedback("导出失败。请检查浏览器下载权限和脚本存储状态，然后重试。", true);
      }
    });
    find(".import").addEventListener("change", async (event) => {
      const input = event.currentTarget;
      const file = input.files?.[0];
      if (!file) return;
      const epoch = importEpoch;
      try {
        const text = await file.text();
        if (epoch !== importEpoch) return;
        const report = storage.importBackup(text);
        refresh();
        if (historyReadFailed) {
          backupFeedback("导入后暂时无法读取战绩或成就。请检查脚本存储权限，然后重新打开面板或刷新页面重试。", true);
          return;
        }
        const summary = `新增 ${report.added} 条，跳过 ${report.skipped} 条，冲突 ${report.conflicts} 条。`;
        backupFeedback(report.incomplete ? `导入部分完成：${summary}请检查备份文件与脚本存储状态，然后重新选择文件。` : `导入完成：${summary}`, report.incomplete);
      } catch {
        backupFeedback("导入失败。请检查 JSON 备份文件格式与脚本存储权限，然后重试。", true);
      } finally {
        input.value = "";
      }
    });
    function setStatus({ status, record = null }) {
      const short = {
        waiting: "等待新局",
        tracking: "正在追踪",
        saved: "已保存",
        invalidated: "本局已失格",
        "read-error": "读取失败",
        "startup-error": "读取失败",
        "save-error": "保存失败",
        "clear-error": "清除未完成"
      }[status] ?? "等待新局";
      find(".entry-status").textContent = short;
      const full = {
        waiting: "等待新局。仅支持在同一个游戏标签页追踪。",
        tracking: "正在追踪本局。正常结束且未使用撤销等技能后可计入战绩。",
        saved: "本局已保存并计入战绩。",
        invalidated: "本局已失去战绩资格。请从新局开始完整追踪，且不要使用撤销等技能。",
        "read-error": "暂时无法读取游戏状态，本局尚未记录。",
        "startup-error": "读取本地追踪状态失败，追踪尚未启动。",
        "save-error": "本局保存失败，请保留页面并重试。",
        "clear-error": "数据清除未完成，请在备份区重试清除。"
      }[status] ?? short;
      const statusElement = find(".panel-status");
      statusElement.replaceChildren(document.createTextNode(full));
      if (status === "save-error" || status === "startup-error") {
        const retry = document.createElement("button");
        retry.type = "button";
        retry.textContent = status === "save-error" ? "重试保存" : "重试读取";
        retry.addEventListener("click", onRetry);
        statusElement.append(document.createTextNode(" "), retry);
      }
      if (record) {
        queueToast("战绩已保存", `${integer2.format(record.score)} 分 · 最大数字 ${integer2.format(record.maxTile)}`);
      }
    }
    function setGameKind(kind) {
      find(".clear-active-warning").hidden = !["fresh", "playing", "won"].includes(kind);
    }
    refresh();
    return { setStatus, setGameKind, refresh, open, close, host, showToast };
  }

  // src/play2048.js
  var PLAYING_STATES = /* @__PURE__ */ new Set(["playing", "selecting"]);
  function powerupUses(powerups) {
    if (!powerups || typeof powerups !== "object" || Array.isArray(powerups)) return null;
    let total = 0;
    for (const value of Object.values(powerups)) {
      if (!value || !Number.isSafeInteger(value.usesCount) || value.usesCount < 0) return null;
      total += value.usesCount;
    }
    return Number.isSafeInteger(total) ? total : null;
  }
  function normalizeGame(game) {
    if (!game || typeof game !== "object" || typeof game.id !== "string" && typeof game.id !== "number" || !String(game.id) || !Number.isSafeInteger(game.score) || game.score < 0 || !Number.isSafeInteger(game.moveCount) || game.moveCount < 0 || !Array.isArray(game.changes) || powerupUses(game.powerups) === null || !Array.isArray(game.board) || game.board.length !== 4 || !game.board.every((row) => Array.isArray(row) && row.length === 4)) return null;
    const kind = game.state === "gameOver" ? "over" : game.state === "gameWon" ? "won" : game.state === "fresh" ? "fresh" : PLAYING_STATES.has(game.state) ? "playing" : null;
    if (!kind) return null;
    const cells = [];
    const board = Array.from({ length: 4 }, () => Array(4).fill(null));
    const positions = /* @__PURE__ */ new Set();
    const tileValues = /* @__PURE__ */ new Map();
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
        board[y][x] = value;
        if (cell.id != null) tileValues.set(cell.id, value);
        maxTile = Math.max(maxTile, value);
      }
    }
    if (!cells.length) return null;
    cells.sort();
    const mergeProducts = [];
    for (const change of game.changes) {
      if (change?.type !== "tileMerged") continue;
      const value = tileValues.get(change.resultingTile?.tileId);
      if (!Number.isSafeInteger(value) || value < 4 || !Number.isInteger(Math.log2(value))) return null;
      mergeProducts.push(value);
    }
    const action = game.lastAction;
    if (action !== null && action !== void 0 && (!action || typeof action !== "object" || typeof action.type !== "string")) return null;
    return {
      siteGameId: String(game.id),
      kind,
      score: game.score,
      maxTile,
      fingerprint: cells.join("|"),
      board,
      moveCount: game.moveCount,
      skillUsed: powerupUses(game.powerups) > 0,
      action: action?.type ?? null,
      mergeProducts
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

  // src/change-handler.js
  function createChangeHandler(getPanel) {
    const announcedRecords = /* @__PURE__ */ new Set();
    const announcedAchievements = /* @__PURE__ */ new Set();
    return {
      onChange(change) {
        const panel = getPanel();
        if (!panel) return;
        const recordId = change.status === "saved" ? change.record?.id : null;
        const savedRecordId = recordId && !announcedRecords.has(recordId) ? recordId : null;
        if (savedRecordId) announcedRecords.add(savedRecordId);
        const unlocked = (change.unlocked ?? []).filter((id) => !announcedAchievements.has(id)).map((id) => ACHIEVEMENTS.find((item) => item.id === id)).filter(Boolean);
        for (const achievement of unlocked) announcedAchievements.add(achievement.id);
        panel.setStatus({ ...change, record: savedRecordId ? change.record : null });
        if (savedRecordId || change.status === "invalidated" || unlocked.length) {
          panel.refresh(savedRecordId ? { savedRecordId } : void 0);
        }
        for (const achievement of unlocked) panel.showToast(achievement);
      },
      reset() {
        announcedRecords.clear();
        announcedAchievements.clear();
      }
    };
  }

  // src/main.js
  if (location.origin === "https://play2048.co" && ["/", "/classic"].includes(location.pathname)) {
    let start = function() {
      let tracker = null;
      let panel = null;
      let suspended = false;
      let watching = false;
      const { onChange, reset: resetChangeHandler } = createChangeHandler(() => panel);
      function activateTracking() {
        tracker = createTracker(storage, { onChange });
        suspended = false;
        if (!watching) {
          watching = true;
          void watchGame((snapshot) => {
            if (!suspended) tracker.observe(snapshot);
            panel?.setGameKind(snapshot?.kind);
          });
        }
      }
      function clearData() {
        suspended = true;
        if (tracker) {
          tracker.clearData();
          resetChangeHandler();
          suspended = false;
        } else {
          storage.clearAllData();
          resetChangeHandler();
          activateTracking();
        }
      }
      let recoveryFailed = false;
      try {
        if (storage.hasPendingClear()) storage.clearAllData();
      } catch {
        recoveryFailed = true;
        suspended = true;
      }
      try {
        panel = createPanel(storage, () => {
          if (suspended) return;
          if (tracker) tracker.retry();
          else {
            try {
              activateTracking();
              panel?.setStatus({ status: "waiting" });
            } catch {
              panel?.setStatus({ status: "startup-error" });
            }
          }
        }, clearData);
      } catch {
      }
      if (recoveryFailed) {
        panel?.setStatus({ status: "clear-error" });
        return;
      }
      try {
        activateTracking();
      } catch {
        panel?.setStatus({ status: "startup-error" });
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
