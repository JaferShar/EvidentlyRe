// Reonic Smart Checklist — Easy 6-Item Mock & Live Gemini Multimodal Deduction
// Designed to be understandable at first glance:
//   Red   = Contradiction (Speech vs Photo) -> 1-click resolution
//   Amber = Missing required info           -> Inline fill or N/A
//   Green = Auto-deduced & verified         -> Calm 1-line rows (click to inspect proof / edit)

const EASY_CHECKLIST_TEMPLATE = [
  {
    id: "pv-size",
    blockId: "blk-pv",
    blockName: "PV",
    blockColor: "#24A148",
    segmentId: "seg-pv-basic",
    segmentName: "Basic customer information",
    section: "Solar (PV)",
    type: "Radio",
    title: "Desired PV system size",
    description: "Target kWp size the homeowner wants on the roof.",
    required: true,
    options: ["< 5 kWp", "5-7 kWp", "7-10 kWp", "10-15 kWp", "As much as possible"],
  },
  {
    id: "roof-tile",
    blockId: "blk-pv",
    blockName: "PV",
    blockColor: "#24A148",
    segmentId: "seg-pv-roof",
    segmentName: "Roof planning",
    section: "Solar (PV)",
    type: "Radio",
    title: "Roof tile type",
    description: "Identified from roof close-up photo or inspection.",
    required: true,
    options: ["Beaver tail", "Flat tile", "Pantile", "Frankfurt pan tile", "Other"],
  },
  {
    id: "meter-replace",
    blockId: "blk-pv",
    blockName: "PV",
    blockColor: "#24A148",
    segmentId: "seg-pv-meter",
    segmentName: "Meter cabinet",
    section: "Electrical",
    type: "Radio",
    title: "Meter cabinet needs replacement?",
    description: "Must meet VDE-AR-N 4100 (modern breaker cabinet, no wooden backboard or porcelain fuses).",
    required: true,
    options: ["Yes", "No", "Not sure"],
  },
  {
    id: "meter-photo",
    blockId: "blk-pv",
    blockName: "PV",
    blockColor: "#24A148",
    segmentId: "seg-pv-meter",
    segmentName: "Meter cabinet",
    section: "Electrical",
    type: "Image",
    title: "Open meter cabinet photo",
    description: "Clear photo showing the open meter cabinet internals.",
    required: true,
  },
  {
    id: "hot-water",
    blockId: "blk-hp",
    blockName: "Heat pump",
    blockColor: "#1C71EF",
    segmentId: "seg-hp-basic",
    segmentName: "Basic planning information",
    section: "Heat Pump",
    type: "Checkbox",
    title: "Current hot water supply",
    description: "Select all hot water systems currently installed.",
    required: false,
    options: ["Hot water storage tank", "Instantaneous water heater"],
  },
  {
    id: "boiler-passage",
    blockId: "blk-hp",
    blockName: "Heat pump",
    blockColor: "#1C71EF",
    segmentId: "seg-hp-indoor",
    segmentName: "Indoor technical feasibility",
    section: "Heat Pump",
    type: "Freetext",
    title: "Narrowest passage to boiler room",
    description: "Width × height of the narrowest door or staircase on the delivery path.",
    required: true,
    placeholder: "e.g. 84 cm wide × 196 cm high",
  },
];

const SCENARIOS = [
  {
    id: "mixed",
    label: "1. Mixed (Test All States)",
    project: "Becker House · Lindenallee 14",
    transcript: [
      "[00:14] Consultant: Let's go through the basics for your solar and heat pump offer.",
      "[00:22] Homeowner: We're hoping for around 10 to 12 kWp of solar on the roof.",
      "[00:48] Consultant: How is your hot water currently supplied?",
      "[00:55] Homeowner: Mostly from the hot water storage tank next to the boiler, plus a small instantaneous water heater under the guest bathroom sink.",
      "[01:30] Consultant: What about the meter cabinet downstairs — do you think it needs replacing?",
      "[01:36] Homeowner: No, it was updated some years ago, it's totally fine — no replacement needed.",
    ].join("\n"),
    photos: [
      {
        id: "photo-tile",
        title: "Roof tile close-up",
        url: "/assets/photos/Gemini_Generated_Image_ud0zlwud0zlwud0z.jpeg",
      },
      {
        id: "photo-cabinet",
        title: "Open meter cabinet",
        url: "/assets/photos/Gemini_Generated_Image_jjtt1yjjtt1yjjtt.jpeg",
      },
      {
        id: "photo-boiler",
        title: "Basement gas boiler",
        url: "/assets/photos/Gemini_Generated_Image_xue694xue694xue6.jpeg",
      },
    ],
    // Instant pre-deduced state so the user sees the UX immediately on load
    initialDeductions: {
      "pv-size": {
        status: "auto_filled",
        value: "10-15 kWp",
        source: "transcript",
        confidence: 96,
        evidenceQuote: '[00:22] Homeowner: "around 10 to 12 kWp of solar on the roof."',
      },
      "roof-tile": {
        status: "auto_filled",
        value: "Frankfurt pan tile",
        source: "photo",
        confidence: 97,
        matchedPhotoIds: ["photo-tile"],
        visualNote: "Grey interlocking concrete wave tiles (Frankfurter Pfanne) clearly visible in close-up photo.",
      },
      "meter-replace": {
        status: "contradiction",
        value: "Yes",
        source: "both",
        confidence: 82,
        matchedPhotoIds: ["photo-cabinet"],
        spokenValue: "No",
        spokenReason: '[01:36] Homeowner: "Updated some years ago, totally fine — no replacement needed."',
        photoValue: "Yes",
        photoReason: "Photo shows a vintage wooden backboard, 8 porcelain Diazed fuses & an old Ferraris disc meter — requires VDE-AR-N 4100 replacement.",
        recommendedValue: "Yes",
      },
      "meter-photo": {
        status: "auto_filled",
        value: "1 photo routed",
        source: "photo",
        confidence: 95,
        matchedPhotoIds: ["photo-cabinet"],
        visualNote: "Automatically matched open meter cabinet photo to this required upload slot.",
      },
      "boiler-passage": {
        status: "missing",
        value: "",
        source: "none",
        confidence: 0,
        missingHint: "Not mentioned in the transcript or visible in any photo. Enter width × height or mark N/A.",
      },
      "hot-water": {
        status: "auto_filled",
        values: ["Hot water storage tank", "Instantaneous water heater"],
        source: "transcript",
        confidence: 95,
        evidenceQuote: '[00:55] Homeowner: "hot water storage tank next to the boiler, plus a small instantaneous water heater."',
      },
    },
  },
  {
    id: "clean",
    label: "2. All Clear",
    project: "Weber House · Sonnenweg 8",
    transcript: [
      "[00:10] Homeowner: Put as much solar on the roof as possible, please.",
      "[00:35] Consultant: I checked the meter cabinet — vintage wooden board and porcelain fuses, so yes, replacement is definitely required.",
      "[00:44] Homeowner: Makes sense, let's replace it.",
      "[01:05] Consultant: Measuring the narrowest cellar doorway to the boiler room: 86 cm wide by 198 cm high.",
      "[01:22] Homeowner: Hot water comes purely from the hot water storage tank.",
    ].join("\n"),
    photos: [
      {
        id: "photo-tile",
        title: "Roof tile close-up",
        url: "/assets/photos/Gemini_Generated_Image_ud0zlwud0zlwud0z.jpeg",
      },
      {
        id: "photo-cabinet",
        title: "Open meter cabinet",
        url: "/assets/photos/Gemini_Generated_Image_jjtt1yjjtt1yjjtt.jpeg",
      },
    ],
    initialDeductions: {
      "pv-size": {
        status: "auto_filled",
        value: "As much as possible",
        source: "transcript",
        confidence: 98,
        evidenceQuote: '[00:10] Homeowner: "Put as much solar on the roof as possible."',
      },
      "roof-tile": {
        status: "auto_filled",
        value: "Frankfurt pan tile",
        source: "photo",
        confidence: 97,
        matchedPhotoIds: ["photo-tile"],
        visualNote: "Concrete wave profile (Frankfurter Pfanne) detected in roof close-up.",
      },
      "meter-replace": {
        status: "auto_filled",
        value: "Yes",
        source: "both",
        confidence: 99,
        matchedPhotoIds: ["photo-cabinet"],
        evidenceQuote: '[00:35] Consultant: "vintage wooden board and porcelain fuses, replacement is required."',
        visualNote: "Confirmed by photo: wooden backboard & porcelain fuses.",
      },
      "meter-photo": {
        status: "auto_filled",
        value: "1 photo routed",
        source: "photo",
        confidence: 96,
        matchedPhotoIds: ["photo-cabinet"],
        visualNote: "Open meter cabinet photo automatically attached.",
      },
      "boiler-passage": {
        status: "auto_filled",
        value: "86 cm wide × 198 cm high (cellar doorway)",
        source: "transcript",
        confidence: 97,
        evidenceQuote: '[01:05] Consultant: "narrowest cellar doorway to the boiler room: 86 cm wide by 198 cm high."',
      },
      "hot-water": {
        status: "auto_filled",
        values: ["Hot water storage tank"],
        source: "transcript",
        confidence: 96,
        evidenceQuote: '[01:22] Homeowner: "Hot water comes purely from the hot water storage tank."',
      },
    },
  },
  {
    id: "sparse",
    label: "3. Missing + Conflict",
    project: "Keller House · Gartenstr. 3",
    transcript: [
      "[00:15] Homeowner: We want maybe 7 to 10 kWp on the roof.",
      "[00:40] Homeowner: The roof has classic beaver tail clay tiles.",
      "[01:10] Consultant: Okay, let's check the basement next.",
    ].join("\n"),
    photos: [
      {
        id: "photo-tile",
        title: "Roof tile close-up",
        url: "/assets/photos/Gemini_Generated_Image_ud0zlwud0zlwud0z.jpeg",
      },
    ],
    initialDeductions: {
      "pv-size": {
        status: "auto_filled",
        value: "7-10 kWp",
        source: "transcript",
        confidence: 93,
        evidenceQuote: '[00:15] Homeowner: "We want maybe 7 to 10 kWp on the roof."',
      },
      "roof-tile": {
        status: "contradiction",
        value: "Frankfurt pan tile",
        source: "both",
        confidence: 88,
        matchedPhotoIds: ["photo-tile"],
        spokenValue: "Beaver tail",
        spokenReason: '[00:40] Homeowner: "The roof has classic beaver tail clay tiles."',
        photoValue: "Frankfurt pan tile",
        photoReason: "Roof close-up clearly shows interlocking grey concrete wave tiles (Frankfurter Pfanne), not flat rounded beaver-tail tiles.",
        recommendedValue: "Frankfurt pan tile",
      },
      "meter-replace": {
        status: "missing",
        value: "",
        source: "none",
        confidence: 0,
        missingHint: "Meter cabinet was not discussed or photographed yet.",
      },
      "meter-photo": {
        status: "missing",
        value: "",
        source: "none",
        confidence: 0,
        missingHint: "No open meter cabinet photo found in site photos. Upload or take one.",
      },
      "boiler-passage": {
        status: "missing",
        value: "",
        source: "none",
        confidence: 0,
        missingHint: "Passage dimensions to boiler room were not recorded.",
      },
      "hot-water": {
        status: "missing",
        values: [],
        source: "none",
        confidence: 0,
        missingHint: "Optional — hot water supply not mentioned yet.",
      },
    },
  },
];

