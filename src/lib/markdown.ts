export type InlineNode =
  | { type: 'text'; value: string }
  | { type: 'code'; value: string }
  | { type: 'strong'; children: InlineNode[] }
  | { type: 'em'; children: InlineNode[] }
  | { type: 'link'; href: string; label: InlineNode[]; external: boolean }
  | { type: 'image'; src: string; alt: string };

export type TelemetryEmbedKind = 'show' | 'sparkline' | 'trajectory' | 'arena';

export type MarkdownBlock =
  | { type: 'heading'; level: 2 | 3 | 4; inlines: InlineNode[] }
  | { type: 'paragraph'; inlines: InlineNode[] }
  | { type: 'list'; ordered: boolean; items: InlineNode[][] }
  | { type: 'blockquote'; paragraphs: InlineNode[][] }
  | { type: 'code'; lang: string; code: string }
  | { type: 'table'; headers: InlineNode[][]; rows: InlineNode[][][] }
  | { type: 'hr' }
  | { type: 'image'; src: string; alt: string }
  | { type: 'embed'; kind: TelemetryEmbedKind; slugs: string[] };

const SAFE_IMAGE_PATH = /^\/(?!\/)[a-zA-Z0-9/_.-]+\.(?:png|jpe?g|webp|avif|gif)$/i;
const DIRECTIVE_SLUGS = /^[a-z0-9-]+(?:\s*,\s*[a-z0-9-]+)*$/i;

/**
 * Allows only safe HTTP(S), mailto, same-origin `/` paths (not `//`), or `#` anchors.
 * Blocks `javascript:`, `data:`, `vbscript:`, and control characters.
 */
