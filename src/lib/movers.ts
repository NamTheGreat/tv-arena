import { SeriesItem } from './supabase';

function insertTopK(list: SeriesItem[], item: SeriesItem, k: number, compare: (a: SeriesItem, b: SeriesItem) => number) {
  let pos = list.length;
  if (pos === k) {
    if (compare(item, list[k - 1]) >= 0) return;
    pos = k - 1;
  }
  while (pos > 0 && compare(item, list[pos - 1]) < 0) {
    pos -= 1;
  }
  if (list.length < k) {
    list.push(item);
  }
  for (let i = list.length - 1; i > pos; i--) {
    list[i] = list[i - 1];
  }
  list[pos] = item;
}

const byDeltaDesc = (a: SeriesItem, b: SeriesItem) => (b.delta_pct || 0) - (a.delta_pct || 0);
const byDeltaAsc = (a: SeriesItem, b: SeriesItem) => (a.delta_pct || 0) - (b.delta_pct || 0);

export function getMovers(seriesList: SeriesItem[]) {
  const risers: SeriesItem[] = [];
  const fallers: SeriesItem[] = [];
  const breakouts: SeriesItem[] = [];

  for (let i = 0; i < seriesList.length; i++) {
    const show = seriesList[i];
    const delta = show.delta_pct;
    if (Number.isFinite(delta)) {
      if ((delta as number) > 0) insertTopK(risers, show, 10, byDeltaDesc);
      else if ((delta as number) < 0) insertTopK(fallers, show, 10, byDeltaAsc);
    }
    if (show.is_breakout) {
      insertTopK(breakouts, show, 10, byDeltaDesc);
    }
  }

  return { risers, fallers, breakouts };
}

export function getNextMoverWeekStart(now = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = d.getUTCDay();
  const daysUntilNextMonday = ((8 - (day === 0 ? 7 : day)) % 7) || 7;
  d.setUTCDate(d.getUTCDate() + daysUntilNextMonday);
  return d.toISOString().slice(0, 10);
}
