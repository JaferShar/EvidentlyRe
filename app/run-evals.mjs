#!/usr/bin/env node
/**
 * CLI Evaluation Runner (`node app/run-evals.mjs`).
 * Prints the full Reonic Site-Visit Copilot Ground-Truth & Calibration Scorecard.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadHackDataset } from "./server.mjs";
import { buildUnifiedAppraisals } from "./unified-visits.js";
import { computeUnifiedEvalsReport } from "./eval-engine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const colPath = path.resolve(__dirname, "..", "placement_prototype", "output", "collection.json");

const dataset = loadHackDataset();
const placementCollection = fs.existsSync(colPath) ? JSON.parse(fs.readFileSync(colPath, "utf8")) : [];
const appraisals = buildUnifiedAppraisals({ dataset, placementCollection });
const report = computeUnifiedEvalsReport({ dataset, appraisals, placementCollection });

const h = report.headline;
console.log("==================================================================");
console.log(" REONIC UNIFIED SITE-VISIT COPILOT · GROUND-TRUTH EVAL SCORECARD");
console.log("==================================================================");
console.log(` 76-Item Checklist Accuracy : ${h.checklistAccuracyPct}% (${h.totalGtMatched}/${h.totalGtQuestions} across 3 real 30-min visits)`);
console.log(` Abstention on Missing Data : ${h.abstainedCorrectly} abstained · ${h.falseHallucinationCount} false hallucinations`);
console.log(` Conversational Traps Caught: ${h.trapCatchRatePct}% (${h.totalTrapsCaught}/${h.totalTraps} incl. Speaker-4 video & 29m invoice fix)`);
console.log(` 48-Photo Routing & OOD     : ${h.photoRoutingAccuracyPct}% (${h.inSchemaPhotosRouted} slotted, ${h.oodPhotosRejected} OOD wallbox rejected)`);
console.log(` Optical QA Trap Recall     : ${h.poorQaTrapsCaught} poor-QA photos flagged (${h.hazardPhotosFlagged} hazard photos tagged)`);
console.log(` Expected Calibration Error : ${h.calibratedEcePct}% (Decision-1 + Guardrails) vs ${h.baselineEcePct}% (Baseline LLM)`);
console.log(` Brier Score (lower=better) : ${h.calibratedBrier} vs ${h.baselineBrier} baseline`);
console.log(` 2D CAD & Placement Engine  : ${h.placementSitesTotal} scenes (${h.placementBlockedSites} hard-blocked incl. TRGS 519 asbestos, ${h.totalCatalogModelsChecked} models checked)`);
console.log(` Guardrail Unit Assertions  : ${h.assertionsPassed}/${h.assertionsTotal} PASSED`);
console.log("------------------------------------------------------------------");
for (const v of report.visitBreakdowns) {
  console.log(` [${v.code}] ${v.customer.padEnd(22)} | Acc: ${v.accuracyPct}% (${v.gtMatched}/${v.gtQuestions}) | Quotes: ${v.groundedQuotes} | Traps: ${v.trapsCaught}/${v.trapsTotal} | Open Flags: ${v.openFlags}`);
}
console.log("------------------------------------------------------------------");
for (const a of report.assertions) {
  console.log(` ${a.passed ? "PASS" : "FAIL"} · ${a.name} (${a.detail})`);
}
console.log("==================================================================");

if (h.assertionsPassed !== h.assertionsTotal) {
  process.exit(1);
}
