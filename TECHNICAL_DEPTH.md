# Technical Depth & Algorithmic Architecture

This document summarizes the core algorithms, multimodal verification loops, deterministic engineering engines, and CAD/image-generation guardrails built for the **Reonic Field Appraisal & Heat Pump Placement Copilot**.

Our core engineering principle across every subsystem is **strict separation of probabilistic AI perception from deterministic engineering truth**, backed by **calibrated probabilities** and **automated closed-loop verification** (assertions, quote grounding, and OCR).

---

## 1. End-to-End System Architecture

```mermaid
flowchart LR
    subgraph Field["1. Live Field Capture (app/)"]
        MIC["Mic AudioWorklet<br/>24 kHz PCM + RMS"] --> WS["Zero-Dep RFC 6455<br/>WS Proxy (Node 24)"]
        WS --> GRAD["Gradium Real-Time ASR<br/>+ Semantic VAD"]
        GRAD --> DIAR["3-Stage Acoustic Diarization<br/>Gemini 4 + Decision-1"]
        PHOTOS["Site Photos"] --> CHK["3-Stage Multimodal<br/>Checklist Deduction"]
        DIAR --> CHK
    end

    subgraph Placement["2. Engineering Feasibility (placement_prototype/)"]
        PHOTOS --> VIS["Single-Photo Metric Mapping<br/>Gemini 4 (JSON Schema)"]
        DIAR --> TREQ["Transcript Spec Extractor<br/>+ Anti-Guessing Flags"]
        CAT["Open Catalog<br/>9,953 KEYMARK HP + 21,677 CEC PV"] --> ENG["Deterministic Feasibility<br/>& 2D Placement Optimizer"]
        VIS --> ENG
        TREQ --> ENG
    end

    subgraph CAD["3. Split-Responsibility CAD & Visual Rendering"]
        ENG --> SPEC["Step 1: scene.json<br/>(Single Source of Truth)"]
        SPEC --> SVG["Deterministic 1600x1000 SVG<br/>+ Step 7 Loud Assertions"]
        SVG --> RAST["Headless Chromium / Cairo<br/>1600x1000 Rasterizer"]
        RAST --> NB["Nano Banana 2.1<br/>Prompt B Overlay Re-Style"]
        NB --> OCR["Closed-Loop OCR Check<br/>Image Text vs scene.json"]
        ENG --> OVER["PIL Spatial Guide Overlay"] --> NBP["Nano Banana 2.1<br/>Photorealistic Site Edit"]
    end
```

---

## 2. Real-Time Audio Pipeline & Zero-Dependency WebSocket Proxy

Implemented in [app/gradium-stt.js](app/gradium-stt.js), [app/audio-utils.js](app/audio-utils.js), and [app/server.mjs](app/server.mjs).

### 2.1 Browser AudioWorklet Linear Resampling & RMS Tracking
- Captures mono microphone audio on the audio rendering thread using a custom inline `AudioWorkletProcessor` (`pcm-24k-processor`) with a `ScriptProcessorNode` fallback.
- Resamples arbitrary hardware sample rates (44.1 / 48 kHz) down to **24 kHz 16-bit signed PCM** in fixed **1,920-sample (80 ms)** frames using fractional-offset linear interpolation while tracking per-frame and rolling 800 ms **root-mean-square (RMS)** acoustic energy.
- **Semantic VAD Turn Finalization**: Combines Gradium's dual-horizon (`1.0 s` and `2.0 s`) `inactivity_prob` stream with punctuation-aware adaptive thresholds (`0.78` when ending with `.!?`, `0.88` otherwise) and streak/silence timers (`>= 5` consecutive inactive frames or `> 1,600 ms` silence) to commit crisp speaker turns without mid-sentence splits.

### 2.2 Zero-Dependency RFC 6455 WebSocket Server & Proxy
- [app/server.mjs](app/server.mjs) implements a complete RFC 6455 WebSocket server from scratch using only Node 24 built-ins (`node:http`, `node:crypto`):
  - SHA-1 `Sec-WebSocket-Accept` upgrade handshake.
  - Full frame decoder supporting 7-bit, 16-bit, and 64-bit payload lengths, client-to-server 4-byte XOR unmasking, ping/pong keepalives, and multi-frame continuation reassembly.
  - Buffers up to 40 incoming binary PCM frames while the upstream TLS WebSocket to `wss://{region}.api.gradium.ai/api/speech/asr` completes its `setup` → `ready` handshake so zero opening syllables are dropped.

