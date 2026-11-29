# Evidently

Residential solar PV and heat pump installers spend 30–60 minutes on every site visit juggling homeowner conversations, unlabeled site photos, and 50+ technical checklist fields—where one missed legacy meter cabinet or misheard measurement causes costly change orders. **Evidently** turns live site-visit audio and photos into verified, contradiction-checked Reonic `h360Offer` checklists, clearance-validated placement blueprints, and photorealistic equipment previews. Planners only review flagged conflicts and gaps instead of transcribing notes by hand.

## Workflow

- **1. Field Capture (`/phone`):** Consultant records a short pre-brief (which doubles as a voice anchor), captures site photos, and runs live EN/DE speech-to-text via Gradium ASR.
- **2. Multimodal Deduction & Calibration:** `gemini-4-hydrogen` extracts structured answers, verbatim quotes, and speech-vs-photo contradictions; `gemini-decision-1` (`0` output tokens) scores block relevance, photo matches, and per-item probabilities in a single pass.
- **3. Deterministic Verification:** Local sliding-window quote checks verify token overlap (`>= 0.80`), EN/DE numbers (`6 kW → 8 kW`), and negations (`nicht` / `not`), downgrading unverified claims to `needs_human` while restoring original transcript text.
- **4. Planner Review & Client Output (`/desktop`):** Planners resolve side-by-side amber conflict cards, inspect provenance and the evidence graph, generate R290/clearance-checked SVG blueprints + `gemini-nano-banana-2.1` site renders, and export checklists or follow-up emails.
- **5. Evaluation Analytics (`clickhouse/`):** All 100 benchmark scenarios (3,076 checklist decisions, 252 site photos) sync to ClickHouse Cloud for live SQL & MCP error analysis.

---

## APIs, Models, Frameworks & Tools Used

### Partner Integrations (4 Partners)

#### 1. Google (Gemini & Antigravity)
> **1-Page Visual Deep Dive:** See **[Evidently_Google_Gemini_Antigravity_Showcase.pdf](Evidently_Google_Gemini_Antigravity_Showcase.pdf)** for a single-page breakdown (with real project screenshots, ROC curves, Nano Banana 2.1 renders, and CAD plans) of where and how we use Google Gemini & Antigravity to stand out.

| Capability | Model / Tool | Role in Evidently |
| :--- | :--- | :--- |
| **Multimodal Extraction & Critics** | **`gemini-4-hydrogen`** (Interactions API `v1`, Pydantic / JSON Schema) | Pre-brief parsing, acoustic speaker diarization from raw WAV + voice anchor, transcript + photo checklist deduction, speech-vs-photo contradiction detection, 2D metric site-survey extraction, **Pass-2 Visual Critic**, and **Closed-Loop CAD OCR Verifier** |
| **Zero-Token Calibrated Scoring** | **`gemini-decision-1`** (Decisions API `v1beta`, `0` output tokens) | Evaluates up to 1,000 independent `choice`, `noul` (yes/no), and `score` questions over shared audio/photo/transcript inputs in a single pass (`0.99 s/visit`, `0` output tokens) for true `[0, 1]` probabilities, Stage-0 block pruning, Photo QA, and conflict gating |
| **Photorealistic Editing & Synthetic Data** | **`gemini-nano-banana-2.1`** (Interactions API `v1`, Image Edit/Gen) | Two-image spatially guided heat pump & PV roof placement obeying R290 no-go zones and skylight/chimney cutouts, Prompt-B CAD re-styling, plus synthetic German cellar/rooftop benchmark photo generation |
| **Low-Latency Fallback** | **`gemini-3.5-flash-lite`** (Interactions API `v1`) | Sub-second live speaker turn tagging fallback and text-only brief parsing |
| **Demo Media Audio** | **`gemini-3.8-flash-tts`** & **`lyria-3.5`** (Interactions API `v1`) | Automated studio voiceover narration and custom instrumental score for the demo video pipeline (`demo_video/`) |
| **Agentic IDE & CAD Rasterization** | **Google Antigravity** + **`gemini-api-docs` MCP** + **Headless Chrome** | End-to-end engineering on 100% current Interactions/Decisions APIs (zero deprecated patterns) plus pixel-exact `1600×1000` vector CAD rasterization |

#### 2. Gradium
| Capability | Technology | Role in Evidently |
| :--- | :--- | :--- |
| **Real-Time Speech-to-Text** | **Gradium Real-Time ASR** (`wss://eu.api.gradium.ai/api/speech/asr`) | Live streaming 24 kHz PCM EN/DE transcription from the mobile field app (`/phone`) with dual-horizon (`1.0 s` / `2.0 s`) Semantic VAD (`inactivity_prob`) via a zero-dependency Node.js RFC 6455 WebSocket proxy |

