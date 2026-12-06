export const SOURCE = 'play2048.co';
const RECORD_PREFIX = 'record:';
const TRACKING_KEY = 'tracking:current';
const RECORD_FIELDS = ['id', 'source', 'endedAt', 'score', 'maxTile'];
const LEGACY_FIELDS = [...RECORD_FIELDS].sort().join(',');
const CURRENT_FIELDS = [...RECORD_FIELDS, 'qualified', 'evidence'].sort().join(',');
const UNLOCKS_KEY = 'achievements:unlocked';
const INVALIDATED_KEY = 'records:invalidated';
const RESET_KEY = 'reset:pending';
const REALTIME_ACHIEVEMENTS = new Set([
  'three-1024', 'under-20000', 'nine-escapes', 'double-2048', 'straight-four',
  'tile-512', 'tile-1024', 'tile-2048', 'tile-4096', 'tile-8192', 'tile-16384',
  'score-5000', 'score-15000', 'score-30000', 'score-60000', 'score-120000', 'score-200000'
]);

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function validateRecord(record) {
  const keys = plainObject(record) ? Object.keys(record).sort().join(',') : '';
  if (keys !== CURRENT_FIELDS) {
    throw new Error('战绩字段不完整或包含未知字段');
  }
  if (record.qualified !== true || !plainObject(record.evidence)) {
    throw new Error('有效战绩缺少资格或过程证据');
  }
  const { terminalBoard, firstFullBoardNoMoves, operationAchievements } = record.evidence;
  if (Object.keys(record.evidence).sort().join(',') !==
      'firstFullBoardNoMoves,operationAchievements,terminalBoard' ||
      !Array.isArray(terminalBoard) || terminalBoard.length !== 4 ||
      !terminalBoard.every((row) => Array.isArray(row) && row.length === 4 &&
        row.every((tile) => tile === null || Number.isSafeInteger(tile) && tile >= 2 &&
          Number.isInteger(Math.log2(tile)))) ||
      typeof firstFullBoardNoMoves !== 'boolean' ||
      !Array.isArray(operationAchievements) ||
      !operationAchievements.every((id) => REALTIME_ACHIEVEMENTS.has(id))) {
    throw new Error('有效战绩的过程证据无效');
  }
  validateRecordFields(record);
  return record;
}

function validateRecordFields(record) {
  if (typeof record.id !== 'string' || record.id.length === 0 || record.id.length > 200) {
    throw new Error('战绩 ID 必须是非空字符串');
  }
  if (record.source !== SOURCE) throw new Error('战绩来源不受支持');
  if (typeof record.endedAt !== 'string' || Number.isNaN(Date.parse(record.endedAt)) ||
      new Date(record.endedAt).toISOString() !== record.endedAt) {
    throw new Error('结束时间必须是有效的 UTC ISO 时间');
  }
  if (!Number.isSafeInteger(record.score) || record.score < 0) {
    throw new Error('分数必须是非负安全整数');
  }
  if (!Number.isSafeInteger(record.maxTile) || record.maxTile < 2 || !Number.isInteger(Math.log2(record.maxTile))) {
    throw new Error('最大数字必须是至少为 2 的 2 的整数次幂');
  }
}

function isStoredLegacyRecord(record) {
  return plainObject(record) && Object.keys(record).sort().join(',') === LEGACY_FIELDS;
}

function validateStoredRecord(record) {
  if (isStoredLegacyRecord(record)) {
    validateRecordFields(record);
    return record;
  }
  return validateRecord(record);
}