// =========================================================
// APP STATE
// =========================================================
const state = {
  variant: "triage", // "triage" | "hierarchy"
  scenarioId: SCENARIOS[0].id,
  projectName: SCENARIOS[0].project,
  transcript: SCENARIOS[0].transcript,
  photos: structuredClone(SCENARIOS[0].photos),
  items: [],
  sortMode: "attention", // "attention" | "order"
  filterStatus: "all", // "all" | "contradiction" | "missing" | "auto_filled"
  expandedIds: new Set(),
  // Hierarchy drill-down navigation state
  hierBlockId: null,
  hierExpandedSegIds: new Set(),
  hierItemId: null,
  inputsHidden: false,
  isDeducing: false,
  lastDeduceNote: "Pre-loaded instant preview · Click to run live Gemini 4",
  signed: false,
  signedBy: "",
  signedAt: "",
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
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
}

// =========================================================
// LOAD SCENARIO & NORMALIZE ITEMS
// =========================================================
function buildItemsFromDeductions(deductionsMap) {
  return EASY_CHECKLIST_TEMPLATE.map((tpl) => {
    const d = deductionsMap[tpl.id] || {};
    return {
      ...structuredClone(tpl),
      status: d.status || "missing", // "auto_filled" | "contradiction" | "missing"
      value: d.value ?? "",
      values: Array.isArray(d.values) ? [...d.values] : [],
      matchedPhotoIds: Array.isArray(d.matchedPhotoIds) ? [...d.matchedPhotoIds] : [],
      source: d.source || "none", // "transcript" | "photo" | "both" | "manual" | "none"
      confidence: d.confidence ?? 0,
      calibrated: Boolean(d.calibrated),
      calibrationMethod: d.calibrationMethod || "",
      contradictionProb: typeof d.contradictionProb === "number" ? d.contradictionProb : null,
      probabilities: d.probabilities || null,
      groundingChecks: d.groundingChecks || null,
      evidenceQuote: d.evidenceQuote || "",
      visualNote: d.visualNote || "",
      spokenValue: d.spokenValue || "",
      spokenReason: d.spokenReason || "",
      photoValue: d.photoValue || "",
      photoReason: d.photoReason || "",
      recommendedValue: d.recommendedValue || "",
      missingHint: d.missingHint || "Not found in transcript or photos.",
      na: false,
    };
  });
}

function loadScenario(scenarioId) {
  const sc = SCENARIOS.find((s) => s.id === scenarioId) || SCENARIOS[0];
  state.scenarioId = sc.id;
  state.projectName = sc.project;
  state.transcript = sc.transcript;
  state.photos = structuredClone(sc.photos);
  state.items = buildItemsFromDeductions(sc.initialDeductions);
  state.filterStatus = "all";
  state.expandedIds.clear();
  state.hierBlockId = null;
  state.hierExpandedSegIds.clear();
  state.hierItemId = null;
  state.signed = false;
  state.signedBy = "";
  state.signedAt = "";
  state.lastDeduceNote = "Pre-loaded instant preview · Click to run live Gemini 4";

  $("transcript-input").value = state.transcript;
  renderAll();
}

// =========================================================
// LIVE MULTIMODAL GEMINI DEDUCTION
// =========================================================
async function runLiveGeminiDeduction() {
  if (state.isDeducing) return;
  state.isDeducing = true;
  state.transcript = $("transcript-input").value;
  state.signed = false;
  renderDeduceButton();

  const startedAt = performance.now();
  try {
    const payload = {
      items: EASY_CHECKLIST_TEMPLATE,
      transcript: state.transcript,
      photos: state.photos.map((p) => ({
        id: p.id,
        title: p.title,
        url: p.url || "",
        dataBase64: p.dataBase64 || "",
        mimeType: p.mimeType || "image/jpeg",
      })),
    };

    const res = await fetch("/api/checklist/deduce", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }

    const byId = {};
    for (const r of data.results || []) {
      byId[r.itemId] = r;
    }

    state.items = buildItemsFromDeductions(byId);
    state.filterStatus = "all";
    state.expandedIds.clear();

    const elapsedSec = ((performance.now() - startedAt) / 1000).toFixed(1);
    const calTag =
      data.calibrationModel === "gemini-decision-1"
        ? ` + calibrated by gemini-decision-1`
        : "";
    state.lastDeduceNote = `Deduced live with ${data.model || "Gemini 4"}${calTag} in ${elapsedSec}s`;
    showToast(`Checklist deduced & calibrated in ${elapsedSec}s`);
  } catch (err) {
    console.error("[checklist] Gemini deduction failed:", err);
    state.lastDeduceNote = `Live call failed: ${err.message}`;
    showToast(`Gemini error: ${err.message}`);
  } finally {
    state.isDeducing = false;
    renderAll();
  }
}

// =========================================================
// EVALUATION HELPERS
// =========================================================
function getPhotoById(id) {
  return state.photos.find((p) => p.id === id) || null;
}

function getEffectiveStatus(item) {
  if (item.na) return "auto_filled";
  if (item.status === "contradiction") return "contradiction";
  if (item.type === "Radio") return item.value ? "auto_filled" : "missing";
  if (item.type === "Freetext") return item.value && item.value.trim() ? "auto_filled" : "missing";
  if (item.type === "Image") return item.matchedPhotoIds.length > 0 ? "auto_filled" : "missing";
  if (item.type === "Checkbox") return item.values.length > 0 ? "auto_filled" : item.required ? "missing" : "auto_filled";
  return item.status;
}

function getDisplayValue(item) {
  if (item.na) return "Marked N/A";
  if (item.type === "Checkbox") {
    return item.values.length ? item.values.join(" · ") : "None selected (optional)";
  }
  if (item.type === "Image") {
    const count = item.matchedPhotoIds.length;
    return count ? `${count} photo${count > 1 ? "s" : ""} attached` : "No photo";
  }
  return item.value || "—";
}

function getSourceLabel(item) {
  if (item.na) return "N/A";
  if (item.source === "manual") return "✓ Confirmed";
  if (item.source === "photo") return "📷 Photo";
  if (item.source === "both") return "🎙 + 📷 Verified";
  if (item.source === "transcript") {
    const tsMatch = item.evidenceQuote.match(/\[(\d{2}:\d{2})\]/);
    return tsMatch ? `🎙 ${tsMatch[1]}` : "🎙 Transcript";
  }
  return "Optional";
}

