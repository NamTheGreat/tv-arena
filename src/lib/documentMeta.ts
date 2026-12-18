import { useEffect } from 'react';

export interface DocumentMetaOptions {
  title: string;
  description: string;
  canonicalPath: string;
  ogType?: 'website' | 'article';
  ogImagePath?: string;
  author?: string;
  publishedAt?: string;
}

function upsertMetaTag(
  attr: 'name' | 'property',
  key: string,
  content: string
): () => void {
  const selector = `meta[${attr}="${key}"]`;
  const existing = document.head.querySelector<HTMLMetaElement>(selector);
  if (existing) {
    const previous = existing.getAttribute('content');
    existing.setAttribute('content', content);
    return () => {
      if (previous === null) existing.removeAttribute('content');
      else existing.setAttribute('content', previous);
    };
  }
  const el = document.createElement('meta');
  el.setAttribute(attr, key);
  el.setAttribute('content', content);
  document.head.appendChild(el);
  return () => {
    el.remove();
  };
}

/** Updates document title and Open Graph / Twitter metadata safely via DOM attributes. */
export function useDocumentMeta({
  title,
  description,
  canonicalPath,
  ogType = 'website',
  ogImagePath,
  author,
  publishedAt,
}: DocumentMetaOptions) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = title;

    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://tv-arena.pages.dev';
    const canonicalUrl = new URL(canonicalPath, origin).toString();
    const cleanups: Array<() => void> = [
      upsertMetaTag('name', 'description', description),
      upsertMetaTag('property', 'og:type', ogType),
      upsertMetaTag('property', 'og:title', title),
      upsertMetaTag('property', 'og:description', description),
      upsertMetaTag('property', 'og:url', canonicalUrl),
      upsertMetaTag('name', 'twitter:title', title),
      upsertMetaTag('name', 'twitter:description', description),
    ];

    if (ogImagePath) {
      const imageUrl = new URL(ogImagePath, origin).toString();
      cleanups.push(
        upsertMetaTag('property', 'og:image', imageUrl),
        upsertMetaTag('name', 'twitter:image', imageUrl)
      );
    }
    if (author) {
      cleanups.push(upsertMetaTag('name', 'author', author));
    }
    if (publishedAt) {
      cleanups.push(upsertMetaTag('property', 'article:published_time', publishedAt));
    }

    return () => {
      document.title = previousTitle;
      for (const cleanup of cleanups.reverse()) cleanup();
    };
  }, [title, description, canonicalPath, ogType, ogImagePath, author, publishedAt]);
}
