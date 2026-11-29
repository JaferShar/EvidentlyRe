"""Generate high-DPI publication-quality evaluation charts from benchmarks/stats_summary.json."""
import json
from pathlib import Path
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

BENCH = Path(__file__).resolve().parent
CHARTS = BENCH / "charts"
CHARTS.mkdir(parents=True, exist_ok=True)

stats = json.loads((BENCH / "stats_summary.json").read_text(encoding="utf-8"))

plt.rcParams.update({
    "font.family": "DejaVu Sans",
    "font.size": 10,
    "axes.edgecolor": "#CBD5E1",
    "axes.linewidth": 0.9,
    "axes.facecolor": "#FFFFFF",
    "figure.facecolor": "#FFFFFF",
    "grid.color": "#E2E8F0",
    "grid.linestyle": "--",
    "grid.linewidth": 0.7,
})

NAVY = "#071B71"
BLUE = "#1C71EF"
TEAL = "#0F766E"
GREEN = "#15803D"
AMBER = "#D97706"
RED = "#DC2626"
SLATE = "#64748B"

# =========================================================================
# CHART 1: Overall Accuracy by Archetype & Field Type (2-panel)
# =========================================================================
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(13.5, 5.2), dpi=180)
fig.suptitle(
    f"Reonic Multimodal Pipeline — 100-Scenario Evaluation (N = {stats['totalRequirementDecisionsEvaluated']:,} Requirement Decisions, {stats['totalImageAssetsEvaluated']} Images)",
    fontsize=12.5, fontweight="bold", color=NAVY, y=0.98
)

arch_labels_map = {
    "clean_full": "Clean Full\n(n=15)",
    "pv_only": "PV Only\n(n=12)",
    "hp_only": "HP Only\n(n=12)",
    "contradiction": "Speech↔Photo\nConflicts (n=18)",
    "photo_qa_defect": "Photo QA\nDefects (n=16)",
    "missing_info": "Missing Info\n(n=12)",
    "german_bilingual": "German /\nBilingual (n=8)",
    "edge_cases": "Edge Cases\n(n=7)",
}
arch_keys = [k for k in arch_labels_map if k in stats["overall"]["byArchetype"]]
arch_vals = [stats["overall"]["byArchetype"][k]["accuracyPct"] for k in arch_keys]
arch_names = [arch_labels_map[k] for k in arch_keys]
colors1 = [GREEN if v >= 85 else BLUE if v >= 75 else AMBER for v in arch_vals]

bars1 = ax1.barh(arch_names[::-1], arch_vals[::-1], color=colors1[::-1], height=0.62, edgecolor="none")
ax1.set_xlim(0, 108)
ax1.set_xlabel("Item-Level Deduction Accuracy (%)", fontweight="bold", color="#334155")
ax1.set_title("Accuracy Across All 8 Scenario Archetypes", fontweight="bold", color=NAVY, pad=10)
ax1.grid(axis="x", alpha=0.8)
ax1.set_axisbelow(True)
ax1.axvline(stats["overall"]["endToEndItemAccuracyPct"], color=NAVY, linestyle=":", linewidth=1.4, label=f"Overall Mean ({stats['overall']['endToEndItemAccuracyPct']}%)")
ax1.legend(loc="lower right", frameon=True, fontsize=8.5)
for bar, val in zip(bars1, arch_vals[::-1]):
    ax1.text(val + 1.2, bar.get_y() + bar.get_height() / 2, f"{val:.1f}%", va="center", ha="left", fontweight="bold", fontsize=9, color="#1E293B")

ft = stats["overall"]["byFieldType"]
ft_names = [
    f"Radio\n(n={ft['Radio']['total']})",
    f"Checkbox\n(n={ft['Checkbox']['total']})",
    f"Freetext\n(n={ft['Freetext']['total']})",
    f"Image Routing\n(F1, n={ft['Image']['total']})",
    "Stage 0 Blocks\n(Exact, n=100)",
]
ft_vals = [
    ft["Radio"]["accuracyPct"],
    ft["Checkbox"]["optionLevel"]["f1"],
    ft["Freetext"]["accuracyPct"],
    ft["Image"]["routing"]["f1"],
    stats["blockRelevanceStage0"]["exactBlockSetAccuracyPct"],
]
bars2 = ax2.bar(ft_names, ft_vals, color=[BLUE, TEAL, NAVY, "#4F46E5", GREEN], width=0.56)
ax2.set_ylim(0, 110)
ax2.set_ylabel("Accuracy / F1 Score (%)", fontweight="bold", color="#334155")
ax2.set_title("Performance by Official Checklist Field Type", fontweight="bold", color=NAVY, pad=10)
ax2.grid(axis="y", alpha=0.8)
ax2.set_axisbelow(True)
for bar, val in zip(bars2, ft_vals):
    ax2.text(bar.get_x() + bar.get_width() / 2, val + 1.8, f"{val:.1f}%", ha="center", va="bottom", fontweight="bold", fontsize=9.5, color="#1E293B")

