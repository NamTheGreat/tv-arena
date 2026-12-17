import type { SeriesItem } from './supabase';
import {
  parseArticleEntries,
  type EditorialArticle,
  type EditorialArticleMeta,
} from './editorialFrontmatter.mjs';

export type { EditorialArticle, EditorialArticleMeta };

const articleRawModules = import.meta.glob('/content/articles/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

let cachedArticles: EditorialArticle[] | null = null;

export function getAllArticles(): EditorialArticle[] {
  if (!cachedArticles) {
    cachedArticles = parseArticleEntries(Object.entries(articleRawModules), { includeDrafts: false });
  }
  return cachedArticles;
}

export function getArticleBySlug(slug: string | undefined): EditorialArticle | null {
  if (!slug) return null;
  const normalized = slug.trim().toLowerCase();
  return getAllArticles().find((article) => article.slug === normalized) ?? null;
}

export function resolveShowByRef(ref: string, seriesList: SeriesItem[]): SeriesItem | null {
  const normalized = ref.trim().toLowerCase();
  return (
    seriesList.find((show) => show.slug.toLowerCase() === normalized || show.id.toLowerCase() === normalized) ?? null
  );
}

export function resolveLinkedShows(article: Pick<EditorialArticleMeta, 'shows' | 'showIds'>, seriesList: SeriesItem[]): SeriesItem[] {
  const seen = new Set<string>();
  const resolved: SeriesItem[] = [];

  for (const slug of article.shows) {
    const match = seriesList.find((s) => s.slug.toLowerCase() === slug.toLowerCase());
    if (match && !seen.has(match.id)) {
      seen.add(match.id);
      resolved.push(match);
    }
  }

  for (const id of article.showIds) {
    const match = seriesList.find((s) => s.id.toLowerCase() === id.toLowerCase());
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
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}
