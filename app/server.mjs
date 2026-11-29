/**
 * Local server for the Evidently Field Appraisal app (/phone)
 * with a built-in WebSocket proxy for Gradium real-time Speech-to-Text (ASR).
 *
 * Zero external dependencies — uses Node.js 24 built-in http, crypto, and WebSocket.
 */
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  normalizeOfficialChecklist,
  flattenFillableItems,
  filterRelevantBlocks,
} from './reonic-checklist.js';
import {
  QUOTE_MISMATCH_CONFIDENCE_CAP,
  QUOTE_NOT_FOUND_CONFIDENCE_CAP,
  parseTranscriptSegments,
  verifyQuote,
  checkValueNumbersInWindow,
} from './verify/quoteCheck.mjs';
import {
  DECISION_PHOTO_BUDGET,
  prioritizePhotosForDecision,
} from './verify/photoPriority.mjs';
import { loadCatalogFile } from './verify/catalogLoader.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const APP_DIR = __dirname;
const ROOT_DIR = path.resolve(APP_DIR, '..');
const IMAGES_DIR = path.join(ROOT_DIR, 'Hackathon Images');
const CELLARS_DIR = path.join(ROOT_DIR, 'german_cellars');
const ROOFTOPS_DIR = path.join(ROOT_DIR, 'german_rooftops_drone');
const BENCHMARK_IMAGES_DIR = path.join(ROOT_DIR, 'benchmarks', 'extra_images');
const DATA_DIR = path.join(ROOT_DIR, 'data_reonic_big_hack');
const OFFICIAL_CHECKLIST_PATH = path.join(DATA_DIR, 'checklist.example.en.json');
const CERTS_DIR = path.join(APP_DIR, 'certs');

let cachedOfficialChecklistRaw = null;
let cachedOfficialChecklistNorm = null;

function getOfficialChecklistServer() {
  if (!cachedOfficialChecklistRaw) {
    cachedOfficialChecklistRaw = JSON.parse(fs.readFileSync(OFFICIAL_CHECKLIST_PATH, 'utf8'));
    cachedOfficialChecklistNorm = normalizeOfficialChecklist(cachedOfficialChecklistRaw);
  }
  return {
    raw: cachedOfficialChecklistRaw,
    normalized: cachedOfficialChecklistNorm,
  };
}
const SYNC_DIR = path.join(APP_DIR, 'synced_appraisals');
const SYNC_INDEX_PATH = path.join(SYNC_DIR, 'index.json');
const SYNC_MEDIA_DIR = path.join(SYNC_DIR, 'media');
const PLACEMENT_DIR = path.join(ROOT_DIR, 'placement_prototype');
const PLACEMENT_OUT_DIR = path.join(PLACEMENT_DIR, 'output');
const PLACEMENT_CATALOG_PATH = path.join(PLACEMENT_DIR, 'data', 'catalog.json');
const PLACEMENT_COLLECTION_PATH = path.join(PLACEMENT_OUT_DIR, 'collection.json');
const ENV_PATH = path.join(ROOT_DIR, '.env');

const PORT = Number(process.env.PORT || 8081);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 8443);
const TLS_KEY_PATH = process.env.TLS_KEY_PATH || path.join(CERTS_DIR, 'local-key.pem');
const TLS_CERT_PATH = process.env.TLS_CERT_PATH || path.join(CERTS_DIR, 'local-cert.pem');
const TLS_CA_PATH = process.env.TLS_CA_PATH || path.join(CERTS_DIR, 'reonic-local-ca.pem');
const GRADIUM_REGION = (process.env.GRADIUM_REGION || 'eu').toLowerCase();
const GRADIUM_ASR_URL = `wss://${GRADIUM_REGION}.api.gradium.ai/api/speech/asr`;

function getLanIpv4Addresses() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const [name, entries] of Object.entries(ifaces)) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (entry.address.startsWith('169.254.')) continue;
      ips.push({ name, address: entry.address });
    }
  }
  const score = (n) => {
    const low = n.toLowerCase();
    if (/wi-?fi|wlan|airport|en0/.test(low)) return 0;
    if (/vethernet|wsl|virtual|vbox|vmware|docker|hyper-v|loopback/.test(low)) return 3;
    if (/ethernet/.test(low)) return 1;
    return 2;
  };
  ips.sort((a, b) => score(a.name) - score(b.name));
  return ips;
}

function loadEnvFile(filePath) {
  const vars = {};
  if (!fs.existsSync(filePath)) return vars;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let val = match[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    vars[match[1]] = val;
  }
  return vars;
}

function getGradiumApiKey() {
  const fileEnv = loadEnvFile(ENV_PATH);
  return (
    process.env.GRADIUM_API_KEY ||
    process.env.GRADIM_API_KEY ||
    fileEnv.GRADIUM_API_KEY ||
    fileEnv.GRADIM_API_KEY ||
    ''
  ).trim();
}

function getGeminiApiKey() {
  const fileEnv = loadEnvFile(ENV_PATH);
  return (process.env.GEMINI_API_KEY || fileEnv.GEMINI_API_KEY || '').trim();
}

function getResendConfig() {
  const fileEnv = loadEnvFile(ENV_PATH);
  const apiKey = (process.env.RESEND_API_KEY || fileEnv.RESEND_API_KEY || '').trim();
  const from = (process.env.RESEND_FROM || fileEnv.RESEND_FROM || 'Evidently Site Appraisal <onboarding@resend.dev>').trim();
  return { apiKey, from };
}

const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';
const GEMINI_DECISIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/decisions';
const GEMINI_FAST_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_AUDIO_MODEL = 'gemini-4-hydrogen';
const GEMINI_DECISION_MODEL = 'gemini-decision-1';
const GEMINI_NANO_BANANA_MODEL = 'gemini-nano-banana-2.1';

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(obj));
}

function readJsonBody(req, maxBytes = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request payload exceeds 25 MB limit'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error(`Invalid JSON body: ${err.message}`));
      }
    });
    req.on('error', reject);
  });
}

function extractInteractionJsonText(interaction) {
  if (!interaction || !Array.isArray(interaction.steps)) return null;
  for (let i = interaction.steps.length - 1; i >= 0; i--) {
    const step = interaction.steps[i];
    if (step.type === 'model_output' && Array.isArray(step.content)) {
      const textParts = step.content.filter((c) => c.type === 'text' && typeof c.text === 'string').map((c) => c.text);
      if (textParts.length > 0) return textParts.join('').trim();
    }
  }
  return null;
}

async function callGeminiInteraction({ model, content, schema, systemInstruction }) {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in .env');
  }

  const body = {
    model,
    input: [{ type: 'user_input', content }],
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema,
    },
  };
  if (systemInstruction) {
    body.system_instruction = systemInstruction;
  }

  const res = await fetch(GEMINI_INTERACTIONS_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify(body),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = data?.error?.message || `Gemini HTTP ${res.status}`;
    throw new Error(errMsg);
  }

  const text = extractInteractionJsonText(data);
  if (!text) {
    throw new Error('Gemini returned empty output');
  }

  try {
    return JSON.parse(text);
  } catch {
    // Strip markdown fences if any
    const stripped = text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    return JSON.parse(stripped);
  }
}

/**
 * Call Gemini Decisions API (v1beta, `gemini-decision-1`) to evaluate 1..1000
 * independent closed-ended questions (`noul`, `choice`, `score`) over shared
 * multimodal input (text, image, audio) with 0 output tokens and calibrated
 * probability distributions.
 */
async function callGeminiDecisions({ input, questions }) {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in .env');
  }
  const questionEntries = Object.entries(questions || {});
  if (questionEntries.length === 0) {
    return { answers: {}, usage: null };
  }

  // Ensure text blocks have newline separators (Decisions API concatenates adjacent text blocks)
  const normalizedInput = (Array.isArray(input) ? input : [{ type: 'text', text: String(input || '') }]).map(
    (block) => {
      if (block.type === 'text') {
        const txt = String(block.text || '');
        return { type: 'text', text: txt.endsWith('\n') ? txt : `${txt}\n` };
      }
      return block;
    }
  );

  const res = await fetch(GEMINI_DECISIONS_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      model: GEMINI_DECISION_MODEL,
      input: normalizedInput,
      questions,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = data?.error?.message || `Gemini Decisions HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return data;
}

function clamp01(n, fallback = 0.5) {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(1, num));
}

function normalizeConfidencePct(n, fallback = 0) {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  // Normalize 0..1 floats or 0..100 percentages cleanly into integer 0..100
  const pct = num <= 1 && num > 0 ? num * 100 : num;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

// Local sliding-window quote verification is implemented in ./verify/quoteCheck.mjs.

function getTopTwoMargin(probabilities) {
  if (!probabilities || typeof probabilities !== 'object') return 1;
  const vals = Object.values(probabilities)
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v))
    .sort((a, b) => b - a);
  if (vals.length < 2) return vals[0] ?? 1;
  return Math.max(0, vals[0] - vals[1]);
}

async function handleParseBrief(req, res) {
  try {
    const body = await readJsonBody(req);
    const { audioBase64, mimeType = 'audio/wav', transcriptHint = '' } = body;

    if (!audioBase64 && !transcriptHint) {
      return sendJson(res, 400, { ok: false, error: 'Provide audioBase64 or transcriptHint' });
    }

    const content = [
      {
        type: 'text',
        text: [
          'The user is a solar/heat-pump field Appraiser answering the prompt: "What is the task for today and who is the homeowner?"',
          transcriptHint ? `Live transcript hint (may have minor ASR errors): "${transcriptHint}"` : '',
          'Listen to the audio (if attached) and extract:',
          '- transcript: clean verbatim transcript of what the appraiser said',
          '- task: concise summary of today\'s site appraisal task (e.g. "Heat pump & PV assessment")',
          '- ownerName: homeowner\'s name if mentioned (e.g. "Mrs. Weber" or "Herr Müller"), else ""',
          '- address: street address or project name if mentioned, else ""',
        ]
          .filter(Boolean)
          .join('\n'),
      },
    ];

    if (audioBase64) {
      content.push({
        type: 'audio',
        data: audioBase64,
        mime_type: mimeType,
      });
    }

    const result = await callGeminiInteraction({
      model: audioBase64 ? GEMINI_AUDIO_MODEL : GEMINI_FAST_MODEL,
      content,
      schema: {
        type: 'object',
        properties: {
          transcript: { type: 'string' },
          task: { type: 'string' },
          ownerName: { type: 'string' },
          address: { type: 'string' },
        },
        required: ['transcript', 'task', 'ownerName', 'address'],
      },
    });

    console.log(`[gemini-brief] Extracted task="${result.task}" owner="${result.ownerName}"`);
    return sendJson(res, 200, { ok: true, ...result });
  } catch (err) {
    console.error('[gemini-brief] Error:', err.message);
    return sendJson(res, 500, { ok: false, error: err.message });
  }
}

async function handleTagTurn(req, res) {
  try {
    const body = await readJsonBody(req, 2 * 1024 * 1024);
    const {
      text = '',
      turnRms = 0,
      appraiserBaselineRms = null,
      pauseSinceLastSec = 0,
      brief = {},
      siteName = '',
      recentSegments = [],
      recentPhotos = [],
      speakers = ['Appraiser', 'Homeowner', 'Partner'],
    } = body;

    if (!text.trim()) {
      return sendJson(res, 400, { ok: false, error: 'Missing text' });
    }

    const historyLines = recentSegments
      .slice(-8)
      .map((s) => `[${s.timeSeconds}s | ${s.speaker} | rms=${Number(s.rms || 0).toFixed(3)}] ${s.text}`)
      .join('\n');

    const photoLines = recentPhotos
      .slice(-5)
      .map((p) => `[${p.timeSeconds}s] ${p.type}${p.tag ? ` (${p.tag})` : ''}`)
      .join(', ');

    const rmsHint =
      appraiserBaselineRms && appraiserBaselineRms > 0
        ? `Appraiser mic baseline RMS (from pre-brief): ${Number(appraiserBaselineRms).toFixed(3)}. Current turn RMS: ${Number(turnRms).toFixed(3)} (ratio=${(turnRms / appraiserBaselineRms).toFixed(2)}). Note: Appraiser holds the phone, so louder/closer RMS (~0.75x-1.4x baseline) favors Appraiser, noticeably quieter RMS (<0.6x) favors Homeowner.`
        : `Current turn RMS: ${Number(turnRms).toFixed(3)}. Note: Appraiser holds the phone and is typically closer/louder than the Homeowner.`;

    const contextText = [
      'Live home energy site appraisal (heat pump / solar PV / meter cabinet inspection).',
      brief.task ? `Today's task: ${brief.task}` : '',
      brief.ownerName ? `Homeowner name: ${brief.ownerName}` : '',
      siteName ? `Site: ${siteName}` : '',
      rmsHint,
      `Pause since previous utterance: ${Number(pauseSinceLastSec).toFixed(1)}s.`,
      photoLines ? `Recent photos/videos captured by Appraiser: ${photoLines}` : '',
      historyLines ? `Recent conversation:\n${historyLines}` : 'This is the first utterance of the appraisal.',
      `Latest utterance to tag:\n"${text}"`,
    ]
      .filter(Boolean)
      .join('\n');

    // Prefer Gemini Decisions API (gemini-decision-1) for genuinely calibrated probabilities with 0 output tokens
    try {
      const decisionRes = await callGeminiDecisions({
        input: [{ type: 'text', text: contextText }],
        questions: {
          speaker_role: {
            type: 'choice',
            instructions:
              'Who spoke the latest utterance? Use conversational role (Appraiser asks technical inspection questions, guides walkthrough, narrates photos/readings; Homeowner describes their home, current boiler/bills, answers questions; Partner is a second resident) AND the mic RMS proximity cue.',
            criteria: {
              Appraiser: 'Spoken by the field appraiser holding the phone (closer/louder RMS, guides inspection, asks technical questions, narrates photos).',
              Homeowner: 'Spoken by the homeowner (typically quieter RMS, describes home/heating/bills, answers appraiser questions).',
              Partner: 'Spoken by a third participant such as a spouse/partner of the homeowner.',
              Unclear: 'Too short, ambiguous, or overlapping to reliably distinguish speaker identity.',
            },
          },
        },
      });

      const ans = decisionRes?.answers?.speaker_role;
      if (ans && ans.type === 'choice' && ans.probabilities) {
        const probs = ans.probabilities;
        const allowedSet = new Set(speakers);
        const candidates = ['Appraiser', 'Homeowner', 'Partner']
          .filter((s) => allowedSet.has(s))
          .map((s) => ({ speaker: s, prob: clamp01(probs[s], 0) }))
          .sort((a, b) => b.prob - a.prob);

        const best = candidates[0] || { speaker: 'Appraiser', prob: 0.5 };
        const unclearProb = clamp01(probs.Unclear, 0);
        const margin = getTopTwoMargin(probs);
        let calibratedConf = best.prob;
        if (ans.choice === 'Unclear' || text.trim().length < 3) {
          calibratedConf = Math.min(calibratedConf, 0.55);
        }

        const ratioStr =
          appraiserBaselineRms && appraiserBaselineRms > 0
            ? `RMS ${(turnRms / appraiserBaselineRms).toFixed(2)}x`
            : `RMS ${Number(turnRms).toFixed(3)}`;
        const reason =
          ans.choice === 'Unclear'
            ? `Ambiguous utterance (${Math.round(unclearProb * 100)}% unclear; ${ratioStr})`
            : `Calibrated via Decision-1 (${Math.round(best.prob * 100)}%, margin ${Math.round(margin * 100)}%; ${ratioStr})`;

        return sendJson(res, 200, {
          ok: true,
          speaker: best.speaker,
          confidence: Number(calibratedConf.toFixed(3)),
          probabilities: probs,
          margin: Number(margin.toFixed(3)),
          calibrationModel: GEMINI_DECISION_MODEL,
          reason,
        });
      }
    } catch (decErr) {
      console.warn(`[gemini-tag] Decisions API fallback -> ${GEMINI_FAST_MODEL}: ${decErr.message}`);
    }

    const prompt = [
      'You are provisionally tagging who spoke the latest utterance during a live home energy site appraisal (heat pump / solar PV / meter cabinet inspection).',
      `Allowed speaker labels: ${speakers.join(', ')}.`,
      contextText,
      'Decide whether this was spoken by Appraiser, Homeowner, or Partner based on conversational role AND the RMS cue. Return JSON with calibrated confidence between 0.0 and 1.0.',
    ]
      .filter(Boolean)
      .join('\n');

    const result = await callGeminiInteraction({
      model: GEMINI_FAST_MODEL,
      content: [{ type: 'text', text: prompt }],
      schema: {
        type: 'object',
        properties: {
          speaker: { type: 'string', enum: ['Appraiser', 'Homeowner', 'Partner'] },
          confidence: { type: 'number' },
          reason: { type: 'string' },
        },
        required: ['speaker', 'confidence', 'reason'],
      },
    });

    return sendJson(res, 200, {
      ok: true,
      ...result,
      confidence: Number(clamp01(result.confidence, 0.7).toFixed(3)),
      calibrationModel: GEMINI_FAST_MODEL,
    });
  } catch (err) {
    console.error('[gemini-tag] Error:', err.message);
    return sendJson(res, 500, { ok: false, error: err.message });
  }
}

