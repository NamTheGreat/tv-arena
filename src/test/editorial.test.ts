import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  parseArticleEntries,
  parseArticleMarkdown,
} from '../lib/editorialFrontmatter.mjs';
import {
  parseInlines,
  parseMarkdownBlocks,
  sanitizeHref,
  sanitizeImageSrc,
} from '../lib/markdown';
import {
  buildArticleOgHtml,
  escapeHtml,
  isValidArticleSlug,
  resolveArticle,
} from '../../functions/_shared/articleShare';

const ogCards: string[] = [];
vi.mock('workers-og', () => ({
  ImageResponse: class MockImageResponse extends Response {
    constructor(html: string, init?: ResponseInit) {
      ogCards.push(html);
      super(html, init);
    }
  },
}));

describe('editorial frontmatter parser', () => {
  it('parses scalar, array, showIds, battle, and reading time fields', () => {
    const raw = `---
title: "Severance & Silo Study"
slug: "severance-silo-study"
summary: "Analyzing weekly engagement tails."
author: "Naman Kalia"
publishedAt: "2026-11-18"
updatedAt: "2026-11-20"
shows: ["severance", "silo"]
showIds:
  - "00000000-0000-4000-8000-000000000001"
battle: ["severance", "silo"]
tags: ["Sci-Fi", "Apple TV+"]
draft: false
---

First paragraph with analysis.
`;
    const article = parseArticleMarkdown(raw, '/content/articles/fallback.md');
    expect(article.slug).toBe('severance-silo-study');
    expect(article.shows).toEqual(['severance', 'silo']);
    expect(article.showIds).toEqual(['00000000-0000-4000-8000-000000000001']);
    expect(article.battle).toEqual(['severance', 'silo']);
    expect(article.tags).toEqual(['Sci-Fi', 'Apple TV+']);
    expect(article.readingTimeMinutes).toBe(1);
    expect(article.draft).toBe(false);
  });

  it('excludes drafts by default, sorts newest first, and rejects duplicate slugs', () => {
    const makeDoc = (slug: string, date: string, draft = false) => `---
title: "Title ${slug}"
slug: "${slug}"
summary: "Summary"
author: "Editor"
publishedAt: "${date}"
shows: ["severance"]
draft: ${draft}
---

Body content.
`;
    const parsed = parseArticleEntries([
      ['a.md', makeDoc('older-post', '2026-11-01')],
      ['b.md', makeDoc('draft-post', '2026-11-20', true)],
      ['c.md', makeDoc('newer-post', '2026-11-15')],
    ]);
    expect(parsed.map((a) => a.slug)).toEqual(['newer-post', 'older-post']);

    expect(() =>
      parseArticleEntries([
        ['a.md', makeDoc('same-slug', '2026-11-01')],
        ['b.md', makeDoc('same-slug', '2026-11-02')],
      ])
    ).toThrow(/Duplicate editorial slug/);
  });

  it('rejects invalid dates, slugs, and missing required fields', () => {
    expect(() =>
      parseArticleMarkdown(`---
title: "Bad Date"
slug: "bad-date"
summary: "Summary"
author: "Editor"
publishedAt: "2026-02-30"
---
Body`)
    ).toThrow(/publishedAt/);

    expect(() =>
      parseArticleMarkdown(`---
title: "Bad Slug"
slug: "../evil"
summary: "Summary"
author: "Editor"
publishedAt: "2026-11-10"
---
Body`)
    ).toThrow(/Invalid article slug/);
  });
});

