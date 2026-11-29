/**
 * Real end-to-end multimodal evaluation runner across all 100 scenarios.
 * Executes the exact 3-stage pipeline from app/server.mjs:
 *   Stage 0: gemini-decision-1 block relevance filtering (PV / HP / Grid)
 *   Stage 1: gemini-4-hydrogen multimodal structured checklist deduction + contradiction detection
 *   Stage 2: gemini-decision-1 calibrated scoring (0 output tokens) + per-photo QA defect detection
 *   Stage 3: Deterministic grounding guardrails (quote overlap, schema options, valid photo IDs)
 *
 * Results are cached per-scenario under benchmarks/results/<scenario.id>.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  normalizeOfficialChecklist,
  flattenFillableItems,
  filterRelevantBlocks,
} from '../app/reonic-checklist.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const RESULTS_DIR = path.join(__dirname, 'results');
const IMG_CACHE_INDEX = path.join(__dirname, '.img_cache', 'index.json');
const OFFICIAL_CHECKLIST_PATH = path.join(ROOT_DIR, 'data_reonic_big_hack', 'checklist.example.en.json');

const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';
const GEMINI_DECISIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/decisions';
const GEMINI_AUDIO_MODEL = 'gemini-4-hydrogen';
const GEMINI_DECISION_MODEL = 'gemini-decision-1';

const CONCURRENCY = Number(process.env.EVAL_CONCURRENCY || 8);
const LIMIT = Number(process.env.EVAL_LIMIT || 100);
const FORCE = process.argv.includes('--force');

function getGeminiApiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return '';
  for (const raw of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = raw.trim().match(/^GEMINI_API_KEY\s*=\s*(.*)$/);
    if (m) return m[1].trim().replace(/^["']|["']$/g, '');
  }
  return '';
}

const API_KEY = getGeminiApiKey();
if (!API_KEY) {
  console.error('Missing GEMINI_API_KEY in .env');
  process.exit(1);
}

const officialChecklist = normalizeOfficialChecklist(
  JSON.parse(fs.readFileSync(OFFICIAL_CHECKLIST_PATH, 'utf8'))
);
const imgCacheMap = fs.existsSync(IMG_CACHE_INDEX)
  ? JSON.parse(fs.readFileSync(IMG_CACHE_INDEX, 'utf8'))
  : {};

function clamp01(n, fallback = 0.5) {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(1, num));
}

function normalizeConfidencePct(n, fallback = 0) {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  const pct = num <= 1 && num > 0 ? num * 100 : num;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

function normalizeForMatch(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(homeowner|appraiser|consultant|partner|berater|hausbesitzer)\s*:/gi, ' ')
    .replace(/[^a-z0-9äöüß]+/gi, ' ')
    .trim();
}

function verifyQuoteInTranscript(quote, transcript) {
  const normQuote = normalizeForMatch(quote);
  if (!normQuote || normQuote.length < 4) return { checked: false, grounded: false, overlap: 0 };
  const normTranscript = normalizeForMatch(transcript);
  if (!normTranscript) return { checked: true, grounded: false, overlap: 0 };
  if (normTranscript.includes(normQuote)) {
    return { checked: true, grounded: true, overlap: 1 };
  }
  const quoteTokens = normQuote.split(' ').filter((w) => w.length >= 2);
  if (quoteTokens.length === 0) return { checked: false, grounded: false, overlap: 0 };
  const transcriptSet = new Set(normTranscript.split(' '));
  let hits = 0;
  for (const tok of quoteTokens) {
    if (transcriptSet.has(tok)) hits += 1;
  }
  const overlap = hits / quoteTokens.length;
  return { checked: true, grounded: overlap >= 0.65, overlap: Number(overlap.toFixed(2)) };
}

function extractInteractionJsonText(interaction) {
  if (!interaction || !Array.isArray(interaction.steps)) return null;
  for (let i = interaction.steps.length - 1; i >= 0; i--) {
    const step = interaction.steps[i];
    if (step.type === 'model_output' && Array.isArray(step.content)) {
      const textParts = step.content
        .filter((c) => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text);
      if (textParts.length > 0) return textParts.join('').trim();
    }
  }
  return null;
}

async function fetchWithRetry(url, opts, label, maxRetries = 4) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const ctrl = new AbortController();
      const timeout = setTimeout(() => ctrl.abort(), 120_000);
      const res = await fetch(url, { ...opts, signal: ctrl.signal });
      clearTimeout(timeout);
      const data = await res.json().catch(() => ({}));
      if (res.ok) return data;
      const msg = data?.error?.message || `HTTP ${res.status}`;
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`${label}: ${msg}`);
        const waitMs = Math.min(20000, 1500 * Math.pow(2, attempt - 1) + Math.random() * 1000);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      throw new Error(`${label}: ${msg}`);
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        const waitMs = Math.min(20000, 1500 * Math.pow(2, attempt - 1) + Math.random() * 1000);
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }
  }
  throw lastErr;
}

async function callGeminiInteraction({ model, content, schema }) {
  const data = await fetchWithRetry(
    GEMINI_INTERACTIONS_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': API_KEY },
      body: JSON.stringify({
        model,
        input: [{ type: 'user_input', content }],
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema,
        },
      }),
    },
    'InteractionsAPI'
  );
  const text = extractInteractionJsonText(data);
  if (!text) throw new Error('Empty output from Gemini Interactions API');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    const stripped = text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    parsed = JSON.parse(stripped);
  }
  return { parsed, usage: data?.usage || null };
}

async function callGeminiDecisions({ input, questions }) {
  const normalizedInput = input.map((b) =>
    b.type === 'text' ? { type: 'text', text: String(b.text || '').endsWith('\n') ? b.text : `${b.text}\n` } : b
  );
  return fetchWithRetry(
    GEMINI_DECISIONS_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': API_KEY },
      body: JSON.stringify({
        model: GEMINI_DECISION_MODEL,
        input: normalizedInput,
        questions,
      }),
    },
    'DecisionsAPI'
  );
}

function loadPhotoBase64(url) {
  const cached = imgCacheMap[url];
  if (cached && fs.existsSync(cached)) {
    return fs.readFileSync(cached).toString('base64');
  }
  let p = null;
  if (url.startsWith('/assets/photos/')) p = path.join(ROOT_DIR, 'Hackathon Images', url.slice('/assets/photos/'.length));
  else if (url.startsWith('/assets/cellars/')) p = path.join(ROOT_DIR, 'german_cellars', url.slice('/assets/cellars/'.length));
  else if (url.startsWith('/assets/rooftops/')) p = path.join(ROOT_DIR, 'german_rooftops_drone', url.slice('/assets/rooftops/'.length));
  else if (url.startsWith('/assets/benchmark-photos/')) p = path.join(__dirname, 'extra_images', url.slice('/assets/benchmark-photos/'.length));
  if (p && fs.existsSync(p)) return fs.readFileSync(p).toString('base64');
  throw new Error(`Photo not found for url: ${url}`);
}

async function evaluateScenario(sc) {
  const outFile = path.join(RESULTS_DIR, `${sc.id}.json`);
  if (!FORCE && fs.existsSync(outFile)) {
    return { cached: true, result: JSON.parse(fs.readFileSync(outFile, 'utf8')) };
  }

  const tStart = Date.now();
  const transcript = sc.transcript || '';
  const photoContentBlocks = [];
  const photoManifest = [];
  const loadedPhotos = [];
  const validPhotoIdSet = new Set();

  for (let i = 0; i < sc.photos.length; i++) {
    const ph = sc.photos[i];
    const b64 = loadPhotoBase64(ph.url);
    const pid = ph.id;
    validPhotoIdSet.add(pid);
    // Neutral title — ZERO ground-truth leakage!
    const labelBlock = { type: 'text', text: `SITE PHOTO [${pid}] (${ph.title}):` };
    const imageBlock = { type: 'image', data: b64, mime_type: 'image/jpeg' };
    photoManifest.push(`- Photo ID "${pid}": label="${ph.title}"`);
    photoContentBlocks.push(labelBlock, imageBlock);
    loadedPhotos.push({ id: pid, labelBlock, imageBlock, meta: ph });
  }

  // ---- STAGE 0: Block relevance filtering (heuristic + gemini-decision-1) ----
  const t0Start = Date.now();
  const heuristicFilter = filterRelevantBlocks(officialChecklist, {
    transcript,
    task: sc.task,
    photos: sc.photos.map((p) => ({ title: p.title })), // neutral titles only
  });
  let domains = { ...heuristicFilter.domains, method: 'heuristic' };
  let relevantBlockIds = [...heuristicFilter.relevantBlockIds];
  let removedBlocks = [...heuristicFilter.removedBlocks];
  let relevantSegmentIds = [...heuristicFilter.relevantSegmentIds];
  let stage0Usage = null;

  const relInput = [
    ...photoContentBlocks,
    {
      type: 'text',
      text: [
        sc.task ? `APPRAISAL TASK: ${sc.task}` : '',
        `AVAILABLE SITE PHOTOS:\n${photoManifest.join('\n') || '(No photos attached)'}`,
        `SITE-VISIT TRANSCRIPT:\n${transcript}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ];
  const relRes = await callGeminiDecisions({
    input: relInput,
    questions: {
      rel_pv: {
        type: 'noul',
        instructions:
          "Is a Photovoltaic (PV / solar electricity panels on the roof, kWp, inverter, PV meter cabinet) system discussed, planned, hinted at, or photographed as part of this customer's project? Answer NO if PV is not mentioned at all or explicitly excluded (note: existing solar thermal hot-water collectors alone are NOT a PV project).",
      },
      rel_hp: {
        type: 'noul',
        instructions:
          "Is a Heat Pump (Wärmepumpe / replacing an existing gas or oil boiler / boiler room / cellar placement / hot water supply / indoor or outdoor heat pump unit) discussed, planned, hinted at, or photographed as part of this customer's project? Answer NO if a heat pump or heating system is not mentioned at all or explicitly excluded.",
      },
      rel_grid: {
        type: 'noul',
        instructions:
          'Is Grid Operator Registration (Netzbetreiber registration, electricity meter number / 1.8.0 reading, meter cabinet details, § 14a EnWG / EEBUS control box, customer date of birth, or power of attorney / IBAN) mentioned, hinted at, or photographed during this visit? Answer NO if the visit only inspected physical equipment placement without discussing grid registration or utility meter details.',
      },
    },
  });
  stage0Usage = relRes?.usage || null;
  const pvProb = clamp01(relRes?.answers?.rel_pv?.noul, domains.pvRelevant ? 0.8 : 0.2);
  const hpProb = clamp01(relRes?.answers?.rel_hp?.noul, domains.hpRelevant ? 0.8 : 0.2);
  const gridProb = clamp01(relRes?.answers?.rel_grid?.noul, domains.gridRelevant ? 0.8 : 0.2);
  const pvRelevant = pvProb >= 0.35;
  const hpRelevant = hpProb >= 0.35;
  const gridRelevant = gridProb >= 0.35;
  const finalPv = !pvRelevant && !hpRelevant ? true : pvRelevant;
  const finalHp = !pvRelevant && !hpRelevant ? true : hpRelevant;
  const finalGrid = !pvRelevant && !hpRelevant ? true : gridRelevant;

  domains = {
    pvRelevant: finalPv,
    hpRelevant: finalHp,
    gridRelevant: finalGrid,
    pvProb: Number(pvProb.toFixed(3)),
    hpProb: Number(hpProb.toFixed(3)),
    gridProb: Number(gridProb.toFixed(3)),
    heuristicPv: heuristicFilter.domains.pvRelevant,
    heuristicHp: heuristicFilter.domains.hpRelevant,
    heuristicGrid: heuristicFilter.domains.gridRelevant,
    method: GEMINI_DECISION_MODEL,
  };
  relevantBlockIds = [];
  removedBlocks = [];
  relevantSegmentIds = [];
  for (const block of officialChecklist.blocks) {
    let keep = true;
    if (block.domain === 'pv' && !finalPv) keep = false;
    else if (block.domain === 'hp' && !finalHp) keep = false;
    else if (block.isGridRegistration && !finalGrid) keep = false;
    if (keep) {
      relevantBlockIds.push(block.id);
      for (const seg of block.segments || []) relevantSegmentIds.push(seg.id);
    } else {
      removedBlocks.push({ blockId: block.id, blockName: block.name });
    }
  }
  const stage0Ms = Date.now() - t0Start;

  // ---- STAGE 1: gemini-4-hydrogen structured extraction ----
  const t1Start = Date.now();
  const fillableItems = flattenFillableItems(officialChecklist, { allowedSegmentIds: relevantSegmentIds });
  const itemMetaById = new Map(fillableItems.map((it) => [it.id, it]));
  const itemSpecLines = fillableItems.map((it) => {
    const opts = Array.isArray(it.options) && it.options.length ? ` | Allowed options: [${it.options.join(', ')}]` : '';
    return `- id="${it.id}" | segment="${it.segmentName}" | type=${it.type} | required=${Boolean(it.required)} | title="${it.title}"${it.description ? ` | desc="${it.description}"` : ''}${opts}`;
  });

  const prompt = [
    "You are Reonic's multimodal field-inspection assistant. Your job is to automatically deduce EVERY relevant item of Reonic's official h360Offer checklist from the site-visit transcript AND the attached site photos.",
    '',
    'OFFICIAL CHECKLIST ITEMS TO DEDUCE (irrelevant segments have already been removed):',
    ...itemSpecLines,
    '',
    'AVAILABLE SITE PHOTOS:',
    photoManifest.length ? photoManifest.join('\n') : '(No photos attached)',
    '',
    sc.task ? `APPRAISAL TASK / BRIEF:\n${sc.task}\n` : '',
    'SITE-VISIT TRANSCRIPT:',
    transcript,
    '',
    'STRICT DEDUCTION RULES:',
    '1. For Radio items, pick ONLY from the exact Allowed options (or "" if missing).',
    '2. For Checkbox items, populate `values` using ONLY exact Allowed options that apply.',
    '3. For Image items, put matching photo ID(s) into `matchedPhotoIds` ONLY if a provided photo clearly matches what that slot asks for. If no photo matches, set status="missing".',
    '4. For Freetext items, extract the concise factual answer into `value`. Never invent measurements or facts not in the transcript/photos.',
    '5. CONTRADICTION DETECTION (CRITICAL): Actively cross-check what was SPOKEN in the transcript against what is VISIBLY TRUE in the site photos (or conflicting statements in the transcript). For example, if a homeowner claims a meter cabinet is modern / needs no replacement, but the photo shows an old wooden backboard, porcelain fuses, or legacy Ferraris meter (violating VDE-AR-N 4100), you MUST set status="contradiction", fill spokenValue, spokenReason, photoValue, photoReason, recommendedValue, and put the photo ID in matchedPhotoIds.',
    '6. MISSING DETECTION: If neither the transcript nor any photo provides enough evidence to answer an item, set status="missing", value="", and provide a short helpful `missingHint` telling the consultant what to ask or photograph.',
    '7. Keep `evidenceQuote` short and verbatim with timestamp if available (e.g. "[00:18] Homeowner: around 10 to 12 kWp"). Keep `visualNote` concise and concrete.',
    '8. Provide an initial integer `confidence` from 0 to 100 (0 = missing, 60-79 = inferred/ambiguous or conflicting, 80-92 = single clear source, 93-99 = explicit verbatim transcript + matching photo confirmation).',
    '9. Return one entry in `results` for EVERY checklist item listed above.',
  ].join('\n');

  const { parsed: stage1Result, usage: stage1Usage } = await callGeminiInteraction({
    model: GEMINI_AUDIO_MODEL,
    content: [...photoContentBlocks, { type: 'text', text: prompt }],
    schema: {
      type: 'object',
      properties: {
        summary: { type: 'string' },
        results: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              itemId: { type: 'string' },
              status: { type: 'string', enum: ['auto_filled', 'contradiction', 'missing'] },
              value: { type: 'string' },
              values: { type: 'array', items: { type: 'string' } },
              matchedPhotoIds: { type: 'array', items: { type: 'string' } },
              source: { type: 'string', enum: ['transcript', 'photo', 'both', 'none'] },
              confidence: { type: 'number' },
              evidenceQuote: { type: 'string' },
              visualNote: { type: 'string' },
              spokenValue: { type: 'string' },
              spokenReason: { type: 'string' },
              photoValue: { type: 'string' },
              photoReason: { type: 'string' },
              recommendedValue: { type: 'string' },
              missingHint: { type: 'string' },
            },
            required: [
              'itemId', 'status', 'value', 'values', 'matchedPhotoIds', 'source',
              'confidence', 'evidenceQuote', 'visualNote', 'spokenValue', 'spokenReason',
              'photoValue', 'photoReason', 'recommendedValue', 'missingHint',
            ],
          },
        },
      },
      required: ['summary', 'results'],
    },
  });
  const stage1Ms = Date.now() - t1Start;

  // ---- STAGE 2: gemini-decision-1 calibrated scoring + photo QA defect scoring ----
  const t2Start = Date.now();
  const rawResults = Array.isArray(stage1Result.results) ? stage1Result.results : [];
  const resultsById = new Map(rawResults.map((r) => [r.itemId, r]));

  const decisionInput = [];
  for (const lp of loadedPhotos) {
    decisionInput.push(lp.labelBlock, lp.imageBlock);
  }
  decisionInput.push({
    type: 'text',
    text: `AVAILABLE SITE PHOTOS:\n${photoManifest.join('\n') || '(No photos attached)'}\n\nSITE-VISIT TRANSCRIPT:\n${transcript}\n`,
  });

  const questions = {};
  const radioKeyMaps = new Map();
  const hasTranscript = transcript.trim().length > 0;
  const hasPhotos = loadedPhotos.length > 0;

  for (const item of fillableItems) {
    const deduced = resultsById.get(item.id);
    if (item.type === 'Radio' && Array.isArray(item.options) && item.options.length > 0) {
      const criteria = {};
      const optMap = new Map();
      item.options.forEach((opt, idx) => {
        const key = `opt_${idx}`;
        optMap.set(opt, key);
        criteria[key] = `The site evidence (transcript and/or site photos) supports selecting "${opt}" for "${item.title}".`;
      });
      criteria.missing_or_unclear = `Neither the transcript nor the site photos provide enough evidence to determine "${item.title}".`;
      radioKeyMaps.set(item.id, optMap);
      questions[`radio__${item.id}`] = {
        type: 'choice',
        instructions: `Based on the site photos (ground truth if visible) and the site-visit transcript, which option best answers checklist item "${item.title}"?`,
        criteria,
      };
      if (hasTranscript && hasPhotos) {
        questions[`contra__${item.id}`] = {
          type: 'noul',
          instructions: `For checklist item "${item.title}", do the attached site photos directly contradict a claim spoken in the transcript (for example, the speaker claims a component is modern/different than what is visibly shown in the photo)?`,
        };
      }
    } else if (item.type === 'Checkbox' && Array.isArray(item.options) && item.options.length > 0) {
      item.options.forEach((opt, idx) => {
        questions[`chk__${item.id}__${idx}`] = {
          type: 'noul',
          instructions: `Based on the transcript and site photos, does the option "${opt}" apply to checklist item "${item.title}"?`,
        };
      });
    } else if (item.type === 'Image' && hasPhotos) {
      loadedPhotos.slice(0, 12).forEach((lp, idx) => {
        questions[`img__${item.id}__${idx}`] = {
          type: 'noul',
          instructions: `Does SITE PHOTO [${lp.id}] clearly depict what is requested for checklist image slot "${item.title}"${item.description ? ` (${item.description})` : ''}?`,
        };
      });
    } else if (item.type === 'Freetext') {
      const candidateVal = deduced?.value ? String(deduced.value).trim() : '';
      questions[`txt__${item.id}`] = {
        type: 'score',
        instructions: candidateVal
          ? `Checklist item "${item.title}" was extracted as "${candidateVal}". How strongly is this exact value supported by the transcript and/or site photos?`
          : `Is there sufficient evidence in the transcript or site photos to answer freetext checklist item "${item.title}"?`,
        criteria: [
          'Not supported / missing from both transcript and photos',
          'Weakly inferred or partially ambiguous',
          'Clearly supported with minor detail uncertainty',
          'Explicitly stated verbatim in transcript or clearly legible in site photo',
        ],
      };
    }
  }

  // Also add per-photo QA defect question (0 output tokens!) so we can benchmark QA defect detection across all 252 photos!
  loadedPhotos.forEach((lp) => {
    questions[`qa_defect__${lp.id}`] = {
      type: 'noul',
      instructions: `Does SITE PHOTO [${lp.id}] suffer from a severe photo quality or obstruction defect that impairs inspection (such as direct flash glare blinding digits, extreme darkness/underexposure, motion/defocus blur, smeared/fogged/rain-covered lens, finger/hand/drone-propeller blocking lens, heavy snow/tarp/tree canopy hiding the target, or clutter/boxes/objects blocking the equipment)?`,
    };
  });

  const decRes = await callGeminiDecisions({ input: decisionInput, questions });
  const decisionAnswers = decRes?.answers || {};
  const stage2Usage = decRes?.usage || null;
  const stage2Ms = Date.now() - t2Start;

  // ---- STAGE 3: Combine calibrated probabilities + deterministic grounding checks ----
  const calibratedResults = rawResults.map((r) => {
    const item = itemMetaById.get(r.itemId);
    const rawStage1Pct = r.status === 'missing' ? 0 : normalizeConfidencePct(r.confidence, 75);

    const rawMatchedIds = Array.isArray(r.matchedPhotoIds) ? r.matchedPhotoIds : [];
    const validMatchedPhotoIds = rawMatchedIds.filter((pid) => validPhotoIdSet.has(pid));
    const photoIdsValid = rawMatchedIds.length === validMatchedPhotoIds.length;

    const quoteToCheck = r.evidenceQuote || r.spokenReason || '';
    const quoteCheck = verifyQuoteInTranscript(quoteToCheck, transcript);

    let optionValid = true;
    if (item?.type === 'Radio' && r.value) {
      optionValid = Array.isArray(item.options) ? item.options.includes(r.value) : true;
    } else if (item?.type === 'Checkbox' && Array.isArray(r.values) && r.values.length > 0) {
      optionValid = Array.isArray(item.options) ? r.values.every((v) => item.options.includes(v)) : true;
    }

    let calibratedPct = rawStage1Pct;
    let contradictionProb = null;
    let missingProb = null;
    let probabilities = null;
    const notes = [];

    if (item) {
      if (item.type === 'Radio') {
        const radAns = decisionAnswers[`radio__${item.id}`];
        const conAns = decisionAnswers[`contra__${item.id}`];
        if (conAns && conAns.type === 'noul') {
          contradictionProb = Number(clamp01(conAns.noul, 0).toFixed(3));
        }
        if (radAns && radAns.type === 'choice' && radAns.probabilities) {
          const optMap = radioKeyMaps.get(item.id) || new Map();
          const readableProbs = {};
          for (const [label, key] of optMap.entries()) {
            readableProbs[label] = Number(clamp01(radAns.probabilities[key], 0).toFixed(3));
          }
          missingProb = Number(clamp01(radAns.probabilities.missing_or_unclear, 0).toFixed(3));
          readableProbs['Missing / Unclear'] = missingProb;
          probabilities = readableProbs;

          const chosenKey = optMap.get(r.value);
          if (r.status === 'missing') {
            calibratedPct = 0;
          } else if (r.status === 'contradiction') {
            const photoKey = optMap.get(r.photoValue || r.recommendedValue || r.value);
            const photoProb = photoKey ? clamp01(radAns.probabilities[photoKey], radAns.confidence) : radAns.confidence;
            const blended = contradictionProb != null ? 0.65 * photoProb + 0.35 * contradictionProb : photoProb;
            calibratedPct = Math.round(clamp01(blended, 0.75) * 100);
          } else if (chosenKey) {
            calibratedPct = Math.round(clamp01(radAns.probabilities[chosenKey], 0.5) * 100);
            if (missingProb >= 0.75) {
              calibratedPct = Math.min(calibratedPct, 60);
              notes.push(`Decision-1 estimates ${Math.round(missingProb * 100)}% chance of missing evidence`);
            }
          }
        }
      } else if (item.type === 'Checkbox' && Array.isArray(item.options)) {
        const optProbs = {};
        const confScores = [];
        const selectedSet = new Set(Array.isArray(r.values) ? r.values : []);
        item.options.forEach((opt, idx) => {
          const ans = decisionAnswers[`chk__${item.id}__${idx}`];
          if (ans && ans.type === 'noul') {
            const pYes = clamp01(ans.noul, 0.5);
            optProbs[opt] = Number(pYes.toFixed(3));
            confScores.push(selectedSet.has(opt) ? pYes : 1 - pYes);
          }
        });
        if (confScores.length > 0) {
          probabilities = optProbs;
          calibratedPct = r.status === 'missing' ? 0 : Math.round(clamp01(confScores.reduce((a, b) => a + b, 0) / confScores.length, 0.5) * 100);
        }
      } else if (item.type === 'Image' && loadedPhotos.length > 0) {
        const photoProbs = {};
        const matchedScores = [];
        loadedPhotos.slice(0, 12).forEach((lp, idx) => {
          const ans = decisionAnswers[`img__${item.id}__${idx}`];
          if (ans && ans.type === 'noul') {
            const pMatch = clamp01(ans.noul, 0);
            photoProbs[lp.id] = Number(pMatch.toFixed(3));
            if (validMatchedPhotoIds.includes(lp.id)) matchedScores.push(pMatch);
          }
        });
        if (Object.keys(photoProbs).length > 0) {
          probabilities = photoProbs;
          calibratedPct = r.status === 'missing' || validMatchedPhotoIds.length === 0 ? 0 : Math.round(clamp01(Math.max(...matchedScores, 0), 0.5) * 100);
        }
      } else if (item.type === 'Freetext') {
        const txtAns = decisionAnswers[`txt__${item.id}`];
        if (txtAns && txtAns.type === 'score') {
          probabilities = txtAns.probabilities || null;
          missingProb = Number(clamp01(txtAns.probabilities?.['0'] ?? (1 - (Number(txtAns.score) || 0) / 3), 0).toFixed(3));
          calibratedPct = r.status === 'missing' || !String(r.value || '').trim() ? 0 : Math.round(clamp01((Number(txtAns.score) || 0) / 3, 0.5) * 100);
        }
      }
    }

    const preGuardrailPct = calibratedPct;
    let guardrailCapped = false;
    if (r.status !== 'missing') {
      if ((r.source === 'transcript' || r.source === 'both') && quoteCheck.checked && !quoteCheck.grounded) {
        if (calibratedPct > 65) guardrailCapped = true;
        calibratedPct = Math.min(calibratedPct, 65);
        notes.push('Quote not verbatim in transcript');
      }
      if (!optionValid) {
        if (calibratedPct > 50) guardrailCapped = true;
        calibratedPct = Math.min(calibratedPct, 50);
        notes.push('Value outside allowed options');
      }
      if (!photoIdsValid) {
        if (calibratedPct > 70) guardrailCapped = true;
        calibratedPct = Math.min(calibratedPct, 70);
        notes.push('Filtered invalid photo reference');
      }
    }

    return {
      ...r,
      matchedPhotoIds: validMatchedPhotoIds,
      rawStage1Confidence: rawStage1Pct,
      preGuardrailConfidence: preGuardrailPct,
      confidence: calibratedPct,
      guardrailCapped,
      contradictionProb,
      missingProb,
      probabilities,
      groundingChecks: {
        quoteGrounded: quoteCheck.checked ? quoteCheck.grounded : null,
        quoteOverlap: quoteCheck.checked ? quoteCheck.overlap : null,
        photoIdsValid,
        optionValid,
        notes,
      },
    };
  });

  const photoQaPredictions = loadedPhotos.map((lp) => {
    const ans = decisionAnswers[`qa_defect__${lp.id}`];
    const defectProb = ans && ans.type === 'noul' ? Number(clamp01(ans.noul, 0).toFixed(3)) : null;
    return {
      photoId: lp.id,
      assetKey: lp.meta.assetKey,
      dataset: lp.meta.dataset,
      category: lp.meta.category,
      gtDefect: lp.meta.defect,
      gtIsDefect: lp.meta.qa === 'fail',
      defectProb,
      predIsDefect: defectProb !== null ? defectProb >= 0.5 : false,
    };
  });

  const payload = {
    scenarioId: sc.id,
    index: sc.index,
    archetype: sc.archetype,
    subtype: sc.subtype,
    language: sc.language,
    heavyNoise: sc.heavyNoise,
    evaluatedAt: new Date().toISOString(),
    timingsMs: {
      stage0Ms,
      stage1Ms,
      stage2Ms,
      totalMs: Date.now() - tStart,
    },
    questionCountStage2: Object.keys(questions).length,
    usage: {
      stage0: stage0Usage,
      stage1: stage1Usage,
      stage2: stage2Usage,
    },
    domains,
    relevantBlockIds,
    removedBlocks,
    summary: stage1Result.summary,
    results: calibratedResults,
    photoQaPredictions,
  };

  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(payload, null, 2), 'utf8');
  return { cached: false, result: payload };
}

async function main() {
  const dataset = JSON.parse(fs.readFileSync(path.join(__dirname, 'scenarios_100.json'), 'utf8'));
  const targetScenarios = dataset.scenarios.slice(0, LIMIT);
  console.log(`Starting evaluation of ${targetScenarios.length} scenarios (concurrency=${CONCURRENCY}, force=${FORCE})...`);

  let nextIdx = 0;
  let completed = 0;
  let failed = 0;
  const errors = [];
  const tAll = Date.now();

  async function worker(workerId) {
    while (true) {
      const i = nextIdx++;
      if (i >= targetScenarios.length) break;
      const sc = targetScenarios[i];
      try {
        const { cached, result } = await evaluateScenario(sc);
        completed += 1;
        const tag = cached ? 'CACHED' : `${(result.timingsMs.totalMs / 1000).toFixed(1)}s`;
        const contras = result.results.filter((r) => r.status === 'contradiction').length;
        const missing = result.results.filter((r) => r.status === 'missing').length;
        const filled = result.results.filter((r) => r.status === 'auto_filled').length;
        console.log(
          `[${String(completed).padStart(3)}/${targetScenarios.length}] ${sc.id} (${tag}) | blocks=${result.relevantBlockIds.length} | filled=${filled} contra=${contras} miss=${missing}`
        );
      } catch (err) {
        failed += 1;
        errors.push({ scenarioId: sc.id, error: err.message });
        console.error(`[FAIL] ${sc.id}: ${err.message}`);
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, (_, k) => worker(k + 1)));

  const elapsed = ((Date.now() - tAll) / 1000).toFixed(1);
  console.log(`\nEvaluation finished in ${elapsed}s — completed=${completed}, failed=${failed}`);
  if (errors.length > 0) {
    fs.writeFileSync(path.join(RESULTS_DIR, '_errors.json'), JSON.stringify(errors, null, 2));
    console.log('Errors saved to benchmarks/results/_errors.json');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
