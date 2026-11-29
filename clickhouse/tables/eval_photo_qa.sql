-- Reonic Field Appraisal Evaluation: Photo QA defect detection (787 photo evaluations across 252 unique assets)
CREATE TABLE IF NOT EXISTS eval_photo_qa
(
    scenario_id    String                 COMMENT 'Parent scenario ID',
    archetype      LowCardinality(String) COMMENT 'Scenario archetype',
    evaluated_at   DateTime64(3, 'UTC')   COMMENT 'Timestamp of benchmark run',
    photo_id       String                 COMMENT 'Photo ID within scenario (e.g. ph-1)',
    asset_key      LowCardinality(String) COMMENT 'Canonical image asset key across datasets',
    dataset        LowCardinality(String) COMMENT 'Source dataset (cellars, rooftops, hackathon, extra)',
    category       LowCardinality(String) COMMENT 'Ground-truth QA category (normal, obstacle, bad_lighting)',
    defect_type    LowCardinality(String) COMMENT 'Specific defect label or none',
    gt_is_defect   UInt8   DEFAULT 0      COMMENT '1 if ground-truth photo has a QA defect',
    pred_is_defect UInt8   DEFAULT 0      COMMENT '1 if Decision-1 flagged a QA defect',
    defect_prob    Float32 DEFAULT 0      COMMENT 'Decision-1 calibrated defect probability (0..1)',
    qa_correct     UInt8   DEFAULT 0      COMMENT '1 if predicted QA pass/fail matches ground truth'
)
ENGINE = MergeTree()
ORDER BY (dataset, category, gt_is_defect, scenario_id, photo_id)
COMMENT 'Per-photo QA defect evaluation across 252 real German cellar, rooftop, and hackathon site photos';
