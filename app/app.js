// Evidently Site Appraisal — /phone route
// Focused cleanly on the 2 core field capture tasks:
// 1. Live Voice Recording + Gradium STT + Gemini Provisional & Acoustic Speaker Verification
// 2. Site Photos & Video Recording
import { GradiumSTTClient, checkGradiumAvailability, resolveGradiumProxyOrigin } from "/gradium-stt.js";
import { encodeInt16ChunksToWavBase64, audioBlobToWavBase64, computeChunksRms } from "/audio-utils.js";

const APPRAISER_ANCHOR_STORAGE_KEY = "evidently_appraiser_anchor_v1";

if (window.location.pathname === "/") {
  window.history.replaceState({}, "", "/phone");
}

const DEMO_PHOTOS = [
  { url: "/assets/photos/Gemini_Generated_Image_1l7ird1l7ird1l7i.jpeg", tag: "Meter" },
  { url: "/assets/photos/Gemini_Generated_Image_1q04fs1q04fs1q04.jpeg", tag: "Roof" },
  { url: "/assets/photos/Gemini_Generated_Image_299wuk299wuk299w.jpeg", tag: "Boiler" },
  { url: "/assets/photos/Gemini_Generated_Image_2ev91n2ev91n2ev9.jpeg", tag: "Cabinet" },
  { url: "/assets/photos/Gemini_Generated_Image_2lwd9u2lwd9u2lwd.jpeg", tag: "Heat Pump" },
  { url: "/assets/photos/Gemini_Generated_Image_3pcwxa3pcwxa3pcw.jpeg", tag: "Roof" },
  { url: "/assets/photos/Gemini_Generated_Image_5cq8xi5cq8xi5cq8.jpeg", tag: "Meter" },
  { url: "/assets/photos/Gemini_Generated_Image_63anpk63anpk63an.jpeg", tag: "Site" },
];

const QUICK_TAGS = ["Meter", "Cabinet", "Roof", "Boiler", "Heat Pump"];

const FALLBACK_DEMO_SCRIPT = [
  { speakerIdx: 0, text: "First we figure out what size PV and heat pump you need here, and whether it's doable." },
  { speakerIdx: 1, text: "Honestly, as soon as possible. The old boiler is really struggling." },
  { speakerIdx: 0, text: "Is it just the heat pump, or are you also thinking about PV on the roof?" },
  { speakerIdx: 1, text: "We'd love PV too — around 10 to 12 kWp if the south roof fits it." },
  { speakerIdx: 0, text: "Great, let's check the meter cabinet downstairs and snap the 1.8.0 reading." },
  { speakerIdx: 1, text: "Sure, it's right in the utility room next to the old gas boiler." },
];

const state = {
  inputMode: "live", // "live" | "demo"
  lang: "en-US", // "en-US" | "de-DE"
  activeTab: "transcript", // "transcript" | "capture"
  captureMode: "photo", // "photo" | "video"
  facingMode: "environment",

  running: false,
  paused: false,
  elapsedSec: 0,
  timerInterval: null,
  sessionId: null,
  sessionStartedAt: null,
  syncStatus: "idle", // "idle" | "syncing" | "synced" | "error"
  syncNote: "",

  // Homeowner follow-up email state
  homeownerEmail: "",
  emailDrafting: false,
  emailSending: false,
  emailDraft: null, // { subject, body, language, model }
  emailSentTo: "",
  emailDirectSend: false,

  // Client visual suggestions (<=3 models with CAD + Before/After)
  suggestionsData: null,
  suggestionsLoading: false,
  suggestionsGroupIdx: 0,
  suggestionsModelIdx: 0,
  suggestionsRenderingId: null,
  syncedPhotos: [], // real persisted /synced-media/... photo objects from server

  speakers: [
    { id: "spk-0", name: "Appraiser", role: "Appraiser", cls: "spk-0" },
    { id: "spk-1", name: "Homeowner", role: "Homeowner", cls: "spk-1" },
    { id: "spk-2", name: "Partner", role: "Partner", cls: "spk-2" },
  ],
  activeSpeakerIdx: 0,
  lastSpeechEndMs: 0,
  editingSegmentId: null,
  showFlaggedOnly: false,

  segments: [], // { id, timeSeconds, speakerIdx, text, rms?, status?, confidence?, needsReview?, reviewed?, reason?, userLocked? }
  media: [], // { id, type: "photo"|"video", url, timeSeconds, durationSec?, tag }
  activeMediaId: null,

  // Appraiser Pre-Appraisal Brief & Voice Anchor (persisted in localStorage)
  brief: null, // { audioBase64, mimeType, durationSec, baselineRms, transcript, task, ownerName, address, savedAt }
  briefRecording: false,
  briefClient: null,
  briefPcmChunks: [],
  briefFallbackStream: null,
  briefFallbackRecorder: null,
  briefFallbackChunks: [],
  briefTranscriptDraft: "",
  briefStartMs: 0,
  briefTimerInterval: null,

  // Audio / Speech handles
  micStream: null,
  audioRecorder: null,
  audioChunks: [],
  pcmChunks: [],
  audioCtx: null,
  analyser: null,
  waveRaf: null,
  recognition: null,
  gradiumClient: null,
  gradiumAvailable: false,
  geminiAvailable: false,
  verifyingSpeakers: false,
  verifiedByGemini: false,
  verificationNote: "",

  // Camera handles
  camStream: null,
  videoRecorder: null,
  videoChunks: [],
  videoRecording: false,
  videoStartMs: 0,
  videoTimerInterval: null,

  // Demo playback handles
  demoScript: FALLBACK_DEMO_SCRIPT,
  demoIdx: 0,
  demoPhotoIdx: 0,
  demoTimeout: null,
};

// DOM References
const $ = (id) => document.getElementById(id);
const screenIdle = $("screen-idle");
const screenActive = $("screen-active");
const screenSummary = $("screen-summary");

const siteNameInput = $("site-name-input");
const langToggle = $("lang-toggle");
const btnStart = $("btn-start-appraisal");
const mobileModeToggle = $("mobile-mode-toggle");
const mobileModeLabel = $("mobile-mode-label");

const recDot = $("rec-dot");
const liveTimer = $("live-timer");
const waveform = $("waveform");
const btnPause = $("btn-pause");
const iconPause = $("icon-pause");
const iconPlay = $("icon-play");
const btnEnd = $("btn-end");

const countTranscript = $("count-transcript");
const countMedia = $("count-media");
const panelTranscript = $("panel-transcript");
const panelCapture = $("panel-capture");

const speakerBar = $("speaker-bar");
const transcriptFeed = $("transcript-feed");
const transcriptEmpty = $("transcript-empty");
const liveCaption = $("live-caption");
const captionSpeaker = $("caption-speaker");
const captionText = $("caption-text");
const fabCamera = $("fab-camera");

const cameraPreview = $("camera-preview");
const demoPreviewImg = $("demo-preview-img");
const cameraFallback = $("camera-fallback");
const flashOverlay = $("flash-overlay");
const vfRecBadge = $("vf-rec-badge");
const vfRecTime = $("vf-rec-time");
const btnFlipCamera = $("btn-flip-camera");
const btnShutter = $("btn-shutter");
const mediaUploadInput = $("media-upload-input");
const btnOpenGallery = $("btn-open-gallery");
const lastThumbImg = $("last-thumb-img");
const thumbCount = $("thumb-count");
const mediaStrip = $("media-strip");
const captureCanvas = $("capture-canvas");

const mediaSheet = $("media-sheet");
const sheetMeta = $("sheet-meta");
const sheetStage = $("sheet-stage");
const sheetTags = $("sheet-tags");
const btnCloseSheet = $("btn-close-sheet");
const btnDeleteMedia = $("btn-delete-media");

const speakerPopover = $("speaker-popover");
const popoverList = $("popover-list");
const toastEl = $("toast");

// Helpers
function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add("hidden"), 2200);
}

function showScreen(name) {
  screenIdle.classList.toggle("active", name === "idle");
  screenActive.classList.toggle("active", name === "active");
  screenSummary.classList.toggle("active", name === "summary");
}

// Load real transcript-1.json in background for Demo Mode
async function preloadDemoTranscript() {
  try {
    const res = await fetch("/assets/data/transcript-1.json");
    if (!res.ok) return;
    const data = await res.json();
    if (Array.isArray(data.segments) && data.segments.length > 0) {
      state.demoScript = data.segments
        .filter((s) => s.text && s.text.trim().length > 10)
        .slice(0, 30)
        .map((s) => ({
          speakerIdx: s.speaker === "Speaker 2" ? 1 : 0,
          text: s.text.trim(),
        }));
    }
  } catch {
    // Keep fallback script
  }
}

// Input Mode Switching (Live Mic vs Demo Data)
function setInputMode(mode) {
  state.inputMode = mode;
  document.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.inputMode === mode);
  });
  mobileModeLabel.textContent = mode === "live" ? "Live Mic" : "Demo Data";

  if (state.running && !state.paused) {
    stopVoicePipeline();
    if (mode === "demo") {
      startDemoSpeech();
      startSimulatedWaveform();
    } else {
      startLiveVoicePipeline();
    }
    if (state.activeTab === "capture") initCamera();
  }
}

document.querySelectorAll(".mode-btn").forEach((btn) => {
  btn.addEventListener("click", () => setInputMode(btn.dataset.inputMode));
});

mobileModeToggle.addEventListener("click", () => {
  setInputMode(state.inputMode === "live" ? "demo" : "live");
});

langToggle.addEventListener("click", () => {
  state.lang = state.lang === "en-US" ? "de-DE" : "en-US";
  langToggle.textContent = state.lang === "en-US" ? "EN" : "DE";
  showToast(state.lang === "en-US" ? "Language: English" : "Sprache: Deutsch");
});

// =========================
// SPEAKER ANNOTATION UI
// =========================
function renderSpeakerBar() {
  speakerBar.innerHTML = "";
  state.speakers.forEach((spk, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `speaker-chip ${spk.cls}${idx === state.activeSpeakerIdx ? " active" : ""}`;
    btn.innerHTML = `<span class="speaker-dot"></span><span>${spk.name}</span>`;
    btn.addEventListener("click", () => {
      state.activeSpeakerIdx = idx;
      renderSpeakerBar();
      captionSpeaker.textContent = spk.name;
    });
    speakerBar.appendChild(btn);
  });

  if (state.speakers.length < 4) {
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "speaker-add";
    addBtn.title = "Add speaker";
    addBtn.textContent = "+";
    addBtn.addEventListener("click", () => {
      const nextIdx = state.speakers.length;
      state.speakers.push({
        id: `spk-${nextIdx}`,
        name: `Speaker ${nextIdx + 1}`,
        cls: `spk-${nextIdx}`,
      });
      state.activeSpeakerIdx = nextIdx;
      renderSpeakerBar();
    });
    speakerBar.appendChild(addBtn);
  }
}

function speakerRoleToIdx(role) {
  const r = String(role || "").toLowerCase();
  if (r.includes("appraiser") || r.includes("consultant")) return 0;
  if (r.includes("homeowner") || r.includes("owner") || r.includes("customer")) return 1;
  if (r.includes("partner")) return 2;
  return 0;
}

function getSpeakerRoleName(idx) {
  const spk = state.speakers[idx] || state.speakers[0];
  return spk.role || spk.name || "Appraiser";
}

function updateHomeownerSpeakerLabel() {
  const ownerName = state.brief?.ownerName?.trim();
  state.speakers[1].name = ownerName ? `Homeowner · ${ownerName}` : "Homeowner";
  renderSpeakerBar();
}

