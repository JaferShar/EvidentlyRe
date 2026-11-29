/**
 * Local server for the Reonic Field Appraisal app (/phone)
 * with a built-in WebSocket proxy for Gradium real-time Speech-to-Text (ASR).
 *
 * Zero external dependencies — uses Node.js 24 built-in http, crypto, and WebSocket.
 */
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const APP_DIR = __dirname;
const ROOT_DIR = path.resolve(APP_DIR, '..');
const IMAGES_DIR = path.join(ROOT_DIR, 'Hackathon Images');
const DATA_DIR = path.join(ROOT_DIR, 'data_reonic_big_hack');
const PLACEMENT_DIR = path.join(ROOT_DIR, 'placement_prototype');
const PLACEMENT_OUT_DIR = path.join(PLACEMENT_DIR, 'output');
const PLACEMENT_CATALOG_PATH = path.join(PLACEMENT_DIR, 'data', 'catalog.json');
const DATA_EXPLORER_DATASET_PATH = path.join(ROOT_DIR, 'data-explorer', 'dataset.js');
const SYNCED_DIR = path.join(APP_DIR, 'synced_appraisals');
const SYNCED_INDEX_PATH = path.join(SYNCED_DIR, 'index.json');
const SYNCED_MEDIA_DIR = path.join(SYNCED_DIR, 'media');
const CERTS_DIR = path.join(APP_DIR, 'certs');
const ENV_PATH = path.join(ROOT_DIR, '.env');

const PORT = Number(process.env.PORT || 8081);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 8443);
const GRADIUM_REGION = (process.env.GRADIUM_REGION || 'eu').toLowerCase();
const GRADIUM_ASR_URL = `wss://${GRADIUM_REGION}.api.gradium.ai/api/speech/asr`;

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

const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';
const GEMINI_DECISIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/decisions';
const GEMINI_FAST_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_AUDIO_MODEL = 'gemini-4-hydrogen';
const GEMINI_DECISION_MODEL = 'gemini-decision-1';

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(obj));
}

function readJsonBody(req, maxBytes = 90 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error(`Request payload exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit`));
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

const NEGATION_TOKENS = new Set([
  'no',
  'not',
  'never',
  'none',
  'neither',
  'without',
  'dont',
  'doesnt',
  'didnt',
  'wont',
  'cant',
  'isnt',
  'arent',
  'kein',
  'keine',
  'keinen',
  'nicht',
  'niemals',
  'ohne',
]);

