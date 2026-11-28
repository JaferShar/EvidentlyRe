(() => {
  const DATA = window.HACK_DATA;
  if (!DATA) {
    document.body.innerHTML = "<div style='padding:40px;font-family:sans-serif'>Error: dataset.js failed to load.</div>";
    return;
  }

  const catById = Object.fromEntries(DATA.categories.map((c) => [c.id, c]));
  const imgByFile = Object.fromEntries(DATA.images.map((im) => [im.filename, im]));

  const state = {
    tab: "overview",
    // Photos
    photoCat: "all",
    photoQuery: "",
    photoGroupBy: "category",
    photoSortBy: "category",
    photoSlot: "all",
    photoQuality: "all",
    photoFlagsOnly: false,
    photoOcrOnly: false,
    // Lightbox
    lbList: [],
    lbIdx: -1,
    // Transcripts
    trSelected: "t1", // t1 | t2 | t3 | compare
    trSubtab: "facts", // facts | checklist
    trQuery: "",
    trSpeaker: "all",
    trHighlightSeg: null,
    // Checklist
    clBlock: "all",
    clType: "all",
    clReqOnly: false,
    clQuery: "",
    showTypesTs: false,
  };

  // Utilities
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  const fmtTime = (sec) => {
    const s = Math.max(0, Math.round(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  };

  const qualityRank = { poor: 0, fair: 1, good: 2 };
  const qualityLabel = { good: "Good", fair: "Fair / Caution", poor: "Poor · Retake" };

  function highlightQuery(text, query) {
    const safe = esc(text);
    const q = query.trim();
    if (!q) return safe;
    const escapedQ = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return safe.replace(new RegExp(`(${escapedQ})`, "gi"), "<mark>$1</mark>");
  }

  // Navigation & Theme
  function setTab(tab) {
    state.tab = tab;
    document.querySelectorAll(".nav-tab").forEach((el) => {
      el.classList.toggle("active", el.dataset.tab === tab);
    });
    document.querySelectorAll(".view").forEach((el) => {
      el.classList.toggle("active", el.id === `view-${tab}`);
    });
    if (tab === "overview") renderOverview();
    if (tab === "photos") renderPhotos();
    if (tab === "transcripts") renderTranscripts();
    if (tab === "checklist") renderChecklist();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function initTheme() {
    const saved = localStorage.getItem("hack_explorer_theme") || "light";
    document.documentElement.setAttribute("data-theme", saved);
    updateThemeBtn(saved);
  }

  function toggleTheme() {
    const curr = document.documentElement.getAttribute("data-theme") || "light";
    const next = curr === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("hack_explorer_theme", next);
    updateThemeBtn(next);
  }

  function updateThemeBtn(theme) {
    const btn = document.getElementById("theme-toggle");
    if (btn) btn.textContent = theme === "dark" ? "☀ Light Mode" : "☾ Dark Mode";
  }

  // ==========================
  // TAB 1: OVERVIEW
  // ==========================
  function renderOverview() {
    const s = DATA.workspaceSummary;
    const gaps = DATA.slotCoverage.filter((x) => x.count === 0);
    const uniqueGapNames = [...new Set(gaps.map((g) => g.partTitle))];

    // Category distribution rows
    const maxCat = Math.max(...DATA.categories.map((c) => DATA.images.filter((im) => im.category === c.id).length));
    const catRowsHtml = DATA.categories
      .map((c) => {
        const imgs = DATA.images.filter((im) => im.category === c.id);
        const pct = Math.round((imgs.length / maxCat) * 100);
        return `
          <div class="cat-row" data-jump-cat="${esc(c.id)}" title="${esc(c.description)}">
            <div class="cat-row-label">
              <span class="dot" style="background:${esc(c.color)}"></span>
              <span>${esc(c.name)}</span>
            </div>
            <div class="bar-track">
              <div class="bar-fill" style="width:${pct}%;background:${esc(c.color)}"></div>
            </div>
            <div class="cat-row-count">${imgs.length}</div>
          </div>`;
      })
      .join("");

    // Deduplicated checklist photo slot coverage
    const seenParts = new Set();
    const slotRows = [];
    for (const sc of DATA.slotCoverage) {
      // Combine identical Meter 1.8.0 and Power of Attorney across PV & HP blocks for overview clarity
      const key = `${sc.partTitle}`;
      if (seenParts.has(key)) continue;
      seenParts.add(key);
      slotRows.push(sc);
    }
    const nonChecklistCount = DATA.images.filter((im) => im.slotPartId === "none").length;

    const slotRowsHtml =
      slotRows
        .map((sc) => {
          const isGap = sc.count === 0;
          const shortBlock = sc.blockName.startsWith("Step 1") ? "Grid Reg" : sc.blockName;
          return `
            <div class="slot-row ${isGap ? "gap" : ""}" data-jump-slot="${esc(sc.partId)}">
              <span class="slot-block-tag" style="background:${esc(sc.blockColor)}">${esc(shortBlock)}</span>
              <span class="slot-name" title="${esc(sc.partTitle)}">${esc(sc.partTitle)}</span>
              <span class="slot-count-pill">${isGap ? "0 · GAP" : `${sc.count} photo${sc.count === 1 ? "" : "s"}`}</span>
            </div>`;
        })
        .join("") +
      `
        <div class="slot-row" data-jump-slot="none">
          <span class="slot-block-tag" style="background:#475569">Extra</span>
          <span class="slot-name">Non-checklist photo (EV Wallbox in garage)</span>
          <span class="slot-count-pill">${nonChecklistCount} photo</span>
        </div>`;

    const [t1, t2, t3] = DATA.transcripts;

    const el = document.getElementById("view-overview");
    el.innerHTML = `
      <div class="section-header">
        <div>
          <h1 class="section-title">Workspace Dataset Overview</h1>
          <p class="section-subtitle">
            All files in <code>HackBerlin26</code> organized into sensible domain categories, Reonic checklist slots, quality ratings, and structured consultation extractions.
          </p>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card" data-go-tab="photos">
          <div class="kpi-label">Site Survey Photos</div>
          <div class="kpi-value">${s.totalImages}</div>
          <div class="kpi-meta">${s.totalImageMB} MB · 6 categories · duplicate copy in <code>data_reonic_big_hack</code></div>
        </div>
        <div class="kpi-card" data-go-tab="transcripts">
          <div class="kpi-label">Consultation Transcripts</div>
          <div class="kpi-value">${s.totalTranscripts}</div>
          <div class="kpi-meta">${s.totalTranscriptMinutes} min total · ${s.totalTranscriptTurns} turns (Becker, Fischer, Hoffmann)</div>
        </div>
        <div class="kpi-card" data-go-tab="checklist">
          <div class="kpi-label">Reonic Checklist Template</div>
          <div class="kpi-value">${s.checklistItems} <span style="font-size:14px;font-weight:600;color:var(--text-muted)">items</span></div>
          <div class="kpi-meta"><code>h360Offer</code> · ${s.checklistBlocks} blocks · ${s.checklistSegments} segments · ${s.checklistImageSlots} image slots</div>
        </div>
        <div class="kpi-card" id="kpi-flags">
          <div class="kpi-label">Flags &amp; Dataset Gaps</div>
          <div class="kpi-value" style="color:var(--fair)">${s.redFlagPhotoCount} <span style="font-size:14px;font-weight:600;color:var(--text-muted)">flagged</span></div>
          <div class="kpi-meta">${s.qualityPoorCount} unusable retakes · ${uniqueGapNames.length} checklist photo slots missing (${esc(uniqueGapNames.join(", "))})</div>
        </div>
      </div>

      <div class="shortcut-strip">
        <button class="shortcut-btn" id="sc-poor">⚠ Retake / Poor Photos (${s.qualityPoorCount})</button>
        <button class="shortcut-btn" id="sc-legacy">⚡ Legacy Meter Cabinets (5)</button>
        <button class="shortcut-btn" id="sc-ocr">Aa Readable Numbers &amp; Text (${DATA.images.filter((i) => i.readableText).length})</button>
        <button class="shortcut-btn" id="sc-flags">⚑ All Technical Red Flags (${s.redFlagPhotoCount})</button>
        <button class="shortcut-btn" id="sc-compare">⇄ Compare All 3 Transcripts</button>
        <button class="shortcut-btn" id="sc-slots">▤ Checklist Photo Mapping</button>
      </div>

      <div class="two-col">
        <div class="card card-pad">
          <h3 style="margin:0 0 4px;font-size:15px">Site Photos by Sensible Category</h3>
          <p class="section-subtitle" style="margin:0 0 12px">Click any category bar to inspect its sorted photos</p>
          ${catRowsHtml}
        </div>
        <div class="card card-pad">
          <h3 style="margin:0 0 4px;font-size:15px">Reonic Checklist Image Slot Coverage</h3>
          <p class="section-subtitle" style="margin:0 0 12px">Click a slot to filter photos · Dashed amber rows have 0 images in the dataset</p>
          <div class="slot-list">${slotRowsHtml}</div>
        </div>
      </div>

      <div class="card">
        <div style="padding:14px 18px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
          <div>
            <h3 style="margin:0;font-size:15px">Consultation Transcripts at a Glance</h3>
            <div class="section-subtitle" style="margin:2px 0 0">Click any customer column header to open their structured summary, extracted checklist answers &amp; verbatim transcript</div>
          </div>
          <button class="icon-btn" id="btn-open-compare">Full Side-by-Side Matrix →</button>
        </div>
        <div class="table-wrap">
          <table class="compare-table">
            <thead>
              <tr>
                <th>Attribute</th>
                <th class="clickable-th" data-open-tr="t1">Transcript 1 · ${esc(t1.customer)} ↗</th>
                <th class="clickable-th" data-open-tr="t2">Transcript 2 · ${esc(t2.customer)} ↗</th>
                <th class="clickable-th" data-open-tr="t3">Transcript 3 · ${esc(t3.customer)} ↗</th>
              </tr>
            </thead>
            <tbody>
              <tr><td>Project Scope</td><td>${esc(t1.scope)}</td><td>${esc(t2.scope)}</td><td>${esc(t3.scope)}</td></tr>
              <tr><td>Building</td><td>${esc(t1.propertySummary)}</td><td>${esc(t2.propertySummary)}</td><td>${esc(t3.propertySummary)}</td></tr>
              <tr><td>Current Heating</td><td>${esc(t1.currentHeating)}</td><td>${esc(t2.currentHeating)}</td><td>${esc(t3.currentHeating)}</td></tr>
              <tr><td>Roof &amp; Solar</td><td>${esc(t1.roofSummary)}</td><td>${esc(t2.roofSummary)}</td><td>${esc(t3.roofSummary)}</td></tr>
              <tr><td>Electrical &amp; Meters</td><td>${esc(t1.electricalSummary)}</td><td>${esc(t2.electricalSummary)}</td><td>${esc(t3.electricalSummary)}</td></tr>
              <tr><td>Quoted Price</td><td>${esc(t1.quotePrice)}</td><td>${esc(t2.quotePrice)}</td><td>${esc(t3.quotePrice)}</td></tr>
              <tr><td>Timeline</td><td>${esc(t1.timeline)}</td><td>${esc(t2.timeline)}</td><td>${esc(t3.timeline)}</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    `;

    el.querySelectorAll("[data-go-tab]").forEach((btn) =>
      btn.addEventListener("click", () => setTab(btn.dataset.goTab))
    );
    el.querySelector("#kpi-flags").addEventListener("click", () => {
      resetPhotoFilters();
      state.photoFlagsOnly = true;
      state.photoSortBy = "quality_asc";
      setTab("photos");
    });
    el.querySelectorAll("[data-jump-cat]").forEach((row) =>
      row.addEventListener("click", () => {
        resetPhotoFilters();
        state.photoCat = row.dataset.jumpCat;
        setTab("photos");
      })
    );
    el.querySelectorAll("[data-jump-slot]").forEach((row) =>
      row.addEventListener("click", () => {
        const slotId = row.dataset.jumpSlot;
        const sc = DATA.slotCoverage.find((x) => x.partId === slotId);
        if (sc && sc.count === 0) {
          state.clType = "Image";
          setTab("checklist");
          return;
        }
        resetPhotoFilters();
        state.photoSlot = slotId;
        state.photoGroupBy = "none";
        setTab("photos");
      })
    );
    el.querySelectorAll("[data-open-tr]").forEach((th) =>
      th.addEventListener("click", () => {
        state.trSelected = th.dataset.openTr;
        setTab("transcripts");
      })
    );
    el.querySelector("#btn-open-compare").addEventListener("click", () => {
      state.trSelected = "compare";
      setTab("transcripts");
    });
    el.querySelector("#sc-poor").addEventListener("click", () => {
      resetPhotoFilters();
      state.photoQuality = "poor";
      state.photoGroupBy = "none";
      setTab("photos");
    });
    el.querySelector("#sc-legacy").addEventListener("click", () => {
      resetPhotoFilters();
      state.photoCat = "electrical";
      state.photoQuery = "Legacy";
      setTab("photos");
    });
    el.querySelector("#sc-ocr").addEventListener("click", () => {
      resetPhotoFilters();
      state.photoOcrOnly = true;
      state.photoGroupBy = "none";
      setTab("photos");
    });
    el.querySelector("#sc-flags").addEventListener("click", () => {
      resetPhotoFilters();
      state.photoFlagsOnly = true;
      state.photoSortBy = "flags_desc";
      setTab("photos");
    });
    el.querySelector("#sc-compare").addEventListener("click", () => {
      state.trSelected = "compare";
      setTab("transcripts");
    });
    el.querySelector("#sc-slots").addEventListener("click", () => {
      state.clType = "Image";
      state.clBlock = "all";
      setTab("checklist");
    });
  }

  // ==========================
  // TAB 2: SITE PHOTOS
  // ==========================
  function resetPhotoFilters() {
    state.photoCat = "all";
    state.photoQuery = "";
    state.photoGroupBy = "category";
    state.photoSortBy = "category";
    state.photoSlot = "all";
    state.photoQuality = "all";
    state.photoFlagsOnly = false;
    state.photoOcrOnly = false;
  }

  function getFilteredImages() {
    const q = state.photoQuery.trim().toLowerCase();
    let list = DATA.images.filter((im) => {
      if (state.photoCat !== "all" && im.category !== state.photoCat) return false;
      if (state.photoSlot !== "all" && im.slotPartId !== state.photoSlot) return false;
      if (state.photoQuality !== "all" && im.quality !== state.photoQuality) return false;
      if (state.photoFlagsOnly && (!im.redFlags || im.redFlags.length === 0)) return false;
      if (state.photoOcrOnly && !im.readableText) return false;
      if (q) {
        const hay = [
          im.filename,
          im.title,
          im.subcategory,
          im.slotLabel,
          im.description,
          im.readableText,
          im.qualityNote,
          im.groupHint,
          ...(im.redFlags || []),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const catOrder = Object.fromEntries(DATA.categories.map((c, i) => [c.id, i]));
    list = [...list].sort((a, b) => {
      switch (state.photoSortBy) {
        case "filename":
          return a.filename.localeCompare(b.filename);
        case "quality_asc":
          return qualityRank[a.quality] - qualityRank[b.quality] || a.index - b.index;
        case "quality_desc":
          return qualityRank[b.quality] - qualityRank[a.quality] || a.index - b.index;
        case "size_desc":
          return b.bytes - a.bytes;
        case "flags_desc":
          return b.redFlags.length - a.redFlags.length || qualityRank[a.quality] - qualityRank[b.quality];
        default:
          return (catOrder[a.category] - catOrder[b.category]) || a.subcategory.localeCompare(b.subcategory) || a.index - b.index;
      }
    });
    return list;
  }

  function photoCardHtml(im) {
    const cat = catById[im.category];
    const flagsHtml = (im.redFlags || [])
      .slice(0, 3)
      .map((f) => `<span class="badge-flag">${esc(f)}</span>`)
      .join("");
    const extraFlags = im.redFlags.length > 3 ? `<span class="badge-flag">+${im.redFlags.length - 3}</span>` : "";

    return `
      <article class="photo-card" data-open-photo="${esc(im.filename)}">
        <div class="photo-thumb-wrap">
          <img class="photo-thumb" src="${esc(im.relPath)}" alt="${esc(im.title)}" loading="lazy" />
          <div class="thumb-overlay-tl">
            <span class="badge badge-${esc(im.quality)}">${esc(qualityLabel[im.quality])}</span>
          </div>
          <div class="thumb-overlay-tr">#${String(im.index).padStart(2, "0")} · ${esc(im.shortCode)}</div>
          ${im.readableText ? `<div class="thumb-ocr">OCR: ${esc(im.readableText)}</div>` : ""}
        </div>
        <div class="photo-body">
          <div class="photo-title">${highlightQuery(im.title, state.photoQuery)}</div>
          <div class="photo-sub">
            <span class="dot" style="background:${esc(cat.color)};width:8px;height:8px"></span>
            <span>${esc(im.subcategory)}</span>
            <span>·</span>
            <span class="badge-slot">${esc(im.slotLabel)}</span>
          </div>
          <div class="photo-desc">${highlightQuery(im.description, state.photoQuery)}</div>
          ${flagsHtml ? `<div class="flag-row">${flagsHtml}${extraFlags}</div>` : ""}
          <div class="photo-footer">
            <span title="${esc(im.filename)}">${esc(im.filename.replace("Gemini_Generated_Image_", "…_"))}</span>
            <span>${im.width}×${im.height} · ${im.sizeKB} KB</span>
          </div>
        </div>
      </article>`;
  }

  function renderPhotos() {
    const el = document.getElementById("view-photos");
    const filtered = getFilteredImages();

    // Unique slot options present in images
    const slotOpts = [];
    const seenSlots = new Set();
    for (const im of DATA.images) {
      if (!seenSlots.has(im.slotPartId)) {
        seenSlots.add(im.slotPartId);
        slotOpts.push({ id: im.slotPartId, label: im.slotLabel });
      }
    }
    slotOpts.sort((a, b) => a.label.localeCompare(b.label));

    const pillsHtml =
      `<button class="cat-pill ${state.photoCat === "all" ? "active" : ""}" data-cat="all">All Categories <span class="pill-cnt">${DATA.images.length}</span></button>` +
      DATA.categories
        .map((c) => {
          const cnt = DATA.images.filter((im) => im.category === c.id).length;
          return `
            <button class="cat-pill ${state.photoCat === c.id ? "active" : ""}" data-cat="${esc(c.id)}">
              <span class="dot" style="background:${esc(c.color)}"></span>
              ${esc(c.name)} <span class="pill-cnt">${cnt}</span>
            </button>`;
        })
        .join("");

    // Grouping
    let groupsHtml = "";
    if (filtered.length === 0) {
      groupsHtml = `<div class="card empty-state"><strong>No photos match these filters.</strong><br/><button class="icon-btn" style="margin-top:12px" id="empty-reset">Reset all filters</button></div>`;
    } else if (state.photoGroupBy === "none") {
      groupsHtml = `<div class="photo-grid">${filtered.map(photoCardHtml).join("")}</div>`;
    } else {
      const buckets = new Map();
      for (const im of filtered) {
        let key, title, desc, color;
        if (state.photoGroupBy === "category") {
          const cat = catById[im.category];
          key = cat.id;
          title = cat.name;
          desc = cat.description;
          color = cat.color;
        } else if (state.photoGroupBy === "subcategory") {
          const cat = catById[im.category];
          key = `${cat.id}::${im.subcategory}`;
          title = `${im.subcategory}`;
          desc = cat.name;
          color = cat.color;
        } else if (state.photoGroupBy === "slot") {
          key = im.slotPartId;
          title = `Checklist Slot: ${im.slotLabel}`;
          desc = im.slotPartId === "none" ? "Not part of standard h360Offer checklist slots" : `Part ID: ${im.slotPartId}`;
          color = "#0f766e";
        } else if (state.photoGroupBy === "quality") {
          key = im.quality;
          title = qualityLabel[im.quality];
          desc =
            im.quality === "poor"
              ? "Unusable or severely flawed photos requiring retake"
              : im.quality === "fair"
              ? "Usable with caveats (obstructions, glare, cropping, or framing)"
              : "Clear, sharp site documentation photos";
          color = im.quality === "poor" ? "#b91c1c" : im.quality === "fair" ? "#b45309" : "#15803d";
        }
        if (!buckets.has(key)) buckets.set(key, { title, desc, color, items: [] });
        buckets.get(key).items.push(im);
      }

      groupsHtml = [...buckets.values()]
        .map(
          (g) => `
          <section class="photo-group">
            <div class="photo-group-header">
              <div>
                <div class="photo-group-title">
                  <span class="dot" style="background:${esc(g.color)};width:12px;height:12px"></span>
                  <span>${esc(g.title)}</span>
                  <span class="nav-count">${g.items.length}</span>
                </div>
                <div class="photo-group-desc">${esc(g.desc)}</div>
              </div>
            </div>
            <div class="photo-grid">${g.items.map(photoCardHtml).join("")}</div>
          </section>`
        )
        .join("");
    }

    el.innerHTML = `
      <div class="section-header">
        <div>
          <h1 class="section-title">Site Survey Photos</h1>
          <p class="section-subtitle">All 48 images visually inspected, categorized, mapped to Reonic checklist slots, and audited for quality &amp; site red flags. Click any photo for full-resolution inspection.</p>
        </div>
      </div>

      <div class="pill-bar">${pillsHtml}</div>

      <div class="toolbar">
        <input type="search" id="photo-search" class="search-input" placeholder="Search titles, OCR numbers (48312, 3x35A), asbestos, boiler, filename…" value="${esc(state.photoQuery)}" />
        <select id="photo-group" class="select-ctrl" title="Group photos by">
          <option value="category" ${state.photoGroupBy === "category" ? "selected" : ""}>Group: Category</option>
          <option value="subcategory" ${state.photoGroupBy === "subcategory" ? "selected" : ""}>Group: Subcategory</option>
          <option value="slot" ${state.photoGroupBy === "slot" ? "selected" : ""}>Group: Checklist Slot</option>
          <option value="quality" ${state.photoGroupBy === "quality" ? "selected" : ""}>Group: Photo Quality</option>
          <option value="none" ${state.photoGroupBy === "none" ? "selected" : ""}>Group: Flat Grid</option>
        </select>
        <select id="photo-sort" class="select-ctrl" title="Sort photos by">
          <option value="category" ${state.photoSortBy === "category" ? "selected" : ""}>Sort: Category</option>
          <option value="quality_asc" ${state.photoSortBy === "quality_asc" ? "selected" : ""}>Sort: Quality (Worst First)</option>
          <option value="quality_desc" ${state.photoSortBy === "quality_desc" ? "selected" : ""}>Sort: Quality (Best First)</option>
          <option value="flags_desc" ${state.photoSortBy === "flags_desc" ? "selected" : ""}>Sort: Most Red Flags</option>
          <option value="filename" ${state.photoSortBy === "filename" ? "selected" : ""}>Sort: Filename (A–Z)</option>
          <option value="size_desc" ${state.photoSortBy === "size_desc" ? "selected" : ""}>Sort: File Size</option>
        </select>
        <select id="photo-slot" class="select-ctrl" title="Filter by checklist slot">
          <option value="all">All Checklist Slots</option>
          ${slotOpts
            .map((o) => `<option value="${esc(o.id)}" ${state.photoSlot === o.id ? "selected" : ""}>${esc(o.label)}</option>`)
            .join("")}
        </select>
        <select id="photo-quality" class="select-ctrl" title="Filter by quality">
          <option value="all" ${state.photoQuality === "all" ? "selected" : ""}>All Quality</option>
          <option value="good" ${state.photoQuality === "good" ? "selected" : ""}>Good Only</option>
          <option value="fair" ${state.photoQuality === "fair" ? "selected" : ""}>Fair / Caution</option>
          <option value="poor" ${state.photoQuality === "poor" ? "selected" : ""}>Poor / Retake</option>
        </select>
        <button class="toggle-chip ${state.photoFlagsOnly ? "active" : ""}" id="photo-flags-btn">⚑ Red Flags</button>
        <button class="toggle-chip ${state.photoOcrOnly ? "active" : ""}" id="photo-ocr-btn">Aa Readable Text</button>
        <button class="icon-btn" id="photo-reset-btn">Reset</button>
        <span class="result-meta">Showing ${filtered.length} / ${DATA.images.length}</span>
      </div>

      <div id="photos-container">${groupsHtml}</div>
    `;

    // Bind events
    el.querySelectorAll("[data-cat]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.photoCat = btn.dataset.cat;
        renderPhotos();
      })
    );
    const searchEl = el.querySelector("#photo-search");
    searchEl.addEventListener("input", (e) => {
      state.photoQuery = e.target.value;
      const pos = e.target.selectionStart;
      renderPhotos();
      const nextInput = document.getElementById("photo-search");
      if (nextInput) {
        nextInput.focus();
        nextInput.setSelectionRange(pos, pos);
      }
    });
    el.querySelector("#photo-group").addEventListener("change", (e) => {
      state.photoGroupBy = e.target.value;
      renderPhotos();
    });
    el.querySelector("#photo-sort").addEventListener("change", (e) => {
      state.photoSortBy = e.target.value;
      renderPhotos();
    });
    el.querySelector("#photo-slot").addEventListener("change", (e) => {
      state.photoSlot = e.target.value;
      renderPhotos();
    });
    el.querySelector("#photo-quality").addEventListener("change", (e) => {
      state.photoQuality = e.target.value;
      renderPhotos();
    });
    el.querySelector("#photo-flags-btn").addEventListener("click", () => {
      state.photoFlagsOnly = !state.photoFlagsOnly;
      renderPhotos();
    });
    el.querySelector("#photo-ocr-btn").addEventListener("click", () => {
      state.photoOcrOnly = !state.photoOcrOnly;
      renderPhotos();
    });
    el.querySelector("#photo-reset-btn").addEventListener("click", () => {
      resetPhotoFilters();
      renderPhotos();
    });
    const emptyReset = el.querySelector("#empty-reset");
    if (emptyReset) {
      emptyReset.addEventListener("click", () => {
        resetPhotoFilters();
        renderPhotos();
      });
    }
    el.querySelectorAll("[data-open-photo]").forEach((card) =>
      card.addEventListener("click", () => openLightbox(card.dataset.openPhoto, filtered))
    );
  }

  // Lightbox
  function openLightbox(filename, list) {
    state.lbList = list && list.length ? list : DATA.images;
    state.lbIdx = Math.max(0, state.lbList.findIndex((x) => x.filename === filename));
    renderLightbox();
    document.getElementById("lightbox-backdrop").classList.add("open");
    document.body.style.overflow = "hidden";
  }

  function closeLightbox() {
    document.getElementById("lightbox-backdrop").classList.remove("open");
    document.body.style.overflow = "";
  }

  function stepLightbox(delta) {
    if (!state.lbList.length) return;
    state.lbIdx = (state.lbIdx + delta + state.lbList.length) % state.lbList.length;
    renderLightbox();
  }

  function renderLightbox() {
    const im = state.lbList[state.lbIdx];
    if (!im) return;
    const cat = catById[im.category];
    document.getElementById("lb-img").src = im.relPath;
    document.getElementById("lb-img").alt = im.title;
    document.getElementById("lb-counter").textContent = `${state.lbIdx + 1} / ${state.lbList.length}`;
    document.getElementById("lb-title").textContent = im.title;
    document.getElementById("lb-sub").innerHTML = `
      <span class="badge badge-${esc(im.quality)}">${esc(qualityLabel[im.quality])}</span>
      <span class="badge-slot" style="border-color:${esc(cat.color)};color:${esc(cat.color)}">${esc(cat.name)} · ${esc(im.subcategory)}</span>
    `;

    const flagsHtml =
      im.redFlags && im.redFlags.length
        ? `<div><div class="kv-block-label">Technical / Quality Flags</div><div class="flag-row">${im.redFlags.map((f) => `<span class="badge-flag">${esc(f)}</span>`).join("")}</div></div>`
        : "";

    const ocrHtml = im.readableText
      ? `<div><div class="kv-block-label">Visible Text / Numbers</div><div class="ocr-box">${esc(im.readableText)}</div></div>`
      : "";

    document.getElementById("lb-body").innerHTML = `
      <div>
        <div class="kv-block-label">Reonic Checklist Photo Slot</div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="badge-slot" style="font-size:12.5px;padding:4px 9px">${esc(im.slotLabel)}</span>
          ${im.slotPartId !== "none" ? `<button class="ts-jump" id="lb-jump-cl">View in Checklist ↗</button>` : ""}
        </div>
      </div>
      ${ocrHtml}
      ${flagsHtml}
      <div>
        <div class="kv-block-label">Visual Inspection Notes</div>
        <div style="font-size:13px;color:var(--text-secondary)">${esc(im.description)}</div>
      </div>
      <div>
        <div class="kv-block-label">Photo Quality Assessment</div>
        <div style="font-size:12.5px;color:var(--text-secondary)">${esc(im.qualityNote)}</div>
      </div>
      <div>
        <div class="kv-block-label">Visual Grouping Clue</div>
        <div style="font-size:12.5px;color:var(--text-secondary)">${esc(im.groupHint)}</div>
      </div>
      <div>
        <div class="kv-block-label">File Metadata</div>
        <div class="meta-table">
          <div class="meta-cell"><strong>Resolution</strong>${im.width} × ${im.height} (${esc(im.orientation)})</div>
          <div class="meta-cell"><strong>File Size</strong>${im.sizeKB} KB</div>
          <div class="meta-cell" style="grid-column:1/-1"><strong>Filename</strong><span style="font-family:var(--font-mono);word-break:break-all">${esc(im.filename)}</span></div>
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:4px">
        <button class="icon-btn" id="lb-copy-fn">Copy Filename</button>
        <a class="icon-btn" href="${esc(im.relPath)}" target="_blank" rel="noopener">Open Full Image ↗</a>
      </div>
    `;

    const copyBtn = document.getElementById("lb-copy-fn");
    copyBtn.addEventListener("click", () => {
      navigator.clipboard?.writeText(im.filename);
      copyBtn.textContent = "✓ Copied!";
      setTimeout(() => (copyBtn.textContent = "Copy Filename"), 1400);
    });
    const jumpCl = document.getElementById("lb-jump-cl");
    if (jumpCl) {
      jumpCl.addEventListener("click", () => {
        closeLightbox();
        state.clType = "Image";
        state.clBlock = "all";
        setTab("checklist");
      });
    }
  }

  // ==========================
  // TAB 3: TRANSCRIPTS
  // ==========================
  function renderTranscripts() {
    const el = document.getElementById("view-transcripts");
    const selectorHtml =
      DATA.transcripts
        .map(
          (t, i) => `
          <button class="tr-btn ${state.trSelected === t.id ? "active" : ""}" data-select-tr="${esc(t.id)}">
            <div class="tr-btn-name">Transcript ${i + 1} · ${esc(t.customer)}</div>
            <div class="tr-btn-sub">${esc(t.meetingName)} · ${Math.round(t.durationSeconds / 60)} min · ${t.segmentCount} turns</div>
          </button>`
        )
        .join("") +
      `
        <button class="tr-btn ${state.trSelected === "compare" ? "active" : ""}" data-select-tr="compare" style="flex:0.7">
          <div class="tr-btn-name">⇄ Compare All 3</div>
          <div class="tr-btn-sub">Full extracted checklist comparison matrix</div>
        </button>`;

    if (state.trSelected === "compare") {
      el.innerHTML = `
        <div class="section-header">
          <div>
            <h1 class="section-title">Consultation Transcripts</h1>
            <p class="section-subtitle">Three ~29-minute customer home consultations analyzed, structured, and mapped to exact Reonic checklist items.</p>
          </div>
        </div>
        <div class="tr-selector">${selectorHtml}</div>
        ${renderTranscriptCompare()}
      `;
      bindTranscriptSelectors(el);
      return;
    }

    const tr = DATA.transcripts.find((t) => t.id === state.trSelected) || DATA.transcripts[0];
    const speakers = [...new Set(tr.segments.map((s) => s.speaker))];

    // Left panel content
    let leftBody = "";
    if (state.trSubtab === "facts") {
      leftBody = tr.factGroups
        .map(
          (g) => `
          <div class="fact-group">
            <h4>${esc(g.title)}</h4>
            <div class="fact-list">
              ${g.items
                .map(
                  ([k, v]) => `
                  <div class="fact-item">
                    <div class="fact-key">${esc(k)}</div>
                    <div>${esc(v)}</div>
                  </div>`
                )
                .join("")}
            </div>
          </div>`
        )
        .join("");
    } else {
      // Checklist answers grouped by Reonic block
      const blocksHtml = DATA.checklist.blocks
        .map((b, bi) => {
          const rows = [];
          for (const seg of b.segments) {
            for (const it of seg.items) {
              const ans = tr.checklistAnswers[it.id];
              if (!ans) continue;
              rows.push({ segName: seg.name, item: it, ans });
            }
          }
          if (!rows.length) return "";
          return `
            <div style="border-bottom:1px solid var(--border)">
              <div style="background:${esc(b.backgroundColor)};color:#fff;padding:7px 16px;font-weight:700;font-size:12.5px">
                ${esc(b.name)}${bi === 2 ? " (PV)" : bi === 3 ? " (Heat pump)" : ""} · ${rows.length} extracted
              </div>
              ${rows
                .map(
                  ({ segName, item, ans }) => `
                  <div class="ans-row">
                    <div class="ans-head">
                      <span class="ans-q">${esc(segName)} → ${esc(item.title)}</span>
                      ${ans.segmentIndex !== null ? `<button class="ts-jump" data-jump-seg="${ans.segmentIndex}">${fmtTime(ans.t)} ↗</button>` : ""}
                    </div>
                    <div class="ans-val">${esc(ans.answer)}</div>
                    ${ans.quote ? `<div class="ans-quote">“${esc(ans.quote)}”</div>` : ""}
                  </div>`
                )
                .join("")}
            </div>`;
        })
        .join("");
      leftBody = blocksHtml || `<div class="empty-state">No checklist mappings.</div>`;
    }

    // Filtered verbatim turns
    const q = state.trQuery.trim().toLowerCase();
    const visibleTurns = tr.segments
      .map((seg, idx) => ({ ...seg, idx }))
      .filter((seg) => {
        if (state.trSpeaker !== "all" && seg.speaker !== state.trSpeaker) return false;
        if (q && !seg.text.toLowerCase().includes(q) && !(tr.speakerMap[seg.speaker] || "").toLowerCase().includes(q)) return false;
        return true;
      });

    const turnsHtml = visibleTurns
      .map((seg) => {
        const spkNum = seg.speaker.replace(/\D/g, "") || "1";
        const spkName = tr.speakerMap[seg.speaker] || seg.speaker;
        return `
          <div class="turn ${state.trHighlightSeg === seg.idx ? "highlight" : ""}" id="turn-${seg.idx}">
            <div class="turn-ts">${fmtTime(seg.timeSeconds)}</div>
            <div>
              <div class="turn-speaker spk-${esc(spkNum)}">${esc(spkName)}</div>
              <div class="turn-text">${highlightQuery(seg.text, state.trQuery)}</div>
            </div>
          </div>`;
      })
      .join("");

    el.innerHTML = `
      <div class="section-header">
        <div>
          <h1 class="section-title">Consultation Transcripts</h1>
          <p class="section-subtitle">Click any timestamp badge on extracted checklist items to jump straight to that exact quote in the full transcript.</p>
        </div>
      </div>

      <div class="tr-selector">${selectorHtml}</div>

      <div class="card tr-hero">
        <div>
          <div style="font-size:12px;font-weight:700;color:var(--text-muted);text-transform:uppercase">${esc(tr.file)} · ${fmtTime(tr.durationSeconds)} · ${tr.segmentCount} turns</div>
          <h2 style="margin:3px 0 2px;font-size:18px">${esc(tr.customer)} — ${esc(tr.meetingName)}</h2>
          <div style="font-size:13px;color:var(--text-secondary)">Consultant: <strong>${esc(tr.consultant)}</strong> · Quote: <strong>${esc(tr.quotePrice)}</strong> · Timeline: <strong>${esc(tr.timeline)}</strong></div>
          <div class="tr-tags">${tr.scopeTags.map((tg) => `<span class="tr-tag">${esc(tg)}</span>`).join("")}</div>
        </div>
      </div>

      <div class="traps-box">
        <div class="traps-title">⚠ Key Self-Corrections &amp; AI Extraction Traps in This Call (${tr.traps.length})</div>
        <div class="traps-grid">
          ${tr.traps.map(([k, v]) => `<div><strong>${esc(k)}:</strong> ${esc(v)}</div>`).join("")}
        </div>
      </div>

      <div class="tr-split">
        <div class="card">
          <div class="subtabs">
            <button class="subtab ${state.trSubtab === "facts" ? "active" : ""}" data-subtab="facts">Structured Fact Summary</button>
            <button class="subtab ${state.trSubtab === "checklist" ? "active" : ""}" data-subtab="checklist">Extracted Reonic Checklist (${Object.keys(tr.checklistAnswers).length})</button>
          </div>
          <div>${leftBody}</div>
        </div>

        <div class="card transcript-pane">
          <div class="transcript-toolbar">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
              <strong style="font-size:13.5px">Full Verbatim Transcript</strong>
              <span style="font-size:12px;color:var(--text-muted)">${visibleTurns.length} / ${tr.segmentCount} turns</span>
            </div>
            <input type="search" id="tr-search" class="search-input" placeholder="Search verbatim dialogue (e.g. meter, dormer, subsidy, rhubarb…)" value="${esc(state.trQuery)}" />
            <div class="speaker-chips">
              <button class="toggle-chip ${state.trSpeaker === "all" ? "active" : ""}" data-spk="all">All Speakers</button>
              ${speakers
                .map(
                  (sp) =>
                    `<button class="toggle-chip ${state.trSpeaker === sp ? "active" : ""}" data-spk="${esc(sp)}">${esc(tr.speakerMap[sp] || sp)}</button>`
                )
                .join("")}
            </div>
          </div>
          <div class="transcript-scroll" id="tr-scroll">
            ${turnsHtml || `<div class="empty-state">No matching transcript lines.</div>`}
          </div>
        </div>
      </div>
    `;

    bindTranscriptSelectors(el);
    el.querySelectorAll("[data-subtab]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.trSubtab = btn.dataset.subtab;
        renderTranscripts();
      })
    );
    el.querySelectorAll("[data-spk]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.trSpeaker = btn.dataset.spk;
        renderTranscripts();
      })
    );
    const trSearch = el.querySelector("#tr-search");
    if (trSearch) {
      trSearch.addEventListener("input", (e) => {
        state.trQuery = e.target.value;
        const pos = e.target.selectionStart;
        renderTranscripts();
        const next = document.getElementById("tr-search");
        if (next) {
          next.focus();
          next.setSelectionRange(pos, pos);
        }
      });
    }
    el.querySelectorAll("[data-jump-seg]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const segIdx = Number(btn.dataset.jumpSeg);
        state.trSpeaker = "all";
        state.trQuery = "";
        state.trHighlightSeg = segIdx;
        renderTranscripts();
        setTimeout(() => {
          const target = document.getElementById(`turn-${segIdx}`);
          if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 30);
      })
    );
  }

  function bindTranscriptSelectors(el) {
    el.querySelectorAll("[data-select-tr]").forEach((btn) =>
      btn.addEventListener("click", () => {
        state.trSelected = btn.dataset.selectTr;
        state.trQuery = "";
        state.trSpeaker = "all";
        state.trHighlightSeg = null;
        renderTranscripts();
      })
    );
  }

  function renderTranscriptCompare() {
    const [t1, t2, t3] = DATA.transcripts;
    const rows = [];
    for (const [bi, b] of DATA.checklist.blocks.entries()) {
      for (const seg of b.segments) {
        for (const it of seg.items) {
          if (!["Radio", "Checkbox", "Freetext"].includes(it.type)) continue;
          const a1 = t1.checklistAnswers[it.id]?.answer || "—";
          const a2 = t2.checklistAnswers[it.id]?.answer || "—";
          const a3 = t3.checklistAnswers[it.id]?.answer || "—";
          if (a1 === "—" && a2 === "—" && a3 === "—") continue;
          rows.push({ block: `${b.name}${bi === 2 ? " (PV)" : bi === 3 ? " (HP)" : ""}`, color: b.backgroundColor, title: it.title, a1, a2, a3 });
        }
      }
    }
    return `
      <div class="card">
        <div style="padding:14px 18px;border-bottom:1px solid var(--border)">
          <h3 style="margin:0;font-size:15px">Side-by-Side Extracted Checklist Matrix (All 3 Appointments)</h3>
        </div>
        <div class="table-wrap">
          <table class="compare-table">
            <thead>
              <tr>
                <th>Checklist Field</th>
                <th>T1 · Peter &amp; Mrs. Becker</th>
                <th>T2 · Rolf &amp; Mrs. Fischer</th>
                <th>T3 · Mr. Hoffmann</th>
              </tr>
            </thead>
            <tbody>
              ${rows
                .map(
                  (r) => `
                  <tr>
                    <td>
                      <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${esc(r.color)};margin-right:6px"></span>
                      ${esc(r.title)}
                      <div style="font-size:11px;font-weight:500;color:var(--text-muted)">${esc(r.block)}</div>
                    </td>
                    <td>${esc(r.a1)}</td>
                    <td>${esc(r.a2)}</td>
                    <td>${esc(r.a3)}</td>
                  </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  // ==========================
  // TAB 4: CHECKLIST & SCHEMA
  // ==========================
  function renderChecklist() {
    const el = document.getElementById("view-checklist");
    const q = state.clQuery.trim().toLowerCase();
    const [t1, t2, t3] = DATA.transcripts;

    const blocksHtml = DATA.checklist.blocks
      .map((b, bi) => {
        if (state.clBlock !== "all" && String(bi) !== state.clBlock) return "";
        const blockLabel = `${b.name}${bi === 2 ? " — PV system" : bi === 3 ? " — Heat pump" : ""}`;

        const segsHtml = b.segments
          .map((seg) => {
            const visibleItems = seg.items.filter((it) => {
              if (state.clType !== "all" && it.type !== state.clType) return false;
              if (state.clReqOnly) {
                const isReq =
                  it.required === true ||
                  (Array.isArray(it.parts) && it.parts.some((p) => p.required === true));
                if (!isReq) return false;
              }
              if (q) {
                const hay = [
                  b.name,
                  seg.name,
                  it.title,
                  it.description,
                  it.type,
                  it.id,
                  ...(it.parts || []).map((p) => `${p.title || ""} ${p.text || ""}`),
                ]
                  .join(" ")
                  .toLowerCase();
                if (!hay.includes(q)) return false;
              }
              return true;
            });

            if (!visibleItems.length) return "";

            const itemsHtml = visibleItems
              .map((it) => {
                const isReq =
                  it.required === true ||
                  (Array.isArray(it.parts) && it.parts.some((p) => p.required === true));

                let bodyExtra = "";

                if (it.type === "Radio" || it.type === "Checkbox") {
                  bodyExtra += `<div class="opt-list">${(it.parts || []).map((p) => `<span class="opt-chip">${esc(p.text)}</span>`).join("")}</div>`;
                }

                if (["Radio", "Checkbox", "Freetext"].includes(it.type)) {
                  const a1 = t1.checklistAnswers[it.id];
                  const a2 = t2.checklistAnswers[it.id];
                  const a3 = t3.checklistAnswers[it.id];
                  if (a1 || a2 || a3) {
                    bodyExtra += `
                      <div class="cl-answers-grid">
                        <div class="cl-ans-card"><strong>T1 · Becker</strong>${esc(a1 ? a1.answer : "—")}</div>
                        <div class="cl-ans-card"><strong>T2 · Fischer</strong>${esc(a2 ? a2.answer : "—")}</div>
                        <div class="cl-ans-card"><strong>T3 · Hoffmann</strong>${esc(a3 ? a3.answer : "—")}</div>
                      </div>`;
                  }
                }

                if (it.type === "Image") {
                  bodyExtra += (it.parts || [])
                    .map((p) => {
                      const lookupId = p.id === "c2cc9f8f-e808-45d9-aae5-762d7e284408" ? "99f5a523-c637-4204-a0f9-2b7cf5a1cb3f" : p.id;
                      const matched = DATA.images.filter((im) => im.slotPartId === lookupId);
                      const thumbs = matched.length
                        ? `<div class="slot-thumbs">${matched
                            .map(
                              (im) => `
                              <div class="mini-thumb" data-cl-photo="${esc(im.filename)}" title="${esc(im.title)}">
                                <img src="${esc(im.relPath)}" alt="${esc(im.title)}" loading="lazy" />
                                <div class="mini-thumb-lbl">${esc(im.shortCode)} · ${esc(im.quality)}</div>
                              </div>`
                            )
                            .join("")}</div>`
                        : `<div style="margin-top:4px"><span class="badge badge-fair">0 matching photos in 48-image dataset (Coverage Gap)</span></div>`;
                      return `
                        <div style="padding:8px 10px;background:var(--bg);border:1px solid var(--border);border-radius:8px">
                          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12.5px">
                            <strong>Slot: ${esc(p.title)}</strong>
                            ${p.required ? `<span class="req-pill">Required</span>` : ""}
                            <span class="opt-chip">${esc(p.allowedAttachmentType)} · max ${p.maxAttachments}</span>
                            <span style="margin-left:auto;font-family:var(--font-mono);font-size:11px;color:var(--text-muted)">${matched.length} photo${matched.length === 1 ? "" : "s"}</span>
                          </div>
                          ${thumbs}
                        </div>`;
                    })
                    .join("");
                }

                if (it.type === "Signature") {
                  bodyExtra += `<div class="opt-list"><span class="opt-chip">Signer: ${esc(it.signingPersonType)}</span>${it.locksSegment ? `<span class="opt-chip">🔒 Locks Segment</span>` : ""}</div>`;
                }

                const cleanDesc = (it.description || "").replace(/<\/?mark>/g, "").replace(/\*\*/g, "");

                return `
                  <div class="cl-item">
                    <div class="cl-item-top">
                      <span class="type-pill type-${esc(it.type)}">${esc(it.type)}</span>
                      <strong style="font-size:13.5px">${highlightQuery(it.title || "", state.clQuery)}</strong>
                      ${isReq ? `<span class="req-pill">Required</span>` : ""}
                      <span style="margin-left:auto;font-family:var(--font-mono);font-size:10.5px;color:var(--text-muted)">${esc(it.id.slice(0, 8))}</span>
                    </div>
                    ${cleanDesc ? `<div style="font-size:12.5px;color:var(--text-muted)">${esc(cleanDesc)}</div>` : ""}
                    ${bodyExtra}
                  </div>`;
              })
              .join("");

            return `
              <div>
                <div class="seg-header">
                  <span>Segment: ${esc(seg.name)}</span>
                  <span style="font-size:11.5px;color:var(--text-muted)">${visibleItems.length} item${visibleItems.length === 1 ? "" : "s"}</span>
                </div>
                ${itemsHtml}
              </div>`;
          })
          .join("");

        if (!segsHtml) return "";

        return `
          <div class="card block-card">
            <div class="block-banner" style="background:${esc(b.backgroundColor)}">
              <h3>Block ${bi + 1}: ${esc(blockLabel)}</h3>
              <span>${b.segments.length} segment${b.segments.length === 1 ? "" : "s"}</span>
            </div>
            ${segsHtml}
          </div>`;
      })
      .join("");

    el.innerHTML = `
      <div class="section-header">
        <div>
          <h1 class="section-title">Reonic Checklist Template &amp; Schema</h1>
          <p class="section-subtitle"><code>checklist.example.en.json</code> (type: <code>${esc(DATA.checklist.type)}</code>) enriched with inline photo-slot thumbnails and extracted answers from all 3 transcripts.</p>
        </div>
        <button class="icon-btn" id="toggle-ts-btn">${state.showTypesTs ? "Hide" : "Show"} checklist.types.ts</button>
      </div>

      ${
        state.showTypesTs
          ? `
          <div class="card card-pad" style="margin-bottom:18px">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px">
              <div>
                <strong>checklist.types.ts</strong>
                <span style="font-size:12px;color:var(--text-muted);margin-left:8px">11 item types (5 input + 6 display-only) · 9 parent stages · ConditionalAction visibility rules</span>
              </div>
              <button class="icon-btn" id="copy-ts-btn">Copy TypeScript Schema</button>
            </div>
            <pre class="code-box">${esc(DATA.checklistTypesTs)}</pre>
          </div>`
          : ""
      }

      <div class="toolbar">
        <input type="search" id="cl-search" class="search-input" placeholder="Search checklist questions, image slots, options, or UUIDs…" value="${esc(state.clQuery)}" />
        <select id="cl-block" class="select-ctrl">
          <option value="all" ${state.clBlock === "all" ? "selected" : ""}>All 4 Blocks</option>
          <option value="0" ${state.clBlock === "0" ? "selected" : ""}>Block 1: PV</option>
          <option value="1" ${state.clBlock === "1" ? "selected" : ""}>Block 2: Heat pump</option>
          <option value="2" ${state.clBlock === "2" ? "selected" : ""}>Block 3: Grid Reg (PV)</option>
          <option value="3" ${state.clBlock === "3" ? "selected" : ""}>Block 4: Grid Reg (HP)</option>
        </select>
        <select id="cl-type" class="select-ctrl">
          <option value="all" ${state.clType === "all" ? "selected" : ""}>All Item Types</option>
          <option value="Image" ${state.clType === "Image" ? "selected" : ""}>Image Slots (16)</option>
          <option value="Radio" ${state.clType === "Radio" ? "selected" : ""}>Radio Questions</option>
          <option value="Freetext" ${state.clType === "Freetext" ? "selected" : ""}>Freetext Fields</option>
          <option value="Checkbox" ${state.clType === "Checkbox" ? "selected" : ""}>Checkboxes</option>
          <option value="Signature" ${state.clType === "Signature" ? "selected" : ""}>Signatures</option>
          <option value="Title" ${state.clType === "Title" ? "selected" : ""}>Titles</option>
          <option value="Description" ${state.clType === "Description" ? "selected" : ""}>Descriptions</option>
        </select>
        <button class="toggle-chip ${state.clReqOnly ? "active" : ""}" id="cl-req-btn">Required Only</button>
        <button class="icon-btn" id="cl-reset-btn">Reset</button>
      </div>

      ${blocksHtml || `<div class="card empty-state">No checklist items match your filter.</div>`}
    `;

    el.querySelector("#toggle-ts-btn").addEventListener("click", () => {
      state.showTypesTs = !state.showTypesTs;
      renderChecklist();
    });
    const copyTs = el.querySelector("#copy-ts-btn");
    if (copyTs) {
      copyTs.addEventListener("click", () => {
        navigator.clipboard?.writeText(DATA.checklistTypesTs);
        copyTs.textContent = "✓ Copied!";
        setTimeout(() => (copyTs.textContent = "Copy TypeScript Schema"), 1400);
      });
    }
    const clSearch = el.querySelector("#cl-search");
    clSearch.addEventListener("input", (e) => {
      state.clQuery = e.target.value;
      const pos = e.target.selectionStart;
      renderChecklist();
      const next = document.getElementById("cl-search");
      if (next) {
        next.focus();
        next.setSelectionRange(pos, pos);
      }
    });
    el.querySelector("#cl-block").addEventListener("change", (e) => {
      state.clBlock = e.target.value;
      renderChecklist();
    });
    el.querySelector("#cl-type").addEventListener("change", (e) => {
      state.clType = e.target.value;
      renderChecklist();
    });
    el.querySelector("#cl-req-btn").addEventListener("click", () => {
      state.clReqOnly = !state.clReqOnly;
      renderChecklist();
    });
    el.querySelector("#cl-reset-btn").addEventListener("click", () => {
      state.clBlock = "all";
      state.clType = "all";
      state.clReqOnly = false;
      state.clQuery = "";
      renderChecklist();
    });
    el.querySelectorAll("[data-cl-photo]").forEach((thumb) =>
      thumb.addEventListener("click", () => {
        const fn = thumb.dataset.clPhoto;
        const im = imgByFile[fn];
        const siblings = DATA.images.filter((x) => x.slotPartId === im.slotPartId);
        openLightbox(fn, siblings);
      })
    );
  }

  // Global bindings
  document.querySelectorAll(".nav-tab").forEach((btn) =>
    btn.addEventListener("click", () => setTab(btn.dataset.tab))
  );
  document.getElementById("theme-toggle").addEventListener("click", toggleTheme);

  // Lightbox bindings
  document.getElementById("lb-close").addEventListener("click", closeLightbox);
  document.getElementById("lb-prev").addEventListener("click", () => stepLightbox(-1));
  document.getElementById("lb-next").addEventListener("click", () => stepLightbox(1));
  document.getElementById("lightbox-backdrop").addEventListener("click", (e) => {
    if (e.target.id === "lightbox-backdrop") closeLightbox();
  });

  document.addEventListener("keydown", (e) => {
    const lbOpen = document.getElementById("lightbox-backdrop").classList.contains("open");
    if (lbOpen) {
      if (e.key === "Escape") closeLightbox();
      if (e.key === "ArrowLeft") stepLightbox(-1);
      if (e.key === "ArrowRight") stepLightbox(1);
    } else if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) {
      const box = document.querySelector(".view.active .search-input");
      if (box) {
        e.preventDefault();
        box.focus();
      }
    }
  });

  initTheme();
  setTab("overview");
})();