---

## 3. Three-Stage Calibrated Acoustic Diarization & Multimodal Checklist Deduction

Implemented in [app/server.mjs](app/server.mjs).

### 3.1 Acoustic-Anchor + Zero-Output-Token Speaker Diarization
Standard LLM diarization suffers from uncalibrated confidence scores and text-only role guessing. We use a **three-stage acoustic + probabilistic calibration pipeline**:
1. **Appraiser Voice Reference Anchor & Mic Proximity Baseline**: Before the walkthrough, the Appraiser records a short task brief. We encode it client-side to 16 kHz RIFF WAV (`audio-utils.js`) and compute `appraiserBaselineRms`. During the live visit, each turn's RMS ratio (`turnRms / appraiserBaselineRms`) acts as a physical proximity cue (the person holding the phone is consistently ~0.75×–1.4× baseline; the homeowner is typically `< 0.6×`).
2. **Acoustic Grounding (`gemini-4-hydrogen`)**: Passes both the Appraiser Voice Anchor clip and full session WAV plus timestamped photo captures to produce a draft diarized transcript.
3. **Batch Probability Calibration (`gemini-decision-1`, 0 Output Tokens)**: Evaluates up to 500 speaker turns in a single **Gemini Decisions API** (`v1beta/decisions`) call over the shared audio + transcript context with `0` generated output tokens. For every turn, it extracts true calibrated probability distributions across `{Appraiser, Homeowner, Partner, Unclear_or_Overlap}`, computes the **top-2 probability margin** ($p_{(1)} - p_{(2)}$), detects cross-model disagreements between Gemini 4 and Decision-1, and automatically flags any turn with `calibratedConf < 0.78` or `margin < 0.25` for 1-tap human review.

### 3.2 Grounded Multimodal Checklist Deduction & Contradiction Detection
When auto-filling the inspection checklist from transcript + site photos (`/api/checklist/deduce`):
- **Stage 1 (Structured Extraction + Cross-Modal Contradiction Detection)**: `gemini-4-hydrogen` cross-checks spoken homeowner claims against visual ground truth in site photos (e.g., homeowner says the meter cabinet needs no work vs. photo showing legacy porcelain fuses / wooden backboard violating **VDE-AR-N 4100**), outputting `status: "contradiction"` with separate `spokenValue`, `photoValue`, and `recommendedValue`.
- **Stage 2 (Batch Calibration via `gemini-decision-1`)**: In a single zero-output-token call over the shared multimodal context, runs typed decision queries tailored to each field type:
  - `Radio`: calibrated `choice` over exact schema options + `missing_or_unclear`, paired with an independent binary `noul` contradiction detector.
  - `Checkbox`: independent per-option `noul` probability $P(\text{applies})$.
  - `Image`: per-photo-slot `noul` relevance scoring with Stage-1 photo prioritisation and consecutive `12`-photo batching (`app/verify/photoPriority.mjs`) so matched photos at index `>= 12` are never dropped.
  - `Freetext`: 4-level ordinal grounding rubric (`score` $\in [0, 3]$) normalized into a calibrated percentage.
- **Stage 3 (Deterministic Grounding Guardrails)**:
  - **Local Sliding-Window Quote Verification** (`app/verify/quoteCheck.mjs`): normalizes NFKC/lowercase, unifies decimal `,`/`.` and splits units (`kW`, `kWp`, `kWh`, `cm`, `m`, `mm`, `°`, `%`, `A`, `V`, `L`, `€`), searches the hinted segment and its `±1` neighbours first, scores sliding windows (quote length `±20%`, spanning up to two adjacent segments) requiring token F1 `>= 0.80`, verifies exact multiset number equality (including EN/DE number words `0–20`) and EN/DE negation parity, and checks that any numeric item value appears in the verified window. Mismatches cap confidence at `0.4` (`40%`), set `status: "needs_human"`, and restore the verbatim original transcript window as evidence (`not_found` caps at `0.3` / `30%`).
  - **Schema & Asset Whitelisting**: enforces allowed enum options (capping at `50%` on violations) and filters hallucinated photo IDs against the loaded manifest.
  - **NaN-Safe Catalog Loading** (`app/verify/catalogLoader.mjs` + `allow_nan=False` in `download_catalog.py`): guarantees strict JSON validity across the 9,953 KEYMARK heat pumps and 21,677 CEC PV modules.

