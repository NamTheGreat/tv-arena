import { ImageResponse } from 'workers-og';
import {
  buildArticleOgHtml,
  resolveArticle,
  type ArticleAssetsBinding,
} from '../../_shared/articleShare';

interface Env {
  ASSETS: ArticleAssetsBinding;
}

export const onRequest: PagesFunction<Env> = async ({ request, params, env }) => {
  const slug = String(params.slug || '');
  const result = await resolveArticle(slug, env.ASSETS, request.url);

  if (result.kind === 'not-found') {
    return new Response('Article not found', { status: 404 });
  }
  if (result.kind === 'unavailable') {
    return new Response('Editorial manifest unavailable', { status: 503 });
  }

  return new ImageResponse(buildArticleOgHtml(result.article), {
    width: 1200,
    height: 630,
    headers: {
      'cache-control': 'public, max-age=3600, s-maxage=86400',
    },
  });
};