function addSegment(text, speakerIdx = state.activeSpeakerIdx, extra = {}) {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const seg = {
    id: `seg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timeSeconds: extra.timeSeconds ?? state.elapsedSec,
    speakerIdx,
    text: trimmed,
    rms: extra.rms ?? null,
    status: extra.status || "provisional", // "provisional" | "verified"
    confidence: extra.confidence ?? null,
    needsReview: Boolean(extra.needsReview),
    reviewed: Boolean(extra.reviewed),
    reason: extra.reason || "",
    userLocked: Boolean(extra.userLocked),
  };
  state.segments.push(seg);
  countTranscript.textContent = String(state.segments.length);
  renderTranscript();
  return seg;
}

function getFlaggedCount() {
  return state.segments.filter((s) => s.needsReview && !s.reviewed).length;
}

function updateVerificationUI() {
  const flaggedCount = getFlaggedCount();
  const reviewBanner = $("review-banner");
  const reviewBannerText = $("review-banner-text");
  const btnFilterFlagged = $("btn-filter-flagged");
  const verifyDot = $("verify-dot");
  const verifyStatusText = $("verify-status-text");
  const btnVerify = $("btn-verify-speakers");

  if (btnVerify) {
    btnVerify.disabled = state.verifyingSpeakers;
    btnVerify.textContent = state.verifyingSpeakers ? "Verifying…" : "Verify Speakers";
  }

  if (verifyDot && verifyStatusText) {
    if (state.verifyingSpeakers) {
      verifyDot.className = "verify-dot working";
      verifyStatusText.textContent = "Gemini verifying voices…";
    } else if (state.verifiedByGemini && flaggedCount > 0) {
      verifyDot.className = "verify-dot flagged";
      verifyStatusText.textContent = `Verified · ${flaggedCount} low-confidence to check`;
    } else if (state.verifiedByGemini) {
      verifyDot.className = "verify-dot verified";
      verifyStatusText.textContent = "Acoustically verified by Gemini";
    } else {
      verifyDot.className = "verify-dot";
      verifyStatusText.textContent = state.brief?.audioBase64
        ? "Gradium live · Anchor + Gemini provisional"
        : "Gradium live · Gemini provisional";
    }
  }

  if (reviewBanner && reviewBannerText) {
    if (flaggedCount > 0) {
      reviewBanner.classList.remove("hidden");
      reviewBannerText.textContent = `${flaggedCount} low-confidence turn${flaggedCount === 1 ? "" : "s"} — tap to confirm`;
    } else {
      reviewBanner.classList.add("hidden");
      state.showFlaggedOnly = false;
    }
  }
  if (btnFilterFlagged) {
    btnFilterFlagged.classList.toggle("active", state.showFlaggedOnly);
    btnFilterFlagged.textContent = state.showFlaggedOnly ? "Showing flagged" : "Flagged only";
  }
}

function resolveFlaggedSegment(segId, newSpeakerIdx) {
  const seg = state.segments.find((s) => s.id === segId);
  if (!seg) return;
  if (typeof newSpeakerIdx === "number") {
    seg.speakerIdx = newSpeakerIdx;
  }
  seg.needsReview = false;
  seg.reviewed = true;
  seg.userLocked = true;
  seg.status = "verified";
  renderTranscript();
  updateSummaryVerifyUI();
}

function renderTranscript() {
  transcriptEmpty.classList.toggle("hidden", state.segments.length > 0);
  transcriptFeed.querySelectorAll(".utt-card").forEach((n) => n.remove());

  const list = state.showFlaggedOnly
    ? state.segments.filter((s) => s.needsReview && !s.reviewed)
    : state.segments;

  list.forEach((seg) => {
    const spk = state.speakers[seg.speakerIdx] || state.speakers[0];
    const isFlagged = seg.needsReview && !seg.reviewed;
    const card = document.createElement("article");
    card.className = `utt-card${isFlagged ? " flagged" : ""}`;

    const meta = document.createElement("div");
    meta.className = "utt-meta";

    const metaLeft = document.createElement("div");
    metaLeft.className = "utt-meta-left";

    const spkBtn = document.createElement("button");
    spkBtn.type = "button";
    spkBtn.className = `utt-speaker-btn ${spk.cls}`;
    spkBtn.textContent = spk.name;
    spkBtn.title = "Tap to change speaker";
    spkBtn.addEventListener("click", () => openSpeakerPopover(seg.id));
    metaLeft.appendChild(spkBtn);

    if (isFlagged) {
      const badge = document.createElement("span");
      badge.className = "utt-conf flagged";
      badge.textContent = "⚠ Check";
      if (seg.reason) badge.title = seg.reason;
      metaLeft.appendChild(badge);
    } else if (seg.status === "verified" && seg.reviewed) {
      const badge = document.createElement("span");
      badge.className = "utt-conf verified";
      badge.textContent = "Confirmed";
      metaLeft.appendChild(badge);
    }

    const time = document.createElement("span");
    time.className = "utt-time";
    time.textContent = fmtTime(seg.timeSeconds);

    meta.append(metaLeft, time);

    const p = document.createElement("p");
    p.className = "utt-text";
    p.textContent = seg.text;

    card.append(meta, p);

    if (isFlagged && seg.reason) {
      const reasonEl = document.createElement("p");
      reasonEl.className = "utt-reason";
      reasonEl.textContent = seg.reason;
      card.appendChild(reasonEl);
    }

    if (isFlagged) {
      const quickBar = document.createElement("div");
      quickBar.className = "utt-quick-review";

      const lbl = document.createElement("span");
      lbl.className = "quick-review-lbl";
      lbl.textContent = "1-tap:";

      const btnApp = document.createElement("button");
      btnApp.type = "button";
      btnApp.className = "quick-chip";
      btnApp.textContent = "Appraiser";
      btnApp.addEventListener("click", () => resolveFlaggedSegment(seg.id, 0));

      const btnOwner = document.createElement("button");
      btnOwner.type = "button";
      btnOwner.className = "quick-chip";
      btnOwner.textContent = state.brief?.ownerName ? state.brief.ownerName : "Homeowner";
      btnOwner.addEventListener("click", () => resolveFlaggedSegment(seg.id, 1));

      const btnConfirm = document.createElement("button");
      btnConfirm.type = "button";
      btnConfirm.className = "quick-chip confirm";
      btnConfirm.textContent = "✓ Keep";
      btnConfirm.addEventListener("click", () => resolveFlaggedSegment(seg.id, seg.speakerIdx));

      quickBar.append(lbl, btnApp, btnOwner, btnConfirm);
      card.appendChild(quickBar);
    }

    transcriptFeed.appendChild(card);
  });

  updateVerificationUI();
  transcriptFeed.scrollTop = transcriptFeed.scrollHeight;
}

function openSpeakerPopover(segmentId) {
  state.editingSegmentId = segmentId;
  popoverList.innerHTML = "";
  state.speakers.forEach((spk, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `popover-item ${spk.cls}`;
    btn.innerHTML = `<span class="speaker-dot"></span><span>${spk.name}</span>`;
    btn.addEventListener("click", () => {
      const seg = state.segments.find((s) => s.id === state.editingSegmentId);
      if (seg) {
        seg.speakerIdx = idx;
        seg.userLocked = true;
        seg.needsReview = false;
        seg.reviewed = true;
        renderTranscript();
        updateSummaryVerifyUI();
      }
      speakerPopover.classList.add("hidden");
    });
    popoverList.appendChild(btn);
  });
  speakerPopover.classList.remove("hidden");
}

speakerPopover.addEventListener("click", (e) => {
  if (e.target === speakerPopover) speakerPopover.classList.add("hidden");
});

// =========================
// VOICE RECORDING + LIVE STT
// =========================
async function startLiveVoicePipeline() {
  // 1. Microphone audio recording + live waveform
  try {
    state.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.audioChunks = [];
    if (window.MediaRecorder) {
      state.audioRecorder = new MediaRecorder(state.micStream);
      state.audioRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) state.audioChunks.push(e.data);
      };
      state.audioRecorder.start(1000);
    }

    state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = state.audioCtx.createMediaStreamSource(state.micStream);
    state.analyser = state.audioCtx.createAnalyser();
    state.analyser.fftSize = 32;
    src.connect(state.analyser);
    animateLiveWaveform();
  } catch {
    showToast("Mic unavailable — switched to Demo");
    state.inputMode = "demo";
    document.querySelectorAll(".mode-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.inputMode === "demo");
    });
    mobileModeLabel.textContent = "Demo Data";
    startDemoSpeech();
    startSimulatedWaveform();
    return;
  }

  // 2. Prefer Gradium Real-time STT when proxy is available, else fallback to Web Speech API
  if (state.gradiumAvailable) {
    const gradiumLang = state.lang === "de-DE" ? "de" : "en,de";
    const client = new GradiumSTTClient();
    state.gradiumClient = client;

    try {
      await client.start({
        stream: state.micStream,
        language: gradiumLang,
        region: "eu",
        onReady: () => {
          showToast(state.geminiAvailable ? "Live: Gradium STT + Gemini tagging" : "Live STT: Gradium ASR");
        },
        onPcmFrame: (pcmInt16) => {
          state.pcmChunks.push(pcmInt16);
        },
        onInterim: (text) => {
          if (text.trim()) {
            const spk = state.speakers[state.activeSpeakerIdx] || state.speakers[0];
            captionSpeaker.textContent = spk.name;
            captionText.textContent = text.trim();
            liveCaption.classList.remove("hidden");
          } else {
            liveCaption.classList.add("hidden");
          }
        },
        onTurnFinal: (text, metrics = {}) => {
          const now = Date.now();
          const pauseSec = state.lastSpeechEndMs > 0 ? (now - state.lastSpeechEndMs) / 1000 : 0;
          const turnRms = metrics.avgRms || 0;

          // Instant provisional heuristic using RMS vs Appraiser anchor baseline + pause cue
          let initialSpeakerIdx = state.activeSpeakerIdx;
          if (state.brief?.baselineRms && turnRms > 0) {
            const ratio = turnRms / state.brief.baselineRms;
            if (ratio >= 0.78) initialSpeakerIdx = 0; // closer/louder -> Appraiser
            else if (ratio <= 0.55) initialSpeakerIdx = 1; // quieter/farther -> Homeowner
            else if (pauseSec > 2.8 && state.segments.length > 0) {
              initialSpeakerIdx = state.activeSpeakerIdx === 0 ? 1 : 0;
            }
          } else if (pauseSec > 3.2 && state.segments.length > 0) {
            initialSpeakerIdx = state.activeSpeakerIdx === 0 ? 1 : 0;
          }

          state.activeSpeakerIdx = initialSpeakerIdx;
          renderSpeakerBar();
          state.lastSpeechEndMs = now;

          const seg = addSegment(text, initialSpeakerIdx, { rms: turnRms, status: "provisional" });
          liveCaption.classList.add("hidden");

          // Fire fast non-blocking Gemini text-context + RMS provisional tagging
          if (seg && state.geminiAvailable) {
            provisionalTagTurnWithGemini(seg, pauseSec);
          }
        },
        onError: (msg) => {
          showToast(`Gradium STT: ${msg}`);
        },
      });
      return;
    } catch {
      state.gradiumClient = null;
      // Fall through to browser Web Speech API
    }
  }

  // Fallback: Real-time Web Speech API STT + Turn-Pause Speaker Diarization
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    showToast("Live audio recording (browser lacks Speech API)");
    return;
  }

  const rec = new SpeechRec();
  rec.lang = state.lang;
  rec.continuous = true;
  rec.interimResults = true;
  state.recognition = rec;

  rec.onresult = (event) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      const text = res[0].transcript;
      if (res.isFinal) {
        const now = Date.now();
        const pauseSec = state.lastSpeechEndMs > 0 ? (now - state.lastSpeechEndMs) / 1000 : 0;
        if (pauseSec > 3.2 && state.segments.length > 0) {
          state.activeSpeakerIdx = state.activeSpeakerIdx === 0 ? 1 : 0;
          renderSpeakerBar();
        }
        state.lastSpeechEndMs = now;
        const seg = addSegment(text, state.activeSpeakerIdx, { status: "provisional" });
        liveCaption.classList.add("hidden");
        if (seg && state.geminiAvailable) {
          provisionalTagTurnWithGemini(seg, pauseSec);
        }
      } else {
        interim += text;
      }
    }

    if (interim.trim()) {
      const spk = state.speakers[state.activeSpeakerIdx] || state.speakers[0];
      captionSpeaker.textContent = spk.name;
      captionText.textContent = interim.trim();
      liveCaption.classList.remove("hidden");
    }
  };

  rec.onerror = () => {
    // Silent restart handled by onend
  };

  rec.onend = () => {
    if (state.running && !state.paused && state.inputMode === "live" && state.recognition === rec) {
      try { rec.start(); } catch { /* ignore */ }
    }
  };

  try {
    rec.start();
  } catch {
    // Ignore double-start
  }
}

function animateLiveWaveform() {
  const bars = waveform.querySelectorAll("span");
  const data = new Uint8Array(state.analyser.frequencyBinCount);

  const tick = () => {
    if (!state.running || state.paused || !state.analyser) return;
    state.analyser.getByteFrequencyData(data);
    bars.forEach((bar, i) => {
      const v = data[i + 1] || 0;
      const h = Math.max(4, Math.min(18, Math.round((v / 255) * 18) + 4));
      bar.style.height = `${h}px`;
    });
    state.waveRaf = requestAnimationFrame(tick);
  };
  tick();
}

function startSimulatedWaveform() {
  const bars = waveform.querySelectorAll("span");
  let phase = 0;
  const tick = () => {
    if (!state.running || state.paused || state.inputMode !== "demo") return;
    phase += 0.16;
    bars.forEach((bar, i) => {
      const h = 5 + Math.round((Math.sin(phase + i * 1.1) * 0.5 + 0.5) * 12);
      bar.style.height = `${h}px`;
    });
    state.waveRaf = requestAnimationFrame(tick);
  };
  tick();
}

function startDemoSpeech() {
  clearTimeout(state.demoTimeout);
  const runNext = () => {
    if (!state.running || state.paused || state.inputMode !== "demo") return;
    const item = state.demoScript[state.demoIdx % state.demoScript.length];
    state.demoIdx += 1;

    state.activeSpeakerIdx = item.speakerIdx;
    renderSpeakerBar();
    const spk = state.speakers[item.speakerIdx] || state.speakers[0];

    // Stream words into live caption first, then commit to transcript
    const words = item.text.split(" ");
    let w = 0;
    liveCaption.classList.remove("hidden");
    captionSpeaker.textContent = spk.name;
    captionText.textContent = "";

    const typeStep = () => {
      if (!state.running || state.paused || state.inputMode !== "demo") {
        liveCaption.classList.add("hidden");
        return;
      }
      w += Math.min(2, words.length - w);
      captionText.textContent = words.slice(0, w).join(" ");
      if (w < words.length) {
        state.demoTimeout = setTimeout(typeStep, 220);
      } else {
        state.demoTimeout = setTimeout(() => {
          addSegment(item.text, item.speakerIdx);
          liveCaption.classList.add("hidden");
          state.demoTimeout = setTimeout(runNext, 1300);
        }, 380);
      }
    };
    typeStep();
  };

  state.demoTimeout = setTimeout(runNext, 650);
}

async function stopVoicePipeline() {
  cancelAnimationFrame(state.waveRaf);
  clearTimeout(state.demoTimeout);
  liveCaption.classList.add("hidden");

  const waits = [];
  if (state.gradiumClient) {
    const gc = state.gradiumClient;
    state.gradiumClient = null;
    waits.push(gc.stop().catch(() => {}));
  }
  if (state.recognition) {
    const r = state.recognition;
    state.recognition = null;
    try { r.stop(); } catch { /* ignore */ }
  }
  if (state.audioRecorder && state.audioRecorder.state !== "inactive") {
    const rec = state.audioRecorder;
    waits.push(
      new Promise((resolve) => {
        const done = () => resolve();
        rec.addEventListener("stop", done, { once: true });
        setTimeout(done, 500);
        try { rec.stop(); } catch { resolve(); }
      })
    );
  }
  if (waits.length > 0) {
    await Promise.all(waits);
  }
  if (state.micStream) {
    state.micStream.getTracks().forEach((t) => t.stop());
    state.micStream = null;
  }
  if (state.audioCtx) {
    state.audioCtx.close().catch(() => {});
    state.audioCtx = null;
    state.analyser = null;
  }
}

// =========================
// START / PAUSE / END FLOW
// =========================
async function startAppraisal() {
  if (state.briefRecording) {
    await stopBriefRecording();
  }
  state.running = true;
  state.paused = false;
  state.elapsedSec = 0;
  state.sessionId = `phone-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  state.sessionStartedAt = new Date().toISOString();
  state.syncStatus = "idle";
  state.syncNote = "";
  state.homeownerEmail = "";
  state.emailDrafting = false;
  state.emailSending = false;
  state.emailDraft = null;
  state.emailSentTo = "";
  state.suggestionsData = null;
  state.suggestionsLoading = false;
  state.suggestionsGroupIdx = 0;
  state.suggestionsModelIdx = 0;
  state.suggestionsRenderingId = null;
  state.syncedPhotos = [];
  state.segments = [];
  state.media = [];
  state.audioChunks = [];
  state.pcmChunks = [];
  state.activeSpeakerIdx = 0;
  state.lastSpeechEndMs = 0;
  state.demoIdx = 0;
  state.showFlaggedOnly = false;
  state.verifiedByGemini = false;
  state.verifyingSpeakers = false;
  state.verificationNote = "";

  liveTimer.textContent = "00:00";
  countTranscript.textContent = "0";
  countMedia.textContent = "0";
  recDot.classList.remove("paused");
  waveform.classList.remove("paused");
  iconPause.classList.remove("hidden");
  iconPlay.classList.add("hidden");

  renderSpeakerBar();
  renderTranscript();
  renderMediaStrip();
  switchTab("transcript");
  showScreen("active");

  clearInterval(state.timerInterval);
  state.timerInterval = setInterval(() => {
    if (!state.paused && state.running) {
      state.elapsedSec += 1;
      liveTimer.textContent = fmtTime(state.elapsedSec);
    }
  }, 1000);

  if (state.inputMode === "demo") {
    startDemoSpeech();
    startSimulatedWaveform();
  } else {
    await startLiveVoicePipeline();
  }
}

btnStart.addEventListener("click", startAppraisal);

btnPause.addEventListener("click", () => {
  if (!state.running) return;
  state.paused = !state.paused;
  recDot.classList.toggle("paused", state.paused);
  waveform.classList.toggle("paused", state.paused);
  iconPause.classList.toggle("hidden", state.paused);
  iconPlay.classList.toggle("hidden", !state.paused);

  if (state.paused) {
    stopVoicePipeline();
  } else {
    if (state.inputMode === "demo") {
      startDemoSpeech();
      startSimulatedWaveform();
    } else {
      startLiveVoicePipeline();
    }
  }
});

btnEnd.addEventListener("click", async () => {
  if (state.videoRecording) stopVideoRecording();
  state.running = false;
  state.paused = false;
  clearInterval(state.timerInterval);
  await stopVoicePipeline();
  stopCamera();

  $("summary-site").textContent = siteNameInput.value.trim() || "Site Appraisal";
  $("stat-duration").textContent = fmtTime(state.elapsedSec);
  $("stat-lines").textContent = String(state.segments.length);
  $("stat-media").textContent = String(state.media.length);
  resetSummaryEmailCard();
  showScreen("summary");
  updateSummaryVerifyUI();
  loadPhoneDeviceSuggestions();

  // Gently prompt the appraiser for the homeowner's email address
  const sumEmailInput = $("summary-homeowner-email");
  if (sumEmailInput && !state.homeownerEmail) {
    setTimeout(() => {
      try { sumEmailInput.focus({ preventScroll: true }); } catch { /* ignore */ }
    }, 180);
  }

  // Immediately push the completed appraisal to the local server so /desktop receives it live
  const hasAudio = state.pcmChunks.length > 0 || state.audioChunks.length > 0;
  const willVerify = Boolean(state.geminiAvailable && (hasAudio || state.segments.length > 0));
  syncAppraisalToDesktop(willVerify ? "verifying" : "stopped");

  // Automatically run Gemini acoustic speaker verification on End Appraisal
  if (willVerify) {
    verifySpeakersWithGemini();
  }
});

// Tabs
function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll(".seg-btn").forEach((btn) => {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  panelTranscript.classList.toggle("active", tab === "transcript");
  panelCapture.classList.toggle("active", tab === "capture");

  if (tab === "capture") {
    initCamera();
  } else {
    if (state.videoRecording) stopVideoRecording();
    stopCamera();
  }
}

document.querySelectorAll(".seg-btn").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

fabCamera.addEventListener("click", () => switchTab("capture"));

// =========================
// PHOTO & VIDEO CAPTURE
// =========================
async function initCamera() {
  if (state.inputMode === "demo") {
    stopCamera();
    cameraPreview.classList.add("hidden");
    cameraFallback.classList.add("hidden");
    demoPreviewImg.classList.remove("hidden");
    demoPreviewImg.src = DEMO_PHOTOS[state.demoPhotoIdx % DEMO_PHOTOS.length].url;
    return;
  }

  demoPreviewImg.classList.add("hidden");
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    cameraPreview.classList.add("hidden");
    cameraFallback.classList.remove("hidden");
    return;
  }

  try {
    stopCamera();
    state.camStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: state.facingMode, width: { ideal: 1280 }, height: { ideal: 960 } },
      audio: false,
    });
    cameraPreview.srcObject = state.camStream;
    cameraPreview.classList.remove("hidden");
    cameraFallback.classList.add("hidden");
  } catch {
    cameraPreview.classList.add("hidden");
    cameraFallback.classList.remove("hidden");
  }
}

