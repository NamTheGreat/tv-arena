export type LeaderboardSort = 'score' | 'growth' | 'new';

export interface TelemetryScoreRow {
  series_id: string;
  recorded_date: string;
  daily_score: number | null;
}

export function readLeaderboardQuery(params: URLSearchParams): {
  searchTerm: string;
  sortBy: LeaderboardSort;
  displayCount: number;
} {
  const requestedSort = params.get('sort');
  const requestedCount = Number(params.get('show'));
  return {
    searchTerm: params.get('q') ?? '',
    sortBy: requestedSort === 'growth' || requestedSort === 'new' ? requestedSort : 'score',
    displayCount: Number.isFinite(requestedCount) && requestedCount >= 20
      ? Math.min(200, Math.floor(requestedCount / 20) * 20)
      : 20,
  };
}

export function orderTelemetryPages(pages: TelemetryScoreRow[][]): TelemetryScoreRow[] {
  const unique = new Map<string, TelemetryScoreRow>();
  for (let p = 0; p < pages.length; p++) {
    const page = pages[p];
    for (let r = 0; r < page.length; r++) {
      const row = page[r];
      unique.set(`${row.series_id}:${row.recorded_date}`, row);
    }
  }
  const rows = Array.from(unique.values());
  return rows.sort((a, b) => {
    if (a.recorded_date !== b.recorded_date) {
      return a.recorded_date < b.recorded_date ? -1 : 1;
    }
    if (a.series_id !== b.series_id) {
      return a.series_id < b.series_id ? -1 : 1;
    }
    return 0;
  });
}
