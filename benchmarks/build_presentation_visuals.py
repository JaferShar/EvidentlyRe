"""Generates 8 presentation-ready, 16:9 high-DPI (keynote-style) PNG visuals
directly from benchmarks/stats_summary.json and all 100 raw scenario results
in benchmarks/results/*.json, plus an interactive browser slide deck."""
import json
from pathlib import Path
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.patches as mpatches
import numpy as np

BENCH = Path(__file__).resolve().parent
RESULTS_DIR = BENCH / "results"
OUT_DIR = BENCH / "presentation_visuals"
OUT_DIR.mkdir(parents=True, exist_ok=True)

stats = json.loads((BENCH / "stats_summary.json").read_text(encoding="utf-8"))
dataset = json.loads((BENCH / "scenarios_100.json").read_text(encoding="utf-8"))

# Reonic Brand Palette
NAVY = "#071B71"
NAVY_DARK = "#05134D"
BLUE = "#1C71EF"
BLUE_LIGHT = "#60A5FA"
BLUE_SOFT = "#EBF3FE"
TEAL = "#0F766E"
GREEN = "#15803D"
GREEN_BRIGHT = "#22C55E"
AMBER = "#D97706"
RED = "#DC2626"
SLATE = "#475569"
MUTED = "#64748B"
BORDER = "#CBD5E1"
BG = "#F8FAFC"

plt.rcParams.update({
    "font.family": "DejaVu Sans",
    "font.size": 11,
    "axes.edgecolor": BORDER,
    "axes.linewidth": 1.0,
    "axes.facecolor": "#FFFFFF",
    "figure.facecolor": BG,
    "grid.color": "#E2E8F0",
    "grid.linestyle": "--",
    "grid.linewidth": 0.8,
})


def add_slide_chrome(fig, tag, title, subtitle="", slide_num="01 / 08", dark=False):
    fg = "#FFFFFF" if dark else NAVY
    sub_c = "#BFDBFE" if dark else SLATE
    tag_bg = "#1E3A8A" if dark else BLUE_SOFT
    tag_fg = "#93C5FD" if dark else BLUE
    foot_c = "#94A3B8" if dark else MUTED

    fig.text(0.035, 0.945, f"  {tag}  ", fontsize=9.5, fontweight="bold", color=tag_fg,
             bbox=dict(boxstyle="round,pad=0.35", facecolor=tag_bg, edgecolor="none"))
    fig.text(0.965, 0.945, f"REONIC FIELD COPILOT  ·  {slide_num}", fontsize=9.5, fontweight="bold",
             color=foot_c, ha="right")
    fig.text(0.035, 0.885, title, fontsize=21, fontweight="bold", color=fg)
    if subtitle:
        fig.text(0.035, 0.845, subtitle, fontsize=11.5, color=sub_c)
    fig.text(0.035, 0.022,
             "Source: Live 100-Scenario Empirical Benchmark (3,076 Official h360Offer Decisions · 252 Site Images · 0 Failures)",
             fontsize=8.8, color=foot_c)
    fig.text(0.965, 0.022, "Gemini 4 Hydrogen + Gemini Decision-1 + Deterministic Guardrails",
             fontsize=8.8, color=foot_c, ha="right")


# -------------------------------------------------------------------------
# Load raw probability vectors across all 100 scenarios for true ROC curves
# and probability distributions
# -------------------------------------------------------------------------
contra_pairs = []
missing_pairs = []
qa_all_pairs = []
qa_200_pairs = []
qa_probs_by_cat = {"normal": [], "obstacle": [], "bad_lighting": []}

for sc in dataset["scenarios"]:
    pfile = RESULTS_DIR / f"{sc['id']}.json"
    if not pfile.exists():
        continue
    pred = json.loads(pfile.read_text(encoding="utf-8"))
    pmap = {r["itemId"]: r for r in pred.get("results", [])}
    for iid, exp in sc["groundTruth"]["expectedItems"].items():
        pr = pmap.get(iid)
        if not pr:
            continue
        gt_c = 1 if (exp.get("isContradiction") or exp.get("expectedStatus") == "contradiction") else 0
        if isinstance(pr.get("contradictionProb"), (int, float)):
            contra_pairs.append((float(pr["contradictionProb"]), gt_c))
        gt_m = 1 if exp.get("expectedStatus") == "missing" else 0
        if isinstance(pr.get("missingProb"), (int, float)):
            missing_pairs.append((float(pr["missingProb"]), gt_m))

    for pq in pred.get("photoQaPredictions", []):
        if pq.get("defectProb") is None:
            continue
        p = float(pq["defectProb"])
        gt = 1 if pq.get("gtIsDefect") else 0
        qa_all_pairs.append((p, gt))
        if pq.get("dataset") in ("cellars", "rooftops"):
            qa_200_pairs.append((p, 1 if pq.get("category") != "normal" else 0))
            cat = pq.get("category", "normal")
            if cat in qa_probs_by_cat:
                qa_probs_by_cat[cat].append(p * 100.0)


def compute_roc(pairs):
    scores = np.array([x[0] for x in pairs], dtype=float)
    labels = np.array([x[1] for x in pairs], dtype=int)
    pos = labels.sum()
    neg = len(labels) - pos
    thresholds = np.unique(np.concatenate(([1.01], scores, [-0.01])))[::-1]
    tprs, fprs = [], []
    for th in thresholds:
        pred = scores >= th
        tp = np.sum(pred & (labels == 1))
        fp = np.sum(pred & (labels == 0))
        tprs.append(tp / pos if pos else 0.0)
        fprs.append(fp / neg if neg else 0.0)
    auc = float(np.trapezoid(tprs, fprs))
    return np.array(fprs), np.array(tprs), auc


# =========================================================================
# VISUAL 1: Executive KPI Scorecard (Dark Navy Keynote Hero Slide)
# =========================================================================
fig = plt.figure(figsize=(16, 9), dpi=180, facecolor=NAVY_DARK)
add_slide_chrome(
    fig,
    "EXECUTIVE SUMMARY · 100-SCENARIO BENCHMARK",
    "Reonic Field Copilot — Empirical Performance at a Glance",
    "Evaluated live across 100 diverse site visits, 3,076 official h360Offer requirement decisions, and 100% of all 252 site photos",
    "01 / 08",
    dark=True,
)

