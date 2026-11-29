-- Reonic Field Appraisal Evaluation: Scenario-level summary (100 scenarios)
-- Follows ClickHouse best practices:
--   schema-pk-cardinality-order: low-to-high cardinality ORDER BY
--   schema-types-lowcardinality: LowCardinality(String) for categorical enums
--   schema-types-minimize-bitwidth: UInt8 / UInt16 / UInt32 / Float32
--   schema-types-avoid-nullable: DEFAULT values instead of Nullable
CREATE TABLE IF NOT EXISTS eval_scenarios
(
    scenario_id          String                 COMMENT 'Unique scenario identifier (e.g. sc-001-clean_full)',
    scenario_index       UInt16                 COMMENT '1-based benchmark index (1..100)',
    archetype            LowCardinality(String) COMMENT 'Scenario archetype (clean_full, contradiction, pv_only, hp_only, etc.)',
    subtype              LowCardinality(String) COMMENT 'Scenario subtype (standard_sfh, solar_thermal_decoy, etc.)',
    language             LowCardinality(String) COMMENT 'Transcript language (en, de, bilingual)',
    heavy_noise          UInt8   DEFAULT 0      COMMENT '1 if heavy conversational noise/distractors injected',
    customer             String  DEFAULT ''     COMMENT 'Synthetic homeowner name',
    code                 String  DEFAULT ''     COMMENT 'Appraisal reference code',
    evaluated_at         DateTime64(3, 'UTC')   COMMENT 'Timestamp when benchmark run finished',
    stage0_ms            UInt32  DEFAULT 0      COMMENT 'Stage 0 block relevance latency (ms)',
    stage1_ms            UInt32  DEFAULT 0      COMMENT 'Stage 1 multimodal extraction latency (ms)',
    stage2_ms            UInt32  DEFAULT 0      COMMENT 'Stage 2 Decision-1 calibration latency (ms)',
    total_ms             UInt32  DEFAULT 0      COMMENT 'End-to-end pipeline latency (ms)',
    stage2_questions     UInt16  DEFAULT 0      COMMENT 'Number of Decision-1 questions batched in Stage 2',
    stage1_input_tokens  UInt32  DEFAULT 0      COMMENT 'Stage 1 Gemini 4 input tokens',
    stage1_output_tokens UInt32  DEFAULT 0      COMMENT 'Stage 1 Gemini 4 output tokens',
    stage1_thought_tokens UInt32 DEFAULT 0      COMMENT 'Stage 1 Gemini 4 thinking tokens',
    stage2_input_tokens  UInt32  DEFAULT 0      COMMENT 'Stage 2 Decision-1 input tokens',
    stage2_output_tokens UInt32  DEFAULT 0      COMMENT 'Stage 2 Decision-1 output tokens (0 for Decisions API)',
    gt_pv                UInt8   DEFAULT 0      COMMENT 'Ground-truth PV block relevance',
    pred_pv              UInt8   DEFAULT 0      COMMENT 'Predicted PV block relevance',
    pv_prob              Float32 DEFAULT 0      COMMENT 'Decision-1 calibrated PV probability',
    gt_hp                UInt8   DEFAULT 0      COMMENT 'Ground-truth Heat Pump block relevance',
    pred_hp              UInt8   DEFAULT 0      COMMENT 'Predicted Heat Pump block relevance',
    hp_prob              Float32 DEFAULT 0      COMMENT 'Decision-1 calibrated HP probability',
    gt_grid              UInt8   DEFAULT 0      COMMENT 'Ground-truth Grid Registration block relevance',
    pred_grid            UInt8   DEFAULT 0      COMMENT 'Predicted Grid Registration block relevance',
    grid_prob            Float32 DEFAULT 0      COMMENT 'Decision-1 calibrated Grid probability',
    block_exact_match    UInt8   DEFAULT 0      COMMENT '1 if predicted active block set exactly matches ground truth',
    items_total          UInt16  DEFAULT 0      COMMENT 'Total evaluated ground-truth checklist items in scenario',
    items_correct        UInt16  DEFAULT 0      COMMENT 'Checklist items answered accurately',
    item_accuracy_pct    Float32 DEFAULT 0      COMMENT 'Scenario-level item accuracy percentage (0..100)',
    photo_count          UInt8   DEFAULT 0      COMMENT 'Number of attached site photos',
    contradiction_count  UInt8   DEFAULT 0      COMMENT 'Number of contradictions predicted in scenario',
    summary              String  DEFAULT ''     COMMENT 'Model-generated visit summary'
)
ENGINE = MergeTree()
ORDER BY (archetype, language, evaluated_at, scenario_id)
COMMENT 'Benchmark evaluation runs across 100 residential PV + Heat Pump site appraisal scenarios';