#### 3. ClickHouse
| Capability | Technology | Role in Evidently |
| :--- | :--- | :--- |
| **Evaluation Warehouse & Agent Querying** | **ClickHouse Cloud** (Query API + Hosted **ClickHouse MCP Server**) | Hosts 3 MergeTree benchmark tables (`eval_scenarios`, `eval_items`, `eval_photo_qa` — 3,963 rows across 100 scenarios) for live SQL/MCP error analysis, calibration curves, and quote-verification audits (`clickhouse/`) |

#### 4. Aikido Security
| Capability | Technology | Role in Evidently |
| :--- | :--- | :--- |
| **Application & Repo Security** | **Aikido Security** | Automated SAST, secret detection, and open-source dependency / vulnerability scanning across the codebase |

### Core Runtime & Open Datasets

| Category | Technology | Role in Evidently |
| :--- | :--- | :--- |
| **Backend Server** | **Node.js 24** (ESM, zero npm runtime dependencies) | Built-in `node:http`, `node:https`, `node:crypto`, `node:test`, custom RFC 6455 WS proxy, local LAN HTTPS cert helper, and deterministic verification modules (`app/verify/`) |
| **Frontend UI** | **Vanilla HTML / CSS / ES Modules**, Browser **AudioWorklet**, `force-graph` | Three integrated apps: `/phone` (mobile capture), `/desktop` (planner appraisal workbench + interactive evidence graph + placement showcase), and `/checklist` (standalone deduction view) |
| **Placement & Catalogs** | **Python 3.11+**, `pandas`, `Pillow`, `pytest`, **KEYMARK (`hplib`)** & **NREL SAM CEC** | 9,953 European KEYMARK heat pumps + 21,677 NREL CEC PV modules + 2,343 inverters; pure-NumPy 2D homography, deterministic R290/acoustic/clearance checks, and exact-scale SVG blueprint generation |

---

## Why Calibrated Confidence Matters (and How We Built It)

Standard LLM pipelines ask a generative model to output `"confidence": 0.95` inside JSON. In practice, generative self-estimates are systematically overconfident—a costly failure mode in energy-retrofit appraisals where missing a legacy wooden meter cabinet (**VDE-AR-N 4100**) or an **R290 propane window clearance** triggers expensive rework.

Our **3-Stage Calibrated Confidence Engine** in [app/server.mjs](app/server.mjs) separates extraction, calibration, and deterministic verification:

1. **Stage 1 — Rich Multimodal Extraction (`gemini-4-hydrogen`):**
   * Extracts structured values, verbatim quotes, visual inspection notes, and speech-vs-photo contradictions from raw audio, transcripts, and photos via the **Interactions API** directly onto Reonic's official `h360Offer` template (`data_reonic_big_hack/checklist.example.en.json`).
2. **Stage 2 — Single-Pass Calibrated Scoring (`gemini-decision-1`, `0` Output Tokens):**
   * Feeds the shared audio/photos/transcript once into `POST /v1beta/decisions` and batches every question into a single pass:
     * **Stage 0 Block Pruning:** Binary `noul` checks for PV, Heat Pump, and Grid Registration (immune to solar-thermal decoys).
     * **Photo Prioritisation ([app/verify/photoPriority.mjs](app/verify/photoPriority.mjs)):** Sorts Stage-1 matched photos first (highest match score descending) before applying the `12`-photo Decision-1 budget, and splits `> 12` Stage-1 matches into consecutive batches so matched photos are never silently dropped.
     * **Field-Typed Scoring:** `Radio` (`choice` over exact options + explicit `missing_or_unclear` + `noul` contradiction check), `Checkbox` (per-option `noul`), `Image` (per-photo `noul` keyed by photo ID), and `Freetext` (4-level `score` rubric).
     * **Acoustic Speaker Diarization (`/api/gemini/verify-speakers`):** Combines an Appraiser voice anchor clip + microphone RMS proximity ratio + full session WAV to flag low-margin speaker turns (`confidence < 0.78` or top-2 margin `< 0.25`).
3. **Stage 3 — Deterministic Verification Guardrails:**
   * **Local Verbatim Quote Verification ([app/verify/quoteCheck.mjs](app/verify/quoteCheck.mjs)):** Sliding-window token F1 (`>= 0.80`), multiset number equality (EN/DE 0–20 + decimal `,`/`.`), and EN/DE negation parity.
   * **Strict Schema & Photo ID Validation:** Filters hallucinated photo references and enforces allowed `Radio`/`Checkbox` options.
   * **NaN-Safe Catalog Loading ([app/verify/catalogLoader.mjs](app/verify/catalogLoader.mjs)):** Sanitizes any non-finite JSON value tokens (`NaN`, `±Infinity`) outside string literals, paired with strict `allow_nan=False` Python catalog export.

