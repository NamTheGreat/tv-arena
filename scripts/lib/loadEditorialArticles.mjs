import fs from 'node:fs';
import path from 'node:path';
import { parseArticleEntries } from '../../src/lib/editorialFrontmatter.mjs';

export function loadEditorialArticles({
  articlesDir = path.join(process.cwd(), 'content', 'articles'),
  includeDrafts = false,
} = {}) {
  if (!fs.existsSync(articlesDir)) return [];
  const entries = fs
    .readdirSync(articlesDir)
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => {
      const fullPath = path.join(articlesDir, name);
      return [fullPath, fs.readFileSync(fullPath, 'utf8')];
    });
  return parseArticleEntries(entries, { includeDrafts });
}