plt.tight_layout(rect=[0, 0, 1, 0.93])
plt.savefig(CHARTS / "01_overall_accuracy.png", dpi=180)
plt.close()

# =========================================================================
# CHART 2: Evidence-to-Requirement Linking & Error/Missing Detection (2-panel)
# =========================================================================
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(13.5, 5.2), dpi=180)
fig.suptitle(
    "Evidence Linking Quality & Error / Missing / Photo-QA Detection (100 Scenarios)",
    fontsize=12.5, fontweight="bold", color=NAVY, y=0.98
)

ev = stats["evidenceLinking"]
ev_metrics = [
    ("Transcript Quote\nGrounding", ev["transcriptQuoteGroundingRatePct"]),
    ("Evidence Keyword\nRelevance", ev["evidenceKeywordRelevancePct"]),
    ("Photo-to-Slot\nRouting F1", ev["photoRouting"]["f1"]),
    ("Valid Photo IDs\n(0 Hallucinated)", 100.0 - ev["photoIdHallucinationRatePct"]),
    ("Cross-Block Sync\nConsistency", ev["crossBlockSyncConsistencyPct"]),
    ("Modality Source\nCompatibility", ev["modalityAttributionCompatiblePct"]),
]
ev_names = [m[0] for m in ev_metrics]
ev_vals = [m[1] for m in ev_metrics]
b_ev = ax1.barh(ev_names[::-1], ev_vals[::-1], color=BLUE, height=0.58)
ax1.set_xlim(0, 112)
ax1.set_xlabel("Score (%)", fontweight="bold", color="#334155")
ax1.set_title("Evidence ↔ Requirement Linking Metrics", fontweight="bold", color=NAVY, pad=10)
ax1.grid(axis="x", alpha=0.8)
ax1.set_axisbelow(True)
for bar, val in zip(b_ev, ev_vals[::-1]):
    ax1.text(val + 1.2, bar.get_y() + bar.get_height() / 2, f"{val:.1f}%", va="center", fontweight="bold", fontsize=9, color="#1E293B")

em = stats["errorAndMissingDetection"]
det_groups = ["Speech↔Photo\nContradictions", "Missing Info\n(All Items)", "Missing Info\n(Required)", "Photo QA Defects\n(252 Images)"]
prec_vals = [
    em["contradictions"]["precision"],
    em["missingInfo"]["all"]["precision"],
    em["missingInfo"]["requiredOnly"]["precision"],
    em["photoQaDefects"]["unique252Assets"]["precision"],
]
rec_vals = [
    em["contradictions"]["recall"],
    em["missingInfo"]["all"]["recall"],
    em["missingInfo"]["requiredOnly"]["recall"],
    em["photoQaDefects"]["unique252Assets"]["recall"],
]
f1_vals = [
    em["contradictions"]["f1"],
    em["missingInfo"]["all"]["f1"],
    em["missingInfo"]["requiredOnly"]["f1"],
    em["photoQaDefects"]["unique252Assets"]["f1"],
]
x = np.arange(len(det_groups))
w = 0.25
r1 = ax2.bar(x - w, prec_vals, width=w, label="Precision", color=NAVY)
r2 = ax2.bar(x, rec_vals, width=w, label="Recall", color=BLUE)
r3 = ax2.bar(x + w, f1_vals, width=w, label="F1 Score", color=TEAL)
ax2.set_xticks(x)
ax2.set_xticklabels(det_groups, fontsize=8.8)
ax2.set_ylim(0, 114)
ax2.set_ylabel("Score (%)", fontweight="bold", color="#334155")
ax2.set_title("Error, Missing-Info & Photo-QA Detection (P / R / F1)", fontweight="bold", color=NAVY, pad=10)
ax2.grid(axis="y", alpha=0.8)
ax2.set_axisbelow(True)
ax2.legend(loc="upper right", frameon=True, fontsize=8.5)
for bars in (r1, r2, r3):
    for bar in bars:
        h = bar.get_height()
        ax2.text(bar.get_x() + bar.get_width() / 2, h + 1.2, f"{h:.0f}", ha="center", va="bottom", fontsize=7.8, fontweight="bold", color="#1E293B")