### How we catch hallucinated evidence

Even when an LLM returns a confident-looking quote alongside a checklist answer, a global word-overlap check can be fooled if the model alters a single measurement or drops a negation word. To prevent silent hallucinations, our server runs a pure deterministic verifier (`app/verify/quoteCheck.mjs`) over a local sliding window (quote length ±20%, spanning at most two adjacent segments) requiring `>= 0.80` token F1 overlap, exact multiset number equality (with English/German 0–20 number words and `,`/`.` decimal unification), and equal English/German negation counts. We also verify that any numeric value extracted for the checklist item itself actually appears in that matched transcript window. Whenever a check fails, the item is downgraded to `needs_human`, its confidence is capped (`<= 0.4` for mismatches, `<= 0.3` if not found), and the evidence field is replaced with the original verbatim transcript text so the planner never sees a fabricated quote.

- **Number hallucination (`6 kW → 8 kW`):** Transcript says `"We need a 6 kW heat pump for our house."`, model quotes `"We need a 8 kW heat pump for our house."` → flagged as `number_mismatch` (`quote says 8 kW, transcript says 6 kW`), confidence capped at `0.4`, status set to `needs_human`, and the original `"6 kW"` transcript text is kept.
- **Dropped negation (`"nicht"`):** Transcript says `"Wir möchten nicht vor Januar anfangen."`, model quotes `"Wir möchten vor Januar anfangen."` → flagged as `negation_mismatch`, confidence capped at `0.4`, status set to `needs_human`, and the original `"nicht"` transcript text is restored.

---

## Setup & Installation

### Prerequisites
- **Node.js 22+** (tested on **Node.js 24** — zero `npm install` required for the core app server, verifier, tests, or ClickHouse loader)
- **Python 3.11+** (optional, only required for regenerating hardware catalogs or running the `placement_prototype/` blueprint/render pipeline)

### 1. Clone & Configure Environment

```bash
git clone https://github.com/JaferShar/EvidentlyRe.git
cd EvidentlyRe
cp .env.example .env
```

Edit `.env` and add your keys:
- `GEMINI_API_KEY` — required for live checklist deduction, acoustic diarization, and placement extraction/renders.
- `GRADIUM_API_KEY` — optional, enables live microphone streaming ASR on `/phone`.
- `CLICKHOUSE_CLOUD_API_KEY` & `CLICKHOUSE_CLOUD_API_SECRET` (or `CLICKHOUSE_HOST` & `CLICKHOUSE_PASSWORD`) — optional, for loading and querying the 100-scenario evaluation tables in ClickHouse Cloud.

### 2. Run the Field Appraisal Suite (`/desktop`, `/phone`, `/checklist`)

```bash
node app/server.mjs
```

Open in your browser:
- **Desktop Appraisal Workbench (`/desktop`):** `http://localhost:8081/desktop` — Multi-block official `h360Offer` review, amber speech-vs-photo conflict cards, interactive evidence graph, placement showcase, printable HTML checklist export, and homeowner email drafter.
- **Field Phone Capture App (`/phone`):** `http://localhost:8081/phone` — Pre-brief voice anchor, live Gradium ASR, photo capture, acoustic speaker verification, and real-time sync to Desktop.
- **Smart Checklist (`/checklist`):** `http://localhost:8081/checklist` — Direct multimodal deduction workbench across 12 showcase scenarios.

### 3. Run Unit Tests (Zero Dependencies)

```bash
# Node.js verification suite (19 tests: local quote verification, photo prioritisation & batching, NaN-safe catalog loader)
node --test app/verify/verify.test.mjs

# Python placement reliability tests (optional, requires pytest)
pytest placement_prototype/tests/test_reliability_upgrades.py
```

### 4. Placement Engine & Hardware Catalogs (`placement_prototype/`)

```bash
pip install -r placement_prototype/requirements.txt

# Regenerate NaN-safe hardware catalog (9,953 KEYMARK heat pumps + 21,677 CEC PV modules)
python placement_prototype/scripts/download_catalog.py
```

See [placement_prototype/README.md](placement_prototype/README.md) for running end-to-end 2D site-survey extraction, SVG blueprint generation, and `gemini-nano-banana-2.1` renders.

### 5. ClickHouse Cloud Evaluation Analytics & MCP Setup (`clickhouse/`)

All **100 evaluated scenarios** (**3,076** requirement decisions + **787** photo QA checks across **252** real site photos) can be exported and loaded directly into ClickHouse Cloud in one command:

