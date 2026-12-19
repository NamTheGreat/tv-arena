pub const MIN_HISTORY_DAYS: usize = 10;
pub const WINDOW_DAYS: usize = 14;

pub const WIKI_VIEWS_FLOOR: i64 = 5_000;
pub const REDDIT_COMMENTS_FLOOR: i64 = 50;

#[derive(Debug, Clone, PartialEq)]
pub struct BreakoutDetection {
    pub signal: String,
    pub value: i64,
    pub baseline_mean: f64,
    pub baseline_std: f64,
    pub pct_over_baseline: f64,
    pub reason: String,
}

/// Detects a large, robustly unusual change on a single signal.
///
/// `history`: chronological slice of previous days (up to 14 days, excluding today).
/// `today_value`: value recorded for the current day.
/// `signal`: identifier string (e.g., "wiki_views", "reddit_comments").
/// `floor`: minimum absolute value threshold to prevent low-volume noise triggers.
pub fn detect_signal_breakout(
    history: &[i64],
    today_value: i64,
    signal: &str,
    floor: i64,
) -> Option<BreakoutDetection> {
    if today_value < floor || today_value < 0 {
        return None;
    }

    // Collect up to the last WINDOW_DAYS valid observations directly onto the stack (zero heap allocs).
    let mut window = [0.0_f64; WINDOW_DAYS];
    let mut len = 0_usize;
    let mut sum = 0.0_f64;
    for &value in history.iter().rev() {
        if value >= 0 {
            let v = value as f64;
            window[len] = v;
            sum += v;
            len += 1;
            if len == WINDOW_DAYS {
                break;
            }
        }
    }
    if len < MIN_HISTORY_DAYS {
        return None;
    }

    let n = len as f64;
    let mean = sum / n;
    let median_value = median_in_place(&mut window[..len]);
    let mut abs_devs = [0.0_f64; WINDOW_DAYS];
    for i in 0..len {
        abs_devs[i] = (window[i] - median_value).abs();
    }
    let mad = median_in_place(&mut abs_devs[..len]);
    // 1.4826 makes MAD comparable to standard deviation for normal data.
    let robust_std = mad * 1.4826;

    let pct_over_baseline = if mean > 0.0 {
        ((today_value as f64 - mean) / mean) * 100.0
    } else {
        100.0
    };

    // Require both a high robust deviation and at least 50% growth over the
    // mean. Flat histories have no usable MAD, so the relative/floor gate is
    // still required; a zero baseline additionally needs 2x the signal floor.
    let relative_threshold = if mean == 0.0 {
        (floor.max(0) as f64) * 2.0
    } else {
        mean * 1.5
    };
    let threshold = (median_value + 3.0 * robust_std).max(relative_threshold);
    if (today_value as f64) > threshold {
        let reason = format_reason(signal, pct_over_baseline);
        Some(BreakoutDetection {
            signal: signal.to_string(),
            value: today_value,
            baseline_mean: round_2(mean),
            baseline_std: round_2(robust_std),
            pct_over_baseline: round_2(pct_over_baseline),
            reason,
        })
    } else {
        None
    }
}

// Keep compatibility with the project's Rust 1.85 baseline, before
// usize::is_multiple_of was stabilized.
#[allow(clippy::manual_is_multiple_of)]
fn median_in_place(values: &mut [f64]) -> f64 {
    values.sort_by(f64::total_cmp);
    let middle = values.len() / 2;
    if values.len() % 2 == 0 {
        (values[middle - 1] + values[middle]) / 2.0
    } else {
        values[middle]
    }
}

fn round_2(val: f64) -> f64 {
    (val * 100.0).round() / 100.0
}