async function handleVerifySpeakers(req, res) {
  try {
    const body = await readJsonBody(req);
    const {
      sessionAudioBase64 = '',
      sessionAudioMimeType = 'audio/wav',
      anchorAudioBase64 = '',
      anchorAudioMimeType = 'audio/wav',
      brief = {},
      siteName = '',
      segments = [],
      photos = [],
    } = body;

    if (!sessionAudioBase64 && segments.length === 0) {
      return sendJson(res, 400, { ok: false, error: 'No session audio or transcript segments provided' });
    }

    const content = [];

    if (anchorAudioBase64) {
      content.push({
        type: 'text',
        text: `AUDIO CLIP 1 — APPRAISER VOICE REFERENCE ANCHOR (recorded before the appraisal when the Appraiser stated today's task and homeowner name${brief.transcript ? `: "${brief.transcript}"` : ''}). Match this exact voice timbre, pitch, and cadence to identify the "Appraiser" in the session audio below.`,
      });
      content.push({
        type: 'audio',
        data: anchorAudioBase64,
        mime_type: anchorAudioMimeType || 'audio/wav',
      });
    }

    if (sessionAudioBase64) {
      content.push({
        type: 'text',
        text: 'AUDIO CLIP 2 — FULL SITE APPRAISAL SESSION RECORDING. Listen carefully to speaker voices, acoustic proximity, and turn changes throughout the recording.',
      });
      content.push({
        type: 'audio',
        data: sessionAudioBase64,
        mime_type: sessionAudioMimeType || 'audio/wav',
      });
    }

    const transcriptText = segments.length
      ? segments
          .map(
            (s, i) =>
              `#${i} [t=${s.timeSeconds}s | provisional=${s.speaker} | rms=${Number(s.rms || 0).toFixed(3)}] ${s.text}`
          )
          .join('\n')
      : '(No live draft transcript available — transcribe directly from the session audio.)';

    const photoText = photos.length
      ? photos
          .map((p) => `- t=${p.timeSeconds}s: ${p.type}${p.tag ? ` (tag: ${p.tag})` : ''}`)
          .join('\n')
      : '(No photos captured)';

    const instructions = [
      'Produce the FINAL, acoustically grounded speaker-diarized transcript for this field site appraisal.',
      brief.task ? `Today's task: ${brief.task}` : '',
      brief.ownerName ? `Homeowner name: ${brief.ownerName}` : '',
      siteName ? `Site/Address: ${siteName}` : '',
      anchorAudioBase64
        ? 'You have AUDIO CLIP 1 as the verified voice anchor for the Appraiser. Ground every turn acoustically against that voice.'
        : 'No reference voice anchor was provided; infer Appraiser vs Homeowner acoustically (mic proximity, voice identity) and from domain roles.',
      `Photo/video capture timeline (captured by the Appraiser):\n${photoText}`,
      `Live draft transcript from Gradium ASR (use as timing/text guide, and fix any misheard words or split merged two-speaker turns if clearly audible in the audio):\n${transcriptText}`,
      'Rules:',
      '1. Assign each turn to "Appraiser", "Homeowner", or "Partner".',
      '2. Provide a calibrated confidence score between 0.0 and 1.0.',
      '3. Set needsReview=true whenever confidence < 0.78, voices overlap, audio is faint/ambiguous, or speaker identity is uncertain so the user can do quick 1-tap review.',
      '4. Preserve chronological timeSeconds (integer seconds from start of session). Keep the original language spoken (English/German).',
      '5. Keep reason concise (under 14 words), citing acoustic or contextual evidence (e.g. "Matches appraiser anchor voice; narrating meter photo").',
    ]
      .filter(Boolean)
      .join('\n\n');

    content.push({ type: 'text', text: instructions });

    console.log(
      `[gemini-verify] Running acoustic diarization (sessionAudio=${Boolean(sessionAudioBase64)}, anchor=${Boolean(anchorAudioBase64)}, draftSegments=${segments.length}, photos=${photos.length})`
    );

    const result = await callGeminiInteraction({
      model: GEMINI_AUDIO_MODEL,
      content,
      schema: {
        type: 'object',
        properties: {
          segments: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                timeSeconds: { type: 'number' },
                speaker: { type: 'string', enum: ['Appraiser', 'Homeowner', 'Partner'] },
                text: { type: 'string' },
                confidence: { type: 'number' },
                needsReview: { type: 'boolean' },
                reason: { type: 'string' },
              },
              required: ['timeSeconds', 'speaker', 'text', 'confidence', 'needsReview', 'reason'],
            },
          },
          summaryNote: { type: 'string' },
        },
        required: ['segments', 'summaryNote'],
      },
    });

    // Stage 2: Calibrate speaker probabilities for EVERY turn in a single batch pass
    // using Gemini Decisions API (`gemini-decision-1`, 0 output tokens) over the shared audio + transcript.
    let calibrationModel = GEMINI_AUDIO_MODEL;
    let calibrationUsage = null;
    const rawSegments = Array.isArray(result.segments) ? result.segments : [];
    let finalSegments = rawSegments.map((s) => ({
      ...s,
      confidence: Number(clamp01(s.confidence, 0.8).toFixed(3)),
      calibrationSource: GEMINI_AUDIO_MODEL,
    }));

    if (finalSegments.length > 0) {
      try {
        const decisionInput = [];
        if (anchorAudioBase64) {
          decisionInput.push({
            type: 'text',
            text: `AUDIO CLIP 1 — APPRAISER VOICE REFERENCE ANCHOR${brief.transcript ? ` ("${brief.transcript}")` : ''}. Match this voice timbre, pitch, and cadence to identify the Appraiser.\n`,
          });
          decisionInput.push({
            type: 'audio',
            data: anchorAudioBase64,
            mime_type: anchorAudioMimeType || 'audio/wav',
          });
        }
        if (sessionAudioBase64) {
          decisionInput.push({
            type: 'text',
            text: 'AUDIO CLIP 2 — FULL SITE APPRAISAL SESSION RECORDING.\n',
          });
          decisionInput.push({
            type: 'audio',
            data: sessionAudioBase64,
            mime_type: sessionAudioMimeType || 'audio/wav',
          });
        }

        const numberedTurns = finalSegments
          .map((s, idx) => `Turn #${idx} [t=${Math.round(Number(s.timeSeconds) || 0)}s]: "${s.text}"`)
          .join('\n');

        decisionInput.push({
          type: 'text',
          text: [
            brief.task ? `Site appraisal task: ${brief.task}` : '',
            brief.ownerName ? `Homeowner: ${brief.ownerName}` : '',
            siteName ? `Site: ${siteName}` : '',
            `Photo timeline (taken by Appraiser):\n${photoText}`,
            `Verified transcript turns to calibrate:\n${numberedTurns}`,
          ]
            .filter(Boolean)
            .join('\n\n'),
        });

        // Cap at 500 questions per request (well within Decisions API 1,000 limit)
        const questions = {};
        const scoredCount = Math.min(finalSegments.length, 500);
        for (let idx = 0; idx < scoredCount; idx++) {
          const s = finalSegments[idx];
          questions[`turn_${idx}`] = {
            type: 'choice',
            instructions: `For Turn #${idx} at t=${Math.round(Number(s.timeSeconds) || 0)}s ("${String(s.text || '').slice(0, 180)}"), who actually spoke this turn based on the audio voice timbre, mic proximity, and site-appraisal role?`,
            criteria: {
              Appraiser: 'Matches the Appraiser voice anchor / holds the phone / guides inspection or asks technical questions.',
              Homeowner: 'Distinct Homeowner voice / answers questions about the home, heating system, or preferences.',
              Partner: 'A third speaker (e.g. spouse/partner of the homeowner).',
              Unclear_or_Overlap: 'Overlapping speech, very faint audio, or insufficient acoustic/contextual evidence to be sure.',
            },
          };
        }

        const decRes = await callGeminiDecisions({ input: decisionInput, questions });
        const answers = decRes?.answers || {};
        calibrationModel = GEMINI_DECISION_MODEL;
        calibrationUsage = decRes?.usage || null;

        finalSegments = finalSegments.map((seg, idx) => {
          const ans = answers[`turn_${idx}`];
          if (!ans || ans.type !== 'choice' || !ans.probabilities) return seg;

          const probs = ans.probabilities;
          const margin = getTopTwoMargin(probs);
          const stage1Speaker = seg.speaker;
          const decChoice = ans.choice;
          const bestRealSpeaker = ['Appraiser', 'Homeowner', 'Partner']
            .map((sp) => ({ sp, p: clamp01(probs[sp], 0) }))
            .sort((a, b) => b.p - a.p)[0];

          let chosenSpeaker = stage1Speaker;
          let calibratedConf = clamp01(probs[stage1Speaker], seg.confidence);
          let needsReview = Boolean(seg.needsReview);
          let reason = seg.reason || '';

          const disagreed =
            decChoice !== 'Unclear_or_Overlap' && decChoice !== stage1Speaker && bestRealSpeaker.p >= 0.55;

          if (decChoice === 'Unclear_or_Overlap') {
            calibratedConf = Math.min(calibratedConf, 1 - clamp01(probs.Unclear_or_Overlap, 0.35));
            needsReview = true;
            reason = reason
              ? `${reason} · Decision-1 flagged overlap/ambiguity`
              : 'Decision-1 flagged overlapping or ambiguous audio';
          } else if (disagreed) {
            // If Decision-1 strongly favors another speaker, adopt it but still flag for 1-tap review
            if (bestRealSpeaker.p >= 0.72) {
              chosenSpeaker = bestRealSpeaker.sp;
              calibratedConf = bestRealSpeaker.p;
            }
            needsReview = true;
            reason = `Model split: Gemini 4=${stage1Speaker}, Decision-1=${bestRealSpeaker.sp} (${Math.round(bestRealSpeaker.p * 100)}%)`;
          }

          if (calibratedConf < 0.78 || margin < 0.25) {
            needsReview = true;
          }

          return {
            ...seg,
            speaker: chosenSpeaker,
            confidence: Number(calibratedConf.toFixed(3)),
            needsReview,
            reason,
            calibrationSource: GEMINI_DECISION_MODEL,
            speakerProbabilities: {
              Appraiser: Number(clamp01(probs.Appraiser, 0).toFixed(3)),
              Homeowner: Number(clamp01(probs.Homeowner, 0).toFixed(3)),
              Partner: Number(clamp01(probs.Partner, 0).toFixed(3)),
              Unclear: Number(clamp01(probs.Unclear_or_Overlap, 0).toFixed(3)),
            },
            probabilityMargin: Number(margin.toFixed(3)),
          };
        });

        console.log(
          `[gemini-verify] Calibrated ${scoredCount} turns via ${GEMINI_DECISION_MODEL} (output_tokens=${calibrationUsage?.total_output_tokens ?? 0})`
        );
      } catch (decErr) {
        console.warn(`[gemini-verify] Decisions API calibration skipped: ${decErr.message}`);
      }
    }

    const flaggedTotal = finalSegments.filter((s) => s.needsReview || s.confidence < 0.78).length;
    console.log(`[gemini-verify] Verified ${finalSegments.length} turns (${flaggedTotal} flagged)`);
    return sendJson(res, 200, {
      ok: true,
      segments: finalSegments,
      summaryNote: result.summaryNote,
      model: GEMINI_AUDIO_MODEL,
      calibrationModel,
      calibrationUsage,
    });
  } catch (err) {
    console.error('[gemini-verify] Error:', err.message);
    return sendJson(res, 500, { ok: false, error: err.message });
  }
}

