# Evidently — 2-Minute Demo Script (HackBerlin 2026)

- **Target Runtime:** ~1:45 – 1:55 (strictly **≤ 2:00**)
- **Total Spoken Length:** ~248 words (~145–155 wpm)
- **Tools Mention Strategy:** **Gradium** is named naturally during live capture; the rest of the stack (**Gemini 4 Hydrogen**, **Gemini Decision-1**, **AudioWorklet**, **Force-Graph**, **Deterministic Guardrails**) appears cleanly via subtle on-screen **Tool Pop-up Pills** in each scene so the narration stays crisp and product-focused.

---

## Scene-by-Scene Script & Cue Sheet

### 01 · Intro — Meet Evidently *(~0:00 – 0:10)*
- **Visual:** Evidently brand hero & 4-stage flow preview (`/phone` → Evidence Graph → Verified Checklist + Attached Photos → 100-Case Benchmark).
- **Tool Pop-up:** `Stack: Gradium STT · Gemini 4 · Decision-1 · Node.js`
- **Spoken Script:**
  > "Site appraisals shouldn't end in hours of manual form-filling. Evidently turns noisy field conversations and unlabeled site photos into verified, evidence-backed checklists in minutes."

---

### 02 · Voice Recording & Speaker Annotation *(~0:10 – 0:32)*
- **Visual:** Side-by-side live `/phone` views — (1) 5-second Pre-Brief Voice Anchor card, (2) Active recording screen showing live **Gradium** transcript, color-coded speaker badges (`Appraiser`, `Peter Schulze`), RMS proximity ratio, and a flagged overlap turn ready for 1-tap review.
- **Tool Pop-up:** `Tools: Gradium Real-Time STT · AudioWorklet · Gemini 4 & Decision-1`
- **Spoken Script:**
  > "On site, the appraiser records a five-second brief to lock in a voice anchor and mic-proximity baseline. Live audio streams through Gradium real-time speech-to-text. Each turn gets provisionally tagged by role and mic volume, then acoustically verified against the anchor in one batch pass, flagging only overlaps for one-tap review."

---

### 03 · Deep Dive 1 — Evidence Selection & Evidence Graph *(~0:32 – 0:51)*
- **Visual:** Live `/desktop` **Evidence Graph** view showing transcript quotes, photo thumbnails, checklist requirements, and conflict flags connected in an interactive 2D graph, plus Stage 0 automatic block pruning callout (`100% PV/HP F1`, `100% solar-thermal decoy immunity`).
- **Tool Pop-up:** `Tools: Gemini Decision-1 Pruning · Gemini 4 · Force-Graph`
- **Spoken Script:**
  > "Once synced to desktop, irrelevant checklist blocks are pruned automatically, even ignoring solar-thermal decoys on heat-pump visits. Every transcript turn and site photo is matched to specific requirements, building an interactive Evidence Graph that connects quotes, photos, checklist items, and red flags in one view."

---

### 04 · Deep Dive 2 — Checklist Auto-Fill, Verbatim Grounding & Calibration *(~0:51 – 1:11)*
- **Visual:** Live `/desktop` **Checklist + AI Provenance & Evidence** inspector showing auto-filled Radio/Checkbox/Freetext items with `from transcript` / `from photo` provenance, verbatim quote proof, deterministic guardrail checks (`6 kW ≠ 8 kW`, `"nicht"` negation check), and sub-second calibrated confidence (`0.99 s`, `0 output tokens`).
- **Tool Pop-up:** `Tools: Gemini 4 Hydrogen · Decision-1 (0 out tokens) · Quote Guardrails`
- **Spoken Script:**
  > "Clicking any filled radio, checkbox, or freetext field reveals its exact verbatim quote or visual proof. Deterministic guardrails verify exact numbers and negations so measurements never hallucinate, while single-pass confidence calibration scores every item in under one second—auto-accepting high-confidence fields and surfacing only gaps for review."

---

### 05 · Deep Dive 3 — Image Attachment, Photo QA & Speech-vs-Photo Conflicts *(~1:11 – 1:32)*
- **Visual:** Live `/desktop` **Meter Cabinet** segment showing raw smartphone photos automatically attached to the right checklist slot, the red **Speech-vs-Photo Conflict** card (*"Modernized in 2018"* vs. vintage wooden cabinet & porcelain fuses with 1-click visual-truth resolution), and an inset of **Photo QA Retake** catching blinding flash glare on a digital meter.
- **Tool Pop-up:** `Tools: Gemini 4 Vision Routing · Decision-1 Photo QA & Conflict Check`
- **Spoken Script:**
  > "Unlabeled smartphone photos are automatically routed and attached to the right checklist slots. Photo QA flags flash glare, darkness, or obstructions for retake, and every image is cross-checked against speech. When a homeowner claims a modern cabinet, the photo exposes vintage porcelain fuses for one-click conflict resolution."

---

### 06 · Statistics — 100-Scenario Empirical Benchmark *(~1:32 – 1:54)*
- **Visual:** Evidently-branded benchmark scorecard with headline KPIs (`100% Quote Grounding`, `100% Guardrail Precision`, `0.977 Conflict AUROC`, `0.969 Missing-Info AUROC`, `0.965 Photo QA AUROC`, `97.6% Accuracy @ τ≥90%`, `72.8% Review Automated`, `0.99 s · 0 Output Tokens`) + empirical ROC curves and Human-in-the-Loop Risk-Coverage chart.
- **Tool Pop-up:** `Built with: Gradium STT · Gemini 4 Hydrogen · Gemini Decision-1`
- **Spoken Script:**
  > "Across one hundred live scenarios and two hundred fifty-two photos, we hit one hundred percent quote grounding and guardrail precision, zero-point-nine-seven-seven AUROC on contradictions, and zero-point-nine-six-five on Photo QA. At ninety percent confidence, auto-accepted fields reach ninety-seven-point-six percent accuracy—automating seventy-three percent of review in under one second. There is only so much we can mention here, so if we convinced you let me show you that it really works on stage!"