plt.tight_layout(rect=[0, 0, 1, 0.93])
plt.savefig(CHARTS / "02_evidence_and_error_detection.png", dpi=180)
plt.close()

# =========================================================================
# CHART 3: Calibration Reliability Diagram + Selective Prediction HITL Curve
# =========================================================================
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(13.5, 5.2), dpi=180)
fig.suptitle(
    "Confidence Calibration (Stage 1 Raw vs. Decision-1 Calibrated) & Human-in-the-Loop Triage",
    fontsize=12.5, fontweight="bold", color=NAVY, y=0.98
)

cal_raw = stats["calibrationAndReliability"]["rawStage1Gemini4"]
cal_fin = stats["calibrationAndReliability"]["calibratedDecision1PlusGuardrails"]

ax1.plot([0, 100], [0, 100], "--", color=SLATE, linewidth=1.3, label="Perfect Calibration")
raw_x = [b["avgConfPct"] for b in cal_raw["bins"] if b["count"] >= 5 and b["avgConfPct"] is not None]
raw_y = [b["empAccPct"] for b in cal_raw["bins"] if b["count"] >= 5 and b["empAccPct"] is not None]
fin_x = [b["avgConfPct"] for b in cal_fin["bins"] if b["count"] >= 5 and b["avgConfPct"] is not None]
fin_y = [b["empAccPct"] for b in cal_fin["bins"] if b["count"] >= 5 and b["empAccPct"] is not None]

ax1.plot(raw_x, raw_y, "o--", color=AMBER, linewidth=2, markersize=6, label=f"Stage 1 Raw LLM (ECE={cal_raw['ece']}%, Brier={cal_raw['brier']})")
ax1.plot(fin_x, fin_y, "s-", color=BLUE, linewidth=2.4, markersize=6.5, label=f"Decision-1 + Guardrails (ECE={cal_fin['ece']}%, Brier={cal_fin['brier']})")
ax1.set_xlim(0, 102)
ax1.set_ylim(0, 102)
ax1.set_xlabel("Predicted Confidence (%)", fontweight="bold", color="#334155")
ax1.set_ylabel("Empirical Accuracy (%)", fontweight="bold", color="#334155")
ax1.set_title("Reliability Diagram (Bins with n ≥ 5)", fontweight="bold", color=NAVY, pad=10)
ax1.grid(True, alpha=0.8)
ax1.legend(loc="lower right", frameon=True, fontsize=8.3)

sp = stats["calibrationAndReliability"]["selectivePredictionCurve"]
taus = [p["thresholdPct"] for p in sp]
covs = [p["coveragePct"] for p in sp]
accs = [p["autoAcceptAccuracyPct"] for p in sp]

ax2_r = ax2.twinx()
l1 = ax2.plot(taus, accs, "o-", color=GREEN, linewidth=2.4, markersize=6.5, label="Auto-Accepted Accuracy (%)")
l2 = ax2_r.plot(taus, covs, "s--", color=NAVY, linewidth=2.0, markersize=6, label="Consultant Workload Automated (%)")
ax2.set_xlabel("Auto-Accept Confidence Threshold τ (%)", fontweight="bold", color="#334155")
ax2.set_ylabel("Accuracy on Auto-Accepted Items (%)", fontweight="bold", color=GREEN)
ax2_r.set_ylabel("Share of Filled Items Auto-Accepted (%)", fontweight="bold", color=NAVY)
ax2.set_ylim(max(50, min(accs) - 6) if accs else 50, 102)
ax2_r.set_ylim(0, 105)
ax2.set_title("Human-in-the-Loop Risk–Coverage Tradeoff", fontweight="bold", color=NAVY, pad=10)
ax2.grid(True, alpha=0.8)
lines = l1 + l2
labels = [l.get_label() for l in lines]
ax2.legend(lines, labels, loc="lower left", frameon=True, fontsize=8.5)
for t, a in zip(taus, accs):
    if t in (70, 80, 90):
        ax2.annotate(f"{a:.1f}%", (t, a), textcoords="offset points", xytext=(0, 7), ha="center", fontsize=8.2, fontweight="bold", color=GREEN)

plt.tight_layout(rect=[0, 0, 1, 0.93])
plt.savefig(CHARTS / "03_calibration_and_hitl.png", dpi=180)
plt.close()