async function handleDeduceChecklist(req, res) {
  try {
    const body = await readJsonBody(req, 35 * 1024 * 1024);
    const {
      transcript = '',
      briefText = '',
      task = '',
      photos = [],
      forceIncludeSegmentIds = [],
    } = body;

    // Always use Reonic's official h360Offer checklist — never a custom checklist.
    // Only remove segments that are not relevant (e.g. Heat pump not mentioned at all).
    const { normalized: officialChecklist } = getOfficialChecklistServer();

    const photoContentBlocks = [];
    const photoManifest = [];

    for (let i = 0; i < photos.length; i++) {
      const ph = photos[i];
      let base64Data = '';
      let mimeType = ph.mimeType || 'image/jpeg';

      if (ph.dataBase64) {
        base64Data = ph.dataBase64.replace(/^data:[^;]+;base64,/, '');
      } else if (ph.url && ph.url.startsWith('/assets/photos/')) {
        const rel = decodeURIComponent(ph.url.slice('/assets/photos/'.length).replace(/^\/+/, ''));
        const resolved = path.resolve(IMAGES_DIR, rel);
        if (resolved.startsWith(path.resolve(IMAGES_DIR)) && fs.existsSync(resolved)) {
          base64Data = fs.readFileSync(resolved).toString('base64');
          const ext = path.extname(resolved).toLowerCase();
          if (ext === '.png') mimeType = 'image/png';
          else if (ext === '.webp') mimeType = 'image/webp';
          else mimeType = 'image/jpeg';
        }
      } else if (ph.url && ph.url.startsWith('/assets/cellars/')) {
        const rel = decodeURIComponent(ph.url.slice('/assets/cellars/'.length).replace(/^\/+/, ''));
        const resolved = path.resolve(CELLARS_DIR, rel);
        if (resolved.startsWith(path.resolve(CELLARS_DIR)) && fs.existsSync(resolved)) {
          base64Data = fs.readFileSync(resolved).toString('base64');
          const ext = path.extname(resolved).toLowerCase();
          if (ext === '.png') mimeType = 'image/png';
          else if (ext === '.webp') mimeType = 'image/webp';
          else mimeType = 'image/jpeg';
        }
      } else if (ph.url && ph.url.startsWith('/assets/rooftops/')) {
        const rel = decodeURIComponent(ph.url.slice('/assets/rooftops/'.length).replace(/^\/+/, ''));
        const resolved = path.resolve(ROOFTOPS_DIR, rel);
        if (resolved.startsWith(path.resolve(ROOFTOPS_DIR)) && fs.existsSync(resolved)) {
          base64Data = fs.readFileSync(resolved).toString('base64');
          const ext = path.extname(resolved).toLowerCase();
          if (ext === '.png') mimeType = 'image/png';
          else if (ext === '.webp') mimeType = 'image/webp';
          else mimeType = 'image/jpeg';
        }
      } else if (ph.url && ph.url.startsWith('/assets/benchmark-photos/')) {
        const rel = decodeURIComponent(ph.url.slice('/assets/benchmark-photos/'.length).replace(/^\/+/, ''));
        const resolved = path.resolve(BENCHMARK_IMAGES_DIR, rel);
        if (resolved.startsWith(path.resolve(BENCHMARK_IMAGES_DIR)) && fs.existsSync(resolved)) {
          base64Data = fs.readFileSync(resolved).toString('base64');
          const ext = path.extname(resolved).toLowerCase();
          if (ext === '.png') mimeType = 'image/png';
          else if (ext === '.webp') mimeType = 'image/webp';
          else mimeType = 'image/jpeg';
        }
      } else if (ph.url && ph.url.startsWith('/synced-media/')) {
        const rel = decodeURIComponent(ph.url.slice('/synced-media/'.length).replace(/^\/+/, ''));
        const resolved = path.resolve(SYNC_MEDIA_DIR, rel);
        if (resolved.startsWith(path.resolve(SYNC_MEDIA_DIR)) && fs.existsSync(resolved)) {
          base64Data = fs.readFileSync(resolved).toString('base64');
          const ext = path.extname(resolved).toLowerCase();
          if (ext === '.png') mimeType = 'image/png';
          else if (ext === '.webp') mimeType = 'image/webp';
          else mimeType = 'image/jpeg';
        }
      }

      if (base64Data) {
        const photoId = ph.id || `photo-${i + 1}`;
        photoManifest.push(`- Photo ID "${photoId}": label="${ph.title || photoId}"`);
        photoContentBlocks.push({
          type: 'text',
          text: `SITE PHOTO [${photoId}] (${ph.title || 'Unlabeled field photo'}):`,
        });
        photoContentBlocks.push({
          type: 'image',
          data: base64Data,
          mime_type: mimeType,
        });
      }
    }

    // Stage 0: Determine relevant official BLOCKS (completely omit whole blocks not mentioned or hinted at)
    const heuristicFilter = filterRelevantBlocks(
      officialChecklist,
      { transcript, briefText, task, photos }
    );
    let domains = { ...heuristicFilter.domains, method: 'heuristic' };
    let relevantBlockIds = [...heuristicFilter.relevantBlockIds];
    let removedBlocks = [...heuristicFilter.removedBlocks];
    let relevantSegmentIds = [...heuristicFilter.relevantSegmentIds];

    const hasAnyEvidence =
      String(transcript || '').trim().length > 0 ||
      String(briefText || '').trim().length > 0 ||
      String(task || '').trim().length > 0 ||
      photoContentBlocks.length > 0;

    if (hasAnyEvidence && getGeminiApiKey()) {
      try {
        const relInput = [
          ...photoContentBlocks,
          {
            type: 'text',
            text: [
              task ? `APPRAISAL TASK: ${task}` : '',
              briefText ? `PRE-BRIEF: ${briefText}` : '',
              `AVAILABLE SITE PHOTOS:\n${photoManifest.length ? photoManifest.join('\n') : '(No photos attached)'}`,
              `SITE-VISIT TRANSCRIPT:\n${transcript.trim() || '(No transcript provided)'}`,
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
                'Is a Photovoltaic (PV / solar electricity panels on the roof, kWp, inverter, PV meter cabinet) system discussed, planned, hinted at, or photographed as part of this customer\'s project? Answer NO if PV is not mentioned at all or explicitly excluded (note: existing solar thermal hot-water collectors alone are NOT a PV project).',
            },
            rel_hp: {
              type: 'noul',
              instructions:
                'Is a Heat Pump (Wärmepumpe / replacing an existing gas or oil boiler / boiler room / cellar placement / hot water supply / indoor or outdoor heat pump unit) discussed, planned, hinted at, or photographed as part of this customer\'s project? Answer NO if a heat pump or heating system is not mentioned at all or explicitly excluded.',
            },
            rel_grid: {
              type: 'noul',
              instructions:
                'Is Grid Operator Registration (Netzbetreiber registration, electricity meter number / 1.8.0 reading, meter cabinet details, § 14a EnWG / EEBUS control box, customer date of birth, or power of attorney / IBAN) mentioned, hinted at, or photographed during this visit? Answer NO if the visit only inspected physical equipment placement without discussing grid registration or utility meter details.',
            },
          },
        });

        const pvProb = clamp01(relRes?.answers?.rel_pv?.noul, domains.pvRelevant ? 0.8 : 0.2);
        const hpProb = clamp01(relRes?.answers?.rel_hp?.noul, domains.hpRelevant ? 0.8 : 0.2);
        const gridProb = clamp01(relRes?.answers?.rel_grid?.noul, domains.gridRelevant ? 0.8 : 0.2);

        const pvRelevant = pvProb >= 0.35;
        const hpRelevant = hpProb >= 0.35;
        const gridRelevant = gridProb >= 0.35;

        // Safety fallback: never remove every single block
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
          pvReason: finalPv
            ? `PV relevant (${Math.round(pvProb * 100)}% calibrated)`
            : `PV block not mentioned or excluded (${Math.round(pvProb * 100)}%)`,
          hpReason: finalHp
            ? `Heat pump relevant (${Math.round(hpProb * 100)}% calibrated)`
            : `Heat pump block not mentioned or excluded (${Math.round(hpProb * 100)}%)`,
          gridReason: finalGrid
            ? `Grid registration relevant (${Math.round(gridProb * 100)}% calibrated)`
            : `Grid registration block not mentioned (${Math.round(gridProb * 100)}%)`,
          method: GEMINI_DECISION_MODEL,
        };

        relevantBlockIds = [];
        removedBlocks = [];
        relevantSegmentIds = [];
        for (const block of officialChecklist.blocks) {
          let keep = true;
          let reason = '';
          if (block.domain === 'pv' && !finalPv) {
            keep = false;
            reason = domains.pvReason;
          } else if (block.domain === 'hp' && !finalHp) {
            keep = false;
            reason = domains.hpReason;
          } else if (block.isGridRegistration && !finalGrid) {
            keep = false;
            reason = domains.gridReason;
          }

          if (keep) {
            relevantBlockIds.push(block.id);
            for (const seg of block.segments || []) {
              relevantSegmentIds.push(seg.id);
            }
          } else {
            removedBlocks.push({
              blockId: block.id,
              blockName: block.name,
              domain: block.domain,
              isGridRegistration: Boolean(block.isGridRegistration),
              reason,
            });
          }
        }
        console.log(
          `[gemini-checklist] Stage 0 block relevance (${GEMINI_DECISION_MODEL}): PV=${Math.round(pvProb * 100)}% HP=${Math.round(hpProb * 100)}% Grid=${Math.round(gridProb * 100)}% -> keeping ${relevantBlockIds.length} blocks, hiding ${removedBlocks.length}`
        );
      } catch (relErr) {
        console.warn(`[gemini-checklist] Stage 0 Decisions relevance fallback to heuristic: ${relErr.message}`);
      }
    }

    const fillableItems = flattenFillableItems(officialChecklist, {
      allowedSegmentIds: relevantSegmentIds,
    });
    if (fillableItems.length === 0) {
      return sendJson(res, 400, { ok: false, error: 'No fillable checklist items available' });
    }

    const content = [...photoContentBlocks];

    const itemSpecLines = fillableItems.map((it) => {
      const opts = Array.isArray(it.options) && it.options.length ? ` | Allowed options: [${it.options.join(', ')}]` : '';
      return `- id="${it.id}" | segment="${it.segmentName}" | type=${it.type} | required=${Boolean(it.required)} | title="${it.title}"${it.description ? ` | desc="${it.description}"` : ''}${opts}`;
    });

    const prompt = [
      'You are Evidently\'s multimodal field-inspection assistant. Your job is to automatically deduce EVERY relevant item of the h360Offer checklist from the site-visit transcript AND the attached site photos.',
      '',
      'OFFICIAL CHECKLIST ITEMS TO DEDUCE (irrelevant segments have already been removed):',
      ...itemSpecLines,
      '',
      'AVAILABLE SITE PHOTOS:',
      photoManifest.length ? photoManifest.join('\n') : '(No photos attached)',
      '',
      task ? `APPRAISAL TASK / BRIEF:\n${[task, briefText].filter(Boolean).join('\n')}\n` : '',
      'SITE-VISIT TRANSCRIPT:',
      transcript.trim() || '(No transcript provided)',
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

    content.push({ type: 'text', text: prompt });

    console.log(
      `[gemini-checklist] Deducing ${fillableItems.length} official h360Offer items (${relevantSegmentIds.length} relevant segments, ${removedBlocks.length} blocks removed) from transcript (${transcript.length} chars) + ${photoManifest.length} photos`
    );

    const result = await callGeminiInteraction({
      model: GEMINI_AUDIO_MODEL,
      content,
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
                'itemId',
                'status',
                'value',
                'values',
                'matchedPhotoIds',
                'source',
                'confidence',
                'evidenceQuote',
                'visualNote',
                'spokenValue',
                'spokenReason',
                'photoValue',
                'photoReason',
                'recommendedValue',
                'missingHint',
              ],
            },
          },
        },
        required: ['summary', 'results'],
      },
    });

    // Stage 2: Calibrate every deduced checklist item with Gemini Decisions API
    // (`gemini-decision-1`, 0 output tokens) using Stage-1 photo prioritisation & batching,
    // followed by Stage 3 deterministic local quote verification & grounding guardrails.
    const itemMetaById = new Map(fillableItems.map((it) => [it.id, it]));
    const inputPhotoById = new Map(
      (Array.isArray(photos) ? photos : []).map((ph, idx) => [ph?.id || `photo-${idx + 1}`, ph])
    );
    const loadedPhotos = [];
    const validPhotoIdSet = new Set();
    for (let i = 0; i < content.length; i++) {
      if (content[i].type === 'image') {
        const prevText = content[i - 1]?.text || '';
        const match = prevText.match(/SITE PHOTO \[([^\]]+)\]/);
        const pid = match ? match[1] : `photo-${loadedPhotos.length + 1}`;
        const rawPhoto = inputPhotoById.get(pid) || {};
        const filename = rawPhoto.filename
          || (rawPhoto.url ? path.basename(decodeURIComponent(rawPhoto.url)) : '')
          || rawPhoto.title
          || pid;
        validPhotoIdSet.add(pid);
        loadedPhotos.push({
          id: pid,
          title: rawPhoto.title || pid,
          filename,
          labelBlock: content[i - 1],
          imageBlock: content[i],
        });
      }
    }

    const rawResults = Array.isArray(result.results) ? result.results : [];
    const resultsById = new Map(rawResults.map((r) => [r.itemId, r]));

    // Prioritize Stage-1 matched photos first (highest match score first), then remaining
    // photos in original order. Split >DECISION_PHOTO_BUDGET Stage-1 matches into consecutive
    // batches of DECISION_PHOTO_BUDGET so no matched photo is ever dropped.
    const photoPlan = prioritizePhotosForDecision(loadedPhotos, rawResults, {
      budget: DECISION_PHOTO_BUDGET,
      allowBatching: true,
    });
    const sentPhotoNames = photoPlan.sentPhotos.map((p) => `${p.id}(${p.filename})`);
    const deferredPhotoNames = photoPlan.deferredPhotos.map((p) => `${p.id}(${p.filename})`);
    if (loadedPhotos.length > 0) {
      console.log(
        `[gemini-checklist] Decision-1 photo plan: ${photoPlan.batches.length} batch(es) (budget=${photoPlan.budget}), stage1Matched=${photoPlan.stage1MatchedIds.length}, sent=${sentPhotoNames.length} [${sentPhotoNames.join(', ')}], deferred=${deferredPhotoNames.length}${deferredPhotoNames.length ? ` [${deferredPhotoNames.join(', ')}]` : ''}`
      );
    }

    let calibrationModel = GEMINI_AUDIO_MODEL;
    let calibrationUsage = null;
    let decisionAnswers = {};
    const radioKeyMaps = new Map(); // itemId -> Map(optionLabel -> optKey)
    const imageItems = fillableItems.filter((it) => it.type === 'Image');

    try {
      const hasTranscript = transcript.trim().length > 0;
      const hasPhotos = photoPlan.sentPhotos.length > 0;
      const batch0Photos = photoPlan.batches[0] || [];

      const buildDecisionInput = (batchPhotos) => {
        const inp = [];
        const batchManifest = [];
        for (const lp of batchPhotos) {
          if (lp.labelBlock) inp.push(lp.labelBlock);
          inp.push(lp.imageBlock);
          batchManifest.push(`- Photo ID "${lp.id}": label="${lp.title || lp.id}"`);
        }
        inp.push({
          type: 'text',
          text: `AVAILABLE SITE PHOTOS:\n${batchManifest.length ? batchManifest.join('\n') : '(No photos attached)'}\n\nSITE-VISIT TRANSCRIPT:\n${transcript.trim() || '(No transcript provided)'}\n`,
        });
        return inp;
      };

      const questions = {};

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
        } else if (item.type === 'Image' && batch0Photos.length > 0) {
          for (const lp of batch0Photos) {
            questions[`img__${item.id}__${lp.id}`] = {
              type: 'noul',
              instructions: `Does SITE PHOTO [${lp.id}] clearly depict what is requested for checklist image slot "${item.title}"${item.description ? ` (${item.description})` : ''}?`,
            };
          }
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

      let totalQuestionsCalibrated = 0;
      if (Object.keys(questions).length > 0) {
        const decRes = await callGeminiDecisions({
          input: buildDecisionInput(batch0Photos),
          questions,
        });
        decisionAnswers = { ...(decRes?.answers || {}) };
        calibrationModel = GEMINI_DECISION_MODEL;
        calibrationUsage = decRes?.usage || null;
        totalQuestionsCalibrated += Object.keys(questions).length;
      }

      // Consecutive Decision-1 batches for overflow Stage-1 matched photos (>DECISION_PHOTO_BUDGET)
      for (let b = 1; b < photoPlan.batches.length; b++) {
        const batchPhotos = photoPlan.batches[b];
        const batchQuestions = {};
        for (const item of imageItems) {
          for (const lp of batchPhotos) {
            batchQuestions[`img__${item.id}__${lp.id}`] = {
              type: 'noul',
              instructions: `Does SITE PHOTO [${lp.id}] clearly depict what is requested for checklist image slot "${item.title}"${item.description ? ` (${item.description})` : ''}?`,
            };
          }
        }
        if (Object.keys(batchQuestions).length > 0) {
          const batchRes = await callGeminiDecisions({
            input: buildDecisionInput(batchPhotos),
            questions: batchQuestions,
          });
          Object.assign(decisionAnswers, batchRes?.answers || {});
          calibrationModel = GEMINI_DECISION_MODEL;
          totalQuestionsCalibrated += Object.keys(batchQuestions).length;
        }
      }

      if (totalQuestionsCalibrated > 0) {
        console.log(
          `[gemini-checklist] Calibrated ${totalQuestionsCalibrated} questions across ${Math.max(1, photoPlan.batches.length)} batch(es) via ${GEMINI_DECISION_MODEL} (output_tokens=${calibrationUsage?.total_output_tokens ?? 0})`
        );
      }
    } catch (decErr) {
      console.warn(`[gemini-checklist] Decisions API calibration skipped: ${decErr.message}`);
    }

    // Stage 3: Combine calibrated probabilities with deterministic local quote verification & grounding checks
    const parsedTranscriptSegments = parseTranscriptSegments(body.transcriptSegments || transcript);
    const mismatchConfidenceCapPct = Math.round(QUOTE_MISMATCH_CONFIDENCE_CAP * 100);
    const notFoundConfidenceCapPct = Math.round(QUOTE_NOT_FOUND_CONFIDENCE_CAP * 100);

    const calibratedResults = rawResults.map((r) => {
      const item = itemMetaById.get(r.itemId);
      const fallbackPct = r.status === 'missing' ? 0 : normalizeConfidencePct(r.confidence, 75);

      // Deterministic check 1: valid photo IDs
      const rawMatchedIds = Array.isArray(r.matchedPhotoIds) ? r.matchedPhotoIds : [];
      const validMatchedPhotoIds = rawMatchedIds.filter((pid) => validPhotoIdSet.has(pid));
      const photoIdsValid = rawMatchedIds.length === validMatchedPhotoIds.length;

      // Deterministic check 2: local sliding-window quote verification (score >= 0.80, numbers, negations)
      const rawQuote = String(r.evidenceQuote || r.spokenReason || '').trim();
      const expectsTranscriptQuote = r.source === 'transcript' || r.source === 'both';
      const shouldVerifyQuote =
        r.status !== 'missing' && (expectsTranscriptQuote || rawQuote.length > 0);

      let quoteVerification = null;
      if (shouldVerifyQuote) {
        quoteVerification = verifyQuote(rawQuote, parsedTranscriptSegments, {
          segmentHint: r.segmentId || r.segmentHint || null,
        });

        // Additionally: if the item's VALUE contains a number, verify that number appears in the matched window
        if (quoteVerification.verified && r.status !== 'contradiction') {
          const itemValue = item?.type === 'Checkbox' ? r.values : r.value;
          const valueCheck = checkValueNumbersInWindow(itemValue, quoteVerification.matchedText);
          if (!valueCheck.ok) {
            quoteVerification = {
              ...quoteVerification,
              verified: false,
              reason: 'number_mismatch',
              details: valueCheck.details,
            };
          }
        }
      }

      // Deterministic check 3: option schema validity
      let optionValid = true;
      if (item?.type === 'Radio' && r.value) {
        optionValid = Array.isArray(item.options) ? item.options.includes(r.value) : true;
      } else if (item?.type === 'Checkbox' && Array.isArray(r.values) && r.values.length > 0) {
        optionValid = Array.isArray(item.options) ? r.values.every((v) => item.options.includes(v)) : true;
      }

      let calibratedPct = fallbackPct;
      let usedDecisionApi = false;
      let contradictionProb = null;
      let probabilities = null;
      const notes = [];

      if (item && calibrationModel === GEMINI_DECISION_MODEL) {
        if (item.type === 'Radio') {
          const radAns = decisionAnswers[`radio__${item.id}`];
          const conAns = decisionAnswers[`contra__${item.id}`];
          if (conAns && conAns.type === 'noul') {
            contradictionProb = Number(clamp01(conAns.noul, 0).toFixed(3));
          }
          if (radAns && radAns.type === 'choice' && radAns.probabilities) {
            usedDecisionApi = true;
            const optMap = radioKeyMaps.get(item.id) || new Map();
            const readableProbs = {};
            for (const [label, key] of optMap.entries()) {
              readableProbs[label] = Number(clamp01(radAns.probabilities[key], 0).toFixed(3));
            }
            readableProbs['Missing / Unclear'] = Number(clamp01(radAns.probabilities.missing_or_unclear, 0).toFixed(3));
            probabilities = readableProbs;

            const chosenKey = optMap.get(r.value);
            const missingProb = clamp01(radAns.probabilities.missing_or_unclear, 0);

            if (r.status === 'missing') {
              calibratedPct = 0;
            } else if (r.status === 'contradiction') {
              const photoKey = optMap.get(r.photoValue || r.recommendedValue || r.value);
              const photoProb = photoKey ? clamp01(radAns.probabilities[photoKey], radAns.confidence) : radAns.confidence;
              // Confidence in the contradiction resolution = calibrated photo ground-truth probability blended with contradiction signal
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
            usedDecisionApi = true;
            probabilities = optProbs;
            if (r.status === 'missing') {
              calibratedPct = 0;
            } else {
              const avg = confScores.reduce((a, b) => a + b, 0) / confScores.length;
              calibratedPct = Math.round(clamp01(avg, 0.5) * 100);
            }
          }
        } else if (item.type === 'Image' && photoPlan.sentPhotos.length > 0) {
          const photoProbs = {};
          const matchedScores = [];
          for (const lp of photoPlan.sentPhotos) {
            const ans = decisionAnswers[`img__${item.id}__${lp.id}`];
            if (ans && ans.type === 'noul') {
              const pMatch = clamp01(ans.noul, 0);
              photoProbs[lp.id] = Number(pMatch.toFixed(3));
              if (validMatchedPhotoIds.includes(lp.id)) {
                matchedScores.push(pMatch);
              }
            }
          }
          if (Object.keys(photoProbs).length > 0) {
            usedDecisionApi = true;
            probabilities = photoProbs;
            if (r.status === 'missing' || validMatchedPhotoIds.length === 0) {
              calibratedPct = 0;
            } else {
              const bestMatchProb = Math.max(...matchedScores, 0);
              calibratedPct = Math.round(clamp01(bestMatchProb, 0.5) * 100);
            }
          }
        } else if (item.type === 'Freetext') {
          const txtAns = decisionAnswers[`txt__${item.id}`];
          if (txtAns && txtAns.type === 'score') {
            usedDecisionApi = true;
            probabilities = txtAns.probabilities || null;
            if (r.status === 'missing' || !String(r.value || '').trim()) {
              calibratedPct = 0;
            } else {
              // Convert 0..3 expected grounding level into calibrated percentage
              const normScore = clamp01((Number(txtAns.score) || 0) / 3, 0.5);
              calibratedPct = Math.round(normScore * 100);
            }
          }
        }
      }

      // Deterministic guardrails (apply local quote verification outcome)
      let finalStatus = r.status;
      let finalEvidenceQuote = r.evidenceQuote || '';

      if (r.status !== 'missing') {
        if (quoteVerification && !quoteVerification.verified) {
          if (
            quoteVerification.reason === 'number_mismatch' ||
            quoteVerification.reason === 'negation_mismatch'
          ) {
            calibratedPct = Math.min(calibratedPct, mismatchConfidenceCapPct);
            if (finalStatus !== 'contradiction') {
              finalStatus = 'needs_human';
            }
            notes.push(quoteVerification.details);
            // Always keep the original transcript text as evidence, never the model's altered quote
            if (quoteVerification.matchedText) {
              finalEvidenceQuote = quoteVerification.matchedText;
            }
          } else if (quoteVerification.reason === 'not_found') {
            calibratedPct = Math.min(calibratedPct, notFoundConfidenceCapPct);
            if (finalStatus !== 'contradiction') {
              finalStatus = 'needs_human';
            }
            notes.push('quote not found in transcript');
          }
        }
        if (!optionValid) {
          calibratedPct = Math.min(calibratedPct, 50);
          notes.push('Value outside allowed options');
        }
        if (!photoIdsValid) {
          calibratedPct = Math.min(calibratedPct, 70);
          notes.push('Filtered invalid photo reference');
        }
      }

      return {
        ...r,
        status: finalStatus,
        evidenceQuote: finalEvidenceQuote,
        matchedPhotoIds: validMatchedPhotoIds,
        confidence: calibratedPct,
        calibrated: usedDecisionApi,
        calibrationMethod: usedDecisionApi ? `${GEMINI_DECISION_MODEL} + grounding` : `${GEMINI_AUDIO_MODEL} + grounding`,
        contradictionProb,
        probabilities,
        evidence: {
          quote: finalEvidenceQuote,
          matchedSegmentId: quoteVerification?.matchedSegmentId ?? null,
          photoIds: validMatchedPhotoIds,
          verification: quoteVerification,
        },
        groundingChecks: {
          quoteGrounded: quoteVerification ? quoteVerification.verified : null,
          quoteOverlap: quoteVerification ? quoteVerification.score : null,
          quoteReason: quoteVerification ? quoteVerification.reason : null,
          quoteDetails: quoteVerification ? quoteVerification.details : null,
          photoIdsValid,
          optionValid,
          notes,
        },
      };
    });

    console.log(`[gemini-checklist] Deduced & calibrated ${calibratedResults.length} items successfully`);
    return sendJson(res, 200, {
      ok: true,
      templateType: officialChecklist.type,
      model: GEMINI_AUDIO_MODEL,
      calibrationModel,
      calibrationUsage,
      summary: result.summary,
      domains,
      relevantBlockIds,
      removedBlocks,
      relevantSegmentIds,
      warnings: photoPlan.warnings,
      photoPriority: {
        budget: photoPlan.budget,
        batchCount: photoPlan.batches.length,
        sentPhotoIds: photoPlan.sentPhotos.map((p) => p.id),
        deferredPhotoIds: photoPlan.deferredPhotos.map((p) => p.id),
      },
      results: calibratedResults,
    });
  } catch (err) {
    console.error('[gemini-checklist] Error:', err.message);
    return sendJson(res, 500, { ok: false, error: err.message });
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

function resolveStaticPath(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0].split('#')[0]);

  if (clean === '/' || clean === '/phone' || clean === '/phone/' || clean === '/appraisal' || clean === '/appraisal/') {
    return path.join(APP_DIR, 'index.html');
  }

  if (clean === '/desktop' || clean === '/desktop/' || clean.startsWith('/desktop/')) {
    return path.join(APP_DIR, 'desktop.html');
  }

  if (
    clean === '/checklist' ||
    clean === '/checklist/' ||
    clean.startsWith('/checklist/') ||
    clean === '/checkpoint' ||
    clean === '/checkpoint/'
  ) {
    return path.join(APP_DIR, 'checklist.html');
  }

  if (clean.startsWith('/assets/photos/')) {
    const rel = clean.slice('/assets/photos/'.length).replace(/^\/+/, '');
    const resolved = path.resolve(IMAGES_DIR, rel);
    if (resolved.startsWith(path.resolve(IMAGES_DIR))) return resolved;
    return null;
  }

  if (clean.startsWith('/assets/cellars/')) {
    const rel = clean.slice('/assets/cellars/'.length).replace(/^\/+/, '');
    const resolved = path.resolve(CELLARS_DIR, rel);
    if (resolved.startsWith(path.resolve(CELLARS_DIR))) return resolved;
    return null;
  }

  if (clean.startsWith('/assets/rooftops/')) {
    const rel = clean.slice('/assets/rooftops/'.length).replace(/^\/+/, '');
    const resolved = path.resolve(ROOFTOPS_DIR, rel);
    if (resolved.startsWith(path.resolve(ROOFTOPS_DIR))) return resolved;
    return null;
  }

  if (clean.startsWith('/assets/benchmark-photos/')) {
    const rel = clean.slice('/assets/benchmark-photos/'.length).replace(/^\/+/, '');
    const resolved = path.resolve(BENCHMARK_IMAGES_DIR, rel);
    if (resolved.startsWith(path.resolve(BENCHMARK_IMAGES_DIR))) return resolved;
    return null;
  }

  if (clean.startsWith('/assets/data/')) {
    const rel = clean.slice('/assets/data/'.length).replace(/^\/+/, '');
    const resolved = path.resolve(DATA_DIR, rel);
    if (resolved.startsWith(path.resolve(DATA_DIR))) return resolved;
    return null;
  }

  if (clean.startsWith('/synced-media/')) {
    const rel = clean.slice('/synced-media/'.length).replace(/^\/+/, '');
    const resolved = path.resolve(SYNC_MEDIA_DIR, rel);
    if (resolved.startsWith(path.resolve(SYNC_MEDIA_DIR))) return resolved;
    return null;
  }

  if (clean.startsWith('/placement-assets/')) {
    const rel = clean.slice('/placement-assets/'.length).replace(/^\/+/, '');
    const resolved = path.resolve(PLACEMENT_OUT_DIR, rel);
    if (resolved.startsWith(path.resolve(PLACEMENT_OUT_DIR))) return resolved;
    return null;
  }

  const rel = clean.replace(/^\/+/, '');
  const candidate = path.resolve(APP_DIR, rel);
  if (candidate.startsWith(path.resolve(APP_DIR)) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    return candidate;
  }

  return path.join(APP_DIR, 'index.html');
}

// ============================================================
// Minimal RFC 6455 WebSocket Server Framing (Zero Dependencies)
// ============================================================
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeWsFrame(payload, opcode = 0x1) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
  const len = data.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, data]);
}

