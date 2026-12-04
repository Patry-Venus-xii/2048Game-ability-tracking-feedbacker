export const SOURCE = 'play2048.co';
const RECORD_PREFIX = 'record:';
const TRACKING_KEY = 'tracking:current';
const RECORD_FIELDS = ['id', 'source', 'endedAt', 'score', 'maxTile'];

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function validateRecord(record) {
  if (!plainObject(record) || Object.keys(record).sort().join(',') !== [...RECORD_FIELDS].sort().join(',')) {
    throw new Error('战绩字段不完整或包含未知字段');
  }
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
  return record;
}

export function sameRecord(a, b) {
  return RECORD_FIELDS.every((field) => a[field] === b[field]);
}

export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('备份不是有效的 JSON');
  }
  if (!plainObject(data) || Object.keys(data).sort().join(',') !== 'records,schemaVersion' ||
      data.schemaVersion !== 1 || !Array.isArray(data.records)) {
    throw new Error('备份格式或版本不受支持');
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

export function createStorage(api) {
  function getRecord(id) {
    const value = api.getValue(`${RECORD_PREFIX}${id}`, null);
    return value === null ? null : validateRecord(value);
  }

  function listRecords() {
    return api.listValues()
      .filter((key) => key.startsWith(RECORD_PREFIX))
      .map((key) => {
        const record = validateRecord(api.getValue(key, null));
        if (key !== `${RECORD_PREFIX}${record.id}`) throw new Error('战绩存储键与 ID 不一致');
        return record;
      });
  }

  function putRecord(record) {
    validateRecord(record);
    const existing = getRecord(record.id);
    if (existing) {
      if (!sameRecord(existing, record)) throw new Error('战绩 ID 冲突');
      return false;
    }
    api.setValue(`${RECORD_PREFIX}${record.id}`, record);
    return true;
  }

  function importBackup(text) {
    const records = parseBackup(text);
    const report = { added: 0, skipped: 0, conflicts: 0, incomplete: false, error: null };
    const seen = new Map();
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
    deleteRecord(id) { api.deleteValue(`${RECORD_PREFIX}${id}`); },
    getTrackingState() { return api.getValue(TRACKING_KEY, null); },
    setTrackingState(state) { api.setValue(TRACKING_KEY, state); },
    exportBackup() {
      return JSON.stringify({ schemaVersion: 1, records: listRecords().sort((a, b) =>
        Date.parse(a.endedAt) - Date.parse(b.endedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) }, null, 2);
    },
    importBackup
  };
}
