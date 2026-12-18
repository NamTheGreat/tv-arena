export interface ArticleManifestEntry {
  slug: string;
  title: string;
  summary: string;
  author: string;
  publishedAt: string;
  updatedAt?: string;
  shows: string[];
  showIds: string[];
  tags: string[];
  readingTimeMinutes: number;
}

export interface ArticleAssetsBinding {
  fetch: (request: Request | string) => Promise<Response>;
}

export type ArticleResolveResult =
  | { kind: 'found'; article: ArticleManifestEntry }
  | { kind: 'not-found' }
  | { kind: 'unavailable' };

const ARTICLE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/i;

export function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isValidArticleSlug(value: string): boolean {
  return ARTICLE_SLUG_PATTERN.test(value);
}

export async function resolveArticle(
  slug: string,
  assets: ArticleAssetsBinding | undefined,
  requestUrl: string
): Promise<ArticleResolveResult> {
  const cleanSlug = (slug || '').trim().toLowerCase();
  if (!cleanSlug || !isValidArticleSlug(cleanSlug)) {
    return { kind: 'not-found' };
  }
  if (!assets) {
    return { kind: 'unavailable' };
  }

  try {
    const manifestRes = await assets.fetch(new Request(new URL('/articles.json', requestUrl)));
    if (!manifestRes.ok) {
      return { kind: 'unavailable' };
    }
    const payload = (await manifestRes.json()) as { articles?: unknown };
    if (!payload || !Array.isArray(payload.articles)) {
      return { kind: 'unavailable' };
    }
    const found = (payload.articles as ArticleManifestEntry[]).find(
      (item) => item && typeof item.slug === 'string' && item.slug.toLowerCase() === cleanSlug
    );
    return found ? { kind: 'found', article: found } : { kind: 'not-found' };
  } catch {
    return { kind: 'unavailable' };
  }
}

export function buildArticleOgHtml(article: ArticleManifestEntry): string {
  const showBadges =
    (article.shows || []).length > 0
      ? article.shows
          .slice(0, 4)
          .map(
            (slug) =>
              `<span style="font-size: 15px; font-weight: 700; color: #a34b25; background-color: #fcf0ea; padding: 6px 14px; border-radius: 9999px; border: 1px solid #f2dcd0;">${escapeHtml(slug)}</span>`
          )
          .join('')
      : (article.showIds || []).length > 0
        ? `<span style="font-size: 15px; font-weight: 700; color: #a34b25; background-color: #fcf0ea; padding: 6px 14px; border-radius: 9999px; border: 1px solid #f2dcd0;">${article.showIds.length} Featured ${article.showIds.length === 1 ? 'Show' : 'Shows'}</span>`
        : '';

  return `
    <div style="display: flex; flex-direction: column; width: 1200px; height: 630px; background-color: #faf6f0; padding: 48px 64px; font-family: sans-serif; justify-content: space-between; border: 12px solid #f4ede6; box-sizing: border-box;">
      <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #eae0d5; padding-bottom: 20px;">
        <div style="display: flex; align-items: center; gap: 12px;">
          <span style="display: flex; width: 16px; height: 16px; border-radius: 9999px; background-color: #c66a3d;"></span>
          <span style="font-size: 24px; font-weight: 800; letter-spacing: 0.15em; color: #231e1a; text-transform: uppercase;">TV ARENA</span>
        </div>
        <span style="font-size: 15px; font-weight: 700; letter-spacing: 0.08em; color: #65584f; text-transform: uppercase; background-color: #f4ede6; padding: 6px 16px; border-radius: 9999px;">
          Editorial Telemetry Brief
        </span>
      </div>

      <div style="display: flex; flex-direction: column; gap: 18px; margin: 20px 0;">
        <h1 style="font-size: 48px; font-weight: 800; color: #231e1a; margin: 0; line-height: 1.15; letter-spacing: -0.02em;">
          ${escapeHtml(article.title)}
        </h1>
        <p style="font-size: 22px; color: #5c534b; margin: 0; line-height: 1.4;">
          ${escapeHtml(article.summary)}
        </p>
        ${showBadges ? `<div style="display: flex; flex-wrap: wrap; gap: 10px; margin-top: 6px;">${showBadges}</div>` : ''}
      </div>

      <div style="display: flex; justify-content: space-between; align-items: center; border-top: 2px solid #eae0d5; padding-top: 18px; font-size: 17px; color: #65584f;">
        <span>By ${escapeHtml(article.author)} · ${escapeHtml(article.publishedAt)} · ${article.readingTimeMinutes} min read</span>
        <span style="font-weight: 700; color: #231e1a;">tv-arena.pages.dev</span>
      </div>
    </div>
  `;
}