function normalizeForMatch(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(homeowner|appraiser|consultant|partner|customer|speaker\s*\d+)\s*:/gi, ' ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9äöüß.]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deterministic local-window span check verifying that `evidenceQuote` appears
 * in `transcript` while preserving single-digit numbers and catching negation flips.
 */
export function verifyQuoteInTranscript(quote, transcript) {
  const normQuote = normalizeForMatch(quote);
  if (!normQuote || normQuote.length < 3) return { checked: false, grounded: false, overlap: 0, negationFlip: false };
  const normTranscript = normalizeForMatch(transcript);
  if (!normTranscript) return { checked: true, grounded: false, overlap: 0, negationFlip: false };

  if (normTranscript.includes(normQuote)) {
    // Check whether an immediate negation word precedes the exact match in transcript ("not fine" quoted as "fine")
    const idx = normTranscript.indexOf(normQuote);
    const prefixWords = normTranscript.slice(Math.max(0, idx - 24), idx).trim().split(' ').slice(-2);
    const quoteHasNeg = normQuote.split(' ').some((w) => NEGATION_TOKENS.has(w));
    const prefixHasNeg = !quoteHasNeg && prefixWords.some((w) => NEGATION_TOKENS.has(w) && w !== 'no');
    return {
      checked: true,
      grounded: !prefixHasNeg,
      overlap: 1,
      negationFlip: prefixHasNeg,
    };
  }

  // Keep digits (including single-digit numbers like "6", "8") and meaningful words
  const quoteTokens = normQuote.split(' ').filter((w) => w.length >= 2 || /^\d+$/.test(w));
  if (quoteTokens.length === 0) return { checked: false, grounded: false, overlap: 0, negationFlip: false };

  const transcriptTokens = normTranscript.split(' ').filter(Boolean);
  const winSize = Math.min(transcriptTokens.length, quoteTokens.length + 4);

  let bestHits = 0;
  let bestWinStart = 0;
  for (let start = 0; start <= Math.max(0, transcriptTokens.length - 1); start += 1) {
    const end = Math.min(transcriptTokens.length, start + winSize);
    const winSet = new Set(transcriptTokens.slice(start, end));
    let hits = 0;
    for (const tok of quoteTokens) {
      if (winSet.has(tok)) hits += 1;
    }
    if (hits > bestHits) {
      bestHits = hits;
      bestWinStart = start;
      if (hits === quoteTokens.length) break;
    }
    if (end === transcriptTokens.length) break;
  }

  const bestWindow = transcriptTokens.slice(bestWinStart, bestWinStart + winSize);
  const quoteNegs = quoteTokens.filter((w) => NEGATION_TOKENS.has(w));
  const winNegs = bestWindow.filter((w) => NEGATION_TOKENS.has(w));
  const negationFlip = (quoteNegs.length === 0 && winNegs.some((w) => w !== 'no')) || (quoteNegs.length > 0 && winNegs.length === 0);

  // Also ensure numeric tokens in quote actually exist inside the matched window
  const quoteNums = quoteTokens.filter((w) => /^\d+(\.\d+)?$/.test(w));
  const winSet = new Set(bestWindow);
  const numbersGrounded = quoteNums.every((n) => winSet.has(n));

  const overlap = bestHits / quoteTokens.length;
  const grounded = overlap >= 0.65 && !negationFlip && numbersGrounded;
  return {
    checked: true,
    grounded,
    overlap: Number(overlap.toFixed(2)),
    negationFlip,
    numbersGrounded,
  };
}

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
    const body = await readJsonBody(req, 90 * 1024 * 1024);
    const { items = [], transcript = '', photos = [] } = body;

    const fillableItems = items.filter((it) => it.type !== 'Signature' && it.type !== 'Title' && it.type !== 'Description');
    if (fillableItems.length === 0) {
      return sendJson(res, 400, { ok: false, error: 'No fillable checklist items provided' });
    }

    const content = [];
    const photoManifest = [];

    for (let i = 0; i < photos.length; i++) {
      const ph = photos[i];
      let base64Data = '';
      let mimeType = ph.mimeType || 'image/jpeg';

      if (ph.dataBase64) {
        base64Data = ph.dataBase64.replace(/^data:[^;]+;base64,/, '');
      } else if (ph.url) {
        let resolved = null;
        if (ph.url.startsWith('/assets/photos/')) {
          const rel = decodeURIComponent(ph.url.slice('/assets/photos/'.length).replace(/^\/+/, ''));
          const cand = path.resolve(IMAGES_DIR, rel);
          if (cand.startsWith(path.resolve(IMAGES_DIR))) resolved = cand;
        } else if (ph.url.startsWith('/assets/synced/')) {
          const rel = decodeURIComponent(ph.url.slice('/assets/synced/'.length).replace(/^\/+/, ''));
          const cand = path.resolve(SYNCED_MEDIA_DIR, rel);
          if (cand.startsWith(path.resolve(SYNCED_MEDIA_DIR))) resolved = cand;
        } else if (ph.url.startsWith('/assets/placement/')) {
          const rel = decodeURIComponent(ph.url.slice('/assets/placement/'.length).replace(/^\/+/, ''));
          const cand = path.resolve(PLACEMENT_OUT_DIR, rel);
          if (cand.startsWith(path.resolve(PLACEMENT_OUT_DIR))) resolved = cand;
        }
        if (resolved && fs.existsSync(resolved)) {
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
        content.push({
          type: 'text',
          text: `SITE PHOTO [${photoId}] (${ph.title || 'Unlabeled field photo'}):`,
        });
        content.push({
          type: 'image',
          data: base64Data,
          mime_type: mimeType,
        });
      }
    }

    const itemSpecLines = fillableItems.map((it) => {
      const opts = Array.isArray(it.options) && it.options.length ? ` | Allowed options: [${it.options.join(', ')}]` : '';
      return `- id="${it.id}" | type=${it.type} | required=${Boolean(it.required)} | title="${it.title}"${it.description ? ` | desc="${it.description}"` : ''}${opts}`;
    });

    const prompt = [
      'You are Reonic\'s multimodal field-inspection assistant. Your job is to automatically deduce EVERY checklist item from the site-visit transcript AND the attached site photos.',
      '',
      'CHECKLIST ITEMS TO DEDUCE:',
      ...itemSpecLines,
      '',
      'AVAILABLE SITE PHOTOS:',
      photoManifest.length ? photoManifest.join('\n') : '(No photos attached)',
      '',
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
      `[gemini-checklist] Deducing ${fillableItems.length} items from transcript (${transcript.length} chars) + ${photoManifest.length} photos`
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

    // Stage 2: Calibrate every deduced checklist item in a single batch pass with
    // Gemini Decisions API (`gemini-decision-1`, 0 output tokens) + Stage 3 deterministic grounding checks.
    const itemMetaById = new Map(fillableItems.map((it) => [it.id, it]));
    const loadedPhotos = [];
    const validPhotoIdSet = new Set();
    for (let i = 0; i < content.length; i++) {
      if (content[i].type === 'image') {
        const prevText = content[i - 1]?.text || '';
        const match = prevText.match(/SITE PHOTO \[([^\]]+)\]/);
        const pid = match ? match[1] : `photo-${loadedPhotos.length + 1}`;
        validPhotoIdSet.add(pid);
        loadedPhotos.push({ id: pid, labelBlock: content[i - 1], imageBlock: content[i] });
      }
    }

    const rawResults = Array.isArray(result.results) ? result.results : [];
    const resultsById = new Map(rawResults.map((r) => [r.itemId, r]));

    let calibrationModel = GEMINI_AUDIO_MODEL;
    let calibrationUsage = null;
    let decisionAnswers = {};
    const radioKeyMaps = new Map(); // itemId -> Map(optionLabel -> optKey)
    const imageCandidateMaps = new Map(); // itemId -> loadedPhotos subset (prioritizing Stage 1 matches)

    try {
      const decisionInput = [];
      for (const lp of loadedPhotos) {
        if (lp.labelBlock) decisionInput.push(lp.labelBlock);
        decisionInput.push(lp.imageBlock);
      }
      decisionInput.push({
        type: 'text',
        text: `AVAILABLE SITE PHOTOS:\n${photoManifest.length ? photoManifest.join('\n') : '(No photos attached)'}\n\nSITE-VISIT TRANSCRIPT:\n${transcript.trim() || '(No transcript provided)'}\n`,
      });

      const questions = {};
      const hasTranscript = transcript.trim().length > 0;
      const hasPhotos = loadedPhotos.length > 0;
      const imageItemCount = Math.max(1, fillableItems.filter((it) => it.type === 'Image').length);
      const maxPhotosPerSlot = Math.max(6, Math.min(48, Math.floor(820 / imageItemCount)));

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
          const stage1Ids = new Set(Array.isArray(deduced?.matchedPhotoIds) ? deduced.matchedPhotoIds : []);
          const prioritized = [
            ...loadedPhotos.filter((lp) => stage1Ids.has(lp.id)),
            ...loadedPhotos.filter((lp) => !stage1Ids.has(lp.id)),
          ].slice(0, maxPhotosPerSlot);
          imageCandidateMaps.set(item.id, prioritized);
          prioritized.forEach((lp, idx) => {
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

      if (Object.keys(questions).length > 0) {
        const decRes = await callGeminiDecisions({ input: decisionInput, questions });
        decisionAnswers = decRes?.answers || {};
        calibrationModel = GEMINI_DECISION_MODEL;
        calibrationUsage = decRes?.usage || null;
        console.log(
          `[gemini-checklist] Calibrated ${Object.keys(questions).length} questions via ${GEMINI_DECISION_MODEL} (output_tokens=${calibrationUsage?.total_output_tokens ?? 0})`
        );
      }
    } catch (decErr) {
      console.warn(`[gemini-checklist] Decisions API calibration skipped: ${decErr.message}`);
    }

    // Stage 3: Combine calibrated probabilities with deterministic grounding checks
    const calibratedResults = rawResults.map((r) => {
      const item = itemMetaById.get(r.itemId);
      const fallbackPct = r.status === 'missing' ? 0 : normalizeConfidencePct(r.confidence, 75);

      // Deterministic check 1: valid photo IDs
      const rawMatchedIds = Array.isArray(r.matchedPhotoIds) ? r.matchedPhotoIds : [];
      const validMatchedPhotoIds = rawMatchedIds.filter((pid) => validPhotoIdSet.has(pid));
      const photoIdsValid = rawMatchedIds.length === validMatchedPhotoIds.length;

      // Deterministic check 2: verbatim/fuzzy quote grounding in transcript
      const quoteToCheck = r.evidenceQuote || r.spokenReason || '';
      const quoteCheck = verifyQuoteInTranscript(quoteToCheck, transcript);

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
        } else if (item.type === 'Image' && loadedPhotos.length > 0) {
          const photoProbs = {};
          const matchedScores = [];
          const photosToCheck = imageCandidateMaps.get(item.id) || loadedPhotos.slice(0, 16);
          photosToCheck.forEach((lp, idx) => {
            const ans = decisionAnswers[`img__${item.id}__${idx}`];
            if (ans && ans.type === 'noul') {
              const pMatch = clamp01(ans.noul, 0);
              photoProbs[lp.id] = Number(pMatch.toFixed(3));
              if (validMatchedPhotoIds.includes(lp.id)) {
                matchedScores.push(pMatch);
              }
            }
          });
          if (Object.keys(photoProbs).length > 0) {
            usedDecisionApi = true;
            probabilities = photoProbs;
            if (r.status === 'missing' || validMatchedPhotoIds.length === 0) {
              calibratedPct = 0;
            } else if (matchedScores.length > 0) {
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

      // Deterministic guardrails
      if (r.status !== 'missing') {
        if ((r.source === 'transcript' || r.source === 'both') && quoteCheck.checked && !quoteCheck.grounded) {
          calibratedPct = Math.min(calibratedPct, quoteCheck.negationFlip ? 45 : 65);
          notes.push(
            quoteCheck.negationFlip
              ? 'Negation flip detected vs transcript'
              : quoteCheck.numbersGrounded === false
                ? 'Numeric mismatch vs transcript'
                : 'Quote not verbatim in transcript'
          );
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
        matchedPhotoIds: validMatchedPhotoIds,
        confidence: calibratedPct,
        calibrated: usedDecisionApi,
        calibrationMethod: usedDecisionApi ? `${GEMINI_DECISION_MODEL} + grounding` : `${GEMINI_AUDIO_MODEL} + grounding`,
        contradictionProb,
        probabilities,
        groundingChecks: {
          quoteGrounded: quoteCheck.checked ? quoteCheck.grounded : null,
          quoteOverlap: quoteCheck.checked ? quoteCheck.overlap : null,
          negationFlip: Boolean(quoteCheck.negationFlip),
          numbersGrounded: quoteCheck.numbersGrounded ?? null,
          photoIdsValid,
          optionValid,
          notes,
        },
      };
    });

    console.log(`[gemini-checklist] Deduced & calibrated ${calibratedResults.length} items successfully`);
    return sendJson(res, 200, {
      ok: true,
      model: GEMINI_AUDIO_MODEL,
      calibrationModel,
      calibrationUsage,
      summary: result.summary,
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

let cachedHackDataset = null;

export function loadHackDataset() {
  if (cachedHackDataset) return cachedHackDataset;
  if (!fs.existsSync(DATA_EXPLORER_DATASET_PATH)) {
    throw new Error(`Dataset file not found at ${DATA_EXPLORER_DATASET_PATH}`);
  }
  const rawJs = fs.readFileSync(DATA_EXPLORER_DATASET_PATH, 'utf8');
  const eqIdx = rawJs.indexOf('=');
  if (eqIdx < 0) throw new Error('Malformed dataset.js');
  const jsonText = rawJs
    .slice(eqIdx + 1)
    .trim()
    .replace(/;\s*$/, '');
  cachedHackDataset = JSON.parse(jsonText);
  return cachedHackDataset;
}

function loadSyncedAppraisals() {
  try {
    if (!fs.existsSync(SYNCED_INDEX_PATH)) return [];
    const data = JSON.parse(fs.readFileSync(SYNCED_INDEX_PATH, 'utf8'));
    return Array.isArray(data?.appraisals) ? data.appraisals : [];
  } catch {
    return [];
  }
}

function saveSyncedAppraisals(appraisals) {
  fs.mkdirSync(SYNCED_DIR, { recursive: true });
  fs.writeFileSync(SYNCED_INDEX_PATH, JSON.stringify({ appraisals }, null, 2), 'utf8');
}

async function handleSaveAppraisal(req, res) {
  try {
    const body = await readJsonBody(req, 90 * 1024 * 1024);
    const id = body.id || `field-${Date.now().toString(36)}`;
    fs.mkdirSync(SYNCED_MEDIA_DIR, { recursive: true });

    const savedMedia = [];
    for (let i = 0; i < (body.media || []).length; i++) {
      const m = body.media[i];
      let url = m.url || '';
      const rawDataUri = m.dataBase64 || m.dataUrl || '';
      if (rawDataUri && String(rawDataUri).includes('base64,')) {
        const match = String(rawDataUri).match(/^data:([^;]+);base64,(.+)$/);
        if (match) {
          const mime = match[1];
          const ext = mime.includes('png') ? '.png' : mime.includes('webp') ? '.webp' : '.jpg';
          const fname = `${id}-ph-${i + 1}${ext}`;
          fs.writeFileSync(path.join(SYNCED_MEDIA_DIR, fname), Buffer.from(match[2], 'base64'));
          url = `/assets/synced/${fname}`;
        }
      } else if (url.startsWith('data:image/')) {
        const match = url.match(/^data:([^;]+);base64,(.+)$/);
        if (match) {
          const fname = `${id}-ph-${i + 1}.jpg`;
          fs.writeFileSync(path.join(SYNCED_MEDIA_DIR, fname), Buffer.from(match[2], 'base64'));
          url = `/assets/synced/${fname}`;
        }
      }
      if (url && !url.startsWith('blob:')) {
        savedMedia.push({
          id: m.id || `${id}-m-${i + 1}`,
          type: m.type || 'photo',
          url,
          title: m.title || (m.tag ? `${m.tag} field capture` : `Field photo #${i + 1}`),
          tag: m.tag || '',
          timeSeconds: m.timeSeconds || 0,
          qa: m.qa || 'pass',
          qaNote: m.qaNote || 'Captured on-device via /phone',
        });
      }
    }

    const record = {
      id,
      code: body.code || `REO-LIVE-${String(Date.now()).slice(-4)}`,
      customer: body.customer || body.brief?.ownerName || 'Field Homeowner',
      address: body.address || body.siteName || 'On-Site Visit',
      consultant: body.consultant || 'Field Consultant',
      visitedAt: body.visitedAt || 'Today · Live Sync',
      scopeSummary: body.task || body.brief?.task || 'Live Field Appraisal (PV + Heat Pump)',
      durationSec: Number(body.durationSec || 0),
      segments: Array.isArray(body.segments) ? body.segments : [],
      media: savedMedia,
      createdAt: new Date().toISOString(),
    };

    const existing = loadSyncedAppraisals().filter((a) => a.id !== id);
    existing.unshift(record);
    saveSyncedAppraisals(existing);

    console.log(`[sync] Saved field appraisal "${record.id}" (${record.segments.length} turns, ${savedMedia.length} photos)`);
    return sendJson(res, 200, { ok: true, appraisal: record });
  } catch (err) {
    console.error('[sync] Save error:', err.message);
    return sendJson(res, 500, { ok: false, error: err.message });
  }
}

function parsePythonJson(rawText) {
  const sanitized = String(rawText).replace(/:\s*(?:NaN|-?Infinity)\b/g, ': null');
  return JSON.parse(sanitized);
}

function handleGetPlacementCollection(_req, res) {
  try {
    const colPath = path.join(PLACEMENT_OUT_DIR, 'collection.json');
    const collection = fs.existsSync(colPath) ? parsePythonJson(fs.readFileSync(colPath, 'utf8')) : [];
    let catalog = {};
    if (fs.existsSync(PLACEMENT_CATALOG_PATH)) {
      try {
        catalog = parsePythonJson(fs.readFileSync(PLACEMENT_CATALOG_PATH, 'utf8'));
      } catch (catErr) {
        console.warn('[placement] Catalog JSON fallback:', catErr.message);
      }
    }
    return sendJson(res, 200, { ok: true, collection, catalog });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err.message });
  }
}

async function handlePlacementRender(req, res) {
  try {
    const body = await readJsonBody(req, 5 * 1024 * 1024);
    const { siteId, modelId } = body;
    if (!siteId || !modelId) {
      return sendJson(res, 400, { ok: false, error: 'Missing siteId or modelId' });
    }
    const existingRel = `renders/${siteId}__${modelId}_placed.jpg`;
    const existingFull = path.join(PLACEMENT_OUT_DIR, existingRel);
    if (fs.existsSync(existingFull) && !body.force) {
      return sendJson(res, 200, { ok: true, renderUrl: `/assets/placement/${existingRel}`, cached: true });
    }

    const venvPyWin = path.join(ROOT_DIR, '.venv', 'Scripts', 'python.exe');
    const venvPyPosix = path.join(ROOT_DIR, '.venv', 'bin', 'python');
    const pyBin = fs.existsSync(venvPyWin) ? venvPyWin : fs.existsSync(venvPyPosix) ? venvPyPosix : 'python';
    const scriptsDir = path.join(PLACEMENT_DIR, 'scripts');

    const pyCode = [
      'import json, sys',
      'from pathlib import Path',
      `sys.path.insert(0, ${JSON.stringify(scriptsDir)})`,
      'import run_pipeline as rp',
      'from schemas import SceneAnalysis',
      `site_id = ${JSON.stringify(siteId)}`,
      `model_id = ${JSON.stringify(modelId)}`,
      'rec_path = rp.ANALYSES_DIR / f"{site_id}.json"',
      'rec = json.loads(rec_path.read_text(encoding="utf-8"))',
      'scene = SceneAnalysis.model_validate(rec["scene"])',
      'm_obj = next((m for m in rec["feasibility"]["recommended_models"] if m["model_id"] == model_id), None)',
      'if m_obj is None: raise RuntimeError(f"Model {model_id} not found for {site_id}")',
      'src_img = rp.IMAGES_DIR / scene.image_filename',
      'if not src_img.exists(): src_img = rp.OUT_DIR / rec["assets"]["original_image"]',
      'ov_img = rp.RENDERS_DIR / f"{site_id}__{model_id}_overlay.jpg"',
      'out_img = rp.RENDERS_DIR / f"{site_id}__{model_id}_placed.jpg"',
      'rp.render_with_nano_banana(src_img, ov_img if ov_img.exists() else None, scene, m_obj, out_img)',
      'rel = f"renders/{out_img.name}"',
      'rec["assets"].setdefault("model_renders", {})[model_id] = rel',
      'rec_path.write_text(json.dumps(rec, indent=2, ensure_ascii=False), encoding="utf-8")',
      'col_path = rp.OUT_DIR / "collection.json"',
      'col = json.loads(col_path.read_text(encoding="utf-8"))',
      'for it in col:',
      '    if it["scene"]["site_id"] == site_id: it["assets"].setdefault("model_renders", {})[model_id] = rel',
      'col_path.write_text(json.dumps(col, indent=2, ensure_ascii=False), encoding="utf-8")',
      'print(json.dumps({"ok": True, "rel": rel}))',
    ].join('\n');

    const envVars = { ...process.env, GEMINI_API_KEY: getGeminiApiKey() };
    const outText = await new Promise((resolve, reject) => {
      const proc = spawn(pyBin, ['-c', pyCode], { cwd: scriptsDir, env: envVars });
      let stdout = '';
      let stderr = '';
      proc.stdout.on('data', (d) => { stdout += d.toString(); });
      proc.stderr.on('data', (d) => { stderr += d.toString(); });
      proc.on('close', (code) => {
        if (code === 0) resolve(stdout.trim());
        else reject(new Error(stderr.trim() || `Python exited with code ${code}`));
      });
      proc.on('error', reject);
    });

    const lines = outText.split(/\r?\n/).filter(Boolean);
    const parsed = JSON.parse(lines[lines.length - 1]);
    return sendJson(res, 200, { ok: true, renderUrl: `/assets/placement/${parsed.rel}` });
  } catch (err) {
    console.error('[placement-render] Error:', err.message);
    return sendJson(res, 500, { ok: false, error: err.message });
  }
}

function resolveStaticPath(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0].split('#')[0]);

  if (clean === '/phone' || clean === '/phone/' || clean === '/appraisal' || clean === '/appraisal/') {
    return path.join(APP_DIR, 'index.html');
  }

  if (
    clean === '/' ||
    clean === '/desktop' ||
    clean === '/desktop/' ||
    clean.startsWith('/desktop/') ||
    clean === '/evals' ||
    clean === '/evals/'
  ) {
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

  if (clean.startsWith('/assets/synced/')) {
    const rel = clean.slice('/assets/synced/'.length).replace(/^\/+/, '');
    const resolved = path.resolve(SYNCED_MEDIA_DIR, rel);
    if (resolved.startsWith(path.resolve(SYNCED_MEDIA_DIR))) return resolved;
    return null;
  }

  if (clean.startsWith('/assets/placement/')) {
    const rel = clean.slice('/assets/placement/'.length).replace(/^\/+/, '');
    const resolved = path.resolve(PLACEMENT_OUT_DIR, rel);
    if (resolved.startsWith(path.resolve(PLACEMENT_OUT_DIR))) return resolved;
    return null;
  }

  if (clean.startsWith('/assets/data/')) {
    const rel = clean.slice('/assets/data/'.length).replace(/^\/+/, '');
    const resolved = path.resolve(DATA_DIR, rel);
    if (resolved.startsWith(path.resolve(DATA_DIR))) return resolved;
    return null;
  }

  const rel = clean.replace(/^\/+/, '');
  const candidate = path.resolve(APP_DIR, rel);
  if (candidate.startsWith(path.resolve(APP_DIR)) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    return candidate;
  }

  return path.join(APP_DIR, 'desktop.html');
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
// HTTP Server
// ============================================================
function handleHttpRequest(req, res) {
  const urlPath = (req.url || '/').split('?')[0];

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    });
    res.end();
    return;
  }

  // Health/config endpoint so the frontend knows Gradium + Gemini proxy is live
  if (urlPath === '/api/gradium/status') {
    const apiKey = getGradiumApiKey();
    const geminiKey = getGeminiApiKey();
    return sendJson(res, 200, {
      ok: Boolean(apiKey),
      configured: Boolean(apiKey),
      geminiConfigured: Boolean(geminiKey),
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

  if (req.method === 'GET' && urlPath === '/api/dataset') {
    try {
      return sendJson(res, 200, { ok: true, dataset: loadHackDataset() });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (req.method === 'GET' && urlPath === '/api/placement/collection') {
    handleGetPlacementCollection(req, res);
    return;
  }

  if (req.method === 'POST' && urlPath === '/api/placement/render') {
    handlePlacementRender(req, res);
    return;
  }

  if (req.method === 'GET' && urlPath === '/api/appraisals') {
    return sendJson(res, 200, { ok: true, appraisals: loadSyncedAppraisals() });
  }

  if (req.method === 'POST' && urlPath === '/api/appraisals') {
    handleSaveAppraisal(req, res);
    return;
  }

  // Gemini endpoints (Appraiser Brief parser, live provisional turn tagger, final acoustic verifier)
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
  if (req.method === 'POST' && urlPath === '/api/checklist/deduce') {
    handleDeduceChecklist(req, res);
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

function attachWsUpgrade(srv) {
  srv.on('upgrade', (req, socket, head) => {
    const urlPath = (req.url || '').split('?')[0];
    if (urlPath === '/ws/gradium-stt') {
      handleGradiumProxy(req, socket, head);
    } else {
      socket.destroy();
    }
  });
}

const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isMainModule) {
  const server = http.createServer(handleHttpRequest);
  attachWsUpgrade(server);

  server.listen(PORT, '0.0.0.0', () => {
    const configured = Boolean(getGradiumApiKey());
    const geminiOk = Boolean(getGeminiApiKey());
    console.log(`Reonic Unified Site-Visit Copilot running at:`);
    console.log(`  Workbench (76-item + CAD): http://localhost:${PORT}/desktop`);
    console.log(`  Field Phone Capture:       http://localhost:${PORT}/phone`);
    console.log(`  Evals Scorecard:           http://localhost:${PORT}/evals`);
    console.log(`  Quick Triage Demo:         http://localhost:${PORT}/checklist`);
    console.log(`Keys loaded -> Gemini: ${geminiOk ? 'YES' : 'NO'} | Gradium: ${configured ? 'YES' : 'NO'} (${GRADIUM_REGION})`);
  });

  // Also start local HTTPS server if mobile LAN certs exist in app/certs/
  const certFile = path.join(CERTS_DIR, 'local-cert.pem');
  const keyFile = path.join(CERTS_DIR, 'local-key.pem');
  if (process.env.HTTPS !== '0' && fs.existsSync(certFile) && fs.existsSync(keyFile)) {
    try {
      const httpsServer = https.createServer(
        { cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) },
        handleHttpRequest
      );
      attachWsUpgrade(httpsServer);
      httpsServer.on('error', (err) => {
        console.warn(`[https] Optional LAN HTTPS port ${HTTPS_PORT} skipped: ${err.message}`);
      });
      httpsServer.listen(HTTPS_PORT, '0.0.0.0', () => {
        console.log(`  Mobile LAN HTTPS (/phone): https://localhost:${HTTPS_PORT}/phone`);
      });
    } catch (err) {
      console.warn(`[https] Cert init skipped: ${err.message}`);
    }
  }
}
