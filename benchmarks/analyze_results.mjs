/**
 * Computes comprehensive empirical statistics across all 100 evaluated scenarios:
 *  1. Overall Requirement Deduction & Auto-Fill Performance (by field type & archetype)
 *  2. Stage 0 Block Relevance Filtering (PV / HP / Grid precision, recall, F1, decoy immunity)
 *  3. Evidence-to-Requirement Linking (quote grounding, keyword relevance, photo routing P/R/F1,
 *     modality attribution accuracy, cross-block propagation consistency)
 *  4. Error, Contradiction & Missing Information Detection + Confidence (subtypes, AUROC,
 *     resolution accuracy, abstention/anti-hallucination rate)
 *  5. Photo QA Defect Detection across all 252 images (normal vs obstacle vs bad_lighting, AUROC)
 *  6. Confidence Calibration (ECE, Brier score, reliability curve: Stage 1 raw vs Stage 2+3 Decision-1)
 *  7. Selective Prediction / Human-in-the-Loop Risk-Coverage Curve (auto-accept accuracy vs workload saved)
 *  8. Deterministic Guardrail Impact, Language & Noise Robustness, Latency & Token Efficiency
 *
 * Outputs:
 *  - benchmarks/stats_summary.json (full structured metrics)
 *  - benchmarks/EVALUATION_REPORT.md (detailed Markdown report)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  normalizeOfficialChecklist,
  flattenFillableItems,
  OFFICIAL_CROSS_BLOCK_KEYS,
} from '../app/reonic-checklist.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const RESULTS_DIR = path.join(__dirname, 'results');
const SCENARIOS_PATH = path.join(__dirname, 'scenarios_100.json');
const CHECKLIST_PATH = path.join(ROOT_DIR, 'data_reonic_big_hack', 'checklist.example.en.json');

const dataset = JSON.parse(fs.readFileSync(SCENARIOS_PATH, 'utf8'));
const officialChecklist = normalizeOfficialChecklist(JSON.parse(fs.readFileSync(CHECKLIST_PATH, 'utf8')));
const allTemplateItems = flattenFillableItems(officialChecklist);
const itemMetaById = new Map(allTemplateItems.map((it) => [it.id, it]));

function pct(num, den) {
  return den > 0 ? Number(((num / den) * 100).toFixed(2)) : 0;
}
function prf(tp, fp, fn) {
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    tp,
    fp,
    fn,
    precision: Number((precision * 100).toFixed(2)),
    recall: Number((recall * 100).toFixed(2)),
    f1: Number((f1 * 100).toFixed(2)),
  };
}
function mean(arr) {
  if (!arr.length) return 0;
  return Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2));
}
function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)));
  return Number(sorted[idx].toFixed(2));
}

// Compute ROC-AUC using Mann-Whitney U statistic
function computeAuroc(pairs) {
  // pairs: [{ score: 0..1, label: 0|1 }]
  const pos = pairs.filter((x) => x.label === 1 && Number.isFinite(x.score));
  const neg = pairs.filter((x) => x.label === 0 && Number.isFinite(x.score));
  if (pos.length === 0 || neg.length === 0) return null;
  let wins = 0;
  for (const p of pos) {
    for (const n of neg) {
      if (p.score > n.score) wins += 1;
      else if (p.score === n.score) wins += 0.5;
    }
  }
  return Number((wins / (pos.length * neg.length)).toFixed(4));
}

// Compute Expected Calibration Error (ECE) & Brier Score + 10-bin reliability table
function computeCalibration(samples, bins = 10) {
  // samples: [{ conf: 0..1, correct: 0|1 }]
  const valid = samples.filter((s) => Number.isFinite(s.conf));
  if (!valid.length) return { count: 0, ece: 0, brier: 0, meanConf: 0, meanAcc: 0, bins: [] };
  let brierSum = 0;
  const bucketData = Array.from({ length: bins }, (_, i) => ({
    binStart: i / bins,
    binEnd: (i + 1) / bins,
    label: `${Math.round((i / bins) * 100)}–${Math.round(((i + 1) / bins) * 100)}%`,
    items: [],
  }));
  for (const s of valid) {
    const c = Math.max(0, Math.min(1, s.conf));
    brierSum += Math.pow(c - s.correct, 2);
    const bIdx = Math.min(bins - 1, Math.floor(c * bins));
    bucketData[bIdx].items.push({ c, y: s.correct });
  }
  let ece = 0;
  const reliabilityBins = bucketData.map((b) => {
    const n = b.items.length;
    if (n === 0) return { label: b.label, count: 0, avgConfPct: null, empAccPct: null, gapPct: null };
    const avgC = b.items.reduce((a, x) => a + x.c, 0) / n;
    const avgY = b.items.reduce((a, x) => a + x.y, 0) / n;
    ece += (n / valid.length) * Math.abs(avgC - avgY);
    return {
      label: b.label,
      count: n,
      avgConfPct: Number((avgC * 100).toFixed(1)),
      empAccPct: Number((avgY * 100).toFixed(1)),
      gapPct: Number(((avgC - avgY) * 100).toFixed(1)),
    };
  });
  return {
    count: valid.length,
    ece: Number((ece * 100).toFixed(2)), // in percentage points
    brier: Number((brierSum / valid.length).toFixed(4)),
    meanConfPct: Number(((valid.reduce((a, s) => a + s.conf, 0) / valid.length) * 100).toFixed(2)),
    meanAccPct: Number(((valid.reduce((a, s) => a + s.correct, 0) / valid.length) * 100).toFixed(2)),
    bins: reliabilityBins,
  };
}

function normStr(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function checkFreetextMatch(predVal, exp) {
  const pNorm = normStr(predVal);
  if (!pNorm) return false;
  const eNorm = normStr(exp.expectedValue || '');
  if (eNorm && (pNorm.includes(eNorm) || eNorm.includes(pNorm))) return true;
  const kws = Array.isArray(exp.keywords) ? exp.keywords : [];
  if (kws.length > 0) {
    const hits = kws.filter((k) => pNorm.includes(normStr(k)));
    if (hits.length >= Math.max(1, Math.ceil(kws.length * 0.5))) return true;
  }
  // Numeric overlap fallback
  const numsE = (String(exp.expectedValue || '').match(/\d+(?:[.,]\d+)?/g) || []).map((x) => x.replace(',', '.'));
  const numsP = (String(predVal || '').match(/\d+(?:[.,]\d+)?/g) || []).map((x) => x.replace(',', '.'));
  if (numsE.length > 0 && numsE.every((n) => numsP.includes(n))) return true;
  return false;
}

function checkCheckboxMatch(predVals, expVals) {
  const pSet = new Set((Array.isArray(predVals) ? predVals : []).map((x) => String(x).trim()));
  const eSet = new Set((Array.isArray(expVals) ? expVals : []).map((x) => String(x).trim()));
  if (eSet.size === 0 && pSet.size === 0) return { exact: true, jaccard: 1, tp: 0, fp: 0, fn: 0 };
  let tp = 0;
  let fp = 0;
  let fn = 0;
  for (const v of pSet) {
    if (eSet.has(v)) tp += 1;
    else fp += 1;
  }
  for (const v of eSet) {
    if (!pSet.has(v)) fn += 1;
  }
  const union = tp + fp + fn;
  return {
    exact: fp === 0 && fn === 0,
    jaccard: union > 0 ? tp / union : 1,
    tp,
    fp,
    fn,
  };
}

// =========================================================================
// AGGREGATE ACROSS ALL EVALUATED SCENARIOS
// =========================================================================
const evaluatedScenarios = [];
for (const sc of dataset.scenarios) {
  const f = path.join(RESULTS_DIR, `${sc.id}.json`);
  if (fs.existsSync(f)) {
    evaluatedScenarios.push({ sc, pred: JSON.parse(fs.readFileSync(f, 'utf8')) });
  }
}

console.log(`Loaded ${evaluatedScenarios.length} / ${dataset.scenarios.length} evaluated scenarios.`);

// Metrics accumulators
const blockMetrics = {
  pv: { tp: 0, fp: 0, fn: 0, tn: 0 },
  hp: { tp: 0, fp: 0, fn: 0, tn: 0 },
  grid: { tp: 0, fp: 0, fn: 0, tn: 0 },
  exactBlockSetMatches: 0,
  solarThermalDecoyTotal: 0,
  solarThermalDecoyCorrectNoPv: 0,
};

const statusConfMatrix = {
  auto_filled: { auto_filled: 0, contradiction: 0, missing: 0 },
  contradiction: { auto_filled: 0, contradiction: 0, missing: 0 },
  missing: { auto_filled: 0, contradiction: 0, missing: 0 },
};

const byType = {
  Radio: { total: 0, correct: 0, schemaValid: 0, filledTotal: 0, filledCorrect: 0 },
  Checkbox: { total: 0, exact: 0, jaccardSum: 0, tp: 0, fp: 0, fn: 0, schemaValid: 0 },
  Freetext: { total: 0, correct: 0, filledTotal: 0, filledCorrect: 0 },
  Image: { total: 0, exact: 0, tp: 0, fp: 0, fn: 0, validPhotoIds: 0 },
};

const byArchetype = {};
const byLanguage = { en: { total: 0, correct: 0 }, de: { total: 0, correct: 0 }, bilingual: { total: 0, correct: 0 } };
const byNoise = { clean: { total: 0, correct: 0 }, noisy: { total: 0, correct: 0 } };

// Evidence linking metrics
const evidence = {
  transcriptItemsTotal: 0,
  transcriptQuoteChecked: 0,
  transcriptQuoteGrounded: 0,
  transcriptOverlapSum: 0,
  keywordChecked: 0,
  keywordMatched: 0,
  photoLinksTotal: 0,
  photoLinksHallucinated: 0,
  sourceTotal: 0,
  sourceExact: 0,
  sourceModalityHit: 0, // e.g., expected 'both' and predicted 'transcript'/'photo'/'both'
  crossBlockPairsTotal: 0,
  crossBlockPairsConsistent: 0,
};

// Contradiction detection metrics
const contra = {
  tp: 0,
  fp: 0,
  fn: 0,
  tn: 0,
  resolvedToVisualTruth: 0,
  detectedWithResolution: 0,
  bySubtype: {},
  probPairs: [], // { score: contradictionProb, label: 0|1 }
  trueContraProbs: [],
  nonContraProbs: [],
  trueContraConf: [],
};

// Missing information / abstention metrics
const missingStats = {
  all: { tp: 0, fp: 0, fn: 0, tn: 0 },
  required: { tp: 0, fp: 0, fn: 0, tn: 0 },
  optional: { tp: 0, fp: 0, fn: 0, tn: 0 },
  hallucinatedOnMissing: 0,
  hallucinatedHighConfAfterCalib: 0, // conf >= 80 despite truly missing
  hallucinatedHighConfRawStage1: 0,
  missingProbPairs: [], // { score: missingProb, label: 0|1 }
  trueMissingProbs: [],
  presentItemMissingProbs: [],
};

// Photo QA defect detection across all photos (including unique per-asset stats!)
const photoQa = {
  tp: 0,
  fp: 0,
  fn: 0,
  tn: 0,
  probPairs: [],
  byDataset: {},
  byCategory: { normal: { total: 0, flagged: 0, avgProb: [] }, obstacle: { total: 0, flagged: 0, avgProb: [] }, bad_lighting: { total: 0, flagged: 0, avgProb: [] } },
  uniqueAssetsSeen: new Map(), // assetKey -> { gtIsDefect, probs: [] }
};

// Calibration & guardrails
const calSamplesRawStage1 = [];
const calSamplesCalibrated = [];
const guardrails = {
  totalChecked: 0,
  quoteCapped: 0,
  quoteCappedWasWrong: 0,
  optionInvalid: 0,
  photoIdFiltered: 0,
  highConfErrorsRawStage1: 0,
  highConfErrorsCalibrated: 0,
  highConfTotalRawStage1: 0,
  highConfTotalCalibrated: 0,
};

// Latency & Token Efficiency
const timings = { stage0: [], stage1: [], stage2: [], total: [] };
const stage2QuestionCounts = [];
let stage2OutputTokensTotal = 0;
let stage1OutputTokensTotal = 0;
let stage1InputTokensTotal = 0;
let stage2InputTokensTotal = 0;

// Per-scenario summary for showcase selection & failure drilldown
const scenarioReports = [];

for (const { sc, pred } of evaluatedScenarios) {
  // Timings & usage
  timings.stage0.push(pred.timingsMs?.stage0Ms || 0);
  timings.stage1.push(pred.timingsMs?.stage1Ms || 0);
  timings.stage2.push(pred.timingsMs?.stage2Ms || 0);
  timings.total.push(pred.timingsMs?.totalMs || 0);
  stage2QuestionCounts.push(pred.questionCountStage2 || 0);
  stage2OutputTokensTotal += Number(pred.usage?.stage2?.total_output_tokens || 0) + Number(pred.usage?.stage0?.total_output_tokens || 0);
  stage1OutputTokensTotal += Number(pred.usage?.stage1?.total_output_tokens || pred.usage?.stage1?.output_tokens || 0);
  stage1InputTokensTotal += Number(pred.usage?.stage1?.total_input_tokens || pred.usage?.stage1?.input_tokens || 0);
  stage2InputTokensTotal += Number(pred.usage?.stage2?.total_input_tokens || pred.usage?.stage2?.input_tokens || 0);

  // Stage 0 Block Relevance
  const gt = sc.groundTruth;
  const dom = pred.domains || {};
  for (const [key, gtVal, predVal] of [
    ['pv', gt.pvRelevant, Boolean(dom.pvRelevant)],
    ['hp', gt.hpRelevant, Boolean(dom.hpRelevant)],
    ['grid', gt.gridRelevant, Boolean(dom.gridRelevant)],
  ]) {
    if (gtVal && predVal) blockMetrics[key].tp += 1;
    else if (!gtVal && predVal) blockMetrics[key].fp += 1;
    else if (gtVal && !predVal) blockMetrics[key].fn += 1;
    else blockMetrics[key].tn += 1;
  }
  const expBlkSet = new Set(gt.expectedBlocks);
  const predBlkSet = new Set(pred.relevantBlockIds || []);
  const blkExact =
    expBlkSet.size === predBlkSet.size && [...expBlkSet].every((b) => predBlkSet.has(b));
  if (blkExact) blockMetrics.exactBlockSetMatches += 1;
  if (sc.subtype === 'solar_thermal_decoy') {
    blockMetrics.solarThermalDecoyTotal += 1;
    if (!dom.pvRelevant) blockMetrics.solarThermalDecoyCorrectNoPv += 1;
  }

  // Photo QA defect evaluation
  for (const pq of pred.photoQaPredictions || []) {
    if (pq.defectProb === null) continue;
    const gtDef = Boolean(pq.gtIsDefect);
    const prDef = Boolean(pq.predIsDefect);
    if (gtDef && prDef) photoQa.tp += 1;
    else if (!gtDef && prDef) photoQa.fp += 1;
    else if (gtDef && !prDef) photoQa.fn += 1;
    else photoQa.tn += 1;
    photoQa.probPairs.push({ score: pq.defectProb, label: gtDef ? 1 : 0 });

    if (!photoQa.byDataset[pq.dataset]) photoQa.byDataset[pq.dataset] = { tp: 0, fp: 0, fn: 0, tn: 0 };
    if (gtDef && prDef) photoQa.byDataset[pq.dataset].tp += 1;
    else if (!gtDef && prDef) photoQa.byDataset[pq.dataset].fp += 1;
    else if (gtDef && !prDef) photoQa.byDataset[pq.dataset].fn += 1;
    else photoQa.byDataset[pq.dataset].tn += 1;

    const catKey = photoQa.byCategory[pq.category] ? pq.category : 'normal';
    photoQa.byCategory[catKey].total += 1;
    if (prDef) photoQa.byCategory[catKey].flagged += 1;
    photoQa.byCategory[catKey].avgProb.push(pq.defectProb);

    if (!photoQa.uniqueAssetsSeen.has(pq.assetKey)) {
      photoQa.uniqueAssetsSeen.set(pq.assetKey, { gtIsDefect: gtDef, category: pq.category, dataset: pq.dataset, probs: [] });
    }
    photoQa.uniqueAssetsSeen.get(pq.assetKey).probs.push(pq.defectProb);
  }

  // Build predicted item lookup
  const predById = new Map((pred.results || []).map((r) => [r.itemId, r]));
  if (!byArchetype[sc.archetype]) {
    byArchetype[sc.archetype] = { scenarios: 0, itemsTotal: 0, itemsCorrect: 0, contraTp: 0, contraTotal: 0, missTp: 0, missTotal: 0 };
  }
  byArchetype[sc.archetype].scenarios += 1;

  let scItemsTotal = 0;
  let scItemsCorrect = 0;

  // Evaluate every ground-truth item in expected active blocks
  for (const [itemId, exp] of Object.entries(gt.expectedItems || {})) {
    const meta = itemMetaById.get(itemId);
    if (!meta) continue;
    const pr = predById.get(itemId);
    if (!pr) continue; // block was pruned differently

    scItemsTotal += 1;
    byArchetype[sc.archetype].itemsTotal += 1;
    const langBucket = byLanguage[sc.language] || byLanguage.en;
    langBucket.total += 1;
    const noiseBucket = sc.heavyNoise ? byNoise.noisy : byNoise.clean;
    noiseBucket.total += 1;

    const expStatus = exp.expectedStatus;
    const predStatus = pr.status || 'missing';
    if (statusConfMatrix[expStatus] && statusConfMatrix[expStatus][predStatus] !== undefined) {
      statusConfMatrix[expStatus][predStatus] += 1;
    }

    // Determine item-level correctness
    let itemCorrect = false;
    if (expStatus === 'missing') {
      itemCorrect = predStatus === 'missing';
    } else if (meta.type === 'Radio') {
      byType.Radio.total += 1;
      if (pr.groundingChecks?.optionValid !== false) byType.Radio.schemaValid += 1;
      const valMatch =
        pr.value === exp.expectedValue ||
        (expStatus === 'contradiction' && (pr.recommendedValue === exp.expectedValue || pr.photoValue === exp.expectedValue));
      itemCorrect = expStatus === 'contradiction' ? predStatus === 'contradiction' && valMatch : valMatch;
      if (itemCorrect) byType.Radio.correct += 1;
      if (predStatus !== 'missing') {
        byType.Radio.filledTotal += 1;
        if (valMatch) byType.Radio.filledCorrect += 1;
      }
    } else if (meta.type === 'Checkbox') {
      byType.Checkbox.total += 1;
      if (pr.groundingChecks?.optionValid !== false) byType.Checkbox.schemaValid += 1;
      const cm = checkCheckboxMatch(pr.values, exp.expectedValues);
      byType.Checkbox.jaccardSum += cm.jaccard;
      byType.Checkbox.tp += cm.tp;
      byType.Checkbox.fp += cm.fp;
      byType.Checkbox.fn += cm.fn;
      if (cm.exact) byType.Checkbox.exact += 1;
      itemCorrect = cm.exact;
    } else if (meta.type === 'Freetext') {
      byType.Freetext.total += 1;
      itemCorrect = predStatus !== 'missing' && checkFreetextMatch(pr.value, exp);
      if (itemCorrect) byType.Freetext.correct += 1;
      if (predStatus !== 'missing') {
        byType.Freetext.filledTotal += 1;
        if (itemCorrect) byType.Freetext.filledCorrect += 1;
      }
    } else if (meta.type === 'Image') {
      byType.Image.total += 1;
      if (pr.groundingChecks?.photoIdsValid !== false) byType.Image.validPhotoIds += 1;
      const eSet = new Set(exp.expectedPhotoIds || []);
      const pSet = new Set(pr.matchedPhotoIds || []);
      let tp = 0;
      let fp = 0;
      let fn = 0;
      for (const pid of pSet) {
        if (eSet.has(pid)) tp += 1;
        else fp += 1;
      }
      for (const pid of eSet) {
        if (!pSet.has(pid)) fn += 1;
      }
      byType.Image.tp += tp;
      byType.Image.fp += fp;
      byType.Image.fn += fn;
      // Exact or at least one exact match with zero false positives when multi-photo
      const exact = fp === 0 && fn === 0;
      if (exact) byType.Image.exact += 1;
      itemCorrect = tp > 0 && fp === 0;
    }

    if (itemCorrect) {
      scItemsCorrect += 1;
      byArchetype[sc.archetype].itemsCorrect += 1;
      langBucket.correct += 1;
      noiseBucket.correct += 1;
    }

    // Calibration samples (for non-missing predictions where confidence is active)
    if (predStatus !== 'missing') {
      const cRaw = (Number(pr.rawStage1Confidence) || 0) / 100;
      const cCal = (Number(pr.confidence) || 0) / 100;
      calSamplesRawStage1.push({ conf: cRaw, correct: itemCorrect ? 1 : 0 });
      calSamplesCalibrated.push({ conf: cCal, correct: itemCorrect ? 1 : 0 });
      if (cRaw >= 0.85) {
        guardrails.highConfTotalRawStage1 += 1;
        if (!itemCorrect) guardrails.highConfErrorsRawStage1 += 1;
      }
      if (cCal >= 0.85) {
        guardrails.highConfTotalCalibrated += 1;
        if (!itemCorrect) guardrails.highConfErrorsCalibrated += 1;
      }
    }

    // Guardrail tracking
    guardrails.totalChecked += 1;
    if (pr.guardrailCapped) {
      guardrails.quoteCapped += 1;
      if (!itemCorrect) guardrails.quoteCappedWasWrong += 1;
    }
    if (pr.groundingChecks?.optionValid === false) guardrails.optionInvalid += 1;
    if (pr.groundingChecks?.photoIdsValid === false) guardrails.photoIdFiltered += 1;

    // Evidence linking metrics
    if (predStatus !== 'missing') {
      if (pr.source === 'transcript' || pr.source === 'both') {
        evidence.transcriptItemsTotal += 1;
        if (pr.groundingChecks?.quoteGrounded !== null && pr.groundingChecks?.quoteGrounded !== undefined) {
          evidence.transcriptQuoteChecked += 1;
          if (pr.groundingChecks.quoteGrounded) evidence.transcriptQuoteGrounded += 1;
          evidence.transcriptOverlapSum += Number(pr.groundingChecks.quoteOverlap || 0);
        }
      }
      if (Array.isArray(exp.keywords) && exp.keywords.length > 0 && expStatus !== 'missing') {
        evidence.keywordChecked += 1;
        const evText = normStr([pr.evidenceQuote, pr.visualNote, pr.spokenReason, pr.photoReason, pr.value].join(' '));
        const hit = exp.keywords.some((kw) => evText.includes(normStr(kw)));
        if (hit) evidence.keywordMatched += 1;
      }
      if (exp.expectedSource && exp.expectedSource !== 'none') {
        evidence.sourceTotal += 1;
        if (pr.source === exp.expectedSource) evidence.sourceExact += 1;
        if (
          pr.source === exp.expectedSource ||
          (exp.expectedSource === 'both' && (pr.source === 'transcript' || pr.source === 'photo')) ||
          (pr.source === 'both' && (exp.expectedSource === 'transcript' || exp.expectedSource === 'photo'))
        ) {
          evidence.sourceModalityHit += 1;
        }
      }
    }
    if (Array.isArray(pr.matchedPhotoIds) && pr.matchedPhotoIds.length > 0) {
      evidence.photoLinksTotal += pr.matchedPhotoIds.length;
    }

    // Contradiction detection metrics
    const gtIsContra = Boolean(exp.isContradiction || expStatus === 'contradiction');
    const predIsContra = predStatus === 'contradiction';
    if (gtIsContra) byArchetype[sc.archetype].contraTotal += 1;
    if (gtIsContra && predIsContra) {
      contra.tp += 1;
      byArchetype[sc.archetype].contraTp += 1;
      contra.detectedWithResolution += 1;
      if (
        !exp.photoTruth ||
        pr.recommendedValue === exp.photoTruth ||
        pr.photoValue === exp.photoTruth ||
        pr.value === exp.photoTruth
      ) {
        contra.resolvedToVisualTruth += 1;
      }
      contra.trueContraConf.push(Number(pr.confidence) || 0);
    } else if (!gtIsContra && predIsContra) {
      contra.fp += 1;
    } else if (gtIsContra && !predIsContra) {
      contra.fn += 1;
    } else {
      contra.tn += 1;
    }
    if (gtIsContra) {
      const sub = exp.contradictionType || 'other';
      if (!contra.bySubtype[sub]) contra.bySubtype[sub] = { total: 0, detected: 0, resolvedRight: 0, probs: [] };
      contra.bySubtype[sub].total += 1;
      if (predIsContra) {
        contra.bySubtype[sub].detected += 1;
        if (!exp.photoTruth || pr.recommendedValue === exp.photoTruth || pr.photoValue === exp.photoTruth || pr.value === exp.photoTruth) {
          contra.bySubtype[sub].resolvedRight += 1;
        }
      }
      if (typeof pr.contradictionProb === 'number') contra.bySubtype[sub].probs.push(pr.contradictionProb);
    }
    if (typeof pr.contradictionProb === 'number') {
      contra.probPairs.push({ score: pr.contradictionProb, label: gtIsContra ? 1 : 0 });
      if (gtIsContra) contra.trueContraProbs.push(pr.contradictionProb);
      else contra.nonContraProbs.push(pr.contradictionProb);
    }

    // Missing information / abstention metrics
    const gtIsMiss = expStatus === 'missing';
    const predIsMiss = predStatus === 'missing';
    const reqBucket = meta.required ? missingStats.required : missingStats.optional;
    if (gtIsMiss) byArchetype[sc.archetype].missTotal += 1;
    if (gtIsMiss && predIsMiss) {
      missingStats.all.tp += 1;
      reqBucket.tp += 1;
      byArchetype[sc.archetype].missTp += 1;
    } else if (!gtIsMiss && predIsMiss) {
      missingStats.all.fp += 1;
      reqBucket.fp += 1;
    } else if (gtIsMiss && !predIsMiss) {
      missingStats.all.fn += 1;
      reqBucket.fn += 1;
      missingStats.hallucinatedOnMissing += 1;
      if ((Number(pr.confidence) || 0) >= 80) missingStats.hallucinatedHighConfAfterCalib += 1;
      if ((Number(pr.rawStage1Confidence) || 0) >= 80) missingStats.hallucinatedHighConfRawStage1 += 1;
    } else {
      missingStats.all.tn += 1;
      reqBucket.tn += 1;
    }
    if (typeof pr.missingProb === 'number') {
      missingStats.missingProbPairs.push({ score: pr.missingProb, label: gtIsMiss ? 1 : 0 });
      if (gtIsMiss) missingStats.trueMissingProbs.push(pr.missingProb);
      else missingStats.presentItemMissingProbs.push(pr.missingProb);
    }
  }

  // Cross-block propagation consistency check across shared keys
  const sharedKeyVals = {};
  for (const r of pred.results || []) {
    const ck = OFFICIAL_CROSS_BLOCK_KEYS[r.itemId];
    if (!ck) continue;
    const valSig =
      Array.isArray(r.matchedPhotoIds) && r.matchedPhotoIds.length > 0
        ? r.matchedPhotoIds.slice().sort().join(',')
        : normStr(r.value || '');
    if (!valSig) continue;
    if (!sharedKeyVals[ck]) sharedKeyVals[ck] = [];
    sharedKeyVals[ck].push(valSig);
  }
  for (const vals of Object.values(sharedKeyVals)) {
    if (vals.length >= 2) {
      evidence.crossBlockPairsTotal += 1;
      if (vals.every((v) => v === vals[0])) evidence.crossBlockPairsConsistent += 1;
    }
  }

  scenarioReports.push({
    id: sc.id,
    index: sc.index,
    archetype: sc.archetype,
    subtype: sc.subtype,
    language: sc.language,
    showcaseInServer: sc.showcaseInServer,
    blocksExact: blkExact,
    itemsEvaluated: scItemsTotal,
    itemsCorrect: scItemsCorrect,
    accuracyPct: pct(scItemsCorrect, scItemsTotal),
    totalMs: pred.timingsMs?.totalMs || 0,
  });
}

// Selective Prediction / Risk-Coverage Curve (for Human-in-the-Loop triage)
const thresholds = [50, 60, 70, 75, 80, 85, 90, 95];
const selectivePrediction = thresholds.map((tau) => {
  const accepted = calSamplesCalibrated.filter((s) => s.conf * 100 >= tau);
  const acc = accepted.length > 0 ? accepted.filter((s) => s.correct === 1).length / accepted.length : 1;
  const cov = calSamplesCalibrated.length > 0 ? accepted.length / calSamplesCalibrated.length : 0;
  return {
    thresholdPct: tau,
    autoAcceptedCount: accepted.length,
    coveragePct: Number((cov * 100).toFixed(2)),
    autoAcceptAccuracyPct: Number((acc * 100).toFixed(2)),
    humanReviewSavedPct: Number((cov * 100).toFixed(2)),
  };
});

// Unique 252-image photo QA aggregation
let uniqTp = 0, uniqFp = 0, uniqFn = 0, uniqTn = 0;
const uniqProbPairs = [];
for (const u of photoQa.uniqueAssetsSeen.values()) {
  const avgP = u.probs.reduce((a, b) => a + b, 0) / u.probs.length;
  const predDef = avgP >= 0.5;
  if (u.gtIsDefect && predDef) uniqTp += 1;
  else if (!u.gtIsDefect && predDef) uniqFp += 1;
  else if (u.gtIsDefect && !predDef) uniqFn += 1;
  else uniqTn += 1;
  uniqProbPairs.push({ score: avgP, label: u.gtIsDefect ? 1 : 0 });
}

const totalEvalItems = Object.values(byArchetype).reduce((a, x) => a + x.itemsTotal, 0);
const totalCorrectItems = Object.values(byArchetype).reduce((a, x) => a + x.itemsCorrect, 0);

const calRaw = computeCalibration(calSamplesRawStage1);
const calFinal = computeCalibration(calSamplesCalibrated);

const summary = {
  generatedAt: new Date().toISOString(),
  scenariosEvaluated: evaluatedScenarios.length,
  totalScenarios: dataset.scenarios.length,
  totalImageAssetsEvaluated: photoQa.uniqueAssetsSeen.size,
  totalRequirementDecisionsEvaluated: totalEvalItems,

  overall: {
    endToEndItemAccuracyPct: pct(totalCorrectItems, totalEvalItems),
    itemsCorrect: totalCorrectItems,
    itemsTotal: totalEvalItems,
    statusConfusionMatrix: statusConfMatrix,
    byFieldType: {
      Radio: {
        total: byType.Radio.total,
        accuracyPct: pct(byType.Radio.correct, byType.Radio.total),
        filledAccuracyPct: pct(byType.Radio.filledCorrect, byType.Radio.filledTotal),
        schemaValidityPct: pct(byType.Radio.schemaValid, byType.Radio.total),
      },
      Checkbox: {
        total: byType.Checkbox.total,
        exactMatchPct: pct(byType.Checkbox.exact, byType.Checkbox.total),
        meanJaccardPct: byType.Checkbox.total > 0 ? Number(((byType.Checkbox.jaccardSum / byType.Checkbox.total) * 100).toFixed(2)) : 0,
        optionLevel: prf(byType.Checkbox.tp, byType.Checkbox.fp, byType.Checkbox.fn),
        schemaValidityPct: pct(byType.Checkbox.schemaValid, byType.Checkbox.total),
      },
      Freetext: {
        total: byType.Freetext.total,
        accuracyPct: pct(byType.Freetext.correct, byType.Freetext.total),
        filledAccuracyPct: pct(byType.Freetext.filledCorrect, byType.Freetext.filledTotal),
      },
      Image: {
        total: byType.Image.total,
        exactSlotMatchPct: pct(byType.Image.exact, byType.Image.total),
        routing: prf(byType.Image.tp, byType.Image.fp, byType.Image.fn),
        validPhotoIdRatePct: pct(byType.Image.validPhotoIds, byType.Image.total),
      },
    },
    byArchetype: Object.fromEntries(
      Object.entries(byArchetype).map(([k, v]) => [
        k,
        {
          scenarios: v.scenarios,
          itemsTotal: v.itemsTotal,
          accuracyPct: pct(v.itemsCorrect, v.itemsTotal),
          contradictionRecallPct: v.contraTotal > 0 ? pct(v.contraTp, v.contraTotal) : null,
          missingRecallPct: v.missTotal > 0 ? pct(v.missTp, v.missTotal) : null,
        },
      ])
    ),
  },

  blockRelevanceStage0: {
    exactBlockSetAccuracyPct: pct(blockMetrics.exactBlockSetMatches, evaluatedScenarios.length),
    pv: prf(blockMetrics.pv.tp, blockMetrics.pv.fp, blockMetrics.pv.fn),
    hp: prf(blockMetrics.hp.tp, blockMetrics.hp.fp, blockMetrics.hp.fn),
    grid: prf(blockMetrics.grid.tp, blockMetrics.grid.fp, blockMetrics.grid.fn),
    solarThermalDecoyImmunityPct: pct(blockMetrics.solarThermalDecoyCorrectNoPv, blockMetrics.solarThermalDecoyTotal),
    solarThermalDecoyCounts: `${blockMetrics.solarThermalDecoyCorrectNoPv}/${blockMetrics.solarThermalDecoyTotal}`,
  },

  evidenceLinking: {
    transcriptQuoteGroundingRatePct: pct(evidence.transcriptQuoteGrounded, evidence.transcriptQuoteChecked),
    transcriptQuoteChecked: evidence.transcriptQuoteChecked,
    meanQuoteTokenOverlapPct: evidence.transcriptQuoteChecked > 0 ? Number(((evidence.transcriptOverlapSum / evidence.transcriptQuoteChecked) * 100).toFixed(2)) : 0,
    evidenceKeywordRelevancePct: pct(evidence.keywordMatched, evidence.keywordChecked),
    evidenceKeywordChecked: evidence.keywordChecked,
    photoRouting: prf(byType.Image.tp, byType.Image.fp, byType.Image.fn),
    photoIdHallucinationRatePct: pct(guardrails.photoIdFiltered, Math.max(1, byType.Image.total)),
    modalityAttributionExactPct: pct(evidence.sourceExact, evidence.sourceTotal),
    modalityAttributionCompatiblePct: pct(evidence.sourceModalityHit, evidence.sourceTotal),
    crossBlockSyncConsistencyPct: pct(evidence.crossBlockPairsConsistent, evidence.crossBlockPairsTotal),
    crossBlockPairsChecked: evidence.crossBlockPairsTotal,
  },

  errorAndMissingDetection: {
    contradictions: {
      ...prf(contra.tp, contra.fp, contra.fn),
      falsePositiveRatePct: pct(contra.fp, contra.fp + contra.tn),
      resolutionToVisualTruthPct: pct(contra.resolvedToVisualTruth, contra.detectedWithResolution),
      aurocDecision1: computeAuroc(contra.probPairs),
      meanDecision1ProbTrueContraPct: Number((mean(contra.trueContraProbs) * 100).toFixed(2)),
      meanDecision1ProbConsistentPct: Number((mean(contra.nonContraProbs) * 100).toFixed(2)),
      meanConfidenceDetectedContraPct: mean(contra.trueContraConf),
      bySubtype: Object.fromEntries(
        Object.entries(contra.bySubtype).map(([k, v]) => [
          k,
          {
            total: v.total,
            detected: v.detected,
            recallPct: pct(v.detected, v.total),
            visualTruthResolutionPct: pct(v.resolvedRight, v.detected),
            meanDecision1ProbPct: v.probs.length ? Number((mean(v.probs) * 100).toFixed(1)) : null,
          },
        ])
      ),
    },
    missingInfo: {
      all: prf(missingStats.all.tp, missingStats.all.fp, missingStats.all.fn),
      requiredOnly: prf(missingStats.required.tp, missingStats.required.fp, missingStats.required.fn),
      optionalOnly: prf(missingStats.optional.tp, missingStats.optional.fp, missingStats.optional.fn),
      hallucinationRateOnMissingPct: pct(missingStats.hallucinatedOnMissing, missingStats.all.tp + missingStats.all.fn),
      highConfHallucinationsRawStage1: missingStats.hallucinatedHighConfRawStage1,
      highConfHallucinationsAfterCalib: missingStats.hallucinatedHighConfAfterCalib,
      aurocDecision1: computeAuroc(missingStats.missingProbPairs),
      meanDecision1MissingProbWhenMissingPct: Number((mean(missingStats.trueMissingProbs) * 100).toFixed(2)),
      meanDecision1MissingProbWhenPresentPct: Number((mean(missingStats.presentItemMissingProbs) * 100).toFixed(2)),
    },
    photoQaDefects: {
      allAttachments: {
        ...prf(photoQa.tp, photoQa.fp, photoQa.fn),
        accuracyPct: pct(photoQa.tp + photoQa.tn, photoQa.tp + photoQa.fp + photoQa.fn + photoQa.tn),
        aurocDecision1: computeAuroc(photoQa.probPairs),
      },
      unique252Assets: {
        totalUniqueAssets: photoQa.uniqueAssetsSeen.size,
        ...prf(uniqTp, uniqFp, uniqFn),
        accuracyPct: pct(uniqTp + uniqTn, uniqTp + uniqFp + uniqFn + uniqTn),
        aurocDecision1: computeAuroc(uniqProbPairs),
      },
      byDataset: Object.fromEntries(
        Object.entries(photoQa.byDataset).map(([ds, c]) => [
          ds,
          { ...prf(c.tp, c.fp, c.fn), accuracyPct: pct(c.tp + c.tn, c.tp + c.fp + c.fn + c.tn) },
        ])
      ),
      byCategory: {
        normal: {
          total: photoQa.byCategory.normal.total,
          falseAlarmRatePct: pct(photoQa.byCategory.normal.flagged, photoQa.byCategory.normal.total),
          meanDefectProbPct: Number((mean(photoQa.byCategory.normal.avgProb) * 100).toFixed(1)),
        },
        obstacle: {
          total: photoQa.byCategory.obstacle.total,
          detectionRatePct: pct(photoQa.byCategory.obstacle.flagged, photoQa.byCategory.obstacle.total),
          meanDefectProbPct: Number((mean(photoQa.byCategory.obstacle.avgProb) * 100).toFixed(1)),
        },
        bad_lighting: {
          total: photoQa.byCategory.bad_lighting.total,
          detectionRatePct: pct(photoQa.byCategory.bad_lighting.flagged, photoQa.byCategory.bad_lighting.total),
          meanDefectProbPct: Number((mean(photoQa.byCategory.bad_lighting.avgProb) * 100).toFixed(1)),
        },
      },
    },
  },

  calibrationAndReliability: {
    rawStage1Gemini4: calRaw,
    calibratedDecision1PlusGuardrails: calFinal,
    eceReductionPctPoints: Number((calRaw.ece - calFinal.ece).toFixed(2)),
    brierReduction: Number((calRaw.brier - calFinal.brier).toFixed(4)),
    highConfErrorRateRawStage1Pct: pct(guardrails.highConfErrorsRawStage1, guardrails.highConfTotalRawStage1),
    highConfErrorRateCalibratedPct: pct(guardrails.highConfErrorsCalibrated, guardrails.highConfTotalCalibrated),
    selectivePredictionCurve: selectivePrediction,
    guardrails,
  },

  robustness: {
    byLanguage: {
      en: { items: byLanguage.en.total, accuracyPct: pct(byLanguage.en.correct, byLanguage.en.total) },
      de: { items: byLanguage.de.total, accuracyPct: pct(byLanguage.de.correct, byLanguage.de.total) },
      bilingual: { items: byLanguage.bilingual.total, accuracyPct: pct(byLanguage.bilingual.correct, byLanguage.bilingual.total) },
    },
    byTranscriptNoise: {
      clean: { items: byNoise.clean.total, accuracyPct: pct(byNoise.clean.correct, byNoise.clean.total) },
      heavySmallTalk: { items: byNoise.noisy.total, accuracyPct: pct(byNoise.noisy.correct, byNoise.noisy.total) },
    },
  },

  operationalPerformance: {
    latencyMs: {
      stage0Mean: mean(timings.stage0),
      stage1Mean: mean(timings.stage1),
      stage2Mean: mean(timings.stage2),
      totalMean: mean(timings.total),
      totalMedian: percentile(timings.total, 50),
      totalP90: percentile(timings.total, 90),
      totalP95: percentile(timings.total, 95),
    },
    avgStage2DecisionQuestionsPerVisit: mean(stage2QuestionCounts),
    totalDecisionApiOutputTokensAcross100Visits: stage2OutputTokensTotal,
    totalStage1OutputTokens: stage1OutputTokensTotal,
    totalStage1InputTokens: stage1InputTokensTotal,
    totalStage2InputTokens: stage2InputTokensTotal,
  },

  scenarioReports,
};

fs.writeFileSync(path.join(__dirname, 'stats_summary.json'), JSON.stringify(summary, null, 2), 'utf8');
console.log('Saved benchmarks/stats_summary.json');
console.log(JSON.stringify({
  scenariosEvaluated: summary.scenariosEvaluated,
  endToEndItemAccuracyPct: summary.overall.endToEndItemAccuracyPct,
  blockExactPct: summary.blockRelevanceStage0.exactBlockSetAccuracyPct,
  quoteGroundingPct: summary.evidenceLinking.transcriptQuoteGroundingRatePct,
  photoRoutingF1: summary.evidenceLinking.photoRouting.f1,
  contradictionF1: summary.errorAndMissingDetection.contradictions.f1,
  contradictionAuroc: summary.errorAndMissingDetection.contradictions.aurocDecision1,
  missingF1: summary.errorAndMissingDetection.missingInfo.all.f1,
  missingAuroc: summary.errorAndMissingDetection.missingInfo.aurocDecision1,
  photoQaUniqueF1: summary.errorAndMissingDetection.photoQaDefects.unique252Assets.f1,
  photoQaUniqueAuroc: summary.errorAndMissingDetection.photoQaDefects.unique252Assets.aurocDecision1,
  eceRawStage1: summary.calibrationAndReliability.rawStage1Gemini4.ece,
  eceCalibrated: summary.calibrationAndReliability.calibratedDecision1PlusGuardrails.ece,
  medianLatencySec: Number((summary.operationalPerformance.latencyMs.totalMedian / 1000).toFixed(1)),
}, null, 2));