---

## 4. Open Equipment Catalog & Multi-Component Physical Geometry

Implemented in [placement_prototype/scripts/download_catalog.py](placement_prototype/scripts/download_catalog.py) and [placement_prototype/data/catalog.json](placement_prototype/data/catalog.json).

- **Real Open European & US Datasets**: Automates ingestion of **9,953 European KEYMARK heat pump records** (`RE-Lab-Projects/hplib`) and **21,677 NREL SAM CEC PV modules**, paired with curated German residential heat pumps (Vaillant, Viessmann, Bosch, Stiebel Eltron, Daikin) containing verified 2025/2026 planning-datasheet dimensions, airflow/service clearances, weights, sound power (`dB(A)`), max flow temperatures, and R290 protection radii.
- **Explicit Multi-Component Shape Modeling (`footprint_shape` + `footprint_components`)**: Instead of collapsing complex assemblies into misleading bounding boxes, models support `"rectangle"`, `"circle"`, and `"split_cylinder_rect"` assemblies with local-coordinate sub-components (e.g., the Bosch Compress 5800i AW AWE 12 E indoor system is modeled as a floor-standing **circular Ø 600 mm × 1490 mm 200L DHW cylinder** paired with a **wall-mounted rectangular 485 × 398 × 700 mm hydrobox** elevated at `680 mm`).

---

## 5. Transcript-Grounded Deterministic Feasibility & 2D Placement Optimizer

Implemented in [placement_prototype/scripts/feasibility_engine.py](placement_prototype/scripts/feasibility_engine.py) and [placement_prototype/scripts/transcript_extractor.py](placement_prototype/scripts/transcript_extractor.py).

### 5.1 Anti-Guessing Selection Policy & Copilot Flags
Rather than silently guessing a heat pump model when consultation data is incomplete, the engine computes a strict `selection_mode`:
- `matched_from_transcript`: Clear thermal sizing + brand/constraint alignment with physical feasibility.
- `needs_user_choice`: Missing heat load (`kW`), unnamed brand, or tied candidates — refuses to commit to a single guess and surfaces all physically compliant catalog models for user selection.
- `blocked`: Hard terrain/safety blockers (e.g., `ground_slope_deg > 12°` or zero contiguous level zones).

Cross-modal inspection produces deduplicated **Reonic Copilot Flags** categorized into `missing`, `conflicting` (e.g., transcript claims "flat garden" vs. photo showing a `~32°` eroded embankment; neighbor distance mismatch $> \max(3.0\text{ m}, 0.45 \cdot d_{\max})$), and `overlooked` (e.g., R290 propane requested while ground-level basement windows/vents visible in the photo went unmentioned).

### 5.2 Constrained 2D Placement Grid Search & Regulatory Rule Engine
For every matching catalog unit and every candidate zone:
1. **Oriented Footprint & 2D Grid Search** (`_place_unit_in_zone`): Rotates `(width_m, depth_m)` by `unit_facing_deg` $\in \{0°, 90°, 180°, 270°\}$, locks the rear face to the required `rear_wall` clearance, and evaluates an **11×11 spatial candidate grid** maximizing:
   $$\text{score}(x, y) = 3.0 \cdot \min\!\left(d_{\text{R290}}(x, y),\; r_{\text{R290}} + 1.2\right) - 0.25 \cdot \left\|\mathbf{c}_{\text{unit}}(x,y) - \mathbf{c}_{\text{zone}}\right\|_2$$
   where $d_{\text{R290}}$ is exact axis-aligned rectangle-to-point Euclidean distance to the nearest ground-level opening (`basement_window`, `door`, `drain_vent`).
