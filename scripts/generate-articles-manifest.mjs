import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractArticleMetadata } from '../src/lib/editorialFrontmatter.mjs';
import { loadEditorialArticles } from './lib/loadEditorialArticles.mjs';

export function buildArticlesManifest({ articles = [], generatedAt = new Date().toISOString() } = {}) {
  return {
    generated_at: generatedAt,
    articles: articles.filter((a) => !a.draft).map(extractArticleMetadata),
  };
}

export function generate({ rootDir = process.cwd() } = {}) {
  const articlesDir = path.join(rootDir, 'content', 'articles');
  const articles = loadEditorialArticles({ articlesDir, includeDrafts: false });
  const manifest = buildArticlesManifest({ articles });
  const destination = path.join(rootDir, 'public', 'articles.json');
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`Generated public editorial manifest for ${manifest.articles.length} article(s).`);
  return manifest;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  generate();
}
