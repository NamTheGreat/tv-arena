import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { SeriesItem } from '../lib/supabase';
import { parseMarkdownBlocks, type InlineNode, type MarkdownBlock } from '../lib/markdown';
import {
  EditorialArenaCard,
  EditorialShowSparklineCard,
  EditorialTrajectoryCard,
} from './editorial/EmbeddedTelemetry';

function renderInlines(nodes: InlineNode[], keyPrefix: string): React.ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (node.type) {
      case 'text':
        return <React.Fragment key={key}>{node.value}</React.Fragment>;
      case 'code':
        return (
          <code
            key={key}
            className="rounded bg-[#F3EFE9] px-1.5 py-0.5 text-[0.875em] font-mono text-arena-charcoal"
          >
            {node.value}
          </code>
        );
      case 'strong':
        return (
          <strong key={key} className="font-semibold text-arena-charcoal">
            {renderInlines(node.children, key)}
          </strong>
        );
      case 'em':
        return (
          <em key={key} className="italic">
            {renderInlines(node.children, key)}
          </em>
        );
      case 'image':
        return (
          <img
            key={key}
            src={node.src}
            alt={node.alt}
            loading="lazy"
            className="my-2 max-w-full rounded-xl border border-arena-border"
          />
        );
      case 'link':
        if (node.external) {
          return (
            <a
              key={key}
              href={node.href}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-arena-terracotta underline decoration-arena-terracotta/50 underline-offset-2 hover:text-arena-terracottaHover"
            >
              {renderInlines(node.label, key)}
            </a>
          );
        }
        return (
          <Link
            key={key}
            to={node.href}
            className="font-medium text-arena-terracotta underline decoration-arena-terracotta/50 underline-offset-2 hover:text-arena-terracottaHover"
          >
            {renderInlines(node.label, key)}
          </Link>
        );
    }
  });
}

function renderBlock(
  block: MarkdownBlock,
  index: number,
  seriesList: SeriesItem[],
  telemetryLoading: boolean
): React.ReactNode {
  const key = `block-${index}`;
  switch (block.type) {
    case 'heading': {
      const Tag = (`h${block.level}` as 'h2' | 'h3' | 'h4');
      const classes =
        block.level === 2
          ? 'mt-8 mb-3 font-serif text-2xl sm:text-3xl font-medium text-arena-charcoal'
          : block.level === 3
          ? 'mt-6 mb-2 font-serif text-xl font-medium text-arena-charcoal'
          : 'mt-5 mb-2 font-serif text-lg font-medium text-arena-charcoal';
      return <Tag key={key} className={classes}>{renderInlines(block.inlines, key)}</Tag>;
    }
    case 'paragraph':
      return (
        <p key={key} className="my-4 text-[15px] sm:text-base leading-relaxed text-stone-700">
          {renderInlines(block.inlines, key)}
        </p>
      );
    case 'list': {
      const ListTag = block.ordered ? 'ol' : 'ul';
      return (
        <ListTag
          key={key}
          className={`my-4 space-y-2 pl-6 text-[15px] sm:text-base leading-relaxed text-stone-700 ${
            block.ordered ? 'list-decimal' : 'list-disc'
          }`}
        >
          {block.items.map((item, itemIdx) => (
            <li key={`${key}-${itemIdx}`}>{renderInlines(item, `${key}-${itemIdx}`)}</li>
          ))}
        </ListTag>
      );
    }
    case 'blockquote':
      return (
        <blockquote
          key={key}
          className="my-5 rounded-r-2xl border-l-4 border-arena-terracotta bg-[#FAF6F2] px-4 py-3 text-sm sm:text-base italic text-stone-700"
        >
          {block.paragraphs.map((para, pIdx) => (
            <p key={`${key}-${pIdx}`} className={pIdx > 0 ? 'mt-2' : undefined}>
              {renderInlines(para, `${key}-${pIdx}`)}
            </p>
          ))}
        </blockquote>
      );
    case 'code':
      return (
        <pre
          key={key}
          className="my-5 overflow-x-auto rounded-2xl border border-arena-border bg-[#211E1C] p-4 text-xs sm:text-sm text-[#FAF6F0]"
        >
          {block.lang && (
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
              {block.lang}
            </div>
          )}
          <code>{block.code}</code>
        </pre>
      );
    case 'table':
      return (
        <div key={key} className="my-5 overflow-x-auto rounded-2xl border border-arena-border">
          <table className="min-w-full divide-y divide-stone-200 text-left text-xs sm:text-sm">
            <thead className="bg-[#FAF6F2]">
              <tr>
                {block.headers.map((header, hIdx) => (
                  <th key={`${key}-h-${hIdx}`} className="px-3.5 py-2.5 font-semibold text-arena-charcoal">
                    {renderInlines(header, `${key}-h-${hIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 bg-white">
              {block.rows.map((row, rIdx) => (
                <tr key={`${key}-r-${rIdx}`}>
                  {row.map((cell, cIdx) => (
                    <td key={`${key}-r-${rIdx}-c-${cIdx}`} className="px-3.5 py-2.5 text-stone-700">
                      {renderInlines(cell, `${key}-r-${rIdx}-c-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'hr':
      return <hr key={key} className="my-7 border-arena-border" />;
    case 'image':
      return (
        <figure key={key} className="my-6">
          <img
            src={block.src}
            alt={block.alt}
            loading="lazy"
            className="w-full rounded-2xl border border-arena-border"
          />
          {block.alt && (
            <figcaption className="mt-2 text-center text-xs text-stone-600">{block.alt}</figcaption>
          )}
        </figure>
      );
    case 'embed':
      if (block.kind === 'show' || block.kind === 'sparkline') {
        return (
          <React.Fragment key={key}>
            {block.slugs.map((slugOrId, slugIdx) => (
              <EditorialShowSparklineCard
                key={`${key}-show-${slugIdx}-${slugOrId}`}
                slugOrId={slugOrId}
                seriesList={seriesList}
                telemetryLoading={telemetryLoading}
              />
            ))}
          </React.Fragment>
        );
      }
      if (block.kind === 'trajectory') {
        return (
          <EditorialTrajectoryCard
            key={key}
            slugs={block.slugs}
            seriesList={seriesList}
            telemetryLoading={telemetryLoading}
          />
        );
      }
      if (block.kind === 'arena' && block.slugs.length >= 2) {
        return (
          <EditorialArenaCard
            key={key}
            leftRef={block.slugs[0]}
            rightRef={block.slugs[1]}
            seriesList={seriesList}
            telemetryLoading={telemetryLoading}
          />
        );
      }
      return null;
  }
}

export function MarkdownArticleBody({
  markdown,
  seriesList,
  telemetryLoading = false,
}: {
  markdown: string;
  seriesList: SeriesItem[];
  telemetryLoading?: boolean;
}) {
  const blocks = useMemo(() => parseMarkdownBlocks(markdown), [markdown]);
  return (
    <div data-testid="editorial-article-body" className="min-w-0 break-words">
      {blocks.map((block, index) => renderBlock(block, index, seriesList, telemetryLoading))}
    </div>
  );
}
