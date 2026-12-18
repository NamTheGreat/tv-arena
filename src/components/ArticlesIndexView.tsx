import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { SeriesItem } from '../lib/supabase';
import { formatArticleDate, getAllArticles, resolveLinkedShows } from '../lib/articles';
import { useDocumentMeta } from '../lib/documentMeta';
import { formatMetricNumber } from '../lib/svgMath';

export function ArticlesIndexView({
  seriesList,
}: {
  seriesList: SeriesItem[];
}) {
  const articles = useMemo(() => getAllArticles(), []);
  const [query, setQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState('ALL');

  useDocumentMeta({
    title: 'TV Arena — Editorial & Telemetry Analysis',
    description: 'Deep-dive television audience analysis backed by live TV Arena Wikipedia and Reddit engagement telemetry.',
    canonicalPath: '/articles',
    ogType: 'website',
  });

  const allTags = useMemo(() => {
    const tags = new Set<string>();
    for (const article of articles) {
      for (const tag of article.tags) tags.add(tag);
    }
    return ['ALL', ...Array.from(tags).sort()];
  }, [articles]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return articles.filter((article) => {
      if (selectedTag !== 'ALL' && !article.tags.includes(selectedTag)) return false;
      if (!q) return true;
      return (
        article.title.toLowerCase().includes(q) ||
        article.summary.toLowerCase().includes(q) ||
        article.author.toLowerCase().includes(q) ||
        article.shows.some((s) => s.toLowerCase().includes(q)) ||
        article.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [articles, query, selectedTag]);

  return (
    <main className="w-full max-w-4xl rounded-3xl border border-stone-200 bg-white/95 p-5 shadow-card sm:p-8 text-left">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3 border-b border-stone-100 pb-5">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-stone-600">
            Editorial &amp; Signal Reports
          </p>
          <h1 className="mt-1 font-serif text-3xl sm:text-4xl font-medium text-arena-charcoal">
            TV Arena Editorial
          </h1>
          <p className="mt-1.5 text-sm text-stone-600">
            Long-form audience analysis paired directly with live show telemetry, sparklines, and contender matchups.
          </p>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <a
            href="/articles.xml"
            className="font-semibold text-arena-terracotta underline hover:text-arena-terracottaHover"
          >
            Editorial RSS
          </a>
          <span className="text-stone-300" aria-hidden="true">|</span>
          <a
            href="/movers.xml"
            className="font-semibold text-stone-600 underline hover:text-arena-charcoal"
          >
            Unified Feed
          </a>
        </div>
      </header>

      <div className="mb-6 space-y-3">
        <div>
          <label htmlFor="editorial-search" className="sr-only">
            Filter articles by topic, show, or author
          </label>
          <input
            id="editorial-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search articles, shows, or topics..."
            className="w-full rounded-2xl border border-stone-200 bg-[#FAF6F2] px-4 py-2.5 text-sm text-arena-charcoal placeholder-stone-400 focus:border-arena-terracotta focus:ring-0"
          />
        </div>

        {allTags.length > 1 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter articles by topic">
            {allTags.map((tag) => (
              <button
                key={tag}
                type="button"
                aria-pressed={selectedTag === tag}
                onClick={() => setSelectedTag(tag)}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                  selectedTag === tag
                    ? 'bg-arena-terracotta text-white shadow-sm'
                    : 'border border-stone-200 bg-white text-stone-600 hover:border-stone-300 hover:text-arena-charcoal'
                }`}
              >
                {tag === 'ALL' ? 'All Topics' : tag}
              </button>
            ))}
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-stone-200 bg-[#FAF6F2] p-8 text-center">
          <p className="font-serif text-xl text-arena-charcoal">No matching articles</p>
          <p className="mt-1 text-xs text-stone-600">
            Try clearing your search query or selecting a different topic tag.
          </p>
        </div>
      ) : (
        <ul className="space-y-4">
          {filtered.map((article) => {
            const linkedShows = resolveLinkedShows(article, seriesList);
            return (
              <li
                key={article.slug}
                className="rounded-2xl border border-[#EAE0D5] bg-[#FFFDF9] p-5 sm:p-6 transition-colors hover:border-arena-terracotta/60"
              >
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-stone-600">
                  <time dateTime={article.publishedAt}>{formatArticleDate(article.publishedAt)}</time>
                  <span aria-hidden="true">·</span>
                  <span>{article.author}</span>
                  <span aria-hidden="true">·</span>
                  <span>{article.readingTimeMinutes} min read</span>
                </div>

                <h2 className="mt-2 font-serif text-2xl font-medium text-arena-charcoal">
                  <Link
                    to={`/articles/${article.slug}`}
                    className="hover:text-arena-terracotta transition-colors"
                  >
                    {article.title}
                  </Link>
                </h2>

                <p className="mt-2 text-sm leading-relaxed text-stone-600">{article.summary}</p>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {linkedShows.length > 0
                      ? linkedShows.map((show) => (
                          <Link
                            key={show.id}
                            to={`/show/${show.slug}`}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[#EAE0D5] bg-[#FAF6F2] px-2.5 py-1 text-[11px] font-semibold text-arena-charcoal hover:border-arena-terracotta"
                          >
                            <span>{show.title}</span>
                            <span className="font-mono text-stone-600">
                              {formatMetricNumber(Number(show.buzz_score || 0))}
                            </span>
                          </Link>
                        ))
                      : article.shows.map((slug) => (
                          <Link
                            key={slug}
                            to={`/show/${slug}`}
                            className="inline-flex items-center rounded-full border border-[#EAE0D5] bg-[#FAF6F2] px-2.5 py-1 text-[11px] font-semibold text-stone-700 hover:border-arena-terracotta"
                          >
                            {slug}
                          </Link>
                        ))}
                  </div>

                  <Link
                    to={`/articles/${article.slug}`}
                    className="text-xs font-semibold text-arena-terracotta hover:underline"
                  >
                    Read Analysis →
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