fn format_reason(signal: &str, pct: f64) -> String {
    let sign = if pct >= 0.0 { "+" } else { "" };
    match signal {
        "wiki_views" => {
            format!(
                "Wikipedia traffic surge ({}{:.0}% vs 14-day avg)",
                sign, pct
            )
        }
        "reddit_comments" => {
            format!(
                "Reddit discussion surge ({}{:.0}% vs 14-day avg)",
                sign, pct
            )
        }
        other => {
            format!("{} surge ({}{:.0}% vs 14-day avg)", other, sign, pct)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_short_history_never_flagged() {
        // Only 9 days of history (< 10)
        let history = vec![1000; 9];
        let result = detect_signal_breakout(&history, 100_000, "wiki_views", WIKI_VIEWS_FLOOR);
        assert!(
            result.is_none(),
            "Short history (<10 days) must never be flagged"
        );
    }

    #[test]
    fn test_flat_series_no_flag() {
        // 14 days of flat 10,000 views
        let history = vec![10_000; 14];
        let result = detect_signal_breakout(&history, 10_000, "wiki_views", WIKI_VIEWS_FLOOR);
        assert!(
            result.is_none(),
            "Flat series with same today value should not flag"
        );
    }

    #[test]
    fn test_gentle_trend_not_flagged() {
        // Gentle trend with natural daily fluctuations
        let history = vec![
            10_000, 10_300, 9_900, 10_400, 10_200, 10_600, 10_400, 10_700, 10_500, 10_800, 10_600,
            10_900, 10_700, 10_850,
        ];
        let result = detect_signal_breakout(&history, 10_800, "wiki_views", WIKI_VIEWS_FLOOR);
        assert!(
            result.is_none(),
            "Gentle daily trend must not flag as breakout"
        );
    }

    #[test]
    fn test_spike_flagged_with_reason() {
        // Steady ~10,000 baseline
        let history = vec![
            10_000, 10_100, 9_900, 10_050, 9_950, 10_150, 10_000, 10_020, 9_980, 10_050, 10_000,
            10_010, 9_990, 10_000,
        ];
        // 4x spike to 41,000
        let result = detect_signal_breakout(&history, 41_000, "wiki_views", WIKI_VIEWS_FLOOR);
        assert!(result.is_some());
        let detection = result.unwrap();
        assert_eq!(detection.signal, "wiki_views");
        assert_eq!(detection.value, 41_000);
        assert!(detection.pct_over_baseline > 300.0);
        assert!(detection.reason.contains("Wikipedia traffic surge (+309%"));
    }

    #[test]
    fn test_zero_variance_with_spike() {
        // Exactly identical values for 14 days (sigma = 0)
        let history = vec![10_000; 14];
        let result = detect_signal_breakout(&history, 25_000, "wiki_views", WIKI_VIEWS_FLOOR);
        assert!(result.is_some());
        let detection = result.unwrap();
        assert_eq!(detection.baseline_std, 0.0);
        assert!(detection.pct_over_baseline > 100.0);
    }

    #[test]
    fn test_floor_behavior_prevents_low_volume_noise() {
        // Baseline 20 views jumping to 100 (technically high sigma, but below 5000 floor)
        let history = vec![20; 14];
        let result = detect_signal_breakout(&history, 100, "wiki_views", WIKI_VIEWS_FLOOR);
        assert!(result.is_none(), "Must not flag when below absolute floor");

        // For reddit comments, 100 is above REDDIT_COMMENTS_FLOOR (50)
        let reddit_history = vec![5; 14];
        let reddit_result = detect_signal_breakout(
            &reddit_history,
            80,
            "reddit_comments",
            REDDIT_COMMENTS_FLOOR,
        );
        assert!(reddit_result.is_some());
        assert!(reddit_result
            .unwrap()
            .reason
            .contains("Reddit discussion surge"));
    }

    #[test]
    fn flat_history_requires_at_least_fifty_percent_growth() {
        let history = vec![10_000; 14];
        assert!(detect_signal_breakout(&history, 14_000, "wiki_views", WIKI_VIEWS_FLOOR).is_none());
        assert!(detect_signal_breakout(&history, 16_000, "wiki_views", WIKI_VIEWS_FLOOR).is_some());
    }

    #[test]
    fn zero_baseline_requires_twice_the_absolute_floor() {
        let history = vec![0; 14];
        assert!(detect_signal_breakout(&history, 7_000, "wiki_views", WIKI_VIEWS_FLOOR).is_none());
        assert!(detect_signal_breakout(&history, 10_001, "wiki_views", WIKI_VIEWS_FLOOR).is_some());
    }

    #[test]
    fn robust_detector_ignores_a_moderate_noisy_excursion_but_flags_a_spike() {
        let history = vec![
            9_000, 11_000, 9_500, 10_500, 8_900, 11_100, 9_400, 10_600, 9_100, 10_900, 9_300,
            10_700, 9_200, 10_800,
        ];
        let mean = history.iter().sum::<i64>() as f64 / history.len() as f64;
        let old_variance = history
            .iter()
            .map(|value| (*value as f64 - mean).powi(2))
            .sum::<f64>()
            / history.len() as f64;
        assert!(14_800.0 > mean + 2.0 * old_variance.sqrt());
        assert!(detect_signal_breakout(&history, 14_800, "wiki_views", WIKI_VIEWS_FLOOR).is_none());
        assert!(detect_signal_breakout(&history, 30_000, "wiki_views", WIKI_VIEWS_FLOOR).is_some());
    }

    #[test]
    fn ignores_negative_and_insufficient_observations() {
        let history = vec![10_000; 9]
            .into_iter()
            .chain(std::iter::once(-1))
            .collect::<Vec<_>>();
        assert!(
            detect_signal_breakout(&history, 100_000, "wiki_views", WIKI_VIEWS_FLOOR).is_none()
        );
    }
}
