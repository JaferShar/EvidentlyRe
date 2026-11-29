/**
 * Renders 6 ultra-crisp 1920x1080 Evidently-branded presentation frames AND
 * 6 matching transparent 1920x1080 Tool Pop-up overlays to demo_video/frames_2min/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const CAPTURES_DIR = path.join(__dirname, 'captures_2min');
const SLIDES_DIR = path.join(__dirname, 'slides_2min');
const FRAMES_DIR = path.join(__dirname, 'frames_2min');

fs.mkdirSync(SLIDES_DIR, { recursive: true });
fs.mkdirSync(FRAMES_DIR, { recursive: true });

const STORY = JSON.parse(fs.readFileSync(path.join(__dirname, 'storyboard_2min.json'), 'utf-8'));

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
    '--virtual-time-budget=2500',
  ];
  if (transparent) {
    args.push('--default-background-color=00000000');
  }
  args.push(`--screenshot=${outPng}`, pathToFileURL(htmlPath).href);
  execFileSync(BROWSER, args, { stdio: 'pipe', timeout: 45_000 });
  console.log(`[frame] ${path.basename(outPng)}`);
}

function fileDataUri(absPath) {
  const ext = path.extname(absPath).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.svg' ? 'image/svg+xml' : 'image/jpeg';
  return `data:${mime};base64,${fs.readFileSync(absPath).toString('base64')}`;
}

const EVIDENTLY_LOGO_LIGHT = `<svg viewBox="0 0 162 36" fill="none" height="36" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="evGrad" x1="0" y1="2" x2="32" y2="34" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#071B71"/>
      <stop offset="100%" stop-color="#1C71EF"/>
    </linearGradient>
  </defs>
  <rect x="0" y="2" width="32" height="32" rx="8.5" fill="url(#evGrad)"/>
  <rect x="7.5" y="9.5" width="17" height="3.2" rx="1.6" fill="#FFFFFF"/>
  <rect x="7.5" y="16.4" width="11" height="3.2" rx="1.6" fill="#FFFFFF"/>
  <rect x="7.5" y="23.3" width="7.2" height="3.2" rx="1.6" fill="#FFFFFF"/>
  <path d="M17.2 22.8L20.1 25.7L25.4 18.8" stroke="#7DD3FC" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="41" y="25.5" fill="#071B71" font-family="Inter, Segoe UI, sans-serif" font-size="23" font-weight="800" letter-spacing="-0.6">Evidently</text>
</svg>`;

const EVIDENTLY_LOGO_DARK = `<svg viewBox="0 0 162 36" fill="none" height="38" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <mask id="evMaskDark">
      <rect x="0" y="2" width="32" height="32" rx="8.5" fill="#FFFFFF"/>
      <rect x="7.5" y="9.5" width="17" height="3.2" rx="1.6" fill="#000000"/>
      <rect x="7.5" y="16.4" width="11" height="3.2" rx="1.6" fill="#000000"/>
      <rect x="7.5" y="23.3" width="7.2" height="3.2" rx="1.6" fill="#000000"/>
      <path d="M17.2 22.8L20.1 25.7L25.4 18.8" stroke="#000000" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
    </mask>
  </defs>
  <rect x="0" y="2" width="32" height="32" rx="8.5" fill="#FFFFFF" mask="url(#evMaskDark)"/>
  <text x="41" y="25.5" fill="#FFFFFF" font-family="Inter, Segoe UI, sans-serif" font-size="23" font-weight="800" letter-spacing="-0.6">Evidently</text>
</svg>`;

function wrapSlide({ sceneNum, tag, title, bodyHtml, dark = false }) {
  const bg = dark
    ? 'radial-gradient(circle at 85% 15%, #1649B8 0%, #071B71 48%, #040F42 100%)'
    : 'linear-gradient(180deg, #F4F7FC 0%, #EBF1FA 100%)';
  const ink = dark ? '#FFFFFF' : '#0F172A';
  const muted = dark ? 'rgba(226,232,240,0.84)' : '#475569';
  const tagBg = dark ? 'rgba(255,255,255,0.13)' : '#EBF3FE';
  const tagColor = dark ? '#93C5FD' : '#1C71EF';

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
  .top {
    height: 92px; padding: 24px 56px 0;
    display: flex; align-items: center; justify-content: space-between;
  }
  .top-left { display: flex; align-items: center; gap: 22px; }
  .pill {
    font-size: 14px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase;
    padding: 7px 16px; border-radius: 999px; background: ${tagBg}; color: ${tagColor};
    border: 1px solid ${dark ? 'rgba(147,197,253,0.28)' : '#CFE0FC'};
  }
  .step-num { font-size: 16px; font-weight: 700; color: ${muted}; letter-spacing: 0.08em; }
  .head { padding: 8px 56px 16px; }
  h1 { font-size: 42px; font-weight: 800; letter-spacing: -0.025em; line-height: 1.12; }
  .main { flex: 1; padding: 4px 56px 46px; display: flex; gap: 30px; align-items: stretch; min-height: 0; }
  .card {
    background: ${dark ? 'rgba(255,255,255,0.08)' : '#FFFFFF'};
    border: 1px solid ${dark ? 'rgba(255,255,255,0.16)' : '#D7E2F1'};
    border-radius: 20px; padding: 22px 24px;
    box-shadow: ${dark ? '0 18px 48px rgba(0,0,0,0.28)' : '0 14px 36px rgba(7,27,113,0.07)'};
  }
  .screen-frame {
    background: #FFFFFF; border-radius: 18px; overflow: hidden;
    border: 2px solid ${dark ? 'rgba(255,255,255,0.22)' : '#CBD8EC'};
    box-shadow: 0 20px 52px rgba(7,27,113,0.15);
    display: flex; flex-direction: column;
  }
  .screen-bar {
    height: 32px; background: #0B1F6A; padding: 0 14px;
    display: flex; align-items: center; gap: 7px; flex-shrink: 0;
  }
  .dot { width: 10px; height: 10px; border-radius: 50%; }
  .bar-url {
    margin-left: 8px; font-size: 13px; font-weight: 600; color: rgba(255,255,255,0.88);
    font-family: Consolas, monospace;
  }
  .screen-frame img { width: 100%; height: 100%; object-fit: cover; object-position: top center; display: block; }
  .phone-bezel {
    background: #0F172A; border-radius: 40px; padding: 12px;
    border: 3px solid #334155; box-shadow: 0 22px 54px rgba(7,27,113,0.22);
    display: flex; flex-direction: column;
  }
  .phone-screen {
    width: 100%; height: 100%; border-radius: 29px; overflow: hidden; background: #fff;
  }
  .phone-screen img { width: 100%; height: 100%; object-fit: cover; object-position: top center; display: block; }
  .bullet-list { display: flex; flex-direction: column; gap: 15px; }
  .bullet {
    display: flex; gap: 14px; align-items: flex-start;
    background: ${dark ? 'rgba(255,255,255,0.08)' : '#FFFFFF'};
    border: 1px solid ${dark ? 'rgba(255,255,255,0.16)' : '#D7E2F1'};
    border-radius: 16px; padding: 17px 19px;
    box-shadow: ${dark ? 'none' : '0 8px 22px rgba(7,27,113,0.05)'};
  }
  .b-num {
    width: 34px; height: 34px; border-radius: 10px; flex-shrink: 0;
    background: #1C71EF; color: #FFFFFF; font-weight: 800; font-size: 16px;
    display: flex; align-items: center; justify-content: center;
  }
  .b-title { font-size: 19px; font-weight: 800; margin-bottom: 4px; color: ${dark ? '#FFFFFF' : '#071B71'}; }
  .b-desc { font-size: 15.5px; line-height: 1.42; color: ${muted}; }
  .kpi {
    background: ${dark ? 'rgba(255,255,255,0.09)' : '#F8FAFF'};
    border: 1px solid ${dark ? 'rgba(255,255,255,0.18)' : '#DCE7F7'};
    border-radius: 16px; padding: 16px 18px;
  }
  .kpi-val { font-size: 36px; font-weight: 800; line-height: 1.05; color: ${dark ? '#60A5FA' : '#071B71'}; }
  .kpi-val.green { color: ${dark ? '#4ADE80' : '#15803D'}; }
  .kpi-val.amber { color: ${dark ? '#FBBF24' : '#D97706'}; }
  .kpi-lbl { font-size: 14.5px; font-weight: 600; color: ${muted}; margin-top: 5px; }
  code {
    font-family: Consolas, monospace; font-size: 0.92em;
    background: ${dark ? 'rgba(255,255,255,0.14)' : '#EFF6FF'};
    color: ${dark ? '#93C5FD' : '#1D4ED8'};
    padding: 1px 6px; border-radius: 6px; font-weight: 700;
  }
</style>
</head>
<body>
  <div class="top">
    <div class="top-left">
      <div>${dark ? EVIDENTLY_LOGO_DARK : EVIDENTLY_LOGO_LIGHT}</div>
      <span class="pill">${tag}</span>
    </div>
    <div class="step-num">${sceneNum} / 06</div>
  </div>
  <div class="head"><h1>${title}</h1></div>
  <div class="main">${bodyHtml}</div>
</body></html>`;
}

function buildToolPopupHtml(text) {
  const parts = text.split(':');
  const label = parts.length > 1 ? parts[0].trim().toUpperCase() : 'TOOLS';
  const body = parts.length > 1 ? parts.slice(1).join(':').trim() : text;

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1920px; height: 1080px; overflow: hidden;
    background: transparent !important;
    font-family: "Segoe UI", Inter, -apple-system, sans-serif;
  }
  .popup {
    position: fixed; right: 48px; bottom: 26px;
    display: inline-flex; align-items: center; gap: 12px;
    padding: 12px 22px 12px 16px; border-radius: 999px;
    background: rgba(7, 27, 113, 0.92);
    border: 1.5px solid rgba(125, 211, 252, 0.45);
    box-shadow: 0 14px 36px rgba(4, 15, 66, 0.45), 0 0 0 1px rgba(255,255,255,0.08) inset;
    color: #FFFFFF;
  }
  .badge {
    display: inline-flex; align-items: center; gap: 6px;
    background: #1C71EF; color: #FFFFFF;
    font-size: 12px; font-weight: 800; letter-spacing: 0.08em;
    padding: 4px 10px; border-radius: 999px;
  }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: #7DD3FC; }
  .txt { font-size: 15.5px; font-weight: 600; letter-spacing: 0.01em; color: #F1F5F9; }
</style>
</head>
<body>
  <div class="popup">
    <span class="badge"><span class="dot"></span>${label}</span>
    <span class="txt">${body}</span>
  </div>
</body></html>`;
}

function main() {
  // Load real live UI captures + real empirical charts
  const imgPhoneBrief = fileDataUri(path.join(CAPTURES_DIR, 'phone_idle_brief.png'));
  const imgPhoneRec = fileDataUri(path.join(CAPTURES_DIR, 'phone_recording_annotated.png'));
  const imgDesktopChecklist = fileDataUri(path.join(CAPTURES_DIR, 'desktop_checklist_provenance.png'));
  const imgDesktopGraph = fileDataUri(path.join(CAPTURES_DIR, 'desktop_evidence_graph.png'));
  const imgDesktopMeter = fileDataUri(path.join(CAPTURES_DIR, 'desktop_meter_conflict_image.png'));
  const imgDesktopPhotos = fileDataUri(path.join(CAPTURES_DIR, 'desktop_photos_gallery.png'));
  const imgGlareMeter = fileDataUri(path.join(ROOT_DIR, 'Hackathon Images', 'Gemini_Generated_Image_dojgfxdojgfxdojg.jpeg'));
  const imgChartRoc = fileDataUri(path.join(CAPTURES_DIR, 'chart_roc_clean.png'));
  const imgChartHitl = fileDataUri(path.join(CAPTURES_DIR, 'chart_hitl_clean.png'));

  const slideDefs = [
    // 01: INTRO
    {
      id: 's01_intro',
      html: wrapSlide({
        sceneNum: '01',
        tag: STORY.scenes[0].tag,
        title: STORY.scenes[0].title,
        dark: true,
        bodyHtml: `
          <div style="flex:1;display:flex;flex-direction:column;justify-content:space-between;gap:26px;">
            <p style="font-size:26px;line-height:1.44;color:rgba(241,245,249,0.94);font-weight:500;max-width:1420px;">
              Capture live walkthrough audio and raw site photos on mobile — and automatically produce
              <strong style="color:#7DD3FC;">speaker-annotated transcripts</strong>,
              <strong style="color:#4ADE80;">evidence-linked checklists</strong>, and
              <strong style="color:#FBBF24;">conflict-checked photo attachments</strong>.
            </p>
            <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:22px;flex:1;min-height:0;">
              <div class="screen-frame" style="background:#0B1F6A;">
                <div class="screen-bar"><span class="bar-url" style="margin-left:0;">1. Live Voice &amp; Speakers</span></div>
                <img src="${imgPhoneRec}" style="object-position:top center;" />
              </div>
              <div class="screen-frame" style="background:#0B1F6A;">
                <div class="screen-bar"><span class="bar-url" style="margin-left:0;">2. Interactive Evidence Graph</span></div>
                <img src="${imgDesktopGraph}" style="object-position:center;" />
              </div>
              <div class="screen-frame" style="background:#0B1F6A;">
                <div class="screen-bar"><span class="bar-url" style="margin-left:0;">3. Checklist + Attached Photos</span></div>
                <img src="${imgDesktopMeter}" style="object-position:top center;" />
              </div>
              <div class="screen-frame" style="background:#0B1F6A;">
                <div class="screen-bar"><span class="bar-url" style="margin-left:0;">4. 100-Scenario Proof</span></div>
                <img src="${imgChartRoc}" style="object-fit:contain;background:#fff;" />
              </div>
            </div>
            <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:16px;padding-bottom:14px;">
              <div class="kpi"><div class="kpi-val green">100%</div><div class="kpi-lbl">Verbatim Quote Grounding</div></div>
              <div class="kpi"><div class="kpi-val">0.977</div><div class="kpi-lbl">Speech↔Photo Conflict AUROC</div></div>
              <div class="kpi"><div class="kpi-val green">97.6%</div><div class="kpi-lbl">Auto-Accept Accuracy (τ≥90%)</div></div>
              <div class="kpi"><div class="kpi-val amber">0.99 s</div><div class="kpi-lbl">Single-Pass Calibration (0 out tok)</div></div>
            </div>
          </div>
        `,
      }),
    },

    // 02: VOICE RECORDING & SPEAKER ANNOTATION
    {
      id: 's02_voice_speakers',
      html: wrapSlide({
        sceneNum: '02',
        tag: STORY.scenes[1].tag,
        title: STORY.scenes[1].title,
        bodyHtml: `
          <div style="display:flex;gap:24px;align-items:center;justify-content:center;width:790px;flex-shrink:0;">
            <div style="display:flex;flex-direction:column;align-items:center;gap:10px;">
              <div class="phone-bezel" style="width:368px;height:755px;">
                <div class="phone-screen"><img src="${imgPhoneBrief}" /></div>
              </div>
              <div style="font-size:15px;font-weight:700;color:#1C71EF;">① 5-Second Voice Brief Anchor</div>
            </div>
            <div style="display:flex;flex-direction:column;align-items:center;gap:10px;">
              <div class="phone-bezel" style="width:368px;height:755px;">
                <div class="phone-screen"><img src="${imgPhoneRec}" /></div>
              </div>
              <div style="font-size:15px;font-weight:700;color:#15803D;">② Live Gradium STT &amp; Speaker Tags</div>
            </div>
          </div>
          <div style="flex:1;display:flex;flex-direction:column;justify-content:center;gap:18px;padding-bottom:36px;">
            <div class="bullet-list">
              <div class="bullet">
                <div class="b-num">1</div>
                <div>
                  <div class="b-title">5-Second Voice Anchor &amp; RMS Baseline</div>
                  <div class="b-desc">Before walking inside, a short voice brief captures the appraiser's acoustic fingerprint plus microphone proximity baseline (<code>~1.0×</code> appraiser vs. <code>&lt;0.6×</code> homeowner).</div>
                </div>
              </div>
              <div class="bullet">
                <div class="b-num" style="background:#0F766E;">2</div>
                <div>
                  <div class="b-title">Gradium Real-Time Speech-to-Text</div>
                  <div class="b-desc">Streams live 24 kHz audio through our low-latency <strong>Gradium</strong> WebSocket pipeline with semantic turn detection so zero opening syllables drop.</div>
                </div>
              </div>
              <div class="bullet">
                <div class="b-num" style="background:#15803D;">3</div>
                <div>
                  <div class="b-title">Two-Stage Speaker Annotation</div>
                  <div class="b-desc"><strong>Live:</strong> Provisional role + mic RMS ratio tags every turn instantly.<br/><strong>Post-session:</strong> Batch acoustic verification against the anchor flags only uncertain overlaps for <strong>1-tap review</strong>.</div>
                </div>
              </div>
            </div>
          </div>
        `,
      }),
    },

    // 03: DEEP DIVE 1 — EVIDENCE SELECTION & EVIDENCE GRAPH
    {
      id: 's03_evidence_graph',
      html: wrapSlide({
        sceneNum: '03',
        tag: STORY.scenes[2].tag,
        title: STORY.scenes[2].title,
        bodyHtml: `
          <div style="flex:1.42;display:flex;flex-direction:column;">
            <div class="screen-frame" style="flex:1;">
              <div class="screen-bar">
                <span class="dot" style="background:#EF4444;"></span>
                <span class="dot" style="background:#F59E0B;"></span>
                <span class="dot" style="background:#22C55E;"></span>
                <span class="bar-url">Evidently Desktop · Interactive 2D Evidence Graph (82 Linked Nodes)</span>
              </div>
              <img src="${imgDesktopGraph}" style="object-fit:cover;object-position:center top;" />
            </div>
          </div>
          <div style="flex:0.62;display:flex;flex-direction:column;justify-content:space-between;gap:16px;padding-bottom:44px;">
            <div class="bullet-list" style="gap:14px;">
              <div class="bullet">
                <div class="b-num" style="background:#0F766E;">0</div>
                <div>
                  <div class="b-title">Automatic Block Pruning</div>
                  <div class="b-desc">Scores PV, Heat Pump &amp; Grid relevance first—hiding irrelevant sections while maintaining <strong>100% immunity</strong> to solar-thermal decoys.</div>
                </div>
              </div>
              <div class="bullet">
                <div class="b-num">1</div>
                <div>
                  <div class="b-title">Evidence-to-Requirement Mapping</div>
                  <div class="b-desc">Links every spoken quote and unlabeled photo directly to official checklist requirements—zero orphan facts.</div>
                </div>
              </div>
              <div class="bullet">
                <div class="b-num" style="background:#D97706;">2</div>
                <div>
                  <div class="b-title">Auditable Conflict &amp; Gap Graph</div>
                  <div class="b-desc">Filter instantly by <strong>All</strong>, <strong>Conflicts</strong>, <strong>Missing</strong>, or <strong>Flags</strong> to trace why every answer was chosen.</div>
                </div>
              </div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
              <div class="kpi"><div class="kpi-val green">100%</div><div class="kpi-lbl">PV / HP Pruning F1</div></div>
              <div class="kpi"><div class="kpi-val">99.6%</div><div class="kpi-lbl">Cross-Block Sync</div></div>
            </div>
          </div>
        `,
      }),
    },

    // 04: DEEP DIVE 2 — CHECKLIST AUTO-FILL, GUARDRAILS & CALIBRATION
    {
      id: 's04_checklist_fill',
      html: wrapSlide({
        sceneNum: '04',
        tag: STORY.scenes[3].tag,
        title: STORY.scenes[3].title,
        bodyHtml: `
          <div style="flex:1.54;display:flex;flex-direction:column;">
            <div class="screen-frame" style="flex:1;background:#F1F5F9;">
              <div class="screen-bar">
                <span class="dot" style="background:#EF4444;"></span>
                <span class="dot" style="background:#F59E0B;"></span>
                <span class="dot" style="background:#22C55E;"></span>
                <span class="bar-url">Evidently Desktop · Smart Checklist + AI Provenance &amp; Evidence Inspector</span>
              </div>
              <img src="${imgDesktopChecklist}" style="object-fit:contain;object-position:top center;background:#F1F5F9;" />
            </div>
          </div>
          <div style="flex:0.54;display:flex;flex-direction:column;justify-content:space-between;gap:14px;padding-bottom:44px;">
            <div class="bullet-list" style="gap:14px;">
              <div class="bullet">
                <div class="b-num">1</div>
                <div>
                  <div class="b-title">Click-to-Verify Provenance</div>
                  <div class="b-desc">Every Radio, Checkbox &amp; Freetext field displays its source chip (<code>from transcript</code> / <code>from photo</code>) and jumps straight to the verbatim quote.</div>
                </div>
              </div>
              <div class="bullet" style="border-left:5px solid #DC2626;">
                <div class="b-num" style="background:#DC2626;">✓</div>
                <div>
                  <div class="b-title">Deterministic Quote Guardrails</div>
                  <div class="b-desc">Local sliding-window check enforces exact numbers (<code>6 kW ≠ 8 kW</code>) and EN/DE negations (<code>"nicht"</code>)—capping any hallucinated claim immediately.</div>
                </div>
              </div>
              <div class="bullet" style="border-left:5px solid #15803D;">
                <div class="b-num" style="background:#15803D;">%</div>
                <div>
                  <div class="b-title">Sub-Second Calibrated Confidence</div>
                  <div class="b-desc">Scores ~171 checklist decisions in <strong>0.99 s</strong> with <strong>0 output tokens</strong>, auto-accepting high-confidence items and flagging only gaps.</div>
                </div>
              </div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
              <div class="kpi"><div class="kpi-val green">100%</div><div class="kpi-lbl">Guardrail Precision</div></div>
              <div class="kpi"><div class="kpi-val">−38.2%</div><div class="kpi-lbl">High-Conf Errors</div></div>
            </div>
          </div>
        `,
      }),
    },

    // 05: DEEP DIVE 3 — IMAGE ATTACHMENT, PHOTO QA & CONFLICTS
    {
      id: 's05_images_conflicts',
      html: wrapSlide({
        sceneNum: '05',
        tag: STORY.scenes[4].tag,
        title: STORY.scenes[4].title,
        bodyHtml: `
          <div style="flex:1.54;display:flex;flex-direction:column;">
            <div class="screen-frame" style="flex:1;background:#F1F5F9;">
              <div class="screen-bar">
                <span class="dot" style="background:#EF4444;"></span>
                <span class="dot" style="background:#F59E0B;"></span>
                <span class="dot" style="background:#22C55E;"></span>
                <span class="bar-url">Evidently Desktop · Meter Cabinet Attachment &amp; Speech ↔ Photo Conflict</span>
              </div>
              <img src="${imgDesktopMeter}" style="object-fit:contain;object-position:top center;background:#F1F5F9;" />
            </div>
          </div>
          <div style="flex:0.54;display:flex;flex-direction:column;justify-content:space-between;gap:14px;padding-bottom:44px;">
            <div class="screen-frame" style="height:265px;">
              <div class="screen-bar" style="height:28px;background:#1E293B;">
                <span class="bar-url" style="font-size:12px;margin-left:0;">Auto-Attached Site Photos · 0% Hallucinated Photo IDs</span>
              </div>
              <img src="${imgDesktopPhotos}" style="object-fit:cover;object-position:right top;" />
            </div>
            <div class="card" style="padding:16px 18px;border-left:5px solid #D97706;background:#FFFBEB;display:flex;gap:14px;align-items:center;">
              <img src="${imgGlareMeter}" style="width:128px;height:112px;object-fit:cover;border-radius:12px;border:1.5px solid #F59E0B;flex-shrink:0;" />
              <div>
                <div style="font-size:13px;font-weight:800;color:#B45309;letter-spacing:0.06em;text-transform:uppercase;">Automated Photo QA</div>
                <div style="font-size:18px;font-weight:800;color:#0F172A;margin:3px 0;">Flags Glare, Blur &amp; Obstructions</div>
                <div style="font-size:14.5px;color:#475569;line-height:1.38;">Catches unreadable flash glare or blocked views for instant retake (<strong>0.965 AUROC</strong> across 200 cellar &amp; roof photos).</div>
              </div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
              <div class="kpi"><div class="kpi-val green">100%</div><div class="kpi-lbl">Radio Conflict Recall</div></div>
              <div class="kpi"><div class="kpi-val">95.2%</div><div class="kpi-lbl">Resolved to Photo Truth</div></div>
            </div>
          </div>
        `,
      }),
    },

    // 06: STATISTICS & LIVE ON STAGE FINALE
    {
      id: 's06_statistics',
      html: wrapSlide({
        sceneNum: '06',
        tag: STORY.scenes[5].tag,
        title: STORY.scenes[5].title,
        dark: true,
        bodyHtml: `
          <div style="flex:1;display:flex;flex-direction:column;gap:16px;padding-bottom:32px;">
            <div style="display:grid;grid-template-columns:repeat(6,1fr);gap:14px;">
              <div class="kpi"><div class="kpi-val green">100%</div><div class="kpi-lbl">Quote Grounding</div></div>
              <div class="kpi"><div class="kpi-val green">100%</div><div class="kpi-lbl">Guardrail Precision</div></div>
              <div class="kpi"><div class="kpi-val">0.977</div><div class="kpi-lbl">Conflict AUROC</div></div>
              <div class="kpi"><div class="kpi-val">0.965</div><div class="kpi-lbl">Photo QA AUROC</div></div>
              <div class="kpi"><div class="kpi-val green">97.6%</div><div class="kpi-lbl">Acc @ τ≥90%</div></div>
              <div class="kpi"><div class="kpi-val amber">72.8%</div><div class="kpi-lbl">Automated · 0.99s</div></div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;flex:1;min-height:0;">
              <div class="screen-frame" style="background:#FFFFFF;">
                <div class="screen-bar" style="height:30px;background:#0B1F6A;">
                  <span class="bar-url" style="margin-left:0;">Empirical ROC Curves · Contradictions, Missing Info &amp; Photo QA</span>
                </div>
                <div style="flex:1;padding:10px;background:#FFFFFF;display:flex;align-items:center;justify-content:center;min-height:0;">
                  <img src="${imgChartRoc}" style="width:100%;height:100%;object-fit:contain;" />
                </div>
              </div>
              <div class="screen-frame" style="background:#FFFFFF;">
                <div class="screen-bar" style="height:30px;background:#0B1F6A;">
                  <span class="bar-url" style="margin-left:0;">Error Reduction &amp; Human-in-the-Loop Risk-Coverage Curve</span>
                </div>
                <div style="flex:1;padding:10px;background:#FFFFFF;display:flex;align-items:center;justify-content:center;min-height:0;">
                  <img src="${imgChartHitl}" style="width:100%;height:100%;object-fit:contain;" />
                </div>
              </div>
            </div>
            <div class="card" style="padding:16px 26px;display:flex;align-items:center;justify-content:space-between;background:linear-gradient(90deg, rgba(28,113,239,0.34) 0%, rgba(125,211,252,0.16) 100%);border:1.5px solid rgba(125,211,252,0.42);">
              <div style="font-size:21px;font-weight:800;color:#FFFFFF;">
                3,076 Official Checklist Decisions · 252 Neutral-Named Site Photos · 0 Pipeline Failures
              </div>
              <div style="font-size:19px;font-weight:800;padding:10px 22px;border-radius:999px;background:#22C55E;color:#052E16;box-shadow:0 8px 24px rgba(34,197,94,0.35);">
                Let’s prove it live on stage →
              </div>
            </div>
          </div>
        `,
      }),
    },
  ];

  for (let i = 0; i < slideDefs.length; i++) {
    const s = slideDefs[i];
    const sceneMeta = STORY.scenes[i];

    const slideHtmlPath = path.join(SLIDES_DIR, `${s.id}.html`);
    const slidePngPath = path.join(FRAMES_DIR, `${s.id}.png`);
    fs.writeFileSync(slideHtmlPath, s.html, 'utf-8');
    renderHtml(slideHtmlPath, slidePngPath, false);

    const popupHtmlPath = path.join(SLIDES_DIR, `${s.id}_popup.html`);
    const popupPngPath = path.join(FRAMES_DIR, `${s.id}_popup.png`);
    fs.writeFileSync(popupHtmlPath, buildToolPopupHtml(sceneMeta.toolPopup), 'utf-8');
    renderHtml(popupHtmlPath, popupPngPath, true);
  }

  console.log('All 6 1080p frames + 6 transparent tool pop-ups rendered!');
}

main();