export function sanitizeHref(rawHref: string): { href: string; external: boolean } | null {
  const cleaned = String(rawHref ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!cleaned) return null;

  if (cleaned.startsWith('#')) {
    return { href: cleaned, external: false };
  }
  if (cleaned.startsWith('/') && !cleaned.startsWith('//')) {
    return { href: cleaned, external: false };
  }
  if (cleaned.startsWith('//')) {
    return null;
  }

  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return { href: parsed.toString(), external: true };
    }
    if (parsed.protocol === 'mailto:') {
      return { href: parsed.toString(), external: true };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * CSP `img-src 'self' data: blob:` blocks third-party image origins, and SVG data URLs
 * can embed scripts. Restrict Markdown images to local raster asset paths.
 */
export function sanitizeImageSrc(rawSrc: string): string | null {
  const cleaned = String(rawSrc ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
  return SAFE_IMAGE_PATH.test(cleaned) ? cleaned : null;
}

function findUnescapedDelimiter(text: string, delimiter: string, fromIndex: number): number {
  let idx = fromIndex;
  while (idx < text.length) {
    if (text[idx] === '\\') {
      idx += 2;
      continue;
    }
    if (text.startsWith(delimiter, idx)) {
      return idx;
    }
    idx += 1;
  }
  return -1;
}

function parseLinkTargetEnd(text: string, openParenIdx: number): number {
  let depth = 0;
  for (let i = openParenIdx + 1; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      if (depth === 0) return i;
      depth -= 1;
    } else if (ch === '\n' || ch === '\r') {
      return -1;
    }
  }
  return -1;
}

function pushText(nodes: InlineNode[], value: string) {
  if (!value) return;
  const last = nodes[nodes.length - 1];
  if (last && last.type === 'text') {
    last.value += value;
  } else {
    nodes.push({ type: 'text', value });
  }
}

/** Single-pass linear inline scanner that avoids backtracking regexes and HTML parsing. */
export function parseInlines(input: string, depth = 0): InlineNode[] {
  const text = String(input ?? '');
  const len = text.length;
  const nodes: InlineNode[] = [];
  let i = 0;
  let plainStart = -1;

  const flushPlain = (endIdx: number) => {
    if (plainStart !== -1) {
      pushText(nodes, text.slice(plainStart, endIdx));
      plainStart = -1;
    }
  };

  while (i < len) {
    const ch = text[i];

    if (ch === '\\' && i + 1 < len) {
      flushPlain(i);
      pushText(nodes, text[i + 1]);
      i += 2;
      continue;
    }

    if (ch === '`') {
      const end = text.indexOf('`', i + 1);
      if (end !== -1) {
        flushPlain(i);
        nodes.push({ type: 'code', value: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    if (depth < 4 && ((ch === '*' && text[i + 1] === '*') || (ch === '_' && text[i + 1] === '_'))) {
      const marker = ch === '*' ? '**' : '__';
      const end = findUnescapedDelimiter(text, marker, i + 2);
      if (end > i + 2) {
        flushPlain(i);
        nodes.push({ type: 'strong', children: parseInlines(text.slice(i + 2, end), depth + 1) });
        i = end + 2;
        continue;
      }
    }

    if (depth < 4 && (ch === '*' || ch === '_') && text[i + 1] !== ch) {
      const end = findUnescapedDelimiter(text, ch, i + 1);
      if (end > i + 1) {
        flushPlain(i);
        nodes.push({ type: 'em', children: parseInlines(text.slice(i + 1, end), depth + 1) });
        i = end + 1;
        continue;
      }
    }

    if (ch === '!' && text[i + 1] === '[') {
      const closeBracket = findUnescapedDelimiter(text, ']', i + 2);
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const closeParen = parseLinkTargetEnd(text, closeBracket + 1);
        if (closeParen !== -1) {
          flushPlain(i);
          const alt = text.slice(i + 2, closeBracket).trim();
          const rawSrc = text.slice(closeBracket + 2, closeParen).trim();
          const safeSrc = sanitizeImageSrc(rawSrc);
          if (safeSrc) {
            nodes.push({ type: 'image', src: safeSrc, alt });
          } else {
            pushText(nodes, alt || rawSrc);
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    if (depth < 4 && ch === '[') {
      const closeBracket = findUnescapedDelimiter(text, ']', i + 1);
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const closeParen = parseLinkTargetEnd(text, closeBracket + 1);
        if (closeParen !== -1) {
          flushPlain(i);
          const labelText = text.slice(i + 1, closeBracket);
          const rawHref = text.slice(closeBracket + 2, closeParen);
          const safe = sanitizeHref(rawHref);
          const label = parseInlines(labelText, depth + 1);
          if (safe) {
            nodes.push({ type: 'link', href: safe.href, label, external: safe.external });
          } else {
            for (const child of label) nodes.push(child);
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    if (plainStart === -1) plainStart = i;
    i += 1;
  }

  flushPlain(len);
  return nodes;
}

function parseDirectiveLine(trimmed: string): MarkdownBlock | null {
  if (!trimmed.startsWith('::') || !trimmed.endsWith(']')) return null;
  const openIdx = trimmed.indexOf('[');
  if (openIdx <= 2) return null;

  const kind = trimmed.slice(2, openIdx).toLowerCase();
  if (kind !== 'show' && kind !== 'sparkline' && kind !== 'trajectory' && kind !== 'arena') {
    return null;
  }

  const inner = trimmed.slice(openIdx + 1, -1).trim();
  if (!DIRECTIVE_SLUGS.test(inner)) return null;

  const slugs = [...new Set(inner.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))];
  if (slugs.length === 0) return null;

  return { type: 'embed', kind, slugs };
}

function parseHeadingLine(trimmed: string): { level: 2 | 3 | 4; text: string } | null {
  let hashes = 0;
  while (hashes < trimmed.length && hashes < 6 && trimmed[hashes] === '#') {
    hashes += 1;
  }
  if (hashes === 0 || trimmed[hashes] !== ' ') return null;
  const headingText = trimmed.slice(hashes + 1).trim();
  if (!headingText) return null;
  const level: 2 | 3 | 4 = hashes <= 2 ? 2 : hashes === 3 ? 3 : 4;
  return { level, text: headingText };
}

function extractOrderedListItem(trimmed: string): string | null {
  let idx = 0;
  while (idx < trimmed.length && trimmed[idx] >= '0' && trimmed[idx] <= '9') idx += 1;
  if (idx === 0 || trimmed[idx] !== '.' || trimmed[idx + 1] !== ' ') return null;
  return trimmed.slice(idx + 2).trim();
}

function extractUnorderedListItem(trimmed: string): string | null {
  if ((trimmed.startsWith('- ') || trimmed.startsWith('* ')) && trimmed.length > 2) {
    return trimmed.slice(2).trim();
  }
  return null;
}

function collectListItems(
  lines: string[],
  startIndex: number,
  extractor: (trimmed: string) => string | null
): { items: InlineNode[][]; nextIndex: number } {
  const items: InlineNode[][] = [];
  let i = startIndex;
  while (i < lines.length) {
    const itemText = extractor(lines[i].trim());
    if (itemText === null) break;
    items.push(parseInlines(itemText));
    i += 1;
  }
  return { items, nextIndex: i };
}

function isHorizontalRule(trimmed: string): boolean {
  if (trimmed.length < 3) return false;
  const ch = trimmed[0];
  if (ch !== '-' && ch !== '*' && ch !== '_') return false;
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] !== ch && trimmed[i] !== ' ') return false;
  }
  return true;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const cells = splitTableRow(line);
  if (cells.length === 0) return false;
  return cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function isBlockStarter(trimmed: string): boolean {
  return (
    !trimmed ||
    trimmed.startsWith('```') ||
    trimmed.startsWith('>') ||
    isHorizontalRule(trimmed) ||
    parseHeadingLine(trimmed) !== null ||
    parseDirectiveLine(trimmed) !== null ||
    extractUnorderedListItem(trimmed) !== null ||
    extractOrderedListItem(trimmed) !== null
  );
}

/** Parses Markdown body text into a typed block AST without HTML passthrough. */
export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = String(markdown ?? '').split(/\r?\n/);
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    const directive = parseDirectiveLine(trimmed);
    if (directive) {
      blocks.push(directive);
      i += 1;
      continue;
    }

    const heading = parseHeadingLine(trimmed);
    if (heading) {
      blocks.push({ type: 'heading', level: heading.level, inlines: parseInlines(heading.text) });
      i += 1;
      continue;
    }

    if (isHorizontalRule(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const paragraphs = quoteLines
        .join('\n')
        .split(/\n{2,}/)
        .map((chunk) => chunk.replace(/\n+/g, ' ').trim())
        .filter(Boolean)
        .map((chunk) => parseInlines(chunk));
      if (paragraphs.length > 0) {
        blocks.push({ type: 'blockquote', paragraphs });
      }
      continue;
    }

    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(trimmed).map((cell) => parseInlines(cell));
      i += 2;
      const rows: InlineNode[][][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]).map((cell) => parseInlines(cell)));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    if (extractUnorderedListItem(trimmed) !== null) {
      const collected = collectListItems(lines, i, extractUnorderedListItem);
      blocks.push({ type: 'list', ordered: false, items: collected.items });
      i = collected.nextIndex;
      continue;
    }

    if (extractOrderedListItem(trimmed) !== null) {
      const collected = collectListItems(lines, i, extractOrderedListItem);
      blocks.push({ type: 'list', ordered: true, items: collected.items });
      i = collected.nextIndex;
      continue;
    }

    // Standalone image paragraph check
    if (trimmed.startsWith('![') && trimmed.endsWith(')')) {
      const inlines = parseInlines(trimmed);
      if (inlines.length === 1 && inlines[0].type === 'image') {
        blocks.push({ type: 'image', src: inlines[0].src, alt: inlines[0].alt });
        i += 1;
        continue;
      }
    }

    const paragraphLines: string[] = [trimmed];
    i += 1;
    while (i < lines.length) {
      const nextTrimmed = lines[i].trim();
      if (isBlockStarter(nextTrimmed)) break;
      paragraphLines.push(nextTrimmed);
      i += 1;
    }
    blocks.push({ type: 'paragraph', inlines: parseInlines(paragraphLines.join(' ')) });
  }

  return blocks;
}
