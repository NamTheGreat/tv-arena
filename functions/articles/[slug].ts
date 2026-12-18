import {
  escapeHtml,
  resolveArticle,
  type ArticleAssetsBinding,
} from '../_shared/articleShare';

interface Env {
  ASSETS: ArticleAssetsBinding;
}

export const onRequest: PagesFunction<Env> = async ({ request, params, env }) => {
  const slug = String(params.slug || '');
  const result = await resolveArticle(slug, env.ASSETS, request.url);

  const assetResponse = await env.ASSETS.fetch(new Request(new URL('/index.html', request.url)));
  if (result.kind === 'not-found') {
    if (assetResponse.ok) {
      const headers = new Headers(assetResponse.headers);
      headers.set('content-type', 'text/html;charset=UTF-8');
      headers.delete('content-length');
      headers.set('cache-control', 'no-store');
      return new Response(await assetResponse.text(), { status: 404, headers });
    }
    return new Response('Article not found', { status: 404 });
  }

  if (!assetResponse.ok) return assetResponse;

  if (result.kind === 'unavailable') {
    return assetResponse;
  }

  const article = result.article;
  const url = new URL(request.url);
  const canonicalUrl = new URL(`/articles/${encodeURIComponent(article.slug)}`, url.origin).toString();
  const ogImageUrl = new URL(`/og/articles/${encodeURIComponent(article.slug)}`, url.origin).toString();
  const pageTitle = `${article.title} — TV Arena Editorial`;

  const metaTags = `
    <title>${escapeHtml(pageTitle)}</title>
    <meta name="description" content="${escapeHtml(article.summary)}" />
    <meta name="author" content="${escapeHtml(article.author)}" />
    <meta property="og:type" content="article" />
    <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />
    <meta property="og:title" content="${escapeHtml(pageTitle)}" />
    <meta property="og:description" content="${escapeHtml(article.summary)}" />
    <meta property="og:image" content="${escapeHtml(ogImageUrl)}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="article:published_time" content="${escapeHtml(article.publishedAt)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(pageTitle)}" />
    <meta name="twitter:description" content="${escapeHtml(article.summary)}" />
    <meta name="twitter:image" content="${escapeHtml(ogImageUrl)}" />
  `;

  let html = await assetResponse.text();
  html = html.replace(/<title>.*?<\/title>/i, '');
  html = html.replace('</head>', () => `${metaTags}\n  </head>`);

  const headers = new Headers(assetResponse.headers);
  headers.set('content-type', 'text/html;charset=UTF-8');
  headers.delete('content-length');
  headers.set('cache-control', 'public, max-age=60, s-maxage=300');

  return new Response(html, { status: 200, headers });
};
