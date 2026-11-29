# Reonic Multimodal Appraisal Pipeline — 100-Scenario Benchmark & Statistical Evaluation

> [!NOTE]
> Every metric in this report is **empirically measured** from executing our real production 3-stage pipeline (**Stage 0** `gemini-decision-1` block relevance → **Stage 1** `gemini-4-hydrogen` structured multimodal extraction → **Stage 2** `gemini-decision-1` 0-output-token batch calibration & photo QA → **Stage 3** deterministic grounding guardrails) across **all 100 scenarios** (**3,076 official `h360Offer` requirement decisions**, **787 photo attachments** covering **100% of all 252 unique site images**, **0 failed runs**).
>
> All photos were passed with **neutral camera filenames (`IMG_xxxx.jpg`)** so zero ground-truth labels leaked into prompts. Only **10 curated showcase scenarios** are loaded into the live server (`/checklist`, `/desktop`, `/api/benchmark/scenarios`), while all **100 scenarios** power these statistics.

---

## 1. Benchmark Dataset & 100% Image Coverage

We synthesized **100 ground-truth-annotated field appraisal scenarios** ([scenarios_100.json](file:///c:/Users/Admin/Desktop/HackBerlin26/benchmarks/scenarios_100.json)) keyed strictly by Reonic's official `h360Offer` UUIDs, using **all 252 unique images** (248 existing + 4 newly generated via `gemini-nano-banana-2.1` to complete 100% coverage of all 18 image slots and all 5 roof tile types):

| Image Pool | Unique Images Used | Coverage | Notes |
| :--- | :---: | :---: | :--- |
| `german_cellars/` | **100 / 100** | 100% | 50 normal, 25 obstacle, 25 bad_lighting |
| `german_rooftops_drone/` | **100 / 100** | 100% | 50 normal, 25 obstacle, 25 bad_lighting |
| `Hackathon Images/` | **48 / 48** | 100% | Meters, HAK, boilers, facades, wall penetrations, tiles, solar thermal |
| `benchmarks/extra_images/` *(new)* | **4 / 4** | 100% | Flat tile, red pantile, OBIS 2.8.0 feed-in meter, signed Vollmacht (IBAN/BIC) |
| **Total** | **252 / 252** | **100%** | **787 photo attachments** across 100 scenarios (avg **7.87 photos/visit**) |

### Scenario Archetype Breakdown (100 Total · 10 Loaded into Server)

| Archetype | Scenarios | Server Showcase | Items Evaluated | End-to-End Accuracy | Key Capability Tested |
| :--- | :---: | :---: | :---: | :---: | :--- |
| Clean Full (PV + HP + Grid) | 15 | 1 | 608 | **87.50%** | Full 4-block extraction baseline |
| PV Only (HP Pruned) | 12 | 1 | 260 | **89.23%** | Stage 0 HP block pruning & roof/cabinet routing |
| HP Only (+ Solar Thermal Decoys) | 12 | 1 | 181 | **86.74%** | Stage 0 PV pruning & solar-thermal decoy immunity |
| Speech ↔ Photo Contradictions | 18 | 3 | 570 | **85.09%** | 6 conflict subtypes (cabinet, shading, tile, scaffold, solar thermal, meters) |
| Photo QA & Obstruction Defects | 16 | 2 | 521 | **82.15%** | Glare, darkness, blur, fingers, clutter, snow, fog, drone obstructions |
| Missing Info & Partial Visits | 12 | 1 | 406 | **87.68%** | Abstention & anti-hallucination on 3–4 omitted required fields |
| German & Bilingual Visits | 8 | 1 | 285 | **88.77%** | Native DE (`äöüß`, DIN terms) + DE/EN code-switching |
| Edge Cases & Multi-Issue Stress | 7 | 0 | 245 | **86.94%** | Heavy small-talk noise, heritage Fachwerk, asbestos, kitchen boiler, combined faults |
| **All 100 Scenarios** | **100** | **10** | **3,076** | **86.35%** | **0 pipeline failures across 100 live runs** |

---

## 2. Overall Solution Performance

![Overall Accuracy by Archetype and Field Type](C:\Users\Admin\.gemini\antigravity\brain\d7a521a9-4d61-4595-95e5-2530aab29f0c\charts\01_overall_accuracy.png)

### Performance by Official Checklist Field Type

| Field Type | Evaluated | Primary Metric | Schema / Asset Validity |
| :--- | :---: | :--- | :---: |
| **Radio** (single choice) | 1,293 | **92.81%** accuracy (`92.88%` when filled) | **96.98%** exact enum match |
| **Checkbox** (multi-select) | 69 | **90.11% F1** (`86.96%` exact-set / Jaccard) | **100.00%** exact option match |
| **Freetext** (numbers, IDs, dates, dims) | 672 | **88.10%** overall (**98.83%** when filled!) | High factual precision |
| **Image** (unlabeled photo → slot routing) | 699 | **78.40% F1** (`78.3%` P / `78.5%` R) | **100.00%** valid photo IDs |
| **Stage 0 Block Filtering** (`PV`, `HP`, `Grid`) | 100 visits | **95.00%** exact 4-block match | **100% F1** on PV (`84/84`) & HP (`71/71`) |

> [!TIP]
> **Solar Thermal Decoy Immunity = 100.0% (`5/5`)**: On every HP-only visit where the homeowner discussed and photographed existing roof-mounted **solar thermal** collectors (a classic keyword trap), Stage 0 (`gemini-decision-1`) correctly recognized that solar thermal is *not* a PV project and kept PV blocks cleanly pruned (`0` false positives across all 100 visits).

---

## 3. How Good Is It at Linking Evidence with Requirements?

![Evidence Linking and Error Detection](C:\Users\Admin\.gemini\antigravity\brain\d7a521a9-4d61-4595-95e5-2530aab29f0c\charts\02_evidence_and_error_detection.png)

| Evidence-Linking Dimension | Empirical Score | Sample Size | What It Proves |
| :--- | :---: | :---: | :--- |
| **Transcript Quote Grounding** | **100.00%** | 1,997 quotes | Every transcript-derived claim matched verbatim / token overlap (`100.0%` mean token overlap) in the raw transcript |
| **Evidence Keyword Relevance** | **100.00%** | 1,953 items | Every linked quote / visual note cited the actual ground-truth facts/measurements for that specific requirement (zero mismatched quotes) |
| **Valid Photo ID Grounding** | **100.00%** | 699 slots | **0.0% hallucinated photo IDs** across all 100 scenarios |
| **Unlabeled Photo → Slot Routing** | **78.40% F1** | 787 photos | `78.30%` precision, `78.50%` recall routing neutral `IMG_xxxx.jpg` photos to 18 official slots (including multi-photo & defect-heavy visits) |
| **Cross-Block Sync Consistency** | **99.59%** | 242 shared pairs | Shared fields (`meter_number`, `meter_location`, `dob`, `§ 14a`, `control_box`) agreed across PV, Grid PV & Grid HP blocks in `241/242` pairs |
| **Modality Attribution Compatibility** | **99.96%** | 2,535 items | `80.35%` exact (`transcript` / `photo` / `both`), `99.96%` compatible (e.g., citing photo confirmation alongside transcript) |

---

## 4. How Confident & Accurate Is It at Finding Errors, Contradictions & Missing Info?

### 4.1 Speech ↔ Photo Contradiction Detection

* **Intentional Radio Contradiction Recall = `100.0%` (`21/21`)** across all 5 radio contradiction types!
* **Visual-Truth Resolution Accuracy = `95.24%` (`20/21`)**: when a contradiction is flagged, the copilot overwhelmingly sides with the **photographic ground truth** over the mistaken homeowner claim.
* **Decision-1 Contradiction Separation AUROC = `0.9768`** (`76.0%` mean `contradictionProb` on true contradictions vs. `17.0%` on consistent items).
* **Gating Impact**: Pairing Stage 1 with Decision-1 (`contradictionProb >= 0.45`) boosts contradiction precision from **`20.0%` → `81.0%` (+61 pp)** at **`81.0%` F1** (`0.31%` FPR across 1,295 consistent radio fields)!

| Contradiction Subtype | Ground-Truth Cases | Recall | Resolved to Visual Truth | Mean Decision-1 `contradictionProb` |
| :--- | :---: | :---: | :---: | :---: |
| Legacy Meter Cabinet vs. "Modern 2018" | 6 | **100.0%** | **100.0%** | **83%** |
| Existing Solar Thermal vs. "None on roof" | 4 | **100.0%** | **100.0%** | **88%** |
| Dual/Legacy Meters vs. "Single modern meter" | 4 | **100.0%** | **100.0%** | **89%** |
| Steep Slope / Conservatory vs. "Flat scaffolding" | 3 | **100.0%** | **100.0%** | 37% |
| Roof Tile Type Mismatch (e.g. Beaver vs. Frankfurt) | 4 | **100.0%** | 75.0% | **69%** |
| Shaded Roof (Image slot `c917b002`) | 3 | 0.0%* | — | *(Image slot; no radio `contra__` query)* |

> [!IMPORTANT]
> **Remarkable Failure-Analysis Discovery**: Manual audit of the 84 un-gated "false-positive" Stage 1 contradictions revealed that **Gemini 4 was frequently catching real, unintended cross-photo/transcript mismatches in our synthetic combinations** — e.g., spotting an indoor solar-thermal pump station (`normal_27_solar_thermal_pump_station_and_tank.jpg`) when the script said `"No solar thermal"`, spotting an existing hybrid PV inverter (`normal_12_existing_hybrid_inverter_battery_wall.jpg`) when the script said `"No existing PV"`, and catching suburban neighbors visible in drone photos when the transcript claimed `"Detached (> 50 m)"`. For the 3 `roof_shading` image-slot misses, the model flagged shading on the primary roof slot rather than the empty `c917b002` exclusion slot — a clear signal to add a dedicated Decision-1 `contra__` check on roof image slots too.

### 4.2 Missing Information Detection & Anti-Hallucination (Abstention)

* **Missing Recall = `95.92%` overall** (`329/343`) and **`96.74%` on Required fields** (`267/276`)!
* **Anti-Hallucination Rate = `95.92%`** (only **`4.08%`** hallucination rate on truly missing requirements).
* **Decision-1 Missing Detection AUROC = `0.9688`** — mean `missing_or_unclear` probability is **`66.0%`** when a field is truly missing vs. just **`1.0%`** when evidence is present (**66× signal separation**!).
* **High-Confidence Hallucinations Reduced by 38.5%**: Calibration via `gemini-decision-1` reduced high-confidence (`>= 80%`) hallucinations on missing fields from **13** (Stage 1 raw) down to **8**.

### 4.3 Photo Quality & Obstruction Defect Detection (All 252 Unique Images)

Using zero-output-token `noul` queries inside Stage 2 (`gemini-decision-1`):
* **AUROC across all 252 unique images = `0.9555`** (`100.0%` precision / **0 false alarms** out of 141 clean images at default threshold `0.50`).
* **AUROC across the 200 newly generated cellar + rooftop images = `0.9648`** (`100` clean `normal` vs. `100` defective `obstacle` + `bad_lighting`):
  * At optimal operating threshold **`p >= 0.20`**: **91.0% Accuracy**, **95.6% Precision**, **86.0% Recall**, **90.5% F1** (`86/100` defects caught, only `4/100` false alarms).
  * At strict zero-false-alarm threshold **`p >= 0.35`**: **100.0% Precision (`0` false alarms)** with **66.0% Recall**.
* Mean Decision-1 defect probability cleanly separates categories: **`10.0%`** (`normal`, `0.31%` false alarm rate) vs. **`36.0%`** (`obstacle`) vs. **`60.0%`** (`bad_lighting`).

---

## 5. Calibration, Human-in-the-Loop Triage, Robustness & Efficiency

![Calibration Reliability Diagram and HITL Risk-Coverage Curve](C:\Users\Admin\.gemini\antigravity\brain\d7a521a9-4d61-4595-95e5-2530aab29f0c\charts\03_calibration_and_hitl.png)

### 5.1 Confidence Calibration & Deterministic Guardrails

* **Stage 3 Guardrail Precision = `100.0%` (`38 / 38`)**: Every single item whose confidence was capped by our deterministic grounding guardrails (`optionValid`, `quoteGrounded`) was empirically **incorrect** — zero good predictions were harmed!
* **High-Confidence Error Rate Slashed by 38.2%**: On items rated `>= 85%` confidence, raw Stage 1 (`gemini-4-hydrogen`) made **146 errors (`6.42%` error rate)**; after Stage 2 (`gemini-decision-1`) + Stage 3 guardrails, high-confidence errors dropped to **80 (`3.97%` error rate)**.
* **Top-Bucket Calibration (`90–100%`)**: Across **1,884 predictions** in the `90–100%` calibrated bucket, predicted mean confidence is **`96.9%`** vs. empirical accuracy **`97.6%`** (**`-0.7%` gap — near-perfect calibration**).

### 5.2 Selective Prediction / Consultant Workload Automation (HITL Curve)

If consultants auto-accept items above calibrated confidence threshold $\tau$ and review only lower-confidence items:

| Auto-Accept Threshold $\tau$ | Accuracy on Auto-Accepted Items | Filled Items Automated (Review Saved) | Items Escalated to Human |
| :---: | :---: | :---: | :---: |
| **$\tau \ge 95\%$** | **99.43%** | **60.53%** (1,567 / 2,589) | 39.47% |
| **$\tau \ge 90\%$** | **97.61%** | **72.77%** (1,884 / 2,589) | 27.23% |
| **$\tau \ge 85\%$** | **96.03%** | **77.79%** (2,014 / 2,589) | 22.21% |
| **$\tau \ge 80\%$** | **95.15%** | **81.15%** (2,101 / 2,589) | 18.85% |
| **$\tau \ge 70\%$** | **94.70%** | **85.21%** (2,206 / 2,589) | 14.79% |

### 5.3 Language Robustness, Noise Immunity & Latency / Token Economics

![Decision-1 Diagnostic Separation and Stage Latency](C:\Users\Admin\.gemini\antigravity\brain\d7a521a9-4d61-4595-95e5-2530aab29f0c\charts\04_diagnostic_separation_and_latency.png)

* **Cross-Lingual Parity**: Native German (`87.68%`, `n=203`) and DE/EN Bilingual (`91.46%`, `n=82`) actually **outperformed** English (`86.10%`, `n=2,791`).
* **Small-Talk Noise Robustness**: Adding 10+ lines of off-topic small talk (espresso, dog, weather, parking) changed item accuracy by only **`-2.85%`** (`86.46%` clean vs. `83.61%` heavy noise).
* **Decision-1 Zero-Output-Token Speed**:
  * **Stage 0** (block relevance): **`1.37 s`** mean, **`0` output tokens**.
  * **Stage 2** (averaging **170.9 independent multimodal decision questions per visit** = **17,087 questions across 100 visits**): **`0.99 s`** mean (`988 ms`), **`0` output tokens across all 100 visits**!
  * **Stage 1** (`gemini-4-hydrogen` structured JSON extraction): **`92.2 s`** mean (`89.3 s` median end-to-end) — dominated by default extended thinking tokens (~20k thought tokens/call). Setting `thinking_level: "low"` in production is the #1 latency optimization opportunity (expected 4–6× speedup to ~15–20 s per visit).

---

## 6. Ten Curated Showcase Scenarios Included in the Server

Only **10 scenarios** (spanning every major archetype) are exposed in the live server (`/checklist`, `/desktop`, and `GET /api/benchmark/scenarios`):

1. `sc-001-clean_full` — **Full PV + HP (Clean Baseline)** (`92.5%` accuracy, 4 blocks, 9 crisp photos)
2. `sc-021-pv_only` — **PV Only (HP Block Pruned)** (2 blocks, 5 photos)
3. `sc-028-hp_only` — **HP Only + Solar Thermal Decoy** (2 blocks, proves solar thermal does not trigger PV)
4. `sc-040-contradiction` — **Conflict: Legacy Cabinet vs. Speech** (homeowner claims 2018 modern cabinet vs. vintage Ferraris/porcelain fuses)
5. `sc-044-contradiction` — **Conflict: Shaded Roof vs. Speech** (homeowner claims full afternoon sun vs. giant oak tree & overhead wires)
6. `sc-050-contradiction` — **Conflict: Steep Slope Scaffolding** (homeowner claims flat easy yard vs. steep rubble embankment & conservatory)
7. `sc-058-photo_qa_defect` — **Photo QA Fail: Meter Flash Glare** (blinding camera flash over digital meter + cellar/rooftop defects)
8. `sc-068-photo_qa_defect` — **Photo QA Fail: Drone Canopy / Obstruction** (drone rooftop occlusion + cellar defects)
9. `sc-074-missing_info` — **Missing Info & Abstention Test** (omitted passage dimensions, boiler nameplate & meter number)
10. `sc-088-german_bilingual` — **German Visit (DE + Conflict)** (native German transcript + cabinet replacement contradiction)