2. **Deterministic Engineering Checks**:
   - **Physical footprint** vs. candidate pad dimensions.
   - **Oriented clearance envelope** (`front_discharge`/`front_service`, `rear_wall`, `left_side`, `right_side`) against visible site bounds.
   - **R290 Propane Protection Zone** ($\ge 1.0\text{ m}$ to unsealed ground-level openings, with automatic R32 fallback eligibility when R290 zones are blocked).
   - **Acoustic / TA Lärm Neighbor Setback** (prefers tape-measured transcript distance over photo estimate; boosts quieter units when `noise_sensitivity_high=true`).
   - **Indoor Ceiling Height & Carry-In Passage Verification**: Checks both room ceiling height and narrowest doorway/stair-beam transport clearance (`narrowest_passage_width_cm × narrowest_passage_height_cm`), explicitly accounting for split-piece delivery (`600 mm` cylinder diameter) vs. monolithic 1.9 m towers that require tilting.

---

## 6. Split-Responsibility Metric Draughtsman CAD Pipeline

Implemented across [i18n.py](placement_prototype/scripts/i18n.py), [scene_spec.py](placement_prototype/scripts/scene_spec.py), [blueprint_svg.py](placement_prototype/scripts/blueprint_svg.py), [svg_rasterizer.py](placement_prototype/scripts/svg_rasterizer.py), [technical_drawing.py](placement_prototype/scripts/technical_drawing.py), and [ocr_verify.py](placement_prototype/scripts/ocr_verify.py).

LLMs are notoriously unreliable at raw SVG coordinate math, label spacing, and legend consistency. We eliminate generative geometry hallucinations by splitting responsibilities into **four deterministic + verified stages**:

### 6.1 Stage 1 — Single Source of Truth (`scene.json`)
- The LLM (via `extract_scene_json_with_llm`) or offline builder (`build_scene_spec_from_analysis`) outputs **only** a Pydantic-validated `DraughtsmanSceneSpec` (`scene.json`) containing canonical IDs, circled tags (`①②③…`), shapes (`rect | circle | line | point`), metric coordinates from top-left inner wall corner `(0, 0)`, mounting (`floor | wall`), data provenance (`manufacturer | estimated`), and per-element uncertainty (`uncertainty_m`).
- **Physical Grounding Rules Baked into `scene.json`**:
  - Wall-mounted devices (`mount="wall"`) are snapped to their host wall at `rear_clearance` (`0.00–0.05 m`) and never float in the room.
  - Floor-standing devices are constrained inside the pad bounds (overhangs are explicitly flagged rather than hidden).
  - Real object colours (e.g., `"red expansion vessel"`) are stored strictly as text in `real_color` and never encoded using semantic hazard red.
  - **Uncertainty-Aware Verdict Thresholding**: Every geometric check computes $\text{margin} = \text{available} - \text{required}$; whenever $|\text{margin}| < \text{uncertainty}_m$, status is forced to `VERIFY` (`PRÜFEN`), preventing false-positive `OK` badges on photo-estimated measurements.

### 6.2 Stage 2 — Deterministic 1600×1000 SVG Compiler & Loud Step 7 Assertions
- **Unified Metric Scale (`px_per_m`)**: Computes one constant integer scale (`px_per_m`) shared identically by **both top-down plan axes AND the side-panel elevation view**, guaranteeing exact pixel-to-metre parity (`pixel = origin + metres × px_per_m`) across plan and elevation.
- **Fixed Print-Ready Layout**: `1600×1000 px` white-paper light print theme (`plan: x 40–1180`, `panel: x 1210–1580`), single sans-serif font (`>= 11 px` body text), real CAD dimension lines (`~` prefix strictly on estimated room dimensions, exact integer `mm` on manufacturer devices, 2-decimal `m` on rooms).
- **Fixed 6-Color Semantic Palette & Auto-Generated Legend**: Solid green (new device), teal outline + light hatch (pad), blue dashed outline-only (service zone), grey (obstacles/existing), red dashed outline-only (R290/hazard), purple (photo viewpoint). The legend is compiled strictly from `used_styles` tracked during rendering.
- **2D Collision-Free Label Solver (`_LabelPlacer`)**: Evaluates candidate positions plus expanding radial search rings (`46, 78, 115, 155 px` at 45° increments) against all labels, solid geometry, dimension lines, and axis bands; automatically emits anchored leader lines bound via `data-id` and `data-for` attributes.
- **Full Parameterized i18n (`en` | `de`)**: Zero hardcoded strings — every label comes from one lookup table (`i18n.STRINGS`) and every number passes through `format_number()` (dot decimals + ISO dates in `en`; comma decimals + DIN 5008 dates + German HVAC terms like *Wartungsbereich*, *Fliesenpodest*, *Ausdehnungsgefäß* in `de`).
- **Fail-Loud Post-Render Assertions (`BlueprintValidationError`)**: Every rendered SVG is parsed as XML and programmatically checked before output:
  1. Exact `1600×1000` canvas & layout geometry.
  2. Every element's rendered pixel size equals `metres × px_per_m` within `±1 px`.
  3. Wall-mounted devices touch their wall (`<= rear_clearance + 0.01 m`).
  4. `set(legend_entries) == used_styles` (no missing or phantom legend items).
  5. Plan and elevation share the exact same `px_per_m`.
  6. Zero text truncation (`"…"` or `"..."`) anywhere in the SVG.
  7. Every `scene.json` ID exists as a `data-id`, and every label `data-for` resolves to a valid element ID.
  8. Every verdict check obeys the `|margin| < uncertainty_m` → `VERIFY` rule.

