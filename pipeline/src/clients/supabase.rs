use anyhow::{bail, Context, Result};
use chrono::Utc;
use serde_json::json;

use crate::config::Config;
use crate::models::{DeckCandidate, SeedSeriesPayload, SeriesRow};

pub fn fetch_deck_candidates(client: &ureq::Agent, config: &Config) -> Result<Vec<DeckCandidate>> {
    let url = format!(
        "{}/rest/v1/series_deck_candidates?select=id,current_7d_score,telemetry_days&order=current_7d_score.asc&limit=1000",
        config.supabase_url
    );
    client
        .get(&url)
        .set("apikey", &config.supabase_key)
        .set("Authorization", &format!("Bearer {}", config.supabase_key))
        .call()?
        .into_json()
        .context("Failed to parse daily deck candidates from Supabase")
}

pub fn fetch_series(client: &ureq::Agent, config: &Config) -> Result<Vec<SeriesRow>> {
    let list_url = format!(
        "{}/rest/v1/series?select=id,tmdb_id,slug,title,network,genre_group,release_years,chart_color,wiki_slug,reddit_query&order=slug.asc",
        config.supabase_url
    );
    let list_res = client
        .get(&list_url)
        .set("apikey", &config.supabase_key)
        .set("Authorization", &format!("Bearer {}", config.supabase_key))
        .call();

    match list_res {
        Ok(res) => res
            .into_json()
            .context("Failed to parse series response from Supabase as JSON"),
        Err(ureq::Error::Status(404, res)) => {
            let body = res.into_string().unwrap_or_default();
            eprintln!(
                "Error: Table 'series' was not found in Supabase (HTTP 404).\n\
                 Please execute 'supabase/schema.sql' in your Supabase SQL Editor to initialize the database tables.\n\
                 Server response: {}",
                body
            );
            std::process::exit(1);
        }
        Err(e) => Err(e.into()),
    }
}

/// Known IMDb ids keyed by series id. Best effort: an empty map (for example before the
/// `imdb_id` migration is applied) just means IMDb ratings are skipped.
pub fn fetch_imdb_ids(
    client: &ureq::Agent,
    config: &Config,
) -> std::collections::HashMap<String, String> {
    let url = format!(
        "{}/rest/v1/series?select=id,imdb_id&imdb_id=not.is.null&limit=5000",
        config.supabase_url
    );
    let rows: Vec<serde_json::Value> = client
        .get(&url)
        .set("apikey", &config.supabase_key)
        .set("Authorization", &format!("Bearer {}", config.supabase_key))
        .call()
        .ok()
        .and_then(|r| r.into_json().ok())
        .unwrap_or_default();
    rows.into_iter()
        .filter_map(|row| {
            Some((
                row.get("id")?.as_str()?.to_string(),
                row.get("imdb_id")?.as_str()?.to_string(),
            ))
        })
        .collect()
}

pub fn store_imdb_id(client: &ureq::Agent, config: &Config, show_id: &str, imdb_id: &str) -> bool {
    let url = format!(
        "{}/rest/v1/series?id=eq.{}",
        config.supabase_url,
        urlencoding::encode(show_id)
    );
    client
        .patch(&url)
        .set("apikey", &config.supabase_key)
        .set("Authorization", &format!("Bearer {}", config.supabase_key))
        .send_json(json!({ "imdb_id": imdb_id }))
        .is_ok()
}

pub fn upsert_seed_series(
    client: &ureq::Agent,
    config: &Config,
    payload: &SeedSeriesPayload,
) -> Result<bool> {
    let endpoint = format!("{}/rest/v1/series?on_conflict=tmdb_id", config.supabase_url);
    let res = client
        .post(&endpoint)
        .set("apikey", &config.supabase_key)
        .set("Authorization", &format!("Bearer {}", config.supabase_key))
        .set("Prefer", "resolution=merge-duplicates")
        .send_json(ureq::serde_json::to_value(payload)?);

    match res {
        Ok(response) => Ok(response.status() >= 200 && response.status() < 300),
        Err(e) => {
            eprintln!("❌ Failed upserting seed series '{}': {}", payload.title, e);
            Ok(false)
        }
    }
}

pub fn fetch_prev_reddit_metrics(
    client: &ureq::Agent,
    config: &Config,
    show_id: &str,
) -> Option<(i64, i64)> {
    let url = format!(
        "{}/rest/v1/series_daily_telemetry?select=reddit_comments,reddit_upvotes&series_id=eq.{}&reddit_comments=not.is.null&reddit_upvotes=not.is.null&order=recorded_date.desc&limit=1",
        config.supabase_url, show_id
    );
    client
        .get(&url)
        .set("apikey", &config.supabase_key)
        .set("Authorization", &format!("Bearer {}", config.supabase_key))
        .call()
        .ok()
        .and_then(|r| r.into_json::<Vec<serde_json::Value>>().ok())
        .and_then(|rows| rows.into_iter().next())
        .and_then(|row| {
            Some((
                row.get("reddit_comments")?.as_i64()?,
                row.get("reddit_upvotes")?.as_i64()?,
            ))
        })
}

