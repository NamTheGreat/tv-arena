import { ImageResponse } from 'workers-og';
import {
  buildArenaOgHtml,
  formatFallbackTitle,
  isValidSlug,
  type ArenaSeriesRecord,
  type ArenaShareEnv,
} from '../../_shared/arenaShare';

type Env = ArenaShareEnv;

export const onRequest: PagesFunction<Env> = async (context) => {
  const { params, env } = context;
  const a = (params.a as string) || '';
  const b = (params.b as string) || '';

  const supabaseUrl = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const supabaseKey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '';

  let titleA = formatFallbackTitle(a);
  let titleB = formatFallbackTitle(b);
  let scoreA = 0;
  let scoreB = 0;

  if (supabaseUrl && supabaseKey && isValidSlug(a) && isValidSlug(b)) {
    try {
      const apiUrl = `${supabaseUrl}/rest/v1/series_leaderboard?slug=in.("${encodeURIComponent(a)}","${encodeURIComponent(b)}")&select=slug,title,current_7d_score`;
      const res = await fetch(apiUrl, {
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`,
          Accept: 'application/json',
        },
      });

      if (res.ok) {
        const rows = (await res.json()) as ArenaSeriesRecord[];
        const showA = rows.find((r) => r.slug === a);
        const showB = rows.find((r) => r.slug === b);
        if (showA) {
          titleA = showA.title;
          scoreA = Number(showA.current_7d_score) || 0;
        }
        if (showB) {
          titleB = showB.title;
          scoreB = Number(showB.current_7d_score) || 0;
        }
      }
    } catch {
      // Fallback gracefully
    }
  }

  const html = buildArenaOgHtml({ titleA, titleB, scoreA, scoreB });

  return new ImageResponse(html, {
    width: 1200,
    height: 630,
    headers: {
      'cache-control': 'public, max-age=3600, s-maxage=86400',
    },
  });
};
