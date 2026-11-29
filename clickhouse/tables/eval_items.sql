-- Reonic Field Appraisal Evaluation: Per-item requirement decisions (3,076+ rows)
-- Includes Stage-1 raw confidence, Stage-2 Decision-1 calibrated confidence,
-- legacy quote grounding, AND Stage-3 local deterministic quote verification.
CREATE TABLE IF NOT EXISTS eval_items
(
    scenario_id              String                 COMMENT 'Parent scenario ID',
    archetype                LowCardinality(String) COMMENT 'Scenario archetype',
    subtype                  LowCardinality(String) COMMENT 'Scenario subtype',
    language                 LowCardinality(String) COMMENT 'Transcript language (en, de, bilingual)',
    heavy_noise              UInt8   DEFAULT 0      COMMENT '1 if scenario includes heavy noise',
    evaluated_at             DateTime64(3, 'UTC')   COMMENT 'Timestamp of benchmark run',
    item_id                  String                 COMMENT 'Official Reonic h360Offer item UUID',
    item_title               LowCardinality(String) COMMENT 'Checklist item title',
    segment_name             LowCardinality(String) COMMENT 'Checklist segment name',
    field_type               LowCardinality(String) COMMENT 'Field type (Radio, Checkbox, Freetext, Image)',
    required                 UInt8   DEFAULT 0      COMMENT '1 if required checklist item',
    expected_status          LowCardinality(String) COMMENT 'Ground-truth status (auto_filled, contradiction, missing)',
    predicted_status         LowCardinality(String) COMMENT 'Predicted status (auto_filled, contradiction, missing, needs_human)',
    expected_source          LowCardinality(String) COMMENT 'Ground-truth evidence modality (transcript, photo, both, none)',
    predicted_source         LowCardinality(String) COMMENT 'Predicted evidence modality',
    is_contradiction_gt      UInt8   DEFAULT 0      COMMENT '1 if item has a ground-truth speech-vs-photo contradiction',
    is_contradiction_pred    UInt8   DEFAULT 0      COMMENT '1 if pipeline flagged a contradiction',
    item_correct             UInt8   DEFAULT 0      COMMENT '1 if predicted status and value match ground truth',
    expected_value           String  DEFAULT ''     COMMENT 'Ground-truth value / values / photo IDs',
    predicted_value          String  DEFAULT ''     COMMENT 'Predicted value / values / photo IDs',
    raw_stage1_confidence    UInt8   DEFAULT 0      COMMENT 'Raw generative Stage-1 confidence (0..100)',
    calibrated_confidence    UInt8   DEFAULT 0      COMMENT 'Final calibrated Stage-2+3 confidence (0..100)',
    pre_guardrail_confidence UInt8   DEFAULT 0      COMMENT 'Decision-1 confidence before deterministic guardrails (0..100)',
    guardrail_capped         UInt8   DEFAULT 0      COMMENT '1 if deterministic guardrail capped confidence',
    contradiction_prob       Float32 DEFAULT 0      COMMENT 'Decision-1 contradiction probability (0..1)',
    missing_prob             Float32 DEFAULT 0      COMMENT 'Decision-1 missing-evidence probability (0..1)',
    option_valid             UInt8   DEFAULT 1      COMMENT '1 if Radio/Checkbox value is within allowed schema options',
    photo_ids_valid          UInt8   DEFAULT 1      COMMENT '1 if all referenced photo IDs exist in visit manifest',
    quote_grounded_legacy    UInt8   DEFAULT 0      COMMENT 'Legacy global bag-of-words quote grounding flag',
    quote_overlap_legacy     Float32 DEFAULT 0      COMMENT 'Legacy global bag-of-words overlap (0..1)',
    local_quote_checked      UInt8   DEFAULT 0      COMMENT '1 if local sliding-window verifier checked a transcript quote',
    local_quote_verified     UInt8   DEFAULT 0      COMMENT '1 if local verifier passed (F1>=0.80, numbers & negations match)',
    local_quote_reason       LowCardinality(String) DEFAULT '' COMMENT 'Local verification reason (ok, not_found, number_mismatch, negation_mismatch)',
    local_quote_score        Float32 DEFAULT 0      COMMENT 'Best local sliding-window token F1 score (0..1)',
    local_quote_details      String  DEFAULT ''     COMMENT 'Human-readable mismatch detail from local verifier',
    evidence_quote           String  DEFAULT ''     COMMENT 'Extracted transcript evidence quote',
    matched_photo_count      UInt8   DEFAULT 0      COMMENT 'Number of matched site photos'
)
ENGINE = MergeTree()
ORDER BY (archetype, field_type, expected_status, scenario_id, item_id)
COMMENT 'Per-requirement evaluation decisions with Stage-1, Decision-1 calibration, and local quote verification';