# =========================================================================
# CHART 4: Decision-1 Confidence Separation (Errors, Missing, Photo QA) + Latency
# =========================================================================
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(13.5, 5.2), dpi=180)
fig.suptitle(
    "Decision-1 Diagnostic Separation (AUROC & Mean Probabilities) + Stage Latency",
    fontsize=12.5, fontweight="bold", color=NAVY, y=0.98
)

sep_labels = [
    f"Contradiction\n(AUROC {em['contradictions']['aurocDecision1'] or 0:.3f})",
    f"Missing Info\n(AUROC {em['missingInfo']['aurocDecision1'] or 0:.3f})",
    f"Photo QA: Obstacles\n(AUROC {em['photoQaDefects']['unique252Assets']['aurocDecision1'] or 0:.3f})",
    "Photo QA: Bad Light\n(vs. Clean Normal)",
]
pos_probs = [
    em["contradictions"]["meanDecision1ProbTrueContraPct"],
    em["missingInfo"]["meanDecision1MissingProbWhenMissingPct"],
    em["photoQaDefects"]["byCategory"]["obstacle"]["meanDefectProbPct"],
    em["photoQaDefects"]["byCategory"]["bad_lighting"]["meanDefectProbPct"],
]
neg_probs = [
    em["contradictions"]["meanDecision1ProbConsistentPct"],
    em["missingInfo"]["meanDecision1MissingProbWhenPresentPct"],
    em["photoQaDefects"]["byCategory"]["normal"]["meanDefectProbPct"],
    em["photoQaDefects"]["byCategory"]["normal"]["meanDefectProbPct"],
]
x = np.arange(len(sep_labels))
w = 0.34
b_pos = ax1.bar(x - w / 2, pos_probs, width=w, color=RED, label="True Issue / Defect Present")
b_neg = ax1.bar(x + w / 2, neg_probs, width=w, color=GREEN, label="Clean / Consistent Baseline")
ax1.set_xticks(x)
ax1.set_xticklabels(sep_labels, fontsize=8.6)
ax1.set_ylim(0, 112)
ax1.set_ylabel("Mean Decision-1 Probability (%)", fontweight="bold", color="#334155")
ax1.set_title("Calibrated Signal Separation on Issues vs. Clean Items", fontweight="bold", color=NAVY, pad=10)
ax1.grid(axis="y", alpha=0.8)
ax1.set_axisbelow(True)
ax1.legend(loc="upper right", frameon=True, fontsize=8.5)
for bars in (b_pos, b_neg):
    for bar in bars:
        h = bar.get_height()
        ax1.text(bar.get_x() + bar.get_width() / 2, h + 1.5, f"{h:.1f}%", ha="center", va="bottom", fontsize=8.3, fontweight="bold", color="#1E293B")

lat = stats["operationalPerformance"]["latencyMs"]
stage_names = [
    "Stage 0\nBlock Filter\n(Decision-1,\n0 out tok)",
    "Stage 1\nExtraction\n(Gemini 4,\nJSON Schema)",
    "Stage 2\nBatch Calib.\n(Decision-1,\n0 out tok)",
    "Median\nEnd-to-End\nVisit",
]
stage_secs = [
    lat["stage0Mean"] / 1000.0,
    lat["stage1Mean"] / 1000.0,
    lat["stage2Mean"] / 1000.0,
    lat["totalMedian"] / 1000.0,
]
b_lat = ax2.bar(stage_names, stage_secs, color=[TEAL, BLUE, GREEN, NAVY], width=0.52)
ax2.set_ylabel("Latency (seconds)", fontweight="bold", color="#334155")
ax2.set_title(
    f"Stage Latency Breakdown (Avg {stats['operationalPerformance']['avgStage2DecisionQuestionsPerVisit']:.0f} Decision-1 Qs/Visit)",
    fontweight="bold", color=NAVY, pad=10
)
ax2.grid(axis="y", alpha=0.8)
ax2.set_axisbelow(True)
ymax = max(stage_secs) * 1.18 if stage_secs else 10
ax2.set_ylim(0, ymax)
for bar, val in zip(b_lat, stage_secs):
    ax2.text(bar.get_x() + bar.get_width() / 2, val + ymax * 0.02, f"{val:.1f}s", ha="center", va="bottom", fontweight="bold", fontsize=9.5, color="#1E293B")

plt.tight_layout(rect=[0, 0, 1, 0.93])
plt.savefig(CHARTS / "04_diagnostic_separation_and_latency.png", dpi=180)
plt.close()

print(f"Generated 4 high-DPI charts in {CHARTS}")
