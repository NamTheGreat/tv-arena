use anyhow::{bail, Result};
use chrono::{Duration as ChronoDuration, Utc};
use serde_json::json;
use std::{thread, time::Duration, time::Instant};

use crate::clients::http::create_http_client;
use crate::clients::supabase::{
    batch_record_daily_telemetry, batch_record_series_breakouts, create_sync_run,
    fetch_batch_signal_history, fetch_imdb_ids, fetch_prev_reddit_metrics, fetch_series,
    store_imdb_id, update_sync_run, SyncRunUpdate,
};
use crate::clients::{HttpTelemetryFetcher, TelemetryFetcher};
use crate::config::Config;
use crate::engine::anomaly::{detect_signal_breakout, REDDIT_COMMENTS_FLOOR, WIKI_VIEWS_FLOOR};

pub fn run_sync(config: &Config) -> Result<()> {
    let client = create_http_client();
    let fetcher = HttpTelemetryFetcher::new(&client, config);
    run_sync_with_fetcher(config, &client, &fetcher)?;
    Ok(())
}

fn strip_secondary_signals(value: &mut serde_json::Value) {
    if let Some(obj) = value.as_object_mut() {
        for key in [
            "social_mentions",
            "imdb_rating",
            "imdb_votes",
            "imdb_episode",
        ] {
            obj.remove(key);
        }
    }
}

