import { SeriesItem } from './supabase';

const titleCollator = new Intl.Collator();

export function findSimilarShows(show: SeriesItem, seriesList: SeriesItem[]): SeriesItem[] {
  const top: Array<{ item: SeriesItem; dist: number }> = [];
  const targetScore = show.buzz_score;
  const matchNetwork = show.network_group !== 'Other';

  for (let i = 0; i < seriesList.length; i++) {
    const candidate = seriesList[i];
    if (candidate.slug === show.slug) continue;
    if ((!matchNetwork || candidate.network_group !== show.network_group) && candidate.genre_group !== show.genre_group) {
      continue;
    }
    const dist = Math.abs(candidate.buzz_score - targetScore);

    // Bounded insertion into sorted top-3 buffer (avoids full sort & unnecessary title comparisons)
    let insertAt = top.length;
    if (insertAt === 3) {
      const last = top[2];
      if (dist > last.dist || (dist === last.dist && titleCollator.compare(candidate.title, last.item.title) >= 0)) {
        continue;
      }
      insertAt = 2;
    }
    while (insertAt > 0) {
      const prev = top[insertAt - 1];
      if (dist < prev.dist || (dist === prev.dist && titleCollator.compare(candidate.title, prev.item.title) < 0)) {
        insertAt -= 1;
      } else {
        break;
      }
    }
    if (top.length < 3) {
      top.push({ item: candidate, dist });
    }
    for (let j = top.length - 1; j > insertAt; j--) {
      top[j] = top[j - 1];
    }
    top[insertAt] = { item: candidate, dist };
  }

  return top.map((entry) => entry.item);
}
