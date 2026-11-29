/**
 * Drives headless Chrome via Chrome DevTools Protocol (using Node 24's native WebSocket)
 * against a local Evidently server on port 8098 to capture crisp, real interactive UI states
 * for the <= 2-minute demo video.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(__dirname, 'captures_2min');
fs.mkdirSync(OUT_DIR, { recursive: true });

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];
const BROWSER = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!BROWSER) throw new Error('Chrome/Edge not found');

const PORT = 8098;
const CDP_PORT = 9229;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || JSON.stringify(res.exceptionDetails));
    }
    return res.result?.value;
  }
  async setViewport(width, height, deviceScaleFactor = 2) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor,
      mobile: width <= 500,
    });
  }
  async goto(url, waitMs = 1800) {
    await this.send('Page.navigate', { url });
    await sleep(waitMs);
  }
  async screenshot(outFile) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(outFile, Buffer.from(data, 'base64'));
    console.log(`[cdp-shot] ${path.basename(outFile)} (${(fs.statSync(outFile).size / 1024).toFixed(0)} KB)`);
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

async function waitForJson(url, retries = 30) {
  for (let i = 0; i < retries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch {}
    await sleep(300);
  }
  throw new Error(`Timeout waiting for ${url}`);
}

async function main() {
  console.log('Starting Evidently server on port', PORT);
  const srv = spawn(process.execPath, [path.join(ROOT_DIR, 'app', 'server.mjs')], {
    env: { ...process.env, PORT: String(PORT), HTTPS_PORT: '8498' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const userDataDir = path.join(os.tmpdir(), `evidently_cdp_${Date.now()}`);
  fs.mkdirSync(userDataDir, { recursive: true });

  const chrome = spawn(
    BROWSER,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--hide-scrollbars',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  chrome.stderr.on('data', (d) => {
    const s = d.toString().trim();
    if (s) console.error('[chrome]', s.slice(0, 200));
  });
  srv.stdout.on('data', (d) => console.log('[srv]', d.toString().trim()));
  srv.stderr.on('data', (d) => console.error('[srv err]', d.toString().trim()));

  try {
    await sleep(1800);
    // Wait until /phone returns HTTP 200
    let srvReady = false;
    for (let i = 0; i < 30; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${PORT}/phone`);
        if (r.ok) { srvReady = true; break; }
      } catch {}
      await sleep(300);
    }
    if (!srvReady) throw new Error(`Timeout waiting for http://127.0.0.1:${PORT}/phone`);
    const targets = await waitForJson(`http://127.0.0.1:${CDP_PORT}/json/list`, 25);
    const page = targets.find((t) => t.type === 'page');
    if (!page) throw new Error('No Chrome page target found');

    const cdp = new CDPClient(page.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    // ------------------------------------------------------------
    // 1. /phone — Idle with Saved 5s Voice Brief Anchor
    // ------------------------------------------------------------
    await cdp.setViewport(412, 860, 2);
    await cdp.goto(`http://127.0.0.1:${PORT}/phone`, 1500);
    await cdp.eval(`(() => {
      localStorage.setItem("evidently_appraiser_anchor_v1", JSON.stringify({
        audioBase64: "UklGRg==",
        mimeType: "audio/wav",
        durationSec: 5.2,
        baselineRms: 0.082,
        transcript: "PV and heat pump site appraisal at Kastanienstraße 3 for Peter Schulze.",
        task: "PV + Heat Pump Appraisal",
        ownerName: "Peter Schulze",
        address: "Kastanienstraße 3, Potsdam",
        savedAt: new Date().toISOString()
      }));
    })()`);
    await cdp.goto(`http://127.0.0.1:${PORT}/phone`, 1500);
    await cdp.eval(`(() => {
      const inp = document.getElementById("site-name-input");
      if (inp) inp.value = "Kastanienstraße 3, Potsdam";
    })()`);
    await sleep(300);
    await cdp.screenshot(path.join(OUT_DIR, 'phone_idle_brief.png'));

    // ------------------------------------------------------------
    // 2. /phone — Active Recording with Gradium Live STT & Speaker Annotation
    // ------------------------------------------------------------
    await cdp.eval(`(() => {
      const demoBtn = document.querySelector('[data-input-mode="demo"]');
      if (demoBtn) demoBtn.click();
      const startBtn = document.getElementById('btn-start-appraisal');
      if (startBtn) startBtn.click();
    })()`);
    await sleep(1200);
    await cdp.eval(`(() => {
      // Pause demo auto-append so our clean annotated turns stay crisp & in order
      const pauseBtn = document.getElementById('btn-pause');
      if (pauseBtn) pauseBtn.click();
      // Keep recording dot pulsing visually
      const timer = document.getElementById('live-timer');
      if (timer) timer.textContent = '04:18';
      const cnt = document.getElementById('count-transcript');
      if (cnt) cnt.textContent = '5';
      const mcnt = document.getElementById('count-media');
      if (mcnt) mcnt.textContent = '7';
      const vText = document.getElementById('verify-status-text');
      if (vText) vText.textContent = 'Gradium live · Anchor verified';
      const banner = document.getElementById('review-banner');
      if (banner) {
        banner.classList.remove('hidden');
        const bt = document.getElementById('review-banner-text');
        if (bt) bt.textContent = '1 overlap turn flagged · tap to confirm';
      }
      const feed = document.getElementById('transcript-feed');
      if (feed) {
        const turns = [
          { spk: 'Appraiser', cls: 's0', time: '00:12', badge: '98% · anchor', flagged: false, text: 'Let’s start with your goals — are we planning solar PV, a heat pump, or both?' },
          { spk: 'Peter Schulze', cls: 's1', time: '00:24', badge: '95% · RMS 0.44×', flagged: false, text: 'Both! Around 4.2 kWp solar on the south roof and an air-to-water heat pump.' },
          { spk: 'Appraiser', cls: 's0', time: '01:08', badge: '97% · anchor', flagged: false, text: 'Great — let’s check the meter cabinet and boiler room downstairs.' },
          { spk: 'Peter Schulze', cls: 's1', time: '02:15', badge: '93% · verified', flagged: false, text: 'The meter cabinet was modernized in 2018, so no replacement should be needed.' },
          { spk: 'Overlap · Review', cls: 's2', time: '02:39', badge: '64% · tap to verify', flagged: true, text: 'Hold on — I see porcelain fuses on a wooden board, snapping a photo now.' },
        ];
        feed.innerHTML = turns.map((t) => \`
          <div class="turn-card \${t.flagged ? 'needs-review' : ''}" style="background:\${t.flagged ? '#FFFBEB' : '#FFFFFF'};border:1.5px solid \${t.flagged ? '#F59E0B' : '#E2E8F0'};border-radius:14px;padding:10px 12px;margin-bottom:8px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
              <div style="display:flex;align-items:center;gap:6px;">
                <span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:\${t.cls==='s0'?'#DBEAFE':t.cls==='s1'?'#DCFCE7':'#FEF3C7'};color:\${t.cls==='s0'?'#1D4ED8':t.cls==='s1'?'#15803D':'#B45309'};">\${t.spk}</span>
                <span style="font-size:11px;color:#64748B;font-family:monospace;">\${t.time}</span>
              </div>
              <span style="font-size:10.5px;font-weight:700;padding:2px 7px;border-radius:999px;background:\${t.flagged?'#FEF3C7':'#ECFDF5'};color:\${t.flagged?'#B45309':'#047857'};border:1px solid \${t.flagged?'#FCD34D':'#A7F3D0'};">\${t.badge}</span>
            </div>
            <div style="font-size:13px;line-height:1.38;color:#0F172A;">\${t.text}</div>
          </div>
        \`).join('');
        feed.scrollTop = 0;
      }
      const cap = document.getElementById('live-caption');
      if (cap) {
        cap.classList.remove('hidden');
        document.getElementById('caption-speaker').textContent = 'Appraiser';
        document.getElementById('caption-text').textContent = 'Capturing open meter cabinet & roof tiles…';
      }
    })()`);
    await sleep(300);
    await cdp.screenshot(path.join(OUT_DIR, 'phone_recording_annotated.png'));

    // ------------------------------------------------------------
    // 3. /desktop — Checklist + AI Provenance & Evidence Inspector
    // ------------------------------------------------------------
    await cdp.setViewport(1440, 900, 2);
    await cdp.goto(`http://127.0.0.1:${PORT}/desktop/appraisals/app-sc-040-contradiction?nosse=1`, 2600);
    await cdp.screenshot(path.join(OUT_DIR, 'desktop_checklist_provenance.png'));

    // ------------------------------------------------------------
    // 4. /desktop — Expanded Full-Screen Interactive Evidence Graph
    // ------------------------------------------------------------
    const expandedGraph = await cdp.eval(`(() => {
      const btn = document.querySelector('[data-eg-expand], .eg-expand-btn, button[title*="Expand" i], button[aria-label*="Expand" i]');
      if (btn) { btn.click(); return 'selector'; }
      // Fallback: find the expand button next to Fit inside the inspector
      const fitBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === 'Fit');
      if (fitBtn && fitBtn.nextElementSibling) { fitBtn.nextElementSibling.click(); return 'next-to-fit'; }
      return false;
    })()`);
    console.log('Expanded Evidence Graph:', expandedGraph);
    await sleep(2200);
    await cdp.eval(`(() => {
      const fitBtn = Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === 'Fit');
      if (fitBtn) fitBtn.click();
    })()`);
    await sleep(1000);
    await cdp.screenshot(path.join(OUT_DIR, 'desktop_evidence_graph.png'));

    // ------------------------------------------------------------
    // 5. /desktop — Meter Cabinet Segment: Attached Photo + Speech-vs-Photo Conflict (clean, no download toast!)
    // ------------------------------------------------------------
    await cdp.goto(`http://127.0.0.1:${PORT}/desktop/appraisals/app-sc-040-contradiction?nosse=1`, 2000);
    const clickedMeter = await cdp.eval(`(() => {
      const btns = Array.from(document.querySelectorAll('#wb-sidebar button'));
      const mBtn = btns.find((b) => /meter cabinet/i.test(b.textContent || ''));
      if (mBtn) { mBtn.click(); return true; }
      return false;
    })()`);
    console.log('Clicked Meter Cabinet segment:', clickedMeter);
    await sleep(1800);
    await cdp.screenshot(path.join(OUT_DIR, 'desktop_meter_conflict_image.png'));

    // ------------------------------------------------------------
    // 6. /desktop — Photo QA Defect Scenario (Flash Glare Retake)
    // ------------------------------------------------------------
    await cdp.goto(`http://127.0.0.1:${PORT}/desktop/appraisals/app-sc-058-photo_qa_defect?nosse=1`, 2200);
    const clickedQaSeg = await cdp.eval(`(() => {
      const btns = Array.from(document.querySelectorAll('#wb-sidebar button'));
      const qaBtn = btns.find((b) => /conflict|retake|meter|pv system/i.test(b.textContent || '') && b.querySelector('.issue'));
      if (qaBtn) { qaBtn.click(); return qaBtn.textContent.trim(); }
      const photoBtn = btns.find((b) => /photos/i.test(b.textContent || ''));
      if (photoBtn) { photoBtn.click(); return 'photos'; }
      return null;
    })()`);
    console.log('Clicked Photo QA segment:', clickedQaSeg);
    await sleep(1500);
    await cdp.screenshot(path.join(OUT_DIR, 'desktop_photo_qa.png'));

    // Also capture Photos gallery view of sc-040 so we can show image routing if helpful
    await cdp.goto(`http://127.0.0.1:${PORT}/desktop/appraisals/app-sc-040-contradiction?nosse=1`, 1800);
    await cdp.eval(`(() => {
      const pBtn = document.querySelector('#wb-sidebar [data-center-mode="photos"]');
      if (pBtn) pBtn.click();
    })()`);
    await sleep(1400);
    await cdp.screenshot(path.join(OUT_DIR, 'desktop_photos_gallery.png'));

    cdp.close();
    console.log('All live UI captures completed!');
  } catch (err) {
    console.error('[capture error]', err);
    throw err;
  } finally {
    try { chrome.kill(); } catch {}
    try { srv.kill(); } catch {}
    await sleep(400);
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