### 6.3 Stage 3 — Pixel-Exact SVG Rasterization & Overlay-Safe Prompt B Re-Styling
- [svg_rasterizer.py](placement_prototype/scripts/svg_rasterizer.py) renders the validated 1600×1000 SVG to an exact 1600×1000 PNG (`cairosvg` → `resvg_py` → headless Chrome/Edge browser vector engine).
- [technical_drawing.py](placement_prototype/scripts/technical_drawing.py) passes **only** this 1600×1000 rasterized **Master Drawing** and the strict overlay-safe **Prompt B** to `gemini-nano-banana-2.1` (omitting `aspect_ratio` so the model preserves the master's native aspect ratio). Prompt B restricts the image model strictly to CAD line-weight polish, paper texture, hatching, and interior symbol detail while forbidding moving, resizing, translating, or inventing any element or text.

### 6.4 Stage 4 — Closed-Loop OCR Verification Against `scene.json`
- [ocr_verify.py](placement_prototype/scripts/ocr_verify.py) closes the loop on generative image rendering by extracting verbatim visible text and measurements from the final technical drawing image (via `gemini-4-hydrogen` structured OCR, with `pytesseract` fallback) and verifying them against expected tokens compiled directly from `scene.json` + `i18n.format_number()`:
  - Verifies room dimensions, ceiling height, manufacturer, exact device/component `mm` dimensions, circular `Ø` diameters, front clearances, key obstacle labels, and locale decimal separator consistency.
  - **Proven in live testing**: Achieved **100.0% OCR verification** on 4 of 5 regenerated Prompt B drawings (`walkway_dual_windows`, `side_yard_lawn`, `basement_boiler_room` Vaillant & Viessmann) and **automatically caught a real generative digit hallucination** (`~3.80 m` misrendered as `~3.00 m`) on the 5th drawing, surfacing the discrepancy directly in the dashboard's OCR badge and JSON audit log (`output/ocr/`).

---

## 7. Spatially Guided Photorealistic Placement & Interactive Verification UI

Implemented in [photo_overlay.py](placement_prototype/scripts/photo_overlay.py), [run_pipeline.py](placement_prototype/scripts/run_pipeline.py), [build_report.py](placement_prototype/scripts/build_report.py), and [serve_dashboard.py](placement_prototype/scripts/serve_dashboard.py).

- **Two-Image Spatially Constrained Photo Editing**: Rather than prompting an image model with text alone, we first render a PIL translucent bounding-box guide (`target_placement`, `r290_hazard`, `blocker`) over the original site photograph and pass both images to `gemini-nano-banana-2.1` so the placed heat pump lands in the exact compliant zone while respecting scale, lighting, and perspective.
- **Synchronized Live Device Switching**: Every feasible catalog option has its own precomputed `scene.json`, validated 1600×1000 SVG, rasterized technical plan, Prompt B, photo overlay, and on-demand live rendering endpoints (`POST /api/render`, `POST /api/render-drawing`) — switching devices immediately updates the photo comparison slider, CAD SVG, Technical Drawing, engineering checks, `scene.json` inspector, and OCR verification badge in lockstep.
