import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadEditorialArticles } from './lib/loadEditorialArticles.mjs';
import { generate } from './generate-articles-manifest.mjs';

const articles = loadEditorialArticles({ includeDrafts: false });
assert.ok(articles.length >= 2, 'expected at least 2 published editorial articles in content/articles/');

for (const article of articles) {
  assert.ok(article.title.length > 0, `expected non-empty title for ${article.slug}`);
  assert.ok(article.summary.length > 0, `expected non-empty summary for ${article.slug}`);
  assert.ok(article.author.length > 0, `expected non-empty author for ${article.slug}`);
  assert.ok(article.shows.length > 0 || article.showIds.length > 0, `expected linked shows for ${article.slug}`);
  assert.ok(article.body.length > 40, `expected substantive body for ${article.slug}`);
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'editorial-manifest-'));
try {
  fs.cpSync(path.join(process.cwd(), 'content'), path.join(tmpRoot, 'content'), { recursive: true });
  const manifest = generate({ rootDir: tmpRoot });
  const written = JSON.parse(fs.readFileSync(path.join(tmpRoot, 'public', 'articles.json'), 'utf8'));
  assert.equal(written.articles.length, articles.length);
  assert.equal(written.articles[0].slug, manifest.articles[0].slug);
  assert.equal('body' in written.articles[0], false, 'manifest should omit markdown body payload');
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

console.log(`Editorial validation and manifest generation passed (${articles.length} articles).`);