function stopCamera() {
  if (state.camStream) {
    state.camStream.getTracks().forEach((t) => t.stop());
    state.camStream = null;
  }
  cameraPreview.srcObject = null;
}

btnFlipCamera.addEventListener("click", () => {
  if (state.inputMode === "demo") {
    state.demoPhotoIdx = (state.demoPhotoIdx + 1) % DEMO_PHOTOS.length;
    demoPreviewImg.src = DEMO_PHOTOS[state.demoPhotoIdx].url;
    return;
  }
  state.facingMode = state.facingMode === "environment" ? "user" : "environment";
  initCamera();
});

document.querySelectorAll(".vf-mode-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (state.videoRecording) stopVideoRecording();
    state.captureMode = btn.dataset.captureMode;
    document.querySelectorAll(".vf-mode-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.captureMode === state.captureMode);
    });
    btnShutter.classList.toggle("video-mode", state.captureMode === "video");
    btnShutter.setAttribute("aria-label", state.captureMode === "video" ? "Record video" : "Capture photo");
  });
});

function triggerFlash() {
  flashOverlay.classList.add("flash");
  requestAnimationFrame(() => {
    setTimeout(() => flashOverlay.classList.remove("flash"), 80);
  });
}

function capturePhoto() {
  triggerFlash();

  if (state.camStream && cameraPreview.videoWidth > 0) {
    captureCanvas.width = cameraPreview.videoWidth;
    captureCanvas.height = cameraPreview.videoHeight;
    const ctx = captureCanvas.getContext("2d");
    ctx.drawImage(cameraPreview, 0, 0);
    const dataUrl = captureCanvas.toDataURL("image/jpeg", 0.88);
    addMediaItem({ type: "photo", url: dataUrl, tag: "" });
    return;
  }

  // Demo or no webcam -> capture sample site photo cleanly
  const sample = DEMO_PHOTOS[state.demoPhotoIdx % DEMO_PHOTOS.length];
  state.demoPhotoIdx = (state.demoPhotoIdx + 1) % DEMO_PHOTOS.length;
  addMediaItem({ type: "photo", url: sample.url, tag: sample.tag });
  if (state.inputMode === "demo") {
    demoPreviewImg.src = DEMO_PHOTOS[state.demoPhotoIdx % DEMO_PHOTOS.length].url;
  }
}

function startVideoRecording() {
  if (!state.camStream || !window.MediaRecorder) {
    showToast("Camera needed for video — or upload a clip");
    return;
  }
  state.videoChunks = [];
  state.videoRecording = true;
  state.videoStartMs = Date.now();
  btnShutter.classList.add("recording");
  vfRecBadge.classList.remove("hidden");
  vfRecTime.textContent = "00:00";

  state.videoTimerInterval = setInterval(() => {
    const sec = (Date.now() - state.videoStartMs) / 1000;
    vfRecTime.textContent = fmtTime(sec);
  }, 250);

  state.videoRecorder = new MediaRecorder(state.camStream);
  state.videoRecorder.ondataavailable = (e) => {
    if (e.data.size > 0) state.videoChunks.push(e.data);
  };
  state.videoRecorder.onstop = () => {
    const blob = new Blob(state.videoChunks, { type: "video/webm" });
    const url = URL.createObjectURL(blob);
    const dur = Math.max(1, Math.round((Date.now() - state.videoStartMs) / 1000));
    addMediaItem({ type: "video", url, durationSec: dur, tag: "" });
  };
  state.videoRecorder.start();
}

function stopVideoRecording() {
  state.videoRecording = false;
  clearInterval(state.videoTimerInterval);
  btnShutter.classList.remove("recording");
  vfRecBadge.classList.add("hidden");
  if (state.videoRecorder && state.videoRecorder.state !== "inactive") {
    try { state.videoRecorder.stop(); } catch { /* ignore */ }
  }
}

btnShutter.addEventListener("click", () => {
  if (state.captureMode === "photo") {
    capturePhoto();
  } else if (state.videoRecording) {
    stopVideoRecording();
  } else {
    startVideoRecording();
  }
});

mediaUploadInput.addEventListener("change", (e) => {
  const files = Array.from(e.target.files || []);
  files.forEach((file) => {
    const url = URL.createObjectURL(file);
    const isVideo = file.type.startsWith("video/");
    addMediaItem({ type: isVideo ? "video" : "photo", url, tag: "" });
  });
  mediaUploadInput.value = "";
});

