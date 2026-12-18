import {
  parseArticleEntries,
  type EditorialArticle,
  type EditorialArticleMeta,
} from './editorialFrontmatter.mjs';
export {
  articleMatchesShow,
  formatArticleDate,
  resolveLinkedShows,
  resolveShowByRef,
} from './articleUtils';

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
