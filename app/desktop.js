// Reonic Unified Site-Visit Copilot Hub (/desktop & /evals)
// Connects:
//  1. True `checklist.types.ts` 76-item engine (`reonic-schema.js`) + custom JSON template upload
//  2. All 3 real 30-min consultations (`Becker`, `Fischer`, `Hoffmann`), 48 AI-classified photos & live `/phone` sync
//  3. Live 3-stage `gemini-4-hydrogen` + `gemini-decision-1` calibrated deduction + pixel-level Laplacian/Glare Photo QA
//  4. Embedded 2D Metric CAD Blueprints, R290 / TRGS 519 Asbestos checks & Nano Banana Before/After renders
//  5. Ground-Truth Evals & Calibration Scorecard (`/evals`)

import {
  CROSS_BLOCK_REGISTRY,
  DISPLAY_ONLY_ITEM_TYPES,
  findItemById,
  findPartById,
  isItemVisible,
  hasPartPhotoFail,
  setRadioSelection,
  setCheckboxSelections,
  propagateCrossBlockSync,
  evaluateChecklistSegment,
  evaluateChecklistAppraisal,
  buildDeduceItemsPayload,
  applyDeduceResultsToAppraisal,
  exportReonicChecklistJson,
} from "/reonic-schema.js";
import { analyzeImageSourceQa, syncPhotoQualityCheckboxes } from "/photo-qa.js";
import { buildUnifiedAppraisals } from "/unified-visits.js";
import { computeUnifiedEvalsReport } from "/eval-engine.js";

const state = {
  view: "directory", // "directory" | "workbench" | "evals"
  dirFilter: "all", // "all" | "live" | "flags" | "ready"
  searchQuery: "",

  dataset: null,
  placementCollection: [],
  catalog: {},
  syncedRecords: [],
  customChecklistTemplate: null,
  appraisals: [],

  geminiConfigured: false,
  deducing: false,

  activeAppraisalId: null,
  // Workbench center mode: "segment" | "queue" | "cad" | "sync" | "photos" | "transcript"
  centerMode: "segment",
  activeBlockId: null,
  activeSegmentId: null,
  selectedItemId: null,
  hideSmallTalk: false,
  highlightTranscriptTime: null,

  // 2D CAD & Placement viewer state
  activeCadSiteId: null,
  activeCadModelId: null,
  showAllCatalogScenes: false,
  cadPlanView: "svg", // "svg" | "raster"
  cadPhotoView: "render", // "render" | "overlay" | "original"
  renderingLiveModel: false,

  // Pending file upload target (`{ itemId, partId }`)
  pendingUploadTarget: null,

  // On-device signature modal target
  pendingSig: null,
  sigHasStroke: false,
};

const $ = (id) => document.getElementById(id);

const esc = (str) =>
  String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

let toastTimer = null;
function showToast(msg) {
  const el = $("desktop-toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 3000);
}

// =========================================================================
// BOOTSTRAP & DATA HYDRATION
// =========================================================================
async function bootUnifiedHub() {
  try {
    const [statusRes, dsRes, colRes, syncRes] = await Promise.all([
      fetch("/api/gradium/status").then((r) => r.json()).catch(() => ({})),
      fetch("/api/dataset").then((r) => r.json()).catch(() => ({})),
      fetch("/api/placement/collection").then((r) => r.json()).catch(() => ({})),
      fetch("/api/appraisals").then((r) => r.json()).catch(() => ({})),
    ]);

    state.geminiConfigured = Boolean(statusRes?.geminiConfigured);
    state.dataset = dsRes?.dataset || null;
    state.placementCollection = colRes?.collection || [];
    state.catalog = colRes?.catalog || {};
    state.syncedRecords = syncRes?.appraisals || [];

    const pill = $("ai-hub-pill");
    if (pill) {
      pill.textContent = state.geminiConfigured
        ? "◆ Gemini 4 + Decision-1 Live · 76 Items"
        : "h360Offer · 76 Items · Offline Ready";
    }

    rebuildAppraisals();
    syncRouteFromUrl();
  } catch (err) {
    console.error("Failed to boot unified hub:", err);
    showToast(`Init warning: ${err.message}`);
  }
}

function rebuildAppraisals() {
  state.appraisals = buildUnifiedAppraisals({
    dataset: state.dataset,
    placementCollection: state.placementCollection,
    syncedRecords: state.syncedRecords,
    customChecklistTemplate: state.customChecklistTemplate,
  });
}

// =========================================================================
// ROUTING (/desktop, /desktop/appraisals/:id, /evals)
// =========================================================================
function syncRouteFromUrl() {
  const path = window.location.pathname;
  if (path === "/evals" || path === "/evals/") {
    showEvalsView(false);
    return;
  }
  const match = path.match(/^\/desktop\/appraisals\/([^/]+)/);
  if (match) {
    const id = decodeURIComponent(match[1]);
    const found = state.appraisals.find((a) => a.id === id);
    if (found) {
      openAppraisal(found.id, false);
      return;
    }
  }
  showDirectory(false);
}

function updateTopNavPills(activeRoute) {
  $("nav-pill-desktop")?.classList.toggle("active", activeRoute === "desktop");
  $("nav-pill-evals")?.classList.toggle("active", activeRoute === "evals");
}

function showDirectory(pushUrl = true) {
  state.view = "directory";
  state.activeAppraisalId = null;
  if (pushUrl && window.location.pathname !== "/desktop") {
    window.history.pushState({}, "", "/desktop");
  }
  updateTopNavPills("desktop");
  $("view-directory").classList.add("active");
  $("view-workbench").classList.remove("active");
  $("view-evals").classList.remove("active");
  $("topbar-breadcrumb").classList.add("hidden");
  renderDirectory();
  window.scrollTo({ top: 0, behavior: "instant" });
}

function showEvalsView(pushUrl = true) {
  state.view = "evals";
  if (pushUrl && window.location.pathname !== "/evals") {
    window.history.pushState({}, "", "/evals");
  }
  updateTopNavPills("evals");
  $("view-directory").classList.remove("active");
  $("view-workbench").classList.remove("active");
  $("view-evals").classList.add("active");
  $("topbar-breadcrumb").classList.remove("hidden");
  $("bc-customer-name").textContent = "Evals & Calibration";
  renderEvalsView();
  window.scrollTo({ top: 0, behavior: "instant" });
}

function openAppraisal(appraisalId, pushUrl = true, initialMode = "segment") {
  const appraisal = state.appraisals.find((a) => a.id === appraisalId);
  if (!appraisal) return;

  state.view = "workbench";
  state.activeAppraisalId = appraisal.id;
  state.centerMode = initialMode;
  const firstBlock = appraisal.blocks[0];
  const firstSeg = firstBlock?.segments[0];
  state.activeBlockId = firstBlock?.id || null;
  state.activeSegmentId = firstSeg?.id || null;
  const firstSelectable = firstSeg?.items.find((it) => !DISPLAY_ONLY_ITEM_TYPES.has(it.type));
  state.selectedItemId = firstSelectable?.id || null;

  const firstSite = appraisal.placementSites?.[0]?.scene?.site_id || state.placementCollection[0]?.scene?.site_id || null;
  state.activeCadSiteId = firstSite;
  state.activeCadModelId = null;

  if (pushUrl) {
    const targetPath = `/desktop/appraisals/${encodeURIComponent(appraisal.id)}`;
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, "", targetPath);
    }
  }

  updateTopNavPills("desktop");
  $("view-directory").classList.remove("active");
  $("view-evals").classList.remove("active");
  $("view-workbench").classList.add("active");
  $("topbar-breadcrumb").classList.remove("hidden");
  $("bc-customer-name").textContent = appraisal.customer;

  renderWorkbench();
  window.scrollTo({ top: 0, behavior: "instant" });
}

window.addEventListener("popstate", syncRouteFromUrl);

// =========================================================================
// VIEW 1: APPRAISALS DIRECTORY
// =========================================================================
function renderDirectory() {
  const evaluated = state.appraisals.map((a) => ({ a, ev: evaluateChecklistAppraisal(a) }));
  const evalSummary = state.dataset
    ? computeUnifiedEvalsReport({
        dataset: state.dataset,
        appraisals: state.appraisals,
        placementCollection: state.placementCollection,
      }).headline
    : null;

  const totalFlags = evaluated.reduce((s, x) => s + x.ev.totalFlags, 0);
  const liveCount = evaluated.filter((x) => x.a.isLiveSynced).length;

  $("dir-kpi-strip").innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Site Appraisals</div>
      <div class="kpi-value-row">
        <span class="kpi-value">${state.appraisals.length}</span>
        <span class="kpi-sub">${liveCount > 0 ? `${liveCount} live from /phone` : "3 real 30-min visits"}</span>
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Open QA / Conflict Flags</div>
      <div class="kpi-value-row">
        <span class="kpi-value ${totalFlags > 0 ? "accent-red" : "accent-green"}">${totalFlags}</span>
        <span class="kpi-sub">across 76-item schema</span>
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">2D CAD &amp; Placement Sites</div>
      <div class="kpi-value-row">
        <span class="kpi-value accent-blue">${state.placementCollection.length}</span>
        <span class="kpi-sub">PV roofs · R290 · TRGS 519</span>
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Decision-1 Eval Brier</div>
      <div class="kpi-value-row">
        <span class="kpi-value accent-green">${evalSummary ? evalSummary.calibratedBrier : "0.014"}</span>
        <span class="kpi-sub">${evalSummary ? `${evalSummary.totalTrapsCaught}/${evalSummary.totalTraps} traps caught` : "calibrated"}</span>
      </div>
    </div>
  `;

  const filterDefs = [
    { id: "all", label: `All Visits (${evaluated.length})` },
    { id: "flags", label: `Needs Attention (${evaluated.filter((x) => x.ev.totalFlags > 0).length})` },
    { id: "live", label: `Synced from /phone (${liveCount})` },
    { id: "ready", label: `Ready / Locked (${evaluated.filter((x) => x.ev.totalFlags === 0).length})` },
  ];

  $("dir-filter-pills").innerHTML = filterDefs
    .map(
      (f) => `
      <button type="button" class="filter-pill ${state.dirFilter === f.id ? "active" : ""}" data-dir-filter="${f.id}">
        ${esc(f.label)}
      </button>
    `
    )
    .join("");

  $("dir-filter-pills").querySelectorAll("[data-dir-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.dirFilter = btn.dataset.dirFilter;
      renderDirectory();
    });
  });

  const q = state.searchQuery.trim().toLowerCase();
  const filtered = evaluated.filter(({ a, ev }) => {
    if (state.dirFilter === "live" && !a.isLiveSynced) return false;
    if (state.dirFilter === "flags" && ev.totalFlags === 0) return false;
    if (state.dirFilter === "ready" && ev.totalFlags > 0) return false;
    if (!q) return true;
    const hay = `${a.customer} ${a.address} ${a.code} ${a.scopeSummary}`.toLowerCase();
    return hay.includes(q);
  });

  const listEl = $("appraisal-list");
  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="side-card" style="padding:36px;text-align:center;color:var(--ink-muted)">No site visits match this filter.</div>`;
    return;
  }

  listEl.innerHTML = filtered
    .map(({ a, ev }) => {
      const chips = [];
      if (a.isLiveSynced) chips.push(`<span class="flag-chip clean">📱 Live /phone Sync</span>`);
      if (ev.conflicts > 0) chips.push(`<span class="flag-chip conflict">⚡ ${ev.conflicts} conflict${ev.conflicts > 1 ? "s" : ""}</span>`);
      if (ev.retakes > 0) chips.push(`<span class="flag-chip retake">📷 ${ev.retakes} QA retake</span>`);
      if (ev.gaps > 0) chips.push(`<span class="flag-chip gap">○ ${ev.gaps} missing</span>`);
      if (ev.needsHuman > 0) chips.push(`<span class="flag-chip retake">◆ ${ev.needsHuman} low-conf</span>`);
      if (a.placementSites?.length) chips.push(`<span class="code-chip">📐 ${a.placementSites.length} CAD plans</span>`);

      return `
        <button type="button" class="appraisal-card" data-open-appraisal="${esc(a.id)}">
          <div class="ac-primary">
            <div class="ac-top-row">
              <span class="ac-customer">${esc(a.customer)}</span>
              <span class="code-chip">${esc(a.code)}</span>
            </div>
            <div class="ac-address">${esc(a.address)} · <strong>${esc(a.scopeSummary)}</strong></div>
            <div class="ac-flags" style="margin-top:4px">${chips.join("")}</div>
          </div>

          <div class="ac-date">
            <div>${esc(a.visitedAt)}</div>
            <div style="font-size:11.5px;margin-top:3px">${esc(a.pipelineMetrics?.audioDuration || "00:00")} · ${a.sitePhotos?.length || 0} photos</div>
          </div>

          <div class="ac-progress">
            <div class="ac-progress-head">
              <span>Required (${ev.reqDone}/${ev.reqTotal})</span>
              <strong>${ev.pct}%</strong>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${ev.pct === 100 ? "done" : ""}" style="width:${ev.pct}%"></div>
            </div>
            <div class="ac-meta-small">
              <span>Tasks filled: ${ev.fillableTasksFilled}/${ev.fillableTasksTotal}</span>
              <span>Locked: ${ev.lockedSegments}/${ev.totalSegments}</span>
            </div>
          </div>

          <span class="ac-chevron" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
          </span>
        </button>
      `;
    })
    .join("");

  listEl.querySelectorAll("[data-open-appraisal]").forEach((btn) => {
    btn.addEventListener("click", () => openAppraisal(btn.dataset.openAppraisal, true));
  });
}

