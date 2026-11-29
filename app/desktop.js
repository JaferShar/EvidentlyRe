// Evidently Desktop Appraisal Workbench (/desktop)
// Implements the 4-stage multimodal pipeline UX from reonic_tasks_architecture.png:
// 01 Input Sources -> 02 Multimodal Extraction -> 03 Fusion, Rules & Validation -> 04 Human Review & Sign-Off
import {
  INITIAL_APPRAISALS,
  PIPELINE_STAGES,
  RETAKE_REPLACEMENTS,
  CROSS_BLOCK_REGISTRY,
  instantiateOfficialBlocksForAppraisal,
} from "/desktop-mock-data.js?v=20261129l";
import { loadOfficialChecklistBrowser } from "/reonic-checklist.js";
import { renderQrSvg } from "/qr-svg.js";
import {
  mountEvidenceGraphView,
  destroyEvidenceGraph,
  setEvidenceGraphSelectedItem,
  setEvidenceGraphSelectedEvidence,
  highlightEvidenceGraphItem,
  isEvidenceGraphExpanded,
} from "/evidence-graph-view.js?v=20261129ad";

let officialChecklistTemplate = null;
const appraisals = [];

const state = {
  view: "directory", // "directory" | "workbench"
  searchQuery: "",
  isDeducingDesktop: false,

  activeAppraisalId: null,
  // Workbench center mode: "segment" | "graph" | "photos" | "transcript" | "suggestions"
  centerMode: "segment",
  evidenceGraphFilter: "all",
  scrollToItemId: null,
  activeBlockId: null,
  activeSegmentId: null,
  selectedItemId: null,
  selectedEvidence: null,
  hideSmallTalk: false,
  highlightTranscriptTime: null,

  // Active signature modal target
  pendingSig: null, // { appraisalId, blockId, segmentId, itemId }
  sigHasStroke: false,

  // Local LAN sync metadata & SSE connection state
  syncConnected: false,
  localInfo: null,
  localInfoError: null,

  // Client device suggestions (<=3 models with CAD + Before/After)
  suggestionsByAppraisal: {}, // appraisalId -> { loading, error, data, activeGroupIdx, activeModelIdx, compareAll, chosenModelByGroup, renderingKey, customPhotoByGroup }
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
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
}

// =========================================================================
// TASK 4: DETERMINISTIC CONDITIONAL RULE & COMPLETION ENGINE
// =========================================================================
function findItemAcrossAppraisal(appraisal, itemId) {
  for (const block of appraisal.blocks) {
    for (const seg of block.segments) {
      for (const item of seg.items) {
        if (item.id === itemId) return { block, seg, item };
      }
    }
  }
  return null;
}

function isItemVisible(appraisal, item) {
  if (!item.conditionalAction) return true;
  const { action, itemId, equals } = item.conditionalAction;
  const target = findItemAcrossAppraisal(appraisal, itemId);
  if (!target) return true;
  const targetVisible = isItemVisible(appraisal, target.item);
  const val = targetVisible ? target.item.value : null;
  const matches = Array.isArray(val) ? val.includes(equals) : val === equals;
  return action === "show" ? matches : !matches;
}

function hasPhotoFail(item) {
  return item.type === "Image" && Array.isArray(item.photos) && item.photos.some((p) => p.qa === "fail");
}

function isDisplayOnlyItem(item) {
  return Boolean(item?.displayOnly || item?.type === "Title" || item?.type === "Description");
}

function isItemFilled(item) {
  if (isDisplayOnlyItem(item)) return true;
  if (item.na) return true;
  if (item.type === "Signature") return Boolean(item.signed);
  if (item.type === "Radio") return Boolean(item.value);
  if (item.type === "Checkbox") return Array.isArray(item.value) && item.value.length > 0;
  if (item.type === "Freetext") return Boolean(item.value && item.value.trim().length > 0);
  if (item.type === "Image") return Array.isArray(item.photos) && item.photos.length > 0 && !hasPhotoFail(item);
  return true;
}

function evaluateSegment(appraisal, seg) {
  let reqTotal = 0;
  let reqDone = 0;
  let visTotal = 0;
  let visDone = 0;
  let nonSigReqMissing = 0;
  let conflicts = 0;
  let retakes = 0;
  let gaps = 0;
  let hiddenCount = 0;

  for (const item of seg.items) {
    if (isDisplayOnlyItem(item) || item.type === "Signature") continue;
    if (!isItemVisible(appraisal, item)) {
      hiddenCount += 1;
      continue;
    }

    const done = isItemFilled(item);
    visTotal += 1;
    if (done) visDone += 1;

    if (item.conflict && !item.conflict.resolved) conflicts += 1;
    if (!item.na && hasPhotoFail(item)) retakes += 1;

    if (item.required) {
      reqTotal += 1;
      if (done) {
        reqDone += 1;
      } else {
        if (item.type !== "Signature") {
          nonSigReqMissing += 1;
          if (!hasPhotoFail(item)) gaps += 1;
        }
      }
    }
  }

  return {
    reqTotal,
    reqDone,
    visTotal,
    visDone,
    displayTotal: reqTotal > 0 ? reqTotal : visTotal,
    displayDone: reqTotal > 0 ? reqDone : visDone,
    nonSigReqMissing,
    conflicts,
    retakes,
    gaps,
    hiddenCount,
    canSign: nonSigReqMissing === 0 && conflicts === 0 && retakes === 0,
  };
}

function evaluateAppraisal(appraisal) {
  let reqTotal = 0;
  let reqDone = 0;
  let conflicts = 0;
  let retakes = 0;
  let gaps = 0;
  let totalSegments = 0;
  let lockedSegments = 0;
  let totalSignatures = 0;
  let signedSignatures = 0;
  const seenSyncGapKeys = new Set();
  const seenSyncRetakeKeys = new Set();

  const queue = [];

  for (const block of appraisal.blocks) {
    for (const seg of block.segments) {
      totalSegments += 1;
      if (seg.locked) lockedSegments += 1;
      const sEval = evaluateSegment(appraisal, seg);
      reqTotal += sEval.reqTotal;
      reqDone += sEval.reqDone;

      for (const item of seg.items) {
        if (isDisplayOnlyItem(item)) continue;
        if (!isItemVisible(appraisal, item)) continue;
        if (item.type === "Signature") {
          totalSignatures += 1;
          if (item.signed) signedSignatures += 1;
        }

        if (item.conflict && !item.conflict.resolved) {
          conflicts += 1;
          queue.push({
            kind: "conflict",
            blockId: block.id,
            blockName: block.name,
            segmentId: seg.id,
            segmentName: seg.name,
            itemId: item.id,
            title: item.conflict.title,
            detail: item.conflict.photoReality,
          });
        }

        if (!item.na && hasPhotoFail(item)) {
          const dedup = item.crossBlockKey || item.id;
          if (!seenSyncRetakeKeys.has(dedup)) {
            seenSyncRetakeKeys.add(dedup);
            retakes += 1;
            const badPhoto = item.photos.find((p) => p.qa === "fail");
            queue.push({
              kind: "retake",
              blockId: block.id,
              blockName: block.name,
              segmentId: seg.id,
              segmentName: seg.name,
              itemId: item.id,
              title: `Photo QA Retake: ${item.title}`,
              detail: badPhoto?.qaNote || "Photo failed QA check (glare, blur or obstruction).",
            });
          }
        } else if (item.required && item.type !== "Signature" && !isItemFilled(item)) {
          const dedup = item.crossBlockKey || item.id;
          if (!seenSyncGapKeys.has(dedup)) {
            seenSyncGapKeys.add(dedup);
            gaps += 1;
            queue.push({
              kind: "gap",
              blockId: block.id,
              blockName: block.name,
              segmentId: seg.id,
              segmentName: seg.name,
              itemId: item.id,
              title: `Missing Required: ${item.title}`,
              detail: item.gapPrompt || "Required field is empty — fill, upload photo, or mark N/A.",
            });
          }
        }
      }
    }
  }

  const pct = reqTotal > 0 ? Math.round((reqDone / reqTotal) * 100) : 100;

  let status = "review";
  let statusLabel = "Needs Review";
  if (lockedSegments === totalSegments && totalSegments > 0 && conflicts === 0 && retakes === 0 && gaps === 0) {
    status = "locked";
    statusLabel = "Signed & Locked";
  } else if (conflicts > 0 || retakes > 0) {
    status = "conflicts";
    statusLabel = "Conflicts & Retakes";
  } else if (gaps === 0 && (totalSignatures === 0 || signedSignatures < totalSignatures)) {
    status = "ready";
    statusLabel = "Ready to Sign";
  }

  return {
    reqTotal,
    reqDone,
    pct,
    conflicts,
    retakes,
    gaps,
    totalFlags: conflicts + retakes + gaps,
    totalSegments,
    lockedSegments,
    totalSignatures,
    signedSignatures,
    status,
    statusLabel,
    queue,
  };
}

// =========================================================================
// TASK 3: CROSS-BLOCK SYNC PROPAGATION
// =========================================================================
function propagateCrossBlock(appraisal, sourceItem, newValue, newPhotos = null) {
  if (!sourceItem.crossBlockKey) return 0;
  let syncedCount = 0;
  for (const block of appraisal.blocks) {
    for (const seg of block.segments) {
      for (const item of seg.items) {
        if (item.id === sourceItem.id) continue;
        if (item.crossBlockKey === sourceItem.crossBlockKey) {
          if (newPhotos !== null) {
            item.photos = structuredClone(newPhotos);
            item.source = "Cross-Block Sync";
            item.confidence = sourceItem.confidence;
          } else {
            item.value = Array.isArray(newValue) ? [...newValue] : newValue;
            item.na = sourceItem.na;
            item.source = "Cross-Block Sync";
          }
          syncedCount += 1;
        }
      }
    }
  }
  return syncedCount;
}

// =========================================================================
// ROUTING (/desktop <-> /desktop/appraisals/:id)
// =========================================================================
function syncRouteFromUrl() {
  const path = window.location.pathname;
  const match = path.match(/^\/desktop\/appraisals\/([^/]+)/);
  if (match) {
    const id = decodeURIComponent(match[1]);
    const found = appraisals.find((a) => a.id === id);
    if (found) {
      openAppraisal(found.id, false);
      return;
    }
  }
  showDirectory(false);
}

function showDirectory(pushUrl = true) {
  state.view = "directory";
  state.activeAppraisalId = null;
  if (pushUrl && window.location.pathname !== "/desktop") {
    window.history.pushState({}, "", "/desktop");
  }
  $("view-directory").classList.add("active");
  $("view-workbench").classList.remove("active");
  $("topbar-breadcrumb")?.classList.add("hidden");
  renderDirectory();
  window.scrollTo({ top: 0, behavior: "instant" });
}

function openAppraisal(appraisalId, pushUrl = true) {
  const appraisal = appraisals.find((a) => a.id === appraisalId);
  if (!appraisal) return;

  state.view = "workbench";
  state.activeAppraisalId = appraisal.id;
  state.centerMode = "segment";
  const firstBlock = appraisal.blocks[0];
  const firstSeg = firstBlock?.segments[0];
  state.activeBlockId = firstBlock?.id || null;
  state.activeSegmentId = firstSeg?.id || null;
  state.selectedItemId = firstSeg?.items.find((i) => !isDisplayOnlyItem(i))?.id || null;
  state.selectedEvidence = null;

  if (pushUrl) {
    const targetPath = `/desktop/appraisals/${encodeURIComponent(appraisal.id)}`;
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, "", targetPath);
    }
  }

  $("view-directory").classList.remove("active");
  $("view-workbench").classList.add("active");
  $("topbar-breadcrumb")?.classList.remove("hidden");
  const bcName = $("bc-customer-name");
  if (bcName) bcName.textContent = appraisal.customer;

  renderWorkbench();
  ensurePlacementSuggestions(appraisal);
  maybeAutoDeduceChecklist(appraisal);
  window.scrollTo({ top: 0, behavior: "instant" });
}

window.addEventListener("popstate", syncRouteFromUrl);

