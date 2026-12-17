import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildArticlesFeed,
  buildMoversFeed,
  escapeXml,
  fetchRows,
  generate,
} from './generate-movers-feed.mjs';

const now = new Date('2026-11-04T12:00:00Z');
const articles = [
  {
    slug: 'severance-deep-dive',
    title: 'Severance & Silo: Why Mysteries Last',
    summary: 'Comparing <script> & telemetry tails across weeks.',
    author: 'TV Arena Editorial',
    publishedAt: '2026-11-03',
    shows: ['severance', 'silo'],
    draft: false,
  },
  {
    slug: 'hidden-draft',
    title: 'Unpublished Draft',
    summary: 'Should not appear in RSS',
    author: 'Editor',
    publishedAt: '2026-11-04',
    shows: ['severance'],
    draft: true,
  },
];

const feed = buildMoversFeed({
  siteUrl: 'https://example.test/',
  now,
  movers: [
    { period_start: '2026-10-26', series_id: 'old', slug: 'old-show', title: 'Old Week', delta_pct: 50, mover_rank: 1, faller_rank: 1, current_7d_score: 150, previous_7d_score: 100 },
    { period_start: '2026-11-02', series_id: 'a', slug: 'a-show', title: 'A & B', delta_pct: 20, mover_rank: 1, faller_rank: 2, current_7d_score: 120, previous_7d_score: 100 },
    { period_start: '2026-11-02', series_id: 'b', slug: 'b-show', title: 'B Show', delta_pct: -10, mover_rank: 2, faller_rank: 1, current_7d_score: 90, previous_7d_score: 100 },
    { period_start: '2026-11-02', series_id: 'c', slug: 'c-show', title: 'New Show', delta_pct: null, mover_rank: 3, faller_rank: 3, current_7d_score: 1, previous_7d_score: 0 },
  ],
  shows: [
    { id: 'a', slug: 'a-show', title: 'A & B' },
    { id: 'b', slug: 'b-show', title: 'B Show' },
  ],
  breakouts: [{ series_id: 'a', detected_date: '2026-11-03', signal: 'wiki', reason: 'Spike > baseline' }],
  articles,
});

assert.match(feed, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
assert.match(feed, /<rss version="2\.0"/);
assert.match(feed, /Riser: A &amp; B \(\+20\.0%\)/);
assert.match(feed, /Faller: B Show \(-10\.0%\)/);
assert.match(feed, /Breakout: A &amp; B/);
assert.match(feed, /Spike &gt; baseline/);
assert.match(feed, /Editorial: Severance &amp; Silo: Why Mysteries Last/);
assert.match(feed, /https:\/\/example\.test\/articles\/severance-deep-dive/);
assert.match(feed, /&lt;script&gt; &amp; telemetry tails/);
assert.match(feed, /<category>Editorial<\/category>/);
assert.doesNotMatch(feed, /Unpublished Draft/);
assert.doesNotMatch(feed, /New Show/);
assert.doesNotMatch(feed, /Old Week/);
assert.match(feed, /https:\/\/example\.test\/movers\.xml/);
assert.equal(escapeXml(`&<>"'`), '&amp;&lt;&gt;&quot;&apos;');

const articlesOnlyFeed = buildArticlesFeed({ articles, siteUrl: 'https://example.test/', now });
assert.match(articlesOnlyFeed, /https:\/\/example\.test\/articles\.xml/);
assert.match(articlesOnlyFeed, /Editorial: Severance &amp; Silo: Why Mysteries Last/);
assert.doesNotMatch(articlesOnlyFeed, /Unpublished Draft/);

// Verify generate() reads content/articles/*.md and writes both feeds cleanly
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rss-test-'));
try {
  fs.cpSync(path.join(process.cwd(), 'content'), path.join(tmpRoot, 'content'), { recursive: true });
  await generate({ rootDir: tmpRoot });
  const moversXml = fs.readFileSync(path.join(tmpRoot, 'public', 'movers.xml'), 'utf8');
  const articlesXml = fs.readFileSync(path.join(tmpRoot, 'public', 'articles.xml'), 'utf8');
  assert.match(moversXml, /prestige-sci-fi-sustained-engagement/);
  assert.match(articlesXml, /prestige-sci-fi-sustained-engagement/);
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

const originalFetch = global.fetch;
global.fetch = async () => ({ ok: false, status: 404 });
assert.deepEqual(await fetchRows('https://example.test', 'key', 'series_weekly_movers', 'select=*'), []);
global.fetch = originalFetch;
console.log('Movers & Editorial RSS generation tests passed.');