function addMediaItem({ type, url, durationSec = null, tag = "" }) {
  const item = {
    id: `med-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    type,
    url,
    timeSeconds: state.elapsedSec,
    durationSec,
    tag,
  };
  state.media.unshift(item);
  countMedia.textContent = String(state.media.length);
  renderMediaStrip();
}

function renderMediaStrip() {
  thumbCount.textContent = String(state.media.length);

  if (state.media.length === 0) {
    lastThumbImg.classList.add("hidden");
    mediaStrip.innerHTML = `<div class="media-strip-empty">Captured photos &amp; videos appear here</div>`;
    return;
  }

  const latestPhoto = state.media.find((m) => m.type === "photo");
  if (latestPhoto) {
    lastThumbImg.src = latestPhoto.url;
    lastThumbImg.classList.remove("hidden");
  }

  mediaStrip.innerHTML = "";
  state.media.forEach((item) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "media-thumb";
    if (item.type === "video") {
      btn.innerHTML = `
        <video src="${item.url}" muted playsinline></video>
        <span class="media-badge">▶ ${item.durationSec ? fmtTime(item.durationSec) : "VID"}</span>
      `;
    } else {
      btn.innerHTML = `
        <img src="${item.url}" alt="Site photo" />
        <span class="media-badge">${item.tag || fmtTime(item.timeSeconds)}</span>
      `;
    }
    btn.addEventListener("click", () => openMediaSheet(item.id));
    mediaStrip.appendChild(btn);
  });
}

btnOpenGallery.addEventListener("click", () => {
  if (state.media.length > 0) openMediaSheet(state.media[0].id);
});

// Media Lightbox Sheet
function openMediaSheet(id) {
  const item = state.media.find((m) => m.id === id);
  if (!item) return;
  state.activeMediaId = id;

  sheetMeta.textContent = `${item.type === "video" ? "Video" : "Photo"} · @ ${fmtTime(item.timeSeconds)}`;
  sheetStage.innerHTML = item.type === "video"
    ? `<video src="${item.url}" controls autoplay playsinline></video>`
    : `<img src="${item.url}" alt="Captured photo" />`;

  sheetTags.innerHTML = "";
  QUICK_TAGS.forEach((tag) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `tag-chip${item.tag === tag ? " active" : ""}`;
    btn.textContent = tag;
    btn.addEventListener("click", () => {
      item.tag = item.tag === tag ? "" : tag;
      openMediaSheet(id);
      renderMediaStrip();
    });
    sheetTags.appendChild(btn);
  });

  mediaSheet.classList.remove("hidden");
}

btnCloseSheet.addEventListener("click", () => {
  mediaSheet.classList.add("hidden");
  sheetStage.innerHTML = "";
});

btnDeleteMedia.addEventListener("click", () => {
  state.media = state.media.filter((m) => m.id !== state.activeMediaId);
  countMedia.textContent = String(state.media.length);
  renderMediaStrip();
  mediaSheet.classList.add("hidden");
  sheetStage.innerHTML = "";
});

// =========================
// SUMMARY ACTIONS
// =========================
$("btn-review").addEventListener("click", () => {
  recDot.classList.add("paused");
  waveform.classList.add("paused");
  // If there are flagged low-confidence turns, open directly in Transcript tab for 1-tap review
  switchTab("transcript");
  showScreen("active");
});

$("btn-summary-verify").addEventListener("click", () => {
  verifySpeakersWithGemini();
});

$("btn-resync-desktop").addEventListener("click", () => {
  syncAppraisalToDesktop(state.verifiedByGemini ? "verified" : "stopped");
});

function updateSummarySyncUI(status, titleText, noteText = "") {
  const card = $("summary-sync-card");
  const spinner = $("summary-sync-spinner");
  const title = $("summary-sync-title");
  const note = $("summary-sync-note");
  if (!card) return;

  state.syncStatus = status;
  state.syncNote = noteText;

  card.classList.remove("hidden", "verified", "flagged", "error");
  spinner.classList.toggle("hidden", status !== "syncing");
  title.textContent = titleText;

  if (status === "synced") {
    card.classList.add("verified");
  } else if (status === "error") {
    card.classList.add("error");
  }

  if (noteText) {
    note.textContent = noteText;
    note.classList.remove("hidden");
  } else {
    note.classList.add("hidden");
  }
}

async function blobUrlToJpegDataUrl(blobUrl, maxDim = 1600) {
  const res = await fetch(blobUrl);
  const blob = await res.blob();
  const bitmap = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = URL.createObjectURL(blob);
  });
  try {
    let w = bitmap.naturalWidth || bitmap.width;
    let h = bitmap.naturalHeight || bitmap.height;
    if (w > maxDim || h > maxDim) {
      const scale = maxDim / Math.max(w, h);
      w = Math.round(w * scale);
      h = Math.round(h * scale);
    }
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d").drawImage(bitmap, 0, 0, w, h);
    return c.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(bitmap.src);
  }
}

async function serializeMediaForSync(mediaItems) {
  const out = [];
  for (const m of mediaItems) {
    if (m.type === "video") continue;
    let url = m.url || "";
    if (url.startsWith("blob:")) {
      try {
        url = await blobUrlToJpegDataUrl(url);
      } catch {
        continue;
      }
    }
    if (!url) continue;
    out.push({
      id: m.id,
      type: "photo",
      url,
      timeSeconds: m.timeSeconds || 0,
      durationSec: m.durationSec || null,
      tag: m.tag || "",
    });
  }
  return out;
}

async function syncAppraisalToDesktop(stage = "stopped") {
  if (!state.sessionId) {
    state.sessionId = `phone-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    state.sessionStartedAt = new Date().toISOString();
  }

  updateSummarySyncUI("syncing", "Sending appraisal to Desktop…");

  try {
    const origin = await resolveGradiumProxyOrigin();
    const mediaPayload = await serializeMediaForSync(state.media);
    const siteName = siteNameInput.value.trim() || state.brief?.address || "Site Appraisal";

    const payload = {
      id: state.sessionId,
      siteName,
      ownerName: state.brief?.ownerName || "",
      homeownerEmail: state.homeownerEmail || "",
      address: state.brief?.address || siteName,
      task: state.brief?.task || "",
      durationSeconds: state.elapsedSec,
      createdAt: state.sessionStartedAt || new Date().toISOString(),
      syncStage: stage,
      verifiedByGemini: Boolean(state.verifiedByGemini),
      verificationNote: state.verificationNote || "",
      brief: state.brief
        ? {
            task: state.brief.task || "",
            ownerName: state.brief.ownerName || "",
            address: state.brief.address || "",
            transcript: state.brief.transcript || "",
            hasVoiceAnchor: Boolean(state.brief.audioBase64),
          }
        : null,
      segments: state.segments.map((s) => ({
        id: s.id,
        timeSeconds: s.timeSeconds,
        speaker: (state.speakers[s.speakerIdx] || state.speakers[0]).name,
        role: getSpeakerRoleName(s.speakerIdx),
        text: s.text,
        status: s.status || "provisional",
        confidence: typeof s.confidence === "number" ? s.confidence : null,
        needsReview: Boolean(s.needsReview && !s.reviewed),
        reviewed: Boolean(s.reviewed),
        reason: s.reason || "",
        calibrationSource: s.calibrationSource || "",
      })),
      media: mediaPayload,
    };

    const res = await fetch(`${origin}/api/appraisals`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Sync failed (HTTP ${res.status})`);
    }

    if (Array.isArray(data.appraisal?.media)) {
      state.syncedPhotos = data.appraisal.media
        .filter((m) => m?.url && m.type !== "video")
        .map((m, idx) => ({ url: m.url, tag: m.tag || "", title: m.tag || `Site Photo ${idx + 1}` }));
      loadPhoneDeviceSuggestions();
    }

    const desktopCount = Number(data.clientsNotified || 0);
    const title =
      stage === "verified"
        ? "✓ Updated on Desktop (Verified)"
        : "✓ Sent to Desktop";
    const note =
      desktopCount > 0
        ? `Delivered live to ${desktopCount} open Desktop window${desktopCount === 1 ? "" : "s"} (${payload.segments.length} turns, ${mediaPayload.length} photo${mediaPayload.length === 1 ? "" : "s"}).`
        : `Saved on local server (${payload.segments.length} turns, ${mediaPayload.length} photo${mediaPayload.length === 1 ? "" : "s"}). Open /desktop to view it.`;
    updateSummarySyncUI("synced", title, note);
    showToast(desktopCount > 0 ? "Synced live to Desktop!" : "Saved for Desktop!");
  } catch (err) {
    updateSummarySyncUI(
      "error",
      "Could not sync to Desktop",
      `${err?.message || "Server unreachable"} — tap "Send to Desktop Again" to retry.`
    );
  }
}

$("btn-export").addEventListener("click", () => {
  const payload = {
    meetingName: siteNameInput.value.trim() || "Site Appraisal",
    durationSeconds: state.elapsedSec,
    brief: state.brief
      ? {
          task: state.brief.task || null,
          ownerName: state.brief.ownerName || null,
          transcript: state.brief.transcript || null,
          hasVoiceAnchor: Boolean(state.brief.audioBase64),
        }
      : null,
    verifiedByGemini: state.verifiedByGemini,
    verificationNote: state.verificationNote || null,
    segments: state.segments.map((s) => ({
      timeSeconds: s.timeSeconds,
      speaker: (state.speakers[s.speakerIdx] || state.speakers[0]).name,
      role: getSpeakerRoleName(s.speakerIdx),
      text: s.text,
      status: s.status || "provisional",
      confidence: s.confidence,
      needsReview: Boolean(s.needsReview && !s.reviewed),
      reviewed: Boolean(s.reviewed),
      reason: s.reason || null,
    })),
    media: state.media.map((m) => ({
      id: m.id,
      type: m.type,
      timeSeconds: m.timeSeconds,
      durationSec: m.durationSec,
      tag: m.tag || null,
    })),
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "appraisal-session.json";
  a.click();
  showToast("Exported appraisal-session.json");
});

$("btn-new").addEventListener("click", () => {
  showScreen("idle");
});

// =========================
// MOBILE CLIENT DEVICE SUGGESTIONS (<= 3 MODELS: BEFORE/AFTER + CAD)
// =========================
const summarySuggestionsCard = $("summary-suggestions-card");
const summarySugTitle = $("summary-sug-title");
const summarySugBadge = $("summary-sug-badge");
const summarySugSub = $("summary-sug-sub");
const btnOpenSuggestionsSheet = $("btn-open-suggestions-sheet");
const suggestionsSheet = $("suggestions-sheet");
const btnCloseSuggestions = $("btn-close-suggestions");
const sugSheetBadge = $("sug-sheet-badge");
const sugSheetTitle = $("sug-sheet-title");
const mobSugRoles = $("mob-sug-roles");
const mobSugQuote = $("mob-sug-quote");
const mobSugPills = $("mob-sug-pills");
const mobSugStage = $("mob-sug-stage");

function getPhoneRealPhotos() {
  if (Array.isArray(state.syncedPhotos) && state.syncedPhotos.length > 0) {
    return state.syncedPhotos;
  }
  return state.media
    .filter((m) => m.type === "photo" && m.url && !m.url.startsWith("blob:") && !m.url.startsWith("data:"))
    .map((m, idx) => ({ url: m.url, tag: m.tag || "", title: m.tag || `Site Photo ${idx + 1}` }));
}

function updateSummarySuggestionsCard() {
  if (!summarySuggestionsCard) return;
  const realPhotos = getPhoneRealPhotos();
  const groups = state.suggestionsData?.groups || [];
  const unspec = groups.find((g) => !g.modelSpecified) || groups[0];
  if (realPhotos.length === 0 || !state.suggestionsData?.hasSitePhotos || !unspec || !unspec.suggestions?.length) {
    summarySuggestionsCard.classList.add("hidden");
    return;
  }
  const count = Math.min(3, unspec.suggestions.length);
  summarySuggestionsCard.classList.remove("hidden");
  summarySugTitle.textContent = `${unspec.icon} ${unspec.shortLabel} — Visual Preview`;
  summarySugBadge.textContent = unspec.modelSpecified ? `${count} Options` : `Top ${count} · Unspecified`;
  summarySugSub.textContent = unspec.modelSpecified
    ? `Show the homeowner Before/After visuals, Pros/Cons, and CAD drawings.`
    : `Homeowner named ${unspec.shortLabel} without a model — show ${count} options (Pros/Cons, CAD & Before/After on your photo).`;
}

async function loadPhoneDeviceSuggestions(forceDeviceType = "") {
  const realPhotos = getPhoneRealPhotos();
  // STRICT REAL-PHOTO GATE: If no real site photo was captured, do NOT create the client device preview!
  if (realPhotos.length === 0) {
    state.suggestionsData = { ok: true, hasSitePhotos: false, groups: [] };
    updateSummarySuggestionsCard();
    return;
  }
  if (state.suggestionsLoading) return;
  state.suggestionsLoading = true;
  try {
    const origin = await resolveGradiumProxyOrigin();
    const res = await fetch(`${origin}/api/placement/suggest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        task: state.brief?.task || "",
        brief: state.brief
          ? { task: state.brief.task || "", transcript: state.brief.transcript || "" }
          : null,
        transcript: state.segments.map((s) => ({
          speaker: (state.speakers[s.speakerIdx] || state.speakers[0]).name,
          role: getSpeakerRoleName(s.speakerIdx),
          timeSeconds: s.timeSeconds,
          text: s.text,
        })),
        photos: realPhotos,
        forceDeviceType,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) {
      state.suggestionsData = data;
      state.suggestionsGroupIdx = 0;
      state.suggestionsModelIdx = 0;
      updateSummarySuggestionsCard();
      if (!suggestionsSheet.classList.contains("hidden")) {
        renderPhoneSuggestionsSheet();
      }
    }
  } catch {
    // non-fatal
  } finally {
    state.suggestionsLoading = false;
  }
}