function evaluateChecklist() {
  let contradictions = 0;
  let missing = 0;
  let verified = 0;
  let requiredBlockers = 0;

  for (const item of state.items) {
    const st = getEffectiveStatus(item);
    if (st === "contradiction") {
      contradictions += 1;
      requiredBlockers += 1;
    } else if (st === "missing") {
      missing += 1;
      if (item.required) requiredBlockers += 1;
    } else {
      verified += 1;
    }
  }

  return {
    total: state.items.length,
    contradictions,
    missing,
    verified,
    requiredBlockers,
    canSign: requiredBlockers === 0 && contradictions === 0,
  };
}

// =========================================================
// RENDERING
// =========================================================
function renderAll() {
  const isHierarchy = state.variant === "hierarchy";

  // Variant buttons
  document.querySelectorAll("[data-variant]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.variant === state.variant);
  });

  // Rule 1: Disable show inputs in Hierarchy variant
  $("btn-toggle-inputs").classList.toggle("hidden", isHierarchy);
  $("main-layout").classList.toggle("inputs-collapsed", isHierarchy || state.inputsHidden);

  // Rule 3: No view-switching toggle in Hierarchy variant (strict checklist order)
  document.querySelector(".view-toggle")?.classList.toggle("hidden", isHierarchy);

  renderScenarioSwitcher();
  renderRailPhotos();
  renderDeduceButton();
  renderHealthHeader();
  renderChecklistBody();
  renderSignoffCard();
}

function renderScenarioSwitcher() {
  $("scenario-switcher").innerHTML = SCENARIOS.map(
    (sc) => `
      <button type="button" class="scenario-btn ${state.scenarioId === sc.id ? "active" : ""}" data-scenario="${esc(sc.id)}">
        ${esc(sc.label)}
      </button>
    `
  ).join("");

  $("scenario-switcher").querySelectorAll("[data-scenario]").forEach((btn) => {
    btn.addEventListener("click", () => loadScenario(btn.dataset.scenario));
  });
}

function renderRailPhotos() {
  $("photo-count").textContent = String(state.photos.length);
  const el = $("rail-photos");
  if (state.photos.length === 0) {
    el.innerHTML = `<div style="grid-column:1/-1;font-size:12px;color:var(--ink-3);padding:10px;border:1px dashed var(--line);border-radius:10px;text-align:center">No site photos attached</div>`;
    return;
  }

  el.innerHTML = state.photos
    .map(
      (ph) => `
      <div class="rail-photo-item" data-zoom-id="${esc(ph.id)}" title="${esc(ph.title)}">
        <img src="${esc(ph.dataBase64 || ph.url)}" alt="${esc(ph.title)}" />
        <div class="rail-photo-cap">${esc(ph.title)}</div>
        <button type="button" class="rail-photo-del" data-del-photo="${esc(ph.id)}" aria-label="Remove photo">✕</button>
      </div>
    `
    )
    .join("");

  el.querySelectorAll("[data-del-photo]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.dataset.delPhoto;
      state.photos = state.photos.filter((p) => p.id !== id);
      state.items.forEach((it) => {
        it.matchedPhotoIds = it.matchedPhotoIds.filter((pid) => pid !== id);
      });
      renderAll();
    });
  });

  el.querySelectorAll("[data-zoom-id]").forEach((tile) => {
    tile.addEventListener("click", () => {
      const ph = getPhotoById(tile.dataset.zoomId);
      if (ph) openPhotoModal(ph);
    });
  });
}

function renderDeduceButton() {
  const btn = $("btn-deduce");
  btn.disabled = state.isDeducing;
  btn.classList.toggle("loading", state.isDeducing);
  $("btn-deduce-label").textContent = state.isDeducing
    ? "Reading transcript & photos…"
    : "Deduce Checklist with Gemini";
  $("deduce-meta").textContent = state.lastDeduceNote;
}

function renderHealthHeader() {
  const ev = evaluateChecklist();
  const circumference = 2 * Math.PI * 26; // 163.36
  const ratio = ev.total > 0 ? ev.verified / ev.total : 1;
  const ring = $("ring-fg");
  ring.style.strokeDashoffset = String(circumference * (1 - ratio));
  ring.classList.toggle("all-done", ev.canSign);
  $("ring-text").textContent = `${ev.verified}/${ev.total}`;

  $("health-eyebrow").textContent = `${state.projectName} · Simple Mock Checklist (${ev.total} items)`;

  const attentionCount = ev.contradictions + ev.missing;
  if (state.signed) {
    $("health-headline").textContent = "Signed & ready to export";
    $("health-sub").textContent = `Confirmed by ${state.signedBy} (${state.signedAt}). All ${ev.total} checklist items locked.`;
  } else if (attentionCount === 0) {
    $("health-headline").textContent = "Everything looks great — ready to sign";
    $("health-sub").textContent = `All ${ev.total} items automatically deduced or confirmed with zero contradictions.`;
  } else {
    const parts = [];
    if (ev.contradictions > 0) parts.push(`${ev.contradictions} contradiction${ev.contradictions > 1 ? "s" : ""}`);
    if (ev.missing > 0) parts.push(`${ev.missing} missing item${ev.missing > 1 ? "s" : ""}`);
    $("health-headline").textContent = `${attentionCount} item${attentionCount > 1 ? "s" : ""} need${attentionCount === 1 ? "s" : ""} a quick look`;
    $("health-sub").textContent = `${ev.verified} auto-filled automatically from transcript & photos · resolve ${parts.join(" and ")} below.`;
  }

  // Sort buttons
  document.querySelectorAll(".vt-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.sort === state.sortMode);
  });

  // 3 Traffic-light counters
  const pills = [
    {
      key: "contradiction",
      cls: "red",
      label: "Contradictions",
      count: ev.contradictions,
      hasItems: ev.contradictions > 0,
    },
    {
      key: "missing",
      cls: "amber",
      label: "Missing",
      count: ev.missing,
      hasItems: ev.missing > 0,
    },
    {
      key: "auto_filled",
      cls: "green",
      label: "Auto-Filled",
      count: ev.verified,
      hasItems: ev.verified > 0,
    },
  ];

  $("traffic-bar").innerHTML = pills
    .map(
      (p) => `
      <button
        type="button"
        class="traffic-pill ${p.cls} ${p.hasItems ? "has-items" : "muted"} ${state.variant === "triage" && state.filterStatus === p.key ? "selected" : ""}"
        data-filter="${p.key}"
        title="${state.variant === "hierarchy" && p.hasItems ? `Jump to ${p.label.toLowerCase()}` : `Filter by ${p.label.toLowerCase()}`}"
      >
        <span class="traffic-left">
          <span class="traffic-dot"></span>
          <span class="traffic-label">${p.label}</span>
        </span>
        <span class="traffic-count">${p.count}</span>
      </button>
    `
    )
    .join("");

  $("traffic-bar").querySelectorAll("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.filter;
      if (state.variant === "hierarchy") {
        // In Hierarchy view, clicking a status pill jumps straight to the first matching item!
        const match = state.items.find((it) => getEffectiveStatus(it) === k);
        if (!match) return;
        state.hierBlockId = match.blockId;
        state.hierExpandedSegIds.add(match.segmentId);
        state.hierItemId = match.id;
        renderChecklistBody();
        return;
      }
      state.filterStatus = state.filterStatus === k ? "all" : k;
      renderHealthHeader();
      renderChecklistBody();
    });
  });
}