function createBrowserWsConnection(req, socket, head) {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return null;
  }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '',
      '',
    ].join('\r\n')
  );

  let buffer = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
  let closed = false;
  let fragOpcode = null;
  let fragChunks = [];

  const listeners = { text: [], binary: [], close: [] };

  const client = {
    on(event, fn) {
      if (listeners[event]) listeners[event].push(fn);
    },
    sendJson(obj) {
      if (closed || socket.destroyed) return;
      socket.write(encodeWsFrame(JSON.stringify(obj), 0x1));
    },
    close(code = 1000, reason = '') {
      if (closed) return;
      closed = true;
      try {
        const reasonBuf = Buffer.from(reason, 'utf8');
        const payload = Buffer.alloc(2 + reasonBuf.length);
        payload.writeUInt16BE(code, 0);
        reasonBuf.copy(payload, 2);
        socket.write(encodeWsFrame(payload, 0x8));
      } catch {
        // ignore write errors during close
      }
      socket.end();
      listeners.close.forEach((fn) => fn());
    },
  };

  function processBuffer() {
    while (buffer.length >= 2) {
      const byte0 = buffer[0];
      const byte1 = buffer[1];
      const fin = (byte0 & 0x80) !== 0;
      const opcode = byte0 & 0x0f;
      const masked = (byte1 & 0x80) !== 0;
      let payloadLen = byte1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buffer.length < 4) return;
        payloadLen = buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buffer.length < 10) return;
        payloadLen = Number(buffer.readBigUInt64BE(2));
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (buffer.length < offset + maskLen + payloadLen) return;

      let payload = buffer.subarray(offset + maskLen, offset + maskLen + payloadLen);
      if (masked) {
        const mask = buffer.subarray(offset, offset + 4);
        const unmasked = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i++) {
          unmasked[i] = payload[i] ^ mask[i & 3];
        }
        payload = unmasked;
      } else {
        payload = Buffer.from(payload);
      }

      buffer = buffer.subarray(offset + maskLen + payloadLen);

      if (opcode === 0x8) {
        // Close
        client.close();
        return;
      }
      if (opcode === 0x9) {
        // Ping -> Pong
        if (!closed && !socket.destroyed) {
          socket.write(encodeWsFrame(payload, 0xA));
        }
        continue;
      }
      if (opcode === 0xA) {
        // Pong
        continue;
      }

      if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          if (opcode === 0x1) {
            const text = payload.toString('utf8');
            listeners.text.forEach((fn) => fn(text));
          } else {
            listeners.binary.forEach((fn) => fn(payload));
          }
        } else {
          fragOpcode = opcode;
          fragChunks = [payload];
        }
      } else if (opcode === 0x0 && fragOpcode !== null) {
        fragChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(fragChunks);
          const op = fragOpcode;
          fragOpcode = null;
          fragChunks = [];
          if (op === 0x1) {
            const text = full.toString('utf8');
            listeners.text.forEach((fn) => fn(text));
          } else {
            listeners.binary.forEach((fn) => fn(full));
          }
        }
      }
    }
  }

  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    processBuffer();
  });

  socket.on('close', () => {
    if (!closed) {
      closed = true;
      listeners.close.forEach((fn) => fn());
    }
  });

  socket.on('error', () => {
    if (!closed) {
      closed = true;
      listeners.close.forEach((fn) => fn());
    }
  });

  if (buffer.length > 0) processBuffer();
  return client;
}

// ============================================================
// Gradium STT WebSocket Proxy Handler
// ============================================================
function handleGradiumProxy(req, socket, head) {
  const client = createBrowserWsConnection(req, socket, head);
  if (!client) return;

  const apiKey = getGradiumApiKey();
  if (!apiKey) {
    client.sendJson({
      type: 'error',
      message: 'Gradium API key not found in .env (expected GRADIUM_API_KEY or GRADIM_API_KEY).',
    });
    client.close(1011, 'Missing API key');
    return;
  }

  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const language = parsedUrl.searchParams.get('language') || 'en,de';
  const region = (parsedUrl.searchParams.get('region') || GRADIUM_REGION).toLowerCase();
  const upstreamUrl = `wss://${region === 'us' ? 'us' : 'eu'}.api.gradium.ai/api/speech/asr`;

  console.log(`[gradium-proxy] Opening session -> ${upstreamUrl} (lang=${language})`);

  let upstream = null;
  let upstreamReady = false;
  let pendingAudioFrames = [];

  try {
    upstream = new WebSocket(upstreamUrl, {
      headers: { 'x-api-key': apiKey },
    });
  } catch (err) {
    client.sendJson({ type: 'error', message: `Failed to initialize upstream WebSocket: ${err.message}` });
    client.close(1011, 'Upstream init error');
    return;
  }

  upstream.addEventListener('open', () => {
    const setupMsg = {
      type: 'setup',
      model_name: 'default',
      input_format: 'pcm',
      json_config: {
        language,
      },
    };
    upstream.send(JSON.stringify(setupMsg));
  });

  upstream.addEventListener('message', (ev) => {
    let msg;
    try {
      msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8'));
    } catch {
      return;
    }

    if (msg.type === 'ready') {
      upstreamReady = true;
      console.log(
        `[gradium-proxy] Ready (${msg.residency || region}, rate=${msg.sample_rate}, frame=${msg.frame_size})`
      );
      client.sendJson(msg);
      // Flush any audio buffered while handshake was completing
      for (const b64 of pendingAudioFrames) {
        if (upstream.readyState === WebSocket.OPEN) {
          upstream.send(JSON.stringify({ type: 'audio', audio: b64 }));
        }
      }
      pendingAudioFrames = [];
      return;
    }

    client.sendJson(msg);
  });

  upstream.addEventListener('error', (err) => {
    console.error('[gradium-proxy] Upstream error:', err?.message || err?.type || err);
    client.sendJson({
      type: 'error',
      message: 'Gradium WebSocket connection error. Check network access and API key.',
    });
  });

  upstream.addEventListener('close', (ev) => {
    console.log(`[gradium-proxy] Upstream closed (code=${ev.code})`);
    client.sendJson({ type: 'upstream_closed', code: ev.code, reason: ev.reason || '' });
    client.close(1000, 'Upstream closed');
  });

  // Binary frames from browser = raw Int16 24 kHz mono PCM
  client.on('binary', (pcmBuf) => {
    const b64 = pcmBuf.toString('base64');
    if (upstreamReady && upstream.readyState === WebSocket.OPEN) {
      upstream.send(JSON.stringify({ type: 'audio', audio: b64 }));
    } else if (pendingAudioFrames.length < 40) {
      pendingAudioFrames.push(b64);
    }
  });

  // JSON control frames from browser
  client.on('text', (raw) => {
    try {
      const msg = JSON.parse(raw);
      if (msg.type === 'end_of_stream' && upstream && upstream.readyState === WebSocket.OPEN) {
        upstream.send(JSON.stringify({ type: 'end_of_stream' }));
      } else if (msg.type === 'audio' && msg.audio && upstreamReady && upstream.readyState === WebSocket.OPEN) {
        upstream.send(JSON.stringify({ type: 'audio', audio: msg.audio }));
      }
    } catch {
      // ignore malformed JSON
    }
  });

  client.on('close', () => {
    if (upstream && (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING)) {
      try {
        if (upstream.readyState === WebSocket.OPEN) {
          upstream.send(JSON.stringify({ type: 'end_of_stream' }));
        }
        upstream.close();
      } catch {
        // ignore
      }
    }
  });
}

// ============================================================
// Local Phone -> Desktop Appraisal Sync Store & SSE Hub
// ============================================================
const syncedAppraisals = new Map();
const sseClients = new Set();
let httpsActive = false;

function sanitizeSlug(raw, fallback = 'item') {
  const clean = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return clean || fallback;
}

function loadSyncedAppraisalsFromDisk() {
  try {
    if (!fs.existsSync(SYNC_INDEX_PATH)) return;
    const parsed = JSON.parse(fs.readFileSync(SYNC_INDEX_PATH, 'utf8'));
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.appraisals) ? parsed.appraisals : [];
    for (const item of list) {
      if (item && typeof item.id === 'string' && item.id) {
        syncedAppraisals.set(item.id, item);
      }
    }
  } catch (err) {
    console.warn('[sync] Could not load synced_appraisals/index.json:', err.message);
  }
}

function persistSyncedAppraisalsToDisk() {
  fs.mkdirSync(SYNC_DIR, { recursive: true });
  const list = listSyncedAppraisals();
  const tmpPath = `${SYNC_INDEX_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify({ appraisals: list }, null, 2), 'utf8');
  fs.renameSync(tmpPath, SYNC_INDEX_PATH);
}

function listSyncedAppraisals() {
  return Array.from(syncedAppraisals.values()).sort((a, b) => {
    const ta = Date.parse(a.updatedAt || a.createdAt || '') || 0;
    const tb = Date.parse(b.updatedAt || b.createdAt || '') || 0;
    return tb - ta;
  });
}

function saveDataUrlMediaToDisk(appraisalId, mediaId, dataUrl) {
  const match = String(dataUrl || '').match(/^data:(image\/(jpeg|jpg|png|webp));base64,(.+)$/i);
  if (!match) return null;
  const rawExt = match[2].toLowerCase();
  const ext = rawExt === 'jpeg' ? 'jpg' : rawExt;
  const b64 = match[3];
  const buf = Buffer.from(b64, 'base64');
  if (buf.length === 0) return null;

  const safeAppraisal = sanitizeSlug(appraisalId, 'session');
  const safeMedia = sanitizeSlug(mediaId, `photo-${Date.now()}`);
  const folder = path.join(SYNC_MEDIA_DIR, safeAppraisal);
  fs.mkdirSync(folder, { recursive: true });
  const filename = `${safeMedia}.${ext}`;
  fs.writeFileSync(path.join(folder, filename), buf);
  return `/synced-media/${encodeURIComponent(safeAppraisal)}/${encodeURIComponent(filename)}`;
}

function upsertSyncedAppraisal(body) {
  const nowIso = new Date().toISOString();
  const id = sanitizeSlug(body?.id || `phone-${Date.now()}`, `phone-${Date.now()}`);
  const existing = syncedAppraisals.get(id);

  const rawSegments = Array.isArray(body?.segments) ? body.segments : [];
  const segments = rawSegments
    .map((s, idx) => ({
      id: String(s?.id || `seg-${idx + 1}`),
      timeSeconds: Math.max(0, Math.round(Number(s?.timeSeconds) || 0)),
      speaker: String(s?.speaker || 'Appraiser').trim() || 'Appraiser',
      role: String(s?.role || 'Appraiser').trim() || 'Appraiser',
      text: String(s?.text || '').trim(),
      status: String(s?.status || 'provisional'),
      confidence: typeof s?.confidence === 'number' ? clamp01(s.confidence, 0.75) : null,
      needsReview: Boolean(s?.needsReview),
      reviewed: Boolean(s?.reviewed),
      reason: s?.reason ? String(s.reason) : '',
      calibrationSource: s?.calibrationSource ? String(s.calibrationSource) : '',
    }))
    .filter((s) => s.text.length > 0);

  const rawMedia = Array.isArray(body?.media) ? body.media : [];
  const media = rawMedia
    .map((m, idx) => {
      const mid = sanitizeSlug(m?.id || `med-${idx + 1}`, `med-${idx + 1}`);
      let url = String(m?.url || '').trim();
      if (url.startsWith('data:image/')) {
        const saved = saveDataUrlMediaToDisk(id, mid, url);
        if (saved) url = saved;
      } else if (m?.dataUrl && String(m.dataUrl).startsWith('data:image/')) {
        const saved = saveDataUrlMediaToDisk(id, mid, m.dataUrl);
        if (saved) url = saved;
      }
      return {
        id: mid,
        type: m?.type === 'video' ? 'video' : 'photo',
        url,
        timeSeconds: Math.max(0, Math.round(Number(m?.timeSeconds) || 0)),
        durationSec: m?.durationSec != null ? Number(m.durationSec) : null,
        tag: String(m?.tag || '').trim(),
      };
    })
    .filter((m) => m.url && !m.url.startsWith('blob:'));

  const brief =
    body?.brief && typeof body.brief === 'object'
      ? {
          task: String(body.brief.task || '').trim(),
          ownerName: String(body.brief.ownerName || '').trim(),
          address: String(body.brief.address || '').trim(),
          transcript: String(body.brief.transcript || '').trim(),
          hasVoiceAnchor: Boolean(body.brief.hasVoiceAnchor),
        }
      : existing?.brief || null;

  const siteName =
    String(body?.siteName || body?.meetingName || brief?.address || existing?.siteName || 'Field Site Appraisal').trim();
  const ownerName =
    String(body?.ownerName || brief?.ownerName || existing?.ownerName || '').trim();
  const address =
    String(body?.address || brief?.address || siteName || existing?.address || '').trim();

  const homeownerEmail = String(body?.homeownerEmail || existing?.homeownerEmail || '').trim();
  const sentEmails = Array.isArray(body?.sentEmails)
    ? body.sentEmails
    : Array.isArray(existing?.sentEmails)
      ? existing.sentEmails
      : [];

  const record = {
    id,
    source: 'phone',
    siteName,
    ownerName,
    homeownerEmail,
    address,
    task: String(body?.task || brief?.task || existing?.task || '').trim(),
    consultant: String(body?.consultant || existing?.consultant || 'Lukas Meyer').trim(),
    durationSeconds: Math.max(0, Math.round(Number(body?.durationSeconds ?? existing?.durationSeconds ?? 0))),
    createdAt: existing?.createdAt || body?.createdAt || nowIso,
    updatedAt: nowIso,
    syncStage: String(body?.syncStage || (body?.verifiedByGemini ? 'verified' : 'stopped')),
    verifiedByGemini: Boolean(body?.verifiedByGemini),
    verificationNote: String(body?.verificationNote || existing?.verificationNote || '').trim(),
    brief,
    segments,
    media,
    sentEmails,
  };

  syncedAppraisals.set(id, record);
  persistSyncedAppraisalsToDisk();
  const clientsNotified = broadcastSseEvent('appraisal_upsert', { appraisal: record });
  console.log(
    `[sync] Upserted ${id} ("${record.siteName}", stage=${record.syncStage}, turns=${record.segments.length}, media=${record.media.length}) -> ${clientsNotified} desktop client(s)`
  );
  return { appraisal: record, clientsNotified };
}

function deleteSyncedAppraisal(id) {
  const safeId = sanitizeSlug(id, '');
  if (!safeId || !syncedAppraisals.has(safeId)) return false;
  syncedAppraisals.delete(safeId);
  persistSyncedAppraisalsToDisk();
  try {
    fs.rmSync(path.join(SYNC_MEDIA_DIR, safeId), { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
  broadcastSseEvent('appraisal_delete', { id: safeId });
  return true;
}

function broadcastSseEvent(eventName, data) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  let delivered = 0;
  for (const client of Array.from(sseClients)) {
    try {
      client.res.write(payload);
      delivered += 1;
    } catch {
      clearInterval(client.heartbeat);
      sseClients.delete(client);
    }
  }
  return delivered;
}

function buildLocalNetworkInfo() {
  const lanIps = getLanIpv4Addresses();
  const primaryLanIp = lanIps[0]?.address || '127.0.0.1';
  const hasLocalCa = fs.existsSync(TLS_CA_PATH);
  const phoneUrl = httpsActive
    ? `https://${primaryLanIp}:${HTTPS_PORT}/phone`
    : `http://${primaryLanIp}:${PORT}/phone`;
  const desktopUrl = `http://localhost:${PORT}/desktop`;
  const caDownloadUrl = hasLocalCa ? `http://${primaryLanIp}:${PORT}/api/local-ca.crt` : null;
  return {
    ok: true,
    httpPort: PORT,
    httpsPort: httpsActive ? HTTPS_PORT : null,
    httpsEnabled: httpsActive,
    hasLocalCa,
    lanIps,
    primaryLanIp,
    phoneUrl,
    desktopUrl,
    caDownloadUrl,
    syncedCount: syncedAppraisals.size,
  };
}

function handleSseStream(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    'Access-Control-Allow-Origin': '*',
  });

  res.write(': connected\n\n');
  res.write(`event: hello\ndata: ${JSON.stringify(buildLocalNetworkInfo())}\n\n`);

  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(heartbeat);
      sseClients.delete(client);
    }
  }, 25000);

  const client = { res, heartbeat };
  sseClients.add(client);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseClients.delete(client);
  });
}

async function handleSyncAppraisalPost(req, res) {
  try {
    const body = await readJsonBody(req, 40 * 1024 * 1024);
    const { appraisal, clientsNotified } = upsertSyncedAppraisal(body);
    return sendJson(res, 200, { ok: true, appraisal, clientsNotified });
  } catch (err) {
    console.error('[sync] Failed to save appraisal:', err.message);
    return sendJson(res, 400, { ok: false, error: err.message });
  }
}

loadSyncedAppraisalsFromDisk();

function isValidEmailAddress(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || '').trim());
}

function detectDraftLanguage({ language = 'auto', segments = [], task = '', address = '' }) {
  const reqLang = String(language || 'auto').toLowerCase();
  if (reqLang.startsWith('de')) return 'de';
  if (reqLang.startsWith('en')) return 'en';

  const combined = [
    task,
    address,
    ...segments.slice(0, 20).map((s) => String(s?.text || '')),
  ].join(' ');
  const germanHits = (
    combined.match(/\b(und|der|die|das|wir|haben|wärmepumpe|heizung|dach|zähler|angebot|photovoltaik|haus|keller|strom|bitte|danke|herr|frau)\b/gi) || []
  ).length;
  return germanHits >= 3 ? 'de' : 'en';
}