async function renderPhoneSuggestionNanoBanana(group, sug) {
  if (state.suggestionsRenderingId === sug.modelId) return;
  if (!sug.beforeImageUrl) {
    showToast("Capture a real site photo first");
    return;
  }
  state.suggestionsRenderingId = sug.modelId;
  renderPhoneSuggestionsSheet();
  showToast(`Rendering ${sug.manufacturer} ${sug.model} on your photo…`);
  try {
    const origin = await resolveGradiumProxyOrigin();
    const res = await fetch(`${origin}/api/placement/render`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        siteId: group.siteId,
        modelId: sug.modelId,
        sourcePhotoUrl: sug.beforeImageUrl,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.error || "Render failed");
    sug.placedRenderUrl = data.renderUrl;
    sug.afterImageUrl = data.renderUrl;
    sug.hasPlacedRender = true;
    showToast("Photorealistic preview ready!");
  } catch (err) {
    showToast(err?.message || "Could not render image");
  } finally {
    state.suggestionsRenderingId = null;
    renderPhoneSuggestionsSheet();
  }
}

function renderPhoneSuggestionsSheet() {
  const groups = state.suggestionsData?.groups || [];
  if (groups.length === 0) {
    mobSugStage.innerHTML = `<div style="font-size:13px;color:var(--ink-muted);padding:12px">Capture a site photo first to preview model options.</div>`;
    return;
  }
  const gIdx = Math.min(state.suggestionsGroupIdx, groups.length - 1);
  const group = groups[gIdx];
  const sugs = (group.suggestions || []).slice(0, 3);
  const mIdx = Math.min(state.suggestionsModelIdx, Math.max(0, sugs.length - 1));
  const sug = sugs[mIdx];

  sugSheetBadge.textContent = group.modelSpecified ? `Top ${sugs.length} Options` : `Model Unspecified · Top ${sugs.length}`;
  sugSheetTitle.textContent = `${group.icon} ${group.shortLabel}`;

  mobSugRoles.innerHTML = "";
  groups.forEach((g, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `mob-sug-chip${idx === gIdx ? " active" : ""}`;
    btn.textContent = `${g.icon} ${g.shortLabel}`;
    btn.addEventListener("click", () => {
      state.suggestionsGroupIdx = idx;
      state.suggestionsModelIdx = 0;
      renderPhoneSuggestionsSheet();
    });
    mobSugRoles.appendChild(btn);
  });

  if (group.evidenceQuote) {
    mobSugQuote.textContent = `“${group.evidenceQuote}”`;
    mobSugQuote.classList.remove("hidden");
  } else {
    mobSugQuote.classList.add("hidden");
  }

  mobSugPills.innerHTML = "";
  sugs.forEach((s, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `mob-sug-chip${idx === mIdx ? " active" : ""}`;
    btn.textContent = `#${s.rank} ${s.manufacturer} ${s.model.split(" ")[0]}`;
    btn.addEventListener("click", () => {
      state.suggestionsModelIdx = idx;
      renderPhoneSuggestionsSheet();
    });
    mobSugPills.appendChild(btn);
  });

  if (!sug) return;
  const isRendering = state.suggestionsRenderingId === sug.modelId;
  const hasRealAfter = Boolean(sug.hasPlacedRender && sug.afterImageUrl);
  const prosLis = (sug.pros || []).map((p) => `<li>${p}</li>`).join("");
  const consLis = (sug.cons || []).map((c) => `<li>${c}</li>`).join("");

  const baBlock = hasRealAfter
    ? `
      <div class="mob-ba-compare" id="mob-ba-compare">
        <img src="${sug.beforeImageUrl}" alt="Before" />
        <img src="${sug.afterImageUrl}" alt="After" class="mob-ba-after" id="mob-ba-after" />
        <div class="mob-ba-divider" id="mob-ba-divider"></div>
        <div class="mob-ba-handle" id="mob-ba-handle">⇆</div>
        <span class="mob-ba-pill left">Before (Client Photo)</span>
        <span class="mob-ba-pill right">After · ${sug.manufacturer}</span>
        <input type="range" min="0" max="100" value="50" class="mob-ba-range" id="mob-ba-range" />
      </div>
    `
    : `
      <div class="mob-ba-compare">
        <img src="${sug.beforeImageUrl}" alt="Client Photo" />
        <span class="mob-ba-pill left">Client&rsquo;s Real Photo</span>
        <span class="mob-ba-pill right">Tap ✨ Render After</span>
      </div>
    `;

  mobSugStage.innerHTML = `
    <div class="mob-sug-card">
      <div class="mob-sug-card-head">
        <div>
          <div class="mob-sug-card-title">#${sug.rank} ${sug.manufacturer} ${sug.model}</div>
          <div class="mob-sug-card-sub">${sug.primaryMetric} · ${sug.fitLabel} · ${sug.specs.dimsText}</div>
        </div>
        <button type="button" class="btn-verify-sm" id="btn-mob-nano-render" ${isRendering ? "disabled" : ""}>
          ${isRendering ? "Rendering…" : hasRealAfter ? "Re-render" : "✨ Render After"}
        </button>
      </div>
      <div class="mob-sug-metrics">
        ${sug.estimatedPriceText ? `<span class="mob-metric-pill">💶 ${sug.estimatedPriceText}</span>` : ""}
        ${sug.estimatedKwhText ? `<span class="mob-metric-pill kwh">⚡ ${sug.estimatedKwhText}</span>` : ""}
      </div>
      ${baBlock}
      ${
        prosLis || consLis
          ? `
            <div class="mob-pc-grid">
              <div class="mob-pc-box pros"><strong>✓ Pros</strong><ul>${prosLis}</ul></div>
              <div class="mob-pc-box cons"><strong>− Cons</strong><ul>${consLis}</ul></div>
            </div>
          `
          : ""
      }
    </div>

    <div class="mob-sug-card">
      <div class="mob-sug-card-head">
        <div>
          <div class="mob-sug-card-title">Top-Down CAD Plan (SVG)</div>
          <div class="mob-sug-card-sub">${group.areaText}</div>
        </div>
      </div>
      <img src="${sug.cadSvgUrl}" alt="CAD Plan" class="mob-cad-img" />
    </div>
  `;

  const range = $("mob-ba-range");
  const after = $("mob-ba-after");
  const div = $("mob-ba-divider");
  const hdl = $("mob-ba-handle");
  const syncBa = (v) => {
    const p = Math.max(0, Math.min(100, Number(v)));
    after.style.clipPath = `inset(0 0 0 ${p}%)`;
    div.style.left = `${p}%`;
    hdl.style.left = `${p}%`;
  };
  if (range) {
    syncBa(range.value);
    range.addEventListener("input", () => syncBa(range.value));
  }
  $("btn-mob-nano-render")?.addEventListener("click", () => renderPhoneSuggestionNanoBanana(group, sug));
}

btnOpenSuggestionsSheet?.addEventListener("click", () => {
  suggestionsSheet.classList.remove("hidden");
  renderPhoneSuggestionsSheet();
});

btnCloseSuggestions?.addEventListener("click", () => {
  suggestionsSheet.classList.add("hidden");
});

// =========================
// HOMEOWNER FOLLOW-UP EMAIL PROMPT & AI SUGGESTION
// =========================
const summaryEmailCard = $("summary-email-card");
const summaryEmailBadge = $("summary-email-badge");
const summaryEmailSub = $("summary-email-sub");
const summaryEmailInput = $("summary-homeowner-email");
const btnOpenEmailSheet = $("btn-open-email-sheet");

const emailSheet = $("email-sheet");
const btnCloseEmail = $("btn-close-email");
const emailToInput = $("email-to-input");
const emailLangSelect = $("email-lang-select");
const emailToneSelect = $("email-tone-select");
const emailStatusBar = $("email-status-bar");
const emailDraftSpinner = $("email-draft-spinner");
const emailStatusText = $("email-status-text");
const btnRegenerateEmail = $("btn-regenerate-email");
const emailSubjectInput = $("email-subject-input");
const emailBodyInput = $("email-body-input");
const btnEmailTabPreview = $("btn-email-tab-preview");
const btnEmailTabEdit = $("btn-email-tab-edit");
const emailPreviewWrap = $("email-preview-wrap");
const emailPreviewBody = $("email-preview-body");
const emailEditWrap = $("email-edit-wrap");
const btnEmailCopy = $("btn-email-copy");
const btnEmailSend = $("btn-email-send");

function escapeEmailPreviewHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderPhoneEmailPreview() {
  if (!emailPreviewBody) return;
  const bodyTxt = (emailBodyInput?.value || "").trim();
  const sugs = state.emailDraft?.suggestions || [];

  const proseHtml = bodyTxt
    ? bodyTxt
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => `<p>${escapeEmailPreviewHtml(p).replace(/\n/g, "<br/>")}</p>`)
        .join("")
    : `<p style="color:#6b7280">Drafting follow-up email…</p>`;

  const optsHtml = sugs.length
    ? sugs
        .map(
          (s, i) => `
          <div class="mob-mail-opt">
            <div class="mob-mail-opt-head">
              <span>${i + 1}. ${escapeEmailPreviewHtml(s.manufacturer)} ${escapeEmailPreviewHtml(s.model)}</span>
              <span>${escapeEmailPreviewHtml(s.estimatedPriceText || "")}</span>
            </div>
            <div class="mob-mail-opt-meta">${escapeEmailPreviewHtml(s.estimatedKwhText || s.primaryMetric || "")}</div>
            <div class="mob-mail-opt-pc">
              ${(s.pros || []).slice(0, 2).map((p) => `<div class="mob-mail-opt-pro">+ ${escapeEmailPreviewHtml(p)}</div>`).join("")}
              ${(s.cons || []).slice(0, 1).map((c) => `<div class="mob-mail-opt-con">&minus; ${escapeEmailPreviewHtml(c)}</div>`).join("")}
            </div>
          </div>`
        )
        .join("")
    : "";

  emailPreviewBody.innerHTML = proseHtml + optsHtml;
}

function setPhoneEmailTab(tab) {
  const isPreview = tab !== "edit";
  emailPreviewWrap?.classList.toggle("hidden", !isPreview);
  emailEditWrap?.classList.toggle("hidden", isPreview);
  btnEmailTabPreview?.classList.toggle("active", isPreview);
  btnEmailTabEdit?.classList.toggle("active", !isPreview);
  if (isPreview) renderPhoneEmailPreview();
}

function isValidEmail(val) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(val || "").trim());
}

function resetSummaryEmailCard() {
  if (!summaryEmailCard) return;
  summaryEmailInput.value = state.homeownerEmail || "";
  if (state.emailSentTo) {
    summaryEmailCard.classList.add("sent");
    summaryEmailBadge.textContent = "✓ Sent";
    summaryEmailSub.textContent = `Follow-up email prepared/sent for ${state.emailSentTo}. Tap below to view or send again.`;
    btnOpenEmailSheet.textContent = "Review / Send Again";
  } else {
    summaryEmailCard.classList.remove("sent");
    summaryEmailBadge.textContent = "AI Draft";
    summaryEmailSub.textContent = "Enter the homeowner's email address to generate a tailored follow-up summary.";
    btnOpenEmailSheet.textContent = "Generate Email Suggestion";
  }
}

function setEmailDraftStatus(mode, text) {
  if (!emailStatusBar) return;
  emailStatusBar.classList.remove("ready", "error");
  if (mode === "ready") emailStatusBar.classList.add("ready");
  if (mode === "error") emailStatusBar.classList.add("error");
  emailDraftSpinner.classList.toggle("hidden", mode !== "loading");
  emailStatusText.textContent = text;
  btnRegenerateEmail.disabled = mode === "loading";
}

