// Interactive 2D Evidence Graph View (powered by vasturiano/force-graph)
// Neutral-by-default canvas showing photo/transcript evidence, missing gaps, and contradictions.

import { buildEvidenceGraph } from "./evidence-graph-data.js?v=20261129w";

// Reuse the app's exact colour tokens (matching sidebar checkmarks, conflict pills, and neutral greys)
const COLORS = {
  bg: "#ffffff",
  filled: "#15803d",        // same green as .seg-done-check & .item .status.filled
  conflict: "#b45309",      // same amber as .conf-pill.conflict-review & .item .status.conflict
  needsHuman: "#b45309",
  missingStroke: "#9ca3af",
  transcript: "#6b7280",
  flagHigh: "#d93025",      // same red as --red
  flagMed: "#b45309",
  flagLow: "#6b7280",
  linkNormal: "#d1d5db",
  linkConflict: "#b45309",
  label: "#374151",
  accent: "#2563eb",
  photoBorder: "#e5e7eb",
  photoFallback: "#e5e7eb",
};

const FONT_FAMILY = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const HOVER_DWELL_MS = 260; // > 0.25s dwell before showing floating tooltip

function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getEndpointId(endpoint) {
  return typeof endpoint === "object" && endpoint !== null ? endpoint.id : endpoint;
}