function buildFallbackEmailDraft({
  ownerName = '',
  siteName = '',
  address = '',
  task = '',
  consultant = 'Lukas Meyer',
  segments = [],
  media = [],
  checklistSummary = [],
  suggestions = [],
  attachments = [],
  language = 'en',
}) {
  const lang = language === 'de' ? 'de' : 'en';
  const loc = address || siteName || (lang === 'de' ? 'Ihrer Immobilie' : 'your property');
  const topic = task || (lang === 'de' ? 'Vor-Ort-Begehung' : 'on-site appraisal');

  const highlights = [];
  if (Array.isArray(checklistSummary) && checklistSummary.length > 0) {
    for (const row of checklistSummary.slice(0, 4)) {
      if (row?.title && row?.value) {
        highlights.push(`${row.title}: ${row.value}`);
      }
    }
  }
  if (highlights.length === 0 && Array.isArray(segments) && segments.length > 0) {
    const ownerLines = segments
      .filter((s) => String(s?.text || '').trim().length > 18)
      .slice(0, 3)
      .map((s) => String(s.text).trim());
    for (const line of ownerLines) {
      highlights.push(line.length > 140 ? `${line.slice(0, 137)}…` : line);
    }
  }

  const hasOptions = Array.isArray(suggestions) && suggestions.length > 0;
  const hasVisuals = Array.isArray(attachments) && attachments.length > 0;

  if (lang === 'de') {
    const greeting = ownerName ? `Guten Tag ${ownerName},` : 'Guten Tag,';
    const subject = `Zusammenfassung Ihres Vor-Ort-Termins – ${loc}`;
    const bulletBlock =
      highlights.length > 0
        ? `Die wichtigsten Eckpunkte aus unserem Gespräch:\n${highlights.map((h) => `- ${h}`).join('\n')}`
        : '';
    const belowNote =
      hasOptions && hasVisuals
        ? 'Unten finden Sie die passenden Systemoptionen im Vergleich sowie erste Visualisierungen und technische Grundrisse für Ihr Gebäude.'
        : hasOptions
          ? 'Unten finden Sie die passenden Systemoptionen im Überblick.'
          : hasVisuals
            ? 'Unten finden Sie die zugehörigen Fotos und Visualisierungen aus unserem Termin.'
            : '';
    const body = [
      greeting,
      '',
      `vielen Dank für das freundliche Gespräch und den gemeinsamen Vor-Ort-Termin (${topic}) in ${loc}.`,
      bulletBlock,
      belowNote,
      'Geben Sie mir gerne kurz Rückmeldung, welche Lösung Ihnen am meisten zusagt oder ob noch Fragen offen sind. Auf dieser Grundlage erstelle ich Ihnen anschließend Ihr verbindliches Angebot.',
      '',
      'Mit freundlichen Grüßen',
      consultant || 'Ihr Beratungsteam',
    ]
      .filter((line, idx, arr) => Boolean(line) || (idx > 0 && arr[idx - 1] !== ''))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return {
      subject,
      body,
      keyTakeaways: highlights,
      nextSteps: [
        'Rückmeldung zur bevorzugten Option',
        'Erstellung Ihres individuellen Angebots',
      ],
      language: 'de',
    };
  }

  const greeting = ownerName ? `Dear ${ownerName},` : 'Hello,';
  const subject = `Summary of your on-site appraisal – ${loc}`;
  const bulletBlock =
    highlights.length > 0
      ? `Key points from our visit:\n${highlights.map((h) => `- ${h}`).join('\n')}`
      : '';
  const belowNote =
    hasOptions && hasVisuals
      ? 'Below you will find a comparison of the recommended system options along with visual previews and technical layouts for your home.'
      : hasOptions
        ? 'Below you will find a comparison of the recommended system options for your home.'
        : hasVisuals
          ? 'Below you will find the visual previews from our visit.'
          : '';
  const body = [
    greeting,
    '',
    `Thank you for welcoming me today for the ${topic} at ${loc}.`,
    bulletBlock,
    belowNote,
    'Please let me know which option appeals to you most or if you have any questions. Once we align on your preference, I will prepare your formal proposal.',
    '',
    'Best regards,',
    consultant || 'Your Appraisal Team',
  ]
    .filter((line, idx, arr) => Boolean(line) || (idx > 0 && arr[idx - 1] !== ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    subject,
    body,
    keyTakeaways: highlights,
    nextSteps: [
      'Share your preferred option',
      'Prepare your formal proposal',
    ],
    language: 'en',
  };
}

function escapeHtmlEmail(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatSuggestionsPlainText(suggestions = [], lang = 'en') {
  if (!Array.isArray(suggestions) || suggestions.length === 0) return '';
  const isDe = lang === 'de';
  const header = isDe ? 'Empfohlene Optionen:' : 'Recommended options:';
  const blocks = suggestions.slice(0, 3).map((s, idx) => {
    const rank = s.rank || idx + 1;
    const title = `${rank}. ${s.manufacturer || ''} ${s.model || ''}`.trim();
    const meta = [
      s.estimatedPriceText ? `${isDe ? 'Richtpreis' : 'Est. price'}: ${s.estimatedPriceText}` : '',
      s.estimatedKwhText ? `${isDe ? 'Energie / Ertrag' : 'Energy'}: ${s.estimatedKwhText}` : '',
      s.primaryMetric ? `${isDe ? 'Leistung' : 'Output'}: ${s.primaryMetric}` : '',
      s.specs?.dimsText ? `${isDe ? 'Maße' : 'Dimensions'}: ${s.specs.dimsText}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const prosLines = (s.pros || []).map((p) => `   + ${p}`).join('\n');
    const consLines = (s.cons || []).map((c) => `   - ${c}`).join('\n');
    return [title, meta ? `   ${meta}` : '', prosLines, consLines].filter(Boolean).join('\n');
  });
  return `${header}\n\n${blocks.join('\n\n')}`;
}

function buildPlainTextWithOptions(textBody = '', suggestions = [], lang = 'en') {
  const base = String(textBody || '').trim();
  if (!Array.isArray(suggestions) || suggestions.length === 0) return base;
  const alreadyHasModel = suggestions.some(
    (s) => s?.model && base.toLowerCase().includes(String(s.model).toLowerCase()) && (base.includes('Pros:') || base.includes('Vorteile:') || base.includes(' + '))
  );
  if (alreadyHasModel) return base;
  const comp = formatSuggestionsPlainText(suggestions, lang);
  return comp ? `${base}\n\n${comp}` : base;
}

function buildRichHtmlEmail({
  subject = '',
  introText = '',
  suggestions = [],
  attachments = [],
  language = 'en',
  useCid = false,
}) {
  const isDe = language === 'de';
  const paragraphsHtml = String(introText || '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const lines = p.split('\n').map((l) => l.trim()).filter(Boolean);
      const isBulletBlock = lines.length > 0 && lines.every((l) => /^[-•]\s+/.test(l));
      if (isBulletBlock) {
        return `<ul style="margin:0 0 14px;padding-left:20px;font-size:15px;line-height:1.6;color:#1f2937;">${lines
          .map((l) => `<li style="margin:3px 0;">${escapeHtmlEmail(l.replace(/^[-•]\s+/, ''))}</li>`)
          .join('')}</ul>`;
      }
      return `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#1f2937;">${escapeHtmlEmail(p).replace(/\n/g, '<br/>')}</p>`;
    })
    .join('');

  const cardsHtml =
    Array.isArray(suggestions) && suggestions.length > 0
      ? `
        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin-top:24px;border-top:1px solid #e5e7eb;">
          <tr>
            <td style="padding:18px 0 10px;font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#6b7280;">
              ${isDe ? 'Empfohlene Optionen' : 'Recommended options'}
            </td>
          </tr>
        </table>
        ${suggestions
          .slice(0, 3)
          .map((s, idx) => {
            const prosHtml = (s.pros || [])
              .map((p) => `<div style="margin:3px 0;font-size:13px;line-height:1.45;color:#166534;">+ ${escapeHtmlEmail(p)}</div>`)
              .join('');
            const consHtml = (s.cons || [])
              .map((c) => `<div style="margin:3px 0;font-size:13px;line-height:1.45;color:#991b1b;">&minus; ${escapeHtmlEmail(c)}</div>`)
              .join('');
            const metaBits = [
              s.estimatedKwhText || s.primaryMetric || '',
              s.specs?.dimsText || '',
              s.specs?.soundPowerDba ? `${s.specs.soundPowerDba} dB(A)` : '',
            ].filter(Boolean);
            return `
              <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;border-spacing:0;margin-bottom:12px;border:1px solid #e5e7eb;border-radius:8px;background:#f9fafb;">
                <tr>
                  <td style="padding:14px 16px;">
                    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                      <tr>
                        <td style="font-size:15px;font-weight:600;color:#111827;padding-bottom:4px;">
                          ${idx + 1}. ${escapeHtmlEmail(s.manufacturer)} ${escapeHtmlEmail(s.model)}
                        </td>
                        <td align="right" style="font-size:13px;font-weight:600;color:#111827;white-space:nowrap;padding-bottom:4px;">
                          ${escapeHtmlEmail(s.estimatedPriceText || '')}
                        </td>
                      </tr>
                    </table>
                    ${
                      metaBits.length
                        ? `<div style="font-size:13px;color:#6b7280;margin-bottom:10px;">${escapeHtmlEmail(metaBits.join(' · '))}</div>`
                        : ''
                    }
                    ${
                      prosHtml || consHtml
                        ? `
                          <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;border-top:1px solid #e5e7eb;">
                            <tr>
                              <td width="50%" valign="top" style="padding:10px 12px 0 0;">
                                <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:#6b7280;margin-bottom:4px;">${isDe ? 'Vorteile' : 'Pros'}</div>
                                ${prosHtml}
                              </td>
                              <td width="50%" valign="top" style="padding:10px 0 0 12px;border-left:1px solid #e5e7eb;">
                                <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:#6b7280;margin-bottom:4px;">${isDe ? 'Hinweise' : 'Considerations'}</div>
                                ${consHtml}
                              </td>
                            </tr>
                          </table>
                        `
                        : ''
                    }
                  </td>
                </tr>
              </table>
            `;
          })
          .join('')}
      `
      : '';

  const imagesHtml =
    Array.isArray(attachments) && attachments.length > 0
      ? `
        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin-top:24px;border-top:1px solid #e5e7eb;">
          <tr>
            <td style="padding:18px 0 10px;font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#6b7280;">
              ${isDe ? 'Visualisierungen' : 'Visual previews'}
            </td>
          </tr>
        </table>
        ${attachments
          .map((att, idx) => {
            const src = useCid ? `cid:${att.cid || `img${idx + 1}@evidently.local`}` : att.url;
            return `
              <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;border-spacing:0;margin-bottom:16px;border:1px solid #e5e7eb;border-radius:8px;background:#ffffff;">
                <tr>
                  <td style="padding:10px 14px;border-bottom:1px solid #f0f1f3;font-size:13px;font-weight:600;color:#374151;">
                    ${escapeHtmlEmail(att.label || `Image ${idx + 1}`)}
                  </td>
                </tr>
                <tr>
                  <td align="center" style="padding:10px;">
                    <img src="${escapeHtmlEmail(src)}" alt="${escapeHtmlEmail(att.label || 'Preview')}" width="580" style="display:block;width:100%;max-width:580px;height:auto;border:0;border-radius:4px;" />
                  </td>
                </tr>
              </table>
            `;
          })
          .join('')}
      `
      : '';

  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /><title>${escapeHtmlEmail(subject)}</title></head>
<body style="margin:0;padding:20px 16px;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1f2937;">
  <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
    <tr>
      <td align="center">
        <table width="620" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;max-width:620px;width:100%;text-align:left;">
          <tr>
            <td>
              ${paragraphsHtml}
              ${cardsHtml}
              ${imagesHtml}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function resolveAttachmentBuffer(urlStr) {
  const raw = String(urlStr || '').trim();
  if (!raw) return null;

  // Support inline data URLs (jpeg/png/webp)
  const dataMatch = raw.match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,(.+)$/i);
  if (dataMatch) {
    const mimeType = dataMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : dataMatch[1].toLowerCase();
    const ext = mimeType === 'image/png' ? '.png' : mimeType === 'image/webp' ? '.webp' : '.jpg';
    return {
      buffer: Buffer.from(dataMatch[2], 'base64'),
      mimeType,
      filename: `preview${ext}`,
    };
  }

  const localPath = resolveLocalImagePathFromUrl(raw);
  if (!localPath || !fs.existsSync(localPath)) return null;
  let finalPath = localPath;
  let ext = path.extname(finalPath).toLowerCase();

  // Email clients (Outlook/Gmail) do not display inline SVG images — resolve to raster PNG/JPG!
  if (ext === '.svg') {
    const baseName = path.basename(finalPath, '.svg');
    const candidates = [
      path.join(PLACEMENT_OUT_DIR, 'drawings', `${baseName}_technical_raster.png`),
      path.join(PLACEMENT_OUT_DIR, 'drawings', `${baseName}_technical.jpg`),
      path.join(PLACEMENT_OUT_DIR, 'drawings', `${baseName}_technical_pil.png`),
    ];
    const match = candidates.find((c) => fs.existsSync(c));
    if (!match) return null;
    finalPath = match;
    ext = path.extname(finalPath).toLowerCase();
  }

  const mimeType = MIME_TYPES[ext] || 'application/octet-stream';
  if (!mimeType.startsWith('image/')) return null;
  return {
    buffer: fs.readFileSync(finalPath),
    mimeType,
    filename: path.basename(finalPath),
  };
}

function resolveEmailAttachments(attachments = []) {
  const out = [];
  for (let i = 0; i < attachments.length; i++) {
    const att = attachments[i];
    const resolved = resolveAttachmentBuffer(att?.url);
    if (!resolved) continue;
    const cid = att.cid || `img${out.length + 1}@evidently.local`;
    out.push({
      cid,
      label: String(att.label || `Image ${out.length + 1}`),
      url: String(att.url || ''),
      buffer: resolved.buffer,
      mimeType: resolved.mimeType,
      filename: resolved.filename,
    });
  }
  return out;
}

function buildMimeEmlFile({ to, subject, textBody, htmlBody, resolvedAttachments = [] }) {
  const relatedBoundary = `----=_EvidentlyRel_${crypto.randomBytes(8).toString('hex')}`;
  const altBoundary = `----=_EvidentlyAlt_${crypto.randomBytes(8).toString('hex')}`;
  const wrapB64 = (buf) => buf.toString('base64').replace(/.{1,76}/g, '$&\r\n').trim();
  const encodeHeader = (val) => {
    const str = String(val || '');
    return /^[\x20-\x7E]*$/.test(str)
      ? str
      : `=?UTF-8?B?${Buffer.from(str, 'utf8').toString('base64')}?=`;
  };

  const hasInlineImages = Array.isArray(resolvedAttachments) && resolvedAttachments.length > 0;
  const lines = [
    `To: ${to}`,
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'X-Unsent: 1',
  ];

  if (hasInlineImages) {
    lines.push(
      `Content-Type: multipart/related; type="multipart/alternative"; boundary="${relatedBoundary}"`,
      '',
      `--${relatedBoundary}`,
      `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      ''
    );
  } else {
    lines.push(
      `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      ''
    );
  }

  lines.push(
    `--${altBoundary}`,
    'Content-Type: text/plain; charset="utf-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapB64(Buffer.from(String(textBody || ''), 'utf8')),
    '',
    `--${altBoundary}`,
    'Content-Type: text/html; charset="utf-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapB64(Buffer.from(String(htmlBody || ''), 'utf8')),
    '',
    `--${altBoundary}--`
  );

  if (hasInlineImages) {
    for (const att of resolvedAttachments) {
      const safeName = String(att.filename || 'image.jpg').replace(/["\r\n]/g, '');
      lines.push(
        '',
        `--${relatedBoundary}`,
        `Content-Type: ${att.mimeType}; name="${safeName}"`,
        'Content-Transfer-Encoding: base64',
        `Content-ID: <${att.cid}>`,
        `X-Attachment-Id: ${att.cid}`,
        `Content-Disposition: inline; filename="${safeName}"`,
        '',
        wrapB64(att.buffer)
      );
    }
    lines.push('', `--${relatedBoundary}--`);
  }

  lines.push('');
  return lines.join('\r\n');
}

function isLocalhostRequest(req) {
  const addr = String(req?.socket?.remoteAddress || '');
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function openEmlInLocalMailClient(emlContent, filename) {
  const draftDir = path.join(os.tmpdir(), 'evidently-email-drafts');
  fs.mkdirSync(draftDir, { recursive: true });
  const filePath = path.join(draftDir, filename);
  fs.writeFileSync(filePath, emlContent, 'utf8');

  if (process.platform === 'win32') {
    const child = spawn('cmd.exe', ['/c', 'start', '', filePath], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
    return filePath;
  }
  if (process.platform === 'darwin') {
    const child = spawn('open', [filePath], { detached: true, stdio: 'ignore' });
    child.unref();
    return filePath;
  }
  const child = spawn('xdg-open', [filePath], { detached: true, stdio: 'ignore' });
  child.unref();
  return filePath;
}

async function handleDraftHomeownerEmail(req, res) {
  try {
    const body = await readJsonBody(req, 5 * 1024 * 1024);
    const {
      homeownerEmail = '',
      ownerName = '',
      siteName = '',
      address = '',
      task = '',
      consultant = 'Lukas Meyer',
      language = 'auto',
      tone = 'friendly_professional',
      durationSeconds = 0,
      segments = [],
      media = [],
      checklistSummary = [],
      openItems = [],
      suggestions = [],
      attachments = [],
    } = body;

    const targetLang = detectDraftLanguage({ language, segments, task, address: address || siteName });
    const normSuggestions = Array.isArray(suggestions) ? suggestions.slice(0, 3) : [];
    const normAttachments = Array.isArray(attachments)
      ? attachments.slice(0, 8).map((a, i) => ({
          cid: a.cid || `img${i + 1}@evidently.local`,
          label: String(a.label || `Visual ${i + 1}`),
          url: String(a.url || ''),
          kind: String(a.kind || 'photo'),
        })).filter((a) => a.url)
      : [];

    const fallback = buildFallbackEmailDraft({
      ownerName,
      siteName,
      address,
      task,
      consultant,
      segments,
      media,
      checklistSummary,
      suggestions: normSuggestions,
      attachments: normAttachments,
      language: targetLang,
    });

    const finalizeResponse = (subject, textBody, keyTakeaways, nextSteps, lang, modelName) => {
      const cleanBody = String(textBody || fallback.body)
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/(^|\n)\s*#{1,4}\s+/g, '$1')
        .trim();
      const htmlBody = buildRichHtmlEmail({
        subject,
        introText: cleanBody,
        suggestions: normSuggestions,
        attachments: normAttachments,
        language: lang,
        useCid: false,
      });
      return sendJson(res, 200, {
        ok: true,
        subject,
        introBody: cleanBody,
        body: cleanBody,
        htmlBody,
        suggestions: normSuggestions,
        attachments: normAttachments,
        keyTakeaways: Array.isArray(keyTakeaways) ? keyTakeaways : fallback.keyTakeaways,
        nextSteps: Array.isArray(nextSteps) ? nextSteps : fallback.nextSteps,
        language: lang,
        homeownerEmail: String(homeownerEmail || '').trim(),
        model: modelName,
      });
    };

    if (!getGeminiApiKey()) {
      return finalizeResponse(fallback.subject, fallback.body, fallback.keyTakeaways, fallback.nextSteps, targetLang, 'template-fallback');
    }

    const transcriptLines = Array.isArray(segments)
      ? segments
          .slice(0, 60)
          .map((s) => `[${s.speaker || s.role || 'Speaker'}] ${String(s.text || '').trim()}`)
          .filter((line) => line.length > 3)
          .join('\n')
      : '';

    const photoTags = Array.isArray(media)
      ? media
          .slice(0, 20)
          .map((m, i) => m?.tag || m?.title || `Photo ${i + 1}`)
          .join(', ')
      : '';

    const checklistLines = Array.isArray(checklistSummary)
      ? checklistSummary
          .slice(0, 25)
          .map((c) => `- ${c.title}: ${c.value}`)
          .join('\n')
      : '';

    const openItemsLines = Array.isArray(openItems)
      ? openItems
          .slice(0, 10)
          .map((item) => `- ${typeof item === 'string' ? item : item?.title || ''}`)
          .filter((l) => l.length > 2)
          .join('\n')
      : '';

    const suggestionsContext = formatSuggestionsPlainText(normSuggestions, targetLang);
    const toneInstruction =
      tone === 'concise'
        ? 'Keep the email brief, natural, and to the point (around 120–160 words).'
        : 'Write in a warm, natural, trustworthy consultant tone (around 160–220 words), like a real person writing to a homeowner.';

    const promptText = [
      'You are writing a follow-up email on behalf of a clean-energy site consultant after visiting a HOMEOWNER (a layperson, NOT an engineer or electrician).',
      `Output language: ${targetLang === 'de' ? 'German (Sie-Form, natural and courteous)' : 'English'}.`,
      toneInstruction,
      'WRITING & LAYPERSON RULES:',
      '- Use ONLY facts explicitly present in the context below. Never invent prices, measurements, or dates.',
      '- Write for a LAYPERSON homeowner. AVOID technical/regulatory jargon such as "EEBUS", "§ 14a EnWG", "Module 1", "VDE-AR-N 4100", "OBIS 1.8.0", "SLS", "iMSys", "DIN rails", "SCOP", or "TA Lärm". Translate them into plain everyday language (e.g. "smart energy management so you qualify for reduced grid fees", "updating the meter cabinet to current safety standards", "high heating efficiency").',
      '- SIZING CONSISTENCY: Verify every kW, kWp, and kWh number. NEVER write a heat pump kW rating in the email text that contradicts the recommended model options listed below.',
      '- Write clean natural paragraphs ONLY — NO raw markdown syntax (`*`, `**`, `###`) and NO raw `- ` bullet walls, placeholder brackets, filenames, or internal codes (like "#1", "Before —", "After —", "CAD Plan —").',
      normSuggestions.length > 0
        ? '- A formatted comparison of the recommended model options (Est. price, kWh, output, pros & cons) is rendered as clean cards directly below your email text. Reference the options naturally in one short sentence without duplicating the full specs/pros/cons list in the prose.'
        : '',
      normAttachments.length > 0
        ? '- Visual previews and layout drawings are embedded directly below your email text. Mention them briefly and naturally in one sentence (do NOT list raw image labels).'
        : '',
      openItemsLines
        ? '- If there are open follow-up items the homeowner can help with, mention them politely and concisely in plain language.'
        : '',
      '- End with one clear next step and a polite sign-off with the consultant name.',
      '',
      'APPRAISAL CONTEXT:',
      `Homeowner name: ${ownerName || '(not stated — use polite general greeting)'}`,
      homeownerEmail ? `Homeowner email: ${homeownerEmail}` : '',
      `Site / Address: ${address || siteName || '(not stated)'}`,
      `Appraisal scope / task: ${task || 'Home energy site appraisal'}`,
      `Consultant / Appraiser: ${consultant || 'Lukas Meyer'}`,
      durationSeconds ? `Visit duration: ${Math.round(durationSeconds / 60)} min` : '',
      photoTags ? `Photos documented (${media.length}): ${photoTags}` : `Photos documented: ${Array.isArray(media) ? media.length : 0}`,
      checklistLines ? `Confirmed site findings (translate technical terms into plain homeowner language):\n${checklistLines}` : '',
      openItemsLines ? `Open follow-up items:\n${openItemsLines}` : '',
      suggestionsContext ? `\nRecommended options (shown as cards below — keep all kW/kWp/kWh numbers 100% consistent with these):\n${suggestionsContext}` : '',
      transcriptLines ? `\nConversation transcript:\n${transcriptLines}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const schema = {
      type: 'object',
      properties: {
        subject: { type: 'string', description: 'Natural, concise email subject line.' },
        body: { type: 'string', description: 'Clean, natural plain-text email message (greeting, brief visit recap, reference to options/visuals below, clear next step, sign-off). No placeholder brackets or raw attachment labels.' },
        keyTakeaways: { type: 'array', items: { type: 'string' } },
        nextSteps: { type: 'array', items: { type: 'string' } },
        language: { type: 'string', enum: ['en', 'de'] },
      },
      required: ['subject', 'body', 'keyTakeaways', 'nextSteps', 'language'],
    };

    let draft = null;
    let usedModel = GEMINI_FAST_MODEL;
    try {
      draft = await callGeminiInteraction({
        model: GEMINI_FAST_MODEL,
        content: [{ type: 'text', text: promptText }],
        schema,
      });
    } catch (fastErr) {
      console.warn(`[gemini-email] ${GEMINI_FAST_MODEL} failed (${fastErr.message}); retrying ${GEMINI_AUDIO_MODEL}...`);
      try {
        usedModel = GEMINI_AUDIO_MODEL;
        draft = await callGeminiInteraction({
          model: GEMINI_AUDIO_MODEL,
          content: [{ type: 'text', text: promptText }],
          schema,
        });
      } catch (fallbackErr) {
        console.warn(`[gemini-email] Gemini fallback failed (${fallbackErr.message}); using deterministic template.`);
        return finalizeResponse(fallback.subject, fallback.body, fallback.keyTakeaways, fallback.nextSteps, targetLang, 'template-fallback');
      }
    }

    const langOut = draft.language === 'de' ? 'de' : targetLang;
    console.log(`[gemini-email] Drafted (${langOut}, ${usedModel}, options=${normSuggestions.length}, imgs=${normAttachments.length}): "${draft.subject}"`);
    return finalizeResponse(
      String(draft.subject || fallback.subject).trim(),
      String(draft.body || fallback.body).trim(),
      draft.keyTakeaways,
      draft.nextSteps,
      langOut,
      usedModel
    );
  } catch (err) {
    console.error('[gemini-email] Error:', err.message);
    return sendJson(res, 500, { ok: false, error: err.message });
  }
}

async function handleSendHomeownerEmail(req, res) {
  try {
    const body = await readJsonBody(req, 5 * 1024 * 1024);
    const to = String(body?.to || body?.homeownerEmail || '').trim();
    const subject = String(body?.subject || '').trim();
    const textBody = String(body?.body || '').trim();
    const suggestions = Array.isArray(body?.suggestions) ? body.suggestions.slice(0, 3) : [];
    const attachments = Array.isArray(body?.attachments) ? body.attachments.slice(0, 8) : [];
    const language = body?.language === 'de' ? 'de' : 'en';
    const appraisalId = String(body?.appraisalId || '').trim();

    if (!isValidEmailAddress(to)) {
      return sendJson(res, 400, { ok: false, error: 'Please enter a valid homeowner email address.' });
    }
    if (!subject || !textBody) {
      return sendJson(res, 400, { ok: false, error: 'Email subject and message body are required.' });
    }

    const nowIso = new Date().toISOString();
    const resend = getResendConfig();
    let mode = 'eml_download';
    let providerId = null;

    const resolvedAttachments = resolveEmailAttachments(attachments);
    const fullPlainText = buildPlainTextWithOptions(textBody, suggestions, language);
    const htmlBodyCid = buildRichHtmlEmail({
      subject,
      introText: textBody,
      suggestions,
      attachments: resolvedAttachments,
      language,
      useCid: true,
    });

    if (resend.apiKey) {
      const resendAttachments = resolvedAttachments.map((att) => ({
        filename: att.filename,
        content: att.buffer.toString('base64'),
        content_id: att.cid,
      }));
      const resendRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${resend.apiKey}`,
        },
        body: JSON.stringify({
          from: resend.from,
          to: [to],
          subject,
          text: fullPlainText,
          html: htmlBodyCid,
          ...(resendAttachments.length > 0 ? { attachments: resendAttachments } : {}),
        }),
      });
      const resendData = await resendRes.json().catch(() => ({}));
      if (!resendRes.ok) {
        throw new Error(resendData?.message || resendData?.error?.message || `Email provider HTTP ${resendRes.status}`);
      }
      mode = 'resend';
      providerId = resendData?.id || null;
    } else if (isLocalhostRequest(req)) {
      const eml = buildMimeEmlFile({
        to,
        subject,
        textBody: fullPlainText,
        htmlBody: htmlBodyCid,
        resolvedAttachments,
      });
      const filename = `evidently-appraisal-email-${Date.now()}.eml`;
      openEmlInLocalMailClient(eml, filename);
      mode = 'eml_opened';
    }

    const emailRecord = {
      id: `mail-${Date.now()}`,
      to,
      subject,
      body: fullPlainText,
      attachmentCount: resolvedAttachments.length,
      optionCount: suggestions.length,
      mode,
      providerId,
      sentAt: nowIso,
    };

    if (appraisalId) {
      const safeId = sanitizeSlug(appraisalId, '');
      const existing = syncedAppraisals.get(safeId);
      if (existing) {
        existing.homeownerEmail = to;
        existing.sentEmails = [emailRecord, ...(Array.isArray(existing.sentEmails) ? existing.sentEmails : [])].slice(0, 10);
        existing.updatedAt = nowIso;
        syncedAppraisals.set(safeId, existing);
        persistSyncedAppraisalsToDisk();
        broadcastSseEvent('appraisal_upsert', { appraisal: existing });
      }
    }

    console.log(`[email] ${mode} -> ${to} ("${subject}", embeddedImgs=${resolvedAttachments.length})`);
    return sendJson(res, 200, {
      ok: true,
      mode,
      providerId,
      embeddedImageCount: resolvedAttachments.length,
      hasAttachments: resolvedAttachments.length > 0,
      email: emailRecord,
    });
  } catch (err) {
    console.error('[email] Error:', err.message);
    return sendJson(res, 500, { ok: false, error: err.message });
  }
}

async function handleDownloadHomeownerEml(req, res) {
  try {
    const body = await readJsonBody(req, 5 * 1024 * 1024);
    const to = String(body?.to || body?.homeownerEmail || '').trim();
    const subject = String(body?.subject || 'Site Appraisal Summary').trim();
    const textBody = String(body?.body || '').trim();
    const suggestions = Array.isArray(body?.suggestions) ? body.suggestions.slice(0, 3) : [];
    const attachments = Array.isArray(body?.attachments) ? body.attachments.slice(0, 8) : [];
    const language = body?.language === 'de' ? 'de' : 'en';

    const resolvedAttachments = resolveEmailAttachments(attachments);
    const fullPlainText = buildPlainTextWithOptions(textBody, suggestions, language);
    const htmlBody = buildRichHtmlEmail({
      subject,
      introText: textBody,
      suggestions,
      attachments: resolvedAttachments,
      language,
      useCid: true,
    });

    const eml = buildMimeEmlFile({
      to: to || 'homeowner@example.com',
      subject,
      textBody: fullPlainText,
      htmlBody,
      resolvedAttachments,
    });

    const filename = `evidently-appraisal-email-${Date.now()}.eml`;
    res.writeHead(200, {
      'Content-Type': 'message/rfc822; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(eml);
  } catch (err) {
    console.error('[email-eml] Error:', err.message);
    return sendJson(res, 500, { ok: false, error: err.message });
  }
}

// ============================================================
// Device-Type Detection, Top-3 Suggestions (CAD + Before/After) & Live Nano Banana Rendering
// ============================================================
const DEVICE_ROLE_META = {
  outdoor: {
    label: 'Air-to-Water Heat Pump (Outdoor)',
    shortLabel: 'Heat Pump (Outdoor)',
    icon: '🌡',
  },
  indoor: {
    label: 'Indoor Heat Pump Tower / Boiler Unit',
    shortLabel: 'Heat Pump (Indoor)',
    icon: '🏠',
  },
  roof_pv: {
    label: 'Solar PV Roof Array',
    shortLabel: 'Solar PV Roof',
    icon: '☀️',
  },
  pv_battery: {
    label: 'Home Battery Storage',
    shortLabel: 'Battery Storage',
    icon: '🔋',
  },
  pv_inverter: {
    label: 'Hybrid PV Inverter',
    shortLabel: 'PV Inverter',
    icon: '⚡',
  },
};

function loadPlacementCollection() {
  if (!fs.existsSync(PLACEMENT_COLLECTION_PATH)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(PLACEMENT_COLLECTION_PATH, 'utf8'));
    return Array.isArray(raw) ? raw : [];
  } catch (err) {
    console.warn('[placement] Could not read collection.json:', err.message);
    return [];
  }
}

function loadPlacementCatalog() {
  if (!fs.existsSync(PLACEMENT_CATALOG_PATH)) return {};
  try {
    return loadCatalogFile(PLACEMENT_CATALOG_PATH);
  } catch (err) {
    console.warn('[placement] Could not read catalog.json:', err.message);
    return {};
  }
}

function normalizeTranscriptArray(transcript) {
  if (Array.isArray(transcript)) {
    return transcript.map((t) =>
      typeof t === 'string' ? { speaker: 'Homeowner', text: t } : t || {}
    );
  }
  if (typeof transcript === 'string' && transcript.trim()) {
    return transcript
      .split(/\r?\n+/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((text) => ({ speaker: 'Homeowner', text }));
  }
  return [];
}

function placementAssetUrl(relPath) {
  if (!relPath) return null;
  const clean = String(relPath).replace(/^\/+/, '').replace(/\\/g, '/');
  return `/placement-assets/${clean}`;
}

function detectDeviceMentionsHeuristic({ transcript = [], brief = null, scope = [], task = '' }) {
  const normTranscript = normalizeTranscriptArray(transcript);
  const fullText = [
    task,
    brief?.task || '',
    brief?.transcript || '',
    ...(Array.isArray(scope) ? scope : []),
    ...normTranscript.map((t) => `${t?.speaker || ''}: ${t?.text || ''}`),
  ]
    .filter(Boolean)
    .join('\n');

  const findQuote = (re) => {
    for (const seg of normTranscript) {
      const txt = String(seg?.text || '').trim();
      if (txt && re.test(txt)) {
        return {
          quote: txt,
          speaker: seg.speaker || seg.role || 'Homeowner',
          time: seg.time || (seg.timeSeconds != null ? `${Math.floor(seg.timeSeconds / 60)}:${String(Math.floor(seg.timeSeconds % 60)).padStart(2, '0')}` : ''),
        };
      }
    }
    return { quote: '', speaker: '', time: '' };
  };

  const kwMatch = fullText.match(/(\d+(?:[.,]\d+)?)\s*kW(?!p|h)\b/i);
  const kwpMatch = fullText.match(/(\d+(?:[.,]\d+)?)\s*kWp\b/i);
  const kwhMatch = fullText.match(/(\d+(?:[.,]\d+)?)\s*kWh\b/i);
  const targetPowerKw = kwMatch ? Number(kwMatch[1].replace(',', '.')) : null;
  const targetPvKwp = kwpMatch ? Number(kwpMatch[1].replace(',', '.')) : null;
  const targetBatteryKwh = kwhMatch ? Number(kwhMatch[1].replace(',', '.')) : null;
  const isFlatRoof = /\b(flat roof|flachdach|kiesflachdach|gravel roof)\b/i.test(fullText);
  const noiseSensitive = /\b(quiet|silent|leise|nachbar|neighbor|noise|schall)\b/i.test(fullText);

  const brandMatch = fullText.match(
    /\b(viessmann|vaillant|bosch|stiebel|daikin|aiko|trina|longi|jinko|qcells|meyer burger|solarwatt|byd|huawei|sungrow|sonnen|fronius|sma|kostal)\b/i
  );
  const preferredBrand = brandMatch ? brandMatch[1] : null;

  const specificModelRe = {
    outdoor: /\b(vitocal\s*250|arotherm\s*plus|vwl\s*\d+|compress\s*5800i|wpl-?a\s*\d+|altherma\s*3)\b/i,
    indoor: /\b(unitower\s*plus|vitocal\s*252|compress\s*5800i\s*aw\s*awe|hydraulikstation\s*awe)\b/i,
    roof_pv: /\b(neostar\s*2s|vertex\s*s|himo\s*x6|tiger\s*neo|q\.?tron|alpha\s*pure|panel\s*vision|deepblue\s*4)\b/i,
    pv_battery: /\b(byd\s*hv[sm]|luna\s*2000|sbr\s*0?96|sonnenbatterie\s*10|vitocharge\s*vx3)\b/i,
    pv_inverter: /\b(symo\s*gen24|sun2000|plenticore|sunny\s*tripower|sh10rt|vitocharge\s*vx3)\b/i,
  };

  const detected = [];
  const hpRe = /\b(heat\s*pump|wärmepumpe|monoblock|luft-?wasser|außengerät|outdoor\s*unit|heating\s*replacement)\b/i;
  const indoorHpRe = /\b(boiler\s*room|heizungskeller|innengerät|indoor\s*unit|hydronic\s*tower|warmwasserspeicher|dhw\s*tank|old\s*boiler|buderus|gas\s*boiler)\b/i;
  const pvRe = /\b(solar|photovoltaik|pv\s*(array|panels?|modules?|system|on\s*the\s*roof|roof)?|solar\s*panels?|dachanlage|kwp)\b/i;
  const batRe = /\b(battery|batterie|stromspeicher|heimspeicher|speicher|storage|kwh\s*battery)\b/i;

  if (hpRe.test(fullText)) {
    const specMatch = fullText.match(specificModelRe.outdoor);
    const q = findQuote(hpRe);
    detected.push({
      deviceType: 'outdoor',
      modelSpecified: Boolean(specMatch),
      specifiedModelText: specMatch ? specMatch[0] : '',
      targetPowerKw,
      preferredBrand,
      noiseSensitive,
      roofType: null,
      evidenceQuote: q.quote,
      evidenceSpeaker: q.speaker,
      evidenceTime: q.time,
    });
  }
  if (indoorHpRe.test(fullText) && hpRe.test(fullText)) {
    const specMatch = fullText.match(specificModelRe.indoor);
    const q = findQuote(indoorHpRe);
    detected.push({
      deviceType: 'indoor',
      modelSpecified: Boolean(specMatch),
      specifiedModelText: specMatch ? specMatch[0] : '',
      targetPowerKw,
      preferredBrand,
      noiseSensitive: false,
      roofType: null,
      evidenceQuote: q.quote,
      evidenceSpeaker: q.speaker,
      evidenceTime: q.time,
    });
  }
  if (pvRe.test(fullText)) {
    const specMatch = fullText.match(specificModelRe.roof_pv);
    const q = findQuote(pvRe);
    detected.push({
      deviceType: 'roof_pv',
      modelSpecified: Boolean(specMatch),
      specifiedModelText: specMatch ? specMatch[0] : '',
      targetPvKwp,
      preferredBrand,
      noiseSensitive: false,
      roofType: isFlatRoof ? 'flat' : 'pitched',
      evidenceQuote: q.quote,
      evidenceSpeaker: q.speaker,
      evidenceTime: q.time,
    });
  }
  if (batRe.test(fullText)) {
    const specMatch = fullText.match(specificModelRe.pv_battery);
    const q = findQuote(batRe);
    detected.push({
      deviceType: 'pv_battery',
      modelSpecified: Boolean(specMatch),
      specifiedModelText: specMatch ? specMatch[0] : '',
      targetBatteryKwh,
      preferredBrand,
      noiseSensitive: false,
      roofType: null,
      evidenceQuote: q.quote,
      evidenceSpeaker: q.speaker,
      evidenceTime: q.time,
    });
  }

  return detected;
}

async function detectDeviceMentionsWithGemini({ transcript = [], brief = null, scope = [], task = '' }) {
  const normTranscript = normalizeTranscriptArray(transcript);
  const heuristic = detectDeviceMentionsHeuristic({ transcript: normTranscript, brief, scope, task });
  if (!getGeminiApiKey() || (!normTranscript.length && !brief?.transcript && !task)) {
    return { detections: heuristic, source: 'heuristic' };
  }

  const lines = normTranscript
    .slice(0, 60)
    .map((t) => `[${t.time || `${t.timeSeconds || 0}s`} | ${t.speaker || t.role || 'Speaker'}] ${t.text || ''}`)
    .join('\n');

  const prompt = [
    'Analyze this home-energy site appraisal conversation and extract every clean-energy DEVICE TYPE requested or discussed by the homeowner/appraiser.',
    'Possible deviceType values:',
    '- "outdoor": outdoor air-to-water heat pump unit (Wärmepumpe / Außengerät / monoblock)',
    '- "indoor": indoor heat pump hydronic tower / boiler-room unit (Innengerät / Hydraulikstation / Warmwasserspeicher)',
    '- "roof_pv": rooftop solar PV panels / array (Photovoltaik / Solaranlage / PV)',
    '- "pv_battery": home battery storage (Batteriespeicher / Stromspeicher / Heimspeicher)',
    '- "pv_inverter": hybrid PV inverter (Wechselrichter)',
    '',
    'CRITICAL DISTINCTION for `modelSpecified`:',
    '- Set `modelSpecified: false` if they named a device TYPE (e.g. "a heat pump", "solar panels", "a battery", "maybe a Viessmann heat pump") WITHOUT committing to a specific model name/number!',
    '- Set `modelSpecified: true` ONLY if they explicitly named an exact manufacturer + model series/number (e.g. "Viessmann Vitocal 250-A", "Vaillant aroTHERM plus VWL 55/6", "AIKO Neostar 2S", "BYD HVS 10.2").',
    '- Copy the exact verbatim `evidenceQuote` from the transcript where the homeowner or appraiser mentions that device type.',
    '',
    task ? `Appraisal task: ${task}` : '',
    brief?.task ? `Brief task: ${brief.task}` : '',
    brief?.transcript ? `Brief transcript: ${brief.transcript}` : '',
    Array.isArray(scope) && scope.length ? `Scope tags: ${scope.join(', ')}` : '',
    lines ? `Conversation transcript:\n${lines}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const schema = {
    type: 'object',
    properties: {
      detections: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            deviceType: { type: 'string', enum: ['outdoor', 'indoor', 'roof_pv', 'pv_battery', 'pv_inverter'] },
            modelSpecified: { type: 'boolean' },
            specifiedModelText: { type: 'string' },
            preferredBrand: { type: 'string' },
            targetPowerKw: { type: 'number' },
            targetPvKwp: { type: 'number' },
            targetBatteryKwh: { type: 'number' },
            noiseSensitive: { type: 'boolean' },
            roofType: { type: 'string', enum: ['pitched', 'flat', 'unknown'] },
            evidenceQuote: { type: 'string' },
            evidenceSpeaker: { type: 'string' },
          },
          required: ['deviceType', 'modelSpecified', 'evidenceQuote'],
        },
      },
    },
    required: ['detections'],
  };

  try {
    const out = await callGeminiInteraction({
      model: GEMINI_FAST_MODEL,
      content: [{ type: 'text', text: prompt }],
      schema,
    });
    const list = Array.isArray(out?.detections) ? out.detections : [];
    if (list.length > 0) {
      const heuristicByType = new Map(heuristic.map((h) => [h.deviceType, h]));
      const seen = new Set();
      const deduped = [];
      for (const d of list) {
        if (!d?.deviceType || seen.has(d.deviceType)) continue;
        seen.add(d.deviceType);
        const hFallback = heuristicByType.get(d.deviceType) || heuristic[0] || {};
        deduped.push({
          deviceType: d.deviceType,
          modelSpecified: Boolean(d.modelSpecified),
          specifiedModelText: String(d.specifiedModelText || '').trim(),
          preferredBrand: String(d.preferredBrand || '').trim() || hFallback.preferredBrand || null,
          targetPowerKw:
            typeof d.targetPowerKw === 'number' && d.targetPowerKw > 0
              ? d.targetPowerKw
              : hFallback.targetPowerKw ?? null,
          targetPvKwp:
            typeof d.targetPvKwp === 'number' && d.targetPvKwp > 0
              ? d.targetPvKwp
              : hFallback.targetPvKwp ?? null,
          targetBatteryKwh:
            typeof d.targetBatteryKwh === 'number' && d.targetBatteryKwh > 0
              ? d.targetBatteryKwh
              : hFallback.targetBatteryKwh ?? null,
          noiseSensitive: Boolean(d.noiseSensitive || hFallback.noiseSensitive),
          roofType: d.roofType === 'flat' ? 'flat' : d.roofType === 'pitched' ? 'pitched' : (hFallback.roofType || null),
          evidenceQuote: String(d.evidenceQuote || hFallback.evidenceQuote || '').trim(),
          evidenceSpeaker: String(d.evidenceSpeaker || hFallback.evidenceSpeaker || 'Homeowner').trim(),
          evidenceTime: '',
        });
      }
      return { detections: deduped, source: GEMINI_FAST_MODEL };
    }
  } catch (err) {
    console.warn('[placement-suggest] Gemini detection fallback:', err.message);
  }
  return { detections: heuristic, source: 'heuristic' };
}

function pickBestSceneForRole(collection, deviceType, roofType = null) {
  const feasible = collection.filter(
    (r) =>
      r?.scene?.target_unit_role === deviceType &&
      r?.feasibility?.verdict !== 'not_possible' &&
      r?.feasibility?.verdict !== 'needs_wider_photo' &&
      Array.isArray(r?.feasibility?.recommended_models) &&
      r.feasibility.recommended_models.some((m) => m.fit_status !== 'not_possible')
  );
  if (feasible.length === 0) return null;

  if (deviceType === 'roof_pv' && roofType === 'flat') {
    const flat = feasible.find((r) => String(r.scene.site_id).includes('flat'));
    if (flat) return flat;
  }
  if (deviceType === 'roof_pv' && roofType !== 'flat') {
    const pitched = feasible.find((r) => String(r.scene.site_id).includes('pitched'));
    if (pitched) return pitched;
  }

  // Prefer the scene with the most pre-rendered Nano Banana placed images so the client sees photorealistic Before/After immediately!
  feasible.sort((a, b) => {
    const ra = Object.keys(a?.assets?.model_renders || {}).length;
    const rb = Object.keys(b?.assets?.model_renders || {}).length;
    if (rb !== ra) return rb - ra;
    return (b?.feasibility?.recommended_models?.length || 0) - (a?.feasibility?.recommended_models?.length || 0);
  });
  return feasible[0];
}

function pickBestClientPhotoForRole(realPhotos, deviceType) {
  if (!Array.isArray(realPhotos) || realPhotos.length === 0) return null;
  const rolePatterns = {
    roof_pv: /\b(roof|dach|ziegel|skylight|pv|solar|gable|flat)\b/i,
    outdoor: /\b(heat\s*pump|outdoor|yard|garden|wall|house|facade|exterior|lawn|walkway|site)\b/i,
    indoor: /\b(boiler|keller|basement|heating|heizung|utility|indoor|tank|pipe|room)\b/i,
    pv_battery: /\b(battery|utility|basement|keller|cabinet|meter|wall|corner|boiler|room)\b/i,
    pv_inverter: /\b(meter|cabinet|zähler|inverter|wall|utility|basement|keller)\b/i,
  };
  const re = rolePatterns[deviceType];
  if (re) {
    const matched = realPhotos.find((p) => re.test(`${p.tag || ''} ${p.title || ''} ${p.url || ''}`));
    if (matched) return matched;
  }
  return realPhotos[0];
}

function buildModelComparisonProfile(m, deviceType, catalog) {
  const allCatalog = [
    ...(catalog?.curated_heat_pumps || []),
    ...(catalog?.curated_solar_panels || []),
    ...(catalog?.curated_pv_batteries || []),
    ...(catalog?.curated_pv_inverters || []),
  ];
  const cat = allCatalog.find((c) => c.id === m.model_id) || {};
  const mfr = String(m.manufacturer || '').toLowerCase();
  const pros = [];
  const cons = [];
  let estimatedPriceText = '';
  let estimatedKwhText = '';

  if (deviceType === 'roof_pv') {
    const kwp = Number(m.array_kwp || m.rated_power_kw || 6.0);
    const modCount = Number(m.module_count || 12);
    const eff = Number(m.efficiency_pct || cat.efficiency_pct || 22.0);
    const snow = Number(m.snow_load_pa || cat.snow_load_pa || 5400);
    const prodWarr = Number(cat.warranty_product_years || 25);
    const perfWarr = Number(cat.warranty_performance_years || 30);
    const isPremium = /meyer burger|solarwatt|rec|aiko/i.test(mfr);
    const isValue = /trina|jinko|ja solar|longi/i.test(mfr);

    const eurPerKwpLow = isPremium ? 1550 : isValue ? 1250 : 1380;
    const eurPerKwpHigh = isPremium ? 1850 : isValue ? 1500 : 1650;
    const priceLow = Math.round((kwp * eurPerKwpLow) / 100) * 100;
    const priceHigh = Math.round((kwp * eurPerKwpHigh) / 100) * 100;
    const kwhLow = Math.round((kwp * 920) / 100) * 100;
    const kwhHigh = Math.round((kwp * 1040) / 100) * 100;

    estimatedPriceText = `~€${priceLow.toLocaleString('en-US')}–€${priceHigh.toLocaleString('en-US')} (~€${eurPerKwpLow}–€${eurPerKwpHigh}/kWp est.)`;
    estimatedKwhText = `~${kwhLow.toLocaleString('en-US')}–${kwhHigh.toLocaleString('en-US')} kWh/yr yield (${modCount}× panels = ${kwp.toFixed(2)} kWp)`;

    pros.push(`Est. yield ~${kwhLow.toLocaleString('en-US')}–${kwhHigh.toLocaleString('en-US')} kWh/yr from ${kwp.toFixed(2)} kWp (${eff}% module efficiency)`);
    if (isValue) {
      pros.push(`Strong price-per-kWp value (~€${eurPerKwpLow}–€${eurPerKwpHigh}/kWp installed est.) with fast payback`);
    } else {
      pros.push(`Premium ${cat.technology || 'N-Type'} build with ${prodWarr}-yr product / ${perfWarr}-yr performance warranty`);
    }
    if (snow >= 6000) {
      pros.push(`Heavy-duty ${snow} Pa snow load rating for severe German winters`);
    } else if (/abc|hpbc|back contact/i.test(String(cat.technology || ''))) {
      pros.push('All-back-contact full-black optics with strong partial-shading tolerance');
    } else if (/narrow|1041/i.test(`${cat.dimensions_mm?.width || ''} ${m.notes || ''}`)) {
      pros.push('Slim module width fits tighter roof zones around skylights and dormers');
    } else {
      pros.push(`${prodWarr}-yr product warranty & low temperature coefficient (${cat.temp_coeff_pmax_pct_per_c || -0.29}%/°C)`);
    }

    if (isPremium) {
      cons.push(`Higher upfront cost (~€${eurPerKwpLow}–€${eurPerKwpHigh}/kWp) compared to mainstream TOPCon modules`);
    } else {
      cons.push('Standard global tier manufacturing (shorter local brand premium vs. EU HJT modules)');
    }
    if (Number(m.roof_load_kg_per_m2 || 0) >= 15) {
      cons.push(`Higher roof load (~${m.roof_load_kg_per_m2} kg/m²) — verify structural rafter reserve`);
    } else if (Number(m.wind_load_pa || cat.wind_load_pa || 2400) <= 2400) {
      cons.push('Standard 2400 Pa wind load rating — check clamping in coastal/exposed wind zones');
    } else {
      cons.push('Requires edge fall-protection scaffolding & DC string routing to basement inverter');
    }
  } else if (deviceType === 'pv_battery') {
    const kwh = Number(m.usable_capacity_kwh || cat.usable_capacity_kwh || 10.0);
    const kw = Number(m.rated_power_kw || cat.rated_power_kw || 5.0);
    const weight = Number(m.weight_kg || cat.weight_kg || 120);
    const isPremium = /sonnen|viessmann/i.test(mfr);
    const eurPerKwhLow = isPremium ? 720 : 480;
    const eurPerKwhHigh = isPremium ? 920 : 620;
    const priceLow = Math.round((kwh * eurPerKwhLow) / 100) * 100;
    const priceHigh = Math.round((kwh * eurPerKwhHigh) / 100) * 100;
    const annualBoostLow = Math.round((kwh * 210) / 50) * 50;
    const annualBoostHigh = Math.round((kwh * 260) / 50) * 50;

    estimatedPriceText = `~€${priceLow.toLocaleString('en-US')}–€${priceHigh.toLocaleString('en-US')} (~€${eurPerKwhLow}–€${eurPerKwhHigh}/kWh est.)`;
    estimatedKwhText = `${kwh} kWh usable · ~${annualBoostLow.toLocaleString('en-US')}–${annualBoostHigh.toLocaleString('en-US')} kWh/yr extra solar self-consumption`;

    pros.push(`${kwh} kWh usable capacity boosts solar self-consumption by ~${annualBoostLow.toLocaleString('en-US')}–${annualBoostHigh.toLocaleString('en-US')} kWh/yr`);
    pros.push(`Safe cobalt-free LFP chemistry (${m.ip_rating || cat.ip_rating || 'IP55'}) with ${kw} kW discharge power`);
    pros.push(isPremium ? 'German service ecosystem & high backup-power integration' : `Competitive cost per kWh (~€${eurPerKwhLow}–€${eurPerKwhHigh}/kWh installed est.) & modular stacking`);

    cons.push(isPremium ? `Higher upfront cost (~€${eurPerKwhLow}–€${eurPerKwhHigh}/kWh) extends amortization period` : 'Requires compatible hybrid inverter pairing for full backup/Notstrom operation');
    cons.push(`Substantial floor weight (${weight} kg) — requires level, dry indoor utility floor`);
  } else if (deviceType === 'indoor') {
    const kw = Number(m.rated_power_kw || 12.0);
    const dba = Number(m.sound_power_dba || 38);
    const hMm = Number(m.dimensions_mm?.height || 1880);
    const weight = Number(m.weight_kg || 145);
    const isSplit = String(m.system_type || '').toLowerCase().includes('separate');
    const priceLow = isSplit ? 4800 : 5200;
    const priceHigh = isSplit ? 6400 : 6900;

    estimatedPriceText = `~€${priceLow.toLocaleString('en-US')}–€${priceHigh.toLocaleString('en-US')} (indoor module est., excl. outdoor unit)`;
    estimatedKwhText = `Up to ${kw} kW heating distribution · 190–200 L DHW hot-water storage`;

    pros.push(`Quiet indoor operation (${dba} dB(A)) with zero indoor flammable refrigerant (water/glycol loop)`);
    pros.push(isSplit ? `Low-height split layout (${hMm} mm) fits tight/low-ceiling basements (<2.05 m)` : `Compact all-in-one fridge footprint (${m.dimensions_mm?.width}×${m.dimensions_mm?.depth} mm) saves boiler-room space`);
    pros.push(`Supports up to ${cat.max_flow_temp_c || 70} °C flow temp for existing radiators`);

    cons.push(isSplit ? 'Requires slightly wider wall + floor space (1150 mm total width) and extra piping' : `Tall ${hMm} mm cabinet requires >=${((cat.min_ceiling_height_mm || 2080) / 1000).toFixed(2)} m ceiling & careful stair carry-in (${weight} kg)`);
    cons.push('Price covers indoor hydronic module only — must be paired with matching outdoor unit');
  } else {
    // Outdoor Air-to-Water Heat Pump
    const kw = Number(m.rated_power_kw || 10.0);
    const scop = Number(m.scop_35c || cat.scop_35c || 4.7);
    const dba = Number(m.sound_power_dba || 50);
    const ref = String(m.refrigerant || 'R290');
    const maxFlow = Number(cat.max_flow_temp_c || 70);
    const isPremium = /viessmann|stiebel/i.test(mfr);
    const baseLow = Math.round((13000 + kw * 650 + (isPremium ? 1500 : 0)) / 500) * 500;
    const baseHigh = Math.round((baseLow + 4500) / 500) * 500;
    const annualHeatKwh = Math.round((kw * 1750) / 500) * 500;
    const annualElecKwh = Math.round((annualHeatKwh / scop) / 100) * 100;

    estimatedPriceText = `~€${baseLow.toLocaleString('en-US')}–€${baseHigh.toLocaleString('en-US')} (turnkey est. before KfW subsidy)`;
    estimatedKwhText = `~${annualElecKwh.toLocaleString('en-US')} kWh/yr electricity for ~${annualHeatKwh.toLocaleString('en-US')} kWh heat (SCOP ${scop.toFixed(2)})`;

    pros.push(`High efficiency (SCOP ${scop.toFixed(2)}): ~${annualElecKwh.toLocaleString('en-US')} kWh/yr electricity for ~${annualHeatKwh.toLocaleString('en-US')} kWh heating demand`);
    if (dba <= 48) {
      pros.push(`Very quiet ${dba} dB(A) sound power — ideal near neighbor boundaries (TA Lärm)`);
    } else {
      pros.push(`Strong ${kw} kW output with up to ${maxFlow} °C flow temp for existing radiators`);
    }
    if (ref.toUpperCase() === 'R290') {
      pros.push('Natural R290 (propane) refrigerant — eligible for extra +5% German KfW/BEG efficiency bonus');
    } else {
      pros.push(`${ref} refrigerant requires no 1.0 m propane basement-window exclusion zone`);
    }

    if (ref.toUpperCase() === 'R290') {
      cons.push('R290 requires strict >=1.0 m clearance from basement windows, light wells & drains');
    } else {
      cons.push('Uses synthetic R32 refrigerant (not eligible for the German +5% natural-refrigerant bonus)');
    }
    if (isPremium) {
      cons.push(`Higher turnkey price tier (~€${baseLow.toLocaleString('en-US')}–€${baseHigh.toLocaleString('en-US')} before subsidy) & ${m.weight_kg} kg unit weight`);
    } else if (dba >= 54) {
      cons.push(`Higher sound power (${dba} dB(A)) — verify >=${cat.min_neighbor_distance_m || 3.5} m acoustic distance to neighbors`);
    } else {
      cons.push(`Requires frost-free concrete pad & condensate drain (${m.dimensions_mm?.width}×${m.dimensions_mm?.depth} mm footprint)`);
    }
  }

  return { estimatedPriceText, estimatedKwhText, pros, cons };
}

function buildSuggestionsForDetection(collection, catalog, det, realPhotos) {
  const rec = pickBestSceneForRole(collection, det.deviceType, det.roofType);
  if (!rec) return null;

  const clientPhoto = pickBestClientPhotoForRole(realPhotos, det.deviceType);
  if (!clientPhoto) return null;

  const assets = rec.assets || {};
  const scene = rec.scene || {};
  const feas = rec.feasibility || {};
  const roleMeta = DEVICE_ROLE_META[det.deviceType] || {
    label: det.deviceType,
    shortLabel: det.deviceType,
    icon: '🔧',
  };

  const feasibleModels = (feas.recommended_models || []).filter((m) => m.fit_status !== 'not_possible');
  const photoHash = crypto.createHash('sha1').update(clientPhoto.url).digest('hex').slice(0, 8);
  const rendersDir = path.join(PLACEMENT_OUT_DIR, 'renders');

  const scored = feasibleModels.map((m) => {
    let rankScore = Number(m.score || 80);
    const customFile = `client_${photoHash}__${sanitizeSlug(m.model_id)}_placed.jpg`;
    const hasClientRender = fs.existsSync(path.join(rendersDir, customFile));
    if (hasClientRender) rankScore += 14;

    const reasons = [];
    if (det.preferredBrand && String(m.manufacturer || '').toLowerCase().includes(det.preferredBrand.toLowerCase())) {
      rankScore += 30;
      reasons.push(`Matches preferred brand (${det.preferredBrand})`);
    }
    if (det.deviceType === 'outdoor' && det.targetPowerKw) {
      const rated = Number(m.rated_power_kw || 0);
      const diff = Math.abs(rated - det.targetPowerKw);
      // Strongly align outdoor heat pump capacity to the house's target kW demand
      rankScore += Math.max(-60, 65 - diff * 7);
      if (diff <= 3.5) {
        reasons.push(`Matches ~${det.targetPowerKw} kW heat demand`);
      }
    }
    if (det.deviceType === 'outdoor' && det.noiseSensitive && Number(m.sound_power_dba || 99) <= 48) {
      rankScore += 18;
      reasons.push(`Ultra-quiet (${m.sound_power_dba} dB(A))`);
    }
    if (det.deviceType === 'roof_pv' && det.targetPvKwp && m.array_kwp) {
      const diff = Math.abs(Number(m.array_kwp) - det.targetPvKwp);
      if (diff <= 3.5) {
        rankScore += 16 - diff * 2;
        reasons.push(`${m.array_kwp} kWp array fit`);
      }
    }
    if (det.deviceType === 'pv_battery' && det.targetBatteryKwh && m.usable_capacity_kwh) {
      const diff = Math.abs(Number(m.usable_capacity_kwh) - det.targetBatteryKwh);
      if (diff <= 3.0) {
        rankScore += 18 - diff * 3;
        reasons.push(`${m.usable_capacity_kwh} kWh capacity match`);
      }
    }
    if (m.fit_status === 'possible') {
      rankScore += 6;
    }

    if (reasons.length === 0) {
      if (det.deviceType === 'roof_pv') {
        reasons.push(`${m.module_count || 0}× panels (${m.array_kwp || m.rated_power_kw} kWp, ${m.efficiency_pct || 22}% eff.)`);
      } else if (det.deviceType === 'pv_battery') {
        reasons.push(`${m.usable_capacity_kwh || 10} kWh ${m.refrigerant || 'LFP'} · ${m.weight_kg} kg`);
      } else if (Number(m.sound_power_dba || 0) > 0 && Number(m.sound_power_dba) <= 45) {
        reasons.push(`Ultra-quiet ${m.sound_power_dba} dB(A) · ${m.rated_power_kw} kW`);
      } else {
        reasons.push(`${m.rated_power_kw} kW · ${m.refrigerant || m.system_type}`);
      }
    }

    return { model: m, rankScore, customFile, hasClientRender, whyRecommended: reasons.join(' · ') };
  });

  scored.sort((a, b) => b.rankScore - a.rankScore);
  const top3 = scored.slice(0, 3);

  // STRICT ANTI-HALLUCINATION: Always use the client's actual captured photo — NEVER a stock demo house!
  const beforeImageUrl = clientPhoto.url;

  const suggestions = top3.map((entry, idx) => {
    const m = entry.model;
    const mid = m.model_id;
    const placedRel = entry.hasClientRender ? `renders/${entry.customFile}` : null;
    const cadSvgRel = assets.model_blueprints?.[mid] || assets.blueprint_svg || null;
    const techDrawRel = assets.model_drawings?.[mid] || assets.technical_drawing || null;
    const md = m.module_dimensions_mm || m.dimensions_mm || {};
    const dimsText =
      det.deviceType === 'roof_pv'
        ? `${md.length || md.depth || 1762} × ${md.width || 1134} × ${md.depth || md.height || 30} mm (per module)`
        : `${m.dimensions_mm?.width || 0} × ${m.dimensions_mm?.depth || 0} × ${m.dimensions_mm?.height || 0} mm`;

    const primaryMetric =
      det.deviceType === 'roof_pv'
        ? `${m.module_count}× panels · ${m.array_kwp} kWp`
        : det.deviceType === 'pv_battery'
          ? `${m.usable_capacity_kwh} kWh · ${m.rated_power_kw} kW`
          : `${m.rated_power_kw} kW · ${m.refrigerant || 'R290'}`;

    const profile = buildModelComparisonProfile(m, det.deviceType, catalog);

    return {
      rank: idx + 1,
      modelId: mid,
      siteId: scene.site_id,
      manufacturer: m.manufacturer,
      model: m.model,
      systemType: m.system_type || '',
      unitRole: m.unit_role || det.deviceType,
      fitStatus: m.fit_status,
      fitLabel: m.fit_status === 'possible' ? 'Fits' : 'Fits with Prep',
      score: m.score,
      whyRecommended: entry.whyRecommended,
      notes: m.notes || '',
      primaryMetric,
      estimatedPriceText: profile.estimatedPriceText,
      estimatedKwhText: profile.estimatedKwhText,
      pros: profile.pros,
      cons: profile.cons,
      specs: {
        ratedPowerKw: m.rated_power_kw ?? null,
        arrayKwp: m.array_kwp ?? null,
        moduleCount: m.module_count ?? null,
        orientation: m.orientation ?? null,
        usableCapacityKwh: m.usable_capacity_kwh ?? null,
        soundPowerDba: m.sound_power_dba ?? null,
        refrigerant: m.refrigerant || '',
        efficiencyPct: m.efficiency_pct ?? null,
        weightKg: m.weight_kg ?? null,
        dimsText,
      },
      beforeImageUrl,
      beforePhotoLabel: clientPhoto.title || clientPhoto.tag || 'Client Site Photo',
      afterImageUrl: placementAssetUrl(placedRel),
      placedRenderUrl: placementAssetUrl(placedRel),
      hasPlacedRender: Boolean(placedRel),
      cadSvgUrl: placementAssetUrl(cadSvgRel),
      technicalDrawingUrl: placementAssetUrl(techDrawRel),
      checks: (m.checks || []).slice(0, 5),
      prepSteps: m.prep_steps || [],
      visualDescription: m.visual_description || '',
    };
  });

  return {
    deviceType: det.deviceType,
    deviceTypeLabel: roleMeta.label,
    shortLabel: roleMeta.shortLabel,
    icon: roleMeta.icon,
    modelSpecified: Boolean(det.modelSpecified),
    specifiedModelText: det.specifiedModelText || '',
    preferredBrand: det.preferredBrand || null,
    evidenceQuote: det.evidenceQuote || '',
    evidenceSpeaker: det.evidenceSpeaker || '',
    siteId: scene.site_id,
    siteTitle: clientPhoto.title || clientPhoto.tag || 'Client Site Photo',
    clientPhotoUrl: clientPhoto.url,
    sceneSummary: scene.summary || '',
    areaText: `Scaled CAD Reference · ${scene.area_width_m} m × ${scene.area_depth_m} m`,
    suggestions,
  };
}

async function handlePlacementSuggest(req, res) {
  try {
    const body = await readJsonBody(req, 5 * 1024 * 1024);
    const {
      transcript = [],
      brief = null,
      scope = [],
      task = '',
      photos = [],
      forceDeviceType = '',
    } = body;

    // STRICT REAL-PHOTO GATE: If no real site photo is provided, do NOT create a client device preview or hallucinate images!
    const realPhotos = (Array.isArray(photos) ? photos : [])
      .filter((p) => {
        const u = String(p?.url || '').trim();
        return Boolean(u && !u.startsWith('blob:') && !u.startsWith('/placement-assets/originals/'));
      })
      .map((p, idx) => ({
        url: String(p.url).trim(),
        title: String(p.title || p.tag || `Site Photo ${idx + 1}`).trim(),
        tag: String(p.tag || '').trim(),
      }));

    if (realPhotos.length === 0) {
      return sendJson(res, 200, {
        ok: true,
        hasSitePhotos: false,
        reason: 'no_site_photo',
        detectionSource: 'gated',
        hasUnspecifiedDevice: false,
        groups: [],
        availableRoles: [],
      });
    }

    const collection = loadPlacementCollection();
    const catalog = loadPlacementCatalog();
    if (collection.length === 0) {
      return sendJson(res, 500, {
        ok: false,
        error: 'Placement collection is missing (placement_prototype/output/collection.json).',
      });
    }

    const availableRoles = ['outdoor', 'indoor', 'roof_pv', 'pv_battery'].filter((r) =>
      Boolean(pickBestSceneForRole(collection, r))
    );

    let detections = [];
    let detectionSource = 'manual';

    if (forceDeviceType && DEVICE_ROLE_META[forceDeviceType]) {
      detections = [
        {
          deviceType: forceDeviceType,
          modelSpecified: false,
          specifiedModelText: '',
          preferredBrand: null,
          targetPowerKw: null,
          targetPvKwp: null,
          targetBatteryKwh: null,
          noiseSensitive: false,
          roofType: null,
          evidenceQuote: '',
          evidenceSpeaker: '',
        },
      ];
    } else {
      const detRes = await detectDeviceMentionsWithGemini({ transcript, brief, scope, task });
      detections = detRes.detections;
      detectionSource = detRes.source;
    }

    const groups = [];
    for (const det of detections) {
      const group = buildSuggestionsForDetection(collection, catalog, det, realPhotos);
      if (group && group.suggestions.length > 0) {
        groups.push(group);
      }
    }

    groups.sort((a, b) => Number(a.modelSpecified) - Number(b.modelSpecified));

    return sendJson(res, 200, {
      ok: true,
      hasSitePhotos: true,
      sitePhotoCount: realPhotos.length,
      detectionSource,
      hasUnspecifiedDevice: groups.some((g) => !g.modelSpecified),
      groups,
      availableRoles: availableRoles.map((r) => ({
        deviceType: r,
        label: DEVICE_ROLE_META[r].label,
        shortLabel: DEVICE_ROLE_META[r].shortLabel,
        icon: DEVICE_ROLE_META[r].icon,
      })),
    });
  } catch (err) {
    console.error('[placement-suggest] Error:', err.message);
    return sendJson(res, 500, { ok: false, error: err.message });
  }
}

function resolveLocalImagePathFromUrl(urlStr) {
  const clean = decodeURIComponent(String(urlStr || '').split('?')[0].split('#')[0]);
  if (clean.startsWith('/placement-assets/')) {
    const p = path.resolve(PLACEMENT_OUT_DIR, clean.slice('/placement-assets/'.length).replace(/^\/+/, ''));
    if (p.startsWith(path.resolve(PLACEMENT_OUT_DIR)) && fs.existsSync(p)) return p;
  }
  if (clean.startsWith('/synced-media/')) {
    const p = path.resolve(SYNC_MEDIA_DIR, clean.slice('/synced-media/'.length).replace(/^\/+/, ''));
    if (p.startsWith(path.resolve(SYNC_MEDIA_DIR)) && fs.existsSync(p)) return p;
  }
  if (clean.startsWith('/assets/photos/')) {
    const p = path.resolve(IMAGES_DIR, clean.slice('/assets/photos/'.length).replace(/^\/+/, ''));
    if (p.startsWith(path.resolve(IMAGES_DIR)) && fs.existsSync(p)) return p;
  }
  if (clean.startsWith('/assets/cellars/')) {
    const p = path.resolve(CELLARS_DIR, clean.slice('/assets/cellars/'.length).replace(/^\/+/, ''));
    if (p.startsWith(path.resolve(CELLARS_DIR)) && fs.existsSync(p)) return p;
  }
  if (clean.startsWith('/assets/rooftops/')) {
    const p = path.resolve(ROOFTOPS_DIR, clean.slice('/assets/rooftops/'.length).replace(/^\/+/, ''));
    if (p.startsWith(path.resolve(ROOFTOPS_DIR)) && fs.existsSync(p)) return p;
  }
  if (clean.startsWith('/assets/benchmark-photos/')) {
    const p = path.resolve(BENCHMARK_IMAGES_DIR, clean.slice('/assets/benchmark-photos/'.length).replace(/^\/+/, ''));
    if (p.startsWith(path.resolve(BENCHMARK_IMAGES_DIR)) && fs.existsSync(p)) return p;
  }
  return null;
}

function extractInteractionImage(interaction) {
  if (!interaction) return null;
  if (interaction.output_image?.data) {
    return { data: interaction.output_image.data, mimeType: interaction.output_image.mime_type || 'image/jpeg' };
  }
  const steps = Array.isArray(interaction.steps) ? interaction.steps : Array.isArray(interaction.outputs) ? interaction.outputs : [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step?.type === 'image' && step?.data) {
      return { data: step.data, mimeType: step.mime_type || 'image/jpeg' };
    }
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      const img = step.content.find((c) => c?.type === 'image' && c?.data);
      if (img) return { data: img.data, mimeType: img.mime_type || 'image/jpeg' };
    }
  }
  return null;
}

async function handlePlacementRender(req, res) {
  try {
    const body = await readJsonBody(req, 5 * 1024 * 1024);
    const siteId = String(body?.siteId || '').trim();
    const modelId = String(body?.modelId || '').trim();
    const sourcePhotoUrl = String(body?.sourcePhotoUrl || '').trim();
    const force = Boolean(body?.force);

    if (!siteId || !modelId) {
      return sendJson(res, 400, { ok: false, error: 'Missing siteId or modelId' });
    }
    if (!sourcePhotoUrl) {
      return sendJson(res, 400, {
        ok: false,
        error: 'A real captured site photo is required to render a preview (no hallucinated stock scenes).',
      });
    }

    const collection = loadPlacementCollection();
    const rec = collection.find((r) => r?.scene?.site_id === siteId);
    if (!rec) {
      return sendJson(res, 404, { ok: false, error: `Unknown siteId: ${siteId}` });
    }

    const mObj = (rec.feasibility?.recommended_models || []).find((m) => m.model_id === modelId);
    if (!mObj) {
      return sendJson(res, 404, { ok: false, error: `Model ${modelId} not found in site ${siteId}` });
    }

    const rendersDir = path.join(PLACEMENT_OUT_DIR, 'renders');
    fs.mkdirSync(rendersDir, { recursive: true });

    const srcImagePath = resolveLocalImagePathFromUrl(sourcePhotoUrl);
    if (!srcImagePath || !fs.existsSync(srcImagePath)) {
      return sendJson(res, 404, { ok: false, error: `Could not locate real client photo: ${sourcePhotoUrl}` });
    }
    const photoHash = crypto.createHash('sha1').update(sourcePhotoUrl).digest('hex').slice(0, 8);
    const outFileName = `client_${photoHash}__${sanitizeSlug(modelId)}_placed.jpg`;
    const outPath = path.join(rendersDir, outFileName);
    const relUrl = `renders/${outFileName}`;

    if (fs.existsSync(outPath) && !force) {
      return sendJson(res, 200, {
        ok: true,
        cached: true,
        renderUrl: placementAssetUrl(relUrl),
        beforeImageUrl: sourcePhotoUrl,
      });
    }

    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      return sendJson(res, 500, { ok: false, error: 'GEMINI_API_KEY is not configured in .env' });
    }

    const dims = mObj.dimensions_mm || { width: 1100, depth: 500, height: 800 };
    let editPrompt = '';
    if (mObj.unit_role === 'roof_pv') {
      const modCount = mObj.module_count || 12;
      const kwp = mObj.array_kwp || mObj.rated_power_kw || 5.4;
      editPrompt =
        `Strictly edit ONLY the visible roof surface in this real photograph to show a cleanly installed ` +
        `${mObj.manufacturer} ${mObj.model} black monocrystalline solar PV array (~${modCount} panels / ${kwp} kWp max, fitted only onto the actually visible clear roof area). ` +
        `Keep neat margins around any visible skylights, chimneys, ridge, and eaves. ` +
        `CRITICAL: Do NOT hallucinate, alter, crop, or redesign the house, walls, windows, sky, trees, or camera angle — keep every pixel of the original photo intact except the added panels and natural shadows.`;
    } else {
      editPrompt =
        `Strictly edit this real site photograph to insert ONE installed ${mObj.manufacturer} ${mObj.model} ` +
        `(${dims.width} mm wide × ${dims.depth} mm deep × ${dims.height} mm tall). ` +
        `Unit appearance: ${mObj.visual_description || `${mObj.manufacturer} ${mObj.model}`}. ` +
        `Place it in the clearest realistic spot already visible in this photo at accurate physical scale with natural lighting and shadows. ` +
        `CRITICAL: Do NOT hallucinate new rooms, walls, windows, or scenery and do NOT alter the existing house, floor, or background — preserve the real photograph verbatim except for the placed unit.`;
    }

    const srcExt = path.extname(srcImagePath).toLowerCase();
    const srcMime = MIME_TYPES[srcExt] || 'image/jpeg';
    const content = [
      { type: 'text', text: editPrompt },
      { type: 'image', data: fs.readFileSync(srcImagePath).toString('base64'), mime_type: srcMime },
    ];

    console.log(`[nano-banana] Rendering ${mObj.manufacturer} ${mObj.model} onto real client photo (${outFileName})...`);
    const apiRes = await fetch(GEMINI_INTERACTIONS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        model: GEMINI_NANO_BANANA_MODEL,
        input: [{ type: 'user_input', content }],
        store: false,
        response_format: {
          type: 'image',
          mime_type: 'image/jpeg',
          image_size: '2K',
        },
      }),
    });

    const data = await apiRes.json().catch(() => ({}));
    if (!apiRes.ok) {
      throw new Error(data?.error?.message || `Nano Banana HTTP ${apiRes.status}`);
    }

    const outImg = extractInteractionImage(data);
    if (!outImg?.data) {
      throw new Error('Nano Banana did not return an image.');
    }

    fs.writeFileSync(outPath, Buffer.from(outImg.data, 'base64'));
    console.log(`[nano-banana] Saved ${relUrl}`);
    return sendJson(res, 200, {
      ok: true,
      cached: false,
      renderUrl: placementAssetUrl(relUrl),
      beforeImageUrl: sourcePhotoUrl,
    });
  } catch (err) {
    console.error('[nano-banana] Error:', err.message);
    return sendJson(res, 500, { ok: false, error: err.message });
  }
}

// ============================================================
// HTTP + Optional Local HTTPS Server
// ============================================================
function handleHttpRequest(req, res) {
  const urlPath = (req.url || '/').split('?')[0];

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    });
    res.end();
    return;
  }

  // Local LAN info & CA cert download for phone setup
  if (req.method === 'GET' && urlPath === '/api/local-info') {
    return sendJson(res, 200, buildLocalNetworkInfo());
  }
  if (req.method === 'GET' && urlPath === '/api/local-ca.crt') {
    if (!fs.existsSync(TLS_CA_PATH)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Local CA not generated yet. Run: node app/setup-local-https.mjs');
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'application/x-x509-ca-cert',
      'Content-Disposition': 'attachment; filename="evidently-local-ca.crt"',
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(TLS_CA_PATH).pipe(res);
    return;
  }

  // Phone -> Desktop real-time appraisal sync endpoints
  if (req.method === 'GET' && urlPath === '/api/appraisals/stream') {
    handleSseStream(req, res);
    return;
  }
  if (req.method === 'GET' && urlPath === '/api/appraisals') {
    return sendJson(res, 200, { ok: true, appraisals: listSyncedAppraisals() });
  }
  if (req.method === 'POST' && urlPath === '/api/appraisals') {
    handleSyncAppraisalPost(req, res);
    return;
  }
  if (req.method === 'DELETE' && urlPath.startsWith('/api/appraisals/')) {
    const id = decodeURIComponent(urlPath.slice('/api/appraisals/'.length));
    const deleted = deleteSyncedAppraisal(id);
    return sendJson(res, deleted ? 200 : 404, { ok: deleted, id });
  }

  // Health/config endpoint so the frontend knows Gradium + Gemini proxy is live
  if (urlPath === '/api/gradium/status') {
    const apiKey = getGradiumApiKey();
    const geminiKey = getGeminiApiKey();
    const resend = getResendConfig();
    return sendJson(res, 200, {
      ok: Boolean(apiKey),
      configured: Boolean(apiKey),
      geminiConfigured: Boolean(geminiKey),
      emailDirectSend: Boolean(resend.apiKey),
      geminiModels: {
        extraction: GEMINI_AUDIO_MODEL,
        calibration: GEMINI_DECISION_MODEL,
        fastFallback: GEMINI_FAST_MODEL,
      },
      region: GRADIUM_REGION,
      endpoint: GRADIUM_ASR_URL,
      sampleRate: 24000,
    });
  }

  // Gemini endpoints (Appraiser Brief parser, live provisional turn tagger, final acoustic verifier, email drafter)
  if (req.method === 'POST' && urlPath === '/api/gemini/parse-brief') {
    handleParseBrief(req, res);
    return;
  }
  if (req.method === 'POST' && urlPath === '/api/gemini/tag-turn') {
    handleTagTurn(req, res);
    return;
  }
  if (req.method === 'POST' && urlPath === '/api/gemini/verify-speakers') {
    handleVerifySpeakers(req, res);
    return;
  }
  if (req.method === 'POST' && urlPath === '/api/gemini/draft-email') {
    handleDraftHomeownerEmail(req, res);
    return;
  }
  if (req.method === 'POST' && urlPath === '/api/email/send') {
    handleSendHomeownerEmail(req, res);
    return;
  }
  if (req.method === 'POST' && urlPath === '/api/email/eml') {
    handleDownloadHomeownerEml(req, res);
    return;
  }
  if (req.method === 'GET' && urlPath === '/api/checklist/template') {
    try {
      const { raw } = getOfficialChecklistServer();
      return sendJson(res, 200, raw);
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }
  if (req.method === 'GET' && urlPath === '/api/benchmark/stats') {
    const statsPath = path.join(ROOT_DIR, 'benchmarks', 'stats_summary.json');
    if (!fs.existsSync(statsPath)) {
      return sendJson(res, 404, { ok: false, error: 'Benchmark stats not generated yet' });
    }
    try {
      const stats = JSON.parse(fs.readFileSync(statsPath, 'utf8'));
      return sendJson(res, 200, { ok: true, ...stats });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }
  if (req.method === 'GET' && urlPath === '/api/benchmark/scenarios') {
    const scPath = path.join(ROOT_DIR, 'benchmarks', 'scenarios_100.json');
    if (!fs.existsSync(scPath)) {
      return sendJson(res, 404, { ok: false, error: 'Benchmark scenarios not generated yet' });
    }
    try {
      const full = JSON.parse(fs.readFileSync(scPath, 'utf8'));
      const showcase = (full.scenarios || []).filter((s) => s.showcaseInServer);
      return sendJson(res, 200, {
        ok: true,
        totalBenchmarkScenarios: full.summary?.totalScenarios || 100,
        serverIncludedCount: showcase.length,
        scenarios: showcase,
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }
  if (req.method === 'POST' && urlPath === '/api/checklist/deduce') {
    handleDeduceChecklist(req, res);
    return;
  }
  if (req.method === 'POST' && urlPath === '/api/placement/suggest') {
    handlePlacementSuggest(req, res);
    return;
  }
  if (req.method === 'POST' && urlPath === '/api/placement/render') {
    handlePlacementRender(req, res);
    return;
  }

  const filePath = resolveStaticPath(req.url || '/');
  if (!filePath || !fs.existsSync(filePath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';

  res.writeHead(200, {
    'Content-Type': mime,
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(filePath).pipe(res);
}

function handleUpgrade(req, socket, head) {
  const urlPath = (req.url || '').split('?')[0];
  if (urlPath === '/ws/gradium-stt') {
    handleGradiumProxy(req, socket, head);
  } else {
    socket.destroy();
  }
}

const server = http.createServer(handleHttpRequest);
server.on('upgrade', handleUpgrade);

let httpsServer = null;
const hasTlsCerts = fs.existsSync(TLS_KEY_PATH) && fs.existsSync(TLS_CERT_PATH);
if (hasTlsCerts) {
  try {
    httpsServer = https.createServer(
      {
        key: fs.readFileSync(TLS_KEY_PATH),
        cert: fs.readFileSync(TLS_CERT_PATH),
      },
      handleHttpRequest
    );
    httpsServer.on('upgrade', handleUpgrade);
  } catch (err) {
    console.warn(`[tls] Failed to load local HTTPS certs: ${err.message}`);
    httpsServer = null;
  }
}

function printStartupBanner() {
  const configured = Boolean(getGradiumApiKey());
  const info = buildLocalNetworkInfo();
  console.log(`Evidently Field Appraisal (/phone) + Smart Checklist (/checklist) + Desktop (/desktop) running:`);
  console.log(`  Desktop (PC):     http://localhost:${PORT}/desktop`);
  console.log(`  Checklist (PC):   http://localhost:${PORT}/checklist`);
  console.log(`  Phone (PC test):  http://localhost:${PORT}/phone`);
  if (httpsActive) {
    console.log(`  Phone (LAN HTTPS): ${info.phoneUrl}`);
    if (info.caDownloadUrl) {
      console.log(`  Local CA Cert:     ${info.caDownloadUrl}`);
    }
  } else {
    console.log(`  Phone (LAN HTTP):  http://${info.primaryLanIp}:${PORT}/phone`);
    console.log(`  Tip: Mobile mic/camera requires HTTPS on LAN. Run: node app/setup-local-https.mjs`);
  }
  console.log(`Synced phone appraisals loaded: ${syncedAppraisals.size}`);
  console.log(`Gradium API key loaded from .env: ${configured ? 'YES' : 'NO'} (region=${GRADIUM_REGION})`);
}

server.listen(PORT, '0.0.0.0', () => {
  if (httpsServer) {
    httpsServer.listen(HTTPS_PORT, '0.0.0.0', () => {
      httpsActive = true;
      printStartupBanner();
    });
    httpsServer.on('error', (err) => {
      console.warn(`[tls] Could not listen on HTTPS port ${HTTPS_PORT}: ${err.message}`);
      httpsActive = false;
      printStartupBanner();
    });
  } else {
    printStartupBanner();
  }
});
