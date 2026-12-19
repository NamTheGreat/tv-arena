import type { SeriesItem } from './supabase';
import type { EditorialArticleMeta } from './editorialFrontmatter.mjs';

export type { EditorialArticleMeta };

export function resolveShowByRef(ref: string, seriesList: SeriesItem[]): SeriesItem | null {
  const normalized = ref.trim().toLowerCase();
  return (
    seriesList.find((show) => show.slug.toLowerCase() === normalized || show.id.toLowerCase() === normalized) ?? null
  );
}

const articleDateFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

const linkedShowIndexCache = new WeakMap<
  SeriesItem[],
  { bySlug: Map<string, SeriesItem>; byId: Map<string, SeriesItem> }
>();

function getLinkedShowIndex(seriesList: SeriesItem[]) {
  let cached = linkedShowIndexCache.get(seriesList);
  if (!cached) {
    const bySlug = new Map<string, SeriesItem>();
    const byId = new Map<string, SeriesItem>();
    for (let i = 0; i < seriesList.length; i++) {
      const s = seriesList[i];
      bySlug.set(s.slug.toLowerCase(), s);
      byId.set(s.id.toLowerCase(), s);
    }
    cached = { bySlug, byId };
    linkedShowIndexCache.set(seriesList, cached);
  }
  return cached;
}

export function resolveLinkedShows(
  article: Pick<EditorialArticleMeta, 'shows' | 'showIds'>,
  seriesList: SeriesItem[]
): SeriesItem[] {
  if ((article.shows.length === 0 && article.showIds.length === 0) || seriesList.length === 0) {
    return [];
  }
  const { bySlug, byId } = getLinkedShowIndex(seriesList);

  const seen = new Set<string>();
  const resolved: SeriesItem[] = [];

  for (let i = 0; i < article.shows.length; i++) {
    const match = bySlug.get(article.shows[i].toLowerCase());
    if (match && !seen.has(match.id)) {
      seen.add(match.id);
      resolved.push(match);
    }
  }

  for (let i = 0; i < article.showIds.length; i++) {
    const match = byId.get(article.showIds[i].toLowerCase());
    if (match && !seen.has(match.id)) {
      seen.add(match.id);
      resolved.push(match);
    }
  }

  return resolved;
}

export function articleMatchesShow(
  article: Pick<EditorialArticleMeta, 'shows' | 'showIds'>,
  show: Pick<SeriesItem, 'id' | 'slug'>
): boolean {
  const slugLower = show.slug.toLowerCase();
  const idLower = show.id.toLowerCase();
  return (
    article.shows.some((s) => s.toLowerCase() === slugLower) ||
    article.showIds.some((id) => id.toLowerCase() === idLower)
  );
}

export function formatArticleDate(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return isoDate;
  return articleDateFormatter.format(date);
}