function truncateLabel(text, max = 24) {
  const s = String(text || "").trim().replace(/\s+/g, " ");
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1).trimEnd()}…`;
}

function extractPhotoFilename(node) {
  const url = String(node?.thumbnailUrl || "");
  if (url && !url.startsWith("data:")) {
    const clean = url.split("?")[0].split("#")[0];
    const base = clean.split("/").pop();
    if (base) {
      try {
        return decodeURIComponent(base);
      } catch {
        return base;
      }
    }
  }
  return node?.photoData?.title || node?.label || "site-photo.jpg";
}

function resolveTranscriptDisplay(node, appraisal) {
  const rawQuote = String(node?.fullQuote || node?.quote || "").trim();
  const timeMatch = rawQuote.match(/^[\[(](\d{1,2}:\d{2})[\])]\s*/);
  let timestamp = String(node?.timestamp || (timeMatch ? timeMatch[1] : "")).trim();
  let cleanQuote = rawQuote
    .replace(/^[\[(]\d{1,2}:\d{2}[\])]\s*/, "")
    .replace(/^(Homeowner|Consultant|Appraiser|Partner|Customer|Speaker)\s*:\s*/i, "")
    .replace(/^["“]|["”]$/g, "")
    .trim();

  let speaker = String(node?.speaker || "").trim();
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

/**
 * Pure filter helper: keeps matching nodes PLUS their direct neighbours.
 */
export function filterEvidenceGraph(rawGraph, filterMode = "all") {
  const allNodes = rawGraph?.nodes || [];
  const allLinks = rawGraph?.links || [];

  if (!filterMode || filterMode === "all") {
    return {
      nodes: allNodes.map((n) => ({ ...n })),
      links: allLinks.map((l) => ({
        ...l,
        source: getEndpointId(l.source),
        target: getEndpointId(l.target),
      })),
    };
  }

  const seedIds = new Set();
  for (const n of allNodes) {
    if (filterMode === "conflicts") {
      if (n.type === "item" && n.status === "conflict") seedIds.add(n.id);
      if (n.type === "flag" && n.level === "high") seedIds.add(n.id);
    } else if (filterMode === "missing") {
      if (n.type === "item" && n.status === "missing") seedIds.add(n.id);
    } else if (filterMode === "flags") {
      if (n.type === "flag") seedIds.add(n.id);
      if (n.type === "item" && (n.status === "conflict" || n.status === "needs_human")) {
        seedIds.add(n.id);
      }
    }
  }

  const keptIds = new Set(seedIds);
  for (const l of allLinks) {
    const s = getEndpointId(l.source);
    const t = getEndpointId(l.target);
    if (filterMode === "conflicts" && l.conflict) {
      keptIds.add(s);
      keptIds.add(t);
    } else if (seedIds.has(s) || seedIds.has(t)) {
      keptIds.add(s);
      keptIds.add(t);
    }
  }

  const keptNodes = allNodes.filter((n) => keptIds.has(n.id)).map((n) => ({ ...n }));
  const keptLinks = allLinks
    .map((l) => ({
      ...l,
      source: getEndpointId(l.source),
      target: getEndpointId(l.target),
    }))
    .filter((l) => keptIds.has(l.source) && keptIds.has(l.target));

  return { nodes: keptNodes, links: keptLinks };
}

// Singleton portal tooltip on document.body (position: fixed, never clipped by panel overflow)
function getPortalTooltip() {
  if (typeof document === "undefined") return null;
  let el = document.getElementById("eg-portal-tooltip");
  if (!el) {
    el = document.createElement("div");
    el.id = "eg-portal-tooltip";
    el.className = "eg-tooltip";
    el.setAttribute("role", "tooltip");
    document.body.appendChild(el);
  }
  return el;
}

function hidePortalTooltip() {
  const el = typeof document !== "undefined" ? document.getElementById("eg-portal-tooltip") : null;
  if (el) el.classList.remove("is-visible");
}

// Track active controller so re-renders / view switches clean up cleanly
let activeController = null;

export function isEvidenceGraphExpanded() {
  return Boolean(activeController?.isExpanded);
}

export function closeEvidenceGraphOverlay() {
  if (activeController?.closeExpand) {
    activeController.closeExpand();
  }
}

export function destroyEvidenceGraph() {
  hidePortalTooltip();
  if (!activeController) return;
  try {
    if (activeController.isExpanded && activeController.closeExpand) {
      activeController.closeExpand({ silent: true });
    }
    if (activeController.fitTimer) clearTimeout(activeController.fitTimer);
    if (activeController.hoverDelayTimer) clearTimeout(activeController.hoverDelayTimer);
    if (activeController.driftRaf) cancelAnimationFrame(activeController.driftRaf);
    if (activeController.escHandler) {
      document.removeEventListener("keydown", activeController.escHandler);
    }
    activeController.overlayEl?.remove();
    activeController.resizeObserver?.disconnect();
    activeController.graph?._destructor?.();
  } catch {
    // ignore cleanup errors
  }
  activeController = null;
}

export function setEvidenceGraphSelectedItem(itemId) {
  if (!activeController) return;
  activeController.selectedItemId = itemId || null;
  if (itemId) activeController.selectedEvidenceNodeId = null;
  activeController.refreshCanvas?.();
}

export function setEvidenceGraphSelectedEvidence(nodeId) {
  if (!activeController) return;
  activeController.selectedEvidenceNodeId = nodeId || null;
  activeController.refreshCanvas?.();
}

export function highlightEvidenceGraphItem(itemId, { pan = true } = {}) {
  if (!activeController) return;
  const nextNodeId = itemId ? `item::${itemId}` : null;
  if (activeController.externalHighlightNodeId === nextNodeId) return;
  activeController.externalHighlightNodeId = nextNodeId;
  activeController.refreshCanvas?.();

  if (pan && nextNodeId && activeController.graph && activeController.nodeById) {
    const target = activeController.nodeById.get(nextNodeId);
    if (target && typeof target.x === "number" && typeof target.y === "number") {
      // Gently pan to keep node visible without changing zoom level
      activeController.graph.centerAt(target.x, target.y, 400);
    }
  }
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function getBaseRadius(node) {
  if (node.type === "item") {
    if (node.status === "conflict") return 8.5;
    if (node.status === "missing") return 6;
    return 6.5;
  }
  if (node.type === "flag") return 6.5;
  if (node.type === "photo") return 9; // 18px square in screen space
  return 5.5; // transcript
}

function drawCanvasLabel(ctx, text, x, y, globalScale) {
  const label = truncateLabel(text, 24);
  if (!label) return;
  const scale = Math.max(0.05, globalScale || 1);
  // Constant 11px screen size regardless of zoom
  const fontSize = 11 / scale;
  const padX = 3 / scale;
  const padY = 1.5 / scale;

  ctx.font = `500 ${fontSize}px ${FONT_FAMILY}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const textW = ctx.measureText(label).width;
  const boxW = textW + padX * 2;
  const boxH = fontSize * 1.28 + padY * 2;

  drawRoundedRectPath(ctx, x - boxW / 2, y - padY, boxW, boxH, 3 / scale);
  ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
  ctx.fill();

  ctx.fillStyle = COLORS.label;
  ctx.fillText(label, x, y);
}

function statusPillHtml(status, required) {
  if (status === "filled") {
    return `<span class="conf-pill high">Filled</span>`;
  }
  if (status === "conflict") {
    return `<span class="conf-pill conflict-review">Conflict</span>`;
  }
  if (status === "needs_human") {
    return `<span class="conf-pill conflict-review">Needs review</span>`;
  }
  return `<span class="eg-tip-pill muted">${required ? "Missing" : "Optional"}</span>`;
}

