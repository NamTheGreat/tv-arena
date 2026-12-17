export const ARTICLE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const ARTICLE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function deriveSlugFromPath(filePath) {
  const normalized = String(filePath ?? '').replace(/\\/g, '/');
  const filename = normalized.split('/').pop() || '';
  return filename.replace(/\.md$/i, '').trim().toLowerCase();
}

function stripQuotes(raw) {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed
      .slice(1, -1)
      .replace(/\\"/g, '"')
      .replace(/\\'/g, "'")
      .replace(/\\\\/g, '\\');
  }
  return trimmed;
}

function parseInlineArray(raw) {
  const inner = raw.slice(1, -1).trim();
  if (!inner) return [];
  const items = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote) {
      if (ch === '\\' && i + 1 < inner.length) {
        current += ch + inner[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ',') {
      const cleaned = stripQuotes(current);
      if (cleaned) items.push(cleaned);
      current = '';
      continue;
    }
    current += ch;
  }
  const trailing = stripQuotes(current);
  if (trailing) items.push(trailing);
  return items;
}

function parseScalar(raw) {
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return parseInlineArray(trimmed);
  }
  return stripQuotes(trimmed);
}

function parseFrontmatterLines(lines) {
  const data = {};
  let activeArrayKey = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    if (activeArrayKey && line.startsWith('-')) {
      const item = stripQuotes(line.slice(1));
      if (item) data[activeArrayKey].push(item);
      continue;
    }

    activeArrayKey = null;
    const colonIdx = rawLine.indexOf(':');
    if (colonIdx <= 0) {
      throw new Error(`Invalid frontmatter line: "${line}"`);
    }

    const key = rawLine.slice(0, colonIdx).trim();
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(key)) {
      throw new Error(`Invalid frontmatter key: "${key}"`);
    }

    const rawValue = rawLine.slice(colonIdx + 1).trim();
    if (!rawValue) {
      data[key] = [];
      activeArrayKey = key;
      continue;
    }

    data[key] = parseScalar(rawValue);
  }

  return data;
}

function normalizeStringList(value, fieldName) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new Error(`Frontmatter "${fieldName}" must be an array.`);
  }
  const seen = new Set();
  const out = [];
  for (const entry of value) {
    const clean = String(entry ?? '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function estimateReadingTimeMinutes(markdownBody) {
  const words = String(markdownBody ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}

export function parseArticleMarkdown(rawContent, filePath = '') {
  const text = String(rawContent ?? '');
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') {
    throw new Error(`Missing opening frontmatter delimiter in ${filePath || 'article'}`);
  }

  let closingIdx = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '---') {
      closingIdx = i;
      break;
    }
  }
  if (closingIdx === -1) {
    throw new Error(`Missing closing frontmatter delimiter in ${filePath || 'article'}`);
  }

  const rawMeta = parseFrontmatterLines(lines.slice(1, closingIdx));
  const body = lines.slice(closingIdx + 1).join('\n').trim();
  if (!body) {
    throw new Error(`Article body cannot be empty (${filePath || 'article'})`);
  }

  const title = typeof rawMeta.title === 'string' ? rawMeta.title.trim() : '';
  if (!title) {
    throw new Error(`Missing frontmatter "title" in ${filePath || 'article'}`);
  }

  const derivedSlug = filePath ? deriveSlugFromPath(filePath) : '';
  const slug = (typeof rawMeta.slug === 'string' && rawMeta.slug.trim() ? rawMeta.slug.trim() : derivedSlug).toLowerCase();
  if (!ARTICLE_SLUG_PATTERN.test(slug)) {
    throw new Error(`Invalid article slug "${slug}" in ${filePath || 'article'}`);
  }

  const summary = typeof rawMeta.summary === 'string' ? rawMeta.summary.trim() : '';
  if (!summary) {
    throw new Error(`Missing frontmatter "summary" in ${filePath || slug}`);
  }

  const author = typeof rawMeta.author === 'string' ? rawMeta.author.trim() : '';
  if (!author) {
    throw new Error(`Missing frontmatter "author" in ${filePath || slug}`);
  }

  const publishedAt = typeof rawMeta.publishedAt === 'string' ? rawMeta.publishedAt.trim() : '';
  if (!isValidIsoDate(publishedAt)) {
    throw new Error(`Invalid or missing frontmatter "publishedAt" in ${filePath || slug}`);
  }

  const updatedAt = rawMeta.updatedAt !== undefined ? String(rawMeta.updatedAt).trim() : undefined;
  if (updatedAt !== undefined && updatedAt !== '' && !isValidIsoDate(updatedAt)) {
    throw new Error(`Invalid frontmatter "updatedAt" in ${filePath || slug}`);
  }

  const shows = normalizeStringList(rawMeta.shows, 'shows').map((s) => s.toLowerCase());
  for (const showSlug of shows) {
    if (!ARTICLE_SLUG_PATTERN.test(showSlug)) {
      throw new Error(`Invalid show slug "${showSlug}" in ${filePath || slug}`);
    }
  }

  const showIds = normalizeStringList(rawMeta.showIds, 'showIds');
  for (const showId of showIds) {
    if (!ARTICLE_ID_PATTERN.test(showId)) {
      throw new Error(`Invalid show UUID "${showId}" in ${filePath || slug}`);
    }
  }

  let battle = null;
  if (rawMeta.battle !== undefined) {
    const battleList = normalizeStringList(rawMeta.battle, 'battle').map((s) => s.toLowerCase());
    if (battleList.length !== 2 || battleList[0] === battleList[1]) {
      throw new Error(`Frontmatter "battle" must contain two distinct show slugs in ${filePath || slug}`);
    }
    for (const s of battleList) {
      if (!ARTICLE_SLUG_PATTERN.test(s)) {
        throw new Error(`Invalid battle slug "${s}" in ${filePath || slug}`);
      }
    }
    battle = [battleList[0], battleList[1]];
  }

  const tags = normalizeStringList(rawMeta.tags, 'tags');
  const draft = rawMeta.draft === true;

  return {
    slug,
    title,
    summary,
    author,
    publishedAt,
    ...(updatedAt ? { updatedAt } : {}),
    shows,
    showIds,
    ...(battle ? { battle } : {}),
    tags,
    draft,
    readingTimeMinutes: estimateReadingTimeMinutes(body),
    body,
  };
}

export function extractArticleMetadata(article) {
  return {
    slug: article.slug,
    title: article.title,
    summary: article.summary,
    author: article.author,
    publishedAt: article.publishedAt,
    ...(article.updatedAt ? { updatedAt: article.updatedAt } : {}),
    shows: article.shows,
    showIds: article.showIds,
    ...(article.battle ? { battle: article.battle } : {}),
    tags: article.tags,
    readingTimeMinutes: article.readingTimeMinutes,
  };
}

export function sortArticlesNewestFirst(articles) {
  return [...articles].sort(
    (a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.title.localeCompare(b.title)
  );
}

export function parseArticleEntries(entries, { includeDrafts = false } = {}) {
  const seenSlugs = new Set();
  const parsed = [];

  for (const [filePath, rawContent] of entries) {
    const article = parseArticleMarkdown(rawContent, filePath);
    if (seenSlugs.has(article.slug)) {
      throw new Error(`Duplicate editorial slug "${article.slug}"`);
    }
    seenSlugs.add(article.slug);
    if (includeDrafts || !article.draft) {
      parsed.push(article);
    }
  }

  return sortArticlesNewestFirst(parsed);
}
