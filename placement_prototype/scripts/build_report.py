"""
Build a standalone interactive HTML dashboard (`output/index.html`) displaying:
  - The collection of analyzed rooms/places with verdict filtering
  - Interactive Before/After comparison slider (Original Photo vs. Nano Banana Placed Render)
  - Scaled Top-Down Metric 2D SVG Blueprint with live Heat Pump Model Switcher
  - Approximated measurements, scale anchors, and deterministic engineering rule checks
  - Browsable Equipment Catalog tab (curated German heat pumps + solar panels + raw KEYMARK/CEC stats)
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any


HTML_TEMPLATE = r"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Heat Pump &amp; Solar PV Site Placement &amp; Feasibility Collection</title>
  <style>
    :root {
      --bg: #0b1120;
      --panel: #111827;
      --card: #162033;
      --border: #26344d;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --green: #10b981;
      --green-bg: rgba(16, 185, 129, 0.14);
      --amber: #f59e0b;
      --amber-bg: rgba(245, 158, 11, 0.14);
      --red: #ef4444;
      --red-bg: rgba(239, 68, 68, 0.14);
      --cyan: #38bdf8;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    .container {
      max-width: 1440px;
      margin: 0 auto;
      padding: 24px 28px 64px;
    }
    header {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: flex-end;
      gap: 16px;
      padding-bottom: 20px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 22px;
    }
    h1 {
      margin: 0 0 6px;
      font-size: 1.65rem;
      letter-spacing: -0.02em;
    }
    .subtitle { color: var(--muted); font-size: 0.92rem; margin: 0; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 12px;
      margin-bottom: 22px;
    }
    .kpi {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px 16px;
    }
    .kpi-label { font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }
    .kpi-val { font-size: 1.55rem; font-weight: 700; margin-top: 4px; }
    .kpi-sub { font-size: 0.78rem; color: var(--muted); margin-top: 2px; }
    .tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 24px;
    }
    .tab-btn {
      background: var(--card);
      color: var(--muted);
      border: 1px solid var(--border);
      padding: 8px 14px;
      border-radius: 999px;
      font-size: 0.86rem;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .tab-btn:hover { color: var(--text); border-color: #475569; }
    .tab-btn.active { background: #1e3a5f; color: #e0f2fe; border-color: var(--cyan); }

    .site-card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 14px;
      margin-bottom: 28px;
      overflow: hidden;
      box-shadow: 0 12px 30px rgba(0, 0, 0, 0.28);
    }
    .site-header {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      padding: 18px 22px;
      background: var(--card);
      border-bottom: 1px solid var(--border);
    }
    .site-title-group h2 { margin: 0 0 4px; font-size: 1.2rem; }
    .site-meta { font-size: 0.84rem; color: var(--muted); display: flex; flex-wrap: wrap; gap: 12px; }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 12px;
      border-radius: 999px;
      font-size: 0.78rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .badge-possible { background: var(--green-bg); color: #34d399; border: 1px solid rgba(52, 211, 153, 0.45); }
    .badge-possible_with_prep { background: var(--amber-bg); color: #fbbf24; border: 1px solid rgba(251, 191, 36, 0.45); }
    .badge-not_possible { background: var(--red-bg); color: #f87171; border: 1px solid rgba(248, 113, 113, 0.45); }
    .badge-needs_wider_photo { background: rgba(234, 88, 12, 0.18); color: #fb923c; border: 1px solid rgba(251, 146, 60, 0.55); }
    .badge-role { background: rgba(56, 189, 248, 0.12); color: #7dd3fc; border: 1px solid rgba(56, 189, 248, 0.35); }
    .badge-critic-pass { background: rgba(16, 185, 129, 0.14); color: #6ee7b7; border: 1px solid rgba(52, 211, 153, 0.4); }
    .badge-critic-warn { background: rgba(245, 158, 11, 0.16); color: #fcd34d; border: 1px solid rgba(251, 191, 36, 0.45); }
    .upload-panel {
      background: var(--card);
      border: 1px dashed #38bdf8;
      border-radius: 12px;
      padding: 14px 18px;
      margin-bottom: 20px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .upload-panel.drag-over { background: #1e2f4d; border-style: solid; }
    .upload-controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      font-size: 0.82rem;
      color: var(--muted);
    }
    .upload-controls select {
      background: #0f172a;
      color: #f8fafc;
      border: 1px solid #334155;
      border-radius: 6px;
      padding: 5px 8px;
      font-size: 0.8rem;
    }
    .upload-btn {
      background: #10b981;
      color: #022c22;
      border: none;
      border-radius: 7px;
      padding: 7px 14px;
      font-size: 0.82rem;
      font-weight: 700;
      cursor: pointer;
    }
    .upload-btn:hover { background: #34d399; }
    .upload-btn:disabled { opacity: 0.55; cursor: wait; }
    .badge-matched { background: rgba(16, 185, 129, 0.16); color: #6ee7b7; border: 1px solid rgba(52, 211, 153, 0.45); }
    .badge-choice { background: rgba(168, 85, 247, 0.16); color: #d8b4fe; border: 1px solid rgba(192, 132, 252, 0.45); }
    .flag-strip {
      padding: 14px 22px 0;
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
      gap: 10px;
    }
    .flag-box {
      border-radius: 9px;
      padding: 10px 13px;
      font-size: 0.82rem;
      border: 1px solid var(--border);
      background: #0d1526;
    }
    .flag-missing { border-left: 4px solid #f59e0b; }
    .flag-conflicting { border-left: 4px solid #ef4444; }
    .flag-overlooked { border-left: 4px solid #a855f7; }
    .flag-pill {
      display: inline-block;
      font-size: 0.68rem;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      padding: 2px 7px;
      border-radius: 4px;
      margin-right: 6px;
    }
    .flag-pill-missing { background: rgba(245, 158, 11, 0.18); color: #fbbf24; }
    .flag-pill-conflicting { background: rgba(239, 68, 68, 0.18); color: #f87171; }
    .flag-pill-overlooked { background: rgba(168, 85, 247, 0.20); color: #d8b4fe; }
    .selection-banner {
      margin: 14px 22px 0;
      padding: 10px 14px;
      border-radius: 9px;
      font-size: 0.85rem;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 8px;
      align-items: center;
    }
    .selection-banner-matched { background: rgba(16, 185, 129, 0.10); border: 1px solid rgba(52, 211, 153, 0.35); color: #d1fae5; }
    .selection-banner-choice { background: rgba(168, 85, 247, 0.11); border: 1px solid rgba(192, 132, 252, 0.40); color: #f3e8ff; }
    .selection-banner-blocked { background: rgba(239, 68, 68, 0.10); border: 1px solid rgba(248, 113, 113, 0.40); color: #fee2e2; }
    .selection-banner-wider { background: rgba(234, 88, 12, 0.14); border: 1px solid rgba(251, 146, 60, 0.48); color: #ffedd5; }
    .quote-chip {
      display: block;
      background: #0b1324;
      border-left: 3px solid #38bdf8;
      padding: 6px 10px;
      margin-top: 6px;
      font-size: 0.78rem;
      color: #cbd5e1;
      border-radius: 0 6px 6px 0;
    }
    tbody tr.clickable-model { cursor: pointer; }
    tbody tr.clickable-model:hover { background: rgba(56, 189, 248, 0.10); }
    .render-tag {
      display: inline-block;
      margin-left: 6px;
      padding: 1px 6px;
      border-radius: 4px;
      font-size: 0.66rem;
      font-weight: 700;
      background: rgba(16, 185, 129, 0.16);
      color: #6ee7b7;
      border: 1px solid rgba(52, 211, 153, 0.35);
      vertical-align: middle;
    }
    .render-btn {
      background: #0ea5e9;
      color: #020617;
      border: none;
      border-radius: 6px;
      padding: 4px 10px;
      font-size: 0.74rem;
      font-weight: 700;
      cursor: pointer;
    }
    .render-btn:hover { background: #38bdf8; }
    .render-btn:disabled { opacity: 0.55; cursor: wait; }

    .visuals-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 18px;
      padding: 20px 22px;
    }
    @media (max-width: 1020px) {
      .visuals-grid { grid-template-columns: 1fr; }
    }
    .visual-box {
      background: #0b1324;
      border: 1px solid var(--border);
      border-radius: 10px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    .visual-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      padding: 10px 14px;
      background: #131f35;
      border-bottom: 1px solid var(--border);
      font-size: 0.82rem;
      font-weight: 600;
      color: #cbd5e1;
    }
    .visual-bar select {
      background: #0f172a;
      color: #f8fafc;
      border: 1px solid #334155;
      border-radius: 6px;
      padding: 4px 8px;
      font-size: 0.8rem;
      max-width: 260px;
    }

    /* Before / After Image Compare */
    .compare-wrap {
      position: relative;
      width: 100%;
      aspect-ratio: 16 / 9;
      background: #020617;
      overflow: hidden;
      user-select: none;
    }
    .compare-wrap img {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .compare-after {
      clip-path: inset(0 0 0 50%);
    }
    .compare-divider {
      position: absolute;
      top: 0;
      bottom: 0;
      left: 50%;
      width: 2px;
      background: #38bdf8;
      box-shadow: 0 0 10px rgba(56, 189, 248, 0.9);
      pointer-events: none;
    }
    .compare-handle {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      width: 34px;
      height: 34px;
      border-radius: 50%;
      background: #0f172a;
      border: 2px solid #38bdf8;
      color: #e0f2fe;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 13px;
      font-weight: 700;
      pointer-events: none;
    }
    .compare-range {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      opacity: 0;
      cursor: ew-resize;
      margin: 0;
    }
    .img-pill {
      position: absolute;
      bottom: 10px;
      padding: 3px 9px;
      border-radius: 6px;
      font-size: 0.72rem;
      font-weight: 700;
      background: rgba(15, 23, 42, 0.82);
      color: #f8fafc;
      border: 1px solid rgba(148, 163, 184, 0.35);
      pointer-events: none;
    }
    .pill-left { left: 10px; }
    .pill-right { right: 10px; color: #6ee7b7; border-color: rgba(16, 185, 129, 0.5); }

    .rejected-overlay {
      position: absolute;
      inset: 0;
      background: linear-gradient(180deg, rgba(127, 29, 29, 0.12), rgba(69, 10, 10, 0.65));
      display: flex;
      align-items: flex-end;
      padding: 16px;
    }
    .rejected-banner {
      background: rgba(69, 10, 10, 0.92);
      border: 1px solid #f87171;
      color: #fecaca;
      padding: 10px 14px;
      border-radius: 8px;
      font-size: 0.82rem;
      width: 100%;
    }

    .blueprint-frame {
      position: relative;
      width: 100%;
      aspect-ratio: 16 / 10;
      background: #ffffff;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      transition: background 0.18s ease;
    }
    .blueprint-frame.drawing-mode {
      background: #ffffff;
      padding: 0;
    }
    .blueprint-frame img {
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
    .view-toggle {
      display: inline-flex;
      background: #0b1222;
      border: 1px solid #334155;
      border-radius: 7px;
      padding: 2px;
      gap: 2px;
    }
    .view-toggle-btn {
      background: transparent;
      color: #94a3b8;
      border: none;
      border-radius: 5px;
      padding: 3px 9px;
      font-size: 0.72rem;
      font-weight: 700;
      cursor: pointer;
      transition: all 0.14s ease;
      white-space: nowrap;
    }
    .view-toggle-btn:hover { color: #f1f5f9; }
    .view-toggle-btn.active {
      background: #1e3a5f;
      color: #e0f2fe;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
    }
    .drawing-action-bar {
      position: absolute;
      right: 10px;
      bottom: 10px;
      display: flex;
      align-items: center;
      gap: 8px;
      background: rgba(15, 23, 42, 0.86);
      color: #e2e8f0;
      padding: 5px 10px;
      border-radius: 7px;
      font-size: 0.72rem;
      border: 1px solid rgba(148, 163, 184, 0.35);
    }

    .details-grid {
      display: grid;
      grid-template-columns: 1.15fr 1fr;
      gap: 18px;
      padding: 0 22px 22px;
    }
    @media (max-width: 1020px) {
      .details-grid { grid-template-columns: 1fr; }
    }
    .subpanel {
      background: #0e1627;
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px 16px;
    }
    .subpanel h3 {
      margin: 0 0 10px;
      font-size: 0.88rem;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #93c5fd;
    }
    .check-row {
      display: flex;
      gap: 10px;
      align-items: flex-start;
      padding: 7px 0;
      border-bottom: 1px solid rgba(51, 65, 85, 0.45);
      font-size: 0.85rem;
    }
    .check-row:last-child { border-bottom: none; }
    .dot {
      flex-shrink: 0;
      padding: 2px 7px;
      border-radius: 5px;
      font-size: 0.7rem;
      font-weight: 800;
      text-transform: uppercase;
      margin-top: 2px;
    }
    .dot-pass { background: var(--green-bg); color: #34d399; }
    .dot-warn { background: var(--amber-bg); color: #fbbf24; }
    .dot-fail { background: var(--red-bg); color: #f87171; }

    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.82rem;
    }
    th, td {
      text-align: left;
      padding: 8px 8px;
      border-bottom: 1px solid rgba(51, 65, 85, 0.55);
    }
    th { color: var(--muted); font-weight: 600; font-size: 0.75rem; text-transform: uppercase; }
    tr.selected-model { background: rgba(16, 185, 129, 0.11); }
    .anchor-chip {
      display: inline-block;
      background: #1e293b;
      border: 1px solid #334155;
      border-radius: 6px;
      padding: 4px 8px;
      margin: 0 6px 6px 0;
      font-size: 0.78rem;
      color: #cbd5e1;
    }
    details summary {
      cursor: pointer;
      font-size: 0.8rem;
      color: var(--cyan);
      margin-top: 10px;
    }
    .prompt-box {
      margin-top: 8px;
      background: #020617;
      border: 1px solid #1e293b;
      border-radius: 6px;
      padding: 10px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.76rem;
      color: #cbd5e1;
      white-space: pre-wrap;
    }
    .hidden { display: none !important; }
    .catalog-section { margin-top: 10px; }
    .catalog-card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 18px 20px;
      margin-bottom: 20px;
    }
    .catalog-card h2 { margin: 0 0 6px; font-size: 1.15rem; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>Heat Pump &amp; Solar PV Site Placement Collection</h1>
        <p class="subtitle">
          Single-photo approximate metric mapping · Deterministic R290, roof-setback &amp; cooling checks · Scaled top-down SVG blueprints · Nano Banana photorealistic renders
        </p>
      </div>
      <div class="site-meta" id="dataset-meta"></div>
    </header>

    <section class="kpi-grid" id="kpi-grid"></section>

    <section class="upload-panel" id="upload-panel">
      <div>
        <strong style="font-size:0.92rem;">Analyze New Field Photo</strong>
        <div style="font-size:0.78rem;color:var(--muted);" id="upload-status">
          Runs Photo Adequacy Gate → 4-Corner Homography → Pass-2 Visual Critic (Photo + Overlay + CAD) → Mount-Type Feasibility
        </div>
      </div>
      <div class="upload-controls">
        <input type="file" id="field-photo-input" accept="image/jpeg,image/png,image/webp" class="hidden" />
        <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
          <input type="checkbox" id="upload-gen-render" /> Generate Nano Banana render
        </label>
        <select id="upload-locale" aria-label="Plan locale">
          <option value="en" selected>EN</option>
          <option value="de">DE</option>
        </select>
        <button type="button" class="upload-btn" id="upload-trigger-btn">Upload Field Photo…</button>
      </div>
    </section>

    <div class="tabs" id="filter-tabs">
      <button class="tab-btn active" data-filter="all">All Locations</button>
      <button class="tab-btn" data-filter="possible">Possible</button>
      <button class="tab-btn" data-filter="possible_with_prep">Possible with Prep</button>
      <button class="tab-btn" data-filter="needs_wider_photo">Needs Wider Photo</button>
      <button class="tab-btn" data-filter="not_possible">Not Possible</button>
      <button class="tab-btn" data-filter="heat_pump">Heat Pumps</button>
      <button class="tab-btn" data-filter="roof_pv">Solar Roofs (PV)</button>
      <button class="tab-btn" data-filter="pv_indoor">PV Inverters &amp; Batteries</button>
      <button class="tab-btn" data-filter="catalog">Equipment Catalog</button>
    </div>

    <main id="sites-container"></main>
    <section id="catalog-container" class="catalog-section hidden"></section>
  </div>

  <script>
    const COLLECTION = __COLLECTION_JSON__;
    const CATALOG = __CATALOG_JSON__;

    function esc(s) {
      return String(s ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
    }

    function renderKPIs() {
      const total = COLLECTION.length;
      const possible = COLLECTION.filter(r => r.feasibility.verdict === "possible").length;
      const prep = COLLECTION.filter(r => r.feasibility.verdict === "possible_with_prep").length;
      const wider = COLLECTION.filter(r => r.feasibility.verdict === "needs_wider_photo").length;
      const nope = COLLECTION.filter(r => r.feasibility.verdict === "not_possible").length;
      const totalFlags = COLLECTION.reduce((acc, r) => acc + (r.feasibility.copilot_flags?.length || 0), 0);
      const needsChoice = COLLECTION.filter(r => r.feasibility.selection_mode === "needs_user_choice").length;
      const hplibRows = CATALOG.raw_datasets?.hplib_keymark?.record_count ?? 0;
      const cecRows = CATALOG.raw_datasets?.nrel_cec_modules?.record_count ?? 0;
      const cecInvRows = CATALOG.raw_datasets?.nrel_cec_inverters?.record_count ?? 0;
      const hpCount = (CATALOG.curated_heat_pumps || []).length;
      const pvCount = (CATALOG.curated_solar_panels || []).length;
      const invCount = (CATALOG.curated_pv_inverters || []).length;
      const batCount = (CATALOG.curated_pv_batteries || []).length;

      document.getElementById("dataset-meta").innerHTML =
        `<span>Raw KEYMARK heat pumps: <strong>${hplibRows.toLocaleString()}</strong></span>` +
        `<span>Raw CEC PV modules: <strong>${cecRows.toLocaleString()}</strong></span>` +
        `<span>Raw CEC PV inverters: <strong>${cecInvRows.toLocaleString()}</strong></span>`;

      const kpis = [
        { label: "Locations Analyzed", val: total, sub: `${possible + prep} feasible · ${nope} blocked · ${wider} retake` },
        { label: "Copilot Flags Raised", val: totalFlags, sub: "Missing · Conflicting · Overlooked", color: "#fbbf24" },
        { label: "User Choice Required", val: needsChoice, sub: "Ambiguous/missing specs (no guessing)", color: "#d8b4fe" },
        { label: "Not Possible / Retake", val: `${nope} / ${wider}`, sub: "Hard blockers vs. insufficient framing", color: "#f87171" },
        { label: "Curated Placement Models", val: `${hpCount} HP · ${pvCount} Solar · ${invCount + batCount} PV`, sub: "Heat pumps, solar panels, inverters & batteries", color: "#38bdf8" },
      ];
      document.getElementById("kpi-grid").innerHTML = kpis.map(k => `
        <div class="kpi">
          <div class="kpi-label">${k.label}</div>
          <div class="kpi-val" style="${k.color ? `color:${k.color}` : ""}">${k.val}</div>
          <div class="kpi-sub">${k.sub}</div>
        </div>
      `).join("");
    }

    function renderChecks(checks) {
      return (checks || []).map(c => `
        <div class="check-row">
          <span class="dot dot-${esc(c.status)}">${esc(c.status)}</span>
          <div><strong>${esc(c.rule)}:</strong> ${esc(c.detail)}</div>
        </div>
      `).join("");
    }

    function renderSiteCard(rec, idx) {
      const s = rec.scene;
      const f = rec.feasibility;
      const a = rec.assets;
      const t = rec.transcript;
      const primary = f.primary_recommendation;
      const feasibleModels = (f.recommended_models || []).filter(m => m.fit_status !== "not_possible");
      const mode = f.selection_mode || "needs_user_choice";

      const modelOptions = feasibleModels.map((m, i) => {
        const capLabel = m.unit_role === "roof_pv"
          ? `${m.module_count}× · ${m.array_kwp} kWp`
          : (m.unit_role === "pv_battery" ? `${m.usable_capacity_kwh} kWh` : `${m.rated_power_kw} kW`);
        return `<option value="${esc(m.model_id)}" ${i === 0 ? "selected" : ""}>${esc(m.manufacturer)} ${esc(m.model)} (${capLabel} · ${esc(m.fit_status.replaceAll('_',' '))})</option>`;
      }).join("");

      const hasPlacedRender = Boolean(a.placed_render);
      const afterSrc = a.placed_render || a.overlay_image;
      const isFeasible = f.verdict === "possible" || f.verdict === "possible_with_prep";
      const isWiderNeeded = f.verdict === "needs_wider_photo";
      let photoBlock = "";
      let photoBarRight = "";

      if (isFeasible && afterSrc) {
        photoBarRight = hasPlacedRender
          ? (mode === "needs_user_choice"
            ? "Drag slider · Nano Banana Preview (click any option below to switch)"
            : "Drag slider · Original vs. Nano Banana 2.1")
          : "Drag slider · Perspective Spatial Overlay";
        const pillText = hasPlacedRender
          ? `${mode === "needs_user_choice" ? "Nano Banana Option Preview" : "Nano Banana Placement"} (${esc(primary.manufacturer)} ${esc(primary.model)})`
          : `Target Zone Overlay (${esc(primary.manufacturer)} ${esc(primary.model)})`;
        photoBlock = `
          <div class="compare-wrap" data-compare>
            <img src="${esc(a.original_image)}" alt="Original site photo" />
            <img id="after-img-${idx}" src="${esc(afterSrc)}" alt="Equipment placement preview" class="compare-after" />
            <div class="compare-divider"></div>
            <div class="compare-handle">⇆</div>
            <span class="img-pill pill-left">Original Photo</span>
            <span id="after-pill-${idx}" class="img-pill pill-right">${pillText}</span>
            <input type="range" min="0" max="100" value="${hasPlacedRender ? 50 : 35}" class="compare-range" aria-label="Before and after comparison slider" />
          </div>
        `;
      } else if (isWiderNeeded) {
        photoBarRight = "Insufficient photo framing — wider shot needed";
        photoBlock = `
          <div class="compare-wrap">
            <img src="${esc(afterSrc || a.original_image)}" alt="Insufficient framing diagnostic overlay" style="object-fit:contain;background:#020617;" />
            <div class="rejected-overlay" style="background:linear-gradient(180deg, rgba(154,52,18,0.08), rgba(124,45,18,0.68));">
              <div class="rejected-banner" style="background:rgba(124,45,18,0.92);border-color:#fb923c;color:#ffedd5;">
                <strong>Photo Adequacy Gate Triggered (Needs Wider Photo):</strong> ${esc(f.verdict_headline)}
              </div>
            </div>
          </div>
        `;
      } else {
        photoBarRight = "Placement blocked";
        photoBlock = `
          <div class="compare-wrap">
            <img src="${esc(afterSrc || a.original_image)}" alt="Blocked site diagnostic overlay" />
            <div class="rejected-overlay">
              <div class="rejected-banner">
                <strong>No Nano Banana Placement Generated:</strong> ${esc(f.verdict_headline)}
              </div>
            </div>
          </div>
        `;
      }

      const modeBadge = mode === "matched_from_transcript"
        ? `<span class="badge badge-matched">Matched from Transcript</span>`
        : (mode === "needs_user_choice"
          ? `<span class="badge badge-choice">User Choice Required</span>`
          : (mode === "needs_wider_photo"
            ? `<span class="badge badge-needs_wider_photo">Retake Wide Photo</span>`
            : `<span class="badge badge-not_possible">Blocked</span>`));

      const bannerClass = mode === "matched_from_transcript"
        ? "selection-banner-matched"
        : (mode === "needs_user_choice"
          ? "selection-banner-choice"
          : (mode === "needs_wider_photo" ? "selection-banner-wider" : "selection-banner-blocked"));

      const transcriptTag = t
        ? `Transcript: <strong>${esc(t.transcript_filename)}</strong>` +
          (t.target_power_kw ? ` · Load: <strong>${t.target_power_kw} kW</strong>` : ` · Load: <em>unspecified</em>`) +
          (t.requested_refrigerant ? ` · ${esc(t.requested_refrigerant)}` : "") +
          (t.narrowest_passage_width_cm ? ` · Passage: ${t.narrowest_passage_width_cm}×${t.narrowest_passage_height_cm || "?"} cm` : "")
        : `<strong>No transcript linked</strong> (photo-only analysis)`;

      const flagsHtml = (f.copilot_flags || []).map(fl => `
        <div class="flag-box flag-${esc(fl.flag_type)}">
          <div style="margin-bottom:4px;">
            <span class="flag-pill flag-pill-${esc(fl.flag_type)}">${esc(fl.flag_type)}</span>
            <strong>${esc(fl.title)}</strong>
          </div>
          <div style="color:#cbd5e1;">${esc(fl.detail)}</div>
          ${(fl.evidence || []).length ? `<div style="margin-top:5px;color:#94a3b8;font-size:0.74rem;">Evidence: ${fl.evidence.map(esc).join(" · ")}</div>` : ""}
        </div>
      `).join("");

      const quotesHtml = (t?.evidence_quotes || []).slice(0, 4).map(q => {
        const ts = q.time_seconds != null ? `${Math.floor(q.time_seconds/60)}:${String(Math.floor(q.time_seconds%60)).padStart(2,'0')}` : "";
        return `<div class="quote-chip"><strong>[${ts}${q.speaker ? " " + esc(q.speaker) : ""}] (${esc(q.field)}):</strong> “${esc(q.quote)}”</div>`;
      }).join("");

      const isRoofPv = s.target_unit_role === "roof_pv";
      const isPvBattery = s.target_unit_role === "pv_battery";
      const isPvInverter = s.target_unit_role === "pv_inverter";
      const modelsTableRows = (f.recommended_models || []).map((m, i) => {
        const clickable = m.fit_status !== "not_possible";
        const statusClass = m.fit_status === "possible" ? "pass" : (m.fit_status === "possible_with_prep" ? "warn" : "fail");
        const has3dRender = Boolean(a.model_renders?.[m.model_id]);
        const renderTag = has3dRender ? `<span class="render-tag" data-render-tag="${esc(m.model_id)}">Nano Banana Ready</span>` : "";
        const md = m.module_dimensions_mm || m.dimensions_mm;
        const dimsCell = isRoofPv
          ? `${md.length || md.depth}×${md.width}×${md.depth || md.height}`
          : `${m.dimensions_mm.width}×${m.dimensions_mm.depth}×${m.dimensions_mm.height}`;
        const powerCell = isRoofPv
          ? `<strong>${m.module_count}× = ${m.array_kwp} kWp</strong><br/><span style="color:var(--muted)">${m.rated_power_wp} Wp · ${esc(m.orientation)}</span>`
          : (isPvBattery
            ? `<strong>${m.usable_capacity_kwh} kWh</strong><br/><span style="color:var(--muted)">${m.rated_power_kw} kW · ${esc(m.ip_rating || "IP55")}</span>`
            : `${m.rated_power_kw} kW<br/><span style="color:var(--muted)">${esc(m.refrigerant)}</span>`);
        const metric4Cell = isRoofPv
          ? `${m.efficiency_pct}%<br/><span style="color:var(--muted)">${m.weight_kg} kg</span>`
          : `${m.sound_power_dba} dB(A)`;
        return `
        <tr class="${i === 0 && clickable ? 'selected-model' : ''} ${clickable ? 'clickable-model' : ''}" data-model-row="${esc(m.model_id)}" data-site-idx="${idx}">
          <td><strong>${esc(m.manufacturer)}</strong>${renderTag}<br/><span style="color:var(--muted)">${esc(m.model)}</span></td>
          <td>${dimsCell}</td>
          <td>${powerCell}</td>
          <td>${metric4Cell}</td>
          <td><span class="dot dot-${statusClass}">${esc(m.fit_status.replaceAll('_', ' '))}</span></td>
        </tr>`;
      }).join("");

      const anchorsHtml = (s.scale_anchors || []).map(anc =>
        `<span class="anchor-chip" title="${esc(anc.rationale)}">${esc(anc.object_name)} (~${anc.estimated_size_m} m)</span>`
      ).join("");

      const ceilInfo = s.ceiling_height_m ? ` · Ceiling ~${s.ceiling_height_m} m` : "";
      const slopeInfo = s.ground_slope_deg > 2 ? ` · Slope ~${s.ground_slope_deg}°` : "";
      const pitchInfo = s.roof_pitch_deg != null ? ` · Pitch ~${s.roof_pitch_deg}°` : "";
      const roleLabelMap = {
        outdoor: "outdoor HP",
        indoor: "indoor HP",
        roof_pv: "solar PV roof",
        pv_inverter: "PV inverter",
        pv_battery: "PV battery",
        none: "site",
      };
      const roleBadgeText = roleLabelMap[s.target_unit_role] || s.target_unit_role;
      const ovCritic = rec.visual_critic?.overlay || null;
      let criticBadge = "";
      if (ovCritic && ovCritic.status !== "skipped") {
        if (ovCritic.status === "pass") {
          criticBadge = `<span class="badge badge-critic-pass" title="Pass-2 Visual Critic verified overlay & CAD ordering">Critic Verified</span>`;
        } else if (ovCritic.status === "corrected") {
          criticBadge = `<span class="badge badge-critic-pass" title="Pass-2 Visual Critic auto-corrected coordinates (${ovCritic.retries_used || 1} retry)">Critic Corrected</span>`;
        } else {
          criticBadge = `<span class="badge badge-critic-warn" title="${esc((ovCritic.issues || []).join(' | '))}">Needs Adjustment</span>`;
        }
      }
      const liveChip = rec.scene_source === "live_gemini"
        ? `<span class="badge badge-matched">Live Field Photo</span>`
        : "";

      return `
        <article class="site-card" data-verdict="${esc(f.verdict)}" data-role="${esc(s.target_unit_role)}" data-site-idx="${idx}">
          <div class="site-header">
            <div class="site-title-group">
              <h2>${esc(s.title)}</h2>
              <div class="site-meta">
                <span>Source: <code>${esc(s.image_filename)}</code></span>
                <span>Approx. area: <strong>${s.area_width_m} m × ${s.area_depth_m} m${ceilInfo}${slopeInfo}${pitchInfo}</strong> (±${s.measurement_uncertainty_pct}%)</span>
              </div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              ${liveChip}
              ${criticBadge}
              <span class="badge badge-role">${esc(roleBadgeText)}</span>
              ${modeBadge}
              <span class="badge badge-${esc(f.verdict)}">${esc(f.verdict_label)}</span>
            </div>
          </div>

          <div class="selection-banner ${bannerClass}">
            <div><strong>Model Selection Decision:</strong> ${esc(f.selection_reason || f.verdict_headline)}</div>
            <div style="font-size:0.78rem;opacity:0.9;">${transcriptTag}</div>
          </div>

          ${flagsHtml ? `<div class="flag-strip">${flagsHtml}</div>` : ""}

          <div class="visuals-grid">
            <div class="visual-box">
              <div class="visual-bar">
                <span>1. Real Photo &amp; Nano Banana Placement</span>
                <span id="photo-bar-right-${idx}" style="color:var(--muted);font-weight:500;display:flex;align-items:center;gap:8px;">${photoBarRight}</span>
              </div>
              ${photoBlock}
            </div>

            <div class="visual-box">
              <div class="visual-bar">
                <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                  <span>2. Top-Down Plan</span>
                  <div class="view-toggle" data-plan-toggle="${idx}">
                    <button type="button" class="view-toggle-btn active" data-plan-mode="svg">CAD (SVG)</button>
                    <button type="button" class="view-toggle-btn" data-plan-mode="drawing">Technical Drawing</button>
                  </div>
                </div>
                ${feasibleModels.length ? `<select data-model-select="${idx}">${modelOptions}</select>` : `<span style="color:#f87171">No valid model</span>`}
              </div>
              <div class="blueprint-frame" id="bp-frame-${idx}">
                <img id="bp-img-${idx}" src="${esc(a.blueprint_svg)}" alt="Top-down metric blueprint for ${esc(s.title)}" />
                <div id="drawing-action-${idx}" class="drawing-action-bar hidden"></div>
              </div>
            </div>
          </div>

          <div class="details-grid">
            <div class="subpanel">
              <h3>Engineering Feasibility Checks &amp; Evidence</h3>
              <p style="margin:0 0 10px;font-size:0.86rem;color:#cbd5e1;">${esc(s.summary)}</p>
              <div id="checks-box-${idx}">
                ${renderChecks(f.checks)}
              </div>
              <div style="margin-top:12px;">
                <div style="font-size:0.75rem;color:var(--muted);text-transform:uppercase;margin-bottom:6px;font-weight:600;">Visual Scale Anchors Used</div>
                ${anchorsHtml}
              </div>
              ${quotesHtml ? `
                <details open>
                  <summary>Transcript Evidence Quotes (${(t?.evidence_quotes || []).length})</summary>
                  ${quotesHtml}
                </details>
              ` : ""}
              ${rec.nano_banana_prompt ? `
                <details>
                  <summary>Inspect Nano Banana 2.1 Photo Edit Prompt</summary>
                  <div id="prompt-box-${idx}" class="prompt-box">${esc(rec.nano_banana_prompt)}</div>
                </details>
              ` : ""}
              ${rec.technical_drawing_prompt ? `
                <details>
                  <summary>Inspect Architectural Technical Drawing Prompt B (Rasterized SVG -> Image Model)</summary>
                  <div id="tech-prompt-box-${idx}" class="prompt-box">${esc(rec.technical_drawing_prompt)}</div>
                </details>
              ` : ""}
              ${rec.visual_critic ? `
                <details>
                  <summary>Inspect Pass-2 Visual Critic Verification Report</summary>
                  <div class="prompt-box">${esc(JSON.stringify(rec.visual_critic, null, 2))}</div>
                </details>
              ` : ""}
              ${rec.scene_spec ? `
                <details>
                  <summary>Inspect Step 1 scene.json (Single Source of Truth) &amp; Self-Check Issues</summary>
                  <div id="scene-spec-box-${idx}" class="prompt-box">${esc(JSON.stringify({ scene: rec.scene_spec, issues: rec.validation_issues || [] }, null, 2))}</div>
                </details>
              ` : ""}
            </div>

            <div class="subpanel">
              <h3>Compatible Catalog Options — Click Any Row to Preview on Blueprint</h3>
              ${modelsTableRows ? `
                <table>
                  <thead>
                    <tr>
                      <th>Model</th>
                      <th>${isRoofPv ? "L×W×D (mm)" : "W×D×H (mm)"}</th>
                      <th>${isRoofPv ? "Array / Orient." : (isPvBattery ? "Capacity / IP" : (isPvInverter ? "AC / Specs" : "Power / Ref."))}</th>
                      <th>${isRoofPv ? "Eff. / Mass" : "Noise"}</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody id="models-tbody-${idx}">${modelsTableRows}</tbody>
                </table>
              ` : `
                <p style="font-size:0.85rem;color:${isWiderNeeded ? "#fdba74" : "#fca5a5"};margin:0;">
                  ${isWiderNeeded
                    ? "Photo framing is too tight to verify mounting wall and floor space. Step back ~2 m and re-shoot wide to evaluate compatible models."
                    : "No catalog model recommended due to site blockers. Address civil/terrain blockers first or choose an alternative exterior wall."}
                </p>
              `}
            </div>
          </div>
        </article>
      `;
    }

    function renderCatalog() {
      const hpRows = CATALOG.curated_heat_pumps.map(hp => `
        <tr>
          <td><strong>${esc(hp.manufacturer)}</strong> ${esc(hp.model)}</td>
          <td><span class="badge badge-role" style="padding:2px 8px;font-size:0.7rem;">${esc(hp.unit_role)}</span></td>
          <td>${hp.dimensions_mm.width} × ${hp.dimensions_mm.depth} × ${hp.dimensions_mm.height} mm</td>
          <td>${hp.weight_kg} kg</td>
          <td>${hp.rated_power_kw} kW</td>
          <td>${esc(hp.refrigerant)}</td>
          <td>${hp.sound_power_dba} dB(A)</td>
          <td>${hp.r290_protection_zone_mm ? (hp.r290_protection_zone_mm/1000).toFixed(1) + " m" : "None"}</td>
        </tr>
      `).join("");

      const pvRows = (CATALOG.curated_solar_panels || []).map(pv => {
        const mc = pv.mounting_clearances_mm || {};
        return `
        <tr>
          <td><strong>${esc(pv.manufacturer)}</strong> ${esc(pv.model)}</td>
          <td>${esc(pv.technology)}</td>
          <td>${pv.dimensions_mm.length} × ${pv.dimensions_mm.width} × ${pv.dimensions_mm.depth} mm</td>
          <td>${pv.weight_kg} kg (${pv.weight_per_m2_kg || "—"} kg/m²)</td>
          <td>${pv.rated_power_wp} Wp · ${pv.efficiency_pct}%</td>
          <td>${pv.snow_load_pa || 5400} / ${pv.wind_load_pa || 2400} Pa</td>
          <td>Edge ${mc.ridge_setback || 300} · Obs ${mc.obstacle_setback || 400} · Gap ${mc.module_gap || 20} mm</td>
        </tr>`;
      }).join("");

      const invRows = (CATALOG.curated_pv_inverters || []).map(inv => {
        const c = inv.clearances_mm || {};
        return `
        <tr>
          <td><strong>${esc(inv.manufacturer)}</strong> ${esc(inv.model)}</td>
          <td><span class="badge badge-role" style="padding:2px 8px;font-size:0.7rem;">${esc(inv.mount_type || "wall")}</span></td>
          <td>${inv.dimensions_mm.width} × ${inv.dimensions_mm.depth} × ${inv.dimensions_mm.height} mm</td>
          <td>${inv.weight_kg} kg</td>
          <td>${inv.rated_power_kw} kW AC / ${inv.max_pv_power_kwp} kWp DC (${inv.mppt_count} MPPT)</td>
          <td>${esc(inv.ip_rating)} · ${inv.sound_power_dba} dB(A)</td>
          <td>Top ${c.top || 300} · Bot ${c.bottom || 300} · Side ${c.left_side || 200} · Front ${c.front_service || 800} mm</td>
        </tr>`;
      }).join("");

      const batRows = (CATALOG.curated_pv_batteries || []).map(bat => {
        const c = bat.clearances_mm || {};
        return `
        <tr>
          <td><strong>${esc(bat.manufacturer)}</strong> ${esc(bat.model)}</td>
          <td>${esc(bat.chemistry || "LFP")} · ${esc(bat.ip_rating || "IP55")}</td>
          <td>${bat.dimensions_mm.width} × ${bat.dimensions_mm.depth} × ${bat.dimensions_mm.height} mm</td>
          <td>${bat.weight_kg} kg</td>
          <td>${bat.usable_capacity_kwh} kWh (${bat.rated_power_kw} kW)</td>
          <td>&ge; ${((bat.min_ceiling_height_mm || 1600) / 1000).toFixed(2)} m</td>
          <td>Front ${c.front_service || 700} · Side ${c.left_side || 200} · Top ${c.top || 300} mm</td>
        </tr>`;
      }).join("");

      const hplib = CATALOG.raw_datasets?.hplib_keymark || {};
      const cec = CATALOG.raw_datasets?.nrel_cec_modules || {};
      const cecInv = CATALOG.raw_datasets?.nrel_cec_inverters || {};

      document.getElementById("catalog-container").innerHTML = `
        <div class="catalog-card">
          <h2>Curated Residential Solar Panels (PV Modules &amp; Roof Setbacks)</h2>
          <p class="subtitle" style="margin-bottom:14px;">
            Supplemented by <strong>${(cec.record_count || 0).toLocaleString()}</strong> real NREL SAM CEC PV modules downloaded to <code>data/raw/cec_modules.csv</code>.
          </p>
          <table>
            <thead>
              <tr><th>Manufacturer &amp; Model</th><th>Technology</th><th>L × W × D</th><th>Weight (Load)</th><th>Power &amp; Eff.</th><th>Snow / Wind</th><th>Mounting Clearances</th></tr>
            </thead>
            <tbody>${pvRows}</tbody>
          </table>
        </div>

        <div class="catalog-card">
          <h2>Curated PV Hybrid Inverters (Dimensions &amp; Cooling Clearances)</h2>
          <p class="subtitle" style="margin-bottom:14px;">
            Supplemented by <strong>${(cecInv.record_count || 0).toLocaleString()}</strong> real NREL SAM CEC inverters downloaded to <code>data/raw/cec_inverters.csv</code>.
          </p>
          <table>
            <thead>
              <tr><th>Manufacturer &amp; Model</th><th>Mount</th><th>W × D × H</th><th>Weight</th><th>AC / Max DC (MPPT)</th><th>IP / Noise</th><th>Cooling &amp; Service Clearances</th></tr>
            </thead>
            <tbody>${invRows}</tbody>
          </table>
        </div>

        <div class="catalog-card">
          <h2>Curated PV Home Battery Storage Systems (Heimspeicher)</h2>
          <p class="subtitle" style="margin-bottom:14px;">
            Verified German residential LFP battery stacks with floor footprint, carry-in weights, minimum ceiling heights, and service clearances.
          </p>
          <table>
            <thead>
              <tr><th>Manufacturer &amp; Model</th><th>Chemistry / IP</th><th>W × D × H</th><th>Weight</th><th>Capacity (Power)</th><th>Min Ceiling</th><th>Service Clearances</th></tr>
            </thead>
            <tbody>${batRows}</tbody>
          </table>
        </div>

        <div class="catalog-card">
          <h2>Curated German Residential Heat Pumps (Exact Dimensions &amp; Clearances)</h2>
          <p class="subtitle" style="margin-bottom:14px;">
            Merged with <strong>${(hplib.record_count || 0).toLocaleString()}</strong> real European KEYMARK records downloaded to <code>data/raw/hplib_database.csv</code>.
          </p>
          <table>
            <thead>
              <tr><th>Manufacturer &amp; Model</th><th>Role</th><th>W × D × H</th><th>Weight</th><th>Power</th><th>Refrigerant</th><th>Noise</th><th>R290 Zone</th></tr>
            </thead>
            <tbody>${hpRows}</tbody>
          </table>
        </div>
      `;
    }

    function wireInteractions() {
      // Before/after sliders
      document.querySelectorAll("[data-compare]").forEach(wrap => {
        const range = wrap.querySelector(".compare-range");
        const afterImg = wrap.querySelector(".compare-after");
        const divider = wrap.querySelector(".compare-divider");
        const handle = wrap.querySelector(".compare-handle");
        const update = () => {
          const pct = Number(range.value);
          afterImg.style.clipPath = `inset(0 0 0 ${pct}%)`;
          divider.style.left = `${pct}%`;
          handle.style.left = `${pct}%`;
        };
        range.addEventListener("input", update);
        update();
      });

      const IS_HTTP = window.location.protocol.startsWith("http");
      const planModeBySite = {};
      const selectedModelBySite = {};

      COLLECTION.forEach((rec, i) => {
        planModeBySite[i] = "svg";
        selectedModelBySite[i] = rec.feasibility.primary_recommendation?.model_id || null;
      });

      async function triggerLiveDrawing(idx, modelId, btn, force = false) {
        const rec = COLLECTION[idx];
        btn.disabled = true;
        btn.textContent = "Generating Technical Drawing…";
        try {
          const resp = await fetch("/api/render-drawing", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ site_id: rec.scene.site_id, model_id: modelId, force }),
          });
          const data = await resp.json();
          if (!resp.ok || !data.drawing_url) throw new Error(data.error || "Drawing generation failed");
          rec.assets.model_drawings = rec.assets.model_drawings || {};
          const busted = data.drawing_url + "?t=" + Date.now();
          if (modelId) {
            rec.assets.model_drawings[modelId] = busted;
            if (data.ocr_report) {
              rec.ocr_reports = rec.ocr_reports || {};
              rec.ocr_reports[modelId] = data.ocr_report;
            }
            if (modelId === rec.feasibility.primary_recommendation?.model_id) {
              rec.assets.technical_drawing = busted;
            }
          } else {
            rec.assets.technical_drawing = busted;
            if (data.ocr_report) {
              rec.ocr_reports = rec.ocr_reports || {};
              rec.ocr_reports["_site"] = data.ocr_report;
            }
          }
          updatePlanDisplay(idx);
        } catch (err) {
          btn.disabled = false;
          btn.textContent = "Retry Technical Drawing";
          alert("Technical drawing generation failed: " + err.message);
        }
      }

      function updatePlanDisplay(idx) {
        const rec = COLLECTION[idx];
        const a = rec.assets || {};
        const mode = planModeBySite[idx] || "svg";
        const modelId = selectedModelBySite[idx];
        const mObj = (rec.feasibility.recommended_models || []).find(m => m.model_id === modelId);
        const bpEl = document.getElementById(`bp-img-${idx}`);
        const frameEl = document.getElementById(`bp-frame-${idx}`);
        const actionEl = document.getElementById(`drawing-action-${idx}`);
        if (!bpEl || !frameEl) return;

        if (mode === "drawing") {
          const modelDrawing = modelId ? a.model_drawings?.[modelId] : null;
          const drawUrl = modelDrawing || a.technical_drawing || a.blueprint_svg;
          bpEl.src = drawUrl;
          bpEl.alt = mObj
            ? `Technical drawing for ${mObj.manufacturer} ${mObj.model}`
            : `Technical drawing for ${rec.scene.title}`;
          frameEl.classList.add("drawing-mode");
          if (actionEl) {
            const isRasterSvg = String(drawUrl).includes("_raster.png") || String(drawUrl).includes("_pil.png");
            const needsModelSpecific = Boolean(modelId && !modelDrawing);
            const modelTag = mObj ? `${mObj.manufacturer} ${mObj.model}` : rec.scene.title;
            const ocr = (modelId ? rec.ocr_reports?.[modelId] : rec.ocr_reports?.["_site"]) || null;
            const ocrBadge = ocr && ocr.status !== "skipped"
              ? `<span class="dot dot-${ocr.passed ? "pass" : "warn"}" title="${esc((ocr.missing || []).map(x => "Missing: " + x.expected).concat(ocr.locale_warnings || []).join(" | ") || "All scene.json labels & numbers verified")}">OCR ${ocr.score_pct}% (${ocr.matched_count}/${ocr.total_expected})</span>`
              : "";
            actionEl.classList.remove("hidden");
            if (IS_HTTP && (isRasterSvg || needsModelSpecific)) {
              const label = isRasterSvg
                ? `Rasterized SVG Plan · ${esc(modelTag)}`
                : `Showing primary site drawing`;
              actionEl.innerHTML = `<span>${label}</span><button class="render-btn" type="button">Upgrade with Nano Banana 2.1 (Prompt B)</button>`;
              const btn = actionEl.querySelector("button");
              btn.addEventListener("click", () => triggerLiveDrawing(idx, modelId, btn, true));
            } else if (isRasterSvg) {
              actionEl.innerHTML = `<span>Rasterized Technical Plan · <strong>${esc(modelTag)}</strong></span>`;
            } else {
              const regenBtn = IS_HTTP
                ? `<button class="render-btn" type="button" style="background:#334155;color:#e2e8f0;">Regenerate</button>`
                : "";
              actionEl.innerHTML = `<span>Prompt B Technical Drawing (Nano Banana 2.1) · <strong>${esc(modelTag)}</strong></span>${ocrBadge}${regenBtn}`;
              const btn = actionEl.querySelector("button");
              if (btn) btn.addEventListener("click", () => triggerLiveDrawing(idx, modelId, btn, true));
            }
          }
        } else {
          const svgUrl = (modelId && a.model_blueprints?.[modelId]) || a.blueprint_svg;
          bpEl.src = svgUrl;
          bpEl.alt = mObj
            ? `Top-down CAD SVG blueprint for ${mObj.manufacturer} ${mObj.model}`
            : `Top-down metric blueprint for ${rec.scene.title}`;
          frameEl.classList.remove("drawing-mode");
          if (actionEl) actionEl.classList.add("hidden");
        }
      }

      async function triggerLiveRender(idx, modelId, btn) {
        const rec = COLLECTION[idx];
        btn.disabled = true;
        btn.textContent = "Rendering with Nano Banana 2.1…";
        try {
          const resp = await fetch("/api/render", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ site_id: rec.scene.site_id, model_id: modelId }),
          });
          const data = await resp.json();
          if (!resp.ok || !data.render_url) throw new Error(data.error || "Render failed");
          rec.assets.model_renders = rec.assets.model_renders || {};
          rec.assets.model_renders[modelId] = data.render_url + "?t=" + Date.now();
          selectModel(idx, modelId);
        } catch (err) {
          btn.disabled = false;
          btn.textContent = "Retry Nano Banana Render";
          alert("Live render failed: " + err.message);
        }
      }

      function selectModel(idx, modelId) {
        const rec = COLLECTION[idx];
        const a = rec.assets || {};
        selectedModelBySite[idx] = modelId;
        updatePlanDisplay(idx);

        const sel = document.querySelector(`[data-model-select="${idx}"]`);
        if (sel) sel.value = modelId;

        const mObj = (rec.feasibility.recommended_models || []).find(m => m.model_id === modelId);
        if (mObj) {
          document.getElementById(`checks-box-${idx}`).innerHTML = renderChecks(mObj.checks);
          document.querySelectorAll(`#models-tbody-${idx} tr`).forEach(tr => {
            tr.classList.toggle("selected-model", tr.dataset.modelRow === modelId);
          });

          // Update Left Photo Preview (Nano Banana render if available, else per-model spatial overlay!)
          const afterEl = document.getElementById(`after-img-${idx}`);
          const pillEl = document.getElementById(`after-pill-${idx}`);
          const barRightEl = document.getElementById(`photo-bar-right-${idx}`);
          const promptEl = document.getElementById(`prompt-box-${idx}`);

          const modelRender = a.model_renders?.[modelId];
          const modelOverlay = a.model_overlays?.[modelId] || a.overlay_image;

          if (afterEl) {
            if (modelRender) {
              afterEl.src = modelRender;
              if (pillEl) pillEl.textContent = `Nano Banana Placement (${mObj.manufacturer} ${mObj.model})`;
              if (barRightEl) barRightEl.textContent = "Drag slider · Original vs. Nano Banana 2.1";
            } else if (modelOverlay) {
              afterEl.src = modelOverlay;
              if (pillEl) pillEl.textContent = `Target Overlay Preview (${mObj.manufacturer} ${mObj.model})`;
              if (barRightEl) {
                if (IS_HTTP) {
                  barRightEl.innerHTML = `<span>Overlay preview</span><button class="render-btn" type="button">Generate Nano Banana Render</button>`;
                  const btn = barRightEl.querySelector("button");
                  btn.addEventListener("click", () => triggerLiveRender(idx, modelId, btn));
                } else {
                  barRightEl.textContent = "Target overlay (run serve_dashboard.py for on-click Nano Banana)";
                }
              }
            }
          }

          if (promptEl && rec.model_prompts?.[modelId]) {
            promptEl.textContent = rec.model_prompts[modelId];
          }
          const techPromptEl = document.getElementById(`tech-prompt-box-${idx}`);
          if (techPromptEl && rec.model_technical_drawing_prompts?.[modelId]) {
            techPromptEl.textContent = rec.model_technical_drawing_prompts[modelId];
          }
          const specEl = document.getElementById(`scene-spec-box-${idx}`);
          if (specEl && rec.model_scene_specs?.[modelId]) {
            specEl.textContent = JSON.stringify({
              scene: rec.model_scene_specs[modelId],
              issues: rec.model_validation_issues?.[modelId] || [],
            }, null, 2);
          }
        }
      }

      // Plan view switcher (CAD SVG <-> Non-SVG Architectural Technical Drawing)
      document.querySelectorAll("[data-plan-toggle]").forEach(group => {
        const idx = Number(group.dataset.planToggle);
        group.querySelectorAll(".view-toggle-btn").forEach(btn => {
          btn.addEventListener("click", () => {
            group.querySelectorAll(".view-toggle-btn").forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            planModeBySite[idx] = btn.dataset.planMode;
            updatePlanDisplay(idx);
          });
        });
      });

      // Model switcher dropdown & clickable options table -> updates photo preview, blueprint/drawing & checks live!
      document.querySelectorAll("[data-model-select]").forEach(sel => {
        sel.addEventListener("change", () => selectModel(Number(sel.dataset.modelSelect), sel.value));
      });
      document.querySelectorAll("tr.clickable-model").forEach(tr => {
        tr.addEventListener("click", () => selectModel(Number(tr.dataset.siteIdx), tr.dataset.modelRow));
      });

      // Filter tabs
      document.querySelectorAll("#filter-tabs .tab-btn").forEach(btn => {
        btn.addEventListener("click", () => {
          document.querySelectorAll("#filter-tabs .tab-btn").forEach(b => b.classList.remove("active"));
          btn.classList.add("active");
          const filter = btn.dataset.filter;
          const sitesEl = document.getElementById("sites-container");
          const catEl = document.getElementById("catalog-container");

          if (filter === "catalog") {
            sitesEl.classList.add("hidden");
            catEl.classList.remove("hidden");
            return;
          }
          sitesEl.classList.remove("hidden");
          catEl.classList.add("hidden");

          document.querySelectorAll(".site-card").forEach(card => {
            const v = card.dataset.verdict;
            const r = card.dataset.role;
            const show =
              filter === "all" ||
              filter === v ||
              filter === r ||
              (filter === "heat_pump" && (r === "outdoor" || r === "indoor")) ||
              (filter === "pv_indoor" && (r === "pv_inverter" || r === "pv_battery"));
            card.classList.toggle("hidden", !show);
          });
        });
      });
    }

    function wireUploadBar() {
      const IS_HTTP = window.location.protocol.startsWith("http");
      const panel = document.getElementById("upload-panel");
      const btn = document.getElementById("upload-trigger-btn");
      const input = document.getElementById("field-photo-input");
      const statusEl = document.getElementById("upload-status");
      if (!panel || !btn || !input || !statusEl) return;

      if (!IS_HTTP) {
        btn.disabled = true;
        btn.textContent = "Start serve_dashboard.py to upload";
        statusEl.textContent = "Run `python placement_prototype/scripts/serve_dashboard.py` to upload & analyze new field photos live (or use `run_pipeline.py --live --append --images <photo>`).";
        return;
      }

      async function handleFile(file) {
        if (!file) return;
        btn.disabled = true;
        btn.textContent = "Analyzing field photo…";
        statusEl.textContent = `Running Pass-1 Vision → Homography → Pass-2 Visual Critic → CAD on ${file.name}…`;
        try {
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(new Error("Could not read image file"));
            reader.readAsDataURL(file);
          });
          const locale = document.getElementById("upload-locale")?.value || "en";
          const genRender = Boolean(document.getElementById("upload-gen-render")?.checked);
          const resp = await fetch("/api/analyze", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              image_base64: dataUrl,
              filename: file.name,
              locale,
              generate_render: genRender,
              enable_visual_critic: true,
            }),
          });
          const data = await resp.json();
          if (!resp.ok || !data.record) throw new Error(data.error || "Field photo analysis failed");

          const sid = data.record.scene.site_id;
          const existingIdx = COLLECTION.findIndex(r => r.scene.site_id === sid);
          if (existingIdx >= 0) COLLECTION.splice(existingIdx, 1);
          COLLECTION.unshift(data.record);

          renderKPIs();
          document.getElementById("sites-container").innerHTML = COLLECTION.map(renderSiteCard).join("");
          wireInteractions();
          statusEl.textContent = `Analyzed ${file.name} → verdict: ${data.record.feasibility.verdict_label} (added at top).`;
        } catch (err) {
          statusEl.textContent = `Error: ${err.message}`;
          alert("Field photo analysis failed: " + err.message);
        } finally {
          btn.disabled = false;
          btn.textContent = "Upload Field Photo…";
          input.value = "";
        }
      }

      btn.addEventListener("click", () => input.click());
      input.addEventListener("change", () => handleFile(input.files?.[0]));
      panel.addEventListener("dragover", (e) => { e.preventDefault(); panel.classList.add("drag-over"); });
      panel.addEventListener("dragleave", () => panel.classList.remove("drag-over"));
      panel.addEventListener("drop", (e) => {
        e.preventDefault();
        panel.classList.remove("drag-over");
        handleFile(e.dataTransfer?.files?.[0]);
      });
    }

    renderKPIs();
    document.getElementById("sites-container").innerHTML = COLLECTION.map(renderSiteCard).join("");
    renderCatalog();
    wireUploadBar();
    wireInteractions();
  </script>
</body>
</html>
"""


