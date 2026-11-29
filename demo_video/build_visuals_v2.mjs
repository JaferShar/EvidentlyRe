/**
 * Generates all 1920x1080 V2 graphics:
 *  - Full-frame slides for Problem (b01), What Evidently Does (b02),
 *    100-Scenario Testing (b06), Measured Improvements (b07), and Stage Outro (b08)
 *  - Split-screen frames (left cutout stage + right dynamic Pipeline Graph) for
 *    Workflow Steps 1, 2, 3 (b03, b04, b05) so real live screen recordings composite directly onto the left stage!
 *  - Transparent floating Tool Pop-up pills for every beat!
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ASSETS_DIR = path.join(__dirname, 'v2_assets');
const CAPTURES_DIR = path.join(__dirname, 'captures_2min');
const SLIDES_DIR = path.join(__dirname, 'v2_slides');
const FRAMES_DIR = path.join(__dirname, 'v2_frames');

fs.mkdirSync(SLIDES_DIR, { recursive: true });
fs.mkdirSync(FRAMES_DIR, { recursive: true });

const STORY = JSON.parse(fs.readFileSync(path.join(__dirname, 'storyboard_v2.json'), 'utf-8'));

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];
const BROWSER = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!BROWSER) throw new Error('Chrome/Edge not found');

function renderHtml(htmlPath, outPng, transparent = false) {
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    '--window-size=1920,1080',
    '--virtual-time-budget=2000',
  ];
  if (transparent) args.push('--default-background-color=00000000');
  args.push(`--screenshot=${outPng}`, pathToFileURL(htmlPath).href);
  execFileSync(BROWSER, args, { stdio: 'pipe', timeout: 45_000 });
  console.log(`[v2-frame] ${path.basename(outPng)}`);
}

function fileDataUri(absPath) {
  const ext = path.extname(absPath).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : 'image/jpeg';
  return `data:${mime};base64,${fs.readFileSync(absPath).toString('base64')}`;
}

const EVIDENTLY_LOGO_LIGHT = `<svg viewBox="0 0 162 36" fill="none" height="34" xmlns="http://www.w3.org/2000/svg">
  <defs><linearGradient id="evG1" x1="0" y1="2" x2="32" y2="34" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#071B71"/><stop offset="100%" stop-color="#1C71EF"/></linearGradient></defs>
  <rect x="0" y="2" width="32" height="32" rx="8.5" fill="url(#evG1)"/>
  <rect x="7.5" y="9.5" width="17" height="3.2" rx="1.6" fill="#FFFFFF"/>
  <rect x="7.5" y="16.4" width="11" height="3.2" rx="1.6" fill="#FFFFFF"/>
  <rect x="7.5" y="23.3" width="7.2" height="3.2" rx="1.6" fill="#FFFFFF"/>
  <path d="M17.2 22.8L20.1 25.7L25.4 18.8" stroke="#7DD3FC" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="41" y="25.5" fill="#071B71" font-family="Inter, Segoe UI, sans-serif" font-size="22" font-weight="800" letter-spacing="-0.6">Evidently</text>
</svg>`;

const EVIDENTLY_LOGO_DARK = `<svg viewBox="0 0 162 36" fill="none" height="38" xmlns="http://www.w3.org/2000/svg">
  <defs><mask id="evM1"><rect x="0" y="2" width="32" height="32" rx="8.5" fill="#FFFFFF"/><rect x="7.5" y="9.5" width="17" height="3.2" rx="1.6" fill="#000"/><rect x="7.5" y="16.4" width="11" height="3.2" rx="1.6" fill="#000"/><rect x="7.5" y="23.3" width="7.2" height="3.2" rx="1.6" fill="#000"/><path d="M17.2 22.8L20.1 25.7L25.4 18.8" stroke="#000" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></mask></defs>
  <rect x="0" y="2" width="32" height="32" rx="8.5" fill="#FFFFFF" mask="url(#evM1)"/>
  <text x="41" y="25.5" fill="#FFFFFF" font-family="Inter, Segoe UI, sans-serif" font-size="23" font-weight="800" letter-spacing="-0.6">Evidently</text>
</svg>`;

const PIPELINE_STEPS = [
  {
    num: 1,
    title: 'Live Capture & Diarization',
    sub: '5s voice anchor · Gradium real-time STT · Speaker tagging & acoustic verification',
    tools: 'Gradium STT · AudioWorklet · Gemini',
  },
  {
    num: 2,
    title: 'Media & Evidence Routing',
    sub: 'Auto block pruning · Unlabeled photos & videos routed to exact checklist slots',
    tools: 'Gemini 4 Vision · Decision-1',
  },
  {
    num: 3,
    title: 'Proof, Conflicts & Sign-Off',
    sub: 'Verbatim quotes · Evidence Graph · Speech↔Photo conflicts · Photo QA · Cross-block sync',
    tools: 'Decision-1 · Deterministic Guardrails',
  },
  {
    num: 4,
    title: '100-Scenario Validation',
    sub: '252 site photos · +61 pp conflict precision · −38% errors · 73% review automated',
    tools: 'Zero Failures · 0.99s Calibration',
  },
];

function renderSplitWorkflowCanvas({ activeStep, headerTag, headerTitle, stageLabel, stageMode }) {
  const nodesHtml = PIPELINE_STEPS.map((st, idx) => {
    const isActive = st.num === activeStep;
    const isDone = st.num < activeStep;
    const border = isActive ? '2.5px solid #1C71EF' : isDone ? '1.5px solid #86EFAC' : '1.5px solid #D7E2F1';
    const bg = isActive ? 'linear-gradient(135deg, #EFF6FF 0%, #FFFFFF 100%)' : isDone ? '#F0FDF4' : '#FFFFFF';
    const opacity = isActive ? '1' : isDone ? '0.95' : '0.58';
    const badgeBg = isActive ? '#1C71EF' : isDone ? '#15803D' : '#CBD5E1';
    const badgeTxt = isDone ? '✓' : String(st.num);
    const shadow = isActive ? '0 14px 32px rgba(28,113,239,0.18)' : '0 4px 12px rgba(7,27,113,0.04)';
    const arrow = idx < PIPELINE_STEPS.length - 1
      ? `<div style="display:flex;justify-content:center;height:20px;align-items:center;">
           <div style="width:3px;height:100%;background:${isDone ? '#22C55E' : isActive ? '#1C71EF' : '#CBD5E1'};border-radius:2px;"></div>
         </div>`
      : '';
    return `
      <div style="background:${bg};border:${border};border-radius:18px;padding:18px 20px;opacity:${opacity};box-shadow:${shadow};position:relative;">
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:6px;">
          <div style="width:32px;height:32px;border-radius:10px;background:${badgeBg};color:#fff;font-weight:800;font-size:15px;display:flex;align-items:center;justify-content:center;flex-shrink:0;">${badgeTxt}</div>
          <div style="font-size:19px;font-weight:800;color:${isActive ? '#071B71' : '#1E293B'};">${st.title}</div>
          ${isActive ? '<span style="margin-left:auto;font-size:11px;font-weight:800;padding:3px 9px;border-radius:999px;background:#1C71EF;color:#fff;letter-spacing:0.06em;">ACTIVE</span>' : ''}
        </div>
        <div style="font-size:14.5px;line-height:1.42;color:#475569;padding-left:44px;">${st.sub}</div>
        ${isActive ? `<div style="margin-top:10px;margin-left:44px;display:inline-block;font-size:12.5px;font-weight:700;color:#1D4ED8;background:#DBEAFE;padding:4px 10px;border-radius:8px;">⚙ ${st.tools}</div>` : ''}
      </div>
      ${arrow}
    `;
  }).join('');

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1920px; height: 1080px; overflow: hidden;
    font-family: "Segoe UI", Inter, -apple-system, sans-serif;
    background: linear-gradient(180deg, #F4F7FC 0%, #EAF0F9 100%);
    color: #0F172A; position: relative;
  }
  .topbar {
    height: 82px; padding: 0 40px;
    display: flex; align-items: center; justify-content: space-between;
    background: rgba(255,255,255,0.88);
    border-bottom: 1px solid #D7E2F1;
  }
  .tb-left { display: flex; align-items: center; gap: 18px; }
  .pill {
    font-size: 13px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase;
    padding: 6px 14px; border-radius: 999px; background: #EBF3FE; color: #1C71EF;
    border: 1px solid #CFE0FC;
  }
  .tb-title { font-size: 22px; font-weight: 800; color: #071B71; }
  .live-badge {
    display: inline-flex; align-items: center; gap: 8px;
    font-size: 13px; font-weight: 800; color: #DC2626; background: #FEF2F2;
    border: 1px solid #FECACA; padding: 6px 14px; border-radius: 999px;
  }
  .live-dot { width: 8px; height: 8px; border-radius: 50%; background: #EF4444; }
  /* Left live video stage placeholder (exact coordinates matched by FFmpeg overlay!) */
  .left-stage {
    position: absolute; left: 32px; top: 104px; width: 1296px; height: 936px;
    background: ${stageMode === 'phone' ? 'radial-gradient(circle at 50% 45%, #E0ECFF 0%, #CBDDF8 100%)' : '#0B1F6A'};
    border-radius: 22px; border: 2px solid #CBD8EC;
    box-shadow: 0 20px 52px rgba(7,27,113,0.14);
    overflow: hidden;
  }
  .stage-bar {
    position: absolute; left: 0; right: 0; top: 0; height: 42px;
    background: #071B71; color: #FFFFFF; padding: 0 18px;
    display: flex; align-items: center; justify-content: space-between;
    font-size: 14px; font-weight: 700;
  }
  .dots { display: flex; gap: 7px; }
  .dot { width: 10px; height: 10px; border-radius: 50%; }
  /* Right live pipeline rail */
  .right-rail {
    position: absolute; left: 1356px; top: 104px; width: 532px; height: 936px;
    display: flex; flex-direction: column;
  }
  .rail-head {
    font-size: 13px; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase;
    color: #64748B; margin-bottom: 12px; display: flex; align-items: center; justify-content: space-between;
  }
