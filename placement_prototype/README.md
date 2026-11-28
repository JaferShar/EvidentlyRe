# Heat Pump & Solar Site Placement Prototype

End-to-end prototype for:
1. **Downloaded Open Equipment Catalog** combining:
   - **9,953 European KEYMARK heat pumps** (`data/raw/hplib_database.csv` from `RE-Lab-Projects/hplib`)
   - **21,677 CEC solar PV modules** (`data/raw/cec_modules.csv` from `NREL/SAM`)
   - **Enriched `data/catalog.json`** with verified real-world physical dimensions (`W × D × H` mm), weights, airflow/service clearances, acoustic sound power (`dB(A)`), and R290 propane protection zones for top German residential heat pumps (Vaillant, Viessmann, Bosch, Stiebel Eltron, Daikin) & solar panels (Trina, Jinko, AIKO, JA Solar, Qcells).
2. **Site Measurement, Deterministic Feasibility, Scaled Top-Down SVG Blueprint & Nano Banana Placement Pipeline**:
   - **Stage 1 (Vision & Approximated Metric Measurements):** Uses `gemini-4-hydrogen` via the official `google-genai` Interactions API with Pydantic JSON schema output to classify the scene, extract scale anchors, walls, openings (flagging R290-sensitive basement windows/doors/vents), obstacles, ground slope, and candidate zones.
   - **Stage 2 (Deterministic Rule Engine):** Evaluates every matching catalog heat pump against physical footprint, discharge/service clearance, 1.0 m R290 basement-window exclusion zones, neighbor acoustic setbacks, ceiling height, and ground flatness. Outputs `possible`, `possible_with_prep`, or `not_possible` with concrete engineering reasons.
   - **Stage 3 (Scaled Top-Down 2D Blueprint):** Programmatically renders exact-scale architectural SVG floor/site plans (`output/blueprints/*.svg`) with 0.5 m / 1.0 m grid, R290 red no-go circles, clearance envelopes, airflow arrows, camera viewpoint, and a live model switcher.
   - **Stage 4 (Photorealistic Site Render):** Uses **Nano Banana 2.1** (`gemini-nano-banana-2.1`) to photorealistically edit feasible site photos with the top-ranked heat pump unit placed in the exact compliant zone.
   - **Stage 5 (Interactive Collection Dashboard):** Generates `output/index.html` with verdict filters, before/after comparison sliders, interactive model-switching blueprints, and a full equipment catalog explorer.

## Gemini Multi-Model Integration

This prototype forms the spatial & visual engineering half of the full Reonic Copilot Gemini stack (see root [README.md](../README.md)):

| Model | API | Role |
| :--- | :--- | :--- |
| **`gemini-4-hydrogen`** | Interactions API (`v1`, Pydantic JSON Schema) | Single-pass 2D metric scene analysis (`scale_anchors`, walls, R290 openings, obstacles, slope, normalized photo bounding boxes) + transcript equipment requirement extraction |
| **`gemini-nano-banana-2.1`** | Interactions API (`v1`, Image Editing) | Scale-accurate photorealistic placement of the selected catalog heat pump into feasible site photos, plus architectural rendering |
| **`gemini-decision-1`** *(used in `app/server.mjs`)* | Decisions API (`v1beta`, `0` output tokens) | Calibrated probability & grounding engine powering `/phone` acoustic diarization and `/checklist` multimodal deduction |

## Quick Start

### 1. View the Pre-Generated Demo Collection
Open `output/index.html` directly in any browser (no server required).

### 2. Re-run the Offline Demo Pipeline
```bash
python scripts/run_pipeline.py --demo
```

### 3. Run Live with Gemini API (`gemini-4-hydrogen` + `gemini-nano-banana-2.1`)
```bash
pip install -r requirements.txt
set GEMINI_API_KEY=your_api_key_here   # PowerShell: $env:GEMINI_API_KEY="your_key"

# Analyze any new site photo(s) from Hackathon Images/ or elsewhere:
python scripts/run_pipeline.py --live --images "../Hackathon Images/Gemini_Generated_Image_5cq8xi5cq8xi5cq8.jpeg"
```

### 4. Refresh Raw Open Datasets
```bash
python scripts/download_catalog.py
```
