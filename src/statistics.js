function byEndTime(a, b) {
  const timeDifference = Date.parse(a.endedAt) - Date.parse(b.endedAt);
  if (timeDifference !== 0) return timeDifference;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function calculateStatistics(records) {
  const ordered = [...records].sort(byEndTime);
  const count = ordered.length;
  const totalScore = ordered.reduce((sum, record) => sum + record.score, 0);
  const recentRecords = ordered.slice(-100);
  const recentScore = recentRecords.reduce((sum, record) => sum + record.score, 0);
  const scores = ordered.map((record) => record.score).sort((a, b) => a - b);
  const maxTile = count ? Math.max(...ordered.map((record) => record.maxTile)) : null;
  const bestScore = count ? scores[count - 1] : null;
  const median = count
    ? count % 2 === 1
      ? scores[(count - 1) / 2]
      : (scores[count / 2 - 1] + scores[count / 2]) / 2
    : null;

  const trend = ordered.map((record, offset) => ({
    id: record.id,
    index: offset + 1,
    endedAt: record.endedAt,
    score: record.score,
    maxTile: record.maxTile
  }));

  const groups = new Map();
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
