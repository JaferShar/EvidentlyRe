# Reonic Unified Site-Visit & Smart Placement Copilot

An end-to-end multimodal AI copilot for residential **solar PV & heat pump site appraisals** built for the Reonic challenge. It connects **on-site field capture (`/phone`)**, a **true 76-item `checklist.types.ts` planner workbench (`/desktop`)**, **exact-scale 2D CAD blueprints & photorealistic renders**, and an **automated Ground-Truth Evaluation Suite (`/evals`)** inside a single zero-dependency Node.js hub.

---

## Unified Product Architecture

```mermaid
flowchart LR
    P["Field Capture (/phone)<br/>Voice Anchor · Gradium STT<br/>Pixel Photo QA · Field Coach"] -->|"POST /api/appraisals<br/>1-Tap Sync"| W["76-Item Planner Workbench (/desktop)<br/>checklist.types.ts · parts[] · partFilled<br/>Cross-Block Sync · Custom JSON Upload"]
    W -->|"POST /api/checklist/deduce"| G1["Stage 1: Extraction<br/>gemini-4-hydrogen<br/>Interactions API (v1)"]
    G1 --> G2["Stage 2: Calibration<br/>gemini-decision-1<br/>Decisions API (v1beta, 0 output tokens)"]
    G2 --> G3["Stage 3: Deterministic Guardrails<br/>Local-Span Quote Match · Negation/Digit Flip<br/>Photo ID Routing · Margin Gating"]
    G3 --> W
    W <-->|"9 Real Scenes + Live Render"| CAD["2D CAD & Feasibility Engine<br/>9,953 KEYMARK HPs · 21,677 CEC PV Modules<br/>R290 · TA Lärm · TRGS 519 Asbestos<br/>SVG Blueprint + gemini-nano-banana-2.1"]
    D["Hackathon Ground Truth<br/>3x 30-min Transcripts · 48 Photos · 18 Traps"] --> EV["Evals & Calibration Scorecard (/evals)<br/>101/101 Exact Match · 0 Hallucinations<br/>Brier 0.014 vs 0.072 Baseline"]
```

### Multi-Model Gemini Pipeline

| Model | API Surface | Role in Pipeline | Why This Model |
| :--- | :--- | :--- | :--- |
| **`gemini-4-hydrogen`** | Interactions API (`v1`, JSON Schema) | Multimodal extraction: pre-brief parsing, acoustic speaker diarization from raw WAV audio, segment-level 76-item checklist deduction, and 2D metric site-survey extraction | Fast, balanced frontier multimodal understanding across audio, images, and nested schemas |
| **`gemini-decision-1`** | Decisions API (`v1beta`, `0` output tokens) | **Calibrated confidence engine**: evaluates independent `choice`, `noul` (yes/no), and `score` questions over shared audio/image/transcript input in a single pass | Produces **true calibrated probabilities** (`[0, 1]`) instead of overconfident LLM self-estimates, with **zero output tokens** |
| **`gemini-3.5-flash-lite`** | Interactions API (`v1`, JSON Schema) | Ultra-low-latency fallback for live turn tagging and text-only brief parsing | Sub-second turnaround for high-frequency field turns |
| **`gemini-nano-banana-2.1`** | Interactions API (`v1`, Image Editing) | Photorealistic heat pump, solar PV array, inverter, and battery placement directly into feasible site photos | Scale-aware, lighting-faithful in-scene visual editing |

---

## Core Engineering Highlights

### 1. True `checklist.types.ts` Runtime (`76 Items`, `parts[]`, `partFilled`)
Implemented in [`app/reonic-schema.js`](app/reonic-schema.js) directly against Reonic's official `checklist.types.ts` and `checklist.example.en.json`:
* Supports all 11 Reonic item types (`Text`, `Freetext`, `Number`, `Checkbox`, `Radio`, `Image`, `File`, `Info`, `Signature`, `Date`, `Select`) and nested `parts[]` (`RadioPart`, `CheckboxPart`, `ImagePart`).
* Evaluates recursive `ConditionalAction` visibility rules (`partFilled`, `And`, `Or`, `Not`) across blocks, segments, and items in real time—unlocking follow-up questions dynamically as heating/electrical answers change.
* **Custom Template Upload & `h360Offer` Export:** Upload any Reonic-compatible JSON schema on `/desktop` to re-render the entire workbench on the fly, and export completed appraisals in Reonic's `h360Offer` structure.
* **Semantic Cross-Block Sync:** Shared concepts across `Project Overview`, `Solar (PV)`, and `Heat Pump` synchronize with provenance tracking so appraisers never enter duplicate answers twice.

