// Reonic Desktop Appraisal Workbench (/desktop)
// Implements the 4-stage multimodal pipeline UX from reonic_tasks_architecture.png:
// 01 Input Sources -> 02 Multimodal Extraction -> 03 Fusion, Rules & Validation -> 04 Human Review & Sign-Off
import {
  INITIAL_APPRAISALS,
  PIPELINE_STAGES,
  RETAKE_REPLACEMENTS,
  CROSS_BLOCK_REGISTRY,
} from "/desktop-mock-data.js";
import { renderQrSvg } from "/qr-svg.js";

const appraisals = structuredClone(INITIAL_APPRAISALS);

const state = {
  view: "directory", // "directory" | "workbench"
  searchQuery: "",

  activeAppraisalId: null,
  // Workbench center mode: "segment" | "photos" | "transcript"
  centerMode: "segment",
  activeBlockId: null,
  activeSegmentId: null,
  selectedItemId: null,
  hideSmallTalk: false,
  highlightTranscriptTime: null,

  // Active signature modal target
  pendingSig: null, // { appraisalId, blockId, segmentId, itemId }
  sigHasStroke: false,

  // Local LAN sync metadata & SSE connection state
  syncConnected: false,
  localInfo: null,
  localInfoError: null,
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

function isItemFilled(item) {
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
  let nonSigReqMissing = 0;
  let conflicts = 0;
  let retakes = 0;
  let gaps = 0;
  let hiddenCount = 0;

  for (const item of seg.items) {
    if (!isItemVisible(appraisal, item)) {
      hiddenCount += 1;
      continue;
    }

    if (item.conflict && !item.conflict.resolved) conflicts += 1;
    if (!item.na && hasPhotoFail(item)) retakes += 1;

    if (item.required) {
      reqTotal += 1;
      const done = isItemFilled(item);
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
  $("topbar-breadcrumb").classList.add("hidden");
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
  state.selectedItemId = firstSeg?.items[0]?.id || null;

  if (pushUrl) {
    const targetPath = `/desktop/appraisals/${encodeURIComponent(appraisal.id)}`;
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, "", targetPath);
    }
  }

  $("view-directory").classList.remove("active");
  $("view-workbench").classList.add("active");
  $("topbar-breadcrumb").classList.remove("hidden");
  $("bc-customer-name").textContent = appraisal.customer;

  renderWorkbench();
  window.scrollTo({ top: 0, behavior: "instant" });
}

window.addEventListener("popstate", syncRouteFromUrl);

// =========================================================================
// VIEW 1: DIRECTORY RENDERING
// =========================================================================
function renderDirectory() {
  const evals = appraisals.map((a) => ({ a, ev: evaluateAppraisal(a) }));

  // KPIs: Active Appraisals & Signed
  const lockedCount = evals.filter((x) => x.ev.status === "locked").length;

  $("dir-kpi-strip").innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Active Appraisals</div>
      <div class="kpi-value-row"><span class="kpi-value">${appraisals.length}</span></div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Signed</div>
      <div class="kpi-value-row"><span class="kpi-value accent-green">${lockedCount}</span></div>
    </div>
  `;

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
  $("wb-code").textContent = appraisal.code;
  const badge = $("wb-status-badge");
  badge.className = `status-badge ${ev.status}`;
  badge.textContent = ev.statusLabel;
  $("wb-meta-line").textContent = `${appraisal.address} · ${appraisal.scopeSummary} · Consultant: ${appraisal.consultant} (${appraisal.visitedAt})`;
  $("wb-completion-pct").textContent = `${ev.pct}% (${ev.reqDone}/${ev.reqTotal})`;
  const bar = $("wb-completion-bar");
  bar.style.width = `${ev.pct}%`;
  bar.classList.toggle("done", ev.pct === 100);

  // Use wide 2-column layout when browsing Photos or Full Transcript
  const isWide = state.centerMode === "photos" || state.centerMode === "transcript";
  $("wb-body")?.classList.toggle("wide-canvas", isWide);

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

function renderSidebar(appraisal, ev) {
  const allPhotosCount = appraisal.blocks
    .flatMap((b) => b.segments)
    .flatMap((s) => s.items)
    .filter((i) => i.type === "Image")
    .reduce((acc, i) => acc + (i.photos?.length || 0), 0);

  const blocksHtml = appraisal.blocks
    .map((block) => {
      const segsHtml = block.segments
        .map((seg) => {
          const se = evaluateSegment(appraisal, seg);
          const isActive = state.centerMode === "segment" && state.activeSegmentId === seg.id;
          const shortName = seg.name.replace(/^(PV|HP):\s*/i, "");
          const flagDot =
            se.conflicts > 0
              ? `<span class="dot-alert" title="Speech↔Photo conflict"></span>`
              : se.retakes > 0 || se.gaps > 0
                ? `<span class="dot-warn" title="Retake or missing required field"></span>`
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

  $("wb-sidebar").innerHTML = `
    <div class="side-card">
      <div class="side-section-label">h360Offer Checklist Blocks</div>
      ${blocksHtml}
    </div>

    <div class="side-card">
      <div class="side-section-label">Site Media &amp; Transcript</div>
      <button type="button" class="side-nav-btn ${state.centerMode === "photos" ? "active" : ""}" data-center-mode="photos">
        <span class="side-nav-left"><span>🖼 Photos</span></span>
        <span class="side-badge">${allPhotosCount}</span>
      </button>
      <button type="button" class="side-nav-btn ${state.centerMode === "transcript" ? "active" : ""}" data-center-mode="transcript">
        <span class="side-nav-left"><span>🎙 Full Transcript</span></span>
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
      const firstVisible = seg?.items.find((i) => isItemVisible(appraisal, i));
      state.selectedItemId = firstVisible?.id || null;
      renderWorkbench();
    });
  });
}