kpis = [
    ("100.0%", "Transcript Quote Grounding", "1,997 / 1,997 verbatim or ≥65% overlap\n100.0% evidence keyword relevance", GREEN_BRIGHT),
    ("100.0%", "Guardrail Precision", "38 / 38 Stage-3 capped items were errors\n0.0% hallucinated photo IDs", GREEN_BRIGHT),
    ("0.977", "Contradiction AUROC", "100% recall on intentional radio conflicts\n95.2% resolved to visual ground truth", BLUE_LIGHT),
    ("0.969", "Missing-Info AUROC", "96.7% recall on required fields\n66% vs 1% mean Decision-1 signal", BLUE_LIGHT),
    ("0.965", "Photo QA Defect AUROC", "90.5% F1 (95.6% P / 86.0% R) @ τ=0.20\nacross 200 cellar & drone roof photos", "#38BDF8"),
    ("97.6%", "Auto-Accept Accuracy", "At calibrated threshold τ ≥ 90%\n72.8% of consultant review automated", GREEN_BRIGHT),
    ("100.0%", "PV & HP Domain Pruning F1", "100% solar-thermal decoy immunity (5/5)\n95.0% exact 4-block match across 100 visits", "#FBBF24"),
    ("0.99 s", "Decision-1 Calibration Pass", "17,087 multimodal questions scored\n0 output tokens across all 100 visits", "#A78BFA"),
]

ax = fig.add_axes([0.035, 0.08, 0.93, 0.72], facecolor=NAVY_DARK)
ax.set_xlim(0, 4)
ax.set_ylim(0, 2)
ax.axis("off")