function buildTooltipHtml(node, appraisal) {
  if (!node) return "";
  if (node.type === "item") {
    const confHtml =
      typeof node.confidence === "number"
        ? `<span class="eg-tip-conf">${Math.round(node.confidence)}% confidence</span>`
        : "";
    return `
      <div class="eg-tip-title">${escHtml(node.fullTitle || node.label)}</div>
      <div class="eg-tip-value">${escHtml(node.value || "—")}</div>
      <div class="eg-tip-meta">
        ${statusPillHtml(node.status, node.required)}
        ${confHtml}
      </div>
    `;
  }
  if (node.type === "photo") {
    const filename = extractPhotoFilename(node);
    return `
      <div class="eg-tip-photo-col">
        <img class="eg-tip-thumb" src="${escHtml(node.thumbnailUrl)}" alt="${escHtml(filename)}" />
        <div class="eg-tip-filename">${escHtml(filename)}</div>
      </div>
    `;
  }
  if (node.type === "transcript") {
    const { speaker, timestamp, quote } = resolveTranscriptDisplay(node, appraisal);
    const header = timestamp ? `${speaker} · ${timestamp}` : speaker;
    return `
      <div class="eg-tip-speaker">${escHtml(header)}</div>
      <div class="eg-tip-quote-clamp">“${escHtml(quote)}”</div>
    `;
  }
  if (node.type === "flag") {
    const lvl = (node.level || "medium").toLowerCase();
    const pillHtml =
      lvl === "high"
        ? `<span class="conf-pill low">High</span>`
        : lvl === "medium"
          ? `<span class="conf-pill conflict-review">Medium</span>`
          : `<span class="eg-tip-pill muted">Low</span>`;
    return `
      <div class="eg-tip-flag-row">
        <div class="eg-tip-title">${escHtml(node.label)}</div>
        ${pillHtml}
      </div>
    `;
  }
  return "";
}

const EXPAND_ICON_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" x2="14" y1="3" y2="10"/><line x1="3" x2="10" y1="21" y2="14"/></svg>`;
const CLOSE_ICON_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" x2="6" y1="6" y2="18"/><line x1="6" x2="18" y1="6" y2="18"/></svg>`;

/**
 * Mounts or refreshes the interactive Evidence Graph inside `container`.
 */