fn handle_postgrest_response(
    res: std::result::Result<ureq::Response, ureq::Error>,
    context: &str,
) -> Result<()> {
    match res {
        Ok(_) => Ok(()),
        Err(ureq::Error::Status(code, res)) => {
            let body = res.into_string().unwrap_or_default();
            if body.trim().is_empty() {
                bail!("{} error HTTP {}", context, code);
            } else {
                bail!("{} error HTTP {}: {}", context, code, body);
            }
        }
        Err(e) => Err(e.into()),
    }
}

pub fn batch_record_daily_telemetry(
    client: &ureq::Agent,
    config: &Config,
    telemetry_batch: Vec<serde_json::Value>,
) -> Result<()> {
    let telemetry_url = format!(
        "{}/rest/v1/series_daily_telemetry?on_conflict=series_id,recorded_date",
        config.supabase_url
    );
    let res = client
        .post(&telemetry_url)
        .set("apikey", &config.supabase_key)
        .set("Authorization", &format!("Bearer {}", config.supabase_key))
        // A same-day retry must not replace valid observations with NULLs after
        // a transient source throttle.
        .set("Prefer", "resolution=ignore-duplicates")
        .send_json(serde_json::Value::Array(telemetry_batch));

    handle_postgrest_response(res, "Supabase daily telemetry batch insert")
}

pub fn insert_backfill_telemetry(
    client: &ureq::Agent,
    config: &Config,
    rows: Vec<serde_json::Value>,
) -> Result<()> {
    if rows.is_empty() {
        return Ok(());
    }
    let url = format!(
        "{}/rest/v1/series_daily_telemetry?on_conflict=series_id,recorded_date",
        config.supabase_url
    );
    let res = client
        .post(&url)
        .set("apikey", &config.supabase_key)
        .set("Authorization", &format!("Bearer {}", config.supabase_key))
        .set("Prefer", "resolution=ignore-duplicates")
        .send_json(serde_json::Value::Array(rows));

    handle_postgrest_response(res, "Supabase backfill telemetry insert")
}

pub fn insert_daily_challenge(
    client: &ureq::Agent,
    config: &Config,
    date: &str,
    series_ids: &[String],
    series_scores: Option<&std::collections::HashMap<String, i64>>,
) -> Result<()> {
    let endpoint = format!(
        "{}/rest/v1/daily_challenges?on_conflict=date",
        config.supabase_url
    );
    let mut payload = json!({
        "date": date,
        "series_ids": series_ids
    });
    if let Some(scores) = series_scores {
        payload["series_scores"] = json!(scores);
    }

    let res = client
        .post(&endpoint)
        .set("apikey", &config.supabase_key)
        .set("Authorization", &format!("Bearer {}", config.supabase_key))
        .set("Prefer", "resolution=ignore-duplicates")
        .send_json(payload);

    match res {
        Ok(_) => Ok(()),
        Err(ureq::Error::Status(code, res)) => {
            let body = res.into_string().unwrap_or_default();
            bail!("Supabase daily_challenges insert error {}: {}", code, body)
        }
        Err(e) => Err(e.into()),
    }
}

pub fn create_sync_run(client: &ureq::Agent, config: &Config, total_shows: usize) -> Option<i64> {
    let endpoint = format!("{}/rest/v1/sync_runs", config.supabase_url);
    let payload = json!({
        "status": "running",
        "shows_total": total_shows,
        "started_at": Utc::now().to_rfc3339()
    });

    let res = client
        .post(&endpoint)
        .set("apikey", &config.supabase_key)
        .set("Authorization", &format!("Bearer {}", config.supabase_key))
        .set("Prefer", "return=representation")
        .send_json(payload);

    match res {
        Ok(r) => {
            let rows: Vec<serde_json::Value> = r.into_json().unwrap_or_default();
            rows.first()
                .and_then(|row| row.get("id").and_then(|id| id.as_i64()))
        }
        Err(e) => {
            eprintln!("⚠️  Could not record sync_runs start: {}", e);
            None
        }
    }
}

#[derive(Debug, Default)]
pub struct SyncRunUpdate<'a> {
    pub status: &'a str,
    pub shows_updated: usize,
    pub shows_failed: usize,
    pub wiki_failures: usize,
    pub reddit_failures: usize,
    pub error_log: Option<&'a str>,
    pub duration_ms: i64,
}

