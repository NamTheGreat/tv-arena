pub fn calculate_delta(current: i64, previous: i64) -> f64 {
    if previous > 0 {
        let raw = (((current - previous) as f64 / previous as f64) * 1000.0).round() / 10.0;
        raw.clamp(-99999.0, 99999.0)
    } else {
        0.0
    }
}

pub fn is_tv_description(desc: &str, extract: &str, slug: &str) -> bool {
    // Check suffix fast-path before allocating lowercased copies of desc and extract.
    if slug.ends_with("_(TV_series)") || slug.ends_with("_(American_TV_series)") {
        return true;
    }

    let desc_lower = desc.to_lowercase();
    let extract_lower = extract.to_lowercase();

    // Exclude novels, films, or albums unless television is explicitly stated
    let is_non_tv = (desc_lower.contains("novel")
        || desc_lower.contains("book")
        || desc_lower.contains("film")
        || desc_lower.contains("album")
        || desc_lower.contains("video game"))
        && !desc_lower.contains("television")
        && !desc_lower.contains("tv series");

    if is_non_tv {
        return false;
    }

    desc_lower.contains("television")
        || desc_lower.contains("tv series")
        || desc_lower.contains("tv show")
        || desc_lower.contains("sitcom")
        || extract_lower.contains("television series")
        || extract_lower.contains("tv series")
        || extract_lower.contains("television drama series")
        || extract_lower.contains("american television")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_calculate_delta() {
        assert_eq!(calculate_delta(150, 100), 50.0);
        assert_eq!(calculate_delta(50, 100), -50.0);
        assert_eq!(calculate_delta(100, 100), 0.0);
        assert_eq!(calculate_delta(100, 0), 0.0);
    }

    #[test]
    fn test_is_tv_description() {
        assert!(is_tv_description(
            "American television series",
            "Severance is an American science fiction psychological thriller television series",
            "Severance"
        ));
        assert!(is_tv_description(
            "Television sitcom",
            "The Bear is a comedy drama series",
            "The_Bear"
        ));
        assert!(is_tv_description("", "", "Severance_(TV_series)"));
        // Negative tests
        assert!(!is_tv_description(
            "1998 novel by author",
            "The book was released in 1998",
            "Dark"
        ));
        assert!(!is_tv_description(
            "2015 feature film",
            "A film directed by...",
            "Wednesday"
        ));
    }
}