// =========================================================================
// CENTER CANVAS MODES
// =========================================================================
function renderCanvas(appraisal, ev) {
  if (state.centerMode === "queue") {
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

function renderSegmentChecklistView(appraisal) {
  const { block, seg } = getActiveSegment(appraisal);
  if (!block || !seg) return;
  const se = evaluateSegment(appraisal, seg);

  const visibleItems = seg.items.filter((it) => isItemVisible(appraisal, it));
  const hiddenItems = seg.items.filter((it) => !isItemVisible(appraisal, it));

  const headerHtml = `
    <div class="canvas-header-card">
      <div>
        <span class="block-tag-pill" style="background:${esc(block.softBg)};color:${esc(block.color)}">
          <span class="block-dot" style="background:${esc(block.color)}"></span>
          ${esc(block.name)}
        </span>
        <h2 class="canvas-title">${esc(seg.name)}</h2>
        <p class="canvas-sub">
          ${se.reqDone} of ${se.reqTotal} required tasks completed
          ${se.hiddenCount > 0 ? ` · ${se.hiddenCount} downstream item${se.hiddenCount > 1 ? "s" : ""} hidden by Task 4 rules` : ""}
        </p>
      </div>
      ${
        seg.locked
          ? `<span class="locked-pill">🔒 Segment Signed &amp; Locked</span>`
          : se.conflicts + se.retakes + se.gaps > 0
            ? `<span class="status-badge conflicts">${se.conflicts + se.retakes + se.gaps} flag${se.conflicts + se.retakes + se.gaps > 1 ? "s" : ""} to resolve</span>`
            : `<span class="status-badge ready">Ready for Sign-Off</span>`
      }
    </div>
  `;

  const hiddenBar =
    hiddenItems.length > 0
      ? `
        <div class="hidden-rules-bar">
          <span>
            <strong>Task 4 Conditional Engine active:</strong>
            ${hiddenItems.map((h) => `<em>${esc(h.title)}</em> (${esc(h.conditionalAction?.ruleLabel || "condition false")})`).join(" · ")}
          </span>
          <span>Skipped from completion</span>
        </div>
      `
      : "";

  const itemsHtml = visibleItems.map((item) => renderChecklistItem(appraisal, block, seg, se, item)).join("");

  const canvas = $("wb-canvas");
  canvas.innerHTML = headerHtml + hiddenBar + itemsHtml;

  // Bind card selection (for Right Evidence Inspector)
  canvas.querySelectorAll("[data-select-item]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest("button, input, textarea, img")) return;
      state.selectedItemId = card.dataset.selectItem;
      canvas.querySelectorAll(".item-card").forEach((c) => {
        c.classList.toggle("selected", c.dataset.selectItem === state.selectedItemId);
      });
      renderInspector(appraisal, evaluateAppraisal(appraisal));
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
      const isSolarThermal = item.id.includes("solar-thermal");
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
    item.confidence == null ? "" : item.confidence >= 90 ? "high" : item.confidence >= 70 ? "mid" : "low";
  const confLabel =
    item.na
      ? "Marked N/A"
      : item.confidence != null
        ? `${esc(item.source || "AI")} · ${item.confidence}%`
        : esc(item.source || "Unfilled");

  const syncInfo = item.crossBlockKey ? CROSS_BLOCK_REGISTRY[item.crossBlockKey] : null;

  let bodyHtml = "";

  if (item.type === "Radio" || item.type === "Checkbox") {
    const isCheck = item.type === "Checkbox";
    bodyHtml = `
      <div class="option-grid">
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
      <textarea
        class="freetext-input"
        rows="2"
        data-freetext-item="${esc(item.id)}"
        placeholder="Enter value or inspect AI suggestion…"
        ${seg.locked || item.na ? "disabled" : ""}
      >${esc(item.value || "")}</textarea>
    `;
  } else if (item.type === "Image") {
    const photos = item.photos || [];
    const maxAtt = item.maxAttachments || 10;
    if (photos.length > 0) {
      bodyHtml = `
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
                </div>
              </div>
            `
            )
            .join("")}
        </div>
        <div style="margin-top:8px;font-size:11.5px;color:var(--ink-muted);display:flex;justify-content:space-between;align-items:center">
          <span>Routed attachments: ${photos.length} / ${maxAtt} max</span>
          ${
            !seg.locked && !item.na
              ? `<button type="button" class="link-btn" data-upload-slot="${esc(item.id)}">+ Attach additional photo</button>`
              : ""
          }
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="empty-slot-box">
          <div class="empty-slot-text">
            <strong>0 / ${maxAtt} photos attached.</strong> ${esc(item.gapPrompt || "No raw field photo matched this checklist slot.")}
          </div>
          ${
            !seg.locked && !item.na
              ? `<button type="button" class="mini-btn solid" data-upload-slot="${esc(item.id)}">+ Upload / Attach Photo</button>`
              : ""
          }
        </div>
      `;
    }
  }

  // Inline Task 5 Alert Callouts
  let alertHtml = "";
  if (hasConflict) {
    alertHtml = `
      <div class="inline-alert conflict">
        <div><strong>⚡ ${esc(item.conflict.title)}</strong></div>
        <div><strong>Spoken:</strong> ${esc(item.conflict.spokenClaim)}</div>
        <div><strong>Site Photo:</strong> ${esc(item.conflict.photoReality)}</div>
        ${
          !seg.locked
            ? `
              <div class="inline-alert-actions">
                <button type="button" class="mini-btn solid" data-resolve-conflict="${esc(item.id)}" data-accept-value="${esc(item.conflict.recommendedValue)}">
                  Accept Photo Reality (${esc(item.conflict.recommendedValue)})
                </button>
                <button type="button" class="mini-btn" data-resolve-conflict="${esc(item.id)}">
                  Mark Reviewed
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

  return `
    <article class="${cardClasses}" data-select-item="${esc(item.id)}">
      <div class="item-head">
        <div class="item-title-wrap">
          <div class="item-title-line">
            <span class="item-title">${esc(item.title)}</span>
            ${item.required ? `<span class="req-badge">Required</span>` : ""}
            ${syncInfo ? `<span class="sync-badge" title="Propagated automatically by Task 3">⇄ Synced (${syncInfo.blocks.length} blocks)</span>` : ""}
            ${item.conditionalAction ? `<span class="cond-badge" title="${esc(item.conditionalAction.ruleLabel)}">Conditional</span>` : ""}
          </div>
          ${item.description ? `<div class="item-desc">${esc(item.description)}</div>` : ""}
        </div>

        <div class="item-head-right">
          <span class="conf-pill ${confClass}">${confLabel}</span>
          ${
            !seg.locked
              ? `<button type="button" class="na-toggle ${item.na ? "active" : ""}" data-na-item="${esc(item.id)}" title="Explicitly mark item Not Applicable (Task 4)">${item.na ? "N/A ✓" : "N/A"}</button>`
              : ""
          }
        </div>
      </div>

      ${bodyHtml}
      ${alertHtml}
    </article>
  `;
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
          <div class="tr-row ${t.noise ? "is-noise" : ""}" style="${state.highlightTranscriptTime === t.time ? "border-color:var(--reonic-blue);box-shadow:0 0 0 3px rgba(28,113,239,0.14)" : ""}">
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
  for (const block of appraisal.blocks) {
    for (const seg of block.segments) {
      for (const item of seg.items) {
        if (item.type !== "Image" || !isItemVisible(appraisal, item)) continue;
        for (const ph of item.photos || []) {
          cards.push({ block, seg, item, ph });
        }
      }
    }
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
              <button type="button" class="link-btn" style="align-self:flex-start;margin-top:4px" data-jump-block="${esc(block.id)}" data-jump-seg="${esc(seg.id)}" data-jump-item="${esc(item.id)}">Open in checklist →</button>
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

function renderInspector(appraisal, ev) {
  const found = state.selectedItemId ? findItemAcrossAppraisal(appraisal, state.selectedItemId) : null;
  const item = found?.item || null;

  let evidenceHtml = "";
  if (item) {
    const syncInfo = item.crossBlockKey ? CROSS_BLOCK_REGISTRY[item.crossBlockKey] : null;
    const evidencePhotos = resolveEvidencePhotos(appraisal, item);

    evidenceHtml = `
      <div class="insp-card">
        <div class="insp-title">
          <span>AI Provenance &amp; Evidence</span>
          <span>${item.confidence != null ? `${item.confidence}% conf.` : "Manual"}</span>
        </div>
        <div class="insp-field-name">${esc(item.title)}</div>
        <div style="font-size:12px;color:var(--ink-secondary)">
          Source: <strong>${esc(item.source || "Checklist Field")}</strong>
        </div>

        ${
          item.evidence?.quote
            ? `
              <div class="quote-box">
                <div class="quote-meta">
                  <span>🎙 ${esc(item.evidence.speaker || "Speaker")}</span>
                  <button type="button" class="link-btn" data-jump-time="${esc(item.evidence.timestamp || "")}">${esc(item.evidence.timestamp || "")} →</button>
                </div>
                “${esc(item.evidence.quote)}”
              </div>
            `
            : ""
        }

        ${
          item.evidence?.visualInference
            ? `
              <div class="quote-box" style="background:var(--amber-soft);border-left-color:var(--amber)">
                <div class="quote-meta" style="color:var(--amber)"><span>👁 Visual Inference</span></div>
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
                            ? `<div class="insp-photo-label"><span>📷 Site Photo Evidence</span><span>${esc(sourceSlot)}</span></div>`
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
                          <strong>${esc(photo.title)}</strong>${photo.ocr ? ` · OCR: <code>${esc(photo.ocr)}</code>` : ""}
                        </div>
                      </div>
                    `
                  )
                  .join("")}
              </div>
            `
            : ""
        }

        ${
          syncInfo
            ? `
              <div style="border-top:1px solid var(--border-subtle);padding-top:10px">
                <div class="insp-title" style="margin-bottom:6px"><span>⇄ Cross-Block Reuse</span></div>
                <div class="sync-list">
                  ${syncInfo.blocks.map((b) => `<div class="sync-row"><span>${esc(b)}</span><strong>Synced</strong></div>`).join("")}
                </div>
              </div>
            `
            : ""
        }
      </div>
    `;
  }

  const insp = $("wb-inspector");
  insp.innerHTML =
    evidenceHtml ||
    `
      <div class="insp-card">
        <div class="insp-title"><span>AI Provenance &amp; Evidence</span></div>
        <div style="font-size:12.5px;color:var(--ink-muted);line-height:1.5">
          Select any checklist item to inspect its supporting transcript quote and site photo evidence.
        </div>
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
        tags: (el.dataset.zoomTags || "").split("|").filter(Boolean),
      });
    });
  });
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
// EXPORT VALIDATED h360Offer JSON
// =========================================================================
$("btn-export-checklist").addEventListener("click", () => {
  const appraisal = getActiveAppraisal();
  if (!appraisal) return;
  const ev = evaluateAppraisal(appraisal);
  const payload = {
    exportedAt: new Date().toISOString(),
    schema: "h360Offer",
    appraisalId: appraisal.id,
    code: appraisal.code,
    customer: appraisal.customer,
    address: appraisal.address,
    status: ev.statusLabel,
    completionPct: ev.pct,
    lockedSegments: `${ev.lockedSegments}/${ev.totalSegments}`,
    blocks: appraisal.blocks,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${appraisal.code.toLowerCase()}-h360offer.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast(`Exported ${appraisal.code}-h360offer.json`);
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

  const firstHomeowner = transcript.find((t) => t.role === "homeowner") || transcript[0] || null;
  const briefTranscript = session.brief?.transcript || "";
  const taskText = session.task || session.brief?.task || "";
  const addressText = session.address || session.siteName || "Field Site Appraisal";
  const customerText = session.ownerName || session.brief?.ownerName || session.siteName || "Field Appraisal";

  const verificationText = session.verifiedByGemini
    ? session.verificationNote || "Speakers acoustically verified with Gemini."
    : session.syncStage === "verifying"
      ? "Synced from Phone — Gemini acoustic speaker verification running…"
      : `Captured live on Phone (${transcript.length} transcript turns, ${photos.length} site photos).`;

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

  // Preserve any desktop-side manual edits/signatures on re-sync (e.g., when verification finishes)
  const prevItem = (itemId) => (existingAppraisal ? findItemAcrossAppraisal(existingAppraisal, itemId)?.item : null);
  const prevSigOverview = prevItem("phone-sig-overview");
  const prevSigPhotos = prevItem("phone-sig-photos");
  const prevSegOverviewLocked = existingAppraisal?.blocks?.[0]?.segments?.[0]?.locked || false;
  const prevSegPhotosLocked = existingAppraisal?.blocks?.[0]?.segments?.[1]?.locked || false;

  const codeSuffix = String(session.id || "SYNC").replace(/[^a-zA-Z0-9]/g, "").slice(-4).toUpperCase();

  return {
    id: session.id,
    isPhoneSynced: true,
    syncStage: session.syncStage || (session.verifiedByGemini ? "verified" : "stopped"),
    verifiedByGemini: Boolean(session.verifiedByGemini),
    code: `PHONE-${codeSuffix}`,
    customer: customerText,
    address: addressText,
    consultant: session.consultant || "Lukas Meyer",
    visitedAt: fmtVisitedTimestamp(session.updatedAt || session.createdAt),
    templateType: "h360Offer",
    scope: ["Phone Field Capture"],
    scopeSummary: taskText || `Phone Sync · ${transcript.length} turns · ${photos.length} photo${photos.length === 1 ? "" : "s"}`,
    propertySummary: `${fmtDurationMMSS(session.durationSeconds)} recorded on /phone`,
    quoteValue: "Pending sizing",
    timeline: "Field capture complete",
    pipelineMetrics: {
      audioDuration: fmtDurationMMSS(session.durationSeconds),
      transcriptTurns: transcript.length,
      noiseFilteredPct: 0,
      rawPhotos: photos.length,
      slottedPhotos: photos.length,
      ocrExtractions: 0,
      qaRetakes: 0,
      crossBlockSyncedFields: 0,
      aiAutofillPct: transcript.length > 0 ? 100 : 0,
      avgConfidence,
    },
    transcript,
    blocks: [
      {
        id: "blk-phone-capture",
        name: "Field Capture (Phone)",
        badge: "Phone",
        color: "#1C71EF",
        softBg: "#F1F5FD",
        segments: [
          {
            id: "seg-phone-overview",
            name: "Phone: Site Brief & Transcript",
            locked: prevSegOverviewLocked,
            items: [
              {
                id: "phone-site-address",
                type: "Freetext",
                title: "Site / Property Address",
                description: "Synced from the /phone appraisal session header and pre-brief.",
                required: true,
                value: prevItem("phone-site-address")?.value || addressText,
                na: prevItem("phone-site-address")?.na || false,
                source: "Phone Sync",
                confidence: 100,
                evidence: briefTranscript
                  ? { quote: briefTranscript, timestamp: "00:00", speaker: "Consultant" }
                  : undefined,
              },
              {
                id: "phone-scope-task",
                type: "Freetext",
                title: "Appraisal Scope & Pre-Brief",
                description: "Customer goal or pre-appraisal task captured before walkthrough.",
                required: false,
                value: prevItem("phone-scope-task")?.value || taskText || briefTranscript || "",
                na: prevItem("phone-scope-task")?.na || false,
                source: briefTranscript ? "Voice Anchor Brief" : "Phone Sync",
                confidence: briefTranscript ? 94 : 85,
                evidence: firstHomeowner
                  ? { quote: firstHomeowner.text, timestamp: firstHomeowner.time, speaker: firstHomeowner.speaker }
                  : undefined,
              },
              {
                id: "phone-verification-summary",
                type: "Freetext",
                title: "Transcript & Acoustic Verification Status",
                description: "Automatically updated when Gemini acoustic diarization finishes on the phone.",
                required: true,
                value: verificationText,
                na: prevItem("phone-verification-summary")?.na || false,
                source: session.verifiedByGemini ? "Gemini Acoustic + Decision-1" : "Live Gradium ASR",
                confidence: avgConfidence,
                evidence: firstHomeowner
                  ? { quote: firstHomeowner.text, timestamp: firstHomeowner.time, speaker: firstHomeowner.speaker }
                  : undefined,
              },
              {
                id: "phone-sig-overview",
                type: "Signature",
                title: "Consultant's review signature",
                description: "Confirm the synced phone transcript and site notes before offer preparation.",
                required: true,
                locksSegment: true,
                signingPersonType: "User",
                signed: prevSigOverview?.signed || false,
                signedBy: prevSigOverview?.signedBy || "",
                signedAt: prevSigOverview?.signedAt || "",
              },
            ],
          },
          {
            id: "seg-phone-photos",
            name: "Phone: Captured Site Photos",
            locked: prevSegPhotosLocked,
            items: [
              {
                id: "phone-site-photos",
                type: "Image",
                title: "Site photos from Phone",
                description: "All photos snapped or uploaded during the phone walkthrough.",
                required: false,
                maxAttachments: 20,
                na: prevItem("phone-site-photos")?.na || false,
                source: "Phone Camera",
                confidence: photos.length > 0 ? 98 : null,
                gapPrompt: "No photos were attached during this phone appraisal.",
                photos: photoTiles,
              },
              {
                id: "phone-sig-photos",
                type: "Signature",
                title: "Photo completeness sign-off",
                description: "Confirm captured field photos are clear and usable.",
                required: false,
                locksSegment: true,
                signingPersonType: "User",
                signed: prevSigPhotos?.signed || false,
                signedBy: prevSigPhotos?.signedBy || "",
                signedAt: prevSigPhotos?.signedAt || "",
              },
            ],
          },
        ],
      },
    ],
  };
}

function upsertPhoneAppraisalInDesktop(session, { announce = false } = {}) {
  if (!session || !session.id) return;
  const idx = appraisals.findIndex((a) => a.id === session.id);
  const existing = idx >= 0 ? appraisals[idx] : null;
  const mapped = buildDesktopAppraisalFromPhoneSession(session, existing);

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

  if (typeof EventSource === "undefined") return;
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

// Initial Boot
syncRouteFromUrl();
initLocalPhoneSync();
