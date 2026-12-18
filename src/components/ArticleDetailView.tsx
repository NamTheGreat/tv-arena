import React, { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { SeriesItem } from '../lib/supabase';
import {
  formatArticleDate,
  getAllArticles,
  getArticleBySlug,
  resolveLinkedShows,
} from '../lib/articles';
import { parseMarkdownBlocks } from '../lib/markdown';
import { useDocumentMeta } from '../lib/documentMeta';
import { MarkdownArticleBody } from './MarkdownArticleBody';
import {
  EditorialArenaCard,
  EditorialShowSparklineCard,
} from './editorial/EmbeddedTelemetry';

export function ArticleDetailView({
  seriesList,
  telemetryLoading = false,
}: {
  seriesList: SeriesItem[];
  telemetryLoading?: boolean;
}) {
  const { slug } = useParams<{ slug: string }>();
  const article = useMemo(() => getArticleBySlug(slug), [slug]);
  const allArticles = useMemo(() => getAllArticles(), []);

  useDocumentMeta(
    article
      ? {
          title: `${article.title} — TV Arena Editorial`,
          description: article.summary,
          canonicalPath: `/articles/${article.slug}`,
          ogType: 'article',
          ogImagePath: `/og/articles/${article.slug}`,
          author: article.author,
          publishedAt: article.publishedAt,
        }
      : {
          title: 'Article Not Found — TV Arena Editorial',
          description: 'The requested TV Arena editorial article could not be found.',
          canonicalPath: slug ? `/articles/${slug}` : '/articles',
          ogType: 'website',
        }
  );

  const inlineEmbeds = useMemo(() => {
    if (!article) return { shows: new Set<string>(), hasArena: false };
    const blocks = parseMarkdownBlocks(article.body);
    const shows = new Set<string>();
    let hasArena = false;
    for (const block of blocks) {
      if (block.type !== 'embed') continue;
      if (block.kind === 'show' || block.kind === 'sparkline') {
        for (const s of block.slugs) shows.add(s);
      } else if (block.kind === 'arena') {
        hasArena = true;
      }
    }
    return { shows, hasArena };
  }, [article]);

  if (!article) {
    return (
      <main className="w-full max-w-lg mx-auto rounded-[28px] border border-[#EFEAE2]/90 bg-white/95 p-6 sm:p-10 shadow-card text-center my-6">
        <h1 className="font-serif text-2xl sm:text-3xl font-medium text-arena-charcoal">
          Article Not Found
        </h1>
        <p className="mt-2 text-xs sm:text-sm text-arena-muted">
          No editorial article matched the slug{' '}
          <code className="rounded bg-stone-100 px-1.5 py-0.5 text-stone-700">{slug}</code>.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <Link
            to="/articles"
            className="rounded-full bg-arena-terracotta px-5 py-2 text-xs font-semibold text-white shadow-pill hover:bg-arena-terracottaHover transition-colors"
          >
            Back to Editorial
          </Link>
        </div>
      </main>
    );
  }

  const linkedShows = resolveLinkedShows(article, seriesList);
  const unembeddedShowRefs = [
    ...article.shows.filter((s) => !inlineEmbeds.shows.has(s.toLowerCase())),
    ...article.showIds.filter((id) => {
      if (inlineEmbeds.shows.has(id.toLowerCase())) return false;
      const resolved = linkedShows.find((show) => show.id.toLowerCase() === id.toLowerCase());
      return !resolved || !inlineEmbeds.shows.has(resolved.slug.toLowerCase());
    }),
  ];

  const relatedArticles = allArticles
    .filter(
      (candidate) =>
        candidate.slug !== article.slug &&
        (candidate.shows.some((s) => article.shows.includes(s)) ||
          candidate.showIds.some((id) => article.showIds.includes(id)))
    )
    .slice(0, 2);

  return (
    <main className="w-full max-w-3xl mx-auto rounded-[28px] sm:rounded-[32px] border border-[#EFEAE2]/90 bg-white/95 p-5 sm:p-10 shadow-card my-2 text-left">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-4">
        <Link
          to="/articles"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-600 hover:text-arena-charcoal transition-colors"
        >
          <span>← All Editorial</span>
        </Link>
        <span className="text-[10.5px] uppercase font-semibold tracking-wider text-stone-600">
          Editorial Telemetry Brief
        </span>
      </div>

      <article>
        <header className="mb-7">
          {article.tags.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-1.5">
              {article.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full bg-[#FCF0EA] px-2.5 py-0.5 text-[11px] font-semibold text-arena-terracotta"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}

          <h1 className="font-serif text-3xl sm:text-4xl font-medium leading-tight text-arena-charcoal">
            {article.title}
          </h1>

          <p className="mt-3 text-base sm:text-lg leading-relaxed text-stone-600">
            {article.summary}
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-stone-600">
            <span className="font-semibold text-arena-charcoal">{article.author}</span>
            <span aria-hidden="true">·</span>
            <time dateTime={article.publishedAt}>{formatArticleDate(article.publishedAt)}</time>
            {article.updatedAt && (
              <>
                <span aria-hidden="true">·</span>
                <span>Updated {formatArticleDate(article.updatedAt)}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{article.readingTimeMinutes} min read</span>
          </div>

          {(article.shows.length > 0 || article.showIds.length > 0) && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-600">
                Linked Shows:
              </span>
              {linkedShows.length > 0
                ? linkedShows.map((show) => (
                    <Link
                      key={show.id}
                      to={`/show/${show.slug}`}
                      className="rounded-full border border-[#EAE0D5] bg-[#FAF6F2] px-3 py-1 text-xs font-semibold text-arena-charcoal hover:border-arena-terracotta transition-colors"
                    >
                      {show.title}
                    </Link>
                  ))
                : article.shows.length > 0
                  ? article.shows.map((showSlug) => (
                      <Link
                        key={showSlug}
                        to={`/show/${showSlug}`}
                        className="rounded-full border border-[#EAE0D5] bg-[#FAF6F2] px-3 py-1 text-xs font-semibold text-stone-700 hover:border-arena-terracotta transition-colors"
                      >
                        {showSlug}
                      </Link>
                    ))
                  : (
                    <span className="rounded-full border border-[#EAE0D5] bg-[#FAF6F2] px-3 py-1 text-xs font-medium text-stone-600">
                      {article.showIds.length} linked {article.showIds.length === 1 ? 'series' : 'series'}
                    </span>
                  )}
            </div>
          )}
        </header>

        <MarkdownArticleBody
          markdown={article.body}
          seriesList={seriesList}
          telemetryLoading={telemetryLoading}
        />

        {(unembeddedShowRefs.length > 0 || (article.battle && !inlineEmbeds.hasArena)) && (
          <section className="mt-8 border-t border-stone-100 pt-6" aria-label="Referenced show telemetry">
            <h2 className="font-serif text-xl font-medium text-arena-charcoal">
              Referenced Show Telemetry
            </h2>
            {unembeddedShowRefs.map((ref) => (
              <EditorialShowSparklineCard
                key={ref}
                slugOrId={ref}
                seriesList={seriesList}
                telemetryLoading={telemetryLoading}
              />
            ))}
            {article.battle && !inlineEmbeds.hasArena && (
              <EditorialArenaCard
                leftRef={article.battle[0]}
                rightRef={article.battle[1]}
                seriesList={seriesList}
                telemetryLoading={telemetryLoading}
              />
            )}
          </section>
        )}
      </article>

      {relatedArticles.length > 0 && (
        <section className="mt-8 border-t border-stone-100 pt-6" aria-label="More editorial analysis">
          <h2 className="mb-3 font-serif text-xl font-medium text-arena-charcoal">
            Continue Reading
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {relatedArticles.map((related) => (
              <li key={related.slug}>
                <Link
                  to={`/articles/${related.slug}`}
                  className="block h-full rounded-2xl border border-stone-200 bg-[#FAF6F2]/70 p-4 hover:border-arena-terracotta transition-colors"
                >
                  <span className="text-[11px] text-stone-600">
                    {formatArticleDate(related.publishedAt)}
                  </span>
                  <span className="mt-1 block font-serif text-lg font-medium text-arena-charcoal">
                    {related.title}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