function renderChecklistBody() {
  const container = $("checklist-body");
  if (state.variant === "hierarchy") {
    renderHierarchyView(container);
    return;
  }
  const filtered = state.items.filter((it) => {
    if (state.filterStatus === "all") return true;
    return getEffectiveStatus(it) === state.filterStatus;
  });

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="verified-stack" style="padding:28px;text-align:center;color:var(--ink-2);font-size:13.5px">
        Nothing in this filter. <button type="button" class="text-btn" id="btn-clear-filter">Show all items</button>
      </div>
    `;
    $("btn-clear-filter")?.addEventListener("click", () => {
      state.filterStatus = "all";
      renderHealthHeader();
      renderChecklistBody();
    });
    return;
  }

  if (state.sortMode === "attention") {
    const conflicts = filtered.filter((it) => getEffectiveStatus(it) === "contradiction");
    const missing = filtered.filter((it) => getEffectiveStatus(it) === "missing");
    const verified = filtered.filter((it) => getEffectiveStatus(it) === "auto_filled");

    let html = "";

    if (conflicts.length > 0 || missing.length > 0) {
      html += `
        <section class="section-group">
          <div class="section-heading">
            <span class="section-heading-left urgent">Needs Your Decision (${conflicts.length + missing.length})</span>
            <span class="section-note">1-click fixes — everything else is already done</span>
          </div>
          ${conflicts.map(renderConflictCard).join("")}
          ${missing.map(renderMissingCard).join("")}
        </section>
      `;
    }

    if (verified.length > 0) {
      html += `
        <section class="section-group">
          <div class="section-heading">
            <span class="section-heading-left ok">Automatically Deduced &amp; Verified (${verified.length})</span>
            <span class="section-note">Click any row to view proof or edit</span>
          </div>
          <div class="verified-stack">
            ${verified.map(renderVerifiedRow).join("")}
          </div>
        </section>
      `;
    }

    container.innerHTML = html;
  } else {
    // Original Checklist Order grouped cleanly by section
    const sections = [...new Set(filtered.map((it) => it.section))];
    container.innerHTML = sections
      .map((secName) => {
        const secItems = filtered.filter((it) => it.section === secName);
        return `
          <section class="section-group">
            <div class="section-heading">
              <span class="section-heading-left">${esc(secName)}</span>
            </div>
            ${secItems
              .map((it) => {
                const st = getEffectiveStatus(it);
                if (st === "contradiction") return renderConflictCard(it);
                if (st === "missing") return renderMissingCard(it);
                return `<div class="verified-stack">${renderVerifiedRow(it)}</div>`;
              })
              .join("")}
          </section>
        `;
      })
      .join("");
  }

  bindChecklistEvents(container);
}

function renderConfidencePill(item) {
  if (item.na) return "";
  if (item.source === "manual") {
    return `<span class="conf-pill high" title="Confirmed manually by consultant">100%</span>`;
  }
  const conf = typeof item.confidence === "number" ? Math.round(item.confidence) : 0;
  if (conf <= 0 && getEffectiveStatus(item) === "missing") return "";
  const tier = conf >= 88 ? "high" : conf >= 68 ? "mid" : "low";
  const prefix = item.calibrated ? "◆ " : "";
  const titleParts = [
    item.calibrated
      ? `Calibrated probability via ${item.calibrationMethod || "gemini-decision-1"}`
      : "Pre-loaded estimate (click Deduce for live gemini-decision-1 calibration)",
  ];
  if (item.probabilities) {
    const top = Object.entries(item.probabilities)
      .sort((a, b) => Number(b[1]) - Number(a[1]))
      .slice(0, 3)
      .map(([k, v]) => `${k}: ${Math.round(Number(v) * 100)}%`)
      .join(" · ");
    if (top) titleParts.push(top);
  }
  return `<span class="conf-pill ${tier}${item.calibrated ? " is-cal" : ""}" title="${esc(titleParts.join(" — "))}">${prefix}${conf}%</span>`;
}

function renderCalibrationDetails(item) {
  if (!item.calibrated && !item.groundingChecks) return "";
  const chips = [];
  if (item.calibrated) {
    chips.push(`<span class="cal-tag">◆ Calibrated: ${esc(item.calibrationMethod || "gemini-decision-1")}</span>`);
  }
  if (typeof item.contradictionProb === "number") {
    chips.push(`<span class="cal-tag">Contradiction P=${Math.round(item.contradictionProb * 100)}%</span>`);
  }
  if (item.groundingChecks?.quoteGrounded === true) {
    chips.push(`<span class="cal-tag ok">✓ Quote grounded</span>`);
  } else if (item.groundingChecks?.quoteGrounded === false) {
    chips.push(`<span class="cal-tag warn">⚠ Quote not verbatim (capped)</span>`);
  }
  if (Array.isArray(item.groundingChecks?.notes)) {
    for (const n of item.groundingChecks.notes) {
      chips.push(`<span class="cal-tag warn">${esc(n)}</span>`);
    }
  }
  let probLine = "";
  if (item.probabilities && Object.keys(item.probabilities).length > 0) {
    const entries = Object.entries(item.probabilities)
      .sort((a, b) => Number(b[1]) - Number(a[1]))
      .slice(0, 4)
      .map(([k, v]) => `<span>${esc(k)} <strong>${Math.round(Number(v) * 100)}%</strong></span>`)
      .join(" · ");
    probLine = `<div class="cal-probs">${entries}</div>`;
  }
  return `<div class="cal-strip"><div class="cal-tags">${chips.join("")}</div>${probLine}</div>`;
}

// --- RED: Contradiction Card ---
function renderConflictCard(item) {
  const proofPhoto = item.matchedPhotoIds.length ? getPhotoById(item.matchedPhotoIds[0]) : null;
  const photoChoice = item.photoValue || item.recommendedValue || "Yes";
  const spokenChoice = item.spokenValue || "No";

  return `
    <article class="card-conflict" data-item-id="${esc(item.id)}">
      <div class="card-head">
        <div>
          <div class="card-title-row">
            <span class="card-title">${esc(item.title)}</span>
            <span class="badge red">⚡ Contradiction</span>
            ${renderConfidencePill(item)}
            <span class="badge neutral">${esc(item.section)}</span>
          </div>
        </div>
      </div>

      <div class="compare-grid">
        <div class="compare-box">
          <div class="compare-kicker">🎙 Transcript says</div>
          <div class="compare-answer">${esc(spokenChoice)}</div>
          <div class="compare-reason">${esc(item.spokenReason || item.evidenceQuote || "Claimed during conversation.")}</div>
        </div>

        <div class="compare-box photo-side">
          <div class="compare-kicker">📷 Site photo shows</div>
          <div class="compare-answer">${esc(photoChoice)}</div>
          <div class="compare-photo-row">
            ${
              proofPhoto
                ? `<img class="mini-thumb" src="${esc(proofPhoto.dataBase64 || proofPhoto.url)}" alt="${esc(proofPhoto.title)}" data-zoom-id="${esc(proofPhoto.id)}" />`
                : ""
            }
            <div class="compare-reason">${esc(item.photoReason || item.visualNote || "Visual inspection contradicts transcript.")}</div>
          </div>
        </div>
      </div>

      <div class="action-row">
        <button type="button" class="btn-primary-clean" data-resolve-item="${esc(item.id)}" data-resolve-val="${esc(photoChoice)}" ${state.signed ? "disabled" : ""}>
          ✓ Use Photo (${esc(photoChoice)})
        </button>
        <button type="button" class="btn-secondary-clean" data-resolve-item="${esc(item.id)}" data-resolve-val="${esc(spokenChoice)}" ${state.signed ? "disabled" : ""}>
          Keep Transcript (${esc(spokenChoice)})
        </button>
        <button type="button" class="btn-subtle-clean" data-na-item="${esc(item.id)}" ${state.signed ? "disabled" : ""}>
          Mark N/A
        </button>
      </div>
    </article>
  `;
}

// --- AMBER: Missing Card ---
function renderMissingCard(item) {
  let controlHtml = "";

  if (item.type === "Freetext") {
    controlHtml = `
      <div class="inline-input-row">
        <input
          type="text"
          class="clean-input"
          data-missing-input="${esc(item.id)}"
          placeholder="${esc(item.placeholder || "Type answer here…")}"
          value="${esc(item.value)}"
          ${state.signed ? "disabled" : ""}
        />
        <button type="button" class="btn-primary-clean" data-save-text="${esc(item.id)}" ${state.signed ? "disabled" : ""}>Save</button>
        <button type="button" class="btn-subtle-clean" data-na-item="${esc(item.id)}" ${state.signed ? "disabled" : ""}>N/A</button>
      </div>
    `;
  } else if (item.type === "Radio") {
    controlHtml = `
      <div class="pill-choices">
        ${item.options
          .map(
            (opt) => `
            <button type="button" class="choice-pill" data-pick-radio="${esc(item.id)}" data-opt="${esc(opt)}" ${state.signed ? "disabled" : ""}>
              ${esc(opt)}
            </button>
          `
          )
          .join("")}
        <button type="button" class="btn-subtle-clean" data-na-item="${esc(item.id)}" ${state.signed ? "disabled" : ""}>Mark N/A</button>
      </div>
    `;
  } else if (item.type === "Image") {
    controlHtml = `
      <div class="action-row">
        <label class="btn-primary-clean upload-label">
          + Upload Photo
          <input type="file" accept="image/*" hidden data-slot-upload="${esc(item.id)}" ${state.signed ? "disabled" : ""} />
        </label>
        <button type="button" class="btn-secondary-clean" data-attach-sample="${esc(item.id)}" ${state.signed ? "disabled" : ""}>
          Attach Sample Cabinet Photo
        </button>
        <button type="button" class="btn-subtle-clean" data-na-item="${esc(item.id)}" ${state.signed ? "disabled" : ""}>
          Mark N/A
        </button>
      </div>
    `;
  } else if (item.type === "Checkbox") {
    controlHtml = `
      <div class="pill-choices">
        ${item.options
          .map(
            (opt) => `
            <button type="button" class="choice-pill" data-toggle-check="${esc(item.id)}" data-opt="${esc(opt)}" ${state.signed ? "disabled" : ""}>
              ${esc(opt)}
            </button>
          `
          )
          .join("")}
      </div>
    `;
  }

  return `
    <article class="card-missing" data-item-id="${esc(item.id)}">
      <div class="card-head">
        <div class="card-title-row">
          <span class="card-title">${esc(item.title)}</span>
          <span class="badge amber">○ Missing${item.required ? " · Required" : ""}</span>
          <span class="badge neutral">${esc(item.section)}</span>
        </div>
      </div>
      <p class="missing-hint">${esc(item.missingHint)}</p>
      ${controlHtml}
    </article>
  `;
}

// --- GREEN: Calm 1-Line Auto-Filled Row (Expandable for Proof + Edit) ---
function renderVerifiedRow(item) {
  const isExpanded = state.expandedIds.has(item.id);
  const firstPhoto = item.matchedPhotoIds.length ? getPhotoById(item.matchedPhotoIds[0]) : null;
  const valText = getDisplayValue(item);

  let drawerHtml = "";
  if (isExpanded) {
    let editorHtml = "";
    if (item.type === "Radio") {
      editorHtml = `
        <div class="pill-choices">
          ${item.options
            .map(
              (opt) => `
              <button
                type="button"
                class="choice-pill ${!item.na && item.value === opt ? "selected" : ""}"
                data-pick-radio="${esc(item.id)}"
                data-opt="${esc(opt)}"
                ${state.signed ? "disabled" : ""}
              >${esc(opt)}</button>
            `
            )
            .join("")}
        </div>
      `;
    } else if (item.type === "Checkbox") {
      editorHtml = `
        <div class="pill-choices">
          ${item.options
            .map(
              (opt) => `
              <button
                type="button"
                class="choice-pill ${!item.na && item.values.includes(opt) ? "selected" : ""}"
                data-toggle-check="${esc(item.id)}"
                data-opt="${esc(opt)}"
                ${state.signed ? "disabled" : ""}
              >${esc(opt)}</button>
            `
            )
            .join("")}
        </div>
      `;
    } else if (item.type === "Freetext") {
      editorHtml = `
        <div class="inline-input-row">
          <input
            type="text"
            class="clean-input"
            data-missing-input="${esc(item.id)}"
            value="${esc(item.value)}"
            ${state.signed ? "disabled" : ""}
          />
          <button type="button" class="btn-secondary-clean" data-save-text="${esc(item.id)}" ${state.signed ? "disabled" : ""}>Update</button>
        </div>
      `;
    } else if (item.type === "Image" && firstPhoto) {
      editorHtml = `
        <div class="compare-photo-row">
          <img class="mini-thumb" style="width:96px;height:72px" src="${esc(firstPhoto.dataBase64 || firstPhoto.url)}" alt="${esc(firstPhoto.title)}" data-zoom-id="${esc(firstPhoto.id)}" />
          <div style="font-size:12.5px;color:var(--ink-2)">
            <strong>${esc(firstPhoto.title)}</strong><br/>
            Click thumbnail to inspect full resolution.
          </div>
        </div>
      `;
    }

    const proofParts = [];
    if (item.evidenceQuote) proofParts.push(`<div><strong>Transcript:</strong> ${esc(item.evidenceQuote)}</div>`);
    if (item.visualNote) proofParts.push(`<div><strong>Photo check:</strong> ${esc(item.visualNote)}</div>`);
    if (proofParts.length === 0) proofParts.push(`<div><strong>Status:</strong> Confirmed by consultant.</div>`);

    drawerHtml = `
      <div class="verified-drawer">
        <div class="proof-strip">
          ${
            firstPhoto && item.type !== "Image"
              ? `<img class="mini-thumb" src="${esc(firstPhoto.dataBase64 || firstPhoto.url)}" alt="${esc(firstPhoto.title)}" data-zoom-id="${esc(firstPhoto.id)}" />`
              : ""
          }
          <div>${proofParts.join("")}</div>
        </div>
        ${renderCalibrationDetails(item)}
        ${editorHtml}
      </div>
    `;
  }

  return `
    <div class="verified-row ${isExpanded ? "expanded" : ""}">
      <button type="button" class="verified-summary" data-toggle-expand="${esc(item.id)}">
        <span class="check-circle">✓</span>
        <span class="row-label">${esc(item.title)}</span>
        <span class="row-value-pill ${item.na ? "is-na" : ""}">
          ${
            item.type === "Image" && firstPhoto && !item.na
              ? `<img class="row-mini-photo" src="${esc(firstPhoto.dataBase64 || firstPhoto.url)}" alt="" />`
              : ""
          }
          <span>${esc(valText)}</span>
        </span>
        ${renderConfidencePill(item)}
        <span class="source-chip">${esc(getSourceLabel(item))}</span>
        <span class="row-chevron">▾</span>
      </button>
      ${drawerHtml}
    </div>
  `;
}

// =========================================================
// HIERARCHY VARIANT: Blocks -> Segments -> Expandable Items -> Item Detail
// =========================================================
function buildHierarchyTree() {
  const blocksMap = new Map();
  for (const item of state.items) {
    const bId = item.blockId || "blk-general";
    if (!blocksMap.has(bId)) {
      blocksMap.set(bId, {
        id: bId,
        name: item.blockName || item.section || "Checklist",
        color: item.blockColor || "#1C71EF",
        segmentsMap: new Map(),
      });
    }
    const blk = blocksMap.get(bId);
    const sId = item.segmentId || "seg-general";
    if (!blk.segmentsMap.has(sId)) {
      blk.segmentsMap.set(sId, {
        id: sId,
        name: item.segmentName || item.section || "Items",
        items: [],
      });
    }
    blk.segmentsMap.get(sId).items.push(item);
  }

  return [...blocksMap.values()].map((b) => {
    const segments = [...b.segmentsMap.values()].map((s) => ({
      ...s,
      stats: summarizeItems(s.items),
    }));
    const allItems = segments.flatMap((s) => s.items);
    return {
      id: b.id,
      name: b.name,
      color: b.color,
      segments,
      stats: summarizeItems(allItems),
    };
  });
}

function summarizeItems(items) {
  let verified = 0;
  let contradictions = 0;
  let missing = 0;
  for (const it of items) {
    const st = getEffectiveStatus(it);
    if (st === "contradiction") contradictions += 1;
    else if (st === "missing") missing += 1;
    else verified += 1;
  }
  return { total: items.length, verified, contradictions, missing };
}

function renderStatusPills(stats) {
  const out = [];
  if (stats.contradictions > 0) {
    out.push(`<span class="badge red">⚡ ${stats.contradictions} contradiction${stats.contradictions > 1 ? "s" : ""}</span>`);
  }
  if (stats.missing > 0) {
    out.push(`<span class="badge amber">○ ${stats.missing} missing</span>`);
  }
  if (stats.contradictions === 0 && stats.missing === 0) {
    out.push(`<span class="badge green">✓ Complete</span>`);
  }
  return out.join("");
}

function renderHierarchyView(container) {
  const blocks = buildHierarchyTree();

  // LEVEL 4: ITEM DETAIL (Question + Options + Evidence)
  if (state.hierItemId) {
    const item = state.items.find((it) => it.id === state.hierItemId);
    if (item) {
      const blk = blocks.find((b) => b.id === item.blockId);
      const seg = blk?.segments.find((s) => s.id === item.segmentId);
      const idx = state.items.findIndex((it) => it.id === item.id);
      const prevItem = idx > 0 ? state.items[idx - 1] : null;
      const nextItem = idx < state.items.length - 1 ? state.items[idx + 1] : null;
      const st = getEffectiveStatus(item);
      const stateCls = st === "contradiction" ? "is-conflict" : st === "missing" ? "is-missing" : "is-ok";
      const stateBadge =
        st === "contradiction"
          ? `<span class="badge red">⚡ Contradiction</span>`
          : st === "missing"
            ? `<span class="badge amber">○ Missing${item.required ? " · Required" : ""}</span>`
            : `<span class="badge green">✓ ${item.na ? "Marked N/A" : getSourceLabel(item)}</span>`;

      const navBar = `
        <div class="hier-nav-bar">
          <div class="hier-nav-left">
            <button type="button" class="btn-back-hier" data-hier-back="segment">← Back to ${esc(blk?.name || "Block")}</button>
            <nav class="hier-breadcrumbs" aria-label="Checklist location">
              <button type="button" class="bc-link" data-hier-back="blocks">All Blocks</button>
              <span class="bc-chevron">›</span>
              <button type="button" class="bc-link" data-hier-back="segment">${esc(blk?.name || "")}</button>
              <span class="bc-chevron">›</span>
              <button type="button" class="bc-link" data-hier-back="segment">${esc(seg?.name || "")}</button>
              <span class="bc-chevron">›</span>
              <span class="bc-here">${esc(item.title)}</span>
            </nav>
          </div>
          <div class="hier-pager">
            <button type="button" class="hier-pager-btn" data-hier-open-item="${esc(prevItem?.id || "")}" ${prevItem ? "" : "disabled"}>‹ Prev</button>
            <button type="button" class="hier-pager-btn" data-hier-open-item="${esc(nextItem?.id || "")}" ${nextItem ? "" : "disabled"}>Next ›</button>
          </div>
        </div>
      `;

      // Options / Input section
      let optionsHtml = "";
      if (item.type === "Radio") {
        optionsHtml = `
          <div class="pill-choices">
            ${item.options
              .map((opt) => {
                const isSel = !item.na && item.value === opt && st !== "contradiction";
                return `
                  <button
                    type="button"
                    class="choice-pill ${isSel ? "selected" : ""}"
                    data-pick-radio="${esc(item.id)}"
                    data-opt="${esc(opt)}"
                    ${state.signed ? "disabled" : ""}
                  >${esc(opt)}</button>
                `;
              })
              .join("")}
            <button type="button" class="btn-subtle-clean" data-na-item="${esc(item.id)}" ${state.signed ? "disabled" : ""}>
              ${item.na ? "N/A ✓" : "Mark N/A"}
            </button>
          </div>
        `;
      } else if (item.type === "Checkbox") {
        optionsHtml = `
          <div class="pill-choices">
            ${item.options
              .map(
                (opt) => `
                <button
                  type="button"
                  class="choice-pill ${!item.na && item.values.includes(opt) ? "selected" : ""}"
                  data-toggle-check="${esc(item.id)}"
                  data-opt="${esc(opt)}"
                  ${state.signed ? "disabled" : ""}
                >${esc(opt)}</button>
              `
              )
              .join("")}
            <button type="button" class="btn-subtle-clean" data-na-item="${esc(item.id)}" ${state.signed ? "disabled" : ""}>
              ${item.na ? "N/A ✓" : "Mark N/A"}
            </button>
          </div>
        `;
      } else if (item.type === "Freetext") {
        optionsHtml = `
          <div class="inline-input-row">
            <input
              type="text"
              class="clean-input"
              data-missing-input="${esc(item.id)}"
              placeholder="${esc(item.placeholder || "Enter answer…")}"
              value="${esc(item.value)}"
              ${state.signed ? "disabled" : ""}
            />
            <button type="button" class="btn-primary-clean" data-save-text="${esc(item.id)}" ${state.signed ? "disabled" : ""}>Save</button>
            <button type="button" class="btn-subtle-clean" data-na-item="${esc(item.id)}" ${state.signed ? "disabled" : ""}>N/A</button>
          </div>
        `;
      } else if (item.type === "Image") {
        const attached = item.matchedPhotoIds.map(getPhotoById).filter(Boolean);
        optionsHtml = `
          <div class="action-row">
            <label class="btn-primary-clean upload-label">
              + ${attached.length ? "Add / Replace Photo" : "Upload Photo"}
              <input type="file" accept="image/*" hidden data-slot-upload="${esc(item.id)}" ${state.signed ? "disabled" : ""} />
            </label>
            ${
              attached.length === 0
                ? `<button type="button" class="btn-secondary-clean" data-attach-sample="${esc(item.id)}" ${state.signed ? "disabled" : ""}>Attach Sample Photo</button>`
                : ""
            }
            <button type="button" class="btn-subtle-clean" data-na-item="${esc(item.id)}" ${state.signed ? "disabled" : ""}>
              ${item.na ? "N/A ✓" : "Mark N/A"}
            </button>
          </div>
        `;
      }

      // Contradiction resolution banner (if conflict)
      const proofPhoto = item.matchedPhotoIds.length ? getPhotoById(item.matchedPhotoIds[0]) : null;
      let evidenceHtml = "";
      if (st === "contradiction") {
        const photoChoice = item.photoValue || item.recommendedValue || "Yes";
        const spokenChoice = item.spokenValue || "No";
        evidenceHtml = `
          <div class="compare-grid">
            <div class="compare-box">
              <div class="compare-kicker">🎙 Transcript says</div>
              <div class="compare-answer">${esc(spokenChoice)}</div>
              <div class="compare-reason">${esc(item.spokenReason || item.evidenceQuote || "Claimed in transcript.")}</div>
            </div>
            <div class="compare-box photo-side">
              <div class="compare-kicker">📷 Site photo shows</div>
              <div class="compare-answer">${esc(photoChoice)}</div>
              <div class="compare-photo-row">
                ${
                  proofPhoto
                    ? `<img class="mini-thumb" src="${esc(proofPhoto.dataBase64 || proofPhoto.url)}" alt="${esc(proofPhoto.title)}" data-zoom-id="${esc(proofPhoto.id)}" />`
                    : ""
                }
                <div class="compare-reason">${esc(item.photoReason || item.visualNote || "Contradicted by site photo.")}</div>
              </div>
            </div>
          </div>
          <div class="action-row">
            <button type="button" class="btn-primary-clean" data-resolve-item="${esc(item.id)}" data-resolve-val="${esc(photoChoice)}" ${state.signed ? "disabled" : ""}>
              ✓ Use Photo (${esc(photoChoice)})
            </button>
            <button type="button" class="btn-secondary-clean" data-resolve-item="${esc(item.id)}" data-resolve-val="${esc(spokenChoice)}" ${state.signed ? "disabled" : ""}>
              Keep Transcript (${esc(spokenChoice)})
            </button>
          </div>
        `;
      } else {
        const evidenceParts = [];
        if (item.evidenceQuote) {
          evidenceParts.push(`
            <div class="evidence-quote">
              <div class="evidence-quote-label">🎙 Transcript excerpt</div>
              ${esc(item.evidenceQuote)}
            </div>
          `);
        }
        if (proofPhoto) {
          evidenceParts.push(`
            <div class="evidence-photo-card">
              <img class="evidence-photo-thumb" src="${esc(proofPhoto.dataBase64 || proofPhoto.url)}" alt="${esc(proofPhoto.title)}" data-zoom-id="${esc(proofPhoto.id)}" />
              <div class="evidence-photo-text">
                <strong>📷 ${esc(proofPhoto.title)}</strong>
                ${esc(item.visualNote || "Matched site photo (click to zoom).")}
              </div>
            </div>
          `);
        } else if (item.visualNote) {
          evidenceParts.push(`
            <div class="evidence-quote">
              <div class="evidence-quote-label">📷 Visual observation</div>
              ${esc(item.visualNote)}
            </div>
          `);
        }
        if (evidenceParts.length === 0) {
          evidenceParts.push(
            st === "missing"
              ? `<div style="font-size:13px;color:var(--amber)"><strong>No evidence found yet.</strong> ${esc(item.missingHint)}</div>`
              : `<div style="font-size:13px;color:var(--ink-2)">Confirmed directly by consultant.</div>`
          );
        }
        evidenceHtml = `<div class="evidence-box">${evidenceParts.join("")}</div>`;
      }

      container.innerHTML = `
        ${navBar}
        <article class="hier-detail-card ${stateCls}">
          <div class="detail-question-block">
            <div class="detail-badges">
              ${stateBadge}
              <span class="badge neutral">${esc(blk?.name || "")} · ${esc(seg?.name || "")}</span>
            </div>
            <h2 class="detail-question">${esc(item.title)}</h2>
            ${item.description ? `<p class="detail-desc">${esc(item.description)}</p>` : ""}
          </div>

          <div class="detail-section">
            <div class="detail-section-label">Answer / Options</div>
            ${optionsHtml}
          </div>

          <div class="detail-section">
            <div class="detail-section-label">Evidence (Transcript &amp; Photo)</div>
            ${evidenceHtml}
          </div>
        </article>
      `;

      bindChecklistEvents(container);
      bindHierarchyNavEvents(container);
      return;
    }
    state.hierItemId = null;
  }

  // LEVEL 2 & 3: SEGMENTS OF A BLOCK (Segments expand to show minimal clickable items)
  if (state.hierBlockId) {
    const blk = blocks.find((b) => b.id === state.hierBlockId);
    if (blk) {
      const navBar = `
        <div class="hier-nav-bar">
          <div class="hier-nav-left">
            <button type="button" class="btn-back-hier" data-hier-back="blocks">← All Blocks</button>
            <nav class="hier-breadcrumbs" aria-label="Checklist location">
              <button type="button" class="bc-link" data-hier-back="blocks">All Blocks</button>
              <span class="bc-chevron">›</span>
              <span class="bc-here">${esc(blk.name)}</span>
            </nav>
          </div>
          <span class="section-note">Click a segment to expand its items</span>
        </div>
      `;

      const segsHtml = blk.segments
        .map((seg) => {
          const isExp = state.hierExpandedSegIds.has(seg.id);
          const itemsHtml = isExp
            ? `
              <div class="hier-item-list">
                ${seg.items
                  .map((it) => {
                    const st = getEffectiveStatus(it);
                    const cls = st === "contradiction" ? "red" : st === "missing" ? "amber" : "green";
                    const icon = st === "contradiction" ? "!" : st === "missing" ? "○" : "✓";
                    const firstPhoto = it.matchedPhotoIds.length ? getPhotoById(it.matchedPhotoIds[0]) : null;
                    const shortVal =
                      st === "contradiction"
                        ? `Photo: ${it.photoValue || "Yes"} vs Spoken: ${it.spokenValue || "No"}`
                        : st === "missing"
                          ? "Missing"
                          : getDisplayValue(it);

                    return `
                      <button type="button" class="hier-item-row" data-hier-open-item="${esc(it.id)}">
                        <span class="status-dot-icon ${cls}">${icon}</span>
                        <span class="hier-item-name">${esc(it.title)}</span>
                        <span class="hier-item-val ${cls}">
                          ${
                            it.type === "Image" && firstPhoto && !it.na
                              ? `<img class="row-mini-photo" src="${esc(firstPhoto.dataBase64 || firstPhoto.url)}" alt="" />`
                              : ""
                          }
                          <span>${esc(shortVal)}</span>
                        </span>
                        <span class="hier-chevron">›</span>
                      </button>
                    `;
                  })
                  .join("")}
              </div>
            `
            : "";

          return `
            <div class="hier-seg-card ${isExp ? "expanded" : ""}">
              <button type="button" class="hier-seg-head" data-hier-toggle-seg="${esc(seg.id)}">
                <div>
                  <div class="hier-seg-title">${esc(seg.name)}</div>
                  <div class="hier-seg-sub">${seg.stats.verified} of ${seg.stats.total} item${seg.stats.total === 1 ? "" : "s"} ready</div>
                </div>
                <div class="hier-right-cluster">
                  ${renderStatusPills(seg.stats)}
                  <span class="hier-chevron hier-seg-chevron">›</span>
                </div>
              </button>
              ${itemsHtml}
            </div>
          `;
        })
        .join("");

      container.innerHTML = `
        ${navBar}
        <div class="hier-list">${segsHtml}</div>
      `;

      bindHierarchyNavEvents(container);
      return;
    }
    state.hierBlockId = null;
  }

  // LEVEL 1: BLOCKS ONLY
  const blocksHtml = blocks
    .map(
      (blk) => `
      <button type="button" class="hier-block-card" data-hier-open-block="${esc(blk.id)}">
        <div class="hier-block-left">
          <span class="hier-color-bar" style="background:${esc(blk.color)}"></span>
          <div>
            <div class="hier-block-title">${esc(blk.name)}</div>
            <div class="hier-block-meta">
              ${blk.segments.length} segment${blk.segments.length === 1 ? "" : "s"} · ${blk.stats.verified}/${blk.stats.total} items ready
            </div>
          </div>
        </div>
        <div class="hier-right-cluster">
          ${renderStatusPills(blk.stats)}
          <span class="hier-chevron">›</span>
        </div>
      </button>
    `
    )
    .join("");

  container.innerHTML = `
    <div class="hier-nav-bar">
      <div class="hier-nav-left">
        <span class="bc-here">All Blocks</span>
      </div>
      <span class="section-note">Select a block to inspect its segments</span>
    </div>
    <div class="hier-list">${blocksHtml}</div>
  `;

  bindHierarchyNavEvents(container);
}

function bindHierarchyNavEvents(container) {
  container.querySelectorAll("[data-hier-open-block]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.hierBlockId = btn.dataset.hierOpenBlock;
      state.hierItemId = null;
      renderChecklistBody();
    });
  });

  container.querySelectorAll("[data-hier-toggle-seg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const segId = btn.dataset.hierToggleSeg;
      if (state.hierExpandedSegIds.has(segId)) state.hierExpandedSegIds.delete(segId);
      else state.hierExpandedSegIds.add(segId);
      renderChecklistBody();
    });
  });

  container.querySelectorAll("[data-hier-open-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.hierOpenItem;
      if (!id) return;
      const item = state.items.find((it) => it.id === id);
      if (!item) return;
      state.hierBlockId = item.blockId;
      state.hierExpandedSegIds.add(item.segmentId);
      state.hierItemId = item.id;
      renderChecklistBody();
    });
  });

  container.querySelectorAll("[data-hier-back]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.hierBack;
      if (target === "blocks") {
        state.hierBlockId = null;
        state.hierItemId = null;
      } else if (target === "segment") {
        state.hierItemId = null;
      }
      renderChecklistBody();
    });
  });
}

// --- SIGN-OFF FOOTER ---
function renderSignoffCard() {
  const ev = evaluateChecklist();
  const el = $("signoff-card");
  el.className = `signoff-card ${state.signed ? "signed" : ev.canSign ? "ready" : ""}`;

  if (state.signed) {
    el.innerHTML = `
      <div>
        <div class="signoff-kicker">Strict Signature Boundary · Locked</div>
        <div class="signoff-title">Checklist Signed &amp; Finalized</div>
        <div class="signoff-sub">Signed on-device by ${esc(state.signedBy)} · ${esc(state.signedAt)}</div>
      </div>
      <div class="action-row">
        <span class="signed-badge">✓ Locked</span>
        <button type="button" class="btn-secondary-clean" id="btn-export-json">Export JSON</button>
      </div>
    `;
    $("btn-export-json")?.addEventListener("click", exportChecklistJson);
    return;
  }

  const blockerParts = [];
  if (ev.contradictions > 0) blockerParts.push(`${ev.contradictions} contradiction${ev.contradictions > 1 ? "s" : ""}`);
  if (ev.requiredBlockers - ev.contradictions > 0) {
    const reqMiss = ev.requiredBlockers - ev.contradictions;
    blockerParts.push(`${reqMiss} missing required item${reqMiss > 1 ? "s" : ""}`);
  }

  el.innerHTML = `
    <div>
      <div class="signoff-kicker">Strict Signature Boundary · Never AI-Derived</div>
      <div class="signoff-title">Consultant Sign-Off</div>
      <div class="signoff-sub">
        ${
          ev.canSign
            ? "All required items are verified and conflict-free. Ready to sign on-device."
            : `Resolve ${blockerParts.join(" and ")} above to unlock sign-off.`
        }
      </div>
    </div>
    <button type="button" class="btn-primary-clean" id="btn-open-sig" ${ev.canSign ? "" : "disabled"}>
      Sign On-Device &amp; Lock
    </button>
  `;

  $("btn-open-sig")?.addEventListener("click", openSigModal);
}

// =========================================================
// EVENT BINDING
// =========================================================
function bindChecklistEvents(container) {
  // Expand / collapse verified rows
  container.querySelectorAll("[data-toggle-expand]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.toggleExpand;
      if (state.expandedIds.has(id)) state.expandedIds.delete(id);
      else state.expandedIds.add(id);
      renderChecklistBody();
    });
  });

  // 1-click conflict resolution
  container.querySelectorAll("[data-resolve-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = state.items.find((it) => it.id === btn.dataset.resolveItem);
      if (!item) return;
      item.value = btn.dataset.resolveVal;
      item.status = "auto_filled";
      item.source = "manual";
      item.confidence = 100;
      item.calibrated = true;
      item.calibrationMethod = "consultant confirmed";
      item.na = false;
      showToast(`Resolved "${item.title}" → ${item.value}`);
      renderAll();
    });
  });

  // Radio selection
  container.querySelectorAll("[data-pick-radio]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = state.items.find((it) => it.id === btn.dataset.pickRadio);
      if (!item) return;
      item.value = btn.dataset.opt;
      item.status = "auto_filled";
      item.source = "manual";
      item.confidence = 100;
      item.calibrated = true;
      item.calibrationMethod = "consultant confirmed";
      item.na = false;
      showToast(`Saved "${item.title}" → ${item.value}`);
      renderAll();
    });
  });

  // Checkbox toggle
  container.querySelectorAll("[data-toggle-check]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = state.items.find((it) => it.id === btn.dataset.toggleCheck);
      if (!item) return;
      const opt = btn.dataset.opt;
      if (item.values.includes(opt)) item.values = item.values.filter((v) => v !== opt);
      else item.values.push(opt);
      item.status = "auto_filled";
      item.source = "manual";
      item.confidence = 100;
      item.calibrated = true;
      item.calibrationMethod = "consultant confirmed";
      item.na = false;
      renderAll();
    });
  });

  // Freetext save (button + Enter key)
  const commitFreetext = (itemId) => {
    const input = container.querySelector(`[data-missing-input="${CSS.escape(itemId)}"]`);
    const item = state.items.find((it) => it.id === itemId);
    if (!input || !item) return;
    const val = input.value.trim();
    if (!val) {
      showToast("Please enter a value or mark N/A");
      return;
    }
    item.value = val;
    item.status = "auto_filled";
    item.source = "manual";
    item.confidence = 100;
    item.calibrated = true;
    item.calibrationMethod = "consultant confirmed";
    item.na = false;
    showToast(`Saved "${item.title}"`);
    renderAll();
  };

  container.querySelectorAll("[data-save-text]").forEach((btn) => {
    btn.addEventListener("click", () => commitFreetext(btn.dataset.saveText));
  });

  container.querySelectorAll("[data-missing-input]").forEach((input) => {
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        commitFreetext(input.dataset.missingInput);
      }
    });
  });

  // Mark N/A
  container.querySelectorAll("[data-na-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = state.items.find((it) => it.id === btn.dataset.naItem);
      if (!item) return;
      item.na = true;
      item.status = "auto_filled";
      item.source = "manual";
      showToast(`Marked "${item.title}" as N/A`);
      renderAll();
    });
  });

  // Missing Image Slot: Attach sample or upload real photo
  container.querySelectorAll("[data-attach-sample]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = state.items.find((it) => it.id === btn.dataset.attachSample);
      if (!item) return;
      const sampleId = `sample-${Date.now()}`;
      state.photos.push({
        id: sampleId,
        title: "Open meter cabinet (attached)",
        url: "/assets/photos/Gemini_Generated_Image_jjtt1yjjtt1yjjtt.jpeg",
      });
      item.matchedPhotoIds = [sampleId];
      item.status = "auto_filled";
      item.source = "photo";
      item.visualNote = "Attached open meter cabinet photo.";
      showToast("Photo attached to checklist slot");
      renderAll();
    });
  });

  container.querySelectorAll("[data-slot-upload]").forEach((input) => {
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      const dataUrl = await fileToDataUrl(file);
      const pid = `up-${Date.now()}`;
      state.photos.push({
        id: pid,
        title: file.name,
        dataBase64: dataUrl,
        mimeType: file.type || "image/jpeg",
      });
      const item = state.items.find((it) => it.id === input.dataset.slotUpload);
      if (item) {
        item.matchedPhotoIds = [pid];
        item.status = "auto_filled";
        item.source = "photo";
        item.visualNote = `Uploaded ${file.name}`;
      }
      showToast(`Uploaded "${file.name}"`);
      renderAll();
    });
  });

  // Zoom photos
  container.querySelectorAll("[data-zoom-id]").forEach((img) => {
    img.addEventListener("click", (e) => {
      e.stopPropagation();
      const ph = getPhotoById(img.dataset.zoomId);
      if (ph) openPhotoModal(ph);
    });
  });
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function exportChecklistJson() {
  const payload = {
    template: "easy-mock-v1",
    project: state.projectName,
    signed: state.signed,
    signedBy: state.signedBy,
    signedAt: state.signedAt,
    items: state.items.map((it) => ({
      id: it.id,
      type: it.type,
      title: it.title,
      status: getEffectiveStatus(it),
      value: it.type === "Checkbox" ? it.values : it.value,
      na: it.na,
      matchedPhotoIds: it.matchedPhotoIds,
      source: it.source,
      confidence: it.confidence,
      calibrated: it.calibrated,
      calibrationMethod: it.calibrationMethod,
      groundingChecks: it.groundingChecks,
    })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `reonic-checklist-${state.scenarioId}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("Exported checklist JSON");
}