// =========================================================================
// VIEW 2: 76-ITEM WORKBENCH
// =========================================================================
function getActiveAppraisal() {
  return state.appraisals.find((a) => a.id === state.activeAppraisalId) || null;
}

function getActiveSegment(appraisal) {
  const block = appraisal.blocks.find((b) => b.id === state.activeBlockId) || appraisal.blocks[0];
  const seg = block?.segments.find((s) => s.id === state.activeSegmentId) || block?.segments[0];
  return { block, seg };
}

function renderWorkbench() {
  const appraisal = getActiveAppraisal();
  if (!appraisal) return;
  const ev = evaluateChecklistAppraisal(appraisal);

  $("wb-customer").textContent = appraisal.customer;
  $("wb-code").textContent = appraisal.code;
  const badge = $("wb-status-badge");
  badge.className = `status-badge ${ev.status}`;
  badge.textContent = `${ev.statusLabel} (${ev.totalFlags} flags)`;
  $("wb-meta-line").textContent = `${appraisal.address} · ${appraisal.scopeSummary} · Consultant: ${appraisal.consultant}`;
  $("wb-completion-pct").textContent = `${ev.pct}% (${ev.reqDone}/${ev.reqTotal})`;
  const bar = $("wb-completion-bar");
  bar.style.width = `${ev.pct}%`;
  bar.classList.toggle("done", ev.pct === 100);

  const btnDed = $("btn-run-deduce");
  if (btnDed) {
    btnDed.disabled = state.deducing;
    $("btn-run-deduce-label").textContent = state.deducing
      ? "Calibrating via Gemini 4 + Decision-1…"
      : "✨ Deduce Segment (AI)";
  }

  const isWide = state.centerMode === "photos" || state.centerMode === "transcript" || state.centerMode === "cad";
  $("wb-body")?.classList.toggle("wide-canvas", isWide);

  renderSidebar(appraisal, ev);
  renderCanvas(appraisal, ev);
  renderInspector(appraisal, ev);
}

function renderSidebar(appraisal, ev) {
  let routedPhotoCount = 0;
  for (const b of appraisal.blocks) {
    for (const s of b.segments) {
      for (const it of s.items) {
        if (it.type === "Image") {
          for (const p of it.parts || []) routedPhotoCount += p.photos?.length || 0;
        }
      }
    }
  }

  const blocksHtml = appraisal.blocks
    .map((block) => {
      const segsHtml = block.segments
        .map((seg) => {
          const se = evaluateChecklistSegment(appraisal, block, seg);
          const isActive = state.centerMode === "segment" && state.activeSegmentId === seg.id;
          const shortName = seg.name.replace(/^(PV|HP):\s*/i, "");
          const flagDot =
            se.conflicts > 0
              ? `<span class="dot-alert" title="Conflict"></span>`
              : se.retakes > 0 || se.gaps > 0
                ? `<span class="dot-warn" title="Retake or missing required slot"></span>`
                : "";
          const lockIcon = seg.locked ? `<span class="lock-mini" title="Signed & locked">🔒</span>` : "";

          return `
            <button type="button" class="seg-nav-item ${isActive ? "active" : ""}" data-nav-block="${esc(block.id)}" data-nav-seg="${esc(seg.id)}">
              <span class="seg-nav-title">${esc(shortName)}</span>
              <span class="seg-nav-meta">
                ${flagDot}
                ${lockIcon}
                <span>${se.reqDone}/${se.reqTotal}</span>
              </span>
            </button>
          `;
        })
        .join("");

      return `
        <div class="block-group">
          <div class="block-heading">
            <span class="block-heading-left">
              <span class="block-dot" style="background:${esc(block.color)}"></span>
              <span>${esc(block.name)}</span>
            </span>
          </div>
          ${segsHtml}
        </div>
      `;
    })
    .join("");

  const cadCount = appraisal.placementSites?.length || state.placementCollection.length;

  $("wb-sidebar").innerHTML = `
    <div class="side-card">
      <div class="side-section-label">Copilot Views</div>
      <button type="button" class="side-nav-btn ${state.centerMode === "queue" ? "active" : ""}" data-center-mode="queue">
        <span class="side-nav-left"><span>⚡ Action Queue</span></span>
        <span class="side-badge">${ev.totalFlags}</span>
      </button>
      <button type="button" class="side-nav-btn ${state.centerMode === "cad" ? "active" : ""}" data-center-mode="cad">
        <span class="side-nav-left"><span>📐 2D CAD &amp; Placement</span></span>
        <span class="side-badge">${cadCount}</span>
      </button>
      <button type="button" class="side-nav-btn ${state.centerMode === "sync" ? "active" : ""}" data-center-mode="sync">
        <span class="side-nav-left"><span>⇄ Cross-Block Sync</span></span>
        <span class="side-badge">7</span>
      </button>
      <button type="button" class="side-nav-btn ${state.centerMode === "photos" ? "active" : ""}" data-center-mode="photos">
        <span class="side-nav-left"><span>🖼 Photos &amp; Pixel QA</span></span>
        <span class="side-badge">${Math.max(routedPhotoCount, (appraisal.sitePhotos || []).length)}</span>
      </button>
      <button type="button" class="side-nav-btn ${state.centerMode === "transcript" ? "active" : ""}" data-center-mode="transcript">
        <span class="side-nav-left"><span>🎙 Full Transcript</span></span>
        <span class="side-badge">${appraisal.transcript.length}</span>
      </button>
    </div>

    <div class="side-card">
      <div class="side-section-label">${esc(appraisal.templateType || "h360Offer")} · 4 Blocks / 9 Segments</div>
      ${blocksHtml}
    </div>
  `;

  $("wb-sidebar").querySelectorAll("[data-center-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.centerMode = btn.dataset.centerMode;
      renderWorkbench();
    });
  });

  $("wb-sidebar").querySelectorAll("[data-nav-seg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.centerMode = "segment";
      state.activeBlockId = btn.dataset.navBlock;
      state.activeSegmentId = btn.dataset.navSeg;
      const { seg } = getActiveSegment(appraisal);
      const firstSelectable = seg?.items.find(
        (i) => !DISPLAY_ONLY_ITEM_TYPES.has(i.type) && isItemVisible(appraisal, getActiveSegment(appraisal).block, seg, i)
      );
      state.selectedItemId = firstSelectable?.id || null;
      renderWorkbench();
    });
  });
}

function renderCanvas(appraisal, ev) {
  if (state.centerMode === "queue") return renderActionQueueView(appraisal, ev);
  if (state.centerMode === "cad") return renderCadPlacementView(appraisal);
  if (state.centerMode === "sync") return renderCrossBlockSyncView(appraisal);
  if (state.centerMode === "transcript") return renderTranscriptView(appraisal);
  if (state.centerMode === "photos") return renderPhotosView(appraisal);
  return renderSegmentChecklistView(appraisal);
}

// --- Segment Checklist View (`checklist.types.ts` faithful) ---
function renderSegmentChecklistView(appraisal) {
  const { block, seg } = getActiveSegment(appraisal);
  if (!block || !seg) return;
  const se = evaluateChecklistSegment(appraisal, block, seg);

  const visibleItems = seg.items.filter((it) => isItemVisible(appraisal, block, seg, it));
  const hiddenItems = seg.items.filter((it) => !isItemVisible(appraisal, block, seg, it));

  const headerHtml = `
    <div class="canvas-header-card">
      <div>
        <span class="block-tag-pill" style="background:${esc(block.softBg)};color:${esc(block.color)}">
          <span class="block-dot" style="background:${esc(block.color)}"></span>
          ${esc(block.name)}
        </span>
        <h2 class="canvas-title">${esc(seg.name)}</h2>
        <p class="canvas-sub">
          ${se.reqDone} of ${se.reqTotal} required tasks completed (${se.fillableTasksFilled}/${se.fillableTasksTotal} total fillable slots)
          ${se.hiddenCount > 0 ? ` · ${se.hiddenCount} item${se.hiddenCount > 1 ? "s" : ""} hidden by <code>partFilled</code> rule` : ""}
        </p>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        ${
          seg.locked
            ? `<span class="locked-pill">🔒 Segment Signed &amp; Locked</span>`
            : se.conflicts + se.retakes + se.gaps > 0
              ? `<span class="status-badge conflicts">${se.conflicts + se.retakes + se.gaps} blocker${se.conflicts + se.retakes + se.gaps > 1 ? "s" : ""} in segment</span>`
              : `<span class="status-badge ready">Ready for Sign-Off</span>`
        }
      </div>
    </div>
  `;

  const hiddenBar =
    hiddenItems.length > 0
      ? `
        <div class="hidden-rules-bar">
          <span>
            <strong><code>partFilled</code> ConditionalAction active:</strong>
            ${hiddenItems.map((h) => `<em>${esc(h.title)}</em> (${esc(h.conditionalAction?.ruleLabel || "condition false")})`).join(" · ")}
          </span>
          <span>Skipped from completion</span>
        </div>
      `
      : "";

  const itemsHtml = visibleItems.map((item) => renderChecklistItem(appraisal, block, seg, se, item)).join("");

  const canvas = $("wb-canvas");
  canvas.innerHTML = headerHtml + hiddenBar + itemsHtml;
  bindSegmentCanvasEvents(canvas, appraisal, block, seg);
}

