export const ARTICLE_SLUG_PATTERN: RegExp;
export const ARTICLE_ID_PATTERN: RegExp;
export const ISO_DATE_PATTERN: RegExp;

export interface EditorialArticleMeta {
  slug: string;
  title: string;
  summary: string;
  author: string;
  publishedAt: string;
  updatedAt?: string;
  shows: string[];
  showIds: string[];
  battle?: [string, string];
  tags: string[];
  readingTimeMinutes: number;
}

export interface EditorialArticle extends EditorialArticleMeta {
  draft: boolean;
  body: string;
}

export function isValidIsoDate(value: unknown): boolean;
export function deriveSlugFromPath(filePath: string): string;
export function estimateReadingTimeMinutes(markdownBody: string): number;
export function parseArticleMarkdown(rawContent: string, filePath?: string): EditorialArticle;
export function extractArticleMetadata(article: EditorialArticle): EditorialArticleMeta;
export function sortArticlesNewestFirst<T extends { publishedAt: string; title: string }>(articles: T[]): T[];
export function parseArticleEntries(
  entries: Iterable<[string, string]>,
  options?: { includeDrafts?: boolean }
): EditorialArticle[];