```bash
# Export JSONEachRow seed files and upload to ClickHouse Cloud (creates eval_scenarios, eval_items, eval_photo_qa)
node clickhouse/load_evaluations.mjs

# Run ad-hoc SQL queries against ClickHouse Cloud
node clickhouse/query.mjs "SELECT archetype, count() AS n, round(avg(item_accuracy_pct), 2) AS acc FROM default.eval_scenarios GROUP BY archetype ORDER BY acc DESC"
```

To connect the hosted **ClickHouse Cloud MCP server** in Antigravity / Claude Code / Cursor, add to your `mcp_config.json`:

```json
{
  "mcpServers": {
    "clickhouse-cloud": {
      "url": "https://mcp.clickhouse.cloud/mcp"
    }
  }
}
```

Ready-to-run analytical SQL queries are saved in [clickhouse/queries/evaluation_analytics.sql](clickhouse/queries/evaluation_analytics.sql).

---

## Benchmark Results (100 Scenarios · 3,076 Decisions · 252 Real Photos)

Full report in [benchmarks/EVALUATION_REPORT.md](benchmarks/EVALUATION_REPORT.md) and live in ClickHouse (`default.eval_scenarios`, `default.eval_items`, `default.eval_photo_qa`):

| Metric | Result | Notes |
| :--- | ---: | :--- |
| **End-to-End Item Accuracy** | **86.35%** | 2,656 / 3,076 official `h360Offer` decisions across 8 archetypes (EN + DE + noisy) |
| **Radio / Freetext Filled Accuracy** | **92.88% / 98.83%** | 96.98% Radio & 100% Checkbox schema validity |
| **Valid Photo ID Rate** | **100.0%** | Zero hallucinated photo references after Stage-3 manifest whitelisting |
| **Stage-2 Calibration Output Tokens** | **0 tokens** | Single-pass `gemini-decision-1` evaluation across up to ~250 questions per visit |
| **Local Quote Verification Audit** | **2,029 / 2,066** | Caught **26** `number_mismatch` & **11** `not_found` quotes missed by legacy global bag-of-words |

---

## Repository Structure

```text
├── app/
│   ├── server.mjs                 # Zero-dependency Node 24 HTTP/HTTPS/WS server + 3-stage Gemini pipeline
│   ├── index.html / app.js        # /phone mobile field capture, Gradium ASR, voice anchor & photo sync
│   ├── desktop.html / desktop.js  # /desktop planner workbench, conflict cards, evidence graph, email & checklist export
│   ├── checklist.html / .js       # /checklist standalone multimodal deduction & scenario browser
│   ├── reonic-checklist.js        # Official Reonic h360Offer schema normalizer & cross-block sync keys
│   └── verify/
│       ├── quoteCheck.mjs         # Pure deterministic local quote & EN/DE number/negation verifier
│       ├── photoPriority.mjs      # Stage-1 photo prioritisation & 12-photo Decision-1 batching
│       ├── catalogLoader.mjs      # NaN/Infinity-safe JSON catalog loader
│       └── verify.test.mjs        # 19 zero-dependency node:test unit tests
├── placement_prototype/
│   ├── scripts/                   # KEYMARK/CEC catalog builder, 2D metric extractor, feasibility rules, SVG & Nano Banana renders
│   ├── data/catalog.json          # Enriched NaN-safe hardware catalog (9,953 HP + 21,677 PV + 2,343 inverters)
│   └── tests/                     # Pytest reliability upgrade tests
├── benchmarks/
│   ├── scenarios_100.json         # 100-scenario multimodal benchmark dataset (252 real images)
│   ├── results/                   # Per-scenario Gemini 4 + Decision-1 evaluation outputs
│   ├── analyze_results.mjs        # Calibration (ECE/Brier), AUROC, and per-archetype analyzer
│   └── EVALUATION_REPORT.md       # Full benchmark report & presentation charts
├── clickhouse/
│   ├── tables/                    # MergeTree DDL (eval_scenarios.sql, eval_items.sql, eval_photo_qa.sql)
│   ├── queries/                   # Saved analytical SQL queries
│   ├── seed/                      # Exported JSONEachRow datasets
│   ├── load_evaluations.mjs       # One-command ClickHouse Cloud exporter & uploader
│   └── query.mjs                  # Lightweight ClickHouse Cloud Query API CLI
├── Evidently_Google_Gemini_Antigravity_Showcase.pdf  # 1-page visual deep-dive on our Google Gemini & Antigravity stack
├── TECHNICAL_DEPTH.md             # Deep architectural & algorithmic reference for jury review
└── .env.example                   # Environment variable template
```