function buildClientFallbackDraft(langHint) {
  const isDe = langHint === "de" || (langHint === "auto" && state.lang === "de-DE");
  const owner = state.brief?.ownerName?.trim() || "";
  const site = siteNameInput.value.trim() || state.brief?.address || (isDe ? "Ihrer Immobilie" : "your property");
  const task = state.brief?.task || (isDe ? "Vor-Ort-Termin" : "on-site appraisal");
  if (isDe) {
    return {
      subject: `Zusammenfassung Ihres Vor-Ort-Termins – ${site}`,
      body: [
        owner ? `Guten Tag ${owner},` : "Guten Tag,",
        "",
        `vielen Dank für das freundliche Gespräch und den gemeinsamen Vor-Ort-Termin (${task}) in ${site}.`,
        "Ich werte nun alle aufgenommenen Angaben und Fotos aus und melde mich in Kürze mit den passenden Systemoptionen und Ihrem Angebot bei Ihnen.",
        "",
        "Bei Rückfragen antworten Sie gerne direkt auf diese E-Mail.",
        "",
        "Mit freundlichen Grüßen",
        "Lukas Meyer",
      ].join("\n"),
    };
  }
  return {
    subject: `Summary of your on-site appraisal – ${site}`,
    body: [
      owner ? `Dear ${owner},` : "Hello,",
      "",
      `Thank you for welcoming me today for the ${task} at ${site}.`,
      "I am reviewing all notes and photos from our visit and will follow up shortly with the recommended system options and your proposal.",
      "",
      "Please reply directly if you have any questions in the meantime.",
      "",
      "Best regards,",
      "Lukas Meyer",
    ].join("\n"),
  };
}

function collectPhoneEmailContext() {
  const groups = state.suggestionsData?.groups || [];
  const activeGroup = groups[state.suggestionsGroupIdx || 0] || groups[0] || null;
  const suggestions = activeGroup ? (activeGroup.suggestions || []).slice(0, 3) : [];
  const realPhotos = getPhoneRealPhotos();
  const attachments = [];
  const seen = new Set();
  const addAtt = (label, url, kind) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    attachments.push({ cid: `img${attachments.length + 1}@evidently.local`, label, url, kind });
  };
  if (activeGroup && suggestions.length > 0) {
    if (suggestions[0]?.beforeImageUrl) addAtt("Current site", suggestions[0].beforeImageUrl, "before");
    for (const s of suggestions) {
      if (s.placedRenderUrl) addAtt(`${s.manufacturer} ${s.model} — Placement preview`, s.placedRenderUrl, "after");
      if (s.cadSvgUrl) addAtt(`${s.manufacturer} ${s.model} — Technical layout`, s.cadSvgUrl, "cad");
    }
  } else {
    for (const p of realPhotos.slice(0, 3)) addAtt(p.title || "Site photo", p.url, "photo");
  }
  return { suggestions, attachments: attachments.slice(0, 8) };
}

function renderPhoneEmailAttachments(attachments) {
  const wrap = $("mob-email-att-wrap");
  const title = $("mob-email-att-title");
  const strip = $("mob-email-att-strip");
  if (!wrap || !strip) return;
  if (!attachments || attachments.length === 0) {
    wrap.classList.add("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  title.textContent = `Included Visuals (${attachments.length} — Before/After & CAD)`;
  strip.innerHTML = attachments
    .map(
      (a) => `
      <div class="mob-email-att-chip" title="${a.label}">
        <img src="${a.url}" alt="${a.label}" />
        <span>${a.label}</span>
      </div>
    `
    )
    .join("");
}

async function generateHomeownerEmailDraft() {
  if (state.emailDrafting) return;
  state.emailDrafting = true;
  const langChoice = emailLangSelect.value === "auto"
    ? (state.lang === "de-DE" ? "de" : "auto")
    : emailLangSelect.value;
  const toneChoice = emailToneSelect.value || "friendly_professional";
  const { suggestions, attachments } = collectPhoneEmailContext();
  renderPhoneEmailAttachments(attachments);

  setEmailDraftStatus("loading", "Generating email with Pros/Cons (kWh, price) & visuals…");

  try {
    const origin = await resolveGradiumProxyOrigin();
    const siteName = siteNameInput.value.trim() || state.brief?.address || "Site Appraisal";
    const res = await fetch(`${origin}/api/gemini/draft-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        homeownerEmail: emailToInput.value.trim(),
        ownerName: state.brief?.ownerName || "",
        siteName,
        address: state.brief?.address || siteName,
        task: state.brief?.task || "",
        consultant: "Lukas Meyer",
        language: langChoice,
        tone: toneChoice,
        durationSeconds: state.elapsedSec,
        segments: state.segments.map((s) => ({
          speaker: (state.speakers[s.speakerIdx] || state.speakers[0]).name,
          role: getSpeakerRoleName(s.speakerIdx),
          text: s.text,
        })),
        media: state.media.map((m) => ({ type: m.type, tag: m.tag || "" })),
        suggestions,
        attachments,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Draft failed (HTTP ${res.status})`);
    }

    emailSubjectInput.value = data.subject || "";
    emailBodyInput.value = data.body || "";
    state.emailDraft = {
      subject: data.subject || "",
      body: data.body || "",
      language: data.language || "en",
      model: data.model || "",
      suggestions,
      attachments,
    };
    const bits = [];
    if (suggestions.length) bits.push(`${suggestions.length} options`);
    if (attachments.length) bits.push(`${attachments.length} img${attachments.length === 1 ? "" : "s"}`);
    const suffix = bits.length ? ` (${bits.join(" + ")})` : "";
    setEmailDraftStatus("ready", `✓ Ready${suffix} · editable`);
    renderPhoneEmailPreview();
  } catch (err) {
    const fb = buildClientFallbackDraft(langChoice);
    if (!emailSubjectInput.value) emailSubjectInput.value = fb.subject;
    if (!emailBodyInput.value) emailBodyInput.value = fb.body;
    setEmailDraftStatus("error", `${err?.message || "Offline"} — loaded editable template`);
    renderPhoneEmailPreview();
  } finally {
    state.emailDrafting = false;
  }
}

async function openEmailSheet({ forceRegenerate = false } = {}) {
  const entered = summaryEmailInput.value.trim();
  if (entered) {
    state.homeownerEmail = entered;
  }
  emailToInput.value = state.homeownerEmail || "";
  emailSheet.classList.remove("hidden");
  setPhoneEmailTab("preview");

  if (!emailToInput.value.trim()) {
    setTimeout(() => emailToInput.focus(), 100);
  }

  if (forceRegenerate || !emailBodyInput.value.trim()) {
    await generateHomeownerEmailDraft();
  }
}

function closeEmailSheet() {
  state.homeownerEmail = emailToInput.value.trim();
  summaryEmailInput.value = state.homeownerEmail;
  emailSheet.classList.add("hidden");
  resetSummaryEmailCard();
}

btnOpenEmailSheet?.addEventListener("click", () => {
  const email = summaryEmailInput.value.trim();
  if (!email) {
    showToast("Enter the homeowner's email address first");
    summaryEmailInput.focus();
    openEmailSheet({ forceRegenerate: !state.emailDraft });
    return;
  }
  if (!isValidEmail(email)) {
    showToast("Please enter a valid email address");
    summaryEmailInput.focus();
    return;
  }
  state.homeownerEmail = email;
  openEmailSheet({ forceRegenerate: !state.emailDraft });
});

summaryEmailInput?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    btnOpenEmailSheet?.click();
  }
});

btnCloseEmail?.addEventListener("click", closeEmailSheet);
btnEmailTabPreview?.addEventListener("click", () => setPhoneEmailTab("preview"));
btnEmailTabEdit?.addEventListener("click", () => setPhoneEmailTab("edit"));
btnRegenerateEmail?.addEventListener("click", () => generateHomeownerEmailDraft());
emailLangSelect?.addEventListener("change", () => generateHomeownerEmailDraft());
emailToneSelect?.addEventListener("change", () => generateHomeownerEmailDraft());

btnEmailCopy?.addEventListener("click", async () => {
  const text = `To: ${emailToInput.value.trim()}\nSubject: ${emailSubjectInput.value.trim()}\n\n${emailBodyInput.value.trim()}`;
  try {
    await navigator.clipboard.writeText(text);
    showToast("Email copied to clipboard!");
  } catch {
    showToast("Copy failed — select text manually");
  }
});

btnEmailSend?.addEventListener("click", async () => {
  if (state.emailSending) return;
  const to = emailToInput.value.trim();
  const subject = emailSubjectInput.value.trim();
  const body = emailBodyInput.value.trim();

  if (!isValidEmail(to)) {
    showToast("Please enter a valid homeowner email address");
    emailToInput.focus();
    return;
  }
  if (!subject || !body) {
    showToast("Please enter a subject and message");
    return;
  }

  state.homeownerEmail = to;
  summaryEmailInput.value = to;
  state.emailSending = true;
  btnEmailSend.disabled = true;
  btnEmailSend.textContent = "Sending…";

  try {
    const origin = await resolveGradiumProxyOrigin();
    const { suggestions, attachments } = collectPhoneEmailContext();
    const res = await fetch(`${origin}/api/email/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        to,
        subject,
        body,
        suggestions,
        attachments,
        language: state.emailDraft?.language || "en",
        appraisalId: state.sessionId || "",
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Send failed (HTTP ${res.status})`);
    }

    state.emailSentTo = to;
    resetSummaryEmailCard();

    const imgCount = Number.isFinite(data.embeddedImageCount) ? data.embeddedImageCount : attachments.length;
    const imgSuffix = imgCount > 0 ? ` with ${imgCount} embedded image${imgCount === 1 ? "" : "s"}` : "";

    if (data.mode === "resend") {
      setEmailDraftStatus("ready", `✓ Sent${imgSuffix} to ${to}`);
      showToast(`Email sent to ${to}`);
      setTimeout(() => closeEmailSheet(), 650);
    } else if (data.mode === "eml_opened") {
      setEmailDraftStatus("ready", `✓ Opened in mail app${imgSuffix}`);
      showToast(`Opened in mail app${imgSuffix}`);
    } else {
      const emlRes = await fetch(`${origin}/api/email/eml`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to,
          subject,
          body,
          suggestions,
          attachments,
          language: state.emailDraft?.language || "en",
        }),
      });
      if (!emlRes.ok) throw new Error(`Could not prepare .eml (HTTP ${emlRes.status})`);
      const blob = await emlRes.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "evidently-appraisal-email.eml";
      a.click();
      URL.revokeObjectURL(url);
      setEmailDraftStatus("ready", `✓ Downloaded .eml draft${imgSuffix}`);
      showToast(`Downloaded .eml draft${imgSuffix}`);
    }
  } catch (err) {
    setEmailDraftStatus("error", err?.message || "Could not prepare email draft");
    showToast(err?.message || "Could not prepare email draft");
  } finally {
    state.emailSending = false;
    btnEmailSend.disabled = false;
    btnEmailSend.textContent = state.emailDirectSend ? "Send Email" : "Open in Mail App";
  }
});

// =========================
// GRADIUM STT TEST PANEL
// =========================
const gradiumModal = $("gradium-modal");
const btnOpenGradiumTest = $("btn-open-gradium-test");
const btnDesktopGradiumTest = $("btn-desktop-gradium-test");
const gradiumStatusDot = $("gradium-status-dot");
const btnCloseGradium = $("btn-close-gradium");
const gradiumLangSelect = $("gradium-lang-select");
const gradiumRegionSelect = $("gradium-region-select");
const gradiumStatePill = $("gradium-state-pill");
const gradiumMetaInfo = $("gradium-meta-info");
const btnGradiumMic = $("btn-gradium-mic");
const gradiumIconMic = $("gradium-icon-mic");
const gradiumIconStop = $("gradium-icon-stop");
const gradiumMicLabel = $("gradium-mic-label");
const gradiumLevelBars = $("gradium-level-bars");
const gradiumVadFill = $("gradium-vad-fill");
const gradiumTranscriptBox = $("gradium-transcript-box");
const gradiumEmpty = $("gradium-empty");
const gradiumTurnsEl = $("gradium-turns");
const gradiumLiveLine = $("gradium-live-line");
const gradiumLiveText = $("gradium-live-text");
const btnGradiumCopy = $("btn-gradium-copy");
const btnGradiumClear = $("btn-gradium-clear");

const gradiumTest = {
  client: null,
  listening: false,
  turns: [],
  startMs: 0,
};

function setGradiumStatus(label, mode = "") {
  gradiumStatePill.textContent = label;
  gradiumStatePill.className = `gradium-state-pill${mode ? " " + mode : ""}`;
}

