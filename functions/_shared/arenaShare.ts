export interface ArenaShareEnv {
  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_ANON_KEY?: string;
}

export interface ArenaSeriesRecord {
  slug: string;
  title: string;
  network?: string;
  current_7d_score?: number;
  delta_pct?: number;
}

const SLUG_PATTERN = /^[a-z0-9-]+$/i;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isValidSlug(value: string): boolean {
  return SLUG_PATTERN.test(value);
}

export function formatFallbackTitle(slug: string): string {
  return slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function buildArenaOgHtml({
  titleA,
  titleB,
  scoreA,
  scoreB,
}: {
  titleA: string;
  titleB: string;
  scoreA: number;
  scoreB: number;
}): string {
  const totalScore = scoreA + scoreB;
  const pctA = totalScore > 0 ? Math.round((scoreA / totalScore) * 100) : 50;
  const pctB = 100 - pctA;

  return `
    <div style="display: flex; flex-direction: column; width: 1200px; height: 630px; background-color: #faf6f0; padding: 48px 64px; font-family: sans-serif; justify-content: space-between; border: 12px solid #f4ede6;">
      <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #eae0d5; padding-bottom: 24px;">
        <div style="display: flex; align-items: center; gap: 12px;">
          <span style="display: flex; width: 16px; height: 16px; border-radius: 9999px; background-color: #c66a3d;"></span>
          <span style="font-size: 24px; font-weight: 800; letter-spacing: 0.15em; color: #231e1a; text-transform: uppercase;">TV ARENA</span>
        </div>
        <span style="font-size: 16px; font-weight: 600; letter-spacing: 0.08em; color: #65584f; text-transform: uppercase; background-color: #f4ede6; padding: 6px 16px; border-radius: 9999px;">
          7-Day Audience Engagement Battle
        </span>
      </div>

      <div style="display: flex; justify-content: space-between; align-items: center; margin: 32px 0;">
        <div style="display: flex; flex-direction: column; width: 440px; text-align: left;">
          <span style="font-size: 16px; font-weight: 700; color: #c66a3d; text-transform: uppercase; letter-spacing: 0.1em; margin-bottom: 8px;">BENCHMARK</span>
          <h1 style="font-size: 46px; font-weight: 700; color: #231e1a; margin: 0 0 12px 0; line-height: 1.1;">${escapeHtml(titleA)}</h1>
          <div style="display: flex; align-items: baseline; gap: 8px;">
            <span style="font-size: 38px; font-weight: 800; color: #c66a3d;">${scoreA > 0 ? scoreA.toLocaleString() : 'N/A'}</span>
            <span style="font-size: 16px; font-weight: 500; color: #65584f;">engagement</span>
          </div>
        </div>

        <div style="display: flex; align-items: center; justify-content: center; width: 76px; height: 76px; border-radius: 9999px; background-color: #231e1a; color: #faf6f0; font-size: 26px; font-weight: 800; border: 4px solid #eae0d5;">
          VS
        </div>

        <div style="display: flex; flex-direction: column; width: 440px; text-align: right; align-items: flex-end;">
          <span style="font-size: 16px; font-weight: 700; color: #5c828c; text-transform: uppercase; letter-spacing: 0.1em; margin-bottom: 8px;">CHALLENGER</span>
          <h1 style="font-size: 46px; font-weight: 700; color: #231e1a; margin: 0 0 12px 0; line-height: 1.1;">${escapeHtml(titleB)}</h1>
          <div style="display: flex; align-items: baseline; gap: 8px;">
            <span style="font-size: 38px; font-weight: 800; color: #5c828c;">${scoreB > 0 ? scoreB.toLocaleString() : 'N/A'}</span>
            <span style="font-size: 16px; font-weight: 500; color: #65584f;">engagement</span>
          </div>
        </div>
      </div>

      <div style="display: flex; flex-direction: column; gap: 8px;">
        <div style="display: flex; justify-content: space-between; font-size: 15px; font-weight: 700; color: #65584f;">
          <span style="color: #c66a3d;">${pctA}% Momentum</span>
          <span style="color: #5c828c;">${pctB}% Momentum</span>
        </div>
        <div style="display: flex; width: 100%; height: 20px; border-radius: 9999px; overflow: hidden; background-color: #eae0d5; border: 2px solid #eae0d5;">
          <div style="display: flex; width: ${pctA}%; height: 100%; background-color: #c66a3d;"></div>
          <div style="display: flex; width: ${pctB}%; height: 100%; background-color: #5c828c;"></div>
        </div>
      </div>

      <div style="display: flex; justify-content: space-between; align-items: center; border-top: 2px solid #eae0d5; padding-top: 16px; font-size: 14px; color: #65584f;">
        <span>tv-arena.com • Wikipedia &amp; Reddit verified signals</span>
        <span>Who commands greater buzz? Play now</span>
      </div>
    </div>
  `;
}