def build_html_report(
    records: list[dict[str, Any]], catalog: dict[str, Any], out_path: Path
) -> Path:
    # Keep embedded catalog compact (exclude huge sample arrays from HTML)
    compact_catalog = {
        "curated_heat_pumps": catalog.get("curated_heat_pumps", []),
        "curated_solar_panels": catalog.get("curated_solar_panels", []),
        "curated_pv_inverters": catalog.get("curated_pv_inverters", []),
        "curated_pv_batteries": catalog.get("curated_pv_batteries", []),
        "raw_datasets": {
            "hplib_keymark": {
                "record_count": catalog.get("raw_datasets", {})
                .get("hplib_keymark", {})
                .get("record_count", 0)
            },
            "nrel_cec_modules": {
                "record_count": catalog.get("raw_datasets", {})
                .get("nrel_cec_modules", {})
                .get("record_count", 0)
            },
            "nrel_cec_inverters": {
                "record_count": catalog.get("raw_datasets", {})
                .get("nrel_cec_inverters", {})
                .get("record_count", 0)
            },
        },
    }

    html_content = (
        HTML_TEMPLATE.replace(
            "__COLLECTION_JSON__", json.dumps(records, ensure_ascii=False)
        ).replace(
            "__CATALOG_JSON__", json.dumps(compact_catalog, ensure_ascii=False)
        )
    )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(html_content, encoding="utf-8")
    return out_path