function updateGradiumButtonUI(listening) {
  gradiumTest.listening = listening;
  btnGradiumMic.classList.toggle("listening", listening);
  gradiumIconMic.classList.toggle("hidden", listening);
  gradiumIconStop.classList.toggle("hidden", !listening);
  gradiumMicLabel.textContent = listening ? "Listening… Tap to Stop" : "Start Speaking";
  gradiumLevelBars.classList.toggle("active", listening);
  if (!listening) {
    gradiumLevelBars.querySelectorAll("span").forEach((bar) => {
      bar.style.height = "4px";
    });
    gradiumVadFill.style.width = "0%";
  }
}

function renderGradiumTurns() {
  const hasContent = gradiumTest.turns.length > 0 || !gradiumLiveLine.classList.contains("hidden");
  gradiumEmpty.classList.toggle("hidden", hasContent);
  gradiumTurnsEl.innerHTML = "";

  gradiumTest.turns.forEach((turn) => {
    const item = document.createElement("div");
    item.className = "gradium-turn-item";
    const time = document.createElement("div");
    time.className = "gradium-turn-time";
    time.textContent = turn.time;
    const p = document.createElement("p");
    p.className = "gradium-turn-text";
    p.textContent = turn.text;
    item.append(time, p);
    gradiumTurnsEl.appendChild(item);
  });

  gradiumTranscriptBox.scrollTop = gradiumTranscriptBox.scrollHeight;
}

function updateGradiumLevels(level) {
  const bars = gradiumLevelBars.querySelectorAll("span");
  const mid = (bars.length - 1) / 2;
  bars.forEach((bar, idx) => {
    const falloff = 1 - Math.abs(idx - mid) / (mid + 1.5);
    const jitter = 0.75 + Math.random() * 0.5;
    const h = Math.max(4, Math.min(22, Math.round(4 + level * 18 * falloff * jitter)));
    bar.style.height = `${h}px`;
  });
}

async function startGradiumTest() {
  if (gradiumTest.listening) return;

  const language = gradiumLangSelect.value || "en,de";
  const region = gradiumRegionSelect.value || "eu";

  setGradiumStatus("Connecting…", "connecting");
  gradiumMicLabel.textContent = "Connecting…";
  btnGradiumMic.disabled = true;

  const client = new GradiumSTTClient();
  gradiumTest.client = client;
  gradiumTest.startMs = Date.now();

  try {
    await client.start({
      language,
      region,
      onReady: (info) => {
        const zone = info.residency ? info.residency.replace("best-effort; ", "") : `zone=${region}`;
        gradiumMetaInfo.textContent = `${(info.sample_rate || 24000) / 1000} kHz PCM · ${zone}`;
        setGradiumStatus("Listening", "listening");
      },
      onLevel: (lvl) => {
        if (gradiumTest.listening) updateGradiumLevels(lvl);
      },
      onVad: ({ speakingProb }) => {
        if (gradiumTest.listening) {
          gradiumVadFill.style.width = `${Math.round(speakingProb * 100)}%`;
        }
      },
      onInterim: (text) => {
        const clean = text.trim();
        if (clean) {
          gradiumLiveText.textContent = clean;
          gradiumLiveLine.classList.remove("hidden");
          gradiumEmpty.classList.add("hidden");
          gradiumTranscriptBox.scrollTop = gradiumTranscriptBox.scrollHeight;
        } else {
          gradiumLiveLine.classList.add("hidden");
          gradiumLiveText.textContent = "";
        }
      },
      onTurnFinal: (text) => {
        const elapsed = (Date.now() - gradiumTest.startMs) / 1000;
        gradiumTest.turns.push({
          time: fmtTime(elapsed),
          text,
        });
        gradiumLiveLine.classList.add("hidden");
        gradiumLiveText.textContent = "";
        renderGradiumTurns();
      },
      onError: (msg) => {
        setGradiumStatus("Error", "error");
        showToast(msg);
      },
      onClose: () => {
        updateGradiumButtonUI(false);
        if (!gradiumStatePill.classList.contains("error")) {
          setGradiumStatus("Stopped");
        }
      },
    });

    btnGradiumMic.disabled = false;
    updateGradiumButtonUI(true);
    setGradiumStatus("Listening", "listening");
  } catch (err) {
    btnGradiumMic.disabled = false;
    gradiumTest.client = null;
    updateGradiumButtonUI(false);
    setGradiumStatus("Error", "error");
    showToast(err?.message || "Could not start microphone or Gradium STT");
  }
}

async function stopGradiumTest() {
  if (!gradiumTest.client) {
    updateGradiumButtonUI(false);
    return;
  }
  const client = gradiumTest.client;
  gradiumTest.client = null;
  setGradiumStatus("Finishing…", "connecting");
  await client.stop();
  updateGradiumButtonUI(false);
  setGradiumStatus("Ready");
}

function openGradiumModal() {
  gradiumModal.classList.remove("hidden");
  renderGradiumTurns();
}

async function closeGradiumModal() {
  if (gradiumTest.listening || gradiumTest.client) {
    await stopGradiumTest();
  }
  gradiumModal.classList.add("hidden");
}

btnOpenGradiumTest?.addEventListener("click", openGradiumModal);
btnDesktopGradiumTest?.addEventListener("click", openGradiumModal);
btnCloseGradium?.addEventListener("click", closeGradiumModal);

btnGradiumMic.addEventListener("click", () => {
  if (gradiumTest.listening) {
    stopGradiumTest();
  } else {
    startGradiumTest();
  }
});

btnGradiumCopy.addEventListener("click", async () => {
  const parts = gradiumTest.turns.map((t) => t.text);
  const live = gradiumLiveText.textContent.trim();
  if (live) parts.push(live);
  const fullText = parts.join("\n").trim();
  if (!fullText) {
    showToast("Nothing to copy yet");
    return;
  }
  try {
    await navigator.clipboard.writeText(fullText);
    showToast("Transcript copied!");
  } catch {
    showToast("Copy failed — select text manually");
  }
});

btnGradiumClear.addEventListener("click", () => {
  gradiumTest.turns = [];
  gradiumLiveLine.classList.add("hidden");
  gradiumLiveText.textContent = "";
  renderGradiumTurns();
});

// =========================
// APPRAISER PRE-APPRAISAL BRIEF & VOICE ANCHOR (localStorage)
// =========================
const briefCard = $("brief-card");
const briefKicker = $("brief-kicker");
const briefQuestion = $("brief-question");
const briefMeta = $("brief-meta");
const briefTaskPill = $("brief-task-pill");
const briefOwnerPill = $("brief-owner-pill");
const briefLive = $("brief-live");
const briefLiveText = $("brief-live-text");
const briefTimerEl = $("brief-timer");
const btnBriefRecord = $("btn-brief-record");
const briefIconMic = $("brief-icon-mic");
const briefIconStop = $("brief-icon-stop");
const briefBtnLabel = $("brief-btn-label");
const btnBriefClear = $("btn-brief-clear");

function loadSavedBrief() {
  try {
    const raw = localStorage.getItem(APPRAISER_ANCHOR_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && (parsed.audioBase64 || parsed.task || parsed.ownerName)) {
      return parsed;
    }
  } catch {
    // ignore corrupt storage
  }
  return null;
}

function saveBriefToStorage(briefObj) {
  try {
    localStorage.setItem(APPRAISER_ANCHOR_STORAGE_KEY, JSON.stringify(briefObj));
    return true;
  } catch {
    // Retry without audio only if quota exceeded
    try {
      const compact = { ...briefObj, audioBase64: "" };
      localStorage.setItem(APPRAISER_ANCHOR_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // ignore
    }
    return false;
  }
}

function renderBriefCard() {
  const b = state.brief;
  briefCard.classList.toggle("recording", state.briefRecording);
  briefCard.classList.toggle("saved", !state.briefRecording && Boolean(b));
  btnBriefRecord.classList.toggle("recording", state.briefRecording);
  briefIconMic.classList.toggle("hidden", state.briefRecording);
  briefIconStop.classList.toggle("hidden", !state.briefRecording);
  briefLive.classList.toggle("hidden", !state.briefRecording);

  if (state.briefRecording) {
    briefKicker.textContent = "Recording Appraiser Brief";
    briefQuestion.textContent = "What's today's task & who is the homeowner?";
    briefBtnLabel.textContent = "Stop & save brief";
    btnBriefClear.classList.add("hidden");
    briefMeta.classList.add("hidden");
    return;
  }

  if (b) {
    const durLabel = b.durationSec ? ` (${b.durationSec.toFixed(1)}s)` : "";
    briefKicker.textContent = b.audioBase64 ? `✓ Voice Anchor Saved${durLabel}` : "✓ Today's Brief Saved";
    briefQuestion.textContent = b.transcript || "Appraiser voice & task ready for verification";
    briefBtnLabel.textContent = "Re-record brief";
    btnBriefClear.classList.remove("hidden");

    const hasTask = Boolean(b.task);
    const hasOwner = Boolean(b.ownerName);
    briefMeta.classList.toggle("hidden", !hasTask && !hasOwner);
    briefTaskPill.classList.toggle("hidden", !hasTask);
    briefOwnerPill.classList.toggle("hidden", !hasOwner);
    if (hasTask) briefTaskPill.textContent = `Task: ${b.task}`;
    if (hasOwner) briefOwnerPill.textContent = `Owner: ${b.ownerName}`;
  } else {
    briefKicker.textContent = "Optional Voice Brief";
    briefQuestion.textContent = "What's today's task & who is the homeowner?";
    briefBtnLabel.textContent = "Record brief & voice anchor";
    btnBriefClear.classList.add("hidden");
    briefMeta.classList.add("hidden");
  }
}

async function startBriefRecording() {
  if (state.briefRecording) return;
  state.briefRecording = true;
  state.briefPcmChunks = [];
  state.briefFallbackChunks = [];
  state.briefTranscriptDraft = "";
  state.briefStartMs = Date.now();
  briefLiveText.textContent = "Listening… tell me today's task & owner name";
  briefTimerEl.textContent = "00:00";
  renderBriefCard();

  clearInterval(state.briefTimerInterval);
  state.briefTimerInterval = setInterval(() => {
    const sec = (Date.now() - state.briefStartMs) / 1000;
    briefTimerEl.textContent = fmtTime(sec);
    // Gentle auto-stop at 20 seconds so localStorage clip stays compact
    if (sec >= 20 && state.briefRecording) {
      stopBriefRecording();
    }
  }, 250);

  if (state.gradiumAvailable) {
    const client = new GradiumSTTClient();
    state.briefClient = client;
    try {
      const lang = state.lang === "de-DE" ? "de" : "en,de";
      await client.start({
        language: lang,
        region: "eu",
        onPcmFrame: (pcm) => {
          state.briefPcmChunks.push(pcm);
        },
        onInterim: (txt) => {
          const combined = [state.briefTranscriptDraft, txt].filter(Boolean).join(" ").trim();
          if (combined) briefLiveText.textContent = combined;
        },
        onTurnFinal: (txt) => {
          state.briefTranscriptDraft = [state.briefTranscriptDraft, txt].filter(Boolean).join(" ").trim();
          if (state.briefTranscriptDraft) briefLiveText.textContent = state.briefTranscriptDraft;
        },
        onError: () => {},
      });
      return;
    } catch {
      state.briefClient = null;
    }
  }

  // Fallback: MediaRecorder directly if Gradium proxy is offline
  try {
    state.briefFallbackStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.briefFallbackRecorder = new MediaRecorder(state.briefFallbackStream);
    state.briefFallbackRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) state.briefFallbackChunks.push(e.data);
    };
    state.briefFallbackRecorder.start(250);
  } catch {
    clearInterval(state.briefTimerInterval);
    state.briefRecording = false;
    renderBriefCard();
    showToast("Microphone access needed for voice brief");
  }
}