pub fn update_sync_run(client: &ureq::Agent, config: &Config, run_id: i64, update: &SyncRunUpdate) {
    let endpoint = format!("{}/rest/v1/sync_runs?id=eq.{}", config.supabase_url, run_id);
    let payload = json!({
        "status": update.status,
        "completed_at": Utc::now().to_rfc3339(),
        "shows_updated": update.shows_updated,
        "shows_failed": update.shows_failed,
        "wiki_failures": update.wiki_failures,
        "reddit_failures": update.reddit_failures,
        "error_log": update.error_log,
        "duration_ms": update.duration_ms
    });

    let res = client
        .patch(&endpoint)
        .set("apikey", &config.supabase_key)
        .set("Authorization", &format!("Bearer {}", config.supabase_key))
        .send_json(payload);

    if let Err(e) = res {
        eprintln!("⚠️  Could not update sync_runs completion: {}", e);
    }
}

pub struct SignalHistory {
    pub wiki_views: Vec<i64>,
    pub reddit_comments: Vec<i64>,
}

pub fn fetch_series_signal_history(
    client: &ureq::Agent,
    config: &Config,
    show_id: &str,
    current_date: &str,
    limit: usize,
) -> SignalHistory {
    let url = format!(
        "{}/rest/v1/series_daily_telemetry?series_id=eq.{}&recorded_date=lt.{}&order=recorded_date.desc&limit={}",
        config.supabase_url, show_id, current_date, limit
    );
    let res = client
        .get(&url)
        .set("apikey", &config.supabase_key)
        .set("Authorization", &format!("Bearer {}", config.supabase_key))
        .call();

    match res {
        Ok(r) => {
            let rows: Vec<serde_json::Value> = r.into_json().unwrap_or_default();
            let mut wiki_views = Vec::new();
            let mut reddit_comments = Vec::new();
            for row in rows.into_iter().rev() {
                if let Some(w) = row.get("wiki_views").and_then(|v| v.as_i64()) {
                    wiki_views.push(w);
                }
                if let Some(c) = row.get("reddit_comments").and_then(|v| v.as_i64()) {
                    reddit_comments.push(c);
                }
            }
            SignalHistory {
                wiki_views,
                reddit_comments,
            }
        }
        Err(_) => SignalHistory {
            wiki_views: Vec::new(),
            reddit_comments: Vec::new(),
        },
    }
}

/// Fetches recent signal history for multiple shows in batched PostgREST calls instead of N+1 GETs.
pub fn fetch_batch_signal_history(
    client: &ureq::Agent,
    config: &Config,
    show_ids: &[String],
    current_date: &str,
    limit: usize,
) -> std::collections::HashMap<String, SignalHistory> {
    let mut map = std::collections::HashMap::with_capacity(show_ids.len());
    if show_ids.is_empty() {
        return map;
    }
    if show_ids.len() == 1 {
        let id = &show_ids[0];
        map.insert(
            id.clone(),
            fetch_series_signal_history(client, config, id, current_date, limit),
        );
        return map;
    }

    const CHUNK_SIZE: usize = 20;
    const MAX_ROWS_PER_CALL: usize = 1000;
    let window_start = chrono::NaiveDate::parse_from_str(current_date, "%Y-%m-%d")
        .ok()
        .map(|d| {
            (d - chrono::Duration::days(45))
                .format("%Y-%m-%d")
                .to_string()
        });

    for chunk in show_ids.chunks(CHUNK_SIZE) {
        let in_list = chunk
            .iter()
            .map(|id| urlencoding::encode(id).into_owned())
            .collect::<Vec<_>>()
            .join(",");
        let mut url = format!(
            "{}/rest/v1/series_daily_telemetry?select=series_id,recorded_date,wiki_views,reddit_comments&series_id=in.({})&recorded_date=lt.{}&order=recorded_date.desc&limit={}",
            config.supabase_url, in_list, current_date, MAX_ROWS_PER_CALL
        );
        if let Some(ref start) = window_start {
            url.push_str(&format!("&recorded_date=gte.{}", start));
        }

        let res = client
            .get(&url)
            .set("apikey", &config.supabase_key)
            .set("Authorization", &format!("Bearer {}", config.supabase_key))
            .call();

        let Ok(r) = res else { continue };
        let rows: Vec<serde_json::Value> = r.into_json().unwrap_or_default();
        let truncated = rows.len() >= MAX_ROWS_PER_CALL;

        // Collect rows in descending order, keeping up to `limit` non-null entries per series.
        for row in rows {
            let Some(sid) = row.get("series_id").and_then(|v| v.as_str()) else {
                continue;
            };
            let entry = map.entry(sid.to_string()).or_insert_with(|| SignalHistory {
                wiki_views: Vec::with_capacity(limit),
                reddit_comments: Vec::with_capacity(limit),
            });
            if entry.wiki_views.len() < limit {
                if let Some(w) = row.get("wiki_views").and_then(|v| v.as_i64()) {
                    entry.wiki_views.push(w);
                }
            }
            if entry.reddit_comments.len() < limit {
                if let Some(c) = row.get("reddit_comments").and_then(|v| v.as_i64()) {
                    entry.reddit_comments.push(c);
                }
            }
        }

        // Reverse each series in this chunk back into chronological ascending order.
        for id in chunk {
            if let Some(entry) = map.get_mut(id) {
                entry.wiki_views.reverse();
                entry.reddit_comments.reverse();
            }
            if truncated {
                let needs_fallback = map
                    .get(id)
                    .map(|e| e.wiki_views.len() < limit)
                    .unwrap_or(true);
                if needs_fallback {
                    map.insert(
                        id.clone(),
                        fetch_series_signal_history(client, config, id, current_date, limit),
                    );
                }
            }
        }
    }

    map
}

