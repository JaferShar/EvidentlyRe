# Reonic Field Appraisal & Smart Placement Copilot

An end-to-end multimodal AI copilot for residential **heat pump & solar PV site appraisals**, turning raw field audio, live transcripts, and unlabeled site photos into **calibrated, contradiction-checked checklists**, **exact-scale architectural blueprints**, and **photorealistic heat pump site renders**.

---

## Multi-Model Gemini Architecture

Rather than throwing every problem at one generic prompt, Reonic Copilot pairs **four specialized Gemini models** across the **Interactions API (`v1`)** and the **Decisions API (`v1beta`)** with deterministic engineering guardrails:

| Model | API Surface | Role in Pipeline | Why This Model |
| :--- | :--- | :--- | :--- |
| **`gemini-4-hydrogen`** | Interactions API (`v1`, JSON Schema) | Multimodal extraction: pre-brief parsing, acoustic speaker diarization from raw WAV audio, transcript + site-photo checklist deduction, and 2D metric site-survey extraction | Fast, balanced frontier multimodal understanding across audio, images, and structured schemas |
| **`gemini-decision-1`** | Decisions API (`v1beta`, `0` output tokens) | **Calibrated confidence engine**: evaluates up to 1,000 independent `choice`, `noul` (yes/no), and `score` questions over shared audio/image/transcript input in a single pass | Produces **true calibrated probabilities** (`[0, 1]`) instead of overconfident LLM self-estimates, with **zero output tokens** |
| **`gemini-3.5-flash-lite`** | Interactions API (`v1`, JSON Schema) | Ultra-low-latency fallback for live turn tagging and text-only brief parsing | Sub-second turnaround for high-frequency field turns |
| **`gemini-nano-banana-2.1`** | Interactions API (`v1`, Image Editing) | Photorealistic heat pump placement directly into feasible site photos, preserving scale, lighting, shadows, and surroundings | Scale-aware, reference-faithful in-scene visual editing |

```mermaid
flowchart LR
    A["Field Inputs<br/>Audio Anchor + Live Audio<br/>Gradium ASR + Site Photos"] --> B["Stage 1: Extraction<br/>gemini-4-hydrogen<br/>Interactions API (v1)"]
    B --> C["Stage 2: Calibration<br/>gemini-decision-1<br/>Decisions API (v1beta, 0 output tokens)"]
    C --> D["Stage 3: Deterministic Guardrails<br/>Quote Grounding · Option Schema<br/>Photo ID Checks · Margin Gating"]
    D --> E["Human-in-the-Loop UI<br/>/phone · /checklist · /desktop"]
    A --> F["Placement Engine<br/>gemini-4-hydrogen -> Feasibility Rules<br/>SVG Blueprint + gemini-nano-banana-2.1"]
```

---

## Why Calibrated Confidence Matters (and How We Built It)

Standard LLM pipelines ask a generative model to output `"confidence": 0.95` inside JSON. In practice, generative self-estimates are poorly calibrated and systematically overconfident—a dangerous failure mode in energy-retrofit appraisals where missing a legacy wooden meter cabinet (**VDE-AR-N 4100**) or an **R290 propane window clearance** causes costly change orders.

Our **3-Stage Calibrated Confidence Engine** in [app/server.mjs](app/server.mjs) eliminates guesswork:

1. **Stage 1 — Rich Multimodal Extraction (`gemini-4-hydrogen`):**
   * Extracts structured values, verbatim quotes, visual inspection notes, and speech-vs-photo contradictions from raw audio, transcripts, and photos via the **Interactions API**.
2. **Stage 2 — Single-Pass Calibrated Scoring (`gemini-decision-1`):**
   * Feeds the exact same shared audio/photos/transcript once into `POST /v1beta/decisions` (`0` output tokens) and batches every decision into one call:
     * **Live Speaker Tagging (`/api/gemini/tag-turn`):** Single `choice` question over `{ Appraiser, Homeowner, Partner, Unclear }` combining conversational role and microphone RMS ratio (`turnRms / appraiserBaselineRms`).
     * **Post-Session Acoustic Diarization (`/api/gemini/verify-speakers`):** Batches one `choice` question per transcript turn over the shared Appraiser voice anchor clip + full session WAV recording. Any turn with `confidence < 0.78`, top-2 probability margin `< 0.25`, `Unclear_or_Overlap`, or a split between `gemini-4-hydrogen` and `gemini-decision-1` is automatically flagged for 1-tap review.
     * **Checklist Deduction (`/api/checklist/deduce`):** Evaluates mixed question types in one pass:
       * `Radio` items → `choice` question across all allowed options **plus an explicit `missing_or_unclear` option** (preventing closed-world overconfidence) + a `noul` speech-vs-photo contradiction check.
       * `Checkbox` items → per-option `noul` (yes/no) probabilities.
       * `Image` slots → per-photo `noul` routing probabilities.
       * `Freetext` items → 4-level ordered `score` grounding rubric (`0` unsupported → `3` verbatim/legible).
3. **Stage 3 — Deterministic Verification Guardrails:**
   * **Verbatim Quote Grounding:** Checks whether `evidenceQuote` actually appears (exact or `>= 65%` token overlap) in the raw transcript; ungrounded transcript claims are automatically capped (`<= 65%`) and tagged in the UI.
   * **Strict Schema & Photo ID Validation:** Filters hallucinated photo references and verifies every Radio/Checkbox output against allowed template options.
   * **Transparent Provenance UI:** Every calibrated badge (`◆ XX%`) exposes the underlying probability distribution, contradiction probability, and grounding check status on hover or inside the expandable proof drawer.

---

## Applications & Quick Start

### 1. Reonic Field Suite (`/phone`, `/checklist`, `/desktop`)
Zero-dependency Node.js server (`app/server.mjs`) with built-in Gradium real-time STT WebSocket proxy and Gemini Interactions + Decisions API endpoints.

```bash
# Ensure GEMINI_API_KEY (and optionally GRADIUM_API_KEY) is set in .env
node app/server.mjs
```

Open:
* **Smart Checklist (`/checklist`):** `http://localhost:8081/checklist` — Live multimodal deduction + `gemini-decision-1` calibration + speech-vs-photo contradiction cards.
* **Field Phone App (`/phone`):** `http://localhost:8081/phone` — Pre-brief voice anchor, live Gradium ASR, calibrated live turn tagging, and post-session acoustic speaker verification.
* **Desktop Appraisal Workbench (`/desktop`):** `http://localhost:8081/desktop` — Full multi-block `h360Offer` review, cross-block sync, QA retakes, and on-device signature locking.

### 2. Heat Pump & Solar Placement Prototype (`placement_prototype/`)
See [placement_prototype/README.md](placement_prototype/README.md) for the `gemini-4-hydrogen` 2D site-survey extractor, deterministic R290/acoustic/clearance feasibility engine (9,953 KEYMARK heat pumps + 21,677 CEC PV modules), exact-scale SVG blueprint generator, and `gemini-nano-banana-2.1` photorealistic placement renders.