async function stopBriefRecording() {
  if (!state.briefRecording) return;
  state.briefRecording = false;
  clearInterval(state.briefTimerInterval);
  briefBtnLabel.textContent = "Saving & extracting…";
  btnBriefRecord.disabled = true;

  if (state.briefClient) {
    const c = state.briefClient;
    state.briefClient = null;
    await c.stop().catch(() => {});
  }

  if (state.briefFallbackRecorder && state.briefFallbackRecorder.state !== "inactive") {
    const rec = state.briefFallbackRecorder;
    await new Promise((resolve) => {
      rec.addEventListener("stop", resolve, { once: true });
      setTimeout(resolve, 400);
      try { rec.stop(); } catch { resolve(); }
    });
    state.briefFallbackRecorder = null;
  }
  if (state.briefFallbackStream) {
    state.briefFallbackStream.getTracks().forEach((t) => t.stop());
    state.briefFallbackStream = null;
  }

  let wavInfo = null;
  let baselineRms = 0;

  if (state.briefPcmChunks.length > 0) {
    baselineRms = computeChunksRms(state.briefPcmChunks);
    wavInfo = encodeInt16ChunksToWavBase64(state.briefPcmChunks, 24000, 12000);
    // Keep under ~1.8 MB for safe localStorage persistence
    if (wavInfo && wavInfo.base64.length > 1_800_000) {
      wavInfo = encodeInt16ChunksToWavBase64(state.briefPcmChunks, 24000, 8000);
    }
  } else if (state.briefFallbackChunks.length > 0) {
    const blob = new Blob(state.briefFallbackChunks, { type: "audio/webm" });
    wavInfo = await audioBlobToWavBase64(blob, 12000).catch(() => null);
  }

  let extracted = {
    transcript: state.briefTranscriptDraft.trim(),
    task: "",
    ownerName: "",
    address: "",
  };

  if (state.geminiAvailable && (wavInfo?.base64 || extracted.transcript)) {
    try {
      const origin = await resolveGradiumProxyOrigin();
      const res = await fetch(`${origin}/api/gemini/parse-brief`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          audioBase64: wavInfo?.base64 || "",
          mimeType: wavInfo?.mimeType || "audio/wav",
          transcriptHint: extracted.transcript,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        extracted = {
          transcript: data.transcript || extracted.transcript,
          task: data.task || "",
          ownerName: data.ownerName || "",
          address: data.address || "",
        };
      }
    } catch {
      // Keep raw Gradium transcript if Gemini fails
    }
  }

  const savedBrief = {
    audioBase64: wavInfo?.base64 || "",
    mimeType: wavInfo?.mimeType || "audio/wav",
    durationSec: wavInfo?.durationSec || Number(((Date.now() - state.briefStartMs) / 1000).toFixed(1)),
    baselineRms: Number(baselineRms.toFixed(4)),
    transcript: extracted.transcript,
    task: extracted.task,
    ownerName: extracted.ownerName,
    address: extracted.address,
    savedAt: new Date().toISOString(),
  };

  state.brief = savedBrief;
  saveBriefToStorage(savedBrief);

  if (savedBrief.address && (!siteNameInput.value || siteNameInput.value === "Müllerstraße 10")) {
    siteNameInput.value = savedBrief.address;
  }
  updateHomeownerSpeakerLabel();

  btnBriefRecord.disabled = false;
  renderBriefCard();
  updateVerificationUI();
  showToast(savedBrief.audioBase64 ? "Appraiser voice anchor saved!" : "Brief saved!");
}

btnBriefRecord.addEventListener("click", () => {
  if (state.briefRecording) {
    stopBriefRecording();
  } else {
    startBriefRecording();
  }
});

btnBriefClear.addEventListener("click", () => {
  localStorage.removeItem(APPRAISER_ANCHOR_STORAGE_KEY);
  state.brief = null;
  updateHomeownerSpeakerLabel();
  renderBriefCard();
  updateVerificationUI();
  showToast("Cleared saved voice anchor");
});

// =========================
// GEMINI LIVE PROVISIONAL TAGGING & FINAL ACOUSTIC VERIFICATION
// =========================
async function provisionalTagTurnWithGemini(seg, pauseSec) {
  try {
    const origin = await resolveGradiumProxyOrigin();
    const recentSegments = state.segments
      .filter((s) => s.id !== seg.id)
      .slice(-8)
      .map((s) => ({
        timeSeconds: s.timeSeconds,
        speaker: getSpeakerRoleName(s.speakerIdx),
        text: s.text,
        rms: s.rms || 0,
      }));
    const recentPhotos = state.media
      .slice(0, 6)
      .map((m) => ({ timeSeconds: m.timeSeconds, type: m.type, tag: m.tag || "" }));

    const res = await fetch(`${origin}/api/gemini/tag-turn`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: seg.text,
        turnRms: seg.rms || 0,
        appraiserBaselineRms: state.brief?.baselineRms || null,
        pauseSinceLastSec: pauseSec || 0,
        brief: state.brief ? { task: state.brief.task, ownerName: state.brief.ownerName } : {},
        siteName: siteNameInput.value.trim(),
        recentSegments,
        recentPhotos,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) return;

    // Only update if segment still exists and user hasn't manually locked or acoustically verified it
    const liveSeg = state.segments.find((s) => s.id === seg.id);
    if (!liveSeg || liveSeg.userLocked || liveSeg.status === "verified") return;

    liveSeg.speakerIdx = speakerRoleToIdx(data.speaker);
    liveSeg.confidence = typeof data.confidence === "number" ? data.confidence : null;
    liveSeg.reason = data.reason || "";
    liveSeg.calibrationSource = data.calibrationModel || "";
    if (data.probabilities) liveSeg.speakerProbabilities = data.probabilities;
    state.activeSpeakerIdx = liveSeg.speakerIdx;
    renderSpeakerBar();
    renderTranscript();
  } catch {
    // Silently keep RMS/pause heuristic tag on network errors
  }
}

function updateSummaryVerifyUI(errorMsg = "") {
  const card = $("summary-verify-card");
  const spinner = $("summary-verify-spinner");
  const title = $("summary-verify-title");
  const note = $("summary-verify-note");
  const btnReview = $("btn-review");
  const btnSumVerify = $("btn-summary-verify");
  if (!card) return;

  const flaggedCount = getFlaggedCount();
  $("stat-lines").textContent = String(state.segments.length);

  if (btnSumVerify) {
    btnSumVerify.disabled = state.verifyingSpeakers;
    btnSumVerify.textContent = state.verifyingSpeakers
      ? "Verifying with Gemini…"
      : state.verifiedByGemini
        ? "Re-verify Speakers with Gemini"
        : "Verify Speakers with Gemini";
  }

  if (state.verifyingSpeakers) {
    card.className = "summary-verify-card";
    spinner.classList.remove("hidden");
    title.textContent = state.brief?.audioBase64
      ? "Acoustically matching Appraiser anchor & session audio…"
      : "Verifying Appraiser & Homeowner voices with Gemini…";
    note.classList.add("hidden");
    btnReview.textContent = "Review transcript";
    return;
  }

  spinner.classList.add("hidden");

  if (errorMsg) {
    card.className = "summary-verify-card error";
    title.textContent = "Verification skipped";
    note.textContent = errorMsg;
    note.classList.remove("hidden");
    btnReview.textContent = "Review transcript";
    return;
  }

  if (state.verifiedByGemini && flaggedCount > 0) {
    card.className = "summary-verify-card flagged";
    title.textContent = `⚠ ${flaggedCount} low-confidence turn${flaggedCount === 1 ? "" : "s"} flagged for 1-tap review`;
    note.textContent = state.verificationNote || "Tap Review below to confirm or reassign uncertain lines.";
    note.classList.remove("hidden");
    btnReview.textContent = `Review ${flaggedCount} Flagged Turn${flaggedCount === 1 ? "" : "s"}`;
  } else if (state.verifiedByGemini) {
    card.className = "summary-verify-card verified";
    title.textContent = "✓ Speakers acoustically verified by Gemini";
    note.textContent = state.verificationNote || "All Appraiser and Homeowner turns verified at high confidence.";
    note.classList.remove("hidden");
    btnReview.textContent = "Review transcript";
  } else {
    card.classList.add("hidden");
    btnReview.textContent = "Review transcript";
  }
}

async function buildSessionWavForGemini() {
  if (state.pcmChunks.length > 0) {
    // 12 kHz mono 16-bit WAV = ~24 KB/s (~1.4 MB/min), high acoustic clarity & compact
    let wav = encodeInt16ChunksToWavBase64(state.pcmChunks, 24000, 12000);
    if (wav && wav.base64.length > 14_000_000) {
      wav = encodeInt16ChunksToWavBase64(state.pcmChunks, 24000, 8000);
    }
    if (wav) return wav;
  }
  if (state.audioChunks.length > 0) {
    const blob = new Blob(state.audioChunks, { type: "audio/webm" });
    return await audioBlobToWavBase64(blob, 12000).catch(() => null);
  }
  return null;
}

async function verifySpeakersWithGemini() {
  if (state.verifyingSpeakers) return;
  if (!state.geminiAvailable) {
    showToast("Gemini API not configured on proxy");
    return;
  }

  state.verifyingSpeakers = true;
  updateVerificationUI();
  updateSummaryVerifyUI();

  try {
    const sessionWav = await buildSessionWavForGemini();
    if (!sessionWav && state.segments.length === 0) {
      throw new Error("Record some speech first before verifying speakers.");
    }

    const origin = await resolveGradiumProxyOrigin();
    const res = await fetch(`${origin}/api/gemini/verify-speakers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionAudioBase64: sessionWav?.base64 || "",
        sessionAudioMimeType: sessionWav?.mimeType || "audio/wav",
        anchorAudioBase64: state.brief?.audioBase64 || "",
        anchorAudioMimeType: state.brief?.mimeType || "audio/wav",
        brief: state.brief
          ? {
              task: state.brief.task || "",
              ownerName: state.brief.ownerName || "",
              transcript: state.brief.transcript || "",
            }
          : {},
        siteName: siteNameInput.value.trim(),
        segments: state.segments.map((s) => ({
          id: s.id,
          timeSeconds: s.timeSeconds,
          speaker: getSpeakerRoleName(s.speakerIdx),
          text: s.text,
          rms: s.rms || 0,
        })),
        photos: state.media.map((m) => ({
          timeSeconds: m.timeSeconds,
          type: m.type,
          tag: m.tag || "",
        })),
      }),
    });

    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Verification failed (HTTP ${res.status})`);
    }

    if (Array.isArray(data.segments) && data.segments.length > 0) {
      state.segments = data.segments.map((s, idx) => {
        const conf = typeof s.confidence === "number" ? s.confidence : 0.85;
        const flagged = Boolean(s.needsReview) || conf < 0.78;
        return {
          id: `ver-${Date.now()}-${idx}`,
          timeSeconds: Math.max(0, Math.round(Number(s.timeSeconds) || 0)),
          speakerIdx: speakerRoleToIdx(s.speaker),
          text: String(s.text || "").trim(),
          status: "verified",
          confidence: conf,
          needsReview: flagged,
          reviewed: false,
          reason: s.reason || "",
          calibrationSource: s.calibrationSource || data.calibrationModel || "",
          speakerProbabilities: s.speakerProbabilities || null,
          probabilityMargin: typeof s.probabilityMargin === "number" ? s.probabilityMargin : null,
          userLocked: false,
        };
      }).filter((s) => s.text.length > 0);
      countTranscript.textContent = String(state.segments.length);
    }

    state.verifiedByGemini = true;
    state.verificationNote = data.summaryNote || "";
    state.verifyingSpeakers = false;
    renderTranscript();
    updateSummaryVerifyUI();

    const flagged = getFlaggedCount();
    showToast(
      flagged > 0
        ? `Verified! ${flagged} low-confidence turn${flagged === 1 ? "" : "s"} flagged`
        : "Speakers acoustically verified!"
    );

    // Push the updated acoustically verified transcript to Desktop
    if (!state.running) {
      syncAppraisalToDesktop("verified");
    }
  } catch (err) {
    state.verifyingSpeakers = false;
    updateVerificationUI();
    updateSummaryVerifyUI(err?.message || "Could not verify speakers");
    showToast(err?.message || "Speaker verification failed");
  }
}

$("btn-verify-speakers").addEventListener("click", () => {
  verifySpeakersWithGemini();
});

$("btn-filter-flagged").addEventListener("click", () => {
  state.showFlaggedOnly = !state.showFlaggedOnly;
  renderTranscript();
});

// Boot
state.brief = loadSavedBrief();
if (state.brief?.address && (!siteNameInput.value || siteNameInput.value === "Müllerstraße 10")) {
  siteNameInput.value = state.brief.address;
}
preloadDemoTranscript();
updateHomeownerSpeakerLabel();
renderBriefCard();
renderMediaStrip();
updateVerificationUI();

checkGradiumAvailability().then((status) => {
  state.gradiumAvailable = Boolean(status.ok);
  state.geminiAvailable = Boolean(status.geminiConfigured);
  state.emailDirectSend = Boolean(status.emailDirectSend);
  if (btnEmailSend) {
    btnEmailSend.textContent = state.emailDirectSend ? "Send Email" : "Open & Send Email";
  }
  if (gradiumStatusDot) {
    gradiumStatusDot.classList.toggle("ready", state.gradiumAvailable);
  }
  if (!state.gradiumAvailable) {
    setGradiumStatus("Proxy offline", "error");
    gradiumMetaInfo.textContent = "Run node app/server.mjs";
  }
  updateVerificationUI();
});
