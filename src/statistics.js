export function byEndTime(a, b) {
  const timeDifference = Date.parse(a.endedAt) - Date.parse(b.endedAt);
  if (timeDifference !== 0) return timeDifference;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function calculateStatistics(records) {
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

export const RATING_BANDS = Object.freeze([
  { grade: 'C-', min: 0, max: 6000 },
  { grade: 'C', min: 6000, max: 12000 },
  { grade: 'C+', min: 12000, max: 18000 },
  { grade: 'B-', min: 18000, max: 24000 },
  { grade: 'B', min: 24000, max: 30000 },
  { grade: 'B+', min: 30000, max: 36000 },
  { grade: 'A-', min: 36000, max: 42000 },
  { grade: 'A', min: 42000, max: 48000 },
  { grade: 'A+', min: 48000, max: 54000 },
  { grade: 'S', min: 54000, max: 60000 },
  { grade: 'SS', min: 60000, max: 72000 },
  { grade: 'SSS', min: 72000, max: null }
]);

export function calculateRating(records) {
  const recent = records.filter((record) => record.qualified === true).sort(byEndTime).slice(-10);
  const sampleCount = recent.length;
  if (sampleCount < 10) return { grade: null, average: null, sampleCount, rated: false };
  const average = recent.reduce((sum, record) => sum + record.score, 0) / 10;
  const grade = [...RATING_BANDS].reverse().find((band) => average >= band.min).grade;
  return { grade, average, sampleCount, rated: true };
}

export function calculateRatingFeedback(records) {
  const ordered = records.filter((record) => record.qualified === true).sort(byEndTime);
  const rating = calculateRating(ordered);
  const remainingGames = Math.max(0, 10 - rating.sampleCount);
  if (!rating.rated) {
    return { rating, remainingGames, gap: null, nextBand: null, progress: null, comparison: null };
  }

  const bandIndex = RATING_BANDS.findIndex((band) => band.grade === rating.grade);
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
      direction: difference > 0 ? 'up' : difference < 0 ? 'down' : 'flat',
      difference: Math.abs(difference),
      recentAverage: rating.average,
      previousAverage
    };
  }
  return { rating, remainingGames, gap, nextBand, progress, comparison };
}
