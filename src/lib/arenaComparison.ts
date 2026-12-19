import { SeriesItem } from './supabase';

export interface ComparisonDay {
  date: string;
  left: number | null;
  right: number | null;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export function compareLast30Days(leftShow: SeriesItem, rightShow: SeriesItem) {
  const toDateMap = (show: SeriesItem) => {
    const values = new Map<string, number>();
    const dates = show.daily_dates;
    const series = show.daily_series;
    const len = Math.min(dates?.length || 0, series.length);
    for (let i = 0; i < len; i++) {
      const date = dates![i];
      const value = series[i];
      if (date && ISO_DATE_RE.test(date) && Number.isFinite(value)) values.set(date, value);
    }
    return values;
  };

  const left = toDateMap(leftShow);
  const right = toDateMap(rightShow);

  // O(D) linear max scan instead of copying and sorting all keys
  let latestDate = '';
  for (const key of left.keys()) {
    if (key > latestDate) latestDate = key;
  }
  for (const key of right.keys()) {
    if (key > latestDate) latestDate = key;
  }
  if (!latestDate) return { days: [] as ComparisonDay[], leftLeads: 0, rightLeads: 0, comparableDays: 0 };

  const endMs = Date.parse(`${latestDate}T00:00:00Z`);
  const cursor = new Date(endMs);
  const days = new Array<ComparisonDay>(30);
  let leftLeads = 0;
  let rightLeads = 0;
  let comparableDays = 0;

  for (let i = 0; i < 30; i++) {
    cursor.setTime(endMs - (29 - i) * DAY_MS);
    const key = cursor.toISOString().slice(0, 10);
    const lv = left.get(key) ?? null;
    const rv = right.get(key) ?? null;
    days[i] = { date: key, left: lv, right: rv };
    if (lv !== null && rv !== null) {
      comparableDays += 1;
      if (lv > rv) leftLeads += 1;
      else if (rv > lv) rightLeads += 1;
    }
  }

  return { days, leftLeads, rightLeads, comparableDays };
}

export function buildComparisonPath(days: ComparisonDay[], side: 'left' | 'right', maxValue: number): string {
  const commands: string[] = [];
  let drawing = false;
  days.forEach((day, index) => {
    const value = day[side];
    if (value === null) {
      drawing = false;
      return;
    }
    const x = 20 + index * (760 / Math.max(days.length - 1, 1));
    const y = 90 - (value / Math.max(maxValue, 1)) * 75;
    commands.push(`${drawing ? 'L' : 'M'} ${x.toFixed(1)} ${y.toFixed(1)}`);
    drawing = true;
  });
  return commands.join(' ');
}