// =========================================================
// MODALS (PHOTO LIGHTBOX + ON-DEVICE SIGNATURE)
// =========================================================
function openPhotoModal(photo) {
  $("photo-modal-title").textContent = photo.title || "Site Photo";
  $("photo-modal-sub").textContent = `Photo ID: ${photo.id}`;
  $("photo-modal-img").src = photo.dataBase64 || photo.url;
  $("photo-modal").classList.remove("hidden");
}

$("btn-close-photo").addEventListener("click", () => $("photo-modal").classList.add("hidden"));
$("photo-modal").addEventListener("click", (e) => {
  if (e.target === $("photo-modal")) $("photo-modal").classList.add("hidden");
});

const sigCanvas = $("sig-canvas");
const sigCtx = sigCanvas.getContext("2d");
let drawing = false;

function clearSig() {
  sigCtx.clearRect(0, 0, sigCanvas.width, sigCanvas.height);
  state.sigHasStroke = false;
}

function sigPt(e) {
  const r = sigCanvas.getBoundingClientRect();
  return {
    x: ((e.clientX - r.left) / r.width) * sigCanvas.width,
    y: ((e.clientY - r.top) / r.height) * sigCanvas.height,
  };
}

sigCanvas.addEventListener("pointerdown", (e) => {
  drawing = true;
  state.sigHasStroke = true;
  const p = sigPt(e);
  sigCtx.beginPath();
  sigCtx.moveTo(p.x, p.y);
  sigCtx.lineWidth = 2.6;
  sigCtx.lineCap = "round";
  sigCtx.strokeStyle = "#071B71";
});

