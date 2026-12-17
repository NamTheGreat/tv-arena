-- Personalized "For You" recommendations (#197).
-- Combines collaborative filtering (user_watchlist co-occurrence), genre/network affinity,
-- 30-day engagement trajectory correlation (series_daily_scores), and recent breakouts (series_breakouts).
-- Rollback: DROP FUNCTION IF EXISTS public.get_for_you_recommendations(INT);
--           DROP INDEX IF EXISTS user_watchlist_series_user_idx;

BEGIN;

SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';

CREATE INDEX IF NOT EXISTS user_watchlist_series_user_idx
  ON public.user_watchlist (series_id, user_id);

CREATE FUNCTION public.get_for_you_recommendations(p_limit INT DEFAULT 12)
RETURNS TABLE (
  series_id UUID,
  total_score NUMERIC,
  collaborative_score NUMERIC,
  affinity_score NUMERIC,
  trajectory_score NUMERIC,
  breakout_score NUMERIC,
  matched_genre TEXT,
  matched_network TEXT,
  reason_type TEXT,
  similar_to_series_id UUID
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_limit INT := LEAST(GREATEST(COALESCE(p_limit, 12), 1), 30);
  v_watchlist_count INT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT COUNT(*)::INT INTO v_watchlist_count
  FROM public.user_watchlist w
  WHERE w.user_id = v_uid;

  IF v_watchlist_count < 3 THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH anchor AS (
    SELECT COALESCE(
      MAX(t.recorded_date) FILTER (WHERE t.recorded_date <= (now() AT TIME ZONE 'UTC')::date),
      (now() AT TIME ZONE 'UTC')::date
    ) AS max_date
    FROM public.series_daily_telemetry t
  ),
  my_watchlist AS (
    SELECT w.series_id, w.created_at, s.genre_group, s.network_group
    FROM public.user_watchlist w
    JOIN public.series s ON s.id = w.series_id
    WHERE w.user_id = v_uid
  ),
  my_recent_watchlist AS (
    SELECT mw.series_id
    FROM my_watchlist mw
    ORDER BY mw.created_at DESC, mw.series_id ASC
    LIMIT 25
  ),
  my_avg_score AS (
    SELECT COALESCE(
      AVG(LN(1.0 + sl.current_7d_score)) FILTER (WHERE sl.current_7d_score > 0),
      0.0
    )::NUMERIC AS avg_log_score
    FROM my_watchlist mw
    JOIN public.series_leaderboard sl ON sl.id = mw.series_id
  ),
  genre_weights AS (
    SELECT mw.genre_group, (COUNT(*)::NUMERIC / v_watchlist_count::NUMERIC) AS share
    FROM my_watchlist mw
    GROUP BY mw.genre_group
  ),
  network_weights AS (
    SELECT mw.network_group, (COUNT(*)::NUMERIC / v_watchlist_count::NUMERIC) AS share
    FROM my_watchlist mw
    WHERE mw.network_group <> 'Other'
    GROUP BY mw.network_group
  ),
  peer_overlaps AS (
    SELECT
      pw.user_id,
      COUNT(DISTINCT pw.series_id)::NUMERIC AS overlap_count
    FROM public.user_watchlist pw
    JOIN my_watchlist mw ON mw.series_id = pw.series_id
    WHERE pw.user_id <> v_uid
    GROUP BY pw.user_id
  ),
  peer_sizes AS (
    SELECT
      po.user_id,
      po.overlap_count,
      (po.overlap_count / SQRT(v_watchlist_count::NUMERIC * COUNT(*)::NUMERIC)) AS similarity
    FROM peer_overlaps po
    JOIN public.user_watchlist pw ON pw.user_id = po.user_id
    GROUP BY po.user_id, po.overlap_count
  ),
  cf_candidates AS (
    SELECT
      pw.series_id,
      SUM(ps.similarity) AS raw_cf
    FROM peer_sizes ps
    JOIN public.user_watchlist pw ON pw.user_id = ps.user_id
    WHERE NOT EXISTS (SELECT 1 FROM my_watchlist mw WHERE mw.series_id = pw.series_id)
    GROUP BY pw.series_id
  ),
  cf_top_anchor AS (
    SELECT DISTINCT ON (pw.series_id)
      pw.series_id,
      mw_shared.series_id AS anchor_series_id
    FROM peer_sizes ps
    JOIN public.user_watchlist pw ON pw.user_id = ps.user_id
    JOIN public.user_watchlist pw_shared ON pw_shared.user_id = ps.user_id
    JOIN my_watchlist mw_shared ON mw_shared.series_id = pw_shared.series_id
    WHERE NOT EXISTS (SELECT 1 FROM my_watchlist mw WHERE mw.series_id = pw.series_id)
    GROUP BY pw.series_id, mw_shared.series_id
    ORDER BY pw.series_id, SUM(ps.similarity) DESC, mw_shared.series_id ASC
  ),
  recent_daily AS (
    SELECT
      d.series_id,
      d.recorded_date,
      d.daily_score::DOUBLE PRECISION AS daily_score
    FROM public.series_daily_scores d
    CROSS JOIN anchor a
    WHERE d.recorded_date > a.max_date - INTERVAL '30 days'
      AND d.recorded_date <= a.max_date
  ),
  traj_pairs AS (
    SELECT
      cand.series_id,
      watch.series_id AS watch_series_id,
      GREATEST(0.0::DOUBLE PRECISION, CORR(cand.daily_score, watch.daily_score)) AS pos_corr
    FROM recent_daily cand
    JOIN recent_daily watch
      ON watch.recorded_date = cand.recorded_date
      AND watch.series_id <> cand.series_id
    JOIN my_recent_watchlist mrw ON mrw.series_id = watch.series_id
    WHERE NOT EXISTS (SELECT 1 FROM my_watchlist mw WHERE mw.series_id = cand.series_id)
    GROUP BY cand.series_id, watch.series_id
    HAVING COUNT(*) >= 7
      AND STDDEV_SAMP(cand.daily_score) > 0
      AND STDDEV_SAMP(watch.daily_score) > 0
  ),
  traj_best AS (
    SELECT DISTINCT ON (tp.series_id)
      tp.series_id,
      tp.pos_corr::NUMERIC AS best_corr,
      tp.watch_series_id AS anchor_series_id
    FROM traj_pairs tp
    WHERE tp.pos_corr > 0
    ORDER BY tp.series_id, tp.pos_corr DESC, tp.watch_series_id ASC
  ),
  recent_breakouts AS (
    SELECT
      b.series_id,
      MAX(b.pct_over_baseline)::NUMERIC AS max_pct_over
    FROM public.series_breakouts b
    CROSS JOIN anchor a
    WHERE b.detected_date >= a.max_date - 6
      AND b.detected_date <= a.max_date
    GROUP BY b.series_id
  ),
  affinity_anchor AS (
    SELECT DISTINCT ON (sl.id)
      sl.id AS series_id,
      mw.series_id AS anchor_series_id
    FROM public.series_leaderboard sl
    JOIN my_watchlist mw
      ON mw.genre_group = sl.genre_group
      OR (sl.network_group <> 'Other' AND mw.network_group = sl.network_group)
    WHERE NOT EXISTS (SELECT 1 FROM my_watchlist mw2 WHERE mw2.series_id = sl.id)
    ORDER BY
      sl.id,
      (CASE WHEN mw.genre_group = sl.genre_group THEN 2 ELSE 0 END
       + CASE WHEN sl.network_group <> 'Other' AND mw.network_group = sl.network_group THEN 1 ELSE 0 END) DESC,
      mw.created_at DESC,
      mw.series_id ASC
  ),
  scored AS (
    SELECT
      sl.id AS series_id,
      sl.title,
      sl.current_7d_score,
      CASE WHEN gw.share IS NOT NULL THEN sl.genre_group ELSE NULL END AS matched_genre,
      CASE WHEN nw.share IS NOT NULL THEN sl.network_group ELSE NULL END AS matched_network,
      COALESCE(cf.raw_cf / (cf.raw_cf + 0.75), 0.0)::NUMERIC AS collab_s,
      LEAST(
        1.0,
        0.70 * COALESCE(gw.share, 0.0) + 0.30 * COALESCE(nw.share, 0.0)
      )::NUMERIC AS aff_s,
      (
        CASE
          WHEN tb.best_corr IS NOT NULL THEN
            0.75 * tb.best_corr + 0.25 * (
              CASE WHEN sl.current_7d_score > 0 AND mas.avg_log_score > 0 THEN
                1.0 - LEAST(1.0, ABS(LN(1.0 + sl.current_7d_score) - mas.avg_log_score) / GREATEST(mas.avg_log_score, 1.0))
              ELSE 0.0 END
            )
          WHEN sl.current_7d_score > 0 AND mas.avg_log_score > 0 THEN
            0.50 * (
              1.0 - LEAST(1.0, ABS(LN(1.0 + sl.current_7d_score) - mas.avg_log_score) / GREATEST(mas.avg_log_score, 1.0))
            )
          ELSE 0.0
        END
      )::NUMERIC AS traj_s,
      LEAST(
        1.0,
        CASE
          WHEN rb.max_pct_over IS NOT NULL THEN
            GREATEST(0.5, LEAST(1.0, 0.5 + GREATEST(0.0, rb.max_pct_over) / 400.0))
          WHEN sl.delta_pct IS NOT NULL AND sl.delta_pct > 0 THEN
            0.40 * LEAST(1.0, sl.delta_pct / 100.0)
          ELSE 0.0
        END
      )::NUMERIC AS brk_s,
      cf_a.anchor_series_id AS cf_anchor_id,
      tb.anchor_series_id AS traj_anchor_id,
      aa.anchor_series_id AS aff_anchor_id
    FROM public.series_leaderboard sl
    CROSS JOIN my_avg_score mas
    LEFT JOIN genre_weights gw ON gw.genre_group = sl.genre_group
    LEFT JOIN network_weights nw ON nw.network_group = sl.network_group
    LEFT JOIN cf_candidates cf ON cf.series_id = sl.id
    LEFT JOIN cf_top_anchor cf_a ON cf_a.series_id = sl.id
    LEFT JOIN traj_best tb ON tb.series_id = sl.id
    LEFT JOIN recent_breakouts rb ON rb.series_id = sl.id
    LEFT JOIN affinity_anchor aa ON aa.series_id = sl.id
    WHERE NOT EXISTS (SELECT 1 FROM my_watchlist mw WHERE mw.series_id = sl.id)
  )
  SELECT
    s.series_id,
    ROUND((0.40 * s.collab_s + 0.25 * s.aff_s + 0.20 * s.traj_s + 0.15 * s.brk_s)::NUMERIC, 4) AS total_score,
    ROUND(s.collab_s, 4) AS collaborative_score,
    ROUND(s.aff_s, 4) AS affinity_score,
    ROUND(s.traj_s, 4) AS trajectory_score,
    ROUND(s.brk_s, 4) AS breakout_score,
    s.matched_genre,
    s.matched_network,
    CASE
      WHEN (0.40 * s.collab_s) >= GREATEST(0.25 * s.aff_s, 0.20 * s.traj_s, 0.15 * s.brk_s) AND s.collab_s > 0 THEN 'collaborative'
      WHEN (0.20 * s.traj_s) >= GREATEST(0.25 * s.aff_s, 0.15 * s.brk_s) AND s.traj_s > 0 AND s.traj_anchor_id IS NOT NULL THEN 'trajectory'
      WHEN (0.15 * s.brk_s) >= (0.25 * s.aff_s) AND s.brk_s >= 0.5 THEN 'breakout'
      WHEN s.aff_s > 0 THEN 'affinity'
      WHEN s.brk_s > 0 THEN 'breakout'
      ELSE 'trajectory'
    END AS reason_type,
    CASE
      WHEN (0.40 * s.collab_s) >= GREATEST(0.25 * s.aff_s, 0.20 * s.traj_s, 0.15 * s.brk_s) AND s.collab_s > 0 THEN s.cf_anchor_id
      WHEN (0.20 * s.traj_s) >= GREATEST(0.25 * s.aff_s, 0.15 * s.brk_s) AND s.traj_s > 0 AND s.traj_anchor_id IS NOT NULL THEN s.traj_anchor_id
      ELSE s.aff_anchor_id
    END AS similar_to_series_id
  FROM scored s
  WHERE (s.current_7d_score > 0 OR s.collab_s > 0)
    AND (s.collab_s > 0 OR s.aff_s > 0 OR s.traj_s > 0 OR s.brk_s > 0)
  ORDER BY
    (0.40 * s.collab_s + 0.25 * s.aff_s + 0.20 * s.traj_s + 0.15 * s.brk_s) DESC,
    s.collab_s DESC,
    s.aff_s DESC,
    s.current_7d_score DESC,
    s.title ASC,
    s.series_id ASC
  LIMIT v_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.get_for_you_recommendations(INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_for_you_recommendations(INT) TO authenticated;

COMMIT;