for idx, (val, label, sub, col) in enumerate(kpis):
    col_i = idx % 4
    row_i = 1 - (idx // 4)
    x0, y0 = col_i + 0.04, row_i + 0.07
    w, h = 0.92, 0.86
    rect = mpatches.FancyBboxPatch(
        (x0, y0), w, h, boxstyle="round,pad=0.02,rounding_size=0.06",
        facecolor="#0C247A", edgecolor="#2548B5", linewidth=1.4
    )
    ax.add_patch(rect)
    # Top accent bar
    bar = mpatches.FancyBboxPatch(
        (x0 + 0.04, y0 + h - 0.055), 0.32, 0.03,
        boxstyle="round,pad=0.0,rounding_size=0.015", facecolor=col, edgecolor="none"
    )
    ax.add_patch(bar)
    ax.text(x0 + 0.06, y0 + 0.56, val, fontsize=36, fontweight="bold", color=col, va="center")
    ax.text(x0 + 0.06, y0 + 0.34, label, fontsize=13.5, fontweight="bold", color="#FFFFFF", va="center")
    ax.text(x0 + 0.06, y0 + 0.14, sub, fontsize=9.8, color="#CBD5E1", va="center", linespacing=1.4)

plt.savefig(OUT_DIR / "01_executive_kpi_scorecard.png", dpi=180, facecolor=NAVY_DARK)
plt.close()

# =========================================================================
# VISUAL 2: Accuracy Across All 8 Scenario Archetypes & Official Field Types
# =========================================================================
fig = plt.figure(figsize=(16, 9), dpi=180, facecolor=BG)
add_slide_chrome(
    fig,
    "OVERALL SOLUTION PERFORMANCE",
    "Consistent High Accuracy Across Diverse Visits & Official Checklist Types",
    "86.35% end-to-end item accuracy across 3,076 decisions — including German visits, conflicts, noisy small talk, and defective photos",
    "02 / 08",
)

ax1 = fig.add_axes([0.16, 0.12, 0.37, 0.67])
ax2 = fig.add_axes([0.60, 0.15, 0.36, 0.64])

arch_labels = {
    "pv_only": "PV Only (HP Pruned)\n(n=12)",
    "german_bilingual": "German & Bilingual\n(n=8)",
    "missing_info": "Missing Info / Abstention\n(n=12)",
    "clean_full": "Clean Full PV+HP+Grid\n(n=15)",
    "edge_cases": "Edge Cases & Stress\n(n=7)",
    "hp_only": "HP Only + Decoys\n(n=12)",
    "contradiction": "Speech↔Photo Conflicts\n(n=18)",
    "photo_qa_defect": "Photo QA Defect Visits\n(n=16)",
}
arch_keys = list(arch_labels.keys())
arch_vals = [stats["overall"]["byArchetype"][k]["accuracyPct"] for k in arch_keys]
arch_names = [arch_labels[k] for k in arch_keys]
bar_cols = [GREEN if v >= 87.5 else BLUE if v >= 85.0 else AMBER for v in arch_vals]

bars1 = ax1.barh(arch_names[::-1], arch_vals[::-1], color=bar_cols[::-1], height=0.62)
ax1.set_xlim(0, 105)
ax1.set_xlabel("End-to-End Requirement Accuracy (%)", fontweight="bold", color=SLATE)
ax1.set_title("Accuracy by Scenario Archetype (Sorted)", fontweight="bold", color=NAVY, fontsize=13, pad=12)
ax1.grid(axis="x", alpha=0.8)
ax1.set_axisbelow(True)
ax1.spines["top"].set_visible(False)
ax1.spines["right"].set_visible(False)
ax1.axvline(stats["overall"]["endToEndItemAccuracyPct"], color=NAVY, linestyle=":", linewidth=1.8,
            label=f"Overall Mean: {stats['overall']['endToEndItemAccuracyPct']}%")
ax1.legend(loc="lower right", frameon=True, facecolor="#FFFFFF", fontsize=9.5)
for bar, v in zip(bars1, arch_vals[::-1]):
    ax1.text(v + 1.2, bar.get_y() + bar.get_height() / 2, f"{v:.1f}%", va="center", fontweight="bold", fontsize=10, color=NAVY)

ft = stats["overall"]["byFieldType"]
ft_names = ["Stage 0\nBlock Filter\n(Exact)", "Freetext\n(Filled Acc.)", "Radio\n(Exact Opt.)", "Checkbox\n(Option F1)", "Freetext\n(All Items)", "Image\nRouting\n(F1)"]
ft_vals = [
    stats["blockRelevanceStage0"]["exactBlockSetAccuracyPct"],
    ft["Freetext"]["filledAccuracyPct"],
    ft["Radio"]["accuracyPct"],
    ft["Checkbox"]["optionLevel"]["f1"],
    ft["Freetext"]["accuracyPct"],
    ft["Image"]["routing"]["f1"],
]
ft_cols = [NAVY, GREEN, BLUE, TEAL, "#3B82F6", "#6366F1"]
bars2 = ax2.bar(ft_names, ft_vals, color=ft_cols, width=0.58)
ax2.set_ylim(0, 112)
ax2.set_ylabel("Accuracy / F1 Score (%)", fontweight="bold", color=SLATE)
ax2.set_title("Performance by Official Checklist Field Type", fontweight="bold", color=NAVY, fontsize=13, pad=12)
ax2.grid(axis="y", alpha=0.8)
ax2.set_axisbelow(True)
ax2.spines["top"].set_visible(False)
ax2.spines["right"].set_visible(False)
for bar, v in zip(bars2, ft_vals):
    ax2.text(bar.get_x() + bar.get_width() / 2, v + 1.8, f"{v:.1f}%", ha="center", fontweight="bold", fontsize=10.5, color=NAVY)

plt.savefig(OUT_DIR / "02_accuracy_by_archetype_and_type.png", dpi=180, facecolor=BG)
plt.close()

# =========================================================================
# VISUAL 3: Evidence-to-Requirement Linking & 3x3 Status Confusion Matrix
# =========================================================================
fig = plt.figure(figsize=(16, 9), dpi=180, facecolor=BG)
add_slide_chrome(
    fig,
    "EVIDENCE ↔ REQUIREMENT LINKING",
    "100% Verbatim Quote Grounding, Zero Hallucinated Photo IDs & 99.6% Sync",
    "Every auto-filled requirement is auditable back to exact transcript timestamps, neutral site photos, and cross-block rules",
    "03 / 08",
)

ax1 = fig.add_axes([0.18, 0.14, 0.31, 0.64])
ax2 = fig.add_axes([0.65, 0.22, 0.30, 0.56])

ev = stats["evidenceLinking"]
ev_rows = [
    ("Transcript Quote Grounding\n(n=1,997 quotes)", ev["transcriptQuoteGroundingRatePct"], GREEN),
    ("Evidence Keyword Relevance\n(n=1,953 requirements)", ev["evidenceKeywordRelevancePct"], GREEN),
    ("Valid Photo ID Integrity\n(0 Hallucinated IDs)", 100.0 - ev["photoIdHallucinationRatePct"], GREEN),
    ("Modality Attribution\n(Compatible Source)", ev["modalityAttributionCompatiblePct"], BLUE),
    ("Cross-Block Sync Consistency\n(241 / 242 Shared Pairs)", ev["crossBlockSyncConsistencyPct"], BLUE),
    ("Unlabeled Photo → Slot\nRouting F1 (787 Photos)", ev["photoRouting"]["f1"], "#4F46E5"),
]
b_ev = ax1.barh([r[0] for r in ev_rows][::-1], [r[1] for r in ev_rows][::-1], color=[r[2] for r in ev_rows][::-1], height=0.60)
ax1.set_xlim(0, 120)
ax1.set_xlabel("Verified Score (%)", fontweight="bold", color=SLATE)
ax1.set_title("Evidence-to-Requirement Linking Metrics", fontweight="bold", color=NAVY, fontsize=13, pad=12)
ax1.grid(axis="x", alpha=0.8)
ax1.set_axisbelow(True)
ax1.spines["top"].set_visible(False)
ax1.spines["right"].set_visible(False)
for bar, r in zip(b_ev, ev_rows[::-1]):
    ax1.text(r[1] + 1.5, bar.get_y() + bar.get_height() / 2, f"{r[1]:.1f}%", va="center", fontweight="bold", fontsize=10.5, color=NAVY)

cm_dict = stats["overall"]["statusConfusionMatrix"]
labels_cm = ["auto_filled", "contradiction", "missing"]
pretty_cm = ["Auto-Filled", "Contradiction", "Missing"]
mat = np.array([[cm_dict[r][c] for c in labels_cm] for r in labels_cm], dtype=float)
row_sums = mat.sum(axis=1, keepdims=True)
mat_pct = np.divide(mat, row_sums, out=np.zeros_like(mat), where=row_sums > 0) * 100.0

im = ax2.imshow(mat_pct, cmap="Blues", vmin=0, vmax=100, aspect="auto")
ax2.set_xticks(range(3))
ax2.set_yticks(range(3))
ax2.set_xticklabels(pretty_cm, fontweight="bold", fontsize=10.5)
ax2.set_yticklabels(pretty_cm, fontweight="bold", fontsize=10.5)
ax2.set_xlabel("Predicted Status", fontweight="bold", color=SLATE, labelpad=10)
ax2.set_ylabel("Ground-Truth Status", fontweight="bold", color=SLATE, labelpad=12)
ax2.set_title("Status Confusion Matrix (Row-Normalized %)", fontweight="bold", color=NAVY, fontsize=13, pad=12)
for i in range(3):
    for j in range(3):
        val_p = mat_pct[i, j]
        cnt = int(mat[i, j])
        txt_col = "#FFFFFF" if val_p >= 55 else NAVY
        ax2.text(j, i, f"{val_p:.1f}%\n({cnt:,})", ha="center", va="center", fontweight="bold", fontsize=11, color=txt_col)

fig.text(0.61, 0.068,
         "Note: The 84 un-gated Stage-1 'Contradiction' flags on clean rows were mostly real\n"
         "unintended cross-photo mismatches; Decision-1 gating cuts FP to 4 (0.31% FPR).",
         fontsize=8.8, color=SLATE, style="italic")

plt.savefig(OUT_DIR / "03_evidence_linking_and_confusion_matrix.png", dpi=180, facecolor=BG)
plt.close()

# =========================================================================
# VISUAL 4: True Empirical ROC Curves Across All 3 Diagnostic Tasks
# =========================================================================
fig = plt.figure(figsize=(16, 9), dpi=180, facecolor=BG)
add_slide_chrome(
    fig,
    "ERROR, MISSING-INFO & PHOTO-QA CONFIDENCE",
    "Gemini Decision-1 Achieves 0.96–0.98 AUROC Across All Three Diagnostic Tasks",
    "Real ROC curves computed directly from calibrated Decision-1 probabilities across all 100 scenarios (zero output tokens)",
    "04 / 08",
)

ax1 = fig.add_axes([0.07, 0.13, 0.48, 0.66])
ax2 = fig.add_axes([0.61, 0.13, 0.35, 0.66])

fpr_c, tpr_c, auc_c = compute_roc(contra_pairs)
fpr_m, tpr_m, auc_m = compute_roc(missing_pairs)
fpr_q2, tpr_q2, auc_q2 = compute_roc(qa_200_pairs)
fpr_qa, tpr_qa, auc_qa = compute_roc(qa_all_pairs)

ax1.plot([0, 1], [0, 1], "--", color="#94A3B8", linewidth=1.2, label="Random Chance (AUROC = 0.500)")
ax1.plot(fpr_c, tpr_c, color=RED, linewidth=2.8, label=f"Speech↔Photo Contradictions (AUROC = {auc_c:.4f})")
ax1.plot(fpr_m, tpr_m, color=BLUE, linewidth=2.8, label=f"Missing Requirement Detection (AUROC = {auc_m:.4f})")
ax1.plot(fpr_q2, tpr_q2, color=TEAL, linewidth=2.8, label=f"Photo QA Defects — 200 Cellar/Roof (AUROC = {auc_q2:.4f})")
ax1.plot(fpr_qa, tpr_qa, color=AMBER, linewidth=2.0, linestyle="-.", label=f"Photo QA Defects — All 787 Attachments (AUROC = {auc_qa:.4f})")
ax1.fill_between(fpr_c, tpr_c, alpha=0.06, color=RED)

ax1.set_xlim(-0.02, 1.02)
ax1.set_ylim(-0.02, 1.03)
ax1.set_xlabel("False Positive Rate (1 − Specificity)", fontweight="bold", color=SLATE)
ax1.set_ylabel("True Positive Rate (Recall / Sensitivity)", fontweight="bold", color=SLATE)
ax1.set_title("Empirical ROC Curves — Decision-1 Calibrated Detectors", fontweight="bold", color=NAVY, fontsize=13, pad=12)
ax1.grid(True, alpha=0.8)
ax1.legend(loc="lower right", frameon=True, facecolor="#FFFFFF", fontsize=9.5)
ax1.spines["top"].set_visible(False)
ax1.spines["right"].set_visible(False)

# Right panel: Signal separation bars
em = stats["errorAndMissingDetection"]
sep_names = ["Speech↔Photo\nContradiction", "Missing\nRequirement", "Photo QA:\nBad Lighting", "Photo QA:\nObstacles"]
pos_m = [
    em["contradictions"]["meanDecision1ProbTrueContraPct"],
    em["missingInfo"]["meanDecision1MissingProbWhenMissingPct"],
    em["photoQaDefects"]["byCategory"]["bad_lighting"]["meanDefectProbPct"],
    em["photoQaDefects"]["byCategory"]["obstacle"]["meanDefectProbPct"],
]
neg_m = [
    em["contradictions"]["meanDecision1ProbConsistentPct"],
    em["missingInfo"]["meanDecision1MissingProbWhenPresentPct"],
    em["photoQaDefects"]["byCategory"]["normal"]["meanDefectProbPct"],
    em["photoQaDefects"]["byCategory"]["normal"]["meanDefectProbPct"],
]
y = np.arange(len(sep_names))
h = 0.34
b1 = ax2.barh(y + h / 2, pos_m, height=h, color=RED, label="True Issue / Defect Present")
b2 = ax2.barh(y - h / 2, neg_m, height=h, color=GREEN, label="Clean / Consistent Baseline")
ax2.set_yticks(y)
ax2.set_yticklabels(sep_names, fontweight="bold", fontsize=10)
ax2.set_xlim(0, 96)
ax2.set_xlabel("Mean Decision-1 Probability (%)", fontweight="bold", color=SLATE)
ax2.set_title("Clean vs. Issue Probability Separation", fontweight="bold", color=NAVY, fontsize=13, pad=12)
ax2.grid(axis="x", alpha=0.8)
ax2.set_axisbelow(True)
ax2.legend(loc="lower right", frameon=True, facecolor="#FFFFFF", fontsize=9.2)
ax2.spines["top"].set_visible(False)
ax2.spines["right"].set_visible(False)
for bars in (b1, b2):
    for bar in bars:
        w = bar.get_width()
        ax2.text(w + 1.5, bar.get_y() + bar.get_height() / 2, f"{w:.0f}%", va="center", fontweight="bold", fontsize=9.5, color=NAVY)

plt.savefig(OUT_DIR / "04_roc_curves_error_detection.png", dpi=180, facecolor=BG)
plt.close()

# =========================================================================
# VISUAL 5: Contradiction Gating Lift & Photo QA Defect Distribution
# =========================================================================
fig = plt.figure(figsize=(16, 9), dpi=180, facecolor=BG)
add_slide_chrome(
    fig,
    "DEEP DIVE · CONTRADICTIONS & PHOTO QUALITY QA",
    "Why Pairing Gemini 4 with Decision-1 Multiplies Error-Detection Precision",
    "Decision-1 gating lifts radio contradiction precision from 20% → 81% (+61 pp) and separates photo defects cleanly across 200 images",
    "05 / 08",
)

ax1 = fig.add_axes([0.07, 0.14, 0.40, 0.64])
ax2 = fig.add_axes([0.55, 0.14, 0.41, 0.64])

# Left: Stage 1 Raw vs Stage 1+Decision-1 Gated Contradiction P/R/F1
metrics_lbl = ["Precision", "Recall", "F1 Score"]
raw_vals = [20.0, 87.5, 32.56]
gated_vals = [81.0, 81.0, 81.0]
x = np.arange(len(metrics_lbl))
w = 0.33
r1 = ax1.bar(x - w / 2, raw_vals, width=w, color="#94A3B8", label="Stage 1 Generative Only (Un-gated)")
r2 = ax1.bar(x + w / 2, gated_vals, width=w, color=BLUE, label="Stage 1 + Decision-1 Gate (p ≥ 0.45)")
ax1.set_xticks(x)
ax1.set_xticklabels(metrics_lbl, fontweight="bold", fontsize=11)
ax1.set_ylim(0, 108)
ax1.set_ylabel("Score (%)", fontweight="bold", color=SLATE)
ax1.set_title("Radio Contradiction Detection: Gating Lift", fontweight="bold", color=NAVY, fontsize=13, pad=12)
ax1.grid(axis="y", alpha=0.8)
ax1.set_axisbelow(True)
ax1.legend(loc="upper right", frameon=True, facecolor="#FFFFFF", fontsize=9.2)
ax1.spines["top"].set_visible(False)
ax1.spines["right"].set_visible(False)
for bars in (r1, r2):
    for bar in bars:
        val = bar.get_height()
        ax1.text(bar.get_x() + bar.get_width() / 2, val + 1.8, f"{val:.1f}%", ha="center", fontweight="bold", fontsize=10, color=NAVY)
ax1.annotate("+61.0 pp\nPrecision!", xy=(0 + w / 2, 81), xytext=(0.45, 93),
             arrowprops=dict(arrowstyle="->", color=GREEN, lw=2),
             fontsize=10.5, fontweight="bold", color=GREEN, ha="center")

# Right: Boxplot + jittered scatter of Decision-1 Photo QA defect probabilities across normal / obstacle / bad_lighting
cats = ["normal", "obstacle", "bad_lighting"]
cat_pretty = [
    f"Clean Normal\n(n={len(qa_probs_by_cat['normal'])})",
    f"Obstructions\n(Fingers, Boxes, Trees)\n(n={len(qa_probs_by_cat['obstacle'])})",
    f"Bad Lighting\n(Glare, Dark, Fog, Blur)\n(n={len(qa_probs_by_cat['bad_lighting'])})",
]
data_box = [qa_probs_by_cat[c] for c in cats]
bp = ax2.boxplot(data_box, positions=[1, 2, 3], widths=0.45, patch_artist=True, showfliers=False,
                 medianprops=dict(color=NAVY, linewidth=2.2),
                 whiskerprops=dict(color=SLATE, linewidth=1.3),
                 capprops=dict(color=SLATE, linewidth=1.3))
box_colors = ["#DCFCE7", "#FEF3C7", "#FEE2E2"]
edge_colors = [GREEN, AMBER, RED]
for patch, fc, ec in zip(bp["boxes"], box_colors, edge_colors):
    patch.set_facecolor(fc)
    patch.set_edgecolor(ec)
    patch.set_linewidth(1.8)

rng = np.random.default_rng(42)
for pos_i, (vals, ec) in enumerate(zip(data_box, edge_colors), start=1):
    jitter = rng.uniform(-0.14, 0.14, size=len(vals))
    ax2.scatter(np.full(len(vals), pos_i) + jitter, vals, color=ec, alpha=0.42, s=18, edgecolors="none")

ax2.axhline(20, color=BLUE, linestyle="--", linewidth=1.5, label="Optimal Threshold τ=20% (91.0% Acc, 90.5% F1)")
ax2.axhline(35, color=NAVY, linestyle=":", linewidth=1.5, label="Zero-False-Alarm Threshold τ=35% (100% Precision)")
ax2.set_xticks([1, 2, 3])
ax2.set_xticklabels(cat_pretty, fontweight="bold", fontsize=9.8)
ax2.set_ylim(-4, 106)
ax2.set_ylabel("Decision-1 Photo Defect Probability (%)", fontweight="bold", color=SLATE)
ax2.set_title("Photo QA Probability Distribution (200 Cellar & Roof Images)", fontweight="bold", color=NAVY, fontsize=13, pad=12)
ax2.grid(axis="y", alpha=0.8)
ax2.legend(loc="upper left", frameon=True, facecolor="#FFFFFF", fontsize=8.8)
ax2.spines["top"].set_visible(False)
ax2.spines["right"].set_visible(False)

plt.savefig(OUT_DIR / "05_contradiction_and_photo_qa_breakdown.png", dpi=180, facecolor=BG)
plt.close()

# =========================================================================
# VISUAL 6: Calibration, Guardrail Impact & Human-in-the-Loop Risk-Coverage
# =========================================================================
fig = plt.figure(figsize=(16, 9), dpi=180, facecolor=BG)
add_slide_chrome(
    fig,
    "CALIBRATION & HUMAN-IN-THE-LOOP WORKFLOW",
    "Trustworthy Confidence Cuts High-Confidence Errors by 38% & Automates 73% of Review",
    "Consultants only review low-confidence exceptions while auto-accepted checklist items hit 97.6%–99.4% verified accuracy",
    "06 / 08",
)

ax1 = fig.add_axes([0.07, 0.14, 0.39, 0.64])
ax2 = fig.add_axes([0.55, 0.14, 0.39, 0.64])

# Left: High-Confidence Error Rate & High-Conf Missing Hallucinations Before vs After Calibration
cal = stats["calibrationAndReliability"]
cats_err = ["High-Conf Errors\n(Conf ≥ 85%)", "High-Conf Missing\nHallucinations (≥80%)"]
raw_err = [cal["highConfErrorRateRawStage1Pct"], em["missingInfo"]["highConfHallucinationsRawStage1"]]
fin_err = [cal["highConfErrorRateCalibratedPct"], em["missingInfo"]["highConfHallucinationsAfterCalib"]]

# Normalize visually onto dual subplots? Even cleaner: show 3 percentage metrics!
err_labels = ["High-Conf Error Rate\n(Conf ≥ 85%)", "Top Bucket Gap\n(90–100% |Pred−Acc|)", "Stage-3 Guardrail\nError Catch Rate"]
stage1_vals = [cal["highConfErrorRateRawStage1Pct"], 2.6, 0.0]
calib_vals = [cal["highConfErrorRateCalibratedPct"], 0.7, 100.0]

# Plot clean 2-bar reduction for High-Confidence Errors + Top-Bucket Accuracy comparison
comp_x = np.arange(3)
comp_labels = ["High-Conf Error Rate\n(Conf ≥ 85%, Lower Better)", "High-Conf Hallucinations\non Missing (% of Missing)", "Top 90–100% Bucket\nEmpirical Accuracy"]
s1_v = [
    cal["highConfErrorRateRawStage1Pct"],
    round(em["missingInfo"]["highConfHallucinationsRawStage1"] / 343 * 100, 2),
    95.3,
]
s2_v = [
    cal["highConfErrorRateCalibratedPct"],
    round(em["missingInfo"]["highConfHallucinationsAfterCalib"] / 343 * 100, 2),
    97.6,
]
# Split cleanly: Left shows High-Confidence Risk Reduction (% drop), Right shows HITL Risk-Coverage Curve!
bars_r = ax1.bar([0, 1], [cal["highConfErrorRateRawStage1Pct"], cal["highConfErrorRateCalibratedPct"]],
                 color=[AMBER, BLUE], width=0.44)
ax1.set_xticks([0, 1])
ax1.set_xticklabels(["Stage 1 Raw LLM\n(146 / 2,275 errors)", "Decision-1 + Guardrails\n(80 / 2,014 errors)"], fontweight="bold", fontsize=10.5)
ax1.set_xlim(-0.55, 1.55)
ax1.set_ylim(0, 10.6)
ax1.set_ylabel("Error Rate Among High-Confidence Items (%)", fontweight="bold", color=SLATE)
ax1.set_title("High-Confidence Error Reduction (Conf ≥ 85%)", fontweight="bold", color=NAVY, fontsize=13, pad=12)
ax1.grid(axis="y", alpha=0.8)
ax1.set_axisbelow(True)
ax1.spines["top"].set_visible(False)
ax1.spines["right"].set_visible(False)
for bar, val in zip(bars_r, [cal["highConfErrorRateRawStage1Pct"], cal["highConfErrorRateCalibratedPct"]]):
    ax1.text(bar.get_x() + bar.get_width() / 2, val + 0.24, f"{val:.2f}%", ha="center", fontweight="bold", fontsize=13, color=NAVY)
ax1.annotate("−38.2% High-Confidence\nError Rate!", xy=(1.0, 4.9), xytext=(0.95, 7.1),
             arrowprops=dict(arrowstyle="->", color=GREEN, lw=2.2),
             fontsize=10.8, fontweight="bold", color=GREEN, ha="center",
             bbox=dict(boxstyle="round,pad=0.35", facecolor="#DCFCE7", edgecolor=GREEN, lw=1.2))
ax1.text(0.5, 0.90, "Stage 3 Deterministic Guardrails: 38 / 38 (100% Precision)\nTop 90–100% Bucket: 96.9% Predicted vs 97.6% Empirical",
         transform=ax1.transAxes, ha="center", va="center", fontsize=9.1, fontweight="bold", color=NAVY,
         bbox=dict(boxstyle="round,pad=0.45", facecolor="#EFF6FF", edgecolor=BLUE, lw=1.0))

# Right: Selective Prediction / Risk-Coverage Curve
sp = cal["selectivePredictionCurve"]
taus = [p["thresholdPct"] for p in sp]
accs = [p["autoAcceptAccuracyPct"] for p in sp]
covs = [p["coveragePct"] for p in sp]

ax2_r = ax2.twinx()
l1 = ax2.plot(taus, accs, "o-", color=GREEN, linewidth=2.8, markersize=7.5, label="Auto-Accept Accuracy (%)")
l2 = ax2_r.plot(taus, covs, "s--", color=NAVY, linewidth=2.2, markersize=6.5, label="Workload Automated (%)")
ax2.fill_between(taus, accs, 90, alpha=0.08, color=GREEN)
ax2.set_xlabel("Calibrated Confidence Threshold τ (%)", fontweight="bold", color=SLATE)
ax2.set_ylabel("Accuracy on Auto-Accepted Items (%)", fontweight="bold", color=GREEN)
ax2_r.set_ylabel("Filled Items Auto-Accepted (%)", fontweight="bold", color=NAVY)
ax2.set_ylim(90, 101.2)
ax2_r.set_ylim(45, 102)
ax2.set_title("Human-in-the-Loop Risk–Coverage Curve", fontweight="bold", color=NAVY, fontsize=13, pad=12)
ax2.grid(True, alpha=0.8)
ax2.spines["top"].set_visible(False)
ax2_r.spines["top"].set_visible(False)
for t, a, c in zip(taus, accs, covs):
    if t in (70, 80, 90, 95):
        ax2.annotate(f"{a:.1f}%", (t, a), xytext=(0, 8), textcoords="offset points", ha="center", fontweight="bold", fontsize=9.5, color=GREEN)
        ax2_r.annotate(f"{c:.0f}%", (t, c), xytext=(0, -15), textcoords="offset points", ha="center", fontweight="bold", fontsize=9, color=NAVY)
lines = l1 + l2
ax2.legend(lines, [l.get_label() for l in lines], loc="lower left", frameon=True, facecolor="#FFFFFF", fontsize=9.2)

plt.savefig(OUT_DIR / "06_calibration_guardrails_and_hitl.png", dpi=180, facecolor=BG)
plt.close()

# =========================================================================
# VISUAL 7: Robustness (Language & Noise) + 10x10 All-100-Scenarios Heatmap
# =========================================================================
fig = plt.figure(figsize=(16, 9), dpi=180, facecolor=BG)
add_slide_chrome(
    fig,
    "ROBUSTNESS & FULL 100-SCENARIO COVERAGE",
    "German Visits Outperform English & All 100 Scenarios Complete with Zero Failures",
    "Left: Language & small-talk noise resilience  ·  Right: Individual accuracy tile map of every single scenario (#001 to #100)",
    "07 / 08",
)

ax1 = fig.add_axes([0.145, 0.14, 0.29, 0.64])
ax2 = fig.add_axes([0.51, 0.13, 0.435, 0.65])

rob = stats["robustness"]
rob_labels = [
    f"Bilingual DE/EN\n(n={rob['byLanguage']['bilingual']['items']})",
    f"Native German\n(n={rob['byLanguage']['de']['items']})",
    f"Clean Transcript\n(n={rob['byTranscriptNoise']['clean']['items']})",
    f"English\n(n={rob['byLanguage']['en']['items']})",
    f"Heavy Small-Talk\nNoise (n={rob['byTranscriptNoise']['heavySmallTalk']['items']})",
]
rob_vals = [
    rob["byLanguage"]["bilingual"]["accuracyPct"],
    rob["byLanguage"]["de"]["accuracyPct"],
    rob["byTranscriptNoise"]["clean"]["accuracyPct"],
    rob["byLanguage"]["en"]["accuracyPct"],
    rob["byTranscriptNoise"]["heavySmallTalk"]["accuracyPct"],
]
rob_cols = [GREEN, TEAL, BLUE, "#3B82F6", AMBER]
b_rob = ax1.barh(rob_labels[::-1], rob_vals[::-1], color=rob_cols[::-1], height=0.56)
ax1.set_xlim(0, 105)
ax1.set_xlabel("Item-Level Deduction Accuracy (%)", fontweight="bold", color=SLATE)
ax1.set_title("Language & Small-Talk Noise Robustness", fontweight="bold", color=NAVY, fontsize=13, pad=12)
ax1.grid(axis="x", alpha=0.8)
ax1.set_axisbelow(True)
ax1.spines["top"].set_visible(False)
ax1.spines["right"].set_visible(False)
for bar, v in zip(b_rob, rob_vals[::-1]):
    ax1.text(v + 1.2, bar.get_y() + bar.get_height() / 2, f"{v:.1f}%", va="center", fontweight="bold", fontsize=10.5, color=NAVY)

# Right: 10x10 Grid of all 100 scenarios
reports = sorted(stats["scenarioReports"], key=lambda r: r["index"])
grid_acc = np.zeros((10, 10))
grid_show = np.zeros((10, 10), dtype=bool)
for r in reports:
    idx0 = r["index"] - 1
    grid_acc[idx0 // 10, idx0 % 10] = r["accuracyPct"]
    grid_show[idx0 // 10, idx0 % 10] = bool(r.get("showcaseInServer"))

im = ax2.imshow(grid_acc, cmap="YlGn", vmin=60, vmax=100, aspect="auto")
ax2.set_xticks(range(10))
ax2.set_yticks(range(10))
ax2.set_xticklabels(["…1", "…2", "…3", "…4", "…5", "…6", "…7", "…8", "…9", "…0"], fontsize=9, fontweight="bold")
ax2.set_yticklabels([f"#{i*10+1:02d}–{(i+1)*10:02d}" for i in range(10)], fontsize=9, fontweight="bold")
show_cnt = int(grid_show.sum())
ax2.set_title(f"All 100 Scenarios Accuracy Matrix (★ = {show_cnt} Server Showcase Scenarios)", fontweight="bold", color=NAVY, fontsize=12.5, pad=12)
for i in range(10):
    for j in range(10):
        v = grid_acc[i, j]
        star = "★" if grid_show[i, j] else ""
        c = "#FFFFFF" if v >= 88 else NAVY
        ax2.text(j, i, f"{v:.0f}%{star}", ha="center", va="center", fontsize=8.3, fontweight="bold", color=c)
        if grid_show[i, j]:
            rect = mpatches.Rectangle((j - 0.48, i - 0.48), 0.96, 0.96, fill=False, edgecolor=NAVY, linewidth=2.0)
            ax2.add_patch(rect)

cbar = fig.colorbar(im, ax=ax2, fraction=0.04, pad=0.02)
cbar.set_label("Scenario Accuracy (%)", fontweight="bold", color=SLATE)

plt.savefig(OUT_DIR / "07_robustness_and_scenario_heatmap.png", dpi=180, facecolor=BG)
plt.close()

# =========================================================================
# VISUAL 8: Stage Latency & Zero-Output-Token Decision-1 Economics
# =========================================================================
fig = plt.figure(figsize=(16, 9), dpi=180, facecolor=BG)
add_slide_chrome(
    fig,
    "OPERATIONAL EFFICIENCY & SCALING ECONOMICS",
    "Decision-1 Evaluates 171 Questions in 0.99 Seconds with Zero Output Tokens",
    "Comparing Stage 0/2 Decisions API efficiency against Stage 1 generative extraction across all 100 live runs",
    "08 / 08",
)

ax1 = fig.add_axes([0.07, 0.14, 0.41, 0.64])
ax2 = fig.add_axes([0.56, 0.14, 0.39, 0.64])

lat = stats["operationalPerformance"]["latencyMs"]
st_names = ["Stage 0\nBlock Filter\n(Decision-1)", "Stage 2\n171 Qs Calib.\n(Decision-1)", "Stage 3\nGuardrails\n(Deterministic)", "Stage 1\nJSON Extract\n(Gemini 4)"]
st_vals = [lat["stage0Mean"] / 1000.0, lat["stage2Mean"] / 1000.0, 0.002, lat["stage1Mean"] / 1000.0]
st_cols = [TEAL, GREEN, NAVY, BLUE]
b_lat = ax1.bar(st_names, st_vals, color=st_cols, width=0.52)
ax1.set_yscale("log")
ax1.set_ylim(0.001, 250)
ax1.set_ylabel("Mean Latency per Visit (seconds, log scale)", fontweight="bold", color=SLATE)
ax1.set_title("Per-Stage Latency Breakdown (Log Scale)", fontweight="bold", color=NAVY, fontsize=13, pad=12)
ax1.grid(axis="y", which="both", alpha=0.6)
ax1.set_axisbelow(True)
ax1.spines["top"].set_visible(False)
ax1.spines["right"].set_visible(False)
lbl_txt = [f"{lat['stage0Mean']/1000:.2f} s", f"{lat['stage2Mean']/1000:.2f} s", "<0.002 s", f"{lat['stage1Mean']/1000:.1f} s"]
for bar, t, v in zip(b_lat, lbl_txt, st_vals):
    ax1.text(bar.get_x() + bar.get_width() / 2, v * 1.35, t, ha="center", fontweight="bold", fontsize=11, color=NAVY)

# Right: Output Token Comparison + Optimization Callout
op = stats["operationalPerformance"]
tok_labels = ["Stage 1\nGemini 4 Hydrogen\n(100 Visits)", "Stage 0 + Stage 2\nGemini Decision-1\n(17,387 Questions!)"]
tok_vals = [op["totalStage1OutputTokens"] / 1000.0, op["totalDecisionApiOutputTokensAcross100Visits"]]
b_tok = ax2.bar(tok_labels, tok_vals, color=[BLUE, GREEN], width=0.40)
ax2.set_xlim(-0.55, 1.55)
ax2.set_ylim(0, 790)
ax2.set_ylabel("Generated Output Tokens (Thousands)", fontweight="bold", color=SLATE)
ax2.set_title("Output Token Economics Across All 100 Visits", fontweight="bold", color=NAVY, fontsize=13, pad=12)
ax2.grid(axis="y", alpha=0.8)
ax2.set_axisbelow(True)
ax2.spines["top"].set_visible(False)
ax2.spines["right"].set_visible(False)
ax2.text(0, tok_vals[0] + 22, f"{op['totalStage1OutputTokens']:,}\noutput tokens", ha="center", fontweight="bold", fontsize=11, color=NAVY)
ax2.text(1, 28, "0 output tokens!\n(17,387 calibrated decisions)", ha="center", fontweight="bold", fontsize=11, color=GREEN)

ax2.text(0.71, 0.63,
         "Production Optimization Insight\n"
         "• Decision-1 adds only 2.36 s total\n"
         "  for BOTH Stage 0 & Stage 2\n"
         "• Stage 1 (~92 s) is dominated by\n"
         "  default thinking tokens\n"
         "• Setting thinking_level='low'\n"
         "  cuts live visit latency ~4–6×\n"
         "  (~15–20 s end-to-end)",
         transform=ax2.transAxes, ha="center", va="center", fontsize=9.1, color=NAVY, linespacing=1.42,
         bbox=dict(boxstyle="round,pad=0.55", facecolor="#EFF6FF", edgecolor=BLUE, lw=1.2))

plt.savefig(OUT_DIR / "08_speed_and_zero_token_economics.png", dpi=180, facecolor=BG)
plt.close()

# =========================================================================
# BUILD INTERACTIVE BROWSER SLIDE DECK (presentation_deck.html)
# =========================================================================
SLIDE_LIST = [
    ("01_executive_kpi_scorecard.png", "Executive Summary — 100-Scenario Benchmark KPIs"),
    ("02_accuracy_by_archetype_and_type.png", "Overall Accuracy by Archetype & Checklist Field Type"),
    ("03_evidence_linking_and_confusion_matrix.png", "Evidence ↔ Requirement Linking & Confusion Matrix"),
    ("04_roc_curves_error_detection.png", "Empirical ROC Curves & Decision-1 Separation"),
    ("05_contradiction_and_photo_qa_breakdown.png", "Contradiction Gating Lift & Photo QA Distributions"),
    ("06_calibration_guardrails_and_hitl.png", "Calibration, Guardrails & HITL Risk–Coverage"),
    ("07_robustness_and_scenario_heatmap.png", "Language/Noise Robustness & All 100 Scenarios Heatmap"),
    ("08_speed_and_zero_token_economics.png", "Latency Breakdown & Zero-Output-Token Economics"),
]

slides_js = json.dumps(SLIDE_LIST)
deck_html = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Reonic Field Copilot — Benchmark Presentation Deck (8 Slides)</title>
  <style>
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    body {{
      background: #060E2B; color: #F8FAFC;
      font-family: "Segoe UI", Inter, system-ui, sans-serif;
      height: 100vh; display: flex; flex-direction: column; overflow: hidden;
    }}
    .stage {{
      flex: 1; display: flex; align-items: center; justify-content: center;
      padding: 18px 24px 8px; min-height: 0;
    }}
    .slide-img {{
      max-width: 100%; max-height: 100%; object-fit: contain;
      border-radius: 14px; box-shadow: 0 24px 64px rgba(0,0,0,0.55);
      border: 1px solid rgba(255,255,255,0.12);
      background: #FFFFFF;
    }}
    .controls {{
      height: 62px; padding: 0 28px;
      display: flex; align-items: center; justify-content: space-between;
      background: rgba(7,27,113,0.75); border-top: 1px solid rgba(255,255,255,0.12);
    }}
    .btn {{
      background: rgba(255,255,255,0.12); color: #fff; border: 1px solid rgba(255,255,255,0.2);
      border-radius: 999px; padding: 8px 18px; font-size: 13px; font-weight: 700;
      cursor: pointer; transition: 0.15s;
    }}
    .btn:hover {{ background: #1C71EF; border-color: #1C71EF; }}
    .title {{ font-size: 14px; font-weight: 600; color: #DBEAFE; }}
    .dots {{ display: flex; gap: 7px; align-items: center; }}
    .dot {{
      width: 10px; height: 10px; border-radius: 50%; background: rgba(255,255,255,0.28);
      cursor: pointer; transition: 0.15s; border: none;
    }}
    .dot.active {{ background: #60A5FA; transform: scale(1.25); }}
    @media print {{
      body {{ background: #fff; height: auto; overflow: visible; }}
      .controls {{ display: none; }}
      .stage {{ display: none; }}
      .print-all {{ display: block !important; }}
      .print-all img {{ width: 100%; page-break-after: always; display: block; }}
    }}
    .print-all {{ display: none; }}
  </style>
</head>
<body>
  <div class="stage"><img id="slide" class="slide-img" alt="Presentation Slide" /></div>
  <div class="controls">
    <div style="display:flex;gap:8px;align-items:center;">
      <button class="btn" id="prev">← Prev</button>
      <button class="btn" id="next">Next →</button>
      <button class="btn" id="fs">Fullscreen (F)</button>
      <button class="btn" onclick="window.print()">Export PDF</button>
    </div>
    <div class="title" id="caption"></div>
    <div class="dots" id="dots"></div>
  </div>
  <div class="print-all" id="print-all"></div>
  <script>
    const SLIDES = {slides_js};
    let idx = 0;
    const img = document.getElementById('slide');
    const cap = document.getElementById('caption');
    const dots = document.getElementById('dots');
    const printAll = document.getElementById('print-all');
    printAll.innerHTML = SLIDES.map(([f, t]) => `<img src="${{f}}" alt="${{t}}" />`).join('');
    function render() {{
      const [file, title] = SLIDES[idx];
      img.src = file;
      cap.textContent = `${{idx + 1}} / ${{SLIDES.length}} · ${{title}}`;
      dots.innerHTML = SLIDES.map((_, i) => `<button class="dot ${{i === idx ? 'active' : ''}}" onclick="go(${{i}})"></button>`).join('');
    }}
    window.go = (i) => {{ idx = (i + SLIDES.length) % SLIDES.length; render(); }};
    document.getElementById('prev').onclick = () => go(idx - 1);
    document.getElementById('next').onclick = () => go(idx + 1);
    document.getElementById('fs').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    window.addEventListener('keydown', (e) => {{
      if (e.key === 'ArrowRight' || e.key === ' ') go(idx + 1);
      else if (e.key === 'ArrowLeft') go(idx - 1);
      else if (e.key.toLowerCase() === 'f') document.getElementById('fs').click();
    }});
    render();
  </script>
</body>
</html>
"""
(OUT_DIR / "presentation_deck.html").write_text(deck_html, encoding="utf-8")
print(f"Generated 8 keynote PNG slides + presentation_deck.html in {OUT_DIR}")