sigCanvas.addEventListener("pointermove", (e) => {
  if (!drawing) return;
  const p = sigPt(e);
  sigCtx.lineTo(p.x, p.y);
  sigCtx.stroke();
});

window.addEventListener("pointerup", () => {
  drawing = false;
});

function openSigModal() {
  clearSig();
  $("sig-modal").classList.remove("hidden");
}

function closeSigModal() {
  $("sig-modal").classList.add("hidden");
}

$("btn-clear-sig").addEventListener("click", clearSig);
$("btn-close-sig").addEventListener("click", closeSigModal);
$("btn-cancel-sig").addEventListener("click", closeSigModal);

$("btn-confirm-sig").addEventListener("click", () => {
  const name = $("sig-name").value.trim();
  if (!name) {
    showToast("Enter consultant name");
    return;
  }
  const now = new Date();
  state.signed = true;
  state.signedBy = name;
  state.signedAt = `Today · ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  closeSigModal();
  showToast(`Signed & locked by ${name}`);
  renderAll();
});

// =========================================================
// STATIC CONTROLS & INIT
// =========================================================
$("btn-deduce").addEventListener("click", runLiveGeminiDeduction);

$("btn-add-passage-hint").addEventListener("click", () => {
  const box = $("transcript-input");
  const line = "\n[02:05] Consultant: Measuring the narrowest cellar doorway to the boiler room: 84 cm wide by 196 cm high.";
  if (!box.value.includes("84 cm wide")) {
    box.value = box.value.trim() + line;
    state.transcript = box.value;
    showToast("Added passage measurement to transcript — click Deduce!");
  } else {
    showToast("Passage measurement already in transcript");
  }
});

$("photo-upload-input").addEventListener("change", async (e) => {
  const files = [...(e.target.files || [])];
  for (const file of files) {
    const dataUrl = await fileToDataUrl(file);
    state.photos.push({
      id: `upload-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: file.name,
      dataBase64: dataUrl,
      mimeType: file.type || "image/jpeg",
    });
  }
  e.target.value = "";
  renderRailPhotos();
  showToast(`Added ${files.length} photo${files.length > 1 ? "s" : ""} — click Deduce!`);
});

