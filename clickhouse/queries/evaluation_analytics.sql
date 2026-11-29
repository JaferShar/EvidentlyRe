-- Saved analytical queries for exploring Reonic benchmark evaluations in ClickHouse

-- 1. Accuracy & contradiction recall by scenario archetype
SELECT
    archetype,
    count() AS scenarios,
    sum(items_total) AS total_items,
    round(100.0 * sum(items_correct) / sum(items_total), 2) AS accuracy_pct,
    round(avg(total_ms) / 1000.0, 1) AS avg_latency_sec,
    sum(stage2_output_tokens) AS stage2_output_tokens
FROM eval_scenarios
GROUP BY archetype
ORDER BY accuracy_pct DESC;

-- 2. Stage-1 raw vs Stage-2 Decision-1 calibration reliability bins
SELECT
    concat(toString(intDiv(calibrated_confidence, 10) * 10), '-', toString(intDiv(calibrated_confidence, 10) * 10 + 10), '%') AS conf_bin,
    count() AS n_items,
    round(avg(calibrated_confidence), 1) AS avg_conf_pct,
    round(100.0 * avg(item_correct), 1) AS empirical_acc_pct,
    round(avg(calibrated_confidence) - 100.0 * avg(item_correct), 1) AS calibration_gap_pp
FROM eval_items
WHERE predicted_status != 'missing'
GROUP BY intDiv(calibrated_confidence, 10)
ORDER BY intDiv(calibrated_confidence, 10);

-- 3. Local deterministic quote verification breakdown (hallucination / number / negation catches)
SELECT
    local_quote_reason,
    count() AS n_quotes,
    round(100.0 * avg(item_correct), 1) AS item_acc_pct,
    round(avg(local_quote_score), 3) AS avg_local_f1,
    countIf(quote_grounded_legacy = 1) AS passed_legacy_check
FROM eval_items
WHERE local_quote_checked = 1
GROUP BY local_quote_reason
ORDER BY n_quotes DESC;

-- 4. Photo QA defect detection by dataset and category
SELECT
    dataset,
    category,
    count() AS photos,
    uniq(asset_key) AS unique_assets,
    round(100.0 * avg(qa_correct), 2) AS qa_accuracy_pct,
    round(avg(defect_prob), 3) AS avg_defect_prob
FROM eval_photo_qa
GROUP BY dataset, category
ORDER BY dataset, category;