</style>
</head>
<body>
  <div class="topbar">
    <div class="tb-left">
      ${EVIDENTLY_LOGO_LIGHT}
      <span class="pill">${headerTag}</span>
      <span class="tb-title">${headerTitle}</span>
    </div>
    <span class="live-badge"><span class="live-dot"></span>LIVE APP FOOTAGE</span>
  </div>

  <div class="left-stage">
    <div class="stage-bar">
      <div class="dots">
        <span class="dot" style="background:#EF4444;"></span>
        <span class="dot" style="background:#F59E0B;"></span>
        <span class="dot" style="background:#22C55E;"></span>
      </div>
      <span style="font-family:Consolas,monospace;color:#BFDBFE;">${stageLabel}</span>
      <span style="font-size:12px;color:#93C5FD;">Real-Time Workflow</span>
    </div>
  </div>

  <div class="right-rail">
    <div class="rail-head">
      <span>HOW EVIDENTLY WORKS · LIVE PIPELINE</span>
      <span style="color:#1C71EF;">STEP ${activeStep} / 4</span>
    </div>
    <div style="display:flex;flex-direction:column;">${nodesHtml}</div>
  </div>
</body></html>`;
}

function renderFullSlide({ tag, title, dark = false, bodyHtml }) {
  const bg = dark
    ? 'radial-gradient(circle at 80% 18%, #1649B8 0%, #071B71 50%, #040F42 100%)'
    : 'linear-gradient(180deg, #F4F7FC 0%, #EBF1FA 100%)';
  const ink = dark ? '#FFFFFF' : '#0F172A';
  const muted = dark ? 'rgba(226,232,240,0.85)' : '#475569';
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1920px; height: 1080px; overflow: hidden;
    font-family: "Segoe UI", Inter, -apple-system, sans-serif;
    background: ${bg}; color: ${ink};
    display: flex; flex-direction: column;
  }
  .top { height: 92px; padding: 26px 60px 0; display: flex; align-items: center; gap: 22px; }
  .pill {
    font-size: 14px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase;
    padding: 7px 16px; border-radius: 999px;
    background: ${dark ? 'rgba(255,255,255,0.14)' : '#EBF3FE'};
    color: ${dark ? '#93C5FD' : '#1C71EF'};
    border: 1px solid ${dark ? 'rgba(147,197,253,0.3)' : '#CFE0FC'};
  }
  .head { padding: 10px 60px 18px; }
  h1 { font-size: 46px; font-weight: 800; letter-spacing: -0.025em; line-height: 1.12; }
  .main { flex: 1; padding: 6px 60px 64px; display: flex; gap: 28px; min-height: 0; }
  .card {
    background: ${dark ? 'rgba(255,255,255,0.08)' : '#FFFFFF'};
    border: 1px solid ${dark ? 'rgba(255,255,255,0.18)' : '#D7E2F1'};
    border-radius: 22px; padding: 24px 28px;
    box-shadow: ${dark ? '0 18px 48px rgba(0,0,0,0.28)' : '0 14px 36px rgba(7,27,113,0.08)'};
  }
  .muted { color: ${muted}; }
  .kpi {
    background: ${dark ? 'rgba(255,255,255,0.09)' : '#F8FAFF'};
    border: 1px solid ${dark ? 'rgba(255,255,255,0.18)' : '#DCE7F7'};
    border-radius: 18px; padding: 18px 22px;
  }
  .kpi-val { font-size: 40px; font-weight: 800; line-height: 1.05; color: ${dark ? '#60A5FA' : '#071B71'}; }
  .kpi-val.green { color: ${dark ? '#4ADE80' : '#15803D'}; }
  .kpi-val.amber { color: ${dark ? '#FBBF24' : '#D97706'}; }
  .kpi-lbl { font-size: 15px; font-weight: 600; color: ${muted}; margin-top: 5px; }
</style>
</head>
<body>
  <div class="top">
    ${dark ? EVIDENTLY_LOGO_DARK : EVIDENTLY_LOGO_LIGHT}
    <span class="pill">${tag}</span>
  </div>
  <div class="head"><h1>${title}</h1></div>
  <div class="main">${bodyHtml}</div>
</body></html>`;
}