export function sameRecord(a, b) {
  const canonical = (value) => Array.isArray(value) ? value.map(canonical) : plainObject(value)
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('备份不是有效的 JSON');
  }
  if (!plainObject(data) || data.schemaVersion !== 2 ||
      Object.keys(data).sort().join(',') !== 'invalidated,records,schemaVersion,unlocks' ||
      !Array.isArray(data.records) ||
      !Array.isArray(data.unlocks) || !data.unlocks.every((id) => REALTIME_ACHIEVEMENTS.has(id)) ||
      !Array.isArray(data.invalidated) ||
      !data.invalidated.every((id) => typeof id === 'string' && id.length > 0)) {
    throw new Error('备份格式或版本不受支持');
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
    if (!isStoredLegacyRecord(record) &&
        record.evidence.operationAchievements.some((id) => !unlocks.has(id))) {
      throw new Error('备份缺少已记录的实时解锁');
    }
  }
  return data;
}

export function createStorage(api) {
  function hasPendingClear() {
    return api.getValue(RESET_KEY, null) !== null;
  }

  function ensureReady() {
    if (hasPendingClear()) throw new Error('数据清除未完成，请重试清除');
  }

  function clearAllData() {
    if (!hasPendingClear()) api.setValue(RESET_KEY, true);
    const keys = api.listValues().filter((key) => key.startsWith(RECORD_PREFIX) ||
      key === TRACKING_KEY || key === UNLOCKS_KEY || key === INVALIDATED_KEY);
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
    return api.listValues()
      .filter((key) => key.startsWith(RECORD_PREFIX))
      .map((key) => {
        const record = validateStoredRecord(api.getValue(key, null));
        if (key !== `${RECORD_PREFIX}${record.id}`) throw new Error('战绩存储键与 ID 不一致');
        return isStoredLegacyRecord(record) ? null : record;
      }).filter((record) => record !== null && !invalidated.has(record.id));
  }

  function putRecord(record) {
    ensureReady();
    validateRecord(record);
    if (getInvalidated().includes(record.id)) return false;
    const existing = getRecord(record.id);
    if (existing) {
      if (!sameRecord(existing, record)) throw new Error('战绩 ID 冲突');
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
    const seen = new Map();
    try {
      setInvalidated([...new Set([...getInvalidated(), ...backup.invalidated])]);
      const unlocks = new Set(getUnlocks());
      for (const id of backup.unlocks) unlocks.add(id);
      setUnlocks([...unlocks]);
    } catch (error) {
      report.incomplete = true;
      report.error = error.message;
      return report;
    }
    for (const record of records) {
      if (isStoredLegacyRecord(record)) { report.skipped++; continue; }
      if (getInvalidated().includes(record.id)) { report.skipped++; continue; }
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
      throw new Error('成就存储无效');
    }
    return value;
  }

  function setUnlocks(ids) {
    ensureReady();
    if (!Array.isArray(ids) || !ids.every((id) => REALTIME_ACHIEVEMENTS.has(id))) {
      throw new Error('成就数据无效');
    }
    api.setValue(UNLOCKS_KEY, [...new Set(ids)]);
  }

  function getInvalidated() {
    ensureReady();
    const value = api.getValue(INVALIDATED_KEY, []);
    if (!Array.isArray(value) || !value.every((id) => typeof id === 'string' && id.length > 0)) {
      throw new Error('失格记录无效');
    }
    return value;
  }

  function setInvalidated(ids) {
    ensureReady();
    api.setValue(INVALIDATED_KEY, [...new Set(ids)]);
  }

  function invalidateRecord(id) {
    ensureReady();
    if (typeof id !== 'string' || !id) throw new Error('战绩 ID 无效');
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
    deleteRecord(id) { ensureReady(); api.deleteValue(`${RECORD_PREFIX}${id}`); },
    getTrackingState() { ensureReady(); return api.getValue(TRACKING_KEY, null); },
    setTrackingState(state) { ensureReady(); api.setValue(TRACKING_KEY, state); },
    exportBackup() {
      return JSON.stringify({ schemaVersion: 2, records: listRecords().sort((a, b) =>
        Date.parse(a.endedAt) - Date.parse(b.endedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
      unlocks: getUnlocks(), invalidated: getInvalidated() }, null, 2);
    },
    importBackup
  };
}