// =========================================================================
// VIEW 1: DIRECTORY RENDERING
// =========================================================================
function renderDirectory() {
  const evals = appraisals.map((a) => ({ a, ev: evaluateAppraisal(a) }));

  // Search
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = evals.filter(({ a }) => {
    if (!q) return true;
    const hay = `${a.customer} ${a.address} ${a.visitedAt}`.toLowerCase();
    return hay.includes(q);
  });

  const listEl = $("appraisal-list");
  if (filtered.length === 0) {
    listEl.innerHTML = `
      <div class="side-card" style="padding:36px;text-align:center;color:var(--ink-muted)">
        No appraisals match your search.
      </div>
    `;
    return;
  }

  listEl.innerHTML = filtered
    .map(({ a, ev }) => {
      const phoneBadge = a.isPhoneSynced
        ? `<span class="phone-sync-badge ${a.syncStage === "verifying" ? "verifying" : ""}">${
            a.syncStage === "verifying" ? "Phone Sync · Verifying…" : "Phone Sync"
          }</span>`
        : "";
      return `
        <button type="button" class="appraisal-card" data-open-appraisal="${esc(a.id)}">
          <div class="ac-primary">
            <span class="ac-customer">${esc(a.customer)}${phoneBadge}</span>
            <div class="ac-address">${esc(a.address)}</div>
          </div>

          <div class="ac-date">${esc(a.visitedAt)}</div>

          <div class="ac-progress">
            <div class="ac-progress-head">
              <span>Checklist (${ev.reqDone}/${ev.reqTotal})</span>
              <strong>${ev.pct}%</strong>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${ev.pct === 100 ? "done" : ""}" style="width:${ev.pct}%"></div>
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
// VIEW 2: WORKBENCH RENDERING
// =========================================================================
function getActiveAppraisal() {
  return appraisals.find((a) => a.id === state.activeAppraisalId) || null;
}

function getActiveSegment(appraisal) {
  const block = appraisal.blocks.find((b) => b.id === state.activeBlockId) || appraisal.blocks[0];
  const seg = block?.segments.find((s) => s.id === state.activeSegmentId) || block?.segments[0];
  return { block, seg };
}

function renderWorkbench() {
  const appraisal = getActiveAppraisal();
  if (!appraisal) return;
  const ev = evaluateAppraisal(appraisal);

  // Header
  $("wb-customer").textContent = appraisal.customer;
  const codeEl = $("wb-code");
  if (codeEl) codeEl.textContent = appraisal.code;
  const badge = $("wb-status-badge");
  badge.className = `status-badge ${ev.status}`;
  badge.textContent = ev.statusLabel;
  $("wb-meta-line").textContent = `${appraisal.address} · ${appraisal.scopeSummary} · ${appraisal.consultant}`;
  const pctEl = $("wb-completion-pct");
  if (pctEl) pctEl.textContent = `${ev.pct}% (${ev.reqDone}/${ev.reqTotal})`;
  const bar = $("wb-completion-bar");
  if (bar) {
    bar.style.width = `${ev.pct}%`;
    bar.classList.toggle("done", ev.pct === 100);
  }

  // Use wide 2-column layout when browsing Photos, Full Transcript, or Client Device Preview
  const isWide =
    state.centerMode === "photos" ||
    state.centerMode === "transcript" ||
    state.centerMode === "suggestions";
  $("wb-body")?.classList.toggle("wide-canvas", isWide);
  if (isWide) {
    destroyEvidenceGraph();
    state._mountedGraphSig = null;
  }

  renderSidebar(appraisal, ev);
  renderCanvas(appraisal, ev);
  renderInspector(appraisal, ev);
}

function renderPipelineStrip(appraisal, ev) {
  const m = appraisal.pipelineMetrics;
  const stageStats = {
    sources: { text: `${m.audioDuration} · ${m.rawPhotos} photos`, cls: "", mode: "transcript" },
    extraction: { text: `${m.slottedPhotos} slotted · ${m.ocrExtractions} OCR`, cls: "", mode: "photos" },
    fusion: {
      text: ev.totalFlags > 0 ? `${ev.totalFlags} open flag${ev.totalFlags > 1 ? "s" : ""}` : "All QA passed",
      cls: ev.totalFlags > 0 ? "warn" : "ok",
      mode: "queue",
    },
    review: {
      text: `${ev.lockedSegments}/${ev.totalSegments} locked`,
      cls: ev.lockedSegments === ev.totalSegments ? "ok" : "",
      mode: "segment",
    },
  };

  const activeStage =
    state.centerMode === "transcript"
      ? "sources"
      : state.centerMode === "photos"
        ? "extraction"
        : state.centerMode === "queue" || state.centerMode === "sync"
          ? "fusion"
          : "review";

  $("wb-pipeline-strip").innerHTML = PIPELINE_STAGES.map((st) => {
    const info = stageStats[st.id];
    return `
      <button type="button" class="pipe-stage ${activeStage === st.id ? "active" : ""}" data-pipe-mode="${info.mode}" title="${esc(st.desc)}">
        <div class="pipe-stage-left">
          <span class="pipe-num">${st.num}</span>
          <div style="min-width:0">
            <span class="pipe-title">${esc(st.label)}</span>
            <span class="pipe-sub">${esc(st.short)}</span>
          </div>
        </div>
        <span class="pipe-stat ${info.cls}">${esc(info.text)}</span>
      </button>
    `;
  }).join("");

  $("wb-pipeline-strip").querySelectorAll("[data-pipe-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.centerMode = btn.dataset.pipeMode;
      renderWorkbench();
    });
  });
}

function lucideIcon(name, size = 15) {
  const paths = {
    check: '<path d="M20 6 9 17l-5-5"/>',
    lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    thermometer: '<path d="M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z"/>',
    home: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    "battery-charging": '<path d="M15 7h1a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-2"/><path d="M6 7H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h1"/><path d="m11 7-3 5h4l-3 5"/><line x1="22" x2="22" y1="11" y2="13"/>',
    zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
    layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
    image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/>',
    camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
    "alert-triangle": '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    sparkles: '<path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/><path d="M5 3v4"/><path d="M19 17v4"/><path d="M3 5h4"/><path d="M17 19h4"/>',
    mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
    paperclip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  };
  const d = paths[name] || paths.layers;
  return `<svg class="lucide-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
}

function deviceRoleIcon(deviceType, size = 15) {
  const map = {
    outdoor: "thermometer",
    indoor: "home",
    roof_pv: "sun",
    pv_battery: "battery-charging",
    pv_inverter: "zap",
  };
  return lucideIcon(map[deviceType] || "layers", size);
}

function renderSidebar(appraisal, ev) {
  const slottedPhotosCount = appraisal.blocks
    .flatMap((b) => b.segments)
    .flatMap((s) => s.items)
    .filter((i) => i.type === "Image")
    .reduce((acc, i) => acc + (i.photos?.length || 0), 0);
  const rawPhoneCount = Array.isArray(appraisal.rawPhonePhotos) ? appraisal.rawPhonePhotos.length : 0;
  const allPhotosCount = Math.max(slottedPhotosCount, rawPhoneCount);

  const blocksHtml = appraisal.blocks
    .map((block) => {
      const segsHtml = block.segments
        .map((seg) => {
          const se = evaluateSegment(appraisal, seg);
          const isActive = state.centerMode === "segment" && state.activeSegmentId === seg.id;
          const shortName = seg.name.replace(/^(PV|HP):\s*/i, "");
          const hasIssue = se.conflicts > 0 || se.retakes > 0;
          const isDone = se.displayTotal > 0 && se.displayDone >= se.displayTotal && !hasIssue;
          const pct = se.displayTotal > 0 ? Math.min(100, Math.round((se.displayDone / se.displayTotal) * 100)) : 0;

          const issuePill =
            se.conflicts > 0
              ? `<span class="issue conflict">${se.conflicts} conflict${se.conflicts > 1 ? "s" : ""}</span>`
              : se.retakes > 0
                ? `<span class="issue missing">${se.retakes} retake${se.retakes > 1 ? "s" : ""}</span>`
                : "";

          const lockIcon = seg.locked
            ? `<span class="lock-mini" title="Confirmed by a human · Signed &amp; locked">${lucideIcon("lock", 13)}</span>`
            : "";

          const progressHtml = isDone
            ? `<span class="seg-done-check" title="All tasks completed">${lucideIcon("check", 14)}</span>`
            : `<span>${se.displayDone}/${se.displayTotal}</span><span class="progress-bar"><span style="width:${pct}%"></span></span>`;

          return `
            <button type="button" class="seg-nav-item ${isActive ? "active" : ""} ${isDone ? "done" : ""}" data-nav-block="${esc(block.id)}" data-nav-seg="${esc(seg.id)}">
              <span class="seg-nav-title">
                <span class="seg-nav-title-text">${esc(shortName)}</span>
                ${lockIcon}
              </span>
              <span class="seg-nav-meta">
                ${issuePill}
                ${progressHtml}
              </span>
            </button>
          `;
        })
        .join("");

      return `
        <div class="block-group">
          <div class="block-heading">
            <span class="block-heading-left">
              <span>${esc(block.name)}</span>
            </span>
          </div>
          ${segsHtml}
        </div>
      `;
    })
    .join("");

  const clientPhotosForSidebar = collectAppraisalClientPhotos(appraisal);
  const hasRealPhotos = clientPhotosForSidebar.length > 0;
  const sugState = state.suggestionsByAppraisal[appraisal.id];
  const unspecGroups = (sugState?.data?.groups || []).filter((g) => !g.modelSpecified);
  const firstGroupCount = (unspecGroups[0] || sugState?.data?.groups?.[0])?.suggestions?.length || 0;
  const previewBadge = sugState?.loading
    ? "…"
    : firstGroupCount > 0
      ? `${Math.min(3, firstGroupCount)} opts`
      : "3D";

  const previewNavHtml = hasRealPhotos
    ? `
      <button type="button" class="side-nav-btn highlight-preview ${state.centerMode === "suggestions" ? "active" : ""}" data-center-mode="suggestions">
        <span class="side-nav-left">${lucideIcon("layers", 15)}<span>Client Device Preview</span></span>
        <span class="side-badge">${esc(previewBadge)}</span>
      </button>
    `
    : "";

  $("wb-sidebar").innerHTML = `
    <div class="side-card">
      ${blocksHtml}
    </div>

    <div class="side-card">
      <div class="side-section-label">Client Visuals &amp; Media</div>
      ${previewNavHtml}
      <button type="button" class="side-nav-btn ${state.centerMode === "photos" ? "active" : ""}" data-center-mode="photos">
        <span class="side-nav-left">${lucideIcon("image", 15)}<span>Photos</span></span>
        <span class="side-badge">${allPhotosCount}</span>
      </button>
      <button type="button" class="side-nav-btn ${state.centerMode === "transcript" ? "active" : ""}" data-center-mode="transcript">
        <span class="side-nav-left">${lucideIcon("mic", 15)}<span>Full Transcript</span></span>
        <span class="side-badge">${appraisal.transcript.length}</span>
      </button>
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
      const firstVisible = seg?.items.find((i) => !isDisplayOnlyItem(i) && isItemVisible(appraisal, i));
      state.selectedItemId = firstVisible?.id || null;
      state.selectedEvidence = null;
      renderWorkbench();
    });
  });
}

// =========================================================================
// CENTER CANVAS MODES
// =========================================================================
function getInspectorGraphSignature(appraisal) {
  let filledSig = 0;
  let conflictSig = 0;
  let photoSig = 0;
  for (const b of appraisal.blocks || []) {
    for (const s of b.segments || []) {
      for (const it of s.items || []) {
        if (isItemFilled(it)) filledSig += 1;
        if (it.conflict && !it.conflict.resolved) conflictSig += 1;
        if (Array.isArray(it.photos)) photoSig += it.photos.length;
      }
    }
  }
  return `${appraisal.id}|${state.evidenceGraphFilter || "all"}|${filledSig}|${conflictSig}|${photoSig}|${(appraisal.transcript || []).length}`;
}

function syncChecklistSupportedHighlights() {
  const canvas = $("wb-canvas");
  if (!canvas) return;
  const supportedSet = new Set(state.selectedEvidence?.supportedItemIds || []);
  canvas.querySelectorAll("[data-select-item]").forEach((row) => {
    const id = row.dataset.selectItem;
    row.classList.toggle("selected", id === state.selectedItemId);
    row.classList.toggle("eg-supported-row", supportedSet.has(id));
  });
}

function renderInspectorEvidenceGraph(appraisal, host, { initialExpanded = false } = {}) {
  if (!host || !appraisal) return;
  const sig = getInspectorGraphSignature(appraisal);
  if (state._mountedGraphSig === sig && host.childElementCount > 0) {
    if (state.selectedEvidence?.node?.id) {
      setEvidenceGraphSelectedEvidence(state.selectedEvidence.node.id);
    } else {
      setEvidenceGraphSelectedItem(state.selectedItemId);
    }
    return;
  }
  state._mountedGraphSig = sig;
  mountEvidenceGraphView({
    container: host,
    appraisal,
    filterMode: state.evidenceGraphFilter || "all",
    compact: true,
    height: 360,
    selectedItemId: state.selectedItemId,
    selectedEvidenceNodeId: state.selectedEvidence?.node?.id || null,
    initialExpanded,
    onFilterChange: (nextFilter) => {
      const wasExpanded = isEvidenceGraphExpanded();
      state.evidenceGraphFilter = nextFilter;
      state._mountedGraphSig = null;
      renderInspectorEvidenceGraph(appraisal, host, { initialExpanded: wasExpanded });
    },
    onSelectItem: (node) => {
      state.centerMode = "segment";
      state.activeBlockId = node.blockId || state.activeBlockId;
      state.activeSegmentId = node.segmentId || state.activeSegmentId;
      state.selectedItemId = node.itemId;
      state.selectedEvidence = null;
      state.scrollToItemId = node.itemId;
      renderWorkbench();
    },
    onSelectPhoto: (node, supportedItemIds = []) => {
      state.selectedEvidence = { type: "photo", node, supportedItemIds };
      syncChecklistSupportedHighlights();
      renderInspector(appraisal, evaluateAppraisal(appraisal));
    },
    onSelectTranscript: (node, supportedItemIds = []) => {
      state.selectedEvidence = { type: "transcript", node, supportedItemIds };
      syncChecklistSupportedHighlights();
      renderInspector(appraisal, evaluateAppraisal(appraisal));
    },
  });
}

function renderCanvas(appraisal, ev) {
  if (state.centerMode === "suggestions") {
    renderClientSuggestionsView(appraisal);
  } else if (state.centerMode === "queue") {
    renderActionQueueView(appraisal, ev);
  } else if (state.centerMode === "sync") {
    renderCrossBlockSyncView(appraisal);
  } else if (state.centerMode === "transcript") {
    renderTranscriptView(appraisal);
  } else if (state.centerMode === "photos") {
    renderPhotosView(appraisal);
  } else {
    renderSegmentChecklistView(appraisal);
  }
}

const SHORT_ITEM_TITLES = {
  "4de79312-09c1-4786-af04-56ff91d32a12": "Narrowest and lowest passage to the boiler room",
  "a2aa5384-bca5-49f5-8528-3055955fa440": "Distance to neighbouring buildings",
  "b5e75f13-f2fc-4213-8877-e749616d3f8e": "Smart energy management",
  "9e6950c6-70b7-4121-acb7-f4a348826585": "Desired installation timeframe",
  "e38f2040-5ad2-462f-8bc6-6a44b1dc9762": "Heritage-protected building",
  "f730f804-c238-4e42-aa2e-a58745297225": "Existing PV system details",
  "2541a74d-d6fb-4c29-b866-1a159bdac688": "Photo of meter 1.8.0",
  "8725cdfd-dd2a-4a6f-8de6-a927291132ab": "Photo of meter 1.8.0",
  "05b94107-b12a-45c5-9682-a538d7f8a6e4": "Photo of meter 2.8.0",
  "4e92c68d-178d-421d-bfe0-e730784e6feb": "Merged meter numbers",
};

function getDisplayItemTitle(item) {
  if (!item) return "";
  if (SHORT_ITEM_TITLES[item.id]) return SHORT_ITEM_TITLES[item.id];
  const raw = String(item.title || "").trim();
  if (raw.startsWith("What are the dimensions of the narrowest and lowest passage")) {
    return "Narrowest and lowest passage to the boiler room";
  }
  return raw;
}

function renderSegmentChecklistView(appraisal) {
  const { block, seg } = getActiveSegment(appraisal);
  if (!block || !seg) return;
  const se = evaluateSegment(appraisal, seg);

  const visibleItems = seg.items.filter((it) => isItemVisible(appraisal, it));

  // Build flat segment list for Prev / Next navigation
  const allSegments = [];
  for (const b of appraisal.blocks || []) {
    for (const s of b.segments || []) {
      allSegments.push({ blockId: b.id, segId: s.id });
    }
  }
  const curSegIdx = allSegments.findIndex((x) => x.blockId === block.id && x.segId === seg.id);
  const prevSeg = curSegIdx > 0 ? allSegments[curSegIdx - 1] : null;
  const nextSeg = curSegIdx >= 0 && curSegIdx < allSegments.length - 1 ? allSegments[curSegIdx + 1] : null;

  // Avoid repeating block name prefix (e.g. "PV: Basic customer information" -> "Basic customer information")
  const rawSegName = String(seg.name || "").trim();
  const blockPrefixRe = new RegExp(`^${String(block.name || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[:\\-–—]\\s*`, "i");
  const cleanSegTitle = rawSegName.replace(blockPrefixRe, "").trim() || rawSegName;

  const totalCount = se.reqTotal > 0 ? se.reqTotal : se.visTotal;
  const doneCount = se.reqTotal > 0 ? se.reqDone : se.visDone;
  const segPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 100;
  const segComplete = totalCount > 0 && doneCount >= totalCount;
  const segConflicts = se.conflicts + se.retakes;

  const headerHtml = `
    <div class="segment-header">
      <div class="segment-header-main">
        <div class="seg-crumb">${esc(block.name)} <span>/</span> ${esc(cleanSegTitle)}</div>
        <h2 class="segment-title">${esc(cleanSegTitle)}</h2>
        <div class="segment-meta">
          <span class="seg-progress-bar"><span class="${segComplete ? "done" : ""}" style="width:${segPct}%"></span></span>
          <span class="${segComplete ? "done" : ""}">${doneCount}/${totalCount} complete</span>
          <span>·</span>
          <span>${segConflicts} conflict${segConflicts === 1 ? "" : "s"}</span>
        </div>
      </div>
      <div class="segment-header-actions">
        <button type="button" class="seg-nav-btn" id="btn-seg-prev" ${prevSeg ? "" : "disabled"}>‹ Prev</button>
        <button type="button" class="seg-nav-btn" id="btn-seg-next" ${nextSeg ? "" : "disabled"}>Next ›</button>
        ${
          seg.locked
            ? `<span class="seg-signed-pill" title="Signed &amp; locked">✓ Signed</span>`
            : `<button type="button" class="seg-signoff-btn" id="btn-seg-signoff" ${se.canSign ? "" : "disabled"} title="${
                se.canSign ? "Sign off and lock this segment" : "Complete required items and resolve flags before signing off"
              }">✓ Sign off segment</button>`
        }
      </div>
    </div>
  `;

  const hiddenBar = "";

  // Group items into one card per section heading (or one card for the segment)
  const sectionsHtml = [];
  let currentHeading = null;
  let currentRows = [];

  const flushSection = () => {
    if (currentRows.length === 0) {
      currentHeading = null;
      return;
    }
    sectionsHtml.push(`
      <div class="segment-group">
        ${currentHeading ? `<div class="segment-heading">${esc(currentHeading)}</div>` : ""}
        <div class="segment-card">
          ${currentRows.join("")}
        </div>
      </div>
    `);
    currentHeading = null;
    currentRows = [];
  };

  for (const item of visibleItems) {
    if (item.type === "Title") {
      flushSection();
      currentHeading = item.title;
    } else if (item.type === "Signature") {
      continue;
    } else {
      currentRows.push(renderChecklistItem(appraisal, block, seg, se, item));
    }
  }
  flushSection();

  const canvas = $("wb-canvas");
  canvas.innerHTML = headerHtml + hiddenBar + sectionsHtml.join("");

  if (state.scrollToItemId) {
    const targetId = state.scrollToItemId;
    state.scrollToItemId = null;
    requestAnimationFrame(() => {
      const targetRow = canvas.querySelector(`[data-select-item="${CSS.escape(targetId)}"]`);
      if (targetRow) {
        targetRow.scrollIntoView({ behavior: "smooth", block: "center" });
        targetRow.classList.add("eg-jump-flash");
        setTimeout(() => targetRow.classList.remove("eg-jump-flash"), 1800);
      }
    });
  }

  // Bind Prev / Next segment navigation & Sign-Off action
  $("btn-seg-prev")?.addEventListener("click", () => {
    if (!prevSeg) return;
    state.activeBlockId = prevSeg.blockId;
    state.activeSegmentId = prevSeg.segId;
    state.centerMode = "segment";
    state.selectedItemId = null;
    renderWorkbench();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  $("btn-seg-next")?.addEventListener("click", () => {
    if (!nextSeg) return;
    state.activeBlockId = nextSeg.blockId;
    state.activeSegmentId = nextSeg.segId;
    state.centerMode = "segment";
    state.selectedItemId = null;
    renderWorkbench();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  $("btn-seg-signoff")?.addEventListener("click", () => {
    if (!se.canSign || seg.locked) return;
    const pendingSig = seg.items.find((i) => i.type === "Signature" && !i.signed);
    if (pendingSig) {
      openSignatureModal(appraisal, block, seg, pendingSig);
      return;
    }
    seg.locked = true;
    showToast(`Signed off "${cleanSegTitle}"`);
    renderWorkbench();
  });

  // Bind row selection + two-way hover/focus sync with Evidence Graph
  canvas.querySelectorAll("[data-select-item]").forEach((row) => {
    const itemId = row.dataset.selectItem;
    if (state.selectedEvidence?.supportedItemIds?.includes(itemId)) {
      row.classList.add("eg-supported-row");
    }
    row.addEventListener("mouseenter", () => {
      highlightEvidenceGraphItem(itemId, { pan: true });
    });
    row.addEventListener("mouseleave", () => {
      highlightEvidenceGraphItem(null);
    });
    row.addEventListener("focusin", () => {
      highlightEvidenceGraphItem(itemId, { pan: true });
    });
    row.addEventListener("focusout", (e) => {
      if (!row.contains(e.relatedTarget)) {
        highlightEvidenceGraphItem(null);
      }
    });
    row.addEventListener("click", (e) => {
      if (e.target.closest("button, input, textarea, img, [data-source-jump]")) return;
      state.selectedItemId = itemId;
      state.selectedEvidence = null;
      syncChecklistSupportedHighlights();
      setEvidenceGraphSelectedItem(state.selectedItemId);
      renderInspector(appraisal, evaluateAppraisal(appraisal));
    });
  });

  // Bind clickable source evidence pills (jump straight to transcript turn or open site photo)
  canvas.querySelectorAll("[data-source-jump]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const kind = el.dataset.sourceJump;
      if (kind === "transcript") {
        state.highlightTranscriptTime = el.dataset.jumpTime || null;
        state.centerMode = "transcript";
        renderWorkbench();
        requestAnimationFrame(() => {
          const hit = $("wb-canvas")?.querySelector(".tr-row.is-highlighted");
          hit?.scrollIntoView({ behavior: "smooth", block: "center" });
        });
      } else if (kind === "photo") {
        const url = el.dataset.jumpPhotoUrl || "";
        if (url) {
          openPhotoModal({
            url,
            title: el.dataset.jumpPhotoTitle || "Site Photo Evidence",
            note: el.dataset.jumpPhotoNote || "",
            ocr: el.dataset.jumpPhotoOcr || "",
            tags: el.dataset.jumpPhotoTags ? el.dataset.jumpPhotoTags.split("|").filter(Boolean) : [],
          });
        } else {
          state.centerMode = "photos";
          renderWorkbench();
        }
      }
    });
  });

  // Bind Radio & Checkbox selections (triggers live Task 4 rules + Task 3 cross-block sync!)
  canvas.querySelectorAll("[data-opt-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (seg.locked) return;
      const itemId = btn.dataset.optItem;
      const optVal = btn.dataset.optVal;
      const item = seg.items.find((i) => i.id === itemId);
      if (!item || item.na) return;

      state.selectedItemId = item.id;

      if (item.type === "Radio") {
        item.value = optVal;
      } else if (item.type === "Checkbox") {
        const curr = Array.isArray(item.value) ? [...item.value] : [];
        const idx = curr.indexOf(optVal);
        if (idx >= 0) curr.splice(idx, 1);
        else curr.push(optVal);
        item.value = curr;
      }
      item.source = "Consultant Verified";
      item.confidence = 100;

      const synced = propagateCrossBlock(appraisal, item, item.value);
      if (synced > 0) {
        showToast(`Synced "${item.title}" across ${synced + 1} blocks`);
      } else {
        // Check if toggling changed visibility of any conditional item
        const dependents = seg.items.filter((x) => x.conditionalAction?.itemId === item.id);
        if (dependents.length > 0) {
          const shown = isItemVisible(appraisal, dependents[0]);
          showToast(`Task 4 Rule: "${dependents[0].title}" ${shown ? "revealed" : "hidden"}`);
        }
      }
      renderWorkbench();
    });
  });

  // Bind Freetext edits (with cross-block sync on blur/change)
  canvas.querySelectorAll("[data-freetext-item]").forEach((el) => {
    el.addEventListener("focus", () => {
      state.selectedItemId = el.dataset.freetextItem;
      state.selectedEvidence = null;
      syncChecklistSupportedHighlights();
      setEvidenceGraphSelectedItem(state.selectedItemId);
      highlightEvidenceGraphItem(state.selectedItemId, { pan: true });
      renderInspector(appraisal, evaluateAppraisal(appraisal));
    });
    el.addEventListener("change", () => {
      if (seg.locked) return;
      const item = seg.items.find((i) => i.id === el.dataset.freetextItem);
      if (!item) return;
      item.value = el.value;
      item.source = "Consultant Edited";
      item.confidence = 100;
      const synced = propagateCrossBlock(appraisal, item, item.value);
      if (synced > 0) {
        showToast(`Synced "${item.title}" across ${synced + 1} blocks`);
      }
      renderWorkbench();
    });
  });

  // Bind Mark N/A toggle (loops back to Task 4 completion engine)
  canvas.querySelectorAll("[data-na-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (seg.locked) return;
      const item = seg.items.find((i) => i.id === btn.dataset.naItem);
      if (!item) return;
      item.na = !item.na;
      state.selectedItemId = item.id;
      if (item.conflict && item.na) item.conflict.resolved = true;
      propagateCrossBlock(appraisal, item, item.value);
      showToast(item.na ? `Marked "${item.title}" as N/A` : `Restored "${item.title}"`);
      renderWorkbench();
    });
  });

  // Bind Conflict Resolution
  canvas.querySelectorAll("[data-resolve-conflict]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = seg.items.find((i) => i.id === btn.dataset.resolveConflict);
      if (!item || !item.conflict) return;
      const acceptVal = btn.dataset.acceptValue;
      if (acceptVal && item.type === "Radio") {
        item.value = acceptVal;
      }
      item.conflict.resolved = true;
      item.source = "Conflict Resolved";
      item.confidence = 100;
      state.selectedItemId = item.id;
      showToast("Speech ↔ Photo conflict resolved");
      renderWorkbench();
    });
  });

  // Bind Photo Retake Simulation (replaces bad QA photo with sharp photo & propagates)
  canvas.querySelectorAll("[data-retake-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = seg.items.find((i) => i.id === btn.dataset.retakeItem);
      if (!item) return;
      const replacement = RETAKE_REPLACEMENTS[item.retakePoolKey || "1.8.0"] || RETAKE_REPLACEMENTS["1.8.0"];
      item.photos = [{ id: `retake-${Date.now()}`, ...replacement }];
      item.source = "Retake Verified · OCR";
      item.confidence = 99;
      state.selectedItemId = item.id;
      const synced = propagateCrossBlock(appraisal, item, null, item.photos);
      showToast(
        synced > 0
          ? `Sharp retake uploaded & synced across ${synced + 1} blocks`
          : "Sharp retake uploaded — QA passed"
      );
      renderWorkbench();
    });
  });

  // Bind Missing Slot Demo Upload
  canvas.querySelectorAll("[data-upload-slot]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = seg.items.find((i) => i.id === btn.dataset.uploadSlot);
      if (!item) return;
      const isSolarThermal =
        item.id === "4a8e978c-35ba-49ef-b311-dc0b423a03d7" ||
        String(item.title || "").toLowerCase().includes("solar thermal");
      const photo = isSolarThermal
        ? {
            id: `up-${Date.now()}`,
            url: "/assets/photos/Gemini_Generated_Image_7y7qae7y7qae7y7q.jpeg",
            title: "Solar Thermal Collectors (Uploaded)",
            qa: "pass",
            qaNote: "Clear exterior roof view verified",
            ocr: "",
            tags: ["Solar Thermal", "QA Pass"],
          }
        : item.crossBlockKey === "poa_photo"
          ? {
              id: `up-${Date.now()}`,
              url: "/assets/photos/Gemini_Generated_Image_dick59dick59dick.jpeg",
              title: "Signed Power of Attorney Scan (IBAN/BIC Verified)",
              qa: "pass",
              qaNote: "Customer IBAN, BIC & signature legible",
              ocr: "POA · IBAN DE89 3704 0044 ••••",
              tags: ["POA Verified", "IBAN/BIC OK"],
            }
          : {
              id: `up-${Date.now()}`,
              url: "/assets/photos/Gemini_Generated_Image_xue694xue694xue6.jpeg",
              title: "Boiler Nameplate Close-Up (Uploaded)",
              qa: "pass",
              qaNote: "Typenschild legible: Vaillant VKS 24/6-2 E (2004)",
              ocr: "Vaillant · 24 kW · Bj. 2004",
              tags: ["OCR Verified", "Typenschild"],
            };
      item.photos = [...(item.photos || []), photo];
      item.source = "Consultant Upload · QA Pass";
      item.confidence = 100;
      state.selectedItemId = item.id;
      const synced = propagateCrossBlock(appraisal, item, null, item.photos);
      showToast(
        synced > 0
          ? `Attachment uploaded & synced across ${synced + 1} blocks`
          : "Attachment uploaded to checklist slot"
      );
      renderWorkbench();
    });
  });

  // Bind Photo Lightbox Zoom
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

  // Bind On-Device Signature Capture
  canvas.querySelectorAll("[data-open-sig]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = seg.items.find((i) => i.id === btn.dataset.openSig);
      if (!item) return;
      openSignatureModal(appraisal, block, seg, item);
    });
  });
}

function renderChecklistItem(appraisal, block, seg, se, item) {
  // Official Reonic Display-Only Items (Title & Description)
  if (item.type === "Title") {
    return `<div class="segment-heading">${esc(item.title)}</div>`;
  }
  if (item.type === "Description") {
    return `
      <div class="item item-description-row">
        ${item.title ? `<strong>${esc(item.title)}</strong>` : ""}
        <span>${esc(item.description || "")}</span>
      </div>
    `;
  }

  // Strict Signature Boundary Card
  if (item.type === "Signature") {
    const canSignNow = se.canSign && !item.signed;
    const roleLabel = item.signingPersonType === "Customer" ? "Customer" : "Consultant";
    const blockHint = !se.canSign && !item.signed
      ? `<div class="sig-block-hint">Complete all required fields &amp; resolve ${se.conflicts + se.retakes + se.gaps} flag(s) before signing.</div>`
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
  const hasConflict = Boolean(item.conflict && !item.conflict.resolved);
  const hasRetake = !item.na && hasPhotoFail(item);
  const hasGap = item.required && !isItemFilled(item) && !hasRetake;

  const rowClasses = [
    "item",
    isSelected ? "selected" : "",
    item.na ? "is-na" : "",
    seg.locked ? "is-locked-field" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const hasLowConf = item.confidence != null && item.confidence < 70;
  let issuePillHtml = "";
  if (hasConflict) {
    issuePillHtml = `<span class="badge-review">Conflict</span>`;
  } else if (hasRetake) {
    issuePillHtml = `<span class="badge-review">Retake</span>`;
  } else if (hasGap) {
    issuePillHtml = `<span class="badge-review">Missing</span>`;
  } else if (hasLowConf) {
    issuePillHtml = `<span class="badge-review">Needs Review</span>`;
  }

  const syncInfo = item.crossBlockKey ? CROSS_BLOCK_REGISTRY[item.crossBlockKey] : null;
  const displayTitle = getDisplayItemTitle(item);
  const titleTooltip = displayTitle !== item.title ? ` title="${esc(item.title)}"` : "";

  const rawDesc = String(item.description || "").trim();
  const isRedundantDesc =
    !rawDesc ||
    rawDesc.toLowerCase() === String(item.title || "").trim().toLowerCase() ||
    rawDesc.toLowerCase() === displayTitle.toLowerCase();
  const descHtml = !isRedundantDesc ? `<div class="item-desc">${esc(rawDesc)}</div>` : "";

  let bodyHtml = "";

  if (item.type === "Radio" || item.type === "Checkbox") {
    const isCheck = item.type === "Checkbox";
    bodyHtml = `
      <div class="item-body option-grid">
        ${item.options
          .map((opt) => {
            const active = isCheck
              ? Array.isArray(item.value) && item.value.includes(opt)
              : item.value === opt;
            return `
              <button
                type="button"
                class="opt-btn ${active ? "selected" : ""}"
                data-opt-item="${esc(item.id)}"
                data-opt-val="${esc(opt)}"
                ${seg.locked || item.na ? "disabled" : ""}
              >
                <span class="opt-dot ${isCheck ? "square" : ""}"></span>
                <span>${esc(opt)}</span>
              </button>
            `;
          })
          .join("")}
      </div>
    `;
  } else if (item.type === "Freetext") {
    bodyHtml = `
      <div class="item-body">
        <textarea
          class="freetext-input"
          rows="1"
          data-freetext-item="${esc(item.id)}"
          placeholder="Enter value…"
          ${seg.locked || item.na ? "disabled" : ""}
        >${esc(item.value || "")}</textarea>
      </div>
    `;
  } else if (item.type === "Image") {
    const photos = item.photos || [];
    if (photos.length > 0) {
      bodyHtml = `
        <div class="item-body photo-strip">
          ${photos
            .map((ph) => {
              const hoverLabel = [ph.title, ph.qaNote].filter(Boolean).join(" — ");
              return `
                <button
                  type="button"
                  class="photo-strip-thumb ${ph.qa === "fail" ? "qa-fail" : ""}"
                  title="${esc(hoverLabel || "View photo")}"
                  data-zoom-photo="${esc(ph.url)}"
                  data-zoom-title="${esc(ph.title)}"
                  data-zoom-note="${esc(ph.qaNote || "")}"
                  data-zoom-ocr="${esc(ph.ocr || "")}"
                  data-zoom-tags="${esc((ph.tags || []).join("|"))}"
                >
                  <img src="${esc(ph.url)}" alt="${esc(ph.title)}" loading="lazy" />
                  ${ph.qa === "fail" ? `<span class="photo-strip-flag">QA fail</span>` : ""}
                </button>
              `;
            })
            .join("")}
          ${
            !seg.locked && !item.na
              ? `<button type="button" class="btn-sm" data-upload-slot="${esc(item.id)}">+ Add photo</button>`
              : ""
          }
        </div>
      `;
    } else {
      const rawHint = String(item.gapPrompt || "").trim();
      const firstSentence = rawHint ? rawHint.split(/\.\s+/)[0].replace(/\.$/, "") : "";
      const isGenericHint =
        !firstSentence || firstSentence.toLowerCase().startsWith("no field photo matched");
      const emptyLabel = isGenericHint ? "No photo yet" : `No photo yet · ${firstSentence}`;
      bodyHtml = `
        <div class="item-body photo-empty">
          <span>${esc(emptyLabel)}</span>
          ${
            !seg.locked && !item.na
              ? `<button type="button" class="btn-sm" data-upload-slot="${esc(item.id)}">+ Add photo</button>`
              : ""
          }
        </div>
      `;
    }
  }

  // Inline Task 5 Alert Callouts
  let alertHtml = "";
  if (hasConflict) {
    const rawSpoken = String(item.conflict.spokenClaim || "").trim();
    const spokenMatch = rawSpoken.match(/^([^:(]+?)(?:\s*\(([^)]+)\))?\s*:\s*(.+)$/);
    const spokenTime = spokenMatch?.[2]?.trim() || item.evidence?.timestamp || "";
    const spokenMeta = spokenTime ? `Transcript · ${spokenTime}` : "Transcript";
    const spokenText = spokenMatch ? spokenMatch[3].trim() : rawSpoken;

    const rawPhoto = String(item.conflict.photoReality || "").trim();
    const photoMatch = rawPhoto.match(/^([^:(]+?)(?:\s*\(([^)]+)\))?\s*:\s*(.+)$/);
    const photoCode = photoMatch?.[2]?.trim() || "";
    const photoText = photoMatch ? photoMatch[3].trim() : rawPhoto;

    // Resolve matching site photo across item.photos, all slotted appraisal photos, and raw phone photos
    const allAppraisalPhotos = [
      ...(Array.isArray(item.photos) ? item.photos : []),
      ...(appraisal.blocks || [])
        .flatMap((b) => b.segments || [])
        .flatMap((s) => s.items || [])
        .flatMap((it) => (Array.isArray(it.photos) ? it.photos : [])),
      ...(Array.isArray(appraisal.rawPhonePhotos) ? appraisal.rawPhonePhotos : []),
    ];
    const matchedPhoto =
      allAppraisalPhotos.find(
        (p) =>
          (photoCode && String(p.url || "").toLowerCase().includes(photoCode.toLowerCase())) ||
          (item.evidence?.photoId && p.id === item.evidence.photoId) ||
          (item.evidence?.photoTitle && p.title === item.evidence.photoTitle)
      ) || null;

    const conflictThumbUrl = item.evidence?.photoUrl || matchedPhoto?.url || "";
    const conflictThumbTitle =
      item.evidence?.photoTitle || matchedPhoto?.title || (photoCode ? `Photo ${photoCode}` : "Site photo");
    const conflictThumbTags = Array.isArray(matchedPhoto?.tags) ? matchedPhoto.tags : [];

    // Structured component chips (strip any Decision-1 / calibrated / confidence labels)
    const isHiddenMetaLabel = (s) =>
      /\b(decision-?1|calibrat\w*|confiden\w*|gemini-decision)\b/i.test(String(s || ""));

    const rawChips =
      Array.isArray(item.conflict.photoChips) && item.conflict.photoChips.length > 0
        ? item.conflict.photoChips
        : conflictThumbTags.length > 0
          ? conflictThumbTags.slice(0, 4)
          : [];
    const chips = rawChips.filter((c) => !isHiddenMetaLabel(c));

    const rawPhotoMeta =
      item.conflict.photoMeta && !isHiddenMetaLabel(item.conflict.photoMeta)
        ? item.conflict.photoMeta
        : photoCode
          ? `Photo ${photoCode}`
          : conflictThumbTitle;
    const photoMeta = isHiddenMetaLabel(rawPhotoMeta) ? "" : rawPhotoMeta;

    const aiReason =
      item.conflict.aiReason ||
      photoText ||
      "Visual evidence from the on-site photo contradicts the spoken estimate.";

    const recVal = String(item.conflict.recommendedValue || "").trim();
    const primaryLabel = recVal && recVal.length <= 24 ? `Use photo (${recVal})` : "Use photo";

    alertHtml = `
      <div class="conflict-box">
        <div class="conflict-head">
          ${lucideIcon("alert-triangle", 16)}
          <span>Transcript and photo disagree</span>
        </div>

        <div class="conflict-grid">
          <div class="side">
            <div class="side-label">${lucideIcon("mic", 13)}<span>Homeowner said</span></div>
            <div class="side-text">${esc(spokenText)}</div>
            <div class="side-meta">${esc(spokenMeta)}</div>
          </div>

          <span class="vs">VS</span>

          <div class="side">
            <div class="side-label">${lucideIcon("camera", 13)}<span>Photo shows</span></div>
            ${
              conflictThumbUrl
                ? `<img src="${esc(conflictThumbUrl)}" alt="${esc(conflictThumbTitle)}" data-zoom-photo="${esc(conflictThumbUrl)}" data-zoom-title="${esc(conflictThumbTitle)}" data-zoom-note="${esc(photoText)}" data-zoom-tags="${esc(chips.join("|"))}" title="Click to enlarge photo" />`
                : ""
            }
            ${
              chips.length > 0
                ? `<div class="side-chips">${chips.map((c) => `<span class="chip">${esc(c)}</span>`).join("")}</div>`
                : `<div class="side-text">${esc(photoText)}</div>`
            }
            ${photoMeta ? `<div class="side-meta">${esc(photoMeta)}</div>` : ""}
          </div>
        </div>

        <div class="recommendation">
          ${lucideIcon("sparkles", 15)}
          <div><strong>Trust the photo.</strong> ${esc(aiReason)}</div>
        </div>

        ${
          !seg.locked
            ? `
              <div class="actions">
                <button type="button" class="btn-primary" data-resolve-conflict="${esc(item.id)}" data-accept-value="${esc(recVal)}">
                  ${esc(primaryLabel)}
                </button>
                <button type="button" class="btn-secondary" data-resolve-conflict="${esc(item.id)}"${
                  item.conflict.alternateValue && item.value === recVal
                    ? ` data-accept-value="${esc(item.conflict.alternateValue)}"`
                    : ""
                }>
                  Keep homeowner answer
                </button>
              </div>
            `
            : ""
        }
      </div>
    `;
  } else if (hasRetake) {
    alertHtml = `
      <div class="inline-alert retake">
        <div><strong>📷 Task 2 Photo QA Alert:</strong> Photo cannot be submitted to the grid operator due to glare/blur/obstruction.</div>
        ${
          !seg.locked
            ? `
              <div class="inline-alert-actions">
                <button type="button" class="mini-btn solid" data-retake-item="${esc(item.id)}">
                  Replace with Sharp Retake Photo
                </button>
              </div>
            `
            : ""
        }
      </div>
    `;
  }

  const isFilled = isItemFilled(item);
  const statusHtml = hasConflict
    ? `<span class="status conflict" title="Transcript and photo disagree">!</span>`
    : hasRetake
      ? `<span class="status missing" title="Photo retake required">!</span>`
      : hasGap
        ? `<span class="status missing" title="Missing required field">!</span>`
        : isFilled
          ? `<span class="status filled" title="Completed">${lucideIcon("check", 11)}</span>`
          : `<span class="status empty" title="Optional — not filled"></span>`;

  // Build clickable evidence source pill ("Transcript · 12:04" or "from photo")
  const buildSourcePill = () => {
    const srcText = String(item.source || "").trim();
    if (!isFilled && !hasConflict && !hasRetake && !item.evidence) return "";
    if (/unfilled|missing|optional slot/i.test(srcText) && !item.evidence && !(item.photos && item.photos.length > 0)) {
      return "";
    }

    // Check direct photo evidence or photo slot
    const directPhoto = (Array.isArray(item.photos) && item.photos[0]) || null;
    const isPhotoSource =
      item.type === "Image" ||
      (/photo|visual|vision|ocr/i.test(srcText) && !/transcript|speech/i.test(srcText));

    // Resolve timestamp from item.evidence or a matching cross-block sibling
    let evTime = item.evidence?.timestamp || "";
    let evPhoto = directPhoto;
    if (!evTime && !evPhoto && item.crossBlockKey) {
      for (const b of appraisal.blocks || []) {
        for (const s of b.segments || []) {
          for (const sib of s.items || []) {
            if (sib.crossBlockKey !== item.crossBlockKey || sib.id === item.id) continue;
            if (!evTime && sib.evidence?.timestamp) evTime = sib.evidence.timestamp;
            if (!evPhoto && Array.isArray(sib.photos) && sib.photos[0]) evPhoto = sib.photos[0];
          }
        }
      }
    }

    if (isPhotoSource && (evPhoto || item.evidence?.photoUrl || /photo|visual|vision|ocr/i.test(srcText))) {
      const pUrl = evPhoto?.url || item.evidence?.photoUrl || "";
      const pTitle = evPhoto?.title || item.evidence?.photoTitle || displayTitle;
      const pNote = evPhoto?.qaNote || item.evidence?.visualInference || "";
      const pOcr = evPhoto?.ocr || "";
      const pTags = Array.isArray(evPhoto?.tags) ? evPhoto.tags.join("|") : "";
      const label = /ocr/i.test(srcText) ? "from photo · OCR" : "from photo";
      return `<button type="button" class="source" data-source-jump="photo" data-jump-photo-url="${esc(pUrl)}" data-jump-photo-title="${esc(pTitle)}" data-jump-photo-note="${esc(pNote)}" data-jump-photo-ocr="${esc(pOcr)}" data-jump-photo-tags="${esc(pTags)}" title="Click to inspect site photo evidence">${lucideIcon("camera", 12)}<span>${esc(label)}</span></button>`;
    }

    if (evTime || item.evidence?.quote || /transcript|speech|nlp|cross-block/i.test(srcText)) {
      // Fallback: match timestamp from appraisal.transcript if evidence quote exists without explicit timestamp
      if (!evTime && item.evidence?.quote && Array.isArray(appraisal.transcript)) {
        const needle = String(item.evidence.quote).toLowerCase().slice(0, 28);
        const matchTurn = appraisal.transcript.find((t) => String(t.text || "").toLowerCase().includes(needle));
        if (matchTurn?.time) evTime = matchTurn.time;
      }
      const label = evTime ? `from transcript · ${evTime}` : "from transcript";
      return `<button type="button" class="source" data-source-jump="transcript" data-jump-time="${esc(evTime)}" title="Click to jump to transcript passage">${lucideIcon("mic", 12)}<span>${esc(label)}</span></button>`;
    }

    if (/manual/i.test(srcText)) {
      return `<span class="source">Manual edit</span>`;
    }
    return "";
  };

  const sourcePillHtml = buildSourcePill();
  const rightMetaHtml = `${sourcePillHtml}${issuePillHtml}`;

  return `
    <div class="${rowClasses}" data-select-item="${esc(item.id)}">
      ${statusHtml}
      <div class="item-content">
        <div class="item-head">
          <div class="item-title"${titleTooltip}>
            ${esc(displayTitle)}${!item.required ? `<span class="optional">Optional</span>` : ""}${syncInfo ? `<span class="sync-badge" title="Propagated automatically across ${syncInfo.blocks.length} blocks">⇄ Synced (${syncInfo.blocks.length} blocks)</span>` : ""}${item.conditionalAction ? `<span class="cond-badge" title="${esc(item.conditionalAction.ruleLabel)}">Conditional</span>` : ""}
          </div>
          ${rightMetaHtml ? `<div class="item-head-right">${rightMetaHtml}</div>` : ""}
        </div>
        ${descHtml}
        ${bodyHtml}
        ${alertHtml}
      </div>
    </div>
  `;
}

// =========================================================================
// CLIENT DEVICE PREVIEW (TOP <= 3 SUGGESTIONS: BEFORE/AFTER SLIDER + CAD SVG)
// =========================================================================
function collectAppraisalClientPhotos(appraisal) {
  const out = [];
  const seen = new Set();
  const push = (url, label) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    out.push({ url, label: label || "Client Site Photo" });
  };
  for (const p of appraisal.rawPhonePhotos || []) {
    push(p.url, p.title || "Phone Field Photo");
  }
  for (const b of appraisal.blocks || []) {
    for (const s of b.segments || []) {
      for (const it of s.items || []) {
        if (it.type === "Image" && Array.isArray(it.photos)) {
          for (const p of it.photos) push(p.url, p.title || it.title);
        }
      }
    }
  }
  return out;
}

async function ensurePlacementSuggestions(appraisal, { force = false, forceDeviceType = "" } = {}) {
  if (!appraisal) return;
  const clientPhotos = collectAppraisalClientPhotos(appraisal);

  // STRICT REAL-PHOTO GATE: If no real site photo exists, do NOT create a client device preview!
  if (clientPhotos.length === 0) {
    state.suggestionsByAppraisal[appraisal.id] = {
      loading: false,
      error: null,
      data: { ok: true, hasSitePhotos: false, groups: [], availableRoles: [] },
      activeGroupIdx: 0,
      activeModelIdx: 0,
      compareAll: false,
      chosenModelByGroup: {},
      renderingKey: null,
      customPhotoByGroup: {},
      customRenders: {},
      cadModeByModel: {},
    };
    if (state.activeAppraisalId === appraisal.id) {
      if (state.centerMode === "suggestions") state.centerMode = "segment";
      renderWorkbench();
    }
    return;
  }

  const existing = state.suggestionsByAppraisal[appraisal.id];
  if (existing && !force && !forceDeviceType && (existing.loading || existing.data)) {
    return;
  }

  const prev = existing || {};
  state.suggestionsByAppraisal[appraisal.id] = {
    loading: true,
    error: null,
    data: prev.data || null,
    activeGroupIdx: prev.activeGroupIdx || 0,
    activeModelIdx: prev.activeModelIdx || 0,
    compareAll: Boolean(prev.compareAll),
    chosenModelByGroup: prev.chosenModelByGroup || {},
    renderingKey: null,
    customPhotoByGroup: prev.customPhotoByGroup || {},
    customRenders: prev.customRenders || {},
    cadModeByModel: prev.cadModeByModel || {},
  };

  if (state.activeAppraisalId === appraisal.id) {
    renderSidebar(appraisal, evaluateAppraisal(appraisal));
    if (state.centerMode === "suggestions") renderClientSuggestionsView(appraisal);
  }

  try {
    const res = await fetch("/api/placement/suggest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        appraisalId: appraisal.id,
        customer: appraisal.customer,
        address: appraisal.address,
        scope: appraisal.scope || [],
        task: appraisal.scopeSummary || "",
        transcript: appraisal.transcript || [],
        photos: clientPhotos.map((p) => ({ url: p.url, title: p.label })),
        forceDeviceType,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Could not load suggestions (HTTP ${res.status})`);
    }
    const cur = state.suggestionsByAppraisal[appraisal.id];
    if (!cur) return;

    if (forceDeviceType && cur.data?.groups?.length) {
      // Append or focus the manually requested device type group
      const newGroup = data.groups?.[0];
      if (newGroup) {
        const existingIdx = cur.data.groups.findIndex((g) => g.deviceType === newGroup.deviceType);
        if (existingIdx >= 0) {
          cur.data.groups[existingIdx] = newGroup;
          cur.activeGroupIdx = existingIdx;
        } else {
          cur.data.groups.push(newGroup);
          cur.activeGroupIdx = cur.data.groups.length - 1;
        }
        cur.activeModelIdx = 0;
      }
      cur.loading = false;
      cur.error = null;
    } else {
      cur.loading = false;
      cur.error = null;
      cur.data = data;
      cur.activeGroupIdx = 0;
      cur.activeModelIdx = 0;
    }
  } catch (err) {
    const cur = state.suggestionsByAppraisal[appraisal.id];
    if (cur) {
      cur.loading = false;
      cur.error = err?.message || "Failed to load suggestions";
    }
  }

  if (state.activeAppraisalId === appraisal.id) {
    renderWorkbench();
  }
}

async function triggerNanoBananaRender(appraisal, group, suggestion, sourcePhotoUrl = "") {
  const sugState = state.suggestionsByAppraisal[appraisal.id];
  if (!sugState) return;
  const key = `${group.siteId}::${suggestion.modelId}::${sourcePhotoUrl || "default"}`;
  if (sugState.renderingKey === key) return;

  sugState.renderingKey = key;
  renderClientSuggestionsView(appraisal);
  showToast(`Rendering ${suggestion.manufacturer} ${suggestion.model} with Nano Banana 2.1…`);

  try {
    const res = await fetch("/api/placement/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        siteId: group.siteId,
        modelId: suggestion.modelId,
        sourcePhotoUrl: sourcePhotoUrl || "",
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Render failed (HTTP ${res.status})`);
    }
    if (sourcePhotoUrl) {
      sugState.customRenders[`${suggestion.modelId}::${sourcePhotoUrl}`] = data.renderUrl;
    } else {
      suggestion.placedRenderUrl = data.renderUrl;
      suggestion.afterImageUrl = data.renderUrl;
      suggestion.hasPlacedRender = true;
    }
    showToast(`Photorealistic preview ready for ${suggestion.manufacturer} ${suggestion.model}!`);
  } catch (err) {
    showToast(err?.message || "Nano Banana render failed");
  } finally {
    sugState.renderingKey = null;
    if (state.activeAppraisalId === appraisal.id && state.centerMode === "suggestions") {
      renderClientSuggestionsView(appraisal);
    }
  }
}

function bindBeforeAfterSliders(container) {
  container.querySelectorAll("[data-ba-compare]").forEach((wrap) => {
    const range = wrap.querySelector(".ba-range");
    const afterImg = wrap.querySelector(".ba-after");
    const divider = wrap.querySelector(".ba-divider");
    const handle = wrap.querySelector(".ba-handle");
    if (!range || !afterImg || !divider || !handle) return;

    const update = (val) => {
      const pct = Math.max(0, Math.min(100, Number(val)));
      afterImg.style.clipPath = `inset(0 0 0 ${pct}%)`;
      divider.style.left = `${pct}%`;
      handle.style.left = `${pct}%`;
    };
    update(range.value || 50);
    range.addEventListener("input", () => update(range.value));
  });
}

function renderSingleSuggestionShowcase(appraisal, sugState, group, sug, clientPhotos) {
  const chosenId = sugState.chosenModelByGroup[group.deviceType];
  const isChosen = chosenId === sug.modelId;
  const selectedPhotoUrl = sugState.customPhotoByGroup[group.deviceType] || sug.beforeImageUrl || clientPhotos[0]?.url || "";

  const customRenderUrl = sugState.customRenders[`${sug.modelId}::${selectedPhotoUrl}`] || null;
  const defaultMatchesSelected = selectedPhotoUrl === sug.beforeImageUrl;
  const afterUrl = customRenderUrl || (defaultMatchesSelected ? sug.placedRenderUrl : null);
  const hasRealAfter = Boolean(afterUrl);
  const beforeUrl = selectedPhotoUrl;

  const renderKey = `${group.siteId}::${sug.modelId}::${selectedPhotoUrl}`;
  const isRendering = sugState.renderingKey === renderKey;

  const cadImgUrl = sug.cadSvgUrl || sug.technicalDrawingUrl || "";

  const photoOptionsHtml = clientPhotos
    .map(
      (cp, idx) =>
        `<option value="${esc(cp.url)}" ${selectedPhotoUrl === cp.url ? "selected" : ""}>Client Photo ${idx + 1}: ${esc(cp.label.slice(0, 34))}</option>`
    )
    .join("");

  const prosHtml = (sug.pros || []).map((p) => `<li>${esc(p)}</li>`).join("");
  const consHtml = (sug.cons || []).map((c) => `<li>${esc(c)}</li>`).join("");

  const beforeAfterBlockHtml = hasRealAfter
    ? `
      <div class="ba-compare" data-ba-compare>
        <img src="${esc(beforeUrl)}" alt="Before installation (client photo)" />
        <img src="${esc(afterUrl)}" alt="After installing ${esc(sug.manufacturer)} ${esc(sug.model)}" class="ba-after" />
        <div class="ba-divider"></div>
        <div class="ba-handle">⇆</div>
        <span class="ba-pill ba-pill-left">Before</span>
        <span class="ba-pill ba-pill-right">After · ${esc(sug.manufacturer)} ${esc(sug.model)}</span>
        <input type="range" min="0" max="100" value="50" class="ba-range" aria-label="Before and after comparison slider" />
      </div>
    `
    : `
      <div class="ba-compare">
        <img src="${esc(beforeUrl)}" alt="Client site photo" />
        ${
          isRendering
            ? `
              <div class="ba-loading-bar" role="status" aria-label="Rendering preview"></div>
              <div class="ba-loading-corner" aria-hidden="true"><span class="ba-loading-spinner"></span></div>
            `
            : `
              <div class="ba-unrendered-corner">
                <button type="button" class="showcase-dl-btn" data-nano-render="${esc(sug.modelId)}">
                  Render ${esc(sug.manufacturer)} preview
                </button>
              </div>
            `
        }
      </div>
    `;

  const displayModelTitle = String(sug.model || "").toLowerCase().startsWith(String(sug.manufacturer || "").toLowerCase())
    ? sug.model
    : `${sug.manufacturer} ${sug.model}`.trim();

  const cadDownloadName = `${String(sug.modelId || "cad-drawing").replace(/[^a-z0-9_-]+/gi, "-")}.svg`;

  return `
    <section class="client-showcase-card" data-showcase-model="${esc(sug.modelId)}">
      <div class="client-showcase-head">
        <div class="client-showcase-title">
          <h3>Option #${sug.rank} · ${esc(displayModelTitle)}</h3>
        </div>
      </div>

      <div class="client-showcase-grid">
        <!-- LEFT: BEFORE / AFTER CLIENT VISUALIZATION (REAL CLIENT PHOTO ONLY) -->
        <div class="showcase-pane">
          <div class="showcase-pane-bar">
            <span>Before / After</span>
            ${
              clientPhotos.length > 1
                ? `<div class="showcase-pane-controls"><select class="showcase-photo-select" data-photo-select="${esc(group.deviceType)}" title="Select which real client photo to preview">${photoOptionsHtml}</select></div>`
                : ""
            }
          </div>

          ${beforeAfterBlockHtml}
        </div>

        <!-- RIGHT: TOP-DOWN METRIC CAD DRAWING -->
        <div class="showcase-pane cad-pane">
          <div class="showcase-pane-bar">
            <span>Top-Down CAD Drawing</span>
            ${
              cadImgUrl
                ? `<a class="showcase-dl-btn" href="${esc(cadImgUrl)}" download="${esc(cadDownloadName)}" target="_blank" rel="noopener">Download SVG</a>`
                : ""
            }
          </div>

          <div class="cad-stage">
            <img
              src="${esc(cadImgUrl)}"
              alt="Top-down CAD plan for ${esc(sug.manufacturer)} ${esc(sug.model)}"
              data-zoom-cad="${esc(cadImgUrl)}"
              data-zoom-cad-title="${esc(`${sug.manufacturer} ${sug.model} — Top-Down CAD Plan`)}"
            />
          </div>
        </div>
      </div>

      ${
        prosHtml || consHtml
          ? `
            <div class="suggest-pros-cons">
              <div class="suggest-pc-box pros">
                <div class="suggest-pc-head">Pros</div>
                <ul class="suggest-pc-list">${prosHtml}</ul>
              </div>
              <div class="suggest-pc-box cons">
                <div class="suggest-pc-head">Cons</div>
                <ul class="suggest-pc-list">${consHtml}</ul>
              </div>
            </div>
          `
          : ""
      }
    </section>
  `;
}

function renderClientSuggestionsView(appraisal) {
  const canvas = $("wb-canvas");
  const sugState = state.suggestionsByAppraisal[appraisal.id];

  if (!sugState || sugState.loading) {
    canvas.innerHTML = `
      <div class="canvas-header-card">
        <div>
          <span class="block-tag-pill" style="background:var(--reonic-blue-soft);color:var(--reonic-deep)">Client Presentation Mode</span>
          <h2 class="canvas-title">Analyzing Homeowner Request &amp; Building Top 3 Suggestions…</h2>
          <p class="canvas-sub">Checking which device types were mentioned without a specific model, matching CAD drawings and Before/After visualizations.</p>
        </div>
      </div>
    `;
    if (!sugState) ensurePlacementSuggestions(appraisal);
    return;
  }

  if (sugState.error) {
    canvas.innerHTML = `
      <div class="canvas-header-card">
        <div>
          <h2 class="canvas-title">Client Device Preview</h2>
          <p class="canvas-sub" style="color:var(--red)">${esc(sugState.error)}</p>
        </div>
        <button type="button" class="btn-primary" id="btn-retry-suggestions">Retry</button>
      </div>
    `;
    $("btn-retry-suggestions")?.addEventListener("click", () => ensurePlacementSuggestions(appraisal, { force: true }));
    return;
  }

  const data = sugState.data || {};
  const groups = Array.isArray(data.groups) ? data.groups : [];
  const availableRoles = Array.isArray(data.availableRoles) ? data.availableRoles : [];

  if (groups.length === 0) {
    canvas.innerHTML = `
      <div class="canvas-header-card">
        <div>
          <span class="block-tag-pill" style="background:var(--reonic-blue-soft);color:var(--reonic-deep)">Client Device Preview</span>
          <h2 class="canvas-title">Choose a Device Type to Preview</h2>
          <p class="canvas-sub">No unspecified device type was detected in the transcript yet. Pick a device category below to show the homeowner up to 3 visual options with CAD drawings and Before/After previews.</p>
        </div>
      </div>
      <div class="suggest-role-tabs">
        ${availableRoles
          .map(
            (r) =>
              `<button type="button" class="suggest-role-tab" data-add-role="${esc(r.deviceType)}">${esc(r.label)}</button>`
          )
          .join("")}
      </div>
    `;
    canvas.querySelectorAll("[data-add-role]").forEach((btn) => {
      btn.addEventListener("click", () => ensurePlacementSuggestions(appraisal, { forceDeviceType: btn.dataset.addRole }));
    });
    return;
  }

  const activeGroupIdx = Math.min(sugState.activeGroupIdx || 0, groups.length - 1);
  const group = groups[activeGroupIdx];
  const suggestions = (group.suggestions || []).slice(0, 3);
  const activeModelIdx = Math.min(sugState.activeModelIdx || 0, Math.max(0, suggestions.length - 1));
  const activeSug = suggestions[activeModelIdx];
  const clientPhotos = collectAppraisalClientPhotos(appraisal);

  const missingRoles = availableRoles.filter((r) => !groups.some((g) => g.deviceType === r.deviceType));

  const roleTabsHtml = `
    <div class="suggest-toolbar">
      <div class="suggest-role-tabs" role="tablist">
        ${groups
          .map(
            (g, i) => `
            <button type="button" role="tab" aria-selected="${i === activeGroupIdx}" class="suggest-role-tab ${i === activeGroupIdx ? "active" : ""}" data-group-idx="${i}">
              ${deviceRoleIcon(g.deviceType, 15)}
              <span>${esc(g.shortLabel)}</span>
            </button>
          `
          )
          .join("")}
        ${missingRoles
          .map(
            (r) => `
            <button type="button" class="suggest-role-tab" data-add-role="${esc(r.deviceType)}" title="Also preview ${esc(r.label)}">
              ${lucideIcon("plus", 14)}
              <span>${esc(r.shortLabel)}</span>
            </button>
          `
          )
          .join("")}
      </div>

      <div style="display:flex;align-items:center;gap:8px">
        <button type="button" class="${sugState.compareAll ? "btn-primary" : "btn-secondary"}" id="btn-toggle-compare-all">
          ${sugState.compareAll ? "Single Focus View" : `Compare All ${suggestions.length} Side-by-Side`}
        </button>
      </div>
    </div>
  `;

  const statusHeadline = group.modelSpecified
    ? `Homeowner mentioned ${group.specifiedModelText || group.deviceTypeLabel} — showing top ${suggestions.length} compatible option${suggestions.length === 1 ? "" : "s"}`
    : `Homeowner requested ${group.deviceTypeLabel} without specifying a model — showing top ${suggestions.length} visual suggestions`;

  const headerHtml = `
    <div class="canvas-header-card">
      <div>
        <h2 class="canvas-title canvas-title-icon">${deviceRoleIcon(group.deviceType, 22)}<span>${esc(group.deviceTypeLabel)}</span></h2>
        <p class="canvas-sub">
          ${esc(statusHeadline)}
          ${group.evidenceQuote ? `<br/><em>${esc(group.evidenceSpeaker || "Homeowner")}: “${esc(group.evidenceQuote)}”</em>` : ""}
        </p>
      </div>
      <button type="button" class="btn-primary" id="btn-preview-email-homeowner" style="flex-shrink:0">
        ${lucideIcon("mail", 15)}
        <span>Email Homeowner</span>
      </button>
    </div>
  `;

  const cardsGridHtml = `
    <div class="suggest-cards-grid">
      ${suggestions
        .map((sug, idx) => {
          const isActive = !sugState.compareAll && idx === activeModelIdx;
          const isChosen = sugState.chosenModelByGroup[group.deviceType] === sug.modelId;
          return `
            <div class="suggest-option-card ${isActive ? "active" : ""} ${isChosen ? "chosen" : ""}" data-select-model-idx="${idx}" role="button" tabindex="0">
              <div>
                <div class="suggest-opt-brand">${esc(sug.manufacturer)}</div>
                <div class="suggest-opt-model">${esc(sug.model)}</div>
              </div>
              <div class="suggest-opt-why">${esc(sug.whyRecommended)}</div>
              <div class="suggest-opt-footer">
                <span style="font-size:11px;color:var(--ink-muted)">${esc(sug.specs.dimsText)}</span>
                ${isChosen ? `<span style="font-size:11.5px;font-weight:700;color:var(--green)">✓ Selected</span>` : ""}
              </div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;

  const showcasesHtml = sugState.compareAll
    ? suggestions.map((s) => renderSingleSuggestionShowcase(appraisal, sugState, group, s, clientPhotos)).join("")
    : activeSug
      ? renderSingleSuggestionShowcase(appraisal, sugState, group, activeSug, clientPhotos)
      : "";

  canvas.innerHTML = headerHtml + roleTabsHtml + cardsGridHtml + showcasesHtml;

  bindBeforeAfterSliders(canvas);

  $("btn-preview-email-homeowner")?.addEventListener("click", openDesktopEmailModal);

  canvas.querySelectorAll("[data-group-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      sugState.activeGroupIdx = Number(btn.dataset.groupIdx);
      sugState.activeModelIdx = 0;
      renderClientSuggestionsView(appraisal);
    });
  });

  canvas.querySelectorAll("[data-add-role]").forEach((btn) => {
    btn.addEventListener("click", () => {
      ensurePlacementSuggestions(appraisal, { forceDeviceType: btn.dataset.addRole });
    });
  });

  $("btn-toggle-compare-all")?.addEventListener("click", () => {
    sugState.compareAll = !sugState.compareAll;
    renderClientSuggestionsView(appraisal);
  });

  canvas.querySelectorAll("[data-select-model-idx]").forEach((card) => {
    const activate = () => {
      sugState.compareAll = false;
      sugState.activeModelIdx = Number(card.dataset.selectModelIdx);
      renderClientSuggestionsView(appraisal);
    };
    card.addEventListener("click", activate);
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        activate();
      }
    });
  });

  canvas.querySelectorAll("[data-choose-model]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const mid = btn.dataset.chooseModel;
      const picked = suggestions.find((s) => s.modelId === mid);
      sugState.chosenModelByGroup[group.deviceType] =
        sugState.chosenModelByGroup[group.deviceType] === mid ? null : mid;
      if (picked && sugState.chosenModelByGroup[group.deviceType]) {
        showToast(`Selected ${picked.manufacturer} ${picked.model} for proposal`);
      }
      renderClientSuggestionsView(appraisal);
    });
  });

  canvas.querySelectorAll("[data-photo-select]").forEach((sel) => {
    sel.addEventListener("change", () => {
      sugState.customPhotoByGroup[sel.dataset.photoSelect] = sel.value;
      renderClientSuggestionsView(appraisal);
    });
  });

  canvas.querySelectorAll("[data-nano-render]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mid = btn.dataset.nanoRender;
      const targetSug = suggestions.find((s) => s.modelId === mid);
      if (!targetSug) return;
      const targetPhotoUrl = sugState.customPhotoByGroup[group.deviceType] || targetSug.beforeImageUrl || clientPhotos[0]?.url || "";
      if (!targetPhotoUrl) {
        showToast("Capture a site photo first to render a preview");
        return;
      }
      triggerNanoBananaRender(appraisal, group, targetSug, targetPhotoUrl);
    });
  });

  canvas.querySelectorAll("[data-cad-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      sugState.cadModeByModel[btn.dataset.cadModel] = btn.dataset.cadMode;
      renderClientSuggestionsView(appraisal);
    });
  });

  canvas.querySelectorAll("[data-zoom-cad]").forEach((el) => {
    el.addEventListener("click", () => {
      openPhotoModal({
        url: el.dataset.zoomCad,
        title: el.dataset.zoomCadTitle || "Top-Down Metric CAD Plan",
        note: `${group.siteTitle} · ${group.areaText}`,
        ocr: "",
        tags: ["CAD (SVG)", group.shortLabel],
      });
    });
  });
}

// --- Action Queue View (Task 5) ---
function renderActionQueueView(appraisal, ev) {
  const header = `
    <div class="canvas-header-card">
      <div>
        <span class="block-tag-pill" style="background:var(--red-soft);color:var(--red)">Task 5 · Quality Assurance</span>
        <h2 class="canvas-title">Gaps, Conflicts &amp; Retake Queue</h2>
        <p class="canvas-sub">Prioritized follow-up prompts detected across speech transcripts, site photos, and required checklist slots.</p>
      </div>
      <span class="status-badge ${ev.totalFlags > 0 ? "conflicts" : "locked"}">
        ${ev.totalFlags === 0 ? "All Clear · 0 Flags" : `${ev.totalFlags} Open Action${ev.totalFlags > 1 ? "s" : ""}`}
      </span>
    </div>
  `;

  const body =
    ev.queue.length === 0
      ? `<div class="side-card" style="padding:36px;text-align:center;color:var(--green);font-weight:600">✓ Zero unresolved conflicts, retakes or missing required items. All segments are ready for on-device sign-off.</div>`
      : ev.queue
          .map(
            (q) => `
            <div class="queue-item ${q.kind}">
              <div>
                <div style="display:flex;align-items:center;gap:8px;margin-bottom:5px;flex-wrap:wrap">
                  <span class="flag-chip ${q.kind}">${q.kind === "conflict" ? "⚡ Speech↔Photo Conflict" : q.kind === "retake" ? "📷 Photo QA Retake" : "○ Missing Required"}</span>
                  <span style="font-size:12px;color:var(--ink-muted)">${esc(q.blockName)} → ${esc(q.segmentName)}</span>
                </div>
                <div style="font-size:14.5px;font-weight:700;color:var(--ink);margin-bottom:4px">${esc(q.title)}</div>
                <div style="font-size:13px;color:var(--ink-secondary);line-height:1.45">${esc(q.detail)}</div>
              </div>
              <button type="button" class="btn-secondary" data-jump-block="${esc(q.blockId)}" data-jump-seg="${esc(q.segmentId)}" data-jump-item="${esc(q.itemId)}">
                Inspect &amp; Resolve →
              </button>
            </div>
          `
          )
          .join("");

  $("wb-canvas").innerHTML = header + body;
  $("wb-canvas").querySelectorAll("[data-jump-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.centerMode = "segment";
      state.activeBlockId = btn.dataset.jumpBlock;
      state.activeSegmentId = btn.dataset.jumpSeg;
      state.selectedItemId = btn.dataset.jumpItem;
      renderWorkbench();
    });
  });
}

// --- Cross-Block Sync View (Task 3 Pillar 1) ---
function renderCrossBlockSyncView(appraisal) {
  const byKey = new Map();
  for (const block of appraisal.blocks) {
    for (const seg of block.segments) {
      for (const item of seg.items) {
        if (!item.crossBlockKey) continue;
        if (!byKey.has(item.crossBlockKey)) byKey.set(item.crossBlockKey, []);
        byKey.get(item.crossBlockKey).push({ block, seg, item });
      }
    }
  }

  const cards = [...byKey.entries()]
    .map(([key, occurrences]) => {
      const reg = CROSS_BLOCK_REGISTRY[key] || { label: key, blocks: [] };
      const sample = occurrences[0].item;
      const valDisplay =
        sample.type === "Image"
          ? sample.photos?.length
            ? `${sample.photos.length} photo (${sample.photos[0].ocr || sample.photos[0].title})`
            : "Missing upload"
          : sample.value || "Empty";

      return `
        <div class="item-card">
          <div class="item-head">
            <div class="item-title-wrap">
              <div class="item-title-line">
                <span class="item-title">${esc(reg.label)}</span>
                <span class="sync-badge">⇄ Synced across ${occurrences.length} block${occurrences.length > 1 ? "s" : ""}</span>
              </div>
              <div class="item-desc">Edit once in any block — Task 3 propagates the validated fact everywhere automatically.</div>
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
        <span class="block-tag-pill" style="background:#E6FAF7;color:#0F766E">Task 3 · Cross-Block Field Reuse</span>
        <h2 class="canvas-title">Synchronized Shared Facts</h2>
        <p class="canvas-sub">Shared facts like Meter #, 1.8.0 photo, Date of Birth &amp; Power of Attorney repeat across PV, HP &amp; Grid blocks.</p>
      </div>
    </div>
    ${cards}
  `;

  $("wb-canvas").querySelectorAll("[data-jump-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.centerMode = "segment";
      state.activeBlockId = btn.dataset.jumpBlock;
      state.activeSegmentId = btn.dataset.jumpSeg;
      state.selectedItemId = btn.dataset.jumpItem;
      renderWorkbench();
    });
  });
}

// --- Full Annotated Transcript View ---
function collectTranscriptAnnotations(appraisal) {
  const byTime = new Map();
  const pushAnn = (time, ann) => {
    if (!time) return;
    if (!byTime.has(time)) byTime.set(time, []);
    const list = byTime.get(time);
    if (!list.some((x) => x.itemId === ann.itemId && x.kind === ann.kind)) {
      list.push(ann);
    }
  };

  for (const block of appraisal.blocks) {
    for (const seg of block.segments) {
      for (const item of seg.items) {
        if (item.evidence?.timestamp) {
          const valStr = Array.isArray(item.value)
            ? item.value.join(", ")
            : item.value || (item.photos?.length ? `${item.photos.length} photo` : "");
          pushAnn(item.evidence.timestamp, {
            kind: item.conflict && !item.conflict.resolved ? "conflict" : "fact",
            blockId: block.id,
            segmentId: seg.id,
            itemId: item.id,
            label: valStr ? `${item.title}: ${valStr}` : item.title,
          });
        }
        if (item.conflict?.spokenClaim) {
          const match = item.conflict.spokenClaim.match(/\((\d{2}:\d{2})\)/);
          if (match) {
            pushAnn(match[1], {
              kind: item.conflict.resolved ? "fact" : "conflict",
              blockId: block.id,
              segmentId: seg.id,
              itemId: item.id,
              label: item.conflict.resolved
                ? `${item.title}: ${item.value} (Resolved)`
                : `Conflict · ${item.title}`,
            });
          }
        }
      }
    }
  }
  return byTime;
}

function renderTranscriptView(appraisal) {
  const m = appraisal.pipelineMetrics;
  const rows = appraisal.transcript.filter((t) => !(state.hideSmallTalk && t.noise));
  const annotationsByTime = collectTranscriptAnnotations(appraisal);
  const annotatedCount = appraisal.transcript.filter((t) => (annotationsByTime.get(t.time)?.length || 0) > 0).length;

  $("wb-canvas").innerHTML = `
    <div class="canvas-header-card">
      <div>
        <span class="block-tag-pill" style="background:var(--reonic-blue-soft);color:var(--reonic-blue)">Annotated Site Transcript</span>
        <h2 class="canvas-title">Full Site-Visit Transcript</h2>
        <p class="canvas-sub">${esc(m.audioDuration)} recorded · ${appraisal.transcript.length} turns · ${annotatedCount} turns linked directly to checklist answers</p>
      </div>
      <button type="button" class="toggle-chip ${state.hideSmallTalk ? "active" : ""}" id="btn-toggle-noise">
        ${state.hideSmallTalk ? "Small talk hidden" : "Showing full transcript"}
      </button>
    </div>
    ${rows
      .map((t) => {
        const anns = annotationsByTime.get(t.time) || [];
        const roleCls = t.role || "consultant";
        const roleLabel =
          roleCls === "homeowner" ? "Homeowner" : roleCls === "partner" ? "Partner" : "Consultant";
        const annHtml = anns.length
          ? `
            <div class="tr-annotations">
              ${anns
                .map(
                  (a) => `
                  <button
                    type="button"
                    class="tr-ann-chip ${a.kind === "conflict" ? "conflict" : ""}"
                    data-jump-block="${esc(a.blockId)}"
                    data-jump-seg="${esc(a.segmentId)}"
                    data-jump-item="${esc(a.itemId)}"
                    title="Jump to checklist item"
                  >
                    ${a.kind === "conflict" ? "⚡" : "✓"} ${esc(a.label)}
                  </button>
                `
                )
                .join("")}
            </div>
          `
          : "";

        return `
          <div class="tr-row ${t.noise ? "is-noise" : ""} ${state.highlightTranscriptTime === t.time ? "is-highlighted" : ""}" style="${state.highlightTranscriptTime === t.time ? "border-color:var(--reonic-blue);box-shadow:0 0 0 3px rgba(28,113,239,0.14)" : ""}">
            <span class="tr-time">${esc(t.time)}</span>
            <div style="flex:1;min-width:0">
              <div class="tr-head-line">
                <span class="tr-role-pill ${esc(roleCls)}">${esc(t.speaker || roleLabel)}</span>
                ${t.noise ? `<span class="tr-noise-pill">Small talk</span>` : ""}
              </div>
              <div class="tr-text">${esc(t.text)}</div>
              ${annHtml}
            </div>
          </div>
        `;
      })
      .join("")}
  `;

  $("btn-toggle-noise").addEventListener("click", () => {
    state.hideSmallTalk = !state.hideSmallTalk;
    renderTranscriptView(appraisal);
  });

  $("wb-canvas").querySelectorAll("[data-jump-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.centerMode = "segment";
      state.activeBlockId = btn.dataset.jumpBlock;
      state.activeSegmentId = btn.dataset.jumpSeg;
      state.selectedItemId = btn.dataset.jumpItem;
      renderWorkbench();
    });
  });
}

// --- Site Photos View ---
function renderPhotosView(appraisal) {
  const cards = [];
  const seenUrls = new Set();
  for (const block of appraisal.blocks) {
    for (const seg of block.segments) {
      for (const item of seg.items) {
        if (item.type !== "Image" || !isItemVisible(appraisal, item)) continue;
        for (const ph of item.photos || []) {
          seenUrls.add(ph.url);
          cards.push({ block, seg, item, ph });
        }
      }
    }
  }
  // Include any unslotted phone photos so captured field photos are always visible
  for (const ph of appraisal.rawPhonePhotos || []) {
    if (seenUrls.has(ph.url)) continue;
    seenUrls.add(ph.url);
    cards.push({
      block: { id: "", name: "Phone Capture", color: "#1C71EF" },
      seg: null,
      item: { id: "", title: "Unslotted Field Photo" },
      ph,
    });
  }

  $("wb-canvas").innerHTML = `
    <div class="canvas-header-card">
      <div>
        <span class="block-tag-pill" style="background:var(--reonic-blue-soft);color:var(--reonic-blue)">Site Media</span>
        <h2 class="canvas-title">Photos</h2>
        <p class="canvas-sub">${cards.length} site photos automatically matched to checklist slots with OCR &amp; quality checks.</p>
      </div>
    </div>
    <div class="photo-slot-grid" style="grid-template-columns:repeat(auto-fill, minmax(240px, 1fr))">
      ${cards
        .map(
          ({ block, seg, item, ph }) => `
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
              <div style="font-size:10.5px;font-weight:700;color:${esc(block.color)}">${esc(block.name)} → ${esc(item.title)}</div>
              <div class="photo-tile-title">${esc(ph.title)}</div>
              <div class="photo-tile-note">${esc(ph.qaNote || "")}</div>
              ${
                seg
                  ? `<button type="button" class="link-btn" style="align-self:flex-start;margin-top:4px" data-jump-block="${esc(block.id)}" data-jump-seg="${esc(seg.id)}" data-jump-item="${esc(item.id)}">Open in checklist →</button>`
                  : ""
              }
            </div>
          </div>
        `
        )
        .join("")}
    </div>
  `;

  $("wb-canvas").querySelectorAll("[data-jump-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.centerMode = "segment";
      state.activeBlockId = btn.dataset.jumpBlock;
      state.activeSegmentId = btn.dataset.jumpSeg;
      state.selectedItemId = btn.dataset.jumpItem;
      renderWorkbench();
    });
  });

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

// =========================================================================
// RIGHT INSPECTOR (PROVENANCE, QUOTES, PHOTOS & ARCHITECTURE PILLARS)
// =========================================================================
function resolveEvidencePhotos(appraisal, item) {
  const results = [];
  const seen = new Set();

  const pushPhoto = (photo, sourceSlot = "") => {
    if (!photo || !photo.url) return;
    const key = photo.id || photo.url;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ photo, sourceSlot });
  };

  if (Array.isArray(item.photos)) {
    for (const ph of item.photos) {
      pushPhoto(ph, "");
    }
  }

  const ev = item.evidence;
  if (ev) {
    if (ev.photoUrl) {
      pushPhoto(
        {
          id: ev.photoId || ev.photoUrl,
          url: ev.photoUrl,
          title: ev.photoTitle || "Supporting Site Photo",
          qaNote: ev.photoQaNote || "",
          ocr: ev.photoOcr || "",
          tags: ev.photoTags || [],
        },
        ""
      );
    }

    const wantedIds = new Set(
      [ev.photoId, ...(Array.isArray(ev.photoIds) ? ev.photoIds : [])].filter(Boolean)
    );
    const wantedTitles = new Set(
      [ev.photoTitle, ...(Array.isArray(ev.photoTitles) ? ev.photoTitles : [])].filter(Boolean)
    );

    if (wantedIds.size > 0 || wantedTitles.size > 0) {
      for (const block of appraisal.blocks) {
        for (const seg of block.segments) {
          for (const candidate of seg.items) {
            if (!Array.isArray(candidate.photos)) continue;
            for (const ph of candidate.photos) {
              if (wantedIds.has(ph.id) || wantedTitles.has(ph.title)) {
                pushPhoto(ph, candidate.id === item.id ? "" : candidate.title);
              }
            }
          }
        }
      }
    }
  }

  return results;
}

function resolveProvenanceQuote(appraisal, evidence) {
  const rawQuote = String(evidence?.quote || "").trim();
  const embeddedTimeMatch = rawQuote.match(/[\[(](\d{1,2}:\d{2})[\])]/);
  let timestamp = String(evidence?.timestamp || (embeddedTimeMatch ? embeddedTimeMatch[1] : "")).trim();
  const speakerPrefixMatch = rawQuote.match(
    /^(?:[\[(]\d{1,2}:\d{2}[\])]\s*)?(Homeowner|Consultant|Appraiser|Partner|Customer|Speaker)\s*:\s*/i
  );

  // Strip embedded timestamps and leading speaker prefix from the quote body
  const cleanQuote = rawQuote
    .replace(/[\[(]\d{1,2}:\d{2}[\])]\s*/g, "")
    .replace(/^(Homeowner|Consultant|Appraiser|Partner|Customer|Speaker)\s*:\s*/i, "")
    .replace(/^["“]|["”]$/g, "")
    .trim();

  let speaker = String(evidence?.speaker || "").trim();
  if ((!speaker || /^speaker$/i.test(speaker)) && speakerPrefixMatch && !/^speaker$/i.test(speakerPrefixMatch[1])) {
    speaker = speakerPrefixMatch[1];
  }

  const turns = Array.isArray(appraisal?.transcript) ? appraisal.transcript : [];
  if ((!speaker || /^speaker$/i.test(speaker) || !timestamp) && turns.length > 0) {
    const needle = cleanQuote.toLowerCase().slice(0, 28);
    const matched =
      (timestamp && turns.find((t) => String(t.time || "") === timestamp)) ||
      (needle.length >= 8 && turns.find((t) => String(t.text || "").toLowerCase().includes(needle)));
    if (matched) {
      if (!speaker || /^speaker$/i.test(speaker)) {
        speaker = matched.speaker || matched.role || "Homeowner";
      }
      if (!timestamp && matched.time) {
        timestamp = matched.time;
      }
    }
  }

  if (!speaker || /^speaker$/i.test(speaker)) speaker = "Homeowner";
  return { speaker, timestamp, quote: cleanQuote };
}

function renderSupportedItemsHtml(appraisal, supportedItemIds = []) {
  if (!Array.isArray(supportedItemIds) || supportedItemIds.length === 0) return "";
  const items = supportedItemIds
    .map((id) => findItemAcrossAppraisal(appraisal, id))
    .filter(Boolean);
  if (items.length === 0) return "";
  return `
    <div class="insp-supported-section">
      <div class="insp-supported-label">Supports ${items.length} checklist item${items.length === 1 ? "" : "s"}</div>
      <div class="insp-supported-list">
        ${items
          .map(
            ({ item }) => `
              <button type="button" class="insp-supported-btn" data-jump-item="${esc(item.id)}">
                <span>${esc(getDisplayItemTitle(item))}</span>
              </button>
            `
          )
          .join("")}
      </div>
    </div>
  `;
}

function renderInspector(appraisal, ev) {
  const selectedEv = state.selectedEvidence;
  const found = state.selectedItemId ? findItemAcrossAppraisal(appraisal, state.selectedItemId) : null;
  const item = found?.item || null;

  let evidenceHtml = "";

  if (selectedEv?.node) {
    const evNode = selectedEv.node;
    const supportedHtml = renderSupportedItemsHtml(appraisal, selectedEv.supportedItemIds);
    if (selectedEv.type === "photo") {
      const p = evNode.photoData || { url: evNode.thumbnailUrl, title: evNode.label };
      evidenceHtml = `
        <div class="insp-card">
          <div class="insp-title">
            <span>AI Provenance &amp; Evidence</span>
          </div>
          <div class="insp-field-name">${esc(p.title || evNode.label)}</div>
          <div class="insp-photo-block">
            <img
              class="insp-photo-preview"
              src="${esc(p.url || evNode.thumbnailUrl)}"
              alt="${esc(p.title || evNode.label)}"
              data-zoom-photo="${esc(p.url || evNode.thumbnailUrl)}"
              data-zoom-title="${esc(p.title || evNode.label)}"
              data-zoom-note="${esc(p.qaNote || "")}"
              data-zoom-ocr="${esc(p.ocr || "")}"
              data-zoom-tags="${esc((p.tags || []).join("|"))}"
            />
            ${p.qaNote ? `<div class="insp-photo-caption">${esc(p.qaNote)}</div>` : ""}
          </div>
          ${supportedHtml}
        </div>
      `;
    } else if (selectedEv.type === "transcript") {
      const q = resolveProvenanceQuote(appraisal, {
        speaker: evNode.speaker,
        timestamp: evNode.timestamp,
        quote: evNode.fullQuote || evNode.quote,
      });
      const speakerHeader = q.timestamp ? `${q.speaker} · ${q.timestamp}` : q.speaker;
      evidenceHtml = `
        <div class="insp-card">
          <div class="insp-title">
            <span>AI Provenance &amp; Evidence</span>
          </div>
          <div class="quote-box">
            <div class="quote-meta">
              <span class="quote-meta-speaker">${lucideIcon("mic", 12)}<span>${esc(speakerHeader)}</span></span>
              ${
                q.timestamp
                  ? `<button type="button" class="link-btn" data-jump-time="${esc(q.timestamp)}">Transcript →</button>`
                  : ""
              }
            </div>
            “${esc(q.quote)}”
          </div>
          ${supportedHtml}
        </div>
      `;
    }
  } else if (item) {
    const evidencePhotos = resolveEvidencePhotos(appraisal, item);
    const parsedQuote = item.evidence?.quote ? resolveProvenanceQuote(appraisal, item.evidence) : null;
    const speakerHeader = parsedQuote
      ? parsedQuote.timestamp
        ? `${parsedQuote.speaker} · ${parsedQuote.timestamp}`
        : parsedQuote.speaker
      : "";

    const quoteVerif = item.evidence?.verification || null;
    const quoteVerifBadge =
      quoteVerif?.verified === true
        ? `<span style="display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:500;color:#15803d;margin-top:6px;">✓ Verified quote</span>`
        : quoteVerif?.verified === false
          ? `<span style="display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:500;color:#b45309;margin-top:6px;" title="${esc(quoteVerif.details || "")}">⚠ Unverified quote${quoteVerif.details ? ` · ${esc(quoteVerif.details)}` : ""}</span>`
          : "";

    evidenceHtml = `
      <div class="insp-card">
        <div class="insp-title">
          <span>AI Provenance &amp; Evidence</span>
        </div>
        <div class="insp-field-name">${esc(item.title)}</div>

        ${
          parsedQuote
            ? `
              <div class="quote-box">
                <div class="quote-meta">
                  <span class="quote-meta-speaker">${lucideIcon("mic", 12)}<span>${esc(speakerHeader)}</span></span>
                  ${
                    parsedQuote.timestamp
                      ? `<button type="button" class="link-btn" data-jump-time="${esc(parsedQuote.timestamp)}">Transcript →</button>`
                      : ""
                  }
                </div>
                “${esc(parsedQuote.quote)}”
                ${quoteVerifBadge ? `<div>${quoteVerifBadge}</div>` : ""}
              </div>
            `
            : ""
        }

        ${
          item.evidence?.visualInference
            ? `
              <div class="quote-box quote-box-visual">
                <div class="quote-meta"><span class="quote-meta-speaker">${lucideIcon("eye", 12)}<span>Visual Inference</span></span></div>
                ${esc(item.evidence.visualInference)}
              </div>
            `
            : ""
        }

        ${
          evidencePhotos.length > 0
            ? `
              <div class="insp-photo-stack">
                ${evidencePhotos
                  .map(
                    ({ photo, sourceSlot }) => `
                      <div class="insp-photo-block">
                        ${
                          sourceSlot
                            ? `<div class="insp-photo-label"><span class="quote-meta-speaker">${lucideIcon("camera", 12)}<span>Site Photo Evidence</span></span><span>${esc(sourceSlot)}</span></div>`
                            : ""
                        }
                        <img
                          class="insp-photo-preview"
                          src="${esc(photo.url)}"
                          alt="${esc(photo.title)}"
                          data-zoom-photo="${esc(photo.url)}"
                          data-zoom-title="${esc(photo.title)}"
                          data-zoom-note="${esc(photo.qaNote || "")}"
                          data-zoom-ocr="${esc(photo.ocr || "")}"
                          data-zoom-tags="${esc((photo.tags || []).join("|"))}"
                        />
                        <div class="insp-photo-caption">
                          <strong>${esc(photo.title)}</strong>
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
  }

  const insp = $("wb-inspector");
  let evSlot = insp.querySelector("#wb-inspector-evidence");
  let graphSlot = insp.querySelector("#wb-inspector-graph");
  if (!evSlot || !graphSlot) {
    insp.innerHTML = `<div id="wb-inspector-evidence"></div><div id="wb-inspector-graph"></div>`;
    evSlot = insp.querySelector("#wb-inspector-evidence");
    graphSlot = insp.querySelector("#wb-inspector-graph");
  }

  evSlot.innerHTML =
    evidenceHtml ||
    `
      <div class="insp-card">
        <div class="insp-title"><span>AI Provenance &amp; Evidence</span></div>
        <div style="font-size:12.5px;color:var(--ink-muted);line-height:1.5">
          Select any checklist item to inspect its supporting transcript quote and site photo evidence.
        </div>
      </div>
    `;

  evSlot.querySelectorAll("[data-jump-time]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.highlightTranscriptTime = btn.dataset.jumpTime;
      state.centerMode = "transcript";
      renderWorkbench();
      requestAnimationFrame(() => {
        const hit = $("wb-canvas")?.querySelector(".tr-row.is-highlighted");
        hit?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    });
  });

  evSlot.querySelectorAll("[data-jump-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.dataset.jumpItem;
      const loc = findItemAcrossAppraisal(appraisal, targetId);
      if (!loc) return;
      state.centerMode = "segment";
      state.activeBlockId = loc.block.id;
      state.activeSegmentId = loc.segment.id;
      state.selectedItemId = targetId;
      state.selectedEvidence = null;
      state.scrollToItemId = targetId;
      renderWorkbench();
    });
  });

  evSlot.querySelectorAll("[data-zoom-photo]").forEach((el) => {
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

  // Render interactive Evidence Graph directly underneath AI Provenance & Evidence
  if (state.centerMode === "segment") {
    renderInspectorEvidenceGraph(appraisal, graphSlot);
  }
}

// =========================================================================
// ON-DEVICE SIGNATURE MODAL (STRICT SIGNATURE BOUNDARY)
// =========================================================================
const sigCanvas = $("sig-canvas");
const sigCtx = sigCanvas.getContext("2d");
let drawing = false;

function clearSignaturePad() {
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

sigCanvas.addEventListener("pointerdown", (e) => {
  drawing = true;
  state.sigHasStroke = true;
  const pt = getCanvasPoint(e);
  sigCtx.beginPath();
  sigCtx.moveTo(pt.x, pt.y);
  sigCtx.lineWidth = 2.6;
  sigCtx.lineCap = "round";
  sigCtx.strokeStyle = "#071B71";
});

sigCanvas.addEventListener("pointermove", (e) => {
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
    : "Customer confirmation recorded on-device.";
  $("btn-confirm-sig").textContent = item.locksSegment ? "Confirm & Lock Segment" : "Confirm Signature";
  $("signature-modal").classList.remove("hidden");
}

function closeSignatureModal() {
  $("signature-modal").classList.add("hidden");
  state.pendingSig = null;
}

$("btn-clear-sig").addEventListener("click", clearSignaturePad);
$("btn-close-sig").addEventListener("click", closeSignatureModal);
$("btn-cancel-sig").addEventListener("click", closeSignatureModal);

$("btn-confirm-sig").addEventListener("click", () => {
  if (!state.pendingSig) return;
  const name = $("sig-name-input").value.trim();
  if (!name) {
    showToast("Please enter the signer's full name");
    return;
  }
  const appraisal = appraisals.find((a) => a.id === state.pendingSig.appraisalId);
  const block = appraisal?.blocks.find((b) => b.id === state.pendingSig.blockId);
  const seg = block?.segments.find((s) => s.id === state.pendingSig.segmentId);
  const item = seg?.items.find((i) => i.id === state.pendingSig.itemId);
  if (!item) return;

  const now = new Date();
  const timeStr = `Today · ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  item.signed = true;
  item.signedBy = name;
  item.signedAt = timeStr;
  if (item.locksSegment) {
    seg.locked = true;
  }

  closeSignatureModal();
  showToast(item.locksSegment ? `Segment signed by ${name} & locked` : `Signature captured for ${name}`);
  renderWorkbench();
});

// =========================================================================
// PHOTO LIGHTBOX MODAL
// =========================================================================
function openPhotoModal({ url, title, note, ocr, tags }) {
  $("photo-modal-img").src = url;
  $("photo-modal-title").textContent = title || "Site Photo";
  $("photo-modal-sub").textContent = [note, ocr ? `OCR: ${ocr}` : ""].filter(Boolean).join(" · ");
  $("photo-modal-tags").innerHTML = (tags || [])
    .map((t) => `<span class="code-chip">${esc(t)}</span>`)
    .join("");
  $("photo-modal").classList.remove("hidden");
}

$("btn-close-photo").addEventListener("click", () => $("photo-modal").classList.add("hidden"));
$("photo-modal").addEventListener("click", (e) => {
  if (e.target === $("photo-modal")) $("photo-modal").classList.add("hidden");
});

// =========================================================================
// =========================================================================
// HOMEOWNER EMAIL PROMPT & AI SUGGESTION MODAL (WITH PROS/CONS + IMAGES)
// =========================================================================
const desktopEmailSession = {
  suggestions: [],
  attachments: [], // [{ cid, label, url, kind, checked }]
  introBody: "",
  htmlBody: "",
  language: "en",
  tab: "preview", // "preview" | "edit"
};

function isValidDesktopEmail(val) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(val || "").trim());
}

function collectEmailVisualContext(appraisal) {
  const sugState = state.suggestionsByAppraisal[appraisal.id];
  const groups = sugState?.data?.groups || [];
  const activeGroup = groups[sugState?.activeGroupIdx || 0] || groups[0] || null;
  const suggestions = activeGroup ? (activeGroup.suggestions || []).slice(0, 3) : [];
  const clientPhotos = collectAppraisalClientPhotos(appraisal);

  const attachments = [];
  const seen = new Set();
  const addAtt = (label, url, kind) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    attachments.push({
      cid: `img${attachments.length + 1}@evidently.local`,
      label,
      url,
      kind,
      checked: true,
    });
  };

  if (activeGroup && suggestions.length > 0) {
    const selectedPhoto =
      sugState?.customPhotoByGroup?.[activeGroup.deviceType] ||
      suggestions[0]?.beforeImageUrl ||
      clientPhotos[0]?.url ||
      "";
    if (selectedPhoto) {
      addAtt("Current site", selectedPhoto, "before");
    }
    for (const s of suggestions) {
      const customAfter = sugState?.customRenders?.[`${s.modelId}::${selectedPhoto}`];
      const afterUrl = customAfter || (selectedPhoto === s.beforeImageUrl ? s.placedRenderUrl : null);
      if (afterUrl) {
        addAtt(`${s.manufacturer} ${s.model} — Placement preview`, afterUrl, "after");
      }
      if (s.cadSvgUrl) {
        addAtt(`${s.manufacturer} ${s.model} — Technical layout`, s.cadSvgUrl, "cad");
      }
    }
  } else {
    for (const cp of clientPhotos.slice(0, 3)) {
      addAtt(cp.label || "Site photo", cp.url, "photo");
    }
  }

  return { suggestions, attachments: attachments.slice(0, 8) };
}

function updateDesktopEmailCounts() {
  const sugs = desktopEmailSession.suggestions || [];
  const selectedAtts = (desktopEmailSession.attachments || []).filter((a) => a.checked);
  const footMeta = $("desk-email-foot-meta");
  if (footMeta) {
    footMeta.innerHTML = `${lucideIcon("paperclip", 14)}<span>${selectedAtts.length} image${selectedAtts.length === 1 ? "" : "s"} attached</span>`;
  }
  const statusEl = $("desk-email-status-text");
  if (statusEl && !statusEl.dataset.loading) {
    const parts = [];
    if (sugs.length) parts.push(`${sugs.length} option${sugs.length === 1 ? "" : "s"}`);
    if (selectedAtts.length) parts.push(`${selectedAtts.length} image${selectedAtts.length === 1 ? "" : "s"}`);
    statusEl.classList.remove("error");
    statusEl.textContent = parts.join(" · ") || "Ready";
  }
}

function setDesktopEmailTab(tab) {
  desktopEmailSession.tab = tab;
  const isPreview = tab === "preview";
  $("desk-email-edit-wrap")?.classList.toggle("hidden", isPreview);
  $("desk-email-preview-wrap")?.classList.toggle("hidden", !isPreview);
  $("btn-desk-email-tab-preview")?.classList.toggle("active", isPreview);
  $("btn-desk-email-tab-edit")?.classList.toggle("active", !isPreview);
  if (isPreview) refreshDesktopRichPreview();
}

function stripRawOptionBlock(text) {
  const raw = String(text || "").trim();
  const cutRe = /\n{1,2}(?:[-=]{3,}\s*\n)?(?:RECOMMENDED MODEL|EMPFOHLENE MODELL|Option 1[:\s]|Model Comparison)/i;
  const idx = raw.search(cutRe);
  const base = idx > 0 ? raw.slice(0, idx).trim() : raw;
  return base
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/(^|\n)\s*#{1,4}\s+/g, "$1")
    .trim();
}

function formatOptionFacts(s) {
  const priceRaw = String(s.estimatedPriceText || "On request");
  const priceShort = priceRaw.split("(")[0].trim();

  const kwhRaw = String(s.estimatedKwhText || "");
  const kwhShort = kwhRaw.split("(")[0].split("·")[0].trim();

  if (s.unitRole === "roof_pv") {
    return {
      fact1Label: "Est. price",
      fact1Val: priceShort,
      fact2Label: "Est. yield",
      fact2Val: kwhShort || s.primaryMetric || "—",
      fact3Label: "System size",
      fact3Val: s.primaryMetric || "—",
    };
  }
  if (s.unitRole === "pv_battery") {
    return {
      fact1Label: "Est. price",
      fact1Val: priceShort,
      fact2Label: "Self-use boost",
      fact2Val: (kwhRaw.split("·")[1] || kwhShort || "—").trim(),
      fact3Label: "Capacity",
      fact3Val: s.primaryMetric || "—",
    };
  }
  return {
    fact1Label: "Est. price",
    fact1Val: priceShort,
    fact2Label: "Electricity",
    fact2Val: kwhShort.replace(/electricity.*/i, "").trim() || "—",
    fact3Label: "Output",
    fact3Val: s.primaryMetric || "—",
  };
}

function refreshDesktopRichPreview() {
  const preview = $("desk-email-preview");
  if (!preview) return;

  const bodyTxt = $("desk-email-body")?.value?.trim() || "";
  const introProse = desktopEmailSession.introBody && bodyTxt.startsWith(desktopEmailSession.introBody.slice(0, 40))
    ? stripRawOptionBlock(desktopEmailSession.introBody)
    : stripRawOptionBlock(bodyTxt);

  const sugs = desktopEmailSession.suggestions || [];
  const allAtts = desktopEmailSession.attachments || [];

  const introHtml = introProse
    ? introProse
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => `<p>${esc(p).replace(/\n/g, "<br/>")}</p>`)
        .join("")
    : `<p style="color:#6b7280">Drafting a personalized summary for the homeowner…</p>`;

  const optionsHtml = sugs
    .map((s, i) => {
      const displayName = String(s.model || "").toLowerCase().startsWith(String(s.manufacturer || "").toLowerCase())
        ? s.model
        : `${s.manufacturer} ${s.model}`.trim();
      const f = formatOptionFacts(s);
      const pros = (s.pros || []).slice(0, 3).map((p) => `<li>${esc(p)}</li>`).join("");
      const cons = (s.cons || []).slice(0, 2).map((c) => `<li>${esc(c)}</li>`).join("");
      return `
        <div class="mail-option">
          <h4>Option ${s.rank || i + 1} · ${esc(displayName)}</h4>
          <div class="mail-facts">
            <div><b>${esc(f.fact1Label)}</b>${esc(f.fact1Val)}</div>
            <div><b>${esc(f.fact2Label)}</b>${esc(f.fact2Val)}</div>
            <div><b>${esc(f.fact3Label)}</b>${esc(f.fact3Val)}</div>
          </div>
          <div class="mail-pc-grid">
            <ul class="mail-pros">${pros}</ul>
            <ul class="mail-cons">${cons}</ul>
          </div>
        </div>
      `;
    })
    .join("");

  const visualsHtml = allAtts.length
    ? `
      <div class="mail-visuals-section">
        <div class="mail-visuals-title">Attached visuals &amp; CAD plans (uncheck any to exclude)</div>
        <div class="mail-visuals-grid">
          ${allAtts
            .map(
              (att, idx) => `
              <label class="mail-att-card ${att.checked ? "checked" : ""}" data-att-idx="${idx}">
                <img src="${esc(att.url)}" alt="${esc(att.label)}" />
                <span class="mail-att-meta">
                  <input type="checkbox" ${att.checked ? "checked" : ""} data-att-check="${idx}" />
                  <span title="${esc(att.label)}">${esc(att.label)}</span>
                </span>
              </label>
            `
            )
            .join("")}
        </div>
      </div>
    `
    : "";

  preview.innerHTML = introHtml + optionsHtml + visualsHtml;

  preview.querySelectorAll("[data-att-check]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const idx = Number(cb.dataset.attCheck);
      if (desktopEmailSession.attachments[idx]) {
        desktopEmailSession.attachments[idx].checked = cb.checked;
        cb.closest(".mail-att-card")?.classList.toggle("checked", cb.checked);
        updateDesktopEmailCounts();
      }
    });
  });

  updateDesktopEmailCounts();
}

function collectChecklistSummary(appraisal) {
  const filled = [];
  const open = [];
  for (const block of appraisal.blocks || []) {
    for (const seg of block.segments || []) {
      for (const item of seg.items || []) {
        if (isDisplayOnlyItem(item)) continue;
        if (!isItemVisible(appraisal, item)) continue;
        if (item.type === "Signature") continue;
        if (item.na) continue;
        if (item.type === "Image") {
          if (item.required && (!item.photos || item.photos.length === 0)) {
            open.push(item.title);
          }
          continue;
        }
        const val = Array.isArray(item.value) ? item.value.join(", ") : String(item.value || "").trim();
        if (val) {
          filled.push({ title: item.title, value: val });
        } else if (item.required) {
          open.push(item.title);
        }
      }
    }
  }
  return { filled, open };
}

function setDesktopEmailStatus(mode, text) {
  const lbl = $("desk-email-status-text");
  const btn = $("btn-desk-email-regen");
  if (!lbl) return;
  lbl.classList.toggle("error", mode === "error");
  if (mode === "loading") {
    lbl.dataset.loading = "1";
    lbl.textContent = text;
  } else {
    delete lbl.dataset.loading;
    lbl.textContent = text;
  }
  if (btn) btn.disabled = mode === "loading";
}

async function generateDesktopEmailSuggestion(appraisal) {
  if (!appraisal) return;
  const { filled, open } = collectChecklistSummary(appraisal);
  const { suggestions, attachments } = collectEmailVisualContext(appraisal);
  desktopEmailSession.suggestions = suggestions;
  desktopEmailSession.attachments = attachments;
  desktopEmailSession.introBody = "";
  refreshDesktopRichPreview();

  const selectedAtts = attachments.filter((a) => a.checked).map(({ cid, label, url, kind }) => ({ cid, label, url, kind }));

  setDesktopEmailStatus("loading", "Drafting summary…");
  try {
    const res = await fetch("/api/gemini/draft-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        homeownerEmail: $("desk-email-to").value.trim(),
        ownerName: appraisal.customer || "",
        siteName: appraisal.address || appraisal.customer || "Site Appraisal",
        address: appraisal.address || "",
        task: appraisal.scopeSummary || (Array.isArray(appraisal.scope) ? appraisal.scope.join(", ") : ""),
        consultant: appraisal.consultant || "Lukas Meyer",
        language: $("desk-email-lang").value || "auto",
        tone: $("desk-email-tone").value || "friendly_professional",
        segments: (appraisal.transcript || []).map((t) => ({
          speaker: t.speaker,
          role: t.role,
          text: t.text,
        })),
        media: collectAppraisalClientPhotos(appraisal).map((p) => ({ tag: p.label })),
        checklistSummary: filled,
        openItems: open,
        suggestions,
        attachments: selectedAtts,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Draft failed (HTTP ${res.status})`);
    }
    $("desk-email-subject").value = data.subject || "";
    $("desk-email-body").value = data.body || "";
    desktopEmailSession.introBody = data.introBody || data.body || "";
    desktopEmailSession.htmlBody = data.htmlBody || "";
    desktopEmailSession.language = data.language || "en";
    const parts = [];
    if (suggestions.length) parts.push(`${suggestions.length} option${suggestions.length === 1 ? "" : "s"}`);
    if (selectedAtts.length) parts.push(`${selectedAtts.length} image${selectedAtts.length === 1 ? "" : "s"}`);
    setDesktopEmailStatus("ready", parts.join(" · ") || "Ready");
    refreshDesktopRichPreview();
  } catch (err) {
    setDesktopEmailStatus("error", err?.message || "Could not generate email suggestion");
  }
}

async function openDesktopEmailModal() {
  const appraisal = getActiveAppraisal();
  if (!appraisal) return;
  $("email-modal-title").textContent = "Email homeowner";
  const subParts = [appraisal.customer, appraisal.address].filter(Boolean);
  $("email-modal-sub").textContent = subParts.join(" · ") || "Review the summary and included visuals before sending.";
  $("desk-email-to").value = appraisal.homeownerEmail || "";
  $("desk-email-subject").value = appraisal.lastEmailDraft?.subject || "";
  $("desk-email-body").value = appraisal.lastEmailDraft?.body || "";
  $("desk-email-more-menu")?.classList.add("hidden");
  $("email-modal").classList.remove("hidden");
  setDesktopEmailTab("preview");

  if (!$("desk-email-to").value.trim()) {
    setTimeout(() => $("desk-email-to").focus(), 60);
  }
  if (collectAppraisalClientPhotos(appraisal).length > 0 && !state.suggestionsByAppraisal[appraisal.id]?.data) {
    await ensurePlacementSuggestions(appraisal);
  }
  generateDesktopEmailSuggestion(appraisal);
}

function closeDesktopEmailModal() {
  const appraisal = getActiveAppraisal();
  if (appraisal) {
    appraisal.homeownerEmail = $("desk-email-to").value.trim();
    appraisal.lastEmailDraft = {
      subject: $("desk-email-subject").value.trim(),
      body: $("desk-email-body").value.trim(),
    };
  }
  $("desk-email-more-menu")?.classList.add("hidden");
  $("email-modal").classList.add("hidden");
}

$("btn-desk-email-more")?.addEventListener("click", (e) => {
  e.stopPropagation();
  const menu = $("desk-email-more-menu");
  if (!menu) return;
  const open = menu.classList.toggle("hidden");
  $("btn-desk-email-more")?.setAttribute("aria-expanded", String(!open));
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".email-more-wrap")) {
    $("desk-email-more-menu")?.classList.add("hidden");
    $("btn-desk-email-more")?.setAttribute("aria-expanded", "false");
  }
});

$("btn-close-email-modal")?.addEventListener("click", closeDesktopEmailModal);
$("email-modal")?.addEventListener("click", (e) => {
  if (e.target === $("email-modal")) closeDesktopEmailModal();
});
$("btn-desk-email-tab-edit")?.addEventListener("click", () => setDesktopEmailTab("edit"));
$("btn-desk-email-tab-preview")?.addEventListener("click", () => setDesktopEmailTab("preview"));
$("btn-desk-email-regen")?.addEventListener("click", () => {
  const appraisal = getActiveAppraisal();
  if (appraisal) generateDesktopEmailSuggestion(appraisal);
});
$("desk-email-lang")?.addEventListener("change", () => {
  const appraisal = getActiveAppraisal();
  if (appraisal) generateDesktopEmailSuggestion(appraisal);
});
$("desk-email-tone")?.addEventListener("change", () => {
  const appraisal = getActiveAppraisal();
  if (appraisal) generateDesktopEmailSuggestion(appraisal);
});
$("btn-desk-email-copy")?.addEventListener("click", async () => {
  const txt = `To: ${$("desk-email-to").value.trim()}\nSubject: ${$("desk-email-subject").value.trim()}\n\n${$("desk-email-body").value.trim()}`;
  try {
    await navigator.clipboard.writeText(txt);
    showToast("Formatted email copied to clipboard");
  } catch {
    showToast("Copy failed — select text manually");
  }
});
async function downloadDesktopEml({ to, subject, body, selectedAtts }) {
  const res = await fetch("/api/email/eml", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      to: to || "homeowner@example.com",
      subject: subject || "Site Appraisal Summary",
      body,
      suggestions: desktopEmailSession.suggestions || [],
      attachments: selectedAtts,
      language: desktopEmailSession.language || "en",
    }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "evidently-appraisal-email.eml";
  a.click();
  URL.revokeObjectURL(url);
}

$("btn-desk-email-eml")?.addEventListener("click", async () => {
  const to = $("desk-email-to").value.trim() || "homeowner@example.com";
  const subject = $("desk-email-subject").value.trim() || "Site Appraisal Summary";
  const body = $("desk-email-body").value.trim();
  const selectedAtts = (desktopEmailSession.attachments || [])
    .filter((a) => a.checked)
    .map(({ cid, label, url }) => ({ cid, label, url }));
  try {
    await downloadDesktopEml({ to, subject, body, selectedAtts });
    showToast(`Downloaded .eml with ${selectedAtts.length} embedded image${selectedAtts.length === 1 ? "" : "s"}`);
  } catch (err) {
    showToast(err?.message || "Could not generate .eml file");
  }
});

$("btn-desk-email-send")?.addEventListener("click", async () => {
  const appraisal = getActiveAppraisal();
  const to = $("desk-email-to").value.trim();
  const subject = $("desk-email-subject").value.trim();
  const body = $("desk-email-body").value.trim();
  if (!isValidDesktopEmail(to)) {
    showToast("Please enter a valid homeowner email address");
    $("desk-email-to").focus();
    return;
  }
  if (!subject || !body) {
    showToast("Please provide a subject and message");
    return;
  }

  const selectedAtts = (desktopEmailSession.attachments || [])
    .filter((a) => a.checked)
    .map(({ cid, label, url }) => ({ cid, label, url }));

  const sendBtn = $("btn-desk-email-send");
  const originalLabel = sendBtn.textContent;
  sendBtn.disabled = true;
  sendBtn.textContent = "Preparing…";
  try {
    const res = await fetch("/api/email/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        to,
        subject,
        body,
        suggestions: desktopEmailSession.suggestions || [],
        attachments: selectedAtts,
        language: desktopEmailSession.language || "en",
        appraisalId: appraisal?.isPhoneSynced ? appraisal.id : "",
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Send failed (HTTP ${res.status})`);
    }
    if (appraisal) {
      appraisal.homeownerEmail = to;
      appraisal.lastEmailDraft = { subject, body };
    }
    const imgCount = Number.isFinite(data.embeddedImageCount) ? data.embeddedImageCount : selectedAtts.length;
    const imgSuffix = imgCount > 0 ? ` with ${imgCount} embedded image${imgCount === 1 ? "" : "s"}` : "";

    if (data.mode === "resend") {
      setDesktopEmailStatus("ready", `✓ Sent${imgSuffix} to ${to}`);
      showToast(`Email sent to ${to}`);
      setTimeout(closeDesktopEmailModal, 650);
    } else if (data.mode === "eml_opened") {
      setDesktopEmailStatus("ready", `✓ Opened in mail app${imgSuffix}`);
      showToast(`Opened in mail app${imgSuffix}`);
    } else {
      await downloadDesktopEml({ to, subject, body, selectedAtts });
      setDesktopEmailStatus("ready", `✓ Downloaded .eml draft${imgSuffix}`);
      showToast(`Downloaded .eml draft${imgSuffix} — open to send`);
    }
  } catch (err) {
    setDesktopEmailStatus("error", err?.message || "Could not open email draft");
    showToast(err?.message || "Could not open email draft");
  } finally {
    sendBtn.disabled = false;
    sendBtn.textContent = originalLabel;
  }
});

// =========================================================================
// OFFICIAL REONIC CHECKLIST SEGMENT RESTORE & LIVE GEMINI DEDUCTION
// =========================================================================
function collectAllPhotosForDeduction(appraisal) {
  const byId = new Map();
  for (const ph of appraisal.rawPhonePhotos || []) {
    if (ph?.url && !byId.has(ph.url)) {
      byId.set(ph.url, { id: ph.id || `ph-${byId.size + 1}`, title: ph.title || "Site photo", url: ph.url });
    }
  }
  for (const block of appraisal.blocks || []) {
    for (const seg of block.segments || []) {
      for (const item of seg.items || []) {
        if (item.type !== "Image" || !Array.isArray(item.photos)) continue;
        for (const ph of item.photos) {
          if (ph?.url && !byId.has(ph.url)) {
            byId.set(ph.url, { id: ph.id || `ph-${byId.size + 1}`, title: ph.title || item.title, url: ph.url });
          }
        }
      }
    }
  }
  return [...byId.values()];
}

function getTranscriptTextForAppraisal(appraisal) {
  return (appraisal.transcript || [])
    .map((t) => `[${t.time || "00:00"}] ${t.speaker || t.role || "Speaker"}: ${t.text || ""}`)
    .join("\n");
}

function getAutoDeduceSignature(appraisal) {
  const trLen = getTranscriptTextForAppraisal(appraisal).length;
  const phCount = (appraisal.rawPhonePhotos || []).length;
  return `${trLen}:${phCount}:${appraisal.syncStage || ""}`;
}

function maybeAutoDeduceChecklist(appraisal) {
  if (!appraisal || !appraisal.isPhoneSynced || !officialChecklistTemplate) return;
  const transcriptText = getTranscriptTextForAppraisal(appraisal);
  const photos = collectAllPhotosForDeduction(appraisal);
  if (!transcriptText.trim() && photos.length === 0) return;

  const sig = getAutoDeduceSignature(appraisal);
  if (appraisal._deducing || appraisal._deducedSig === sig) return;
  runDesktopChecklistDeduction(appraisal, { auto: true, sig });
}

async function runDesktopChecklistDeduction(appraisal, { auto = false, sig = "" } = {}) {
  if (!appraisal || !officialChecklistTemplate || appraisal._deducing) return;
  appraisal._deducing = true;
  if (auto && state.activeAppraisalId === appraisal.id) {
    showToast("Auto-deducing checklist from field visit…");
  }

  try {
    const photos = collectAllPhotosForDeduction(appraisal);
    const photoById = new Map(photos.map((p) => [p.id, p]));
    const res = await fetch("/api/checklist/deduce", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        transcript: getTranscriptTextForAppraisal(appraisal),
        task: appraisal.task || appraisal.scopeSummary || "",
        briefText: appraisal.briefText || "",
        photos,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Deduction failed (HTTP ${res.status})`);
    }

    const existingLocked = new Set();
    for (const b of appraisal.blocks || []) {
      for (const s of b.segments || []) {
        if (s.locked) existingLocked.add(s.id);
      }
    }

    const rebuilt = instantiateOfficialBlocksForAppraisal(officialChecklistTemplate, {
      overrideRelevantBlockIds: data.relevantBlockIds,
      overrideRemovedBlocks: data.removedBlocks,
      existingLookup: (id) => {
        const prev = findItemAcrossAppraisal(appraisal, id)?.item;
        return prev?.type === "Signature" ? prev : null;
      },
      existingLockedSegments: existingLocked,
    });

    const byId = new Map((data.results || []).map((r) => [r.itemId, r]));
    for (const block of rebuilt.blocks) {
      for (const seg of block.segments) {
        for (const item of seg.items) {
          const r = byId.get(item.id);
          if (!r || isDisplayOnlyItem(item) || item.type === "Signature") continue;

          if (item.type === "Checkbox") {
            item.value = Array.isArray(r.values) ? [...r.values] : [];
          } else if (item.type === "Image") {
            const matched = (r.matchedPhotoIds || [])
              .map((pid) => photoById.get(pid))
              .filter(Boolean)
              .map((ph) => ({
                id: ph.id,
                url: ph.url,
                title: ph.title,
                qa: "pass",
                qaNote: r.visualNote || "Matched by Gemini multimodal routing",
                ocr: "",
                tags: ["Gemini Routed"],
              }));
            item.photos = matched;
            item.gapPrompt = r.status === "missing" ? r.missingHint : undefined;
          } else {
            item.value = r.value || "";
            item.gapPrompt = r.status === "missing" ? r.missingHint : undefined;
          }

          item.confidence = typeof r.confidence === "number" ? r.confidence : null;
          item.source =
            r.status === "contradiction"
              ? "Speech ↔ Photo Conflict"
              : r.status === "needs_human"
                ? "Needs Review"
                : r.status === "missing"
                  ? item.required
                    ? "Missing Required"
                    : "Unfilled"
                  : r.source === "both"
                    ? "Speech + Photo Fusion"
                    : r.source === "photo"
                      ? "Photo Routing"
                      : "Transcript NLP";

          if (r.evidenceQuote || r.visualNote || r.evidence?.verification) {
            item.evidence = {
              quote: r.evidenceQuote || r.evidence?.quote || undefined,
              visualInference: r.visualNote || undefined,
              photoId: r.matchedPhotoIds?.[0] || undefined,
              verification: r.evidence?.verification || undefined,
            };
          }

          if (r.status === "contradiction") {
            item.conflict = {
              id: `conf-${item.id}`,
              resolved: false,
              severity: "high",
              title: `Speech ↔ Photo Mismatch: ${item.title}`,
              spokenClaim: r.spokenReason || r.spokenValue || "Claimed in transcript",
              photoReality: r.photoReason || r.visualNote || "Contradicted by site photo",
              recommendedValue: r.recommendedValue || r.photoValue || item.value,
              alternateValue: r.spokenValue || "",
            };
          } else {
            item.conflict = undefined;
          }
        }
      }
    }

    appraisal.blocks = rebuilt.blocks;
    appraisal.relevantBlockIds = rebuilt.relevantBlockIds;
    appraisal.removedBlocks = rebuilt.removedBlocks;
    appraisal.relevantSegmentIds = rebuilt.relevantSegmentIds;
    appraisal._deducedSig = sig || getAutoDeduceSignature(appraisal);

    // Ensure active block/segment still exist after whole-block filtering
    if (state.activeAppraisalId === appraisal.id) {
      const activeValid = appraisal.blocks.some((b) =>
        b.segments.some((s) => s.id === state.activeSegmentId)
      );
      if (!activeValid) {
        const fb = appraisal.blocks[0];
        const fs = fb?.segments[0];
        state.activeBlockId = fb?.id || null;
        state.activeSegmentId = fs?.id || null;
        state.selectedItemId = fs?.items.find((i) => !isDisplayOnlyItem(i))?.id || null;
      }
      renderWorkbench();
      const activeNames = appraisal.blocks.map((b) => b.badge || b.name).join(", ");
      showToast(`Checklist automatically deduced (${activeNames || "active blocks"})`);
    } else if (state.view === "directory") {
      renderDirectory();
    }
  } catch (err) {
    if (!auto) {
      showToast(`Deduction error: ${err.message}`);
    } else {
      console.warn("[desktop] Auto-deduction skipped:", err.message);
    }
  } finally {
    appraisal._deducing = false;
  }
}

// EXPORT CHECKLIST OVERVIEW (FULFILLED & LEFT TO DO)
// =========================================================================
function formatChecklistItemValue(item) {
  if (item.na) return "Marked N/A";
  if (item.type === "Signature") {
    return item.signed
      ? `Signed by ${item.signedBy || "Signer"}${item.signedAt ? ` · ${item.signedAt}` : ""}`
      : `Awaiting ${item.signingPersonType === "Customer" ? "customer" : "consultant"} signature`;
  }
  if (item.type === "Image") {
    const count = Array.isArray(item.photos) ? item.photos.length : 0;
    if (count === 0) return "No photo attached";
    const titles = item.photos.map((p) => p.title).filter(Boolean).slice(0, 2).join(", ");
    return `${count} photo${count === 1 ? "" : "s"} attached${titles ? ` (${titles})` : ""}`;
  }
  if (Array.isArray(item.value)) {
    return item.value.length > 0 ? item.value.join(", ") : "—";
  }
  return item.value && String(item.value).trim() ? String(item.value).trim() : "—";
}

function buildChecklistOverviewHtml(appraisal, ev) {
  const todoItems = [];
  const fulfilledByBlock = [];

  for (const block of appraisal.blocks || []) {
    const blockFulfilled = [];
    for (const seg of block.segments || []) {
      for (const item of seg.items || []) {
        if (isDisplayOnlyItem(item) || !isItemVisible(appraisal, item)) continue;

        const hasConflict = Boolean(item.conflict && !item.conflict.resolved);
        const hasRetake = !item.na && hasPhotoFail(item);
        const filled = isItemFilled(item);
        const isSigPending = item.type === "Signature" && !item.signed;

        if (hasConflict || hasRetake || isSigPending || (item.required && !filled)) {
          let tag = "Missing Required";
          let tagCls = "amber";
          let detail = item.gapPrompt || "Required information still needed.";
          if (hasConflict) {
            tag = "Conflict";
            detail = item.conflict.photoReality || item.conflict.spokenClaim || "Transcript and photo disagree — needs review.";
          } else if (hasRetake) {
            tag = "Photo Retake";
            const bad = (item.photos || []).find((p) => p.qa === "fail");
            detail = bad?.qaNote || "Photo failed quality check and needs a retake.";
          } else if (isSigPending) {
            tag = "Signature Pending";
            tagCls = "neutral";
            detail = `On-device ${item.signingPersonType === "Customer" ? "customer" : "consultant"} signature required to lock segment.`;
          }
          todoItems.push({
            blockName: block.name,
            segmentName: seg.name,
            title: item.title,
            tag,
            tagCls,
            detail,
          });
        } else if (filled) {
          blockFulfilled.push({
            segmentName: seg.name,
            title: item.title,
            value: formatChecklistItemValue(item),
          });
        }
      }
    }
    if (blockFulfilled.length > 0) {
      fulfilledByBlock.push({ blockName: block.name, items: blockFulfilled });
    }
  }

  const totalFulfilled = fulfilledByBlock.reduce((acc, b) => acc + b.items.length, 0);
  const exportedLabel = new Date().toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const todoHtml =
    todoItems.length > 0
      ? todoItems
          .map(
            (t) => `
          <div class="row">
            <div class="row-main">
              <div class="row-title">${esc(t.title)}</div>
              <div class="row-meta">${esc(t.blockName)} · ${esc(t.segmentName)}</div>
              <div class="row-detail">${esc(t.detail)}</div>
            </div>
            <span class="pill ${t.tagCls}">${esc(t.tag)}</span>
          </div>`
          )
          .join("")
      : `<div class="empty-done">✓ All required items are fulfilled — nothing left to do.</div>`;

  const fulfilledHtml =
    fulfilledByBlock.length > 0
      ? fulfilledByBlock
          .map(
            (grp) => `
          <div class="group-head">${esc(grp.blockName)} <span>${grp.items.length}</span></div>
          ${grp.items
            .map(
              (f) => `
            <div class="row fulfilled-row">
              <span class="check-mark" aria-hidden="true">✓</span>
              <div class="row-main">
                <div class="row-title">${esc(f.title)}</div>
                <div class="row-meta">${esc(f.segmentName)}</div>
              </div>
              <div class="row-val">${esc(f.value)}</div>
            </div>`
            )
            .join("")}`
          )
          .join("")
      : `<div class="empty-muted">No checklist fields have been filled yet.</div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Checklist Overview · ${esc(appraisal.customer)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap" rel="stylesheet" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: #F5F7FA;
    color: #111827;
    -webkit-font-smoothing: antialiased;
    padding-bottom: 56px;
  }
  .hero {
    background: linear-gradient(180deg, #071B71 0%, #1557CB 55%, #EBF0F7 100%);
    padding: 28px 24px 36px;
  }
  .hero-inner {
    max-width: 900px;
    margin: 0 auto;
  }
  .hero-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 24px;
  }
  .brand {
    color: #FFFFFF;
    font-size: 15px;
    font-weight: 500;
    letter-spacing: -0.01em;
  }
  .print-btn {
    font-family: inherit;
    font-size: 12.5px;
    font-weight: 500;
    color: #FFFFFF;
    background: rgba(255, 255, 255, 0.16);
    border: 1px solid rgba(255, 255, 255, 0.36);
    border-radius: 999px;
    padding: 6px 14px;
    cursor: pointer;
  }
  .print-btn:hover { background: rgba(255, 255, 255, 0.26); }
  .summary-card {
    background: #FFFFFF;
    border: 1px solid #E5E7EB;
    border-radius: 10px;
    padding: 24px 28px;
  }
  .summary-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }
  h1 {
    font-size: 22px;
    font-weight: 600;
    letter-spacing: -0.02em;
    color: #111827;
  }
  .meta {
    margin-top: 4px;
    font-size: 13px;
    color: #6B7280;
  }
  .pct-block { text-align: right; }
  .pct-val {
    font-size: 24px;
    font-weight: 600;
    color: #071B71;
    font-variant-numeric: tabular-nums;
  }
  .pct-sub { font-size: 12px; color: #6B7280; }
  .track {
    margin-top: 16px;
    height: 6px;
    border-radius: 999px;
    background: #E8EEF8;
    overflow: hidden;
  }
  .fill {
    height: 100%;
    border-radius: 999px;
    background: ${ev.pct === 100 ? "#15803D" : "linear-gradient(90deg, #277CF5, #1C71EF)"};
    width: ${ev.pct}%;
  }
  .stats {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 16px;
    margin-top: 18px;
    padding-top: 16px;
    border-top: 1px solid #E5E7EB;
  }
  .stat-lbl {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #6B7280;
  }
  .stat-num {
    margin-top: 4px;
    font-size: 20px;
    font-weight: 600;
    color: #111827;
  }
  .stat-num.green { color: #15803D; }
  .stat-num.amber { color: #B45309; }
  .wrap {
    max-width: 900px;
    margin: 20px auto 0;
    padding: 0 24px;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .section-card {
    background: #FFFFFF;
    border: 1px solid #E5E7EB;
    border-radius: 10px;
    padding: 22px 28px;
  }
  .section-label {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: #6B7280;
    margin-bottom: 12px;
    display: flex;
    justify-content: space-between;
  }
  .group-head {
    font-size: 12px;
    font-weight: 600;
    color: #111827;
    padding: 14px 0 6px;
    display: flex;
    justify-content: space-between;
    border-bottom: 1px solid #E5E7EB;
  }
  .group-head:first-of-type { padding-top: 4px; }
  .group-head span { color: #6B7280; font-weight: 500; }
  .row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    padding: 12px 0;
    border-bottom: 1px solid #F3F4F6;
  }
  .row:last-child { border-bottom: none; }
  .fulfilled-row {
    display: grid;
    grid-template-columns: 18px minmax(0, 1fr) minmax(0, 0.9fr);
    align-items: start;
    gap: 12px;
  }
  .check-mark {
    color: #15803D;
    font-weight: 600;
    font-size: 14px;
    line-height: 1.45;
  }
  .row-main { min-width: 0; }
  .row-title { font-size: 14px; font-weight: 500; color: #111827; line-height: 1.4; }
  .row-meta { font-size: 12px; color: #6B7280; margin-top: 2px; }
  .row-detail { font-size: 13px; color: #374151; margin-top: 4px; line-height: 1.45; }
  .row-val {
    font-size: 13.5px;
    color: #374151;
    text-align: right;
    line-height: 1.45;
    word-break: break-word;
  }
  .pill {
    flex-shrink: 0;
    font-size: 12px;
    font-weight: 500;
    padding: 3px 10px;
    border-radius: 999px;
  }
  .pill.amber { background: #FFFBEB; color: #B45309; }
  .pill.neutral { background: #F3F4F6; color: #374151; }
  .empty-done {
    font-size: 14px;
    color: #15803D;
    padding: 8px 0;
  }
  .empty-muted {
    font-size: 13.5px;
    color: #6B7280;
    padding: 8px 0;
  }
  .footer {
    max-width: 900px;
    margin: 20px auto 0;
    padding: 0 24px;
    font-size: 12px;
    color: #9CA3AF;
    display: flex;
    justify-content: space-between;
  }
  @media print {
    body { background: #FFFFFF; padding: 0; }
    .hero { background: #FFFFFF; padding: 0 0 16px; }
    .hero-top, .print-btn { display: none; }
    .summary-card, .section-card { border-color: #D1D5DB; break-inside: avoid; }
  }
</style>
</head>
<body>
  <div class="hero">
    <div class="hero-inner">
      <div class="hero-top">
        <div class="brand">Evidently · Site Appraisal Checklist Overview</div>
        <button type="button" class="print-btn" onclick="window.print()">Print / Save as PDF</button>
      </div>
      <div class="summary-card">
        <div class="summary-top">
          <div>
            <h1>${esc(appraisal.customer)}</h1>
            <div class="meta">${esc(appraisal.address)} · ${esc(appraisal.scopeSummary || "Site Appraisal")} · ${esc(appraisal.consultant || "Consultant")}</div>
          </div>
          <div class="pct-block">
            <div class="pct-val">${ev.pct}%</div>
            <div class="pct-sub">${ev.reqDone} / ${ev.reqTotal} required fulfilled</div>
          </div>
        </div>
        <div class="track"><div class="fill"></div></div>
        <div class="stats">
          <div>
            <div class="stat-lbl">Fulfilled</div>
            <div class="stat-num green">${totalFulfilled}</div>
          </div>
          <div>
            <div class="stat-lbl">Left to do</div>
            <div class="stat-num ${todoItems.length > 0 ? "amber" : ""}">${todoItems.length}</div>
          </div>
          <div>
            <div class="stat-lbl">Segments signed</div>
            <div class="stat-num">${ev.lockedSegments} / ${ev.totalSegments}</div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <main class="wrap">
    <section class="section-card">
      <div class="section-label">
        <span>Left to be done</span>
        <span>${todoItems.length} item${todoItems.length === 1 ? "" : "s"}</span>
      </div>
      ${todoHtml}
    </section>

    <section class="section-card">
      <div class="section-label">
        <span>Already fulfilled</span>
        <span>${totalFulfilled} item${totalFulfilled === 1 ? "" : "s"}</span>
      </div>
      ${fulfilledHtml}
    </section>
  </main>

  <footer class="footer">
    <span>Generated by Evidently Appraisal Workbench</span>
    <span>${esc(exportedLabel)}</span>
  </footer>
</body>
</html>`;
}

$("btn-export-checklist").addEventListener("click", () => {
  const appraisal = getActiveAppraisal();
  if (!appraisal) return;
  const ev = evaluateAppraisal(appraisal);
  const html = buildChecklistOverviewHtml(appraisal, ev);
  const slug = String(appraisal.customer || appraisal.code || "appraisal")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const filename = `${slug || "evidently"}-checklist-overview.html`;
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Downloaded ${filename}`);
});

// =========================================================================
// GLOBAL CONTROLS
// =========================================================================
$("btn-back-to-list").addEventListener("click", () => showDirectory(true));
$("brand-home-link").addEventListener("click", (e) => {
  e.preventDefault();
  showDirectory(true);
});

$("dir-search").addEventListener("input", (e) => {
  state.searchQuery = e.target.value;
  renderDirectory();
});

// =========================================================================
// LIVE LOCAL PHONE -> DESKTOP SYNC (REST + SSE)
// =========================================================================
function fmtDurationMMSS(totalSec) {
  const s = Math.max(0, Math.round(Number(totalSec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function fmtVisitedTimestamp(isoStr) {
  const d = isoStr ? new Date(isoStr) : new Date();
  if (Number.isNaN(d.getTime())) return "Today";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dd}.${mm}.${yyyy} · ${hh}:${min}`;
}

function mapPhoneRoleToDesktopRole(role) {
  const low = String(role || "").toLowerCase();
  if (low.includes("homeowner") || low.includes("customer")) return "homeowner";
  if (low.includes("partner")) return "partner";
  return "consultant";
}

function buildDesktopAppraisalFromPhoneSession(session, existingAppraisal = null) {
  const segments = Array.isArray(session.segments) ? session.segments : [];
  const media = Array.isArray(session.media) ? session.media : [];
  const photos = media.filter((m) => m.type !== "video" && m.url);

  const transcript = segments.map((s, idx) => ({
    id: s.id || `ph-tr-${idx + 1}`,
    time: fmtDurationMMSS(s.timeSeconds),
    speaker: s.speaker || s.role || "Appraiser",
    role: mapPhoneRoleToDesktopRole(s.role || s.speaker),
    noise: false,
    text: s.text || "",
  }));

  const confValues = segments
    .map((s) => (typeof s.confidence === "number" ? Math.round(s.confidence * 100) : null))
    .filter((v) => v !== null);
  const avgConfidence =
    confValues.length > 0 ? Math.round(confValues.reduce((a, b) => a + b, 0) / confValues.length) : 88;

  const briefTranscript = session.brief?.transcript || "";
  const taskText = session.task || session.brief?.task || "";
  const addressText = session.address || session.siteName || "Field Site Appraisal";
  const customerText = session.ownerName || session.brief?.ownerName || session.siteName || "Field Appraisal";

  const photoTiles = photos.map((m, idx) => {
    const timeLabel = fmtDurationMMSS(m.timeSeconds);
    return {
      id: m.id || `ph-sync-${idx + 1}`,
      url: m.url,
      title: m.tag ? `${m.tag} (@ ${timeLabel})` : `Field Photo ${idx + 1} (@ ${timeLabel})`,
      qa: "pass",
      qaNote: `Captured on Phone at ${timeLabel}`,
      ocr: "",
      tags: [m.tag || "Field Capture", "Phone Sync"],
    };
  });

  // Preserve any desktop-side manual edits, deductions, locked segments & restored segments on re-sync
  const existingLocked = new Set();
  for (const b of existingAppraisal?.blocks || []) {
    for (const s of b.segments || []) {
      if (s.locked) existingLocked.add(s.id);
    }
  }
  const transcriptText = transcript.map((t) => `[${t.time}] ${t.speaker}: ${t.text}`).join("\n");

  const instantiated = officialChecklistTemplate
    ? instantiateOfficialBlocksForAppraisal(officialChecklistTemplate, {
        transcriptText,
        task: taskText,
        briefText: briefTranscript,
        photos: photoTiles,
        existingLookup: (itemId) => (existingAppraisal ? findItemAcrossAppraisal(existingAppraisal, itemId)?.item : null),
        existingLockedSegments: existingLocked,
      })
    : { blocks: [], relevantBlockIds: [], removedBlocks: [], relevantSegmentIds: [] };

  const activeScopeLabels = [...new Set(instantiated.blocks.map((b) => b.badge || b.name))];
  const codeSuffix = String(session.id || "SYNC").replace(/[^a-zA-Z0-9]/g, "").slice(-4).toUpperCase();

  return {
    id: session.id,
    isPhoneSynced: true,
    syncStage: session.syncStage || (session.verifiedByGemini ? "verified" : "stopped"),
    verifiedByGemini: Boolean(session.verifiedByGemini),
    code: `PHONE-${codeSuffix}`,
    customer: customerText,
    homeownerEmail: session.homeownerEmail || existingAppraisal?.homeownerEmail || "",
    sentEmails: Array.isArray(session.sentEmails) ? session.sentEmails : (existingAppraisal?.sentEmails || []),
    address: addressText,
    task: taskText,
    briefText: briefTranscript,
    consultant: session.consultant || "Lukas Meyer",
    visitedAt: fmtVisitedTimestamp(session.updatedAt || session.createdAt),
    templateType: "h360Offer",
    scope: activeScopeLabels.length > 0 ? activeScopeLabels : ["h360Offer"],
    scopeSummary: taskText || `Phone Sync · ${transcript.length} turns · ${photos.length} photo${photos.length === 1 ? "" : "s"}`,
    propertySummary: `${fmtDurationMMSS(session.durationSeconds)} recorded on /phone`,
    quoteValue: "Pending sizing",
    timeline: "Field capture complete",
    rawPhonePhotos: photoTiles,
    relevantBlockIds: instantiated.relevantBlockIds,
    removedBlocks: instantiated.removedBlocks,
    relevantSegmentIds: instantiated.relevantSegmentIds,
    pipelineMetrics: {
      audioDuration: fmtDurationMMSS(session.durationSeconds),
      transcriptTurns: transcript.length,
      noiseFilteredPct: 0,
      rawPhotos: photos.length,
      slottedPhotos: photos.length,
      ocrExtractions: 0,
      qaRetakes: 0,
      crossBlockSyncedFields: 0,
      aiAutofillPct: 0,
      avgConfidence,
    },
    transcript,
    blocks: instantiated.blocks,
  };
}

function upsertPhoneAppraisalInDesktop(session, { announce = false } = {}) {
  if (!session || !session.id) return;
  const idx = appraisals.findIndex((a) => a.id === session.id);
  const existing = idx >= 0 ? appraisals[idx] : null;
  const mapped = buildDesktopAppraisalFromPhoneSession(session, existing);
  if (existing?._deducedSig) mapped._deducedSig = existing._deducedSig;

  if (idx >= 0) {
    appraisals[idx] = mapped;
    // Move updated phone appraisal to top if not already there
    if (idx > 0) {
      appraisals.splice(idx, 1);
      appraisals.unshift(mapped);
    }
  } else {
    appraisals.unshift(mapped);
  }

  if (state.view === "directory") {
    renderDirectory();
  } else if (state.activeAppraisalId === mapped.id) {
    renderWorkbench();
    ensurePlacementSuggestions(mapped, { force: true });
    maybeAutoDeduceChecklist(mapped);
  } else {
    delete state.suggestionsByAppraisal[mapped.id];
  }

  if (announce && session.syncStage === "verified") {
    maybeAutoDeduceChecklist(mapped);
  }

  if (announce) {
    const label =
      session.syncStage === "verified"
        ? `Phone appraisal verified: ${mapped.customer}`
        : existing
          ? `Phone appraisal updated: ${mapped.customer}`
          : `New appraisal received from Phone: ${mapped.customer}`;
    showToast(label);
  }
}

function updateSyncStatusPill(connected, info = null) {
  state.syncConnected = connected;
  if (info) state.localInfo = info;
  const pill = $("btn-local-sync-info");
  const label = $("sync-status-label");
  if (!pill || !label) return;
  pill.classList.toggle("live", connected);
  label.textContent = connected ? "Phone Sync Live" : "Reconnecting…";
}

function renderLocalSyncModal() {
  const body = $("local-sync-body");
  if (!body) return;
  const info = state.localInfo;
  if (!info) {
    if (state.localInfoError) {
      body.innerHTML = `
        <div class="sync-url-box" style="background:var(--amber-soft);border-color:var(--amber-border)">
          <span class="sync-url-label" style="color:var(--amber)">Server Restart Required</span>
          <div style="font-size:13px;color:var(--ink);line-height:1.5">${esc(state.localInfoError)}</div>
        </div>
        <ol class="sync-steps-list">
          <li>Stop the currently running server on port <code>8081</code> (press <code>Ctrl+C</code> in its terminal).</li>
          <li>Start the updated server: <code>node app/server.mjs</code>.</li>
          <li>Reload this page — you should see a green <strong>Phone Sync Live</strong> badge and your HTTPS Phone URL.</li>
        </ol>
      `;
    } else {
      body.innerHTML = `<p>Loading local network details…</p>`;
    }
    return;
  }

  const httpsNote = info.httpsEnabled
    ? `Local HTTPS is active on port <strong>${info.httpsPort}</strong> (required for phone microphone &amp; camera).`
    : `Local HTTPS is not enabled yet. Run <code>node app/setup-local-https.mjs</code> and restart the server so your phone can use the mic and camera.`;

  let phoneQrSvg = "";
  try {
    phoneQrSvg = renderQrSvg(info.phoneUrl, { pixelSize: 184, fg: "#071B71", bg: "#FFFFFF" });
  } catch {
    phoneQrSvg = "";
  }

  const caBlock = info.caDownloadUrl
    ? `
      <div class="sync-url-box">
        <span class="sync-url-label">Optional: Trust Local CA on Phone</span>
        <a href="${esc(info.caDownloadUrl)}" class="sync-url-value">${esc(info.caDownloadUrl)}</a>
      </div>
    `
    : "";

  body.innerHTML = `
    <div class="sync-qr-row">
      ${
        phoneQrSvg
          ? `<div class="sync-qr-card" title="Scan with your phone camera">${phoneQrSvg}<span class="sync-qr-caption">Scan with Phone</span></div>`
          : ""
      }
      <div class="sync-qr-details">
        <div class="sync-url-box">
          <span class="sync-url-label">Open this URL on your Phone (same Wi-Fi)</span>
          <span class="sync-url-value">${esc(info.phoneUrl)}</span>
        </div>
        ${caBlock}
      </div>
    </div>
    <ol class="sync-steps-list">
      <li>${httpsNote}</li>
      <li>Scan the QR code with your phone camera and accept the local dev certificate warning (or install the local CA above).</li>
      <li>Record an appraisal on <code>/phone</code> and tap <strong>End Appraisal</strong> — it will appear at the top of this Desktop view immediately.</li>
    </ol>
  `;
}

async function refreshLocalInfo() {
  try {
    const infoRes = await fetch("/api/local-info", { cache: "no-store" });
    const ct = infoRes.headers.get("content-type") || "";
    if (!infoRes.ok || !ct.includes("application/json")) {
      state.localInfo = null;
      state.localInfoError =
        "The running server on this port does not expose /api/local-info yet (an older server instance is still running).";
      return null;
    }
    const info = await infoRes.json();
    state.localInfo = info;
    state.localInfoError = null;
    return info;
  } catch (err) {
    state.localInfo = null;
    state.localInfoError = `Could not reach /api/local-info (${err?.message || "network error"}).`;
    return null;
  }
}

async function openLocalSyncModal() {
  renderLocalSyncModal();
  $("local-sync-modal")?.classList.remove("hidden");
  if (!state.localInfo) {
    await refreshLocalInfo();
    renderLocalSyncModal();
  }
}

function closeLocalSyncModal() {
  $("local-sync-modal")?.classList.add("hidden");
}

$("btn-local-sync-info")?.addEventListener("click", openLocalSyncModal);
$("btn-hero-connect-phone")?.addEventListener("click", openLocalSyncModal);
$("btn-close-sync-modal")?.addEventListener("click", closeLocalSyncModal);
$("btn-done-sync-modal")?.addEventListener("click", closeLocalSyncModal);
$("local-sync-modal")?.addEventListener("click", (e) => {
  if (e.target === $("local-sync-modal")) closeLocalSyncModal();
});
$("btn-copy-phone-url")?.addEventListener("click", async () => {
  const url = state.localInfo?.phoneUrl;
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    showToast(`Copied ${url}`);
  } catch {
    showToast(url);
  }
});

async function initLocalPhoneSync() {
  try {
    const [, listRes] = await Promise.all([
      refreshLocalInfo(),
      fetch("/api/appraisals", { cache: "no-store" }),
    ]);
    const listCt = listRes.headers.get("content-type") || "";
    if (listRes.ok && listCt.includes("application/json")) {
      const data = await listRes.json();
      const list = Array.isArray(data?.appraisals) ? data.appraisals : [];
      // Insert oldest-to-newest so newest ends up first
      for (let i = list.length - 1; i >= 0; i--) {
        upsertPhoneAppraisalInDesktop(list[i], { announce: false });
      }
      syncRouteFromUrl();
    }
  } catch {
    // Offline or non-server static load; keep mock data working
  }

  if (typeof EventSource === "undefined" || window.location.search.includes("nosse=1")) return;
  try {
    const es = new EventSource("/api/appraisals/stream");
    es.addEventListener("open", () => {
      updateSyncStatusPill(true);
    });
    es.addEventListener("hello", (ev) => {
      try {
        const info = JSON.parse(ev.data);
        updateSyncStatusPill(true, info);
      } catch {
        updateSyncStatusPill(true);
      }
    });
    es.addEventListener("appraisal_upsert", (ev) => {
      try {
        const { appraisal } = JSON.parse(ev.data);
        upsertPhoneAppraisalInDesktop(appraisal, { announce: true });
      } catch {
        // ignore malformed payload
      }
    });
    es.addEventListener("appraisal_delete", (ev) => {
      try {
        const { id } = JSON.parse(ev.data);
        const idx = appraisals.findIndex((a) => a.id === id);
        if (idx >= 0) {
          appraisals.splice(idx, 1);
          if (state.activeAppraisalId === id) {
            showDirectory(true);
          } else if (state.view === "directory") {
            renderDirectory();
          }
        }
      } catch {
        // ignore
      }
    });
    es.addEventListener("error", () => {
      updateSyncStatusPill(false);
    });
  } catch {
    updateSyncStatusPill(false);
  }
}

// Initial Boot: Load Reonic's official checklist.example.en.json first (zero custom checklists)
async function bootDesktopWorkbench() {
  try {
    officialChecklistTemplate = await loadOfficialChecklistBrowser();
    for (const rawApp of INITIAL_APPRAISALS) {
      const clone = structuredClone(rawApp);
      const transcriptText = getTranscriptTextForAppraisal(clone);
      const built = instantiateOfficialBlocksForAppraisal(officialChecklistTemplate, {
        transcriptText,
        task: clone.scopeSummary || "",
        prefill: clone.prefill || {},
        lockedSegmentNames: clone.lockedSegmentNames || [],
        lockAll: Boolean(clone.lockAll),
        defaultSigner: clone.consultant || "Lukas Meyer",
        defaultCustomer: clone.customer || "Customer",
        overrideRelevantBlockIds: clone.overrideRelevantBlockIds || null,
        overrideRemovedBlocks: clone.overrideRemovedBlocks || null,
      });
      clone.blocks = built.blocks;
      clone.relevantBlockIds = built.relevantBlockIds;
      clone.removedBlocks = built.removedBlocks;
      clone.relevantSegmentIds = built.relevantSegmentIds;
      appraisals.push(clone);
    }
  } catch (err) {
    console.error("[desktop] Failed to load checklist:", err);
    showToast(`Failed to load official checklist: ${err.message}`);
  }

  syncRouteFromUrl();
  initLocalPhoneSync();
}

bootDesktopWorkbench();