### 2. 3-Stage Calibrated Confidence & Anti-Hallucination Guardrails
Implemented in [`app/server.mjs`](app/server.mjs):
* **Stage 1 (`gemini-4-hydrogen`) + Stage 2 (`gemini-decision-1`):** Stage-1 matched photos are prioritized into Stage-2's multimodal context budget (`0` output tokens), adding an explicit `missing_or_unclear` option on every `Radio` choice to prevent closed-world overconfidence, plus `noul` speech-vs-photo contradiction checks.
* **Stage 3 Deterministic Span Guardrails:** `verifyQuoteInTranscript` scans local sliding windows (`quoteTokens.length + 4`) rather than global bag-of-words overlap, explicitly catching **single-digit flips** (e.g., `16 A` vs `63 A`, `35°` vs `40°`) and **EN/DE negation inversions** (`not`, `kein`, `nicht`, `ohne`). Ungrounded claims are capped (`<= 65%`) and flagged for human review.

### 3. Pixel-Level Optical Photo QA & Pre-Departure Field Coach
Implemented in [`app/photo-qa.js`](app/photo-qa.js) and [`app/app.js`](app/app.js):
* Every captured or uploaded site photo runs instant client-side `<canvas>` diagnostics: **Laplacian variance sharpness** (blur detection), **specular highlight clustering** (meter LCD flash glare), **exposure/shadow clipping**, and **border obstruction** checks.
* Automatically populates Reonic's native 4-part `"Photo quality check"` `Checkbox` items inside `checklist.example.en.json` and alerts the field rep via the **"Before Leaving Site"** checklist on `/phone` before driving away.

### 4. Embedded 2D CAD Placement & Regulatory Feasibility Bridge
Connected across [`placement_prototype/`](placement_prototype/README.md), [`app/unified-visits.js`](app/unified-visits.js), and [`app/desktop.js`](app/desktop.js):
* Evaluates **9 real site scenes** across **Heat Pumps** (`9,953` European KEYMARK units), **Roof Solar PV** (`21,677` CEC modules), and **Indoor Inverters & Home Batteries**.
* Enforces deterministic German/EU engineering constraints before any visual render: **R290 propane 1.0 m opening protection zone**, **TA Lärm residential night noise**, **VDE-AR-N 4100** legacy wooden cabinet replacement, and **TRGS 519 hard installation stops** on corrugated Eternit asbestos roofs.
* Embeds interactive **exact-scale 2D SVG engineering blueprints** alongside photorealistic `gemini-nano-banana-2.1` renders directly inside each appraisal on `/desktop`, with live re-rendering via `POST /api/placement/render`.

### 5. Automated Ground-Truth Evals & Calibration Scorecard (`/evals` & CLI)
Implemented in [`app/eval-engine.js`](app/eval-engine.js) and [`app/run-evals.mjs`](app/run-evals.mjs) over the full Reonic dataset (`3` ~30-minute bilingual consultations—Becker, Fischer, Hoffmann—`48` labeled site photos, `18` engineered traps including tablet-video voice injection and late-minute document corrections):
* **`100.0%` (`101/101`)** ground-truth checklist item accuracy across all 3 visits.
* **`6` clean abstentions & `0` hallucinations** on unmentioned fields.
* **`18/18` traps caught** (speech-vs-photo contradictions, late-turn overrides, recorded video speaker rejection, Eternit asbestos & VDE-AR-N 4100 hazards).
* **`47` in-schema photos slotted + `1/1` OOD photo rejected** (`EV wallbox` kept out of `h360Offer` slots) + **`3/3` poor-QA photos flagged** for retake.
* **Brier Score `0.014`** (vs `0.072` uncalibrated LLM self-confidence baseline) and **`6/6` deterministic guardrail unit assertions passing**.

---

## Quick Start & Demo Routes

### 1. Start the Unified Hub
```bash
# Ensure GEMINI_API_KEY (and optionally GRADIUM_API_KEY) is set in .env
node app/server.mjs
```
*(Starts HTTP on `http://localhost:8081`, plus HTTPS on `https://localhost:8443` when local LAN certificates are present in `app/certs/` for mobile camera/microphone access.)*

Open in your browser:
* **76-Item Planner Workbench (`/` or `/desktop`):** `http://localhost:8081/desktop` — Full 76-item `checklist.types.ts` review across **Becker**, **Fischer**, **Hoffmann**, and live phone-synced visits; segment-by-segment live AI deduction; optical Photo QA; and embedded 2D CAD SVG blueprints + photorealistic renders.
* **Field Capture App (`/phone`):** `http://localhost:8081/phone` — Pre-brief voice anchor, live Gradium STT + calibrated speaker diarization, instant `<canvas>` photo blur/glare QA, "Before Leaving Site" coach, and **1-tap sync (`Send Visit to 76-Item Workbench →`)**.
* **Ground-Truth Evals Scorecard (`/evals`):** `http://localhost:8081/evals` — Interactive reliability & calibration benchmark across all 3 consultations, 18 traps, 48 photos, and quote/negation guardrails.
* **Focused 6-Item Triage (`/checklist`):** `http://localhost:8081/checklist` — Fast single-screen multimodal deduction & probability distribution inspector.

### 2. Run the Headless CLI Evaluation Suite
```bash
node app/run-evals.mjs
```

### 3. Re-Run Offline 2D CAD & Placement Pipeline (Optional)
See [`placement_prototype/README.md`](placement_prototype/README.md) for running `placement_prototype/scripts/run_pipeline.py` and `run_pv_pipeline.py` against new site photos.