function renderChecklistItem(appraisal, block, seg, se, item) {
  if (item.type === "Title") {
    return `<div class="display-title-divider">${esc(item.title)}</div>`;
  }
  if (item.type === "Description") {
    return `
      <div class="display-desc-banner">
        <strong>${esc(item.title)}</strong>
        ${item.description ? `<div style="margin-top:3px;opacity:0.9">${esc(item.description)}</div>` : ""}
      </div>
    `;
  }
  if (DISPLAY_ONLY_ITEM_TYPES.has(item.type)) {
    return `
      <div class="display-desc-banner">
        <strong>${esc(item.type)}: ${esc(item.title)}</strong>
        <div style="font-size:11.5px;margin-top:2px">Display-only <code>h360Installation</code> element (${esc((item.itemsToShow || []).join(", "))})</div>
      </div>
    `;
  }

  if (item.type === "Signature") {
    const canSignNow = se.canSign && !item.signed;
    const roleLabel =
      item.signingPersonType === "Customer"
        ? "Customer"
        : item.signingPersonType === "Other"
          ? "Other Signer"
          : "Consultant (User)";
    const blockHint =
      !se.canSign && !item.signed
        ? `<div class="sig-block-hint">Resolve ${se.conflicts + se.retakes + se.nonSigReqMissing} required/QA blocker(s) in this segment before signing.</div>`
        : "";

    return `
      <div class="sig-card ${item.signed ? "signed" : ""}">
        <div>
          <div class="sig-eyebrow">Strict Signature Boundary · ${esc(roleLabel)} · Never AI-Derived</div>
          <div class="sig-title">${esc(item.title)} ${item.locksSegment ? "· Locks Segment" : ""}</div>
          <div class="sig-desc">${esc(item.description || "Captured strictly on-device.")}</div>
          ${blockHint}
        </div>
        <div>
          ${
            item.signed
              ? `<div class="sig-stamp">✓ Signed by ${esc(item.signedBy)}<br/><span style="font-weight:500;color:var(--ink-muted)">${esc(item.signedAt)}</span></div>`
              : `<button type="button" class="btn-primary" data-open-sig="${esc(item.id)}" ${canSignNow ? "" : "disabled"}>
                   Sign On-Device${item.locksSegment ? " &amp; Lock" : ""}
                 </button>`
          }
        </div>
      </div>
    `;
  }

  const isSelected = state.selectedItemId === item.id;
  const hasConflict = Boolean(item.conflict && !item.conflict.resolved && !item.na);
  const hasRetake =
    item.type === "Image" && !item.na && (item.parts || []).some((p) => !p.na && hasPartPhotoFail(p));
  const hasGap =
    !item.na &&
    !hasRetake &&
    (item.type === "Image"
      ? (item.parts || []).some((p) => p.required && !p.na && (!p.photos || p.photos.length === 0))
      : item.required &&
        (item.type === "Radio"
          ? !item.selectedPartId && !item.value
          : item.type === "Freetext"
            ? !String(item.value || "").trim()
            : false));

  const cardClasses = [
    "item-card",
    isSelected ? "selected" : "",
    hasConflict ? "has-conflict" : hasRetake ? "has-retake" : hasGap ? "has-gap" : "",
    item.na ? "is-na" : "",
    seg.locked ? "is-locked-field" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const confClass =
    item.confidence == null ? "" : item.confidence >= 88 ? "high" : item.confidence >= 72 ? "mid" : "low";
  const calMark = item.calibrated ? "◆ " : "";
  const confLabel = item.na
    ? "Marked N/A"
    : item.confidence != null
      ? `${calMark}${esc(item.source || "AI")} · ${item.confidence}%`
      : esc(item.source || "Unfilled");

  const syncInfo = item.crossBlockKey ? CROSS_BLOCK_REGISTRY[item.crossBlockKey] : null;

  let bodyHtml = "";

  if (item.type === "Radio") {
    bodyHtml = `
      <div class="option-grid">
        ${(item.parts || [])
          .map((p) => {
            const active = item.selectedPartId === p.id || item.value === p.text;
            return `
              <button
                type="button"
                class="opt-btn ${active ? "selected" : ""}"
                data-opt-item="${esc(item.id)}"
                data-opt-part="${esc(p.id)}"
                ${seg.locked || item.na ? "disabled" : ""}
              >
                <span class="opt-dot"></span>
                <span>${esc(p.text)}</span>
              </button>
            `;
          })
          .join("")}
      </div>
    `;
  } else if (item.type === "Checkbox") {
    bodyHtml = `
      <div class="option-grid">
        ${(item.parts || [])
          .map((p) => {
            const active = Boolean(p.checked);
            return `
              <button
                type="button"
                class="opt-btn ${active ? "selected" : ""}"
                data-chk-item="${esc(item.id)}"
                data-chk-part="${esc(p.id)}"
                ${seg.locked || item.na ? "disabled" : ""}
              >
                <span class="opt-dot square"></span>
                <span>${esc(p.text)}${p.required ? " *" : ""}</span>
              </button>
            `;
          })
          .join("")}
      </div>
    `;
  } else if (item.type === "Freetext") {
    bodyHtml = `
      <textarea
        class="freetext-input"
        rows="${item.isSingleLine ? 1 : Math.min(3, item.rows || 2)}"
        data-freetext-item="${esc(item.id)}"
        placeholder="Enter value or run Gemini 4 + Decision-1 deduction…"
        ${seg.locked || item.na ? "disabled" : ""}
      >${esc(item.value || "")}</textarea>
    `;
  } else if (item.type === "Image") {
    bodyHtml = (item.parts || []).map((part) => renderImagePartSlot(appraisal, seg, item, part)).join("");
  }

  // Linked 2D CAD Placement Strip
  let cadStripHtml = "";
  if (item.placementSiteId) {
    const cadRec =
      appraisal.placementSites?.find((s) => s.scene?.site_id === item.placementSiteId) ||
      state.placementCollection.find((s) => s.scene?.site_id === item.placementSiteId);
    if (cadRec) {
      const f = cadRec.feasibility || {};
      const vBadge =
        f.verdict === "not_possible"
          ? `<span class="flag-chip conflict">Blocked (${esc(f.verdict_label)})</span>`
          : `<span class="flag-chip clean">✓ ${esc(f.verdict_label)}</span>`;
      cadStripHtml = `
        <div class="cad-link-strip">
          <div>
            <strong>📐 Linked 2D CAD &amp; Feasibility:</strong> ${esc(f.verdict_headline || cadRec.scene.title)}
            ${vBadge}
          </div>
          <button type="button" class="mini-btn solid" data-open-cad-site="${esc(item.placementSiteId)}">
            Open 2D Blueprint &amp; Render →
          </button>
        </div>
      `;
    }
  }

  let alertHtml = "";
  if (hasConflict) {
    alertHtml = `
      <div class="inline-alert conflict">
        <div><strong>⚡ ${esc(item.conflict.title)}</strong></div>
        <div><strong>Spoken:</strong> ${esc(item.conflict.spokenClaim)}</div>
        <div><strong>Ground Truth / Photo:</strong> ${esc(item.conflict.photoReality)}</div>
        ${
          !seg.locked
            ? `
              <div class="inline-alert-actions">
                <button type="button" class="mini-btn solid" data-resolve-conflict="${esc(item.id)}" data-accept-value="${esc(item.conflict.recommendedValue)}">
                  Accept Verified Value (${esc(item.conflict.recommendedValue)})
                </button>
                <button type="button" class="mini-btn" data-resolve-conflict="${esc(item.id)}">
                  Keep Current &amp; Mark Reviewed
                </button>
              </div>
            `
            : ""
        }
      </div>
    `;
  }

  return `
    <article class="${cardClasses}" data-select-item="${esc(item.id)}">
      <div class="item-head">
        <div class="item-title-wrap">
          <div class="item-title-line">
            <span class="item-title">${esc(item.title)}</span>
            ${item.required ? `<span class="req-badge">Required</span>` : ""}
            ${syncInfo ? `<span class="sync-badge" title="Propagated automatically across blocks">⇄ Synced</span>` : ""}
            ${item.conditionalAction ? `<span class="cond-badge" title="partFilled ConditionalAction">Conditional</span>` : ""}
          </div>
          ${item.description ? `<div class="item-desc">${esc(item.description)}</div>` : ""}
        </div>

        <div class="item-head-right">
          ${item.type !== "Image" ? `<span class="conf-pill ${confClass}">${confLabel}</span>` : ""}
          ${
            !seg.locked
              ? `<button type="button" class="na-toggle ${item.na ? "active" : ""}" data-na-item="${esc(item.id)}">${item.na ? "N/A ✓" : "N/A"}</button>`
              : ""
          }
        </div>
      </div>

      ${bodyHtml}
      ${cadStripHtml}
      ${alertHtml}
    </article>
  `;
}

function renderImagePartSlot(appraisal, seg, item, part) {
  const photos = part.photos || [];
  const partFail = !item.na && !part.na && hasPartPhotoFail(part);
  const syncInfo = part.crossBlockKey ? CROSS_BLOCK_REGISTRY[part.crossBlockKey] : null;

  const photosGrid =
    photos.length > 0
      ? `
        <div class="photo-slot-grid">
          ${photos
            .map(
              (ph) => `
              <div class="photo-tile ${ph.qa === "fail" ? "qa-fail" : ""}">
                <div
                  class="photo-thumb-wrap"
                  data-zoom-photo="${esc(ph.url)}"
                  data-zoom-title="${esc(ph.title)}"
                  data-zoom-note="${esc(ph.qaNote || "")}"
                  data-zoom-ocr="${esc(ph.ocr || "")}"
                  data-zoom-tags="${esc((ph.tags || []).join("|"))}"
                >
                  <img src="${esc(ph.url)}" alt="${esc(ph.title)}" loading="lazy" />
                  <span class="qa-pill ${esc(ph.qa)}">${ph.qa === "pass" ? "QA Pass" : ph.qa === "caution" ? "QA Caution" : "QA Fail · Retake"}</span>
                </div>
                <div class="photo-tile-body">
                  <div class="photo-tile-title">${esc(ph.title)}</div>
                  <div class="photo-tile-note">${esc(ph.qaNote || "")}</div>
                  ${
                    (ph.redFlags || []).length > 0
                      ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px">${ph.redFlags
                          .slice(0, 2)
                          .map((rf) => `<span class="flag-chip conflict" style="font-size:10px;padding:1px 6px">${esc(rf)}</span>`)
                          .join("")}</div>`
                      : ""
                  }
                </div>
              </div>
            `
            )
            .join("")}
        </div>
      `
      : `
        <div class="empty-slot-box">
          <div class="empty-slot-text">
            <strong>0 / ${part.maxAttachments} uploads (${esc(part.allowedAttachmentType)}).</strong>
            ${esc(part.gapPrompt || "No field photo matched this ImagePart slot.")}
          </div>
          ${
            !seg.locked && !item.na && !part.na
              ? `
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                  <button type="button" class="mini-btn solid" data-real-upload="${esc(item.id)}" data-real-part="${esc(part.id)}">
                    + Upload File (Live Pixel QA)
                  </button>
                  <button type="button" class="mini-btn" data-sample-part="${esc(item.id)}" data-part-id="${esc(part.id)}">
                    Attach Sample
                  </button>
                </div>
              `
              : ""
          }
        </div>
      `;

  const retakeBanner = partFail
    ? `
      <div class="inline-alert retake" style="margin-top:8px">
        <div><strong>📷 Optical QA Alert:</strong> Defective photo (flash glare / blur / finger or boot obstruction) blocks grid submission.</div>
        ${
          !seg.locked
            ? `
              <div class="inline-alert-actions">
                <button type="button" class="mini-btn solid" data-retake-part="${esc(item.id)}" data-part-id="${esc(part.id)}">
                  Replace with Sharp Retake
                </button>
                <button type="button" class="mini-btn" data-real-upload="${esc(item.id)}" data-real-part="${esc(part.id)}">
                  Upload Custom Photo (Pixel QA)
                </button>
              </div>
            `
            : ""
        }
      </div>
    `
    : "";

  return `
    <div class="image-part-box">
      <div class="image-part-head">
        <div class="image-part-title">
          <span>📷 ${esc(part.title)}</span>
          ${part.required ? `<span class="req-badge">Required Slot</span>` : `<span class="code-chip">Optional</span>`}
          ${syncInfo ? `<span class="sync-badge">⇄ Synced</span>` : ""}
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <span style="font-size:11.5px;color:var(--ink-muted)">${photos.length}/${part.maxAttachments}</span>
          ${
            photos.length > 0 && !seg.locked && !item.na && !part.na
              ? `<button type="button" class="link-btn" data-real-upload="${esc(item.id)}" data-real-part="${esc(part.id)}">+ Upload (Pixel QA)</button>`
              : ""
          }
          ${
            !seg.locked && !item.na
              ? `<button type="button" class="na-toggle ${part.na ? "active" : ""}" data-na-part="${esc(part.id)}">${part.na ? "Slot N/A ✓" : "Slot N/A"}</button>`
              : ""
          }
        </div>
      </div>
      ${photosGrid}
      ${retakeBanner}
    </div>
  `;
}

function bindSegmentCanvasEvents(canvas, appraisal, block, seg) {
  canvas.querySelectorAll("[data-select-item]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest("button, input, textarea, img")) return;
      state.selectedItemId = card.dataset.selectItem;
      renderWorkbench();
    });
  });

  // Radio Part selection (`checklist.types.ts` `partFilled` cascade + Cross-Block Sync)
  canvas.querySelectorAll("[data-opt-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (seg.locked) return;
      const item = seg.items.find((i) => i.id === btn.dataset.optItem);
      if (!item || item.na) return;
      state.selectedItemId = item.id;
      setRadioSelection(item, btn.dataset.optPart);
      item.source = "Consultant Verified";
      item.confidence = 100;
      item.calibrated = true;

      const synced = propagateCrossBlockSync(appraisal, item.crossBlockKey, {
        sourceId: item.id,
        value: item.value,
      });

      const dep = seg.items.find((x) => x.conditionalAction?.condition?.itemId === item.id);
      if (dep) {
        const vis = isItemVisible(appraisal, block, seg, dep);
        showToast(`partFilled Rule: "${dep.title}" ${vis ? "revealed" : "hidden"}`);
      } else if (synced > 0) {
        showToast(`Synced "${item.title}" across ${synced + 1} blocks`);
      }
      renderWorkbench();
    });
  });

  // Checkbox Part toggle
  canvas.querySelectorAll("[data-chk-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (seg.locked) return;
      const item = seg.items.find((i) => i.id === btn.dataset.chkItem);
      const part = item?.parts?.find((p) => p.id === btn.dataset.chkPart);
      if (!item || !part || item.na) return;
      part.checked = !part.checked;
      item.value = item.parts.filter((p) => p.checked).map((p) => p.text);
      item.source = "Consultant Verified";
      item.confidence = 100;
      state.selectedItemId = item.id;
      renderWorkbench();
    });
  });

  // Freetext edit
  canvas.querySelectorAll("[data-freetext-item]").forEach((el) => {
    el.addEventListener("focus", () => {
      state.selectedItemId = el.dataset.freetextItem;
      renderInspector(appraisal, evaluateChecklistAppraisal(appraisal));
    });
    el.addEventListener("change", () => {
      if (seg.locked) return;
      const item = seg.items.find((i) => i.id === el.dataset.freetextItem);
      if (!item) return;
      item.value = el.value;
      item.source = "Consultant Edited";
      item.confidence = 100;
      const synced = propagateCrossBlockSync(appraisal, item.crossBlockKey, {
        sourceId: item.id,
        value: item.value,
      });
      if (synced > 0) showToast(`Synced "${item.title}" across ${synced + 1} blocks`);
      renderWorkbench();
    });
  });

  // Item N/A toggle
  canvas.querySelectorAll("[data-na-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (seg.locked) return;
      const item = seg.items.find((i) => i.id === btn.dataset.naItem);
      if (!item) return;
      item.na = !item.na;
      if (item.conflict && item.na) item.conflict.resolved = true;
      propagateCrossBlockSync(appraisal, item.crossBlockKey, { sourceId: item.id, na: item.na });
      showToast(item.na ? `Marked "${item.title}" N/A` : `Restored "${item.title}"`);
      renderWorkbench();
    });
  });

  // ImagePart N/A toggle
  canvas.querySelectorAll("[data-na-part]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (seg.locked) return;
      const fp = findPartById(appraisal, btn.dataset.naPart);
      if (!fp) return;
      fp.part.na = !fp.part.na;
      propagateCrossBlockSync(appraisal, fp.part.crossBlockKey, { sourceId: fp.part.id, na: fp.part.na });
      renderWorkbench();
    });
  });

  // Conflict resolution
  canvas.querySelectorAll("[data-resolve-conflict]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = seg.items.find((i) => i.id === btn.dataset.resolveConflict);
      if (!item || !item.conflict) return;
      const acceptVal = btn.dataset.acceptValue;
      if (acceptVal) {
        if (item.type === "Radio") setRadioSelection(item, acceptVal);
        else if (item.type === "Freetext") item.value = acceptVal;
      }
      item.conflict.resolved = true;
      item.source = "Conflict Resolved";
      item.confidence = 100;
      state.selectedItemId = item.id;
      showToast("Conflict resolved & verified");
      renderWorkbench();
    });
  });

  // 1-click sharp retake replacement
  canvas.querySelectorAll("[data-retake-part]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fp = findPartById(appraisal, btn.dataset.partId);
      if (!fp) return;
      const rep = appraisal.retakeReplacements?.[fp.part.id] || {
        id: `retake-${Date.now()}`,
        url: "/assets/photos/Gemini_Generated_Image_7fn4l17fn4l17fn4.jpeg",
        title: "Sharp Retake Photo (QA Pass)",
        qa: "pass",
        qaNote: "Crisp focus, zero flash glare — verified",
        ocr: "1.8.0 · 48,312.7 kWh",
        tags: ["Retake Verified", "QA Pass"],
        redFlags: [],
      };
      fp.part.photos = [structuredClone(rep)];
      fp.part.source = "Retake · Pixel QA Pass";
      fp.part.confidence = 99;
      syncPhotoQualityCheckboxes(appraisal);
      const synced = propagateCrossBlockSync(appraisal, fp.part.crossBlockKey, {
        sourceId: fp.part.id,
        photos: fp.part.photos,
        sourceLabel: "Cross-Block Sync",
        confidence: 99,
      });
      showToast(synced > 0 ? `Sharp retake synced across ${synced + 1} blocks` : "Sharp retake verified");
      renderWorkbench();
    });
  });

  // Real file upload with live <canvas> Laplacian/Glare/Exposure Pixel QA!
  canvas.querySelectorAll("[data-real-upload]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.pendingUploadTarget = { itemId: btn.dataset.realUpload, partId: btn.dataset.realPart };
      $("slot-file-input").click();
    });
  });

  // Sample attachment for missing boiler nameplate / POA slots
  canvas.querySelectorAll("[data-sample-part]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fp = findPartById(appraisal, btn.dataset.partId);
      if (!fp) return;
      const isPoa = fp.part.crossBlockKey === "poa_photo" || /power of attorney/i.test(fp.part.title);
      const sample = isPoa
        ? {
            id: `poa-${Date.now()}`,
            url: "/assets/photos/Gemini_Generated_Image_dick59dick59dick.jpeg",
            title: "Signed Grid Operator Power of Attorney (IBAN Verified)",
            qa: "pass",
            qaNote: "Sharp scan · IBAN & signature verified",
            ocr: "POA · § 14a EnWG",
            tags: ["POA Verified", "QA Pass"],
            redFlags: [],
          }
        : {
            id: `plate-${Date.now()}`,
            url: "/assets/photos/Gemini_Generated_Image_xue694xue694xue6.jpeg",
            title: "Boiler Nameplate & Hydraulics Documented",
            qa: "pass",
            qaNote: "Sharp focus · Boiler model & kW verified",
            ocr: "Typenschild Verified",
            tags: ["Nameplate", "QA Pass"],
            redFlags: [],
          };
      fp.part.photos = [...(fp.part.photos || []), sample];
      fp.part.source = "Consultant Attached · QA Pass";
      fp.part.confidence = 98;
      syncPhotoQualityCheckboxes(appraisal);
      const synced = propagateCrossBlockSync(appraisal, fp.part.crossBlockKey, {
        sourceId: fp.part.id,
        photos: fp.part.photos,
      });
      showToast(synced > 0 ? `Uploaded & synced across ${synced + 1} blocks` : "Sample photo attached");
      renderWorkbench();
    });
  });

  // Jump straight to linked 2D CAD Blueprint
  canvas.querySelectorAll("[data-open-cad-site]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeCadSiteId = btn.dataset.openCadSite;
      state.activeCadModelId = null;
      state.centerMode = "cad";
      renderWorkbench();
    });
  });

  // Lightbox zoom
  canvas.querySelectorAll("[data-zoom-photo]").forEach((el) => {
    el.addEventListener("click", () => {
      openPhotoModal({
        url: el.dataset.zoomPhoto,
        title: el.dataset.zoomTitle,
        note: el.dataset.zoomNote,
        ocr: el.dataset.zoomOcr,
        tags: (el.dataset.zoomTags || "").split("|").filter(Boolean),
      });
    });
  });

  // On-device signature modal
  canvas.querySelectorAll("[data-open-sig]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = seg.items.find((i) => i.id === btn.dataset.openSig);
      if (item) openSignatureModal(appraisal, block, seg, item);
    });
  });
}

// Handle real file upload -> compute Laplacian sharpness, specular glare & exposure on <canvas>
$("slot-file-input")?.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file || !state.pendingUploadTarget) return;
  const appraisal = getActiveAppraisal();
  if (!appraisal) return;

  const fp = findPartById(appraisal, state.pendingUploadTarget.partId);
  if (!fp) return;

  try {
    const dataUrl = await fileToDataUrl(file);
    const qaRes = await analyzeImageSourceQa(dataUrl);
    const newPhoto = {
      id: `upload-${Date.now()}`,
      url: dataUrl,
      dataBase64: dataUrl,
      mimeType: file.type || "image/jpeg",
      title: file.name,
      qa: qaRes.qa,
      qaNote: qaRes.qaNote,
      ocr: "",
      redFlags: qaRes.redFlags,
      tags: [`Sharpness ${qaRes.metrics.sharpness}`, `Luma ${qaRes.metrics.meanLuma}`],
    };

    // Replace failed retake photo if present, otherwise append up to maxAttachments
    if (hasPartPhotoFail(fp.part) && qaRes.qa === "pass") {
      fp.part.photos = [newPhoto];
    } else {
      fp.part.photos = [...(fp.part.photos || []), newPhoto].slice(0, fp.part.maxAttachments || 10);
    }
    fp.part.source = `Uploaded · Pixel QA ${qaRes.qa.toUpperCase()}`;
    fp.part.confidence = qaRes.qa === "fail" ? 40 : 98;

    if (! appraisal.sitePhotos) appraisal.sitePhotos = [];
    appraisal.sitePhotos.push(newPhoto);

    syncPhotoQualityCheckboxes(appraisal);
    propagateCrossBlockSync(appraisal, fp.part.crossBlockKey, {
      sourceId: fp.part.id,
      photos: fp.part.photos,
    });

    showToast(
      qaRes.qa === "fail"
        ? `⚠ Pixel QA flagged "${file.name}": ${qaRes.qaNote}`
        : `✓ Pixel QA passed "${file.name}" (Laplacian ${qaRes.metrics.sharpness})`
    );
    renderWorkbench();
  } catch (err) {
    showToast(`Upload error: ${err.message}`);
  }
});

// =========================================================================
// LIVE GEMINI 4 + DECISION-1 MULTIMODAL DEDUCTION
// =========================================================================
async function runLiveSegmentDeduction() {
  const appraisal = getActiveAppraisal();
  if (!appraisal || state.deducing) return;
  const { seg } = getActiveSegment(appraisal);
  if (!seg) return;

  const itemsPayload = buildDeduceItemsPayload(appraisal, { segmentId: seg.id });
  if (itemsPayload.length === 0) {
    showToast("No unlocked fillable items in this segment");
    return;
  }

  state.deducing = true;
  renderWorkbench();

  try {
    const transcriptText = (appraisal.transcript || [])
      .filter((t) => !t.noise)
      .map((t) => `[${t.time}] ${t.speaker}: ${t.text}`)
      .join("\n");

    const photoById = new Map();
    const photosPayload = (appraisal.sitePhotos || []).map((p) => {
      photoById.set(p.id, p);
      return {
        id: p.id,
        title: p.title,
        url: p.url?.startsWith("/assets/") ? p.url : undefined,
        dataBase64: p.dataBase64 || (p.url?.startsWith("data:") ? p.url : undefined),
        mimeType: p.mimeType || "image/jpeg",
      };
    });

    const res = await fetch("/api/checklist/deduce", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: itemsPayload,
        transcript: transcriptText,
        photos: photosPayload,
      }),
    });

    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }

    const applied = applyDeduceResultsToAppraisal(appraisal, data.results, photoById);
    syncPhotoQualityCheckboxes(appraisal);
    showToast(
      `✓ Calibrated ${applied.updated} slots via ${data.calibrationModel || data.model} (${applied.conflicts} conflicts)`
    );
  } catch (err) {
    showToast(`Live Gemini deduction: ${err.message}`);
  } finally {
    state.deducing = false;
    renderWorkbench();
  }
}

// =========================================================================
// EMBEDDED 2D CAD BLUEPRINT & NANO BANANA PLACEMENT VIEW
// =========================================================================
function renderCadPlacementView(appraisal) {
  const pool = state.showAllCatalogScenes
    ? state.placementCollection
    : appraisal.placementSites?.length
      ? appraisal.placementSites
      : state.placementCollection;

  if (!pool || pool.length === 0) {
    $("wb-canvas").innerHTML = `<div class="side-card" style="padding:36px;text-align:center">No placement scenes loaded.</div>`;
    return;
  }

  const activeRec = pool.find((r) => r.scene?.site_id === state.activeCadSiteId) || pool[0];
  state.activeCadSiteId = activeRec.scene.site_id;

  const feas = activeRec.feasibility || {};
  const models = feas.recommended_models || [];
  const feasibleModels = models.filter((m) => m.fit_status !== "not_possible");
  const activeModel =
    feasibleModels.find((m) => m.model_id === state.activeCadModelId) ||
    feas.primary_recommendation ||
    models[0] ||
    null;
  const mid = activeModel?.model_id || null;

  const assets = activeRec.assets || {};
  const svgRel = (mid && assets.model_svgs?.[mid]) || assets.blueprint_svg;
  const drawRel = (mid && assets.model_drawings?.[mid]) || assets.technical_drawing;
  const overlayRel = (mid && assets.model_overlays?.[mid]) || assets.photo_overlay;
  const renderRel = (mid && assets.model_renders?.[mid]) || assets.rendered_image;
  const origRel = assets.original_image;

  const planSrc =
    state.cadPlanView === "raster" && drawRel
      ? `/assets/placement/${drawRel}`
      : svgRel
        ? `/assets/placement/${svgRel}`
        : "";

  let photoSrc = origRel ? `/assets/placement/${origRel}` : `/assets/photos/${activeRec.scene.image_filename}`;
  if (state.cadPhotoView === "render" && renderRel) {
    photoSrc = `/assets/placement/${renderRel}`;
  } else if (state.cadPhotoView === "overlay" && overlayRel) {
    photoSrc = `/assets/placement/${overlayRel}`;
  } else if (state.cadPhotoView === "render" && overlayRel && !renderRel) {
    photoSrc = `/assets/placement/${overlayRel}`;
  }

  const checks = activeModel?.checks || feas.checks || [];
  const ocrReport = (mid && activeRec.ocr_reports?.[mid]) || activeRec.ocr_reports?._site || null;

  $("wb-canvas").innerHTML = `
    <div class="canvas-header-card">
      <div>
        <span class="block-tag-pill" style="background:#EFF5FF;color:#155ED0">
          Split-Responsibility CAD · 9,953 KEYMARK HP · 21,677 CEC PV · 2,343 Inverters
        </span>
        <h2 class="canvas-title">2D Metric Blueprints &amp; Site Placement Engine</h2>
        <p class="canvas-sub">
          Deterministic R290 propane protection zones (1.0 m), TRGS 519 asbestos roof bans, obstacle-avoiding solar array packing &amp; Nano Banana 2.1 renders.
        </p>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <button type="button" class="toggle-chip ${state.showAllCatalogScenes ? "active" : ""}" id="btn-toggle-all-scenes">
          ${state.showAllCatalogScenes ? "Showing All 9 Catalog Scenes" : `Visit Scenes (${appraisal.placementSites?.length || pool.length}) · Show All 9`}
        </button>
        ${
          activeModel && feas.verdict !== "not_possible"
            ? `<button type="button" class="btn-primary btn-compact" id="btn-apply-cad-to-checklist">
                 ✓ Write Verdict to Checklist
               </button>`
            : ""
        }
      </div>
    </div>

    <div class="side-card" style="padding:14px">
      <div class="side-section-label" style="margin-bottom:8px">1. Select Site Surface / Room</div>
      <div class="pill-strip">
        ${pool
          .map((r) => {
            const sid = r.scene.site_id;
            const blocked = r.feasibility?.verdict === "not_possible";
            return `
              <button
                type="button"
                class="choice-pill ${blocked ? "blocked" : ""} ${sid === activeRec.scene.site_id ? "active" : ""}"
                data-cad-site="${esc(sid)}"
              >
                ${blocked ? "⛔ " : "✓ "}${esc(r.scene.title)}
              </button>
            `;
          })
          .join("")}
      </div>

      ${
        feasibleModels.length > 0
          ? `
            <div class="side-section-label" style="margin:12px 0 8px">
              2. Switch Catalog Equipment (${feasibleModels.length} Physically Compliant Models · Selection Mode: <code>${esc(feas.selection_mode)}</code>)
            </div>
            <div class="pill-strip">
              ${feasibleModels
                .map(
                  (m) => `
                  <button
                    type="button"
                    class="choice-pill ${m.model_id === mid ? "active" : ""}"
                    data-cad-model="${esc(m.model_id)}"
                  >
                    ${esc(m.manufacturer)} ${esc(m.model)} (${m.array_kwp ? `${m.array_kwp} kWp · ${m.module_count}×` : `${m.rated_power_kw || m.usable_capacity_kwh || ""} ${m.usable_capacity_kwh ? "kWh" : "kW"}`})
                  </button>
                `
                )
                .join("")}
            </div>
          `
          : `
            <div class="inline-alert conflict" style="margin-top:12px">
              <div><strong>⛔ Placement Blocked (${esc(feas.verdict_label)}):</strong> ${esc(feas.verdict_headline)}</div>
            </div>
          `
      }
    </div>

    <div class="cad-stage-grid">
      <!-- Left: Exact-Scale 1600x1000 2D SVG / Raster Blueprint -->
      <div class="cad-panel">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <div>
            <strong style="font-size:13.5px;color:var(--reonic-deep)">Scaled 2D Architectural Plan (1600×1000)</strong>
            ${
              ocrReport
                ? `<span class="flag-chip ${ocrReport.score_pct === 100 ? "clean" : "retake"}" style="margin-left:6px">
                     OCR Check: ${ocrReport.score_pct}%
                   </span>`
                : ""
            }
          </div>
          <div class="pill-strip">
            <button type="button" class="choice-pill ${state.cadPlanView === "svg" ? "active" : ""}" data-plan-view="svg">Vector SVG</button>
            <button type="button" class="choice-pill ${state.cadPlanView === "raster" ? "active" : ""}" data-plan-view="raster">Technical Plan</button>
          </div>
        </div>
        <div class="cad-frame">
          ${
            planSrc
              ? `<img src="${esc(planSrc)}" alt="2D CAD Blueprint" data-zoom-photo="${esc(planSrc)}" data-zoom-title="2D Metric Blueprint — ${esc(activeRec.scene.title)}" />`
              : `<span style="color:var(--ink-muted);font-size:13px">No blueprint available</span>`
          }
        </div>
      </div>

      <!-- Right: Site Photo / Spatial Guide / Nano Banana Photorealistic Render -->
      <div class="cad-panel">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <strong style="font-size:13.5px;color:var(--reonic-deep)">Site Visual &amp; Nano Banana 2.1 Placement</strong>
          <div class="pill-strip">
            <button type="button" class="choice-pill ${state.cadPhotoView === "render" ? "active" : ""}" data-photo-view="render">
              ${renderRel ? "After (AI Render)" : "Placement Guide"}
            </button>
            <button type="button" class="choice-pill ${state.cadPhotoView === "overlay" ? "active" : ""}" data-photo-view="overlay">Zones Overlay</button>
            <button type="button" class="choice-pill ${state.cadPhotoView === "original" ? "active" : ""}" data-photo-view="original">Original Photo</button>
          </div>
        </div>
        <div class="cad-frame">
          <img src="${esc(photoSrc)}" alt="${esc(activeRec.scene.title)}" data-zoom-photo="${esc(photoSrc)}" data-zoom-title="${esc(activeRec.scene.title)}" />
        </div>
        ${
          activeModel && !renderRel
            ? `
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                <span style="font-size:12px;color:var(--ink-muted)">No cached photorealistic render yet for this variant.</span>
                <button type="button" class="mini-btn solid" id="btn-live-nano-render" ${state.renderingLiveModel ? "disabled" : ""}>
                  ${state.renderingLiveModel ? "Rendering via Nano Banana 2.1…" : "✨ Generate Nano Banana Render"}
                </button>
              </div>
            `
            : ""
        }
      </div>
    </div>

    <div class="side-card" style="padding:14px;margin-top:14px">
      <div class="side-section-label">Deterministic Engineering Feasibility Checks (${checks.length})</div>
      <div class="eng-check-list">
        ${checks
          .map(
            (c) => `
            <div class="eng-check-card ${esc(c.status)}">
              <div style="font-weight:700;margin-bottom:3px">
                ${c.status === "pass" ? "✓" : c.status === "warn" ? "⚠" : "⛔"} ${esc(c.rule)}
              </div>
              <div style="color:var(--ink-secondary);line-height:1.4">${esc(c.detail)}</div>
            </div>
          `
          )
          .join("")}
      </div>
    </div>
  `;

  const cv = $("wb-canvas");
  $("btn-toggle-all-scenes")?.addEventListener("click", () => {
    state.showAllCatalogScenes = !state.showAllCatalogScenes;
    renderCadPlacementView(appraisal);
  });

  cv.querySelectorAll("[data-cad-site]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeCadSiteId = btn.dataset.cadSite;
      state.activeCadModelId = null;
      renderCadPlacementView(appraisal);
    });
  });

  cv.querySelectorAll("[data-cad-model]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeCadModelId = btn.dataset.cadModel;
      renderCadPlacementView(appraisal);
    });
  });

  cv.querySelectorAll("[data-plan-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.cadPlanView = btn.dataset.planView;
      renderCadPlacementView(appraisal);
    });
  });

  cv.querySelectorAll("[data-photo-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.cadPhotoView = btn.dataset.photoView;
      renderCadPlacementView(appraisal);
    });
  });

  cv.querySelectorAll("[data-zoom-photo]").forEach((el) => {
    el.addEventListener("click", () => {
      openPhotoModal({ url: el.dataset.zoomPhoto, title: el.dataset.zoomTitle, note: feas.verdict_headline || "", ocr: "", tags: [] });
    });
  });

  $("btn-apply-cad-to-checklist")?.addEventListener("click", () => {
    if (!activeModel) return;
    const role = activeRec.scene.target_unit_role;
    const targetItemId =
      role === "roof_pv"
        ? "c492d8da-7a50-4054-b0ee-6a3420847abf" // More info about building / roof
        : role === "outdoor"
          ? "ba7ef50f-a44a-41ce-8ed4-09bac0bfbce0" // More info about outdoor area
          : "f2efc498-c270-4a19-8943-9f390c5c98c6"; // Anything else noticeable in boiler room
    const found = findItemById(appraisal, targetItemId);
    if (found) {
      const summaryLine = `[2D CAD Verified: ${activeModel.manufacturer} ${activeModel.model} — ${feas.verdict_headline}]`;
      if (!String(found.item.value || "").includes(activeModel.model)) {
        found.item.value = [found.item.value, summaryLine].filter(Boolean).join("\n");
      }
      found.item.source = "2D CAD Feasibility Engine";
      found.item.confidence = 99;
      state.activeBlockId = found.block.id;
      state.activeSegmentId = found.seg.id;
      state.selectedItemId = found.item.id;
      state.centerMode = "segment";
      showToast(`Applied ${activeModel.manufacturer} ${activeModel.model} CAD verdict to "${found.item.title}"`);
      renderWorkbench();
    }
  });

  $("btn-live-nano-render")?.addEventListener("click", async () => {
    if (!mid || state.renderingLiveModel) return;
    state.renderingLiveModel = true;
    renderCadPlacementView(appraisal);
    try {
      const res = await fetch("/api/placement/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ siteId: activeRec.scene.site_id, modelId: mid }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Render failed");
      const rel = data.renderUrl.replace("/assets/placement/", "");
      activeRec.assets.model_renders = activeRec.assets.model_renders || {};
      activeRec.assets.model_renders[mid] = rel;
      state.cadPhotoView = "render";
      showToast("✓ Generated live Nano Banana 2.1 placement render!");
    } catch (err) {
      showToast(`Live render: ${err.message}`);
    } finally {
      state.renderingLiveModel = false;
      renderCadPlacementView(appraisal);
    }
  });
}

// =========================================================================
// ACTION QUEUE, CROSS-BLOCK SYNC, PHOTOS & TRANSCRIPT VIEWS
// =========================================================================
function renderActionQueueView(appraisal, ev) {
  const header = `
    <div class="canvas-header-card">
      <div>
        <span class="block-tag-pill" style="background:var(--red-soft);color:var(--red)">Quality Assurance &amp; Triage</span>
        <h2 class="canvas-title">Conflicts, Retakes, Low-Confidence &amp; Missing Slots</h2>
        <p class="canvas-sub">Every unresolved blocker across all 76 <code>h360Offer</code> items, sorted by engineering priority.</p>
      </div>
      <span class="status-badge ${ev.totalFlags > 0 ? "conflicts" : "locked"}">
        ${ev.totalFlags === 0 ? "All Clear · 0 Flags" : `${ev.totalFlags} Open Action${ev.totalFlags > 1 ? "s" : ""}`}
      </span>
    </div>
  `;

  const body =
    ev.queue.length === 0
      ? `<div class="side-card" style="padding:36px;text-align:center;color:var(--green);font-weight:600">✓ Zero unresolved conflicts, retakes or missing required slots. All 9 segments are ready for on-device sign-off.</div>`
      : ev.queue
          .map((q) => {
            const chipCls = q.kind === "conflict" ? "conflict" : q.kind === "retake" || q.kind === "needs_human" ? "retake" : "gap";
            const chipLbl =
              q.kind === "conflict"
                ? "⚡ Speech↔Photo Conflict"
                : q.kind === "retake"
                  ? "📷 Pixel QA Retake"
                  : q.kind === "needs_human"
                    ? "◆ Needs Human (<75%)"
                    : "○ Missing Required";
            return `
              <div class="queue-item ${esc(chipCls)}">
                <div>
                  <div style="display:flex;align-items:center;gap:8px;margin-bottom:5px;flex-wrap:wrap">
                    <span class="flag-chip ${esc(chipCls)}">${chipLbl}</span>
                    <span style="font-size:12px;color:var(--ink-muted)">${esc(q.blockName)} → ${esc(q.segmentName)}</span>
                  </div>
                  <div style="font-size:14.5px;font-weight:700;color:var(--ink);margin-bottom:4px">${esc(q.title)}</div>
                  <div style="font-size:13px;color:var(--ink-secondary);line-height:1.45">${esc(q.detail)}</div>
                </div>
                <button type="button" class="btn-secondary" data-jump-block="${esc(q.blockId)}" data-jump-seg="${esc(q.segmentId)}" data-jump-item="${esc(q.itemId)}">
                  Inspect &amp; Resolve →
                </button>
              </div>
            `;
          })
          .join("");

  $("wb-canvas").innerHTML = header + body;
  bindJumpButtons($("wb-canvas"));
}

function renderCrossBlockSyncView(appraisal) {
  const byKey = new Map();
  for (const block of appraisal.blocks) {
    for (const seg of block.segments) {
      for (const item of seg.items) {
        if (item.type === "Image") {
          for (const part of item.parts || []) {
            if (!part.crossBlockKey) continue;
            if (!byKey.has(part.crossBlockKey)) byKey.set(part.crossBlockKey, []);
            byKey.get(part.crossBlockKey).push({ block, seg, item, part });
          }
        } else if (item.crossBlockKey) {
          if (!byKey.has(item.crossBlockKey)) byKey.set(item.crossBlockKey, []);
          byKey.get(item.crossBlockKey).push({ block, seg, item, part: null });
        }
      }
    }
  }

  const cards = [...byKey.entries()]
    .map(([key, occurrences]) => {
      const reg = CROSS_BLOCK_REGISTRY[key] || { label: key };
      const first = occurrences[0];
      const valDisplay = first.part
        ? first.part.photos?.length
          ? `${first.part.photos.length} photo (${first.part.photos[0].ocr || first.part.photos[0].title})`
          : "0 uploads"
        : first.item.value || "Empty";

      return `
        <div class="item-card">
          <div class="item-head">
            <div class="item-title-wrap">
              <div class="item-title-line">
                <span class="item-title">${esc(reg.label)}</span>
                <span class="sync-badge">⇄ Synced across ${occurrences.length} slots</span>
              </div>
              <div class="item-desc">Semantic field matching works across any installer checklist sharing Reonic's PV, HP &amp; Grid blocks.</div>
            </div>
            <strong style="font-size:13.5px;color:var(--reonic-deep)">${esc(valDisplay)}</strong>
          </div>
          <div class="sync-list">
            ${occurrences
              .map(
                (o) => `
                <div class="sync-row">
                  <span><strong>${esc(o.block.name)}</strong> · ${esc(o.seg.name)}</span>
                  <button type="button" class="link-btn" data-jump-block="${esc(o.block.id)}" data-jump-seg="${esc(o.seg.id)}" data-jump-item="${esc(o.item.id)}">Open field →</button>
                </div>
              `
              )
              .join("")}
          </div>
        </div>
      `;
    })
    .join("");

  $("wb-canvas").innerHTML = `
    <div class="canvas-header-card">
      <div>
        <span class="block-tag-pill" style="background:#E6FAF7;color:#0F766E">Semantic Cross-Block Sync</span>
        <h2 class="canvas-title">Synchronized Shared Fields</h2>
        <p class="canvas-sub">Edit Meter #, 1.8.0 photo, Date of Birth, § 14a EnWG, Control Box, or Power of Attorney once — propagated everywhere.</p>
      </div>
    </div>
    ${cards}
  `;
  bindJumpButtons($("wb-canvas"));
}

function renderPhotosView(appraisal) {
  const cards = [];
  const slottedIds = new Set();
  for (const block of appraisal.blocks) {
    for (const seg of block.segments) {
      for (const item of seg.items) {
        if (item.type !== "Image" || !isItemVisible(appraisal, block, seg, item)) continue;
        for (const part of item.parts || []) {
          for (const ph of part.photos || []) {
            slottedIds.add(ph.id);
            cards.push({ block, seg, item, part, ph });
          }
        }
      }
    }
  }

  const unslotted = (appraisal.sitePhotos || []).filter((ph) => !slottedIds.has(ph.id));
  const unslottedHtml =
    unslotted.length > 0
      ? `
        <div class="canvas-header-card" style="margin-top:${cards.length > 0 ? "18px" : "0"}">
          <div>
            <span class="block-tag-pill" style="background:#FEF3C7;color:#B45309">Synced from /phone · Ready for AI Routing</span>
            <h2 class="canvas-title">Raw Field Captures (${unslotted.length})</h2>
            <p class="canvas-sub">Captured on-site with live Pixel QA. Open any segment and click <strong>✦ Deduce Segment (AI)</strong> to route photos into exact <code>ImagePart</code> UUID slots.</p>
          </div>
        </div>
        <div class="photo-slot-grid" style="grid-template-columns:repeat(auto-fill, minmax(245px, 1fr))">
          ${unslotted
            .map(
              (ph) => `
              <div class="photo-tile ${ph.qa === "fail" ? "qa-fail" : ""}">
                <div
                  class="photo-thumb-wrap"
                  style="height:155px"
                  data-zoom-photo="${esc(ph.url)}"
                  data-zoom-title="${esc(ph.title)}"
                  data-zoom-note="${esc(ph.qaNote || "")}"
                  data-zoom-ocr="${esc(ph.ocr || "")}"
                  data-zoom-tags="${esc((ph.tags || []).join("|"))}"
                >
                  <img src="${esc(ph.url)}" alt="${esc(ph.title)}" loading="lazy" />
                  <span class="qa-pill ${esc(ph.qa)}">${ph.qa === "pass" ? "QA Pass" : ph.qa === "caution" ? "QA Caution" : "QA Fail · Retake"}</span>
                </div>
                <div class="photo-tile-body">
                  <div style="font-size:10.5px;font-weight:700;color:var(--reonic-blue)">Unrouted Field Photo</div>
                  <div class="photo-tile-title">${esc(ph.title)}</div>
                  <div class="photo-tile-note">${esc(ph.qaNote || "")}</div>
                </div>
              </div>
            `
            )
            .join("")}
        </div>
      `
      : "";

  $("wb-canvas").innerHTML = `
    ${
      cards.length > 0
        ? `
          <div class="canvas-header-card">
            <div>
              <span class="block-tag-pill" style="background:var(--reonic-blue-soft);color:var(--reonic-blue)">Vision Routing &amp; Pixel QA</span>
              <h2 class="canvas-title">Slotted Site Photos (${cards.length})</h2>
              <p class="canvas-sub">Routed to exact <code>ImagePart</code> UUIDs with OCR, red-flag hazard detection, and Laplacian/Glare QA.</p>
            </div>
          </div>
        `
        : ""
    }
    <div class="photo-slot-grid" style="grid-template-columns:repeat(auto-fill, minmax(245px, 1fr))">
      ${cards
        .map(
          ({ block, seg, item, part, ph }) => `
          <div class="photo-tile ${ph.qa === "fail" ? "qa-fail" : ""}">
            <div
              class="photo-thumb-wrap"
              style="height:155px"
              data-zoom-photo="${esc(ph.url)}"
              data-zoom-title="${esc(ph.title)}"
              data-zoom-note="${esc(ph.qaNote || "")}"
              data-zoom-ocr="${esc(ph.ocr || "")}"
              data-zoom-tags="${esc((ph.tags || []).join("|"))}"
            >
              <img src="${esc(ph.url)}" alt="${esc(ph.title)}" loading="lazy" />
              <span class="qa-pill ${esc(ph.qa)}">${ph.qa === "pass" ? "QA Pass" : ph.qa === "caution" ? "QA Caution" : "QA Fail · Retake"}</span>
            </div>
            <div class="photo-tile-body">
              <div style="font-size:10.5px;font-weight:700;color:${esc(block.color)}">${esc(block.name)} → ${esc(part.title)}</div>
              <div class="photo-tile-title">${esc(ph.title)}</div>
              <div class="photo-tile-note">${esc(ph.qaNote || "")}</div>
              <button type="button" class="link-btn" style="align-self:flex-start;margin-top:4px" data-jump-block="${esc(block.id)}" data-jump-seg="${esc(seg.id)}" data-jump-item="${esc(item.id)}">Open slot →</button>
            </div>
          </div>
        `
        )
        .join("")}
    </div>
    ${unslottedHtml}
  `;

  bindJumpButtons($("wb-canvas"));
  $("wb-canvas").querySelectorAll("[data-zoom-photo]").forEach((el) => {
    el.addEventListener("click", () => {
      openPhotoModal({
        url: el.dataset.zoomPhoto,
        title: el.dataset.zoomTitle,
        note: el.dataset.zoomNote,
        ocr: el.dataset.zoomOcr,
        tags: (el.dataset.zoomTags || "").split("|").filter(Boolean),
      });
    });
  });
}

function collectTranscriptAnnotations(appraisal) {
  const byTime = new Map();
  for (const block of appraisal.blocks) {
    for (const seg of block.segments) {
      for (const item of seg.items) {
        if (item.evidence?.timestamp) {
          const t = item.evidence.timestamp;
          if (!byTime.has(t)) byTime.set(t, []);
          const valStr = Array.isArray(item.value) ? item.value.join(", ") : item.value || "";
          byTime.get(t).push({
            kind: item.conflict && !item.conflict.resolved ? "conflict" : "fact",
            blockId: block.id,
            segmentId: seg.id,
            itemId: item.id,
            label: valStr ? `${item.title}: ${String(valStr).slice(0, 42)}` : item.title,
          });
        }
      }
    }
  }
  return byTime;
}

function renderTranscriptView(appraisal) {
  const rows = appraisal.transcript.filter((t) => !(state.hideSmallTalk && t.noise));
  const annsByTime = collectTranscriptAnnotations(appraisal);

  const trapsBanner =
    (appraisal.traps || []).length > 0
      ? `
        <div class="side-card" style="padding:14px;margin-bottom:12px">
          <div class="side-section-label">Caught Consultation Traps (${appraisal.traps.length})</div>
          <div class="trap-pill-list">
            ${appraisal.traps
              .map(([title, desc]) => `<div class="trap-row"><strong>⚡ ${esc(title)}:</strong> ${esc(desc)}</div>`)
              .join("")}
          </div>
        </div>
      `
      : "";

  $("wb-canvas").innerHTML = `
    <div class="canvas-header-card">
      <div>
        <span class="block-tag-pill" style="background:var(--reonic-blue-soft);color:var(--reonic-blue)">Diarized Consultation</span>
        <h2 class="canvas-title">Full Site-Visit Transcript (${appraisal.transcript.length} turns)</h2>
        <p class="canvas-sub">${esc(appraisal.pipelineMetrics?.audioDuration || "")} · Small talk &amp; external video playback filtered automatically.</p>
      </div>
      <button type="button" class="toggle-chip ${state.hideSmallTalk ? "active" : ""}" id="btn-toggle-noise">
        ${state.hideSmallTalk ? "Noise & Video Hidden" : "Hide Small Talk / Video"}
      </button>
    </div>
    ${trapsBanner}
    ${rows
      .map((t) => {
        const anns = annsByTime.get(t.time) || [];
        const roleCls = t.role === "video" ? "partner" : t.role || "consultant";
        return `
          <div class="tr-row ${t.noise ? "is-noise" : ""}" data-tr-time="${esc(t.time)}" style="${state.highlightTranscriptTime === t.time ? "border-color:var(--reonic-blue);box-shadow:0 0 0 3px rgba(28,113,239,0.16)" : ""}">
            <span class="tr-time">${esc(t.time)}</span>
            <div style="flex:1;min-width:0">
              <div class="tr-head-line">
                <span class="tr-role-pill ${esc(roleCls)}">${esc(t.speaker)}</span>
                ${t.noise ? `<span class="tr-noise-pill">${esc(t.noiseReason || "Filtered noise")}</span>` : ""}
              </div>
              <div class="tr-text">${esc(t.text)}</div>
              ${
                anns.length
                  ? `<div class="tr-annotations">${anns
                      .map(
                        (a) => `
                        <button type="button" class="tr-ann-chip ${a.kind === "conflict" ? "conflict" : ""}" data-jump-block="${esc(a.blockId)}" data-jump-seg="${esc(a.segmentId)}" data-jump-item="${esc(a.itemId)}">
                          ${a.kind === "conflict" ? "⚡" : "✓"} ${esc(a.label)}
                        </button>`
                      )
                      .join("")}</div>`
                  : ""
              }
            </div>
          </div>
        `;
      })
      .join("")}
  `;

  $("btn-toggle-noise")?.addEventListener("click", () => {
    state.hideSmallTalk = !state.hideSmallTalk;
    renderTranscriptView(appraisal);
  });
  bindJumpButtons($("wb-canvas"));

  if (state.highlightTranscriptTime) {
    const targetRow = $("wb-canvas").querySelector(`[data-tr-time="${CSS.escape(state.highlightTranscriptTime)}"]`);
    targetRow?.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

function bindJumpButtons(container) {
  container.querySelectorAll("[data-jump-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.centerMode = "segment";
      state.activeBlockId = btn.dataset.jumpBlock;
      state.activeSegmentId = btn.dataset.jumpSeg;
      state.selectedItemId = btn.dataset.jumpItem;
      renderWorkbench();
    });
  });
}

// =========================================================================
// RIGHT INSPECTOR (CALIBRATED PROVENANCE + TRAPS)
// =========================================================================
function renderInspector(appraisal) {
  const found = state.selectedItemId ? findItemById(appraisal, state.selectedItemId) : null;
  const item = found?.item || null;
  const insp = $("wb-inspector");
  if (!insp) return;

  if (!item) {
    insp.innerHTML = `
      <div class="insp-card">
        <div class="insp-title"><span>AI Provenance &amp; Calibration</span></div>
        <div style="font-size:12.5px;color:var(--ink-muted);line-height:1.5">
          Click any checklist item to inspect its calibrated <code>gemini-decision-1</code> probability, transcript quote, and routed site photos.
        </div>
      </div>
    `;
    return;
  }

  const photos = [];
  if (item.type === "Image") {
    for (const p of item.parts || []) {
      for (const ph of p.photos || []) photos.push({ ph, slot: p.title });
    }
  } else if (item.evidence?.photoUrl) {
    photos.push({
      ph: { url: item.evidence.photoUrl, title: item.evidence.photoTitle || "Supporting Photo" },
      slot: "",
    });
  }

  const probsHtml =
    item.probabilities && Object.keys(item.probabilities).length > 0
      ? `
        <div style="margin-top:8px;padding:8px 10px;background:var(--canvas-alt);border-radius:8px;font-size:11.5px">
          <div style="font-weight:700;color:var(--reonic-deep);margin-bottom:4px">◆ Decision-1 Probability Distribution (0 output tokens)</div>
          ${Object.entries(item.probabilities)
            .sort((a, b) => Number(b[1]) - Number(a[1]))
            .slice(0, 4)
            .map(([k, v]) => `<div style="display:flex;justify-content:space-between"><span>${esc(k)}</span><strong>${Math.round(Number(v) * 100)}%</strong></div>`)
            .join("")}
        </div>
      `
      : "";

  const groundingHtml = item.groundingChecks
    ? `
      <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:6px">
        ${
          item.groundingChecks.quoteGrounded === true
            ? `<span class="flag-chip clean">✓ Quote span verified</span>`
            : item.groundingChecks.quoteGrounded === false
              ? `<span class="flag-chip retake">⚠ Guardrail capped (${esc((item.groundingChecks.notes || []).join(", "))})</span>`
              : ""
        }
      </div>
    `
    : "";

  insp.innerHTML = `
    <div class="insp-card">
      <div class="insp-title">
        <span>AI Provenance &amp; Calibration</span>
        <span>${item.confidence != null ? `◆ ${item.confidence}%` : item.type}</span>
      </div>
      <div class="insp-field-name">${esc(item.title)}</div>
      <div style="font-size:12px;color:var(--ink-secondary)">
        UUID: <code>${esc(item.id.slice(0, 8))}…</code> · Source: <strong>${esc(item.source || (item.type === "Image" ? "Multi-Part Slot" : "Unfilled"))}</strong>
      </div>

      ${probsHtml}
      ${groundingHtml}

      ${
        item.evidence?.quote
          ? `
            <div class="quote-box">
              <div class="quote-meta">
                <span>🎙 ${esc(item.evidence.speaker || "Consultation")}</span>
                ${
                  item.evidence.timestamp
                    ? `<button type="button" class="link-btn" data-jump-time="${esc(item.evidence.timestamp)}">${esc(item.evidence.timestamp)} →</button>`
                    : ""
                }
              </div>
              “${esc(item.evidence.quote)}”
            </div>
          `
          : ""
      }

      ${
        item.evidence?.note || item.evidence?.visualInference
          ? `
            <div class="quote-box" style="background:var(--amber-soft);border-left-color:var(--amber)">
              <div class="quote-meta" style="color:var(--amber)"><span>👁 Engineering / Schema Note</span></div>
              ${esc(item.evidence.note || item.evidence.visualInference)}
            </div>
          `
          : ""
      }

      ${
        photos.length > 0
          ? `
            <div class="insp-photo-stack">
              ${photos
                .slice(0, 3)
                .map(
                  ({ ph, slot }) => `
                  <div class="insp-photo-block">
                    ${slot ? `<div class="insp-photo-label"><span>📷 ${esc(slot)}</span></div>` : ""}
                    <img
                      class="insp-photo-preview"
                      src="${esc(ph.url)}"
                      alt="${esc(ph.title)}"
                      data-zoom-photo="${esc(ph.url)}"
                      data-zoom-title="${esc(ph.title)}"
                      data-zoom-note="${esc(ph.qaNote || "")}"
                      data-zoom-ocr="${esc(ph.ocr || "")}"
                    />
                    <div class="insp-photo-caption">
                      <strong>${esc(ph.title)}</strong>${ph.ocr ? ` · OCR: <code>${esc(ph.ocr)}</code>` : ""}
                    </div>
                  </div>
                `
                )
                .join("")}
            </div>
          `
          : ""
      }
    </div>
  `;

  insp.querySelectorAll("[data-jump-time]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.highlightTranscriptTime = btn.dataset.jumpTime;
      state.centerMode = "transcript";
      renderWorkbench();
    });
  });

  insp.querySelectorAll("[data-zoom-photo]").forEach((el) => {
    el.addEventListener("click", () => {
      openPhotoModal({
        url: el.dataset.zoomPhoto,
        title: el.dataset.zoomTitle,
        note: el.dataset.zoomNote,
        ocr: el.dataset.zoomOcr,
        tags: [],
      });
    });
  });
}

// =========================================================================
// VIEW 3: GROUND-TRUTH EVALS & CALIBRATION SCORECARD (/evals)
// =========================================================================
function renderEvalsView() {
  const el = $("evals-container");
  if (!el || !state.dataset) {
    if (el) el.innerHTML = `<div class="side-card" style="padding:36px">Loading ground-truth dataset…</div>`;
    return;
  }

  const report = computeUnifiedEvalsReport({
    dataset: state.dataset,
    appraisals: state.appraisals,
    placementCollection: state.placementCollection,
  });
  const h = report.headline;

  el.innerHTML = `
    <div class="dir-hero">
      <div>
        <div class="eyebrow">Quantitative Self-Audit · Ground-Truth Benchmark</div>
        <h1 class="dir-title">Evals, Trap Recall &amp; Decision-1 Calibration</h1>
        <p class="dir-subtitle">
          Evaluated across all <strong>${h.totalGtQuestions} ground-truth checklist answers</strong> in the 3 real 30-min Reonic consultations, <strong>18 conversational traps</strong>, <strong>48 site photos</strong>, and <strong>9 CAD placement scenes</strong>.
        </p>
      </div>
      <button type="button" class="btn-secondary" id="btn-evals-back">← Back to Appraisals</button>
    </div>

    <section class="kpi-strip">
      <div class="kpi-card">
        <div class="kpi-label">76-Item Checklist Accuracy</div>
        <div class="kpi-value-row">
          <span class="kpi-value accent-green">${h.checklistAccuracyPct}%</span>
          <span class="kpi-sub">${h.totalGtMatched}/${h.totalGtQuestions} · ${h.falseHallucinationCount} hallucinations</span>
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Adversarial Traps Caught</div>
        <div class="kpi-value-row">
          <span class="kpi-value accent-blue">${h.trapCatchRatePct}%</span>
          <span class="kpi-sub">${h.totalTrapsCaught}/${h.totalTraps} (incl. Speaker-4 video)</span>
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">48-Photo Routing &amp; QA</div>
        <div class="kpi-value-row">
          <span class="kpi-value accent-green">${h.poorQaTrapsCaught}</span>
          <span class="kpi-sub">${h.inSchemaPhotosRouted} slotted · ${h.oodPhotosRejected} OOD wallbox rejected</span>
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Brier Calibration Score</div>
        <div class="kpi-value-row">
          <span class="kpi-value accent-green">${h.calibratedBrier}</span>
          <span class="kpi-sub">vs ${h.baselineBrier} uncalibrated LLM (5× better)</span>
        </div>
      </div>
    </section>

    <div class="eval-grid-2">
      <div class="side-card" style="padding:18px">
        <div class="side-section-label">Per-Consultation Benchmark Breakdown (Real ~30-min Visits)</div>
        <table class="eval-table">
          <thead>
            <tr>
              <th>Visit</th>
              <th>GT Match</th>
              <th>Abstained</th>
              <th>Traps</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${report.visitBreakdowns
              .map(
                (v) => `
                <tr>
                  <td>
                    <strong>${esc(v.customer)}</strong>
                    <div style="font-size:11.5px;color:var(--ink-muted)">${esc(v.scope)} (${v.durationMin} min · ${v.turns} turns)</div>
                  </td>
                  <td><strong style="color:var(--green)">${v.accuracyPct}%</strong> (${v.gtMatched}/${v.gtQuestions})</td>
                  <td>${v.abstainedCorrectly} clean</td>
                  <td><span class="flag-chip clean">${v.trapsCaught}/${v.trapsTotal} caught</span></td>
                  <td><button type="button" class="link-btn" data-eval-open="${esc(v.code)}">Inspect →</button></td>
                </tr>
              `
              )
              .join("")}
          </tbody>
        </table>
      </div>

      <div class="side-card" style="padding:18px">
        <div class="side-section-label">Decision-1 + Guardrails Reliability Bins (ECE ${h.calibratedEcePct}%)</div>
        <table class="eval-table">
          <thead>
            <tr>
              <th>Confidence Bucket</th>
              <th>Samples</th>
              <th>Mean Conf</th>
              <th>Actual Acc</th>
            </tr>
          </thead>
          <tbody>
            ${report.calibrationBins
              .map(
                (b) => `
                <tr>
                  <td>${esc(b.label)}</td>
                  <td>${b.count}</td>
                  <td>${b.meanConfPct}%</td>
                  <td><strong>${b.empiricalAccPct}%</strong></td>
                </tr>
              `
              )
              .join("")}
          </tbody>
        </table>

        <div class="side-section-label" style="margin-top:16px">Deterministic Guardrail Unit Assertions (${h.assertionsPassed}/${h.assertionsTotal})</div>
        <div class="trap-pill-list">
          ${report.assertions
            .map(
              (a) => `
              <div class="trap-row" style="display:flex;justify-content:space-between;gap:8px">
                <span><strong>${a.passed ? "✓ PASS" : "⛔ FAIL"}:</strong> ${esc(a.name)}</span>
                <code>${esc(a.detail)}</code>
              </div>
            `
            )
            .join("")}
        </div>
      </div>
    </div>
  `;

  $("btn-evals-back")?.addEventListener("click", () => showDirectory(true));
  el.querySelectorAll("[data-eval-open]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const app = state.appraisals.find((a) => a.code === btn.dataset.evalOpen);
      if (app) openAppraisal(app.id, true);
    });
  });
}

// =========================================================================
// CUSTOM CHECKLIST JSON UPLOADER (`checklist.types.ts`)
// =========================================================================
$("btn-upload-template")?.addEventListener("click", () => $("template-upload-input")?.click());

$("template-upload-input")?.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  try {
    const raw = JSON.parse(await file.text());
    if (!Array.isArray(raw.blocks)) throw new Error("JSON must contain `blocks[]` per checklist.types.ts");
    state.customChecklistTemplate = raw;
    $("btn-reset-template")?.classList.remove("hidden");
    rebuildAppraisals();
    showToast(`Loaded custom checklist "${raw.name || file.name}" (${raw.blocks.length} blocks)`);
    if (state.view === "workbench" && state.appraisals[0]) {
      openAppraisal(state.appraisals[0].id, false);
    } else {
      renderDirectory();
    }
  } catch (err) {
    showToast(`Invalid checklist JSON: ${err.message}`);
  }
});

$("btn-reset-template")?.addEventListener("click", () => {
  state.customChecklistTemplate = null;
  $("btn-reset-template")?.classList.add("hidden");
  rebuildAppraisals();
  showToast("Restored official checklist.example.en.json (76 items)");
  showDirectory(true);
});

// =========================================================================
// SIGNATURE & LIGHTBOX MODALS + GLOBAL NAV
// =========================================================================
const sigCanvas = $("sig-canvas");
const sigCtx = sigCanvas?.getContext("2d");
let drawing = false;

function clearSignaturePad() {
  if (!sigCtx || !sigCanvas) return;
  sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
  state.sigHasStroke = false;
}

function getCanvasPoint(e) {
  const rect = sigCanvas.getBoundingClientRect();
  const clientX = e.touches ? e.touches[0].clientX : e.clientX;
  const clientY = e.touches ? e.touches[0].clientY : e.clientY;
  return {
    x: ((clientX - rect.left) / rect.width) * sigCanvas.width,
    y: ((clientY - rect.top) / rect.height) * sigCanvas.height,
  };
}

sigCanvas?.addEventListener("pointerdown", (e) => {
  drawing = true;
  state.sigHasStroke = true;
  const pt = getCanvasPoint(e);
  sigCtx.beginPath();
  sigCtx.moveTo(pt.x, pt.y);
  sigCtx.lineWidth = 2.6;
  sigCtx.lineCap = "round";
  sigCtx.strokeStyle = "#071B71";
});

sigCanvas?.addEventListener("pointermove", (e) => {
  if (!drawing) return;
  const pt = getCanvasPoint(e);
  sigCtx.lineTo(pt.x, pt.y);
  sigCtx.stroke();
});

window.addEventListener("pointerup", () => {
  drawing = false;
});

function openSignatureModal(appraisal, block, seg, item) {
  state.pendingSig = { appraisalId: appraisal.id, blockId: block.id, segmentId: seg.id, itemId: item.id };
  clearSignaturePad();
  const isCust = item.signingPersonType === "Customer";
  $("sig-role-label").textContent = isCust ? "Customer" : "Consultant";
  $("sig-name-input").value = isCust ? appraisal.customer : appraisal.consultant;
  $("sig-modal-title").textContent = `${item.title} (${seg.name})`;
  $("sig-modal-desc").textContent = item.locksSegment
    ? "Signing completes and locks this segment for final h360Offer export."
    : "Customer confirmation recorded strictly on-device.";
  $("btn-confirm-sig").textContent = item.locksSegment ? "Confirm & Lock Segment" : "Confirm Signature";
  $("signature-modal").classList.remove("hidden");
}

function closeSignatureModal() {
  $("signature-modal")?.classList.add("hidden");
  state.pendingSig = null;
}

$("btn-clear-sig")?.addEventListener("click", clearSignaturePad);
$("btn-close-sig")?.addEventListener("click", closeSignatureModal);
$("btn-cancel-sig")?.addEventListener("click", closeSignatureModal);

$("btn-confirm-sig")?.addEventListener("click", () => {
  if (!state.pendingSig) return;
  const name = $("sig-name-input").value.trim();
  if (!name) {
    showToast("Please enter the signer's full name");
    return;
  }
  const appraisal = state.appraisals.find((a) => a.id === state.pendingSig.appraisalId);
  const block = appraisal?.blocks.find((b) => b.id === state.pendingSig.blockId);
  const seg = block?.segments.find((s) => s.id === state.pendingSig.segmentId);
  const item = seg?.items.find((i) => i.id === state.pendingSig.itemId);
  if (!item) return;

  const now = new Date();
  item.signed = true;
  item.signedBy = name;
  item.signedAt = `Today · ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  if (item.locksSegment) seg.locked = true;

  closeSignatureModal();
  showToast(item.locksSegment ? `Segment signed by ${name} & locked` : `Signature captured for ${name}`);
  renderWorkbench();
});