pub fn run_sync_with_fetcher<F: TelemetryFetcher>(
    config: &Config,
    client: &ureq::Agent,
    fetcher: &F,
) -> Result<usize> {
    let start_time = Instant::now();
    let shows = fetch_series(client, config)?;

    if shows.is_empty() {
        println!("ℹ️  No series found in Supabase. Run 'cargo run -- seed' or execute 'supabase/schema.sql' to initialize show records.");
        return Ok(0);
    }

    let run_id = create_sync_run(client, config, shows.len());

    // Use yesterday as the end boundary so completed Wikimedia day dumps are guaranteed published
    let now = Utc::now();
    let yesterday = now - ChronoDuration::days(1);
    let start_date = yesterday - ChronoDuration::days(6);
    let start_str = start_date.format("%Y%m%d00").to_string();
    let end_str = yesterday.format("%Y%m%d00").to_string();
    let recorded_date = yesterday.format("%Y-%m-%d").to_string();

    println!(
        "Syncing {} shows for 7-day window {} -> {} (recorded_date: {})...",
        shows.len(),
        start_str,
        end_str,
        recorded_date
    );

    if config.tmdb_api_key.is_none() {
        println!("ℹ️  TMDB_API_KEY not set; skipping series event milestone checks during sync.");
    }

    if config.x_bearer_token.is_none() {
        println!("ℹ️  X_BEARER_TOKEN not set; skipping social mention volume.");
    }
    if config.omdb_api_key.is_none() {
        println!("ℹ️  OMDB_API_KEY not set; skipping episode-level IMDb ratings.");
    }
    let mut imdb_ids = if fetcher.imdb_enabled() {
        fetch_imdb_ids(client, config)
    } else {
        Default::default()
    };
    let mut social_recorded = 0;
    let mut imdb_recorded = 0;

    let mut fetch_failures = 0;
    let mut updated_count = 0;
    let mut breakouts_flagged = 0;
    let mut wiki_failures = 0;
    let mut reddit_failures = 0;
    let mut error_log = String::new();

    struct PendingTelemetry {
        show_id: String,
        title: String,
        row: serde_json::Value,
        has_secondary: bool,
        today_wiki: i64,
        today_reddit: Option<i64>,
    }
    let mut pending_rows: Vec<PendingTelemetry> = Vec::with_capacity(shows.len());

    for show in &shows {
        let Some(show_id) = &show.id else { continue };

        let wiki_days = fetcher.fetch_wiki_days(&show.wiki_slug, &start_str, &end_str, &show.title);
        let reddit_stats = fetcher.fetch_reddit_stats(&show.reddit_query, &show.title);

        if wiki_days.is_none() {
            wiki_failures += 1;
        }
        if reddit_stats.is_none() {
            reddit_failures += 1;
        }

        // If both sources failed or throttled, DO NOT store fake 0s. Skip this show and retain previous valid telemetry.
        if wiki_days.is_none() && reddit_stats.is_none() {
            let msg = format!("Both Wikipedia and Reddit failed for '{}'", show.title);
            eprintln!("❌ {}. Skipping to preserve historical scores.", msg);
            if !error_log.is_empty() {
                error_log.push_str("; ");
            }
            error_log.push_str(&msg);
            fetch_failures += 1;
            continue;
        }
        if wiki_days.is_none() {
            // Do not fabricate zero wiki observations when the source is unavailable.
            fetch_failures += 1;
            continue;
        }

        let previous_reddit = if reddit_stats.is_none() {
            fetch_prev_reddit_metrics(client, config, show_id)
        } else {
            None
        };
        // The API returns a seven-day window for Wikipedia, but historical dates
        // must be immutable. Store only the completed day. Reddit is queried for
        // the last 24 hours, so those signals belong to this observation date.
        let Some(days) = wiki_days.as_ref() else {
            continue;
        };
        let Some(day) = days.last() else {
            let msg = format!("No Wikipedia telemetry days returned for '{}'", show.title);
            eprintln!("⚠️  {}", msg);
            if !error_log.is_empty() {
                error_log.push_str("; ");
            }
            error_log.push_str(&msg);
            wiki_failures += 1;
            fetch_failures += 1;
            continue;
        };
        if day.timestamp.len() < 8 {
            let msg = format!(
                "Malformed Wikipedia timestamp '{}' for '{}'",
                day.timestamp, show.title
            );
            eprintln!("⚠️  {}", msg);
            if !error_log.is_empty() {
                error_log.push_str("; ");
            }
            error_log.push_str(&msg);
            wiki_failures += 1;
            fetch_failures += 1;
            continue;
        }
        let date_iso = format!(
            "{}-{}-{}",
            &day.timestamp[0..4],
            &day.timestamp[4..6],
            &day.timestamp[6..8]
        );

        if date_iso != recorded_date {
            let msg = format!(
                "Wikipedia telemetry for '{}' ends at {} instead of expected {}; skipping to prevent misattributed data",
                show.title, date_iso, recorded_date
            );
            eprintln!("⚠️  {}", msg);
            if !error_log.is_empty() {
                error_log.push_str("; ");
            }
            error_log.push_str(&msg);
            wiki_failures += 1;
            fetch_failures += 1;
            continue;
        }

        let reddit_metrics = reddit_stats.or(previous_reddit);
        let reddit_comments = reddit_metrics.map(|(comments, _)| comments);
        let reddit_upvotes = reddit_metrics.map(|(_, upvotes)| upvotes);
        let mut row = json!({
            "series_id": show_id,
            "recorded_date": recorded_date,
            "daily_score": 0,
            "daily_viewers": 0,
            "wiki_views": day.views,
            "reddit_comments": reddit_comments,
            "reddit_upvotes": reddit_upvotes,
            "reddit_observed": reddit_stats.is_some()
        });

        // Secondary signals are optional and only added when actually observed, so an
        // unconfigured or failing source never writes placeholder values.
        if let Some(mentions) = fetcher.fetch_social_mentions(&show.title, &recorded_date) {
            row["social_mentions"] = json!(mentions);
            social_recorded += 1;
        }
        if fetcher.imdb_enabled() {
            if !imdb_ids.contains_key(show_id) {
                if let Some(resolved) = fetcher.resolve_imdb_id(show.tmdb_id) {
                    if store_imdb_id(client, config, show_id, &resolved) {
                        imdb_ids.insert(show_id.clone(), resolved);
                    }
                }
            }
            if let Some(rating) = imdb_ids
                .get(show_id)
                .and_then(|id| fetcher.fetch_imdb_rating(id, &recorded_date))
            {
                row["imdb_rating"] = json!(rating.rating);
                row["imdb_episode"] = json!(rating.label());
                if let Some(votes) = rating.votes {
                    row["imdb_votes"] = json!(votes);
                }
                imdb_recorded += 1;
            }
        }
        let has_secondary =
            row.get("social_mentions").is_some() || row.get("imdb_rating").is_some();

        pending_rows.push(PendingTelemetry {
            show_id: show_id.clone(),
            title: show.title.clone(),
            row,
            has_secondary,
            today_wiki: day.views,
            today_reddit: reddit_stats.map(|(comments, _)| comments),
        });
        thread::sleep(Duration::from_millis(600));
    }

    // Flush daily telemetry writes in batches instead of one POST per show.
    const TELEMETRY_BATCH_SIZE: usize = 50;
    let mut persisted_rows: Vec<PendingTelemetry> = Vec::with_capacity(pending_rows.len());
    let mut pending_iter = pending_rows.into_iter().peekable();
    while pending_iter.peek().is_some() {
        let mut chunk = Vec::with_capacity(TELEMETRY_BATCH_SIZE);
        for _ in 0..TELEMETRY_BATCH_SIZE {
            match pending_iter.next() {
                Some(item) => chunk.push(item),
                None => break,
            }
        }
        let batch_has_secondary = chunk.iter().any(|item| item.has_secondary);
        let payload: Vec<serde_json::Value> = chunk.iter().map(|item| item.row.clone()).collect();
        let mut insert = batch_record_daily_telemetry(client, config, payload);
        if insert.is_err() && batch_has_secondary {
            // Most likely the secondary columns are not migrated yet. Core telemetry must still land.
            eprintln!(
                "⚠️  Retrying batch of {} show(s) without secondary signals after: {:#}",
                chunk.len(),
                insert.as_ref().err().unwrap()
            );
            let stripped: Vec<serde_json::Value> = chunk
                .iter()
                .map(|item| {
                    let mut cloned = item.row.clone();
                    strip_secondary_signals(&mut cloned);
                    cloned
                })
                .collect();
            insert = batch_record_daily_telemetry(client, config, stripped);
        }

        if let Err(e) = insert {
            if chunk.len() > 1 {
                eprintln!(
                    "⚠️  Batch insert of {} show(s) failed ({:#}); falling back to per-show writes",
                    chunk.len(),
                    e
                );
                for item in chunk {
                    let mut single_insert =
                        batch_record_daily_telemetry(client, config, vec![item.row.clone()]);
                    if single_insert.is_err() && item.has_secondary {
                        let mut stripped = item.row.clone();
                        strip_secondary_signals(&mut stripped);
                        single_insert =
                            batch_record_daily_telemetry(client, config, vec![stripped]);
                    }
                    match single_insert {
                        Ok(()) => persisted_rows.push(item),
                        Err(row_err) => {
                            let msg = format!(
                                "Failed recording daily telemetry for '{}': {:#}",
                                item.title, row_err
                            );
                            eprintln!("❌ {}", msg);
                            if !error_log.is_empty() {
                                error_log.push_str("; ");
                            }
                            error_log.push_str(&msg);
                            fetch_failures += 1;
                        }
                    }
                }
            } else {
                let item = &chunk[0];
                let msg = format!(
                    "Failed recording daily telemetry for '{}': {:#}",
                    item.title, e
                );
                eprintln!("❌ {}", msg);
                if !error_log.is_empty() {
                    error_log.push_str("; ");
                }
                error_log.push_str(&msg);
                fetch_failures += 1;
            }
            continue;
        }

        persisted_rows.extend(chunk);
    }

    // Batch-fetch 14-day signal history and run anomaly/breakout detection once for all updated shows.
    let updated_ids: Vec<String> = persisted_rows
        .iter()
        .map(|item| item.show_id.clone())
        .collect();
    let history_map = fetch_batch_signal_history(client, config, &updated_ids, &recorded_date, 14);
    let mut detected_breakouts: Vec<(String, &str, crate::engine::anomaly::BreakoutDetection)> =
        Vec::new();

    for item in &persisted_rows {
        if let Some(history) = history_map.get(&item.show_id) {
            if let Some(wiki_breakout) = detect_signal_breakout(
                &history.wiki_views,
                item.today_wiki,
                "wiki_views",
                WIKI_VIEWS_FLOOR,
            ) {
                println!(
                    "🔥 Statistical Breakout (Wiki) for '{}': {} ({} vs baseline {:.0})",
                    item.title,
                    wiki_breakout.reason,
                    wiki_breakout.value,
                    wiki_breakout.baseline_mean
                );
                detected_breakouts.push((item.show_id.clone(), &recorded_date, wiki_breakout));
            }

            if let Some(reddit_breakout) = item.today_reddit.and_then(|value| {
                detect_signal_breakout(
                    &history.reddit_comments,
                    value,
                    "reddit_comments",
                    REDDIT_COMMENTS_FLOOR,
                )
            }) {
                println!(
                    "🔥 Statistical Breakout (Reddit) for '{}': {} ({} vs baseline {:.0})",
                    item.title,
                    reddit_breakout.reason,
                    reddit_breakout.value,
                    reddit_breakout.baseline_mean
                );
                detected_breakouts.push((item.show_id.clone(), &recorded_date, reddit_breakout));
            }
        }

        updated_count += 1;
        println!("✓ {}: recorded telemetry for {}", item.title, recorded_date);
    }

    if !detected_breakouts.is_empty() {
        let refs: Vec<(String, &str, &crate::engine::anomaly::BreakoutDetection)> =
            detected_breakouts
                .iter()
                .map(|(id, date, b)| (id.clone(), *date, b))
                .collect();
        match batch_record_series_breakouts(client, config, refs) {
            Ok(()) => breakouts_flagged += detected_breakouts.len(),
            Err(e) => eprintln!("⚠️  Could not record breakout batch: {}", e),
        }
    }

    println!(
        "\nSync complete. Successfully updated: {}/{}. Failures: {}. Breakouts flagged: {}.",
        updated_count,
        shows.len(),
        fetch_failures,
        breakouts_flagged
    );
    println!(
        "Secondary signals recorded: social mentions {}, IMDb ratings {}.",
        social_recorded, imdb_recorded
    );

    let duration_ms = start_time.elapsed().as_millis() as i64;
    let status = if fetch_failures == 0 && updated_count == shows.len() {
        "success"
    } else if updated_count > 0 {
        "partial"
    } else {
        "failed"
    };

    if let Some(id) = run_id {
        let update = SyncRunUpdate {
            status,
            shows_updated: updated_count,
            shows_failed: fetch_failures,
            wiki_failures,
            reddit_failures,
            error_log: if error_log.is_empty() {
                None
            } else {
                Some(&error_log)
            },
            duration_ms,
        };
        update_sync_run(client, config, id, &update);
    }

    // Run daily-deck generation as part of daily sync, idempotent (ON CONFLICT DO NOTHING).
    // Attempt deck creation before checking failure threshold so next-day challenges are preserved
    // even if telemetry fetch failures exceed the alert threshold.
    if let Err(e) = crate::commands::daily_deck::run_daily_deck(config, None) {
        eprintln!("⚠️  Failed generating daily deck during sync: {}", e);
    }

    // Fail the run if over 40% of shows failed to sync so GitHub Actions alerts accurately
    if !shows.is_empty() && fetch_failures > (shows.len() * 4 / 10) {
        bail!(
            "Sync failed: too many telemetry fetch errors ({}/{} shows failed)",
            fetch_failures,
            shows.len()
        );
    }

    Ok(updated_count)
}