describe('XSS-safe markdown parser & sanitizers', () => {
  it('allows only safe hrefs and relative raster image paths', () => {
    expect(sanitizeHref('/show/severance')).toEqual({ href: '/show/severance', external: false });
    expect(sanitizeHref('#section')).toEqual({ href: '#section', external: false });
    expect(sanitizeHref('https://tv-arena.pages.dev/movers')).toEqual({
      href: 'https://tv-arena.pages.dev/movers',
      external: true,
    });
    expect(sanitizeHref('javascript:alert(1)')).toBeNull();
    expect(sanitizeHref('JAVASCRIPT:alert(1)')).toBeNull();
    expect(sanitizeHref('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizeHref('vbscript:msgbox(1)')).toBeNull();
    expect(sanitizeHref('//evil.example.com/phish')).toBeNull();

    expect(sanitizeImageSrc('/assets/chart.png')).toBe('/assets/chart.png');
    expect(sanitizeImageSrc('https://evil.example.com/track.png')).toBeNull();
    expect(sanitizeImageSrc('data:image/svg+xml,<svg onload=alert(1)>')).toBeNull();
    expect(sanitizeImageSrc('//evil.example.com/x.png')).toBeNull();
  });

  it('strips dangerous links to plain text and preserves HTML tags only as literal text', () => {
    const inlines = parseInlines(
      'Click [bad](javascript:alert(1)) or [ok](/show/silo) and <script>alert(1)</script>'
    );
    expect(inlines.some((n) => n.type === 'link' && n.href.includes('javascript'))).toBe(false);
    expect(inlines.some((n) => n.type === 'link' && n.href === '/show/silo')).toBe(true);
    expect(inlines.some((n) => n.type === 'text' && n.value.includes('<script>alert(1)</script>'))).toBe(true);
  });

  it('parses block AST including directives, tables, lists, and code fences', () => {
    const blocks = parseMarkdownBlocks(`
## Section Title

> Quoted insight.

::show[severance]
::trajectory[severance,silo]
::arena[severance,silo]

- First
- Second

| Show | Signal |
| --- | --- |
| Severance | Wiki + Reddit |

\`\`\`ts
const x = 1;
\`\`\`
`);
    expect(blocks.map((b) => b.type)).toEqual([
      'heading',
      'blockquote',
      'embed',
      'embed',
      'embed',
      'list',
      'table',
      'code',
    ]);
  });
});

describe('editorial Cloudflare Pages Functions', () => {
  afterEach(() => {
    ogCards.length = 0;
    vi.restoreAllMocks();
  });

  const manifestPayload = {
    articles: [
      {
        slug: 'xss-check',
        title: 'Show <script>alert(1)</script> & Analysis',
        summary: 'Summary "quoted" <img src=x onerror=alert(1)> $& $\' $100',
        author: 'A & B <Editor>',
        publishedAt: '2026-11-18',
        shows: ['severance'],
        showIds: [],
        tags: ['Sci-Fi'],
        readingTimeMinutes: 3,
      },
      {
        slug: 'id-only-study',
        title: 'UUID Linked Study',
        summary: 'Uses showIds only.',
        author: 'Editor',
        publishedAt: '2026-11-19',
        shows: [],
        showIds: ['00000000-0000-4000-8000-000000000001'],
        tags: ['Drama'],
        readingTimeMinutes: 2,
      },
    ],
  };

  it('resolves manifest articles, escapes OG HTML, and handles invalid/missing slugs', async () => {
    const assets = {
      fetch: async (req: Request | string) => {
        const url = typeof req === 'string' ? req : req.url;
        if (url.endsWith('/articles.json')) {
          return new Response(JSON.stringify(manifestPayload), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('<html><head><title>App</title></head><body>SPA</body></html>', {
          status: 200,
          headers: { 'content-length': '61' },
        });
      },
    };

    expect(isValidArticleSlug('prestige-sci-fi')).toBe(true);
    expect(isValidArticleSlug('../etc/passwd')).toBe(false);
    expect(escapeHtml(`"a'&<>`)).toBe('&quot;a&#39;&amp;&lt;&gt;');

    const resolved = await resolveArticle('xss-check', assets, 'https://tv-arena.pages.dev/articles/xss-check');
    expect(resolved.kind).toBe('found');

    const ogHtml = buildArticleOgHtml(manifestPayload.articles[0]);
    expect(ogHtml).not.toContain('<script>alert(1)</script>');
    expect(ogHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(ogHtml).toContain('&lt;img src=x onerror=alert(1)&gt;');

    const articleFnPath = '../../functions/articles/[slug]';
    const ogArticleFnPath = '../../functions/og/articles/[slug]';
    const [{ onRequest: articleOnRequest }, { onRequest: ogArticleOnRequest }] = await Promise.all([
      import(/* @vite-ignore */ articleFnPath),
      import(/* @vite-ignore */ ogArticleFnPath),
    ]);

    const pageRes = await articleOnRequest({
      request: new Request('https://tv-arena.pages.dev/articles/xss-check'),
      params: { slug: 'xss-check' },
      env: { ASSETS: assets },
    } as any);
    expect(pageRes.status).toBe(200);
    expect(pageRes.headers.has('content-length')).toBe(false);
    const pageHtml = await pageRes.text();
    expect(pageHtml).toContain('<meta property="og:type" content="article" />');
    expect(pageHtml).toContain('https://tv-arena.pages.dev/og/articles/xss-check');
    expect(pageHtml).toContain('$&amp; $&#39; $100');
    expect(pageHtml.match(/<\/head>/g)).toHaveLength(1);
    expect(pageHtml).not.toContain('<script>alert(1)</script>');

    const idOnlyOg = buildArticleOgHtml(manifestPayload.articles[1]);
    expect(idOnlyOg).toContain('1 Featured Show');

    const notFoundRes = await articleOnRequest({
      request: new Request('https://tv-arena.pages.dev/articles/missing'),
      params: { slug: 'missing' },
      env: { ASSETS: assets },
    } as any);
    expect(notFoundRes.status).toBe(404);

    const ogRes = await ogArticleOnRequest({
      request: new Request('https://tv-arena.pages.dev/og/articles/xss-check'),
      params: { slug: 'xss-check' },
      env: { ASSETS: assets },
    } as any);
    expect(ogRes.status).toBe(200);
    expect(ogCards[0]).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});
