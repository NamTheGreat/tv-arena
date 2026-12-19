import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { SeriesItem } from '../../lib/supabase';
import { articleMatchesShow, formatArticleDate, type EditorialArticleMeta } from '../../lib/articleUtils';

let articlesManifestPromise: Promise<EditorialArticleMeta[] | null> | null = null;

function loadArticlesManifest(): Promise<EditorialArticleMeta[] | null> {
  if (!articlesManifestPromise) {
    articlesManifestPromise = fetch('/articles.json')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('manifest unavailable'))))
      .then((payload) => {
        if (!payload || !Array.isArray(payload.articles)) {
          throw new Error('invalid manifest');
        }
        return payload.articles as EditorialArticleMeta[];
      })
      .catch(() => {
        articlesManifestPromise = null;
        return null;
      });
  }
  return articlesManifestPromise;
}

/** Optional reverse-discovery card on ShowDetailView; hides quietly if manifest is unavailable. */
export function RelatedArticlesCard({ show }: { show: Pick<SeriesItem, 'id' | 'slug' | 'title'> }) {
  const [articles, setArticles] = useState<EditorialArticleMeta[]>([]);

  useEffect(() => {
    let active = true;
    loadArticlesManifest().then((allArticles) => {
      if (!active || !allArticles) return;
      setArticles(allArticles.filter((article) => articleMatchesShow(article, show)).slice(0, 3));
    });
    return () => {
      active = false;
    };
  }, [show.id, show.slug]);

  if (articles.length === 0) return null;

  return (
    <section className="mb-6" aria-label="Related editorial analysis">
      <h2 className="mb-2 text-xs font-semibold text-stone-700">Related Editorial</h2>
      <ul className="space-y-2">
        {articles.map((article) => (
          <li key={article.slug}>
            <Link
              to={`/articles/${article.slug}`}
              className="block rounded-xl border border-stone-200 px-3.5 py-2.5 hover:border-arena-terracotta transition-colors"
            >
              <span className="block text-sm font-medium text-arena-charcoal">{article.title}</span>
              <span className="mt-0.5 block text-[11px] text-stone-600">
                {article.author} · {formatArticleDate(article.publishedAt)} · {article.readingTimeMinutes} min read
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