pub fn batch_record_series_breakouts(
    client: &ureq::Agent,
    config: &Config,
    breakouts: Vec<(String, &str, &crate::engine::anomaly::BreakoutDetection)>,
) -> Result<()> {
    if breakouts.is_empty() {
        return Ok(());
    }
    let endpoint = format!(
        "{}/rest/v1/series_breakouts?on_conflict=series_id,detected_date,signal",
        config.supabase_url
    );
    for chunk in breakouts.chunks(100) {
        let payload: Vec<serde_json::Value> = chunk
            .iter()
            .map(|(show_id, detected_date, breakout)| {
                json!({
                    "series_id": show_id,
                    "detected_date": detected_date,
                    "signal": breakout.signal,
                    "value": breakout.value,
                    "baseline_mean": breakout.baseline_mean,
                    "baseline_std": breakout.baseline_std,
                    "pct_over_baseline": breakout.pct_over_baseline,
                    "reason": breakout.reason
                })
            })
            .collect();

        let res = client
            .post(&endpoint)
            .set("apikey", &config.supabase_key)
            .set("Authorization", &format!("Bearer {}", config.supabase_key))
            .set("Prefer", "resolution=merge-duplicates")
            .send_json(serde_json::Value::Array(payload));

        handle_postgrest_response(res, "Supabase series breakouts batch insert")?;
    }
    Ok(())
}

pub fn record_series_breakout(
    client: &ureq::Agent,
    config: &Config,
    show_id: &str,
    detected_date: &str,
    breakout: &crate::engine::anomaly::BreakoutDetection,
) -> Result<()> {
    let endpoint = format!(
        "{}/rest/v1/series_breakouts?on_conflict=series_id,detected_date,signal",
        config.supabase_url
    );
    let payload = json!({
        "series_id": show_id,
        "detected_date": detected_date,
        "signal": breakout.signal,
        "value": breakout.value,
        "baseline_mean": breakout.baseline_mean,
        "baseline_std": breakout.baseline_std,
        "pct_over_baseline": breakout.pct_over_baseline,
        "reason": breakout.reason
    });

    let res = client
        .post(&endpoint)
        .set("apikey", &config.supabase_key)
        .set("Authorization", &format!("Bearer {}", config.supabase_key))
        .set("Prefer", "resolution=merge-duplicates")
        .send_json(payload);

    match res {
        Ok(_) => Ok(()),
        Err(e) => {
            eprintln!("⚠️  Could not record breakout for show {}: {}", show_id, e);
            Err(e.into())
        }
    }
}
pub fn batch_record_series_events(
    client: &ureq::Agent,
    config: &Config,
    show_id: &str,
    events: &[crate::clients::tmdb::SeriesEventItem],
) -> Result<()> {
    if events.is_empty() {
        return Ok(());
    }

    let endpoint = format!(
        "{}/rest/v1/series_events?on_conflict=series_id,event_date,kind",
        config.supabase_url
    );

    let payload: Vec<serde_json::Value> = events
        .iter()
        .map(|ev| {
            json!({
                "series_id": show_id,
                "event_date": ev.event_date,
                "kind": ev.kind,
                "label": ev.label,
                "source": ev.source
            })
        })
        .collect();

    let res = client
        .post(&endpoint)
        .set("apikey", &config.supabase_key)
        .set("Authorization", &format!("Bearer {}", config.supabase_key))
        .set("Prefer", "resolution=merge-duplicates")
        .send_json(serde_json::Value::Array(payload));

    match res {
        Ok(_) => Ok(()),
        Err(e) => {
            eprintln!(
                "⚠️  Failed batch recording series events for show {}: {}",
                show_id, e
            );
            Err(e.into())
        }
    }
}