$("btn-toggle-inputs").addEventListener("click", () => {
  state.inputsHidden = !state.inputsHidden;
  $("main-layout").classList.toggle("inputs-collapsed", state.inputsHidden);
  $("toggle-inputs-label").textContent = state.inputsHidden ? "Show Inputs" : "Hide Inputs";
});

document.querySelectorAll("[data-variant]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.variant = btn.dataset.variant;
    if (state.variant === "hierarchy") {
      // Start cleanly at the top-level Blocks view
      state.hierBlockId = null;
      state.hierItemId = null;
      state.hierExpandedSegIds.clear();
    }
    renderAll();
  });
});

// Keyboard Escape makes going back effortless in Hierarchy View
window.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!$("photo-modal").classList.contains("hidden")) {
    $("photo-modal").classList.add("hidden");
    return;
  }
  if (!$("sig-modal").classList.contains("hidden")) {
    closeSigModal();
    return;
  }
  if (state.variant === "hierarchy") {
    if (state.hierItemId) {
      state.hierItemId = null;
      renderChecklistBody();
    } else if (state.hierBlockId) {
      state.hierBlockId = null;
      renderChecklistBody();
    }
  }
});

document.querySelectorAll(".vt-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.sortMode = btn.dataset.sort;
    renderHealthHeader();
    renderChecklistBody();
  });
});

// Check live Gemini availability on load
fetch("/api/gradium/status")
  .then((r) => r.json())
  .then((d) => {
    const pill = $("ai-status-pill");
    if (d.geminiConfigured) {
      pill.textContent = "Gemini 4 Live";
      pill.classList.remove("offline");
    } else {
      pill.textContent = "Mock Mode";
      pill.classList.add("offline");
    }
  })
  .catch(() => {
    const pill = $("ai-status-pill");
    pill.textContent = "Mock Mode";
    pill.classList.add("offline");
  });

loadScenario(SCENARIOS[0].id);