function buildPopupHtml(text) {
  const parts = text.split(':');
  const label = parts.length > 1 ? parts[0].trim().toUpperCase() : 'TOOLS';
  const body = parts.length > 1 ? parts.slice(1).join(':').trim() : text;
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 1920px; height: 1080px; overflow: hidden; background: transparent !important; font-family: "Segoe UI", Inter, sans-serif; }
  .popup {
    position: fixed; right: 36px; bottom: 20px;
    display: inline-flex; align-items: center; gap: 11px;
    padding: 10px 20px 10px 14px; border-radius: 999px;
    background: rgba(7, 27, 113, 0.93);
    border: 1.5px solid rgba(125, 211, 252, 0.48);
    box-shadow: 0 12px 32px rgba(4, 15, 66, 0.42);
    color: #FFFFFF;
  }
  .badge {
    display: inline-flex; align-items: center; gap: 6px;
    background: #1C71EF; color: #FFFFFF;
    font-size: 11.5px; font-weight: 800; letter-spacing: 0.08em;
    padding: 4px 10px; border-radius: 999px;
  }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: #7DD3FC; }
  .txt { font-size: 14.5px; font-weight: 600; color: #F1F5F9; }
</style>
</head>
<body><div class="popup"><span class="badge"><span class="dot"></span>${label}</span><span class="txt">${body}</span></div></body></html>`;
}

function main() {
  const imgMatrix = fileDataUri(path.join(ASSETS_DIR, 'matrix_100.png'));
  const imgPhotoQa12 = fileDataUri(path.join(ASSETS_DIR, 'photo_qa_12.png'));
  const imgLiftPrec = fileDataUri(path.join(ASSETS_DIR, 'lift_precision.png'));
  const imgLiftHitl = fileDataUri(path.join(ASSETS_DIR, 'lift_hitl.png'));
  const imgUserConflict = fileDataUri(path.join(ASSETS_DIR, 'user_meter_conflict.png'));
  const imgGraph = fileDataUri(path.join(CAPTURES_DIR, 'desktop_evidence_graph.png'));

  const frames = [
    // b01: THE PROBLEM (<= 8s, crisp and punchy!)
    {
      id: 'b01_problem',
      html: renderFullSlide({
        tag: 'THE PROBLEM',
        title: 'Site Appraisals Take Too Long — And Paperwork Is a Massive Hassle',
        dark: true,
        bodyHtml: `
          <div style="flex:1;display:flex;flex-direction:column;justify-content:center;gap:34px;">
            <p style="font-size:30px;line-height:1.45;color:rgba(241,245,249,0.92);max-width:1420px;font-weight:500;">
              Every residential solar &amp; heat pump visit forces appraisers to juggle live homeowner conversations, dozens of unlabeled site photos, and <strong style="color:#7DD3FC;">76+ manual checklist fields</strong>.
            </p>
            <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:26px;">
              <div class="card" style="border-top:5px solid #F87171;">
                <div style="font-size:38px;margin-bottom:10px;">⏱️</div>
                <div style="font-size:26px;font-weight:800;margin-bottom:8px;">Hours Lost Manually</div>
                <div class="muted" style="font-size:19px;line-height:1.45;">Transcribing notes and hunting through camera rolls after every single home visit.</div>
              </div>
              <div class="card" style="border-top:5px solid #FBBF24;">
                <div style="font-size:38px;margin-bottom:10px;">⚠️</div>
                <div style="font-size:26px;font-weight:800;margin-bottom:8px;">Hidden Surprises</div>
                <div class="muted" style="font-size:19px;line-height:1.45;">Missing details, blurry photos, or homeowner claims that contradict what's in the basement.</div>
              </div>
              <div class="card" style="border-top:5px solid #60A5FA;">
                <div style="font-size:38px;margin-bottom:10px;">📋</div>
                <div style="font-size:26px;font-weight:800;margin-bottom:8px;">Zero Audit Trail</div>
                <div class="muted" style="font-size:19px;line-height:1.45;">Planners can't verify where a number came from without calling the customer back.</div>
              </div>
            </div>
          </div>
        `,
      }),
    },

    // b02: WHAT EVIDENTLY DOES (unmistakable right from the get-go!)
    {
      id: 'b02_what',
      html: renderFullSlide({
        tag: 'WHAT EVIDENTLY DOES',
        title: 'Auto-Filled Checklists — Backed by Exact Audio, Photo & Video Proof',
        dark: false,
        bodyHtml: `
          <div style="flex:1;display:flex;align-items:center;gap:26px;">
            <div style="width:360px;display:flex;flex-direction:column;gap:14px;">
              <div style="font-size:14px;font-weight:800;letter-spacing:0.08em;color:#64748B;">RAW FIELD INPUTS</div>
              <div class="card" style="padding:18px 20px;display:flex;align-items:center;gap:14px;"><span style="font-size:28px;">🎙️</span><div><div style="font-size:19px;font-weight:800;color:#071B71;">Live Audio &amp; Text</div><div class="muted" style="font-size:15px;">Hands-free conversation</div></div></div>
              <div class="card" style="padding:18px 20px;display:flex;align-items:center;gap:14px;"><span style="font-size:28px;">📷</span><div><div style="font-size:19px;font-weight:800;color:#071B71;">Photos &amp; Videos</div><div class="muted" style="font-size:15px;">Roof, cellar &amp; meter cabinet</div></div></div>
              <div style="text-align:center;font-size:28px;font-weight:900;color:#1C71EF;">↓</div>
              <div class="card" style="background:#071B71;color:#fff;padding:22px;text-align:center;">
                <div style="font-size:22px;font-weight:800;color:#7DD3FC;">Evidently Engine</div>
                <div style="font-size:15px;color:#E2E8F0;margin-top:6px;">Extracts · Cross-Checks · Proves</div>
              </div>
            </div>

            <div style="font-size:44px;font-weight:900;color:#1C71EF;">→</div>

            <div style="flex:1;display:flex;flex-direction:column;gap:16px;height:100%;">
              <div style="font-size:14px;font-weight:800;letter-spacing:0.08em;color:#15803D;">VERIFIED OUTPUT · WHY EVERY ANSWER WAS CHOSEN</div>
              <div style="flex:1;display:grid;grid-template-columns:1.25fr 0.85fr;gap:18px;min-height:0;">
                <div style="background:#fff;border-radius:18px;border:2px solid #CBD8EC;overflow:hidden;box-shadow:0 16px 40px rgba(7,27,113,0.12);display:flex;flex-direction:column;">
                  <div style="padding:10px 16px;background:#071B71;color:#fff;font-size:14px;font-weight:700;">Auto-Filled Checklist + Conflict Proof + Attached Photos</div>
                  <img src="${imgUserConflict}" style="width:100%;height:100%;object-fit:cover;object-position:top center;" />
                </div>
                <div style="background:#fff;border-radius:18px;border:2px solid #CBD8EC;overflow:hidden;box-shadow:0 16px 40px rgba(7,27,113,0.12);display:flex;flex-direction:column;">
                  <div style="padding:10px 16px;background:#1C71EF;color:#fff;font-size:14px;font-weight:700;">Interactive Evidence Graph</div>
                  <img src="${imgGraph}" style="width:100%;height:100%;object-fit:cover;object-position:center;" />
                </div>
              </div>
            </div>
          </div>
        `,
      }),
    },

    // b03, b04, b05: SPLIT-SCREEN WORKFLOW CANVASES (FFmpeg overlays live screen recordings onto left-stage!)
    {
      id: 'b03_capture',
      html: renderSplitWorkflowCanvas({
        activeStep: 1,
        headerTag: 'WORKFLOW · STEP 1',
        headerTitle: 'Hands-Free Voice Capture & Real-Time Speaker Annotation',
        stageLabel: 'Evidently Mobile (/phone) · Voice Anchor + Gradium Live STT',
        stageMode: 'phone',
      }),
    },
    {
      id: 'b04_media',
      html: renderSplitWorkflowCanvas({
        activeStep: 2,
        headerTag: 'WORKFLOW · STEP 2',
        headerTitle: 'Site Photos, Instant Sync & Automatic Slot Routing',
        stageLabel: 'Evidently Mobile → Desktop · Unlabeled Photo Routing',
        stageMode: 'phone',
      }),
    },
    {
      id: 'b05_desktop',
      html: renderSplitWorkflowCanvas({
        activeStep: 3,
        headerTag: 'WORKFLOW · STEP 3',
        headerTitle: 'Evidence Proof, Conflict Resolution, Cross-Block Sync & Sign-Off',
        stageLabel: 'Evidently Desktop Workbench (/desktop) · Live Review',
        stageMode: 'desktop',
      }),
    },

    // b06: STATISTICS PART 1 — 100-SCENARIO MATRIX + 12-PHOTO QA GALLERY (NO ROC!)
    {
      id: 'b06_stats_a',
      html: renderFullSlide({
        tag: 'EMPIRICAL TESTING · 100 SCENARIOS · 252 PHOTOS',
        title: 'Stress-Tested Across 100 Realistic Visits & Synthetic Photo Traps',
        dark: false,
        bodyHtml: `
          <div style="flex:1;display:grid;grid-template-columns:1.02fr 1.08fr;gap:24px;min-height:0;">
            <div class="card" style="padding:16px;display:flex;flex-direction:column;gap:10px;">
              <div style="display:flex;align-items:center;justify-content:space-between;">
                <div style="font-size:19px;font-weight:800;color:#071B71;">All 100 Scenario Trials (Zero Failures)</div>
                <span style="font-size:13px;font-weight:800;padding:4px 10px;border-radius:999px;background:#DCFCE7;color:#15803D;">3,076 Decisions</span>
              </div>
              <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:center;">
                <img src="${imgMatrix}" style="width:100%;height:100%;object-fit:contain;" />
              </div>
            </div>
            <div class="card" style="padding:16px;display:flex;flex-direction:column;gap:10px;">
              <div style="display:flex;align-items:center;justify-content:space-between;">
                <div style="font-size:19px;font-weight:800;color:#071B71;">252 Site Photos · Clean vs. Obstructions &amp; Glare</div>
                <span style="font-size:13px;font-weight:800;padding:4px 10px;border-radius:999px;background:#EFF6FF;color:#1D4ED8;">Nano Banana Test Pool</span>
              </div>
              <div style="flex:1;min-height:0;display:flex;align-items:center;justify-content:center;">
                <img src="${imgPhotoQa12}" style="width:100%;height:100%;object-fit:contain;" />
              </div>
            </div>
          </div>
        `,
      }),
    },

    // b07: STATISTICS PART 2 — MEASURED IMPROVEMENTS (NO ROC!)
    {
      id: 'b07_stats_b',
      html: renderFullSlide({
        tag: 'MEASURED IMPROVEMENTS · CALIBRATED VERIFICATION',
        title: '+61 pp Conflict Precision, −38% Errors & 73% Automated Review',
        dark: false,
        bodyHtml: `
          <div style="flex:1;display:flex;flex-direction:column;gap:16px;min-height:0;">
            <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:16px;">
              <div class="kpi"><div class="kpi-val green">20% → 81%</div><div class="kpi-lbl">Contradiction Precision (+61 pp)</div></div>
              <div class="kpi"><div class="kpi-val">−38.2%</div><div class="kpi-lbl">High-Confidence Error Rate</div></div>
              <div class="kpi"><div class="kpi-val green">97.6%</div><div class="kpi-lbl">Auto-Accept Accuracy (τ≥90%)</div></div>
              <div class="kpi"><div class="kpi-val amber">72.8%</div><div class="kpi-lbl">Review Automated · 0.99s</div></div>
            </div>
            <div style="flex:1;display:grid;grid-template-columns:0.78fr 1.22fr;gap:20px;min-height:0;">
              <div class="card" style="padding:14px;display:flex;align-items:center;justify-content:center;">
                <img src="${imgLiftPrec}" style="width:100%;height:100%;object-fit:contain;" />
              </div>
              <div class="card" style="padding:14px;display:flex;align-items:center;justify-content:center;">
                <img src="${imgLiftHitl}" style="width:100%;height:100%;object-fit:contain;" />
              </div>
            </div>
          </div>
        `,
      }),
    },

    // b08: OUTRO — LIVE ON STAGE
    {
      id: 'b08_outro',
      html: renderFullSlide({
        tag: 'LIVE DEMO NEXT',
        title: 'Evidently — Verified Site Appraisals in Minutes',
        dark: true,
        bodyHtml: `
          <div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:34px;">
            <div style="font-size:48px;font-weight:800;line-height:1.22;max-width:1320px;color:#FFFFFF;">
              “There’s only so much we can mention here —<br/>so if we convinced you, let me show you that it <span style="color:#4ADE80;">really works on stage</span>.”
            </div>
            <div style="display:flex;gap:18px;align-items:center;">
              <span style="padding:14px 32px;border-radius:999px;background:#22C55E;color:#052E16;font-size:22px;font-weight:800;box-shadow:0 12px 34px rgba(34,197,94,0.38);">Live Working Demo →</span>
            </div>
          </div>
        `,
      }),
    },
  ];

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const htmlPath = path.join(SLIDES_DIR, `${f.id}.html`);
    const pngPath = path.join(FRAMES_DIR, `${f.id}.png`);
    fs.writeFileSync(htmlPath, f.html, 'utf-8');
    renderHtml(htmlPath, pngPath, false);

    const beatMeta = STORY.beats[i];
    const popHtml = path.join(SLIDES_DIR, `${f.id}_popup.html`);
    const popPng = path.join(FRAMES_DIR, `${f.id}_popup.png`);
    fs.writeFileSync(popHtml, buildPopupHtml(beatMeta.toolPopup), 'utf-8');
    renderHtml(popHtml, popPng, true);
  }

  console.log('All V2 slides, split-screen templates, and tool pop-ups rendered!');
}

main();