export function mountEvidenceGraphView({
  container,
  appraisal,
  filterMode = "all",
  compact = false,
  height = 380,
  selectedItemId = null,
  selectedEvidenceNodeId = null,
  initialExpanded = false,
  onFilterChange,
  onSelectItem,
  onSelectPhoto,
  onSelectTranscript,
}) {
  destroyEvidenceGraph();
  if (!container || !appraisal) return null;

  const rawGraph = buildEvidenceGraph(
    appraisal,
    appraisal.blocks,
    appraisal.rawPhonePhotos,
    appraisal.transcript
  );

  const conflictCount = rawGraph.nodes.filter((n) => n.type === "item" && n.status === "conflict").length;
  const missingCount = rawGraph.nodes.filter((n) => n.type === "item" && n.status === "missing").length;
  const flagCount = rawGraph.nodes.filter((n) => n.type === "flag").length;
  const filtered = filterEvidenceGraph(rawGraph, filterMode);

  container.innerHTML = `
    <div class="insp-card eg-card ${compact ? "eg-compact" : ""}" id="eg-card-root">
      <div class="insp-title eg-head-row">
        <span>Evidence Graph</span>
        <div class="eg-head-actions">
          <button type="button" class="eg-fit-btn" id="btn-eg-fit" title="Fit graph to view">Fit</button>
          <button type="button" class="eg-icon-btn" id="btn-eg-expand" title="Expand graph" aria-label="Expand graph">${EXPAND_ICON_SVG}</button>
          <button type="button" class="eg-icon-btn eg-close-btn hidden" id="btn-eg-close" title="Close expanded view (Esc)" aria-label="Close expanded view">${CLOSE_ICON_SVG}</button>
        </div>
      </div>

      <div class="eg-toolbar">
        <div class="filter-pills eg-filters" role="group" aria-label="Filter evidence graph">
          <button type="button" class="filter-pill eg-pill ${filterMode === "all" ? "active" : ""}" data-eg-filter="all">
            All <span class="eg-chip-count">${rawGraph.nodes.length}</span>
          </button>
          <button type="button" class="filter-pill eg-pill ${filterMode === "conflicts" ? "active" : ""}" data-eg-filter="conflicts">
            Conflicts <span class="eg-chip-count">${conflictCount}</span>
          </button>
          <button type="button" class="filter-pill eg-pill ${filterMode === "missing" ? "active" : ""}" data-eg-filter="missing">
            Missing <span class="eg-chip-count">${missingCount}</span>
          </button>
          <button type="button" class="filter-pill eg-pill ${filterMode === "flags" ? "active" : ""}" data-eg-filter="flags">
            Flags <span class="eg-chip-count">${flagCount}</span>
          </button>
        </div>
      </div>

      <div class="eg-stage" id="eg-stage" style="height:${height}px">
        ${
          filtered.nodes.length === 0
            ? `<div class="eg-empty">No matching nodes for this filter.</div>`
            : ""
        }
      </div>

      <div class="eg-legend-row" aria-label="Graph legend">
        <span class="eg-leg-item"><span class="eg-dot filled"></span>filled</span>
        <span class="eg-leg-item"><span class="eg-dot conflict"></span>needs review</span>
        <span class="eg-leg-item"><span class="eg-dot missing"></span>missing</span>
        <span class="eg-leg-item"><span class="eg-leg-flag"></span>flag</span>
        <span class="eg-leg-item"><span class="eg-leg-photo"></span>photo</span>
        <span class="eg-leg-item"><span class="eg-leg-tr">T</span>transcript</span>
      </div>
    </div>
  `;

  const cardRoot = container.querySelector("#eg-card-root");
  const stage = container.querySelector("#eg-stage");
  const expandBtn = container.querySelector("#btn-eg-expand");
  const closeBtn = container.querySelector("#btn-eg-close");
  const tooltipEl = getPortalTooltip();

  cardRoot.querySelectorAll("[data-eg-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.egFilter;
      if (typeof onFilterChange === "function") onFilterChange(next);
    });
  });

  if (filtered.nodes.length === 0) return { rawGraph, filtered };

  const ForceGraphFn = typeof window !== "undefined" ? window.ForceGraph : null;
  if (!ForceGraphFn || !stage) {
    if (stage) {
      stage.insertAdjacentHTML(
        "afterbegin",
        `<div class="eg-empty">Could not load force-graph library.</div>`
      );
    }
    return { rawGraph, filtered };
  }

  // Fast node & neighbor lookup maps
  const nodeById = new Map();
  const neighborsById = new Map();
  for (const n of filtered.nodes) {
    nodeById.set(n.id, n);
    neighborsById.set(n.id, new Set([n.id]));
  }
  for (const l of filtered.links) {
    const s = getEndpointId(l.source);
    const t = getEndpointId(l.target);
    neighborsById.get(s)?.add(t);
    neighborsById.get(t)?.add(s);
  }

  // Preload photo thumbnails into cache
  const imgCache = new Map();
  let graphInstance = null;

  const refreshCanvas = () => {
    if (graphInstance) {
      graphInstance.nodeCanvasObject(graphInstance.nodeCanvasObject());
    }
  };

  for (const n of filtered.nodes) {
    if (n.type === "photo" && n.thumbnailUrl && !imgCache.has(n.thumbnailUrl)) {
      const entry = { img: new Image(), loaded: false, failed: false };
      entry.img.crossOrigin = "anonymous";
      entry.img.onload = () => {
        entry.loaded = true;
        refreshCanvas();
      };
      entry.img.onerror = () => {
        entry.failed = true;
      };
      entry.img.src = n.thumbnailUrl;
      imgCache.set(n.thumbnailUrl, entry);
    }
  }

  let pointerNode = null;
  let hoveredNode = null;
  let hoverDelayTimer = null;

  const clearHoverDelay = () => {
    if (hoverDelayTimer) {
      clearTimeout(hoverDelayTimer);
      hoverDelayTimer = null;
      if (activeController) activeController.hoverDelayTimer = null;
    }
  };

  const dismissHoverAndTooltip = () => {
    clearHoverDelay();
    pointerNode = null;
    const hadHover = Boolean(hoveredNode);
    hoveredNode = null;
    hidePortalTooltip();
    if (hadHover) refreshCanvas();
  };

  const positionPortalTooltip = (node) => {
    if (!tooltipEl || !node || !graphInstance) return;
    if (typeof node.x !== "number" || typeof node.y !== "number") return;
    const canvasEl = stage.querySelector("canvas");
    const rect = (canvasEl || stage).getBoundingClientRect();
    const screenPt = graphInstance.graph2ScreenCoords(node.x, node.y);
    if (!screenPt || Number.isNaN(screenPt.x) || Number.isNaN(screenPt.y)) return;

    const anchorX = rect.left + screenPt.x;
    const anchorY = rect.top + screenPt.y;

    const tw = tooltipEl.offsetWidth || 240;
    const th = tooltipEl.offsetHeight || 72;
    const margin = 8;
    const gap = 12;

    // 12px above the node; flip below if it would leave the top of the viewport
    let top = anchorY - th - gap;
    if (top < margin) {
      top = anchorY + gap;
    }
    if (top + th > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - th - margin);
    }

    // Clamp left/right to stay fully inside viewport with 8px margin
    let left = anchorX - tw / 2;
    left = Math.max(margin, Math.min(window.innerWidth - tw - margin, left));

    tooltipEl.style.left = `${Math.round(left)}px`;
    tooltipEl.style.top = `${Math.round(top)}px`;
  };

  const showPortalTooltipForNode = (node) => {
    if (!tooltipEl || !node) return;
    tooltipEl.innerHTML = buildTooltipHtml(node, appraisal);
    // Measure after DOM content is inserted (element is already in DOM with visibility/opacity)
    positionPortalTooltip(node);
    tooltipEl.classList.add("is-visible");
    // Re-position once image loads if photo tooltip changes height
    const tipImg = tooltipEl.querySelector("img");
    if (tipImg && !tipImg.complete) {
      tipImg.addEventListener("load", () => {
        if (hoveredNode && hoveredNode.id === node.id) positionPortalTooltip(node);
      }, { once: true });
    }
  };

  stage.addEventListener("mouseleave", () => {
    dismissHoverAndTooltip();
  });

  stage.addEventListener("wheel", () => {
    clearHoverDelay();
    hidePortalTooltip();
  }, { passive: true });

  const getActiveFocusNodeId = () => {
    if (hoveredNode) return hoveredNode.id;
    if (activeController?.externalHighlightNodeId) return activeController.externalHighlightNodeId;
    if (activeController?.selectedEvidenceNodeId) return activeController.selectedEvidenceNodeId;
    return null;
  };

  const isHighlightedNode = (node) => {
    const focusId = getActiveFocusNodeId();
    if (!focusId) return true;
    return neighborsById.get(focusId)?.has(node.id) ?? false;
  };

  const isHighlightedLink = (link) => {
    const focusId = getActiveFocusNodeId();
    if (!focusId) return true;
    const s = getEndpointId(link.source);
    const t = getEndpointId(link.target);
    return s === focusId || t === focusId;
  };

  const isSelectedNode = (node) => {
    if (!activeController) return false;
    if (activeController.selectedEvidenceNodeId && node.id === activeController.selectedEvidenceNodeId) {
      return true;
    }
    if (activeController.selectedItemId && node.type === "item" && node.itemId === activeController.selectedItemId) {
      return true;
    }
    return false;
  };

  // Spacious loose cluster anchors by blockId (physics unchanged)
  const uniqueBlocks = [...new Set(filtered.nodes.filter((n) => n.type === "item").map((n) => n.blockId))];
  const blockAnchors = new Map();
  const clusterRadius = Math.max(95, uniqueBlocks.length * 38);
  uniqueBlocks.forEach((bId, i) => {
    const angle = (i / Math.max(1, uniqueBlocks.length)) * Math.PI * 2 - Math.PI / 4;
    blockAnchors.set(bId, { x: Math.cos(angle) * clusterRadius, y: Math.sin(angle) * clusterRadius });
  });

  // Deterministic drift seeds per node
  filtered.nodes.forEach((n, idx) => {
    n._driftPhaseX = (idx * 1.73) % (Math.PI * 2);
    n._driftPhaseY = (idx * 2.41 + 1.1) % (Math.PI * 2);
    n._driftSpeedX = 0.45 + (idx % 5) * 0.08;
    n._driftSpeedY = 0.38 + (idx % 7) * 0.07;
  });

  const stageWidth = Math.max(240, stage.clientWidth || (compact ? 310 : 720));
  const stageHeight = height || 380;
  let hasFittedOnce = false;
  let driftStarted = false;
  let driftTime = 0;
  let lastFrameTs = 0;
  let driftRaf = null;

  const drawNodeShape = (node, ctx, globalScale) => {
    const scale = Math.max(0.05, globalScale || 1);
    const highlighted = isHighlightedNode(node);
    const isHovered = hoveredNode && hoveredNode.id === node.id;
    const isExternalFocus =
      activeController?.externalHighlightNodeId && node.id === activeController.externalHighlightNodeId;
    const selected = isSelectedNode(node);

    const hoverScale = isHovered || isExternalFocus ? 1.2 : 1;
    const baseR = getBaseRadius(node);
    const r = (baseR * hoverScale) / scale;

    ctx.save();
    ctx.globalAlpha = highlighted ? 1 : 0.2;

    let labelOffsetY = r;

    if (node.type === "item") {
      ctx.beginPath();
      ctx.arc(node.x, node.y, r, 0, Math.PI * 2, false);

      if (node.status === "missing") {
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.lineWidth = 2 / scale;
        ctx.strokeStyle = COLORS.missingStroke;
        ctx.stroke();
      } else {
        ctx.fillStyle =
          node.status === "conflict"
            ? COLORS.conflict
            : node.status === "needs_human"
              ? COLORS.needsHuman
              : COLORS.filled;
        ctx.fill();
      }

      if (isHovered) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, r + 2 / scale, 0, Math.PI * 2, false);
        ctx.lineWidth = 2 / scale;
        ctx.strokeStyle = "#111827";
        ctx.stroke();
      } else if (isExternalFocus || selected) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, r + 2 / scale, 0, Math.PI * 2, false);
        ctx.lineWidth = 2.2 / scale;
        ctx.strokeStyle = COLORS.accent;
        ctx.stroke();
      }
    } else if (node.type === "photo") {
      const size = (18 * hoverScale) / scale;
      const half = size / 2;
      const corner = 3 / scale;
      const x = node.x - half;
      const y = node.y - half;
      const cached = imgCache.get(node.thumbnailUrl);
      labelOffsetY = half;

      drawRoundedRectPath(ctx, x, y, size, size, corner);
      ctx.save();
      ctx.clip();
      if (cached && cached.loaded && !cached.failed) {
        ctx.drawImage(cached.img, x, y, size, size);
      } else {
        ctx.fillStyle = COLORS.photoFallback;
        ctx.fillRect(x, y, size, size);
      }
      ctx.restore();

      drawRoundedRectPath(ctx, x, y, size, size, corner);
      ctx.lineWidth = (isHovered || selected ? 2 : 1) / scale;
      ctx.strokeStyle = isHovered ? "#111827" : selected ? COLORS.accent : COLORS.photoBorder;
      ctx.stroke();
    } else if (node.type === "transcript") {
      ctx.beginPath();
      ctx.arc(node.x, node.y, r, 0, Math.PI * 2, false);
      ctx.fillStyle = COLORS.transcript;
      ctx.fill();
      if (isHovered || selected) {
        ctx.beginPath();
        ctx.arc(node.x, node.y, r + 2 / scale, 0, Math.PI * 2, false);
        ctx.lineWidth = 2 / scale;
        ctx.strokeStyle = isHovered ? "#111827" : COLORS.accent;
        ctx.stroke();
      }
      ctx.font = `600 ${(7.5 * hoverScale) / scale}px ${FONT_FAMILY}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#ffffff";
      ctx.fillText("T", node.x, node.y + 0.4 / scale);
    } else if (node.type === "flag") {
      ctx.beginPath();
      ctx.moveTo(node.x, node.y - r);
      ctx.lineTo(node.x + r, node.y);
      ctx.lineTo(node.x, node.y + r);
      ctx.lineTo(node.x - r, node.y);
      ctx.closePath();
      ctx.fillStyle =
        node.level === "high"
          ? COLORS.flagHigh
          : node.level === "medium"
            ? COLORS.flagMed
            : COLORS.flagLow;
      ctx.fill();
      if (isHovered || selected) {
        ctx.lineWidth = 2 / scale;
        ctx.strokeStyle = isHovered ? "#111827" : COLORS.accent;
        ctx.stroke();
      }
    }

    // Keep the canvas completely clean of text when not hovering;
    // hovering a node shows its full details in the floating portal tooltip.

    ctx.restore();
  };

  const runInitialFit = () => {
    if (!hasFittedOnce && activeController?.graph === graphInstance) {
      hasFittedOnce = true;
      graphInstance.zoomToFit(400, 24);
    }
  };

  graphInstance = ForceGraphFn()(stage)
    .width(stageWidth)
    .height(stageHeight)
    .backgroundColor(COLORS.bg)
    .graphData(filtered)
    .minZoom(0.1)
    .maxZoom(6)
    .cooldownTicks(130)
    .d3AlphaDecay(0.032)
    .d3VelocityDecay(0.35)
    .linkHoverPrecision(8)
    .linkColor((link) => {
      const base = link.conflict ? COLORS.linkConflict : COLORS.linkNormal;
      if (!getActiveFocusNodeId() || isHighlightedLink(link)) return base;
      return link.conflict ? "rgba(180, 83, 9, 0.2)" : "rgba(209, 213, 219, 0.2)";
    })
    .linkWidth((link) => (link.conflict ? 3 : 1.5))
    .linkDirectionalParticles((link) => (link.conflict ? 3 : 0))
    .linkDirectionalParticleSpeed(0.0055)
    .linkDirectionalParticleWidth(3.5)
    .linkDirectionalParticleColor(() => COLORS.linkConflict)
    .nodeCanvasObject((node, ctx, globalScale) => {
      drawNodeShape(node, ctx, globalScale);
    })
    .nodePointerAreaPaint((node, color, ctx, globalScale) => {
      const scale = Math.max(0.05, globalScale || graphInstance?.zoom?.() || 1);
      const hitR = (getBaseRadius(node) + 7) / scale;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(node.x, node.y, hitR, 0, Math.PI * 2, false);
      ctx.fill();
    })
    .onNodeHover((node) => {
      clearHoverDelay();
      pointerNode = node || null;
      stage.style.cursor = node ? "pointer" : "grab";

      if (!node) {
        if (hoveredNode) {
          hoveredNode = null;
          refreshCanvas();
        }
        hidePortalTooltip();
        return;
      }

      if (hoveredNode && hoveredNode.id === node.id) {
        positionPortalTooltip(node);
        return;
      }

      if (hoveredNode) {
        hoveredNode = null;
        hidePortalTooltip();
        refreshCanvas();
      }

      hoverDelayTimer = setTimeout(() => {
        hoverDelayTimer = null;
        if (activeController) activeController.hoverDelayTimer = null;
        if (!activeController || activeController.graph !== graphInstance) return;
        if (!pointerNode || pointerNode.id !== node.id) return;

        hoveredNode = node;
        showPortalTooltipForNode(node);
        refreshCanvas();
      }, HOVER_DWELL_MS);
      if (activeController) activeController.hoverDelayTimer = hoverDelayTimer;
    })
    .onZoom(() => {
      // Hide tooltip immediately on zoom or pan
      clearHoverDelay();
      hidePortalTooltip();
    })
    .onNodeDrag((node) => {
      clearHoverDelay();
      hidePortalTooltip();
      if (node) {
        node._baseX = node.x;
        node._baseY = node.y;
      }
    })
    .onNodeDragEnd((node) => {
      if (node) {
        node._baseX = node.x;
        node._baseY = node.y;
      }
    })
    .onBackgroundClick(() => {
      if (activeController?.selectedEvidenceNodeId) {
        activeController.selectedEvidenceNodeId = null;
        refreshCanvas();
      }
    })
    .onNodeClick((node) => {
      if (!node) return;
      dismissHoverAndTooltip();
      if (node.type === "item") {
        if (activeController) {
          activeController.selectedItemId = node.itemId;
          activeController.selectedEvidenceNodeId = null;
        }
        if (activeController?.isExpanded) {
          activeController.closeExpand?.();
        }
        refreshCanvas();
        if (typeof onSelectItem === "function") onSelectItem(node);
      } else if (node.type === "photo" || node.type === "transcript") {
        // Highlight this evidence node + all items it supports
        if (activeController) {
          activeController.selectedEvidenceNodeId = node.id;
        }
        refreshCanvas();
        const supportedIds = [...(neighborsById.get(node.id) || [])]
          .filter((id) => id.startsWith("item::"))
          .map((id) => id.slice("item::".length));
        if (node.type === "photo" && typeof onSelectPhoto === "function") {
          onSelectPhoto(node, supportedIds);
        } else if (node.type === "transcript" && typeof onSelectTranscript === "function") {
          onSelectTranscript(node, supportedIds);
        }
      } else if (node.type === "flag" && node.itemId && typeof onSelectItem === "function") {
        const linkedItem = filtered.nodes.find((n) => n.type === "item" && n.itemId === node.itemId);
        if (linkedItem) {
          if (activeController) {
            activeController.selectedItemId = linkedItem.itemId;
            activeController.selectedEvidenceNodeId = null;
          }
          if (activeController?.isExpanded) {
            activeController.closeExpand?.();
          }
          refreshCanvas();
          onSelectItem(linkedItem);
        }
      }
    })
    .onEngineStop(() => {
      // One-time zoomToFit(400, 24) once layout settles
      runInitialFit();

      // Snapshot resting coordinates for gentle floating drift
      if (!driftStarted) {
        driftStarted = true;
        for (const n of filtered.nodes) {
          n._baseX = n.x || 0;
          n._baseY = n.y || 0;
        }
        const tickDrift = (ts) => {
          if (!activeController || activeController.graph !== graphInstance) return;
          if (!lastFrameTs) lastFrameTs = ts;
          const dt = Math.min(0.05, (ts - lastFrameTs) / 1000);
          lastFrameTs = ts;

          const activeTarget = hoveredNode || pointerNode;
          const hoverDamp = activeTarget ? 0.2 : 1;
          driftTime += dt * hoverDamp;
          const amp = 1.6 * hoverDamp;

          for (const n of filtered.nodes) {
            if (typeof n._baseX !== "number") continue;
            if (activeTarget && activeTarget.id === n.id) continue;
            n.x = n._baseX + Math.sin(driftTime * n._driftSpeedX + n._driftPhaseX) * amp;
            n.y = n._baseY + Math.cos(driftTime * n._driftSpeedY + n._driftPhaseY) * amp;
          }
          driftRaf = requestAnimationFrame(tickDrift);
          if (activeController) activeController.driftRaf = driftRaf;
        };
        driftRaf = requestAnimationFrame(tickDrift);
        if (activeController) activeController.driftRaf = driftRaf;
      }
    });

  // Graph physics (preserved unchanged)
  graphInstance.d3Force("charge")?.strength(-220);
  graphInstance.d3Force("link")?.distance((link) => (link.conflict ? 88 : 74));
  graphInstance.d3Force("compactGravity", (alpha) => {
    const centerStrength = 0.025 * alpha;
    const missingRingRadius = Math.max(175, Math.min(270, 145 + filtered.nodes.length * 1.4));
    const missingRadialStrength = 0.075 * alpha;
    const clusterStrength = 0.025 * alpha;

    const nodes = filtered.nodes;
    for (const node of nodes) {
      const x = node.x || 0;
      const y = node.y || 0;

      if (node.type === "item" && node.status === "missing") {
        const dist = Math.hypot(x, y) || 1;
        const targetX = (x / dist) * missingRingRadius;
        const targetY = (y / dist) * missingRingRadius;
        node.vx += (targetX - x) * missingRadialStrength;
        node.vy += (targetY - y) * missingRadialStrength;
      } else {
        node.vx += (0 - x) * centerStrength;
        node.vy += (0 - y) * centerStrength;

        if (node.type === "item") {
          const anchor = blockAnchors.get(node.blockId);
          if (anchor) {
            node.vx += (anchor.x - x) * clusterStrength;
            node.vy += (anchor.y - y) * clusterStrength;
          }
        }
      }
    }

    const minSep = 34;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        let dx = (b.x || 0) - (a.x || 0);
        let dy = (b.y || 0) - (a.y || 0);
        let dist = Math.hypot(dx, dy);
        if (dist === 0) {
          dx = 0.5;
          dy = 0.5;
          dist = 0.707;
        }
        if (dist < minSep) {
          const push = ((minSep - dist) / dist) * 0.35 * alpha;
          const ox = dx * push;
          const oy = dy * push;
          a.vx -= ox;
          a.vy -= oy;
          b.vx += ox;
          b.vy += oy;
        }
      }
    }
  });

  // Fallback one-time zoomToFit(400, 24) if engine hasn't stopped yet
  const fitTimer = setTimeout(() => {
    runInitialFit();
  }, 2200);

  cardRoot.querySelector("#btn-eg-fit")?.addEventListener("click", () => {
    hasFittedOnce = true;
    graphInstance.zoomToFit(400, 24);
  });

  // Expand overlay (in-page modal, 90vw x 80vh, same graph instance & filters — NO Fullscreen API)
  const overlayEl = document.createElement("div");
  overlayEl.className = "eg-expand-backdrop hidden";
  overlayEl.setAttribute("role", "dialog");
  overlayEl.setAttribute("aria-modal", "true");
  overlayEl.setAttribute("aria-label", "Expanded Evidence Graph");
  overlayEl.innerHTML = `<div class="eg-expand-dialog" id="eg-expand-slot"></div>`;
  document.body.appendChild(overlayEl);
  const expandSlot = overlayEl.querySelector("#eg-expand-slot");

  let isExpanded = false;

  const syncStageDimensions = () => {
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    if (w > 100) graphInstance.width(w);
    if (h > 100) graphInstance.height(h);
  };

  const openExpand = () => {
    if (isExpanded) return;
    isExpanded = true;
    if (activeController) activeController.isExpanded = true;
    dismissHoverAndTooltip();
    cardRoot.classList.add("eg-expanded");
    expandBtn?.classList.add("hidden");
    closeBtn?.classList.remove("hidden");
    stage.style.height = "";
    expandSlot.appendChild(cardRoot);
    overlayEl.classList.remove("hidden");

    requestAnimationFrame(() => {
      syncStageDimensions();
      graphInstance.zoomToFit(400, 32);
    });
  };

  const closeExpand = ({ silent = false } = {}) => {
    if (!isExpanded) return;
    isExpanded = false;
    if (activeController) activeController.isExpanded = false;
    dismissHoverAndTooltip();
    overlayEl.classList.add("hidden");
    cardRoot.classList.remove("eg-expanded");
    expandBtn?.classList.remove("hidden");
    closeBtn?.classList.add("hidden");
    stage.style.height = `${stageHeight}px`;
    container.appendChild(cardRoot);

    if (!silent) {
      requestAnimationFrame(() => {
        syncStageDimensions();
        graphInstance.zoomToFit(400, 24);
      });
    }
  };

  expandBtn?.addEventListener("click", openExpand);
  closeBtn?.addEventListener("click", () => closeExpand());
  overlayEl.addEventListener("click", (e) => {
    if (e.target === overlayEl) closeExpand();
  });

  const escHandler = (e) => {
    if (e.key === "Escape" && isExpanded) {
      closeExpand();
    }
  };
  document.addEventListener("keydown", escHandler);

  const resizeObserver =
    typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
          syncStageDimensions();
        })
      : null;
  resizeObserver?.observe(stage);

  activeController = {
    graph: graphInstance,
    nodeById,
    resizeObserver,
    selectedItemId,
    selectedEvidenceNodeId,
    externalHighlightNodeId: null,
    isExpanded: false,
    openExpand,
    closeExpand,
    overlayEl,
    escHandler,
    refreshCanvas,
    fitTimer,
    hoverDelayTimer,
    driftRaf,
  };
  if (initialExpanded) {
    openExpand();
  }
  return { rawGraph, filtered, graph: graphInstance };
}