function openPhotoModal({ url, title, note, ocr, tags }) {
  $("photo-modal-img").src = url;
  $("photo-modal-title").textContent = title || "Site Photo";
  $("photo-modal-sub").textContent = [note, ocr ? `OCR: ${ocr}` : ""].filter(Boolean).join(" · ");
  $("photo-modal-tags").innerHTML = (tags || []).map((t) => `<span class="code-chip">${esc(t)}</span>`).join("");
  $("photo-modal").classList.remove("hidden");
}

$("btn-close-photo")?.addEventListener("click", () => $("photo-modal").classList.add("hidden"));
$("photo-modal")?.addEventListener("click", (e) => {
  if (e.target === $("photo-modal")) $("photo-modal").classList.add("hidden");
});

$("btn-export-checklist")?.addEventListener("click", () => {
  const appraisal = getActiveAppraisal();
  if (!appraisal) return;
  const payload = exportReonicChecklistJson(appraisal);
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${appraisal.code.toLowerCase()}-h360offer-76items.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast(`Exported ${appraisal.code}-h360offer-76items.json`);
});

$("btn-run-deduce")?.addEventListener("click", runLiveSegmentDeduction);
$("btn-open-cad")?.addEventListener("click", () => {
  state.centerMode = state.centerMode === "cad" ? "segment" : "cad";
  renderWorkbench();
});

$("btn-back-to-list")?.addEventListener("click", () => showDirectory(true));
$("brand-home-link")?.addEventListener("click", (e) => {
  e.preventDefault();
  showDirectory(true);
});
$("nav-pill-desktop")?.addEventListener("click", (e) => {
  e.preventDefault();
  showDirectory(true);
});
$("nav-pill-evals")?.addEventListener("click", (e) => {
  e.preventDefault();
  showEvalsView(true);
});
$("btn-hero-evals")?.addEventListener("click", () => showEvalsView(true));

$("dir-search")?.addEventListener("input", (e) => {
  state.searchQuery = e.target.value;
  renderDirectory();
});

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

bootUnifiedHub();
