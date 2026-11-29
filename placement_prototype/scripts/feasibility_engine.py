"""
Deterministic, transcript-grounded engineering feasibility & model-selection engine.

Instead of blindly guessing a single heat pump model when specifications are missing:
  1. Evaluates every matching-role catalog heat pump against physical site geometry
     (footprint, airflow/service clearances, 1.0 m R290 protection zones, acoustic setback,
     ceiling height, ground flatness, and indoor carry-in passage width/height).
  2. Cross-checks the site photo analysis against structured `TranscriptRequirements`
     extracted from the customer consultation transcript.
  3. Produces Reonic-style copilot flags: `missing`, `conflicting`, and `overlooked`,
     backed by transcript quotes and photo evidence.
  4. Sets `selection_mode`:
       - `matched_from_transcript`: Clear match to transcript sizing/specs & physical site.
       - `needs_user_choice`: Missing or ambiguous transcript specs (e.g. unnamed brand or
         no heating load kW) -> refuses to pretend a guess is final and lists compatible options.
       - `blocked`: Site is physically/legally not possible without major works.
"""

from __future__ import annotations

import math
from typing import Any

from schemas import CandidateZone, CopilotFlag, Opening, SceneAnalysis, TranscriptRequirements


def _rect_point_distance(
    rx: float, ry: float, rw: float, rh: float, px: float, py: float
) -> float:
    dx = max(rx - px, 0.0, px - (rx + rw))
    dy = max(ry - py, 0.0, py - (ry + rh))
    return math.hypot(dx, dy)


def _oriented_footprint(width_m: float, depth_m: float, facing_deg: int) -> tuple[float, float]:
    if facing_deg in (0, 180):
        return (depth_m, width_m)
    return (width_m, depth_m)


def _clearance_envelope(
    ux: float,
    uy: float,
    udx: float,
    udy: float,
    facing_deg: int,
    clearances_mm: dict[str, int],
) -> dict[str, float]:
    front = (clearances_mm.get("front_discharge") or clearances_mm.get("front_service") or 800) / 1000.0
    rear = clearances_mm.get("rear_wall", 300) / 1000.0
    left = clearances_mm.get("left_side", 500) / 1000.0
    right = clearances_mm.get("right_side", 500) / 1000.0

    if facing_deg == 0:
        return {"x": ux - rear, "y": uy - left, "w": rear + udx + front, "h": left + udy + right}
    if facing_deg == 180:
        return {"x": ux - front, "y": uy - right, "w": front + udx + rear, "h": right + udy + left}
    if facing_deg == 270:
        return {"x": ux - left, "y": uy - front, "w": left + udx + right, "h": front + udy + rear}
    return {"x": ux - right, "y": uy - rear, "w": right + udx + left, "h": rear + udy + front}


def _place_unit_in_zone(
    zone: CandidateZone,
    udx: float,
    udy: float,
    rear_m: float,
    openings: list[Opening],
    r290_radius_m: float,
) -> tuple[float, float, float]:
    r290_openings = [o for o in openings if o.triggers_r290_exclusion]
    max_x = max(zone.x_m, zone.x_m + zone.width_m - udx)
    max_y = max(zone.y_m, zone.y_m + zone.depth_m - udy)

    xs = [zone.x_m + (max_x - zone.x_m) * (i / 10.0) for i in range(11)] if max_x > zone.x_m else [zone.x_m]
    ys = [zone.y_m + (max_y - zone.y_m) * (i / 10.0) for i in range(11)] if max_y > zone.y_m else [zone.y_m]

    if zone.unit_facing_deg == 0:
        xs = [min(zone.x_m + rear_m, max_x)]
    elif zone.unit_facing_deg == 180:
        xs = [max(zone.x_m, max_x - rear_m)]
    elif zone.unit_facing_deg == 90:
        ys = [min(zone.y_m + rear_m, max_y)]
    elif zone.unit_facing_deg == 270:
        ys = [max(zone.y_m, max_y - rear_m)]

    best = (xs[len(xs) // 2], ys[len(ys) // 2], 99.0)
    best_score = -1e9
    cx_zone = zone.x_m + zone.width_m / 2.0
    cy_zone = zone.y_m + zone.depth_m / 2.0

    for x in xs:
        for y in ys:
            min_d = (
                min(_rect_point_distance(x, y, udx, udy, o.x_m, o.y_m) for o in r290_openings)
                if r290_openings
                else 99.0
            )
            center_pen = math.hypot((x + udx / 2.0) - cx_zone, (y + udy / 2.0) - cy_zone) * 0.25
            r290_bonus = min(min_d, r290_radius_m + 1.2) * 3.0 if r290_radius_m > 0 else 0.0
            score = r290_bonus - center_pen
            if score > best_score:
                best_score = score
                best = (round(x, 3), round(y, 3), round(min_d, 2))

    return best


def _build_cross_check_flags(
    scene: SceneAnalysis,
    transcript_reqs: TranscriptRequirements | None,
) -> list[dict[str, Any]]:
    """Cross-check photo evidence against transcript requirements to flag missing, conflicting, and overlooked items."""
    flags: list[CopilotFlag] = []

    if scene.photo_adequacy == "insufficient_framing":
        ctx_detail = (
            "; ".join(scene.missing_context)
            if scene.missing_context
            else "Target mounting surface and at least one wall/floor boundary are not clearly visible — step back 2 m and re-shoot wide."
        )
        flags.append(
            CopilotFlag(
                flag_type="missing",
                severity="high",
                title="Insufficient photo framing — wider shot required",
                detail=ctx_detail,
                evidence=[f"Photo adequacy gate: {scene.photo_adequacy} ({scene.image_filename})"],
            )
        )
    elif scene.photo_adequacy == "partial_verify":
        ctx_detail = (
            "; ".join(scene.missing_context)
            if scene.missing_context
            else "Some boundary edges or adjacent clearances are cropped — verify dimensions on site with a tape measure."
        )
        flags.append(
            CopilotFlag(
                flag_type="missing",
                severity="medium",
                title="Partial photo framing — verify boundary clearances on site",
                detail=ctx_detail,
                evidence=[f"Photo adequacy gate: {scene.photo_adequacy} ({scene.image_filename})"],
            )
        )

    if transcript_reqs is None:
        flags.append(
            CopilotFlag(
                flag_type="missing",
                severity="high",
                title="No consultation transcript / sizing specs linked",
                detail=(
                    "Without a meeting transcript or heat-load calculation (kW, brand preference, radiator flow temp, "
                    "or carry-in door width), the copilot will NOT guess a single final model — instead listing all "
                    "physically compatible options for user selection."
                ),
                evidence=[f"Photo only: {scene.image_filename}"],
            )
        )
        return [f.model_dump() for f in flags]

    # Bring in transcript-internal missing/conflicting/overlooked flags (top 5 most relevant)
    for tf in transcript_reqs.transcript_flags[:6]:
        flags.append(tf)

    # 1. Missing critical selection specs in transcript (avoid duplicates if extractor already flagged them)
    existing_titles_lower = " ".join(f.title.lower() for f in flags)

    if (
        scene.target_unit_role == "outdoor"
        and transcript_reqs.target_power_kw is None
        and "kilowatt" not in existing_titles_lower
        and "capacity" not in existing_titles_lower
        and "heat load" not in existing_titles_lower
    ):
        flags.append(
            CopilotFlag(
                flag_type="missing",
                severity="high",
                title="Target heat pump capacity (kW) not stated in transcript",
                detail="Cannot size outdoor unit capacity from transcript alone; showing all physically fitting kW tiers.",
                evidence=[f"Transcript: {transcript_reqs.transcript_filename}"],
            )
        )

    if (
        scene.target_unit_role in ("outdoor", "indoor")
        and transcript_reqs.requested_brand is None
        and "brand" not in existing_titles_lower
        and "manufacturer" not in existing_titles_lower
    ):
        comp_note = (
            f" (competitor '{transcript_reqs.competitor_brand_mentioned}' was mentioned, but consultant's own brand was never named)"
            if transcript_reqs.competitor_brand_mentioned
            else " (consultant did not specify a manufacturer/model name)"
        )
        flags.append(
            CopilotFlag(
                flag_type="missing",
                severity="medium",
                title="Exact heat pump brand/model unnamed in transcript",
                detail=f"No explicit manufacturer/model commitment in conversation{comp_note}; listing closest catalog matches for user confirmation.",
                evidence=[f"Transcript: {transcript_reqs.transcript_filename}"],
            )
        )

    if (
        scene.target_unit_role in ("roof_pv", "pv_inverter")
        and transcript_reqs.target_pv_kwp is None
        and "kwp" not in existing_titles_lower
    ):
        flags.append(
            CopilotFlag(
                flag_type="missing",
                severity="medium",
                title="Target PV system capacity (kWp) not stated in transcript",
                detail="Listing physically feasible solar PV options ranked by maximum roof yield and efficiency.",
                evidence=[f"Transcript: {transcript_reqs.transcript_filename}"],
            )
        )

    if (
        scene.target_unit_role == "pv_battery"
        and transcript_reqs.target_battery_kwh is None
        and "battery" not in existing_titles_lower
        and "kwh" not in existing_titles_lower
    ):
        flags.append(
            CopilotFlag(
                flag_type="missing",
                severity="medium",
                title="Target PV battery capacity (kWh) not stated in transcript",
                detail="Listing physically compatible home battery storage systems for user confirmation.",
                evidence=[f"Transcript: {transcript_reqs.transcript_filename}"],
            )
        )

    if (
        scene.target_unit_role == "indoor"
        and (
            transcript_reqs.narrowest_passage_width_cm is None
            or transcript_reqs.narrowest_passage_height_cm is None
        )
        and "passage" not in existing_titles_lower
    ):
        flags.append(
            CopilotFlag(
                flag_type="missing",
                severity="medium",
                title="Narrowest boiler-room access passage not measured",
                detail="Reonic indoor feasibility checklist requires narrowest door width & lowest stair/beam height to verify tank carry-in.",
                evidence=[f"Transcript: {transcript_reqs.transcript_filename}"],
            )
        )

    # 2. Cross-modal CONFLICTS (Transcript vs. Photo)
    if (
        scene.target_unit_role == "outdoor"
        and scene.ground_slope_deg > 12.0
        and transcript_reqs.outdoor_location_notes
        and any(w in transcript_reqs.outdoor_location_notes.lower() for w in ("level", "flat", "garden", "foundation"))
    ):
        flags.append(
            CopilotFlag(
                flag_type="conflicting",
                severity="high",
                title="Terrain conflict: transcript implies buildable ground vs. steep slope in photo",
                detail=(
                    f"Transcript describes '{transcript_reqs.outdoor_location_notes}', but photo {scene.image_filename} "
                    f"shows an unstable ~{scene.ground_slope_deg:.0f}° embankment with heavy brush."
                ),
                evidence=[f"Photo slope estimate: ~{scene.ground_slope_deg:.0f}°", f"Transcript: {transcript_reqs.outdoor_location_notes}"],
            )
        )

    if (
        scene.target_unit_role == "outdoor"
        and transcript_reqs.stated_neighbor_distance_m is not None
        and scene.neighbor_boundary_distance_m is not None
    ):
        t_dist = transcript_reqs.stated_neighbor_distance_m
        p_dist = scene.neighbor_boundary_distance_m
        if abs(t_dist - p_dist) > max(3.0, 0.45 * max(t_dist, p_dist)):
            flags.append(
                CopilotFlag(
                    flag_type="conflicting",
                    severity="medium",
                    title="Neighbor distance mismatch between transcript and photo",
                    detail=(
                        f"Transcript states ~{t_dist:.1f} m to neighbor, while photo {scene.image_filename} "
                        f"estimates ~{p_dist:.1f} m to visible boundary/fence. Verify acoustic setback on site (TA Lärm)."
                    ),
                    evidence=[f"Transcript: {t_dist:.1f} m", f"Photo estimate: ~{p_dist:.1f} m"],
                )
            )

    # 3. OVERLOOKED hazards visible in photo not addressed in transcript
    r290_openings = [o for o in scene.openings if o.triggers_r290_exclusion]
    if scene.target_unit_role == "outdoor" and r290_openings:
        mentioned_lower = " ".join(transcript_reqs.mentioned_outdoor_hazards).lower()
        has_window_or_well = any(k in mentioned_lower for k in ("window", "light well", "shaft", "drain"))
        if (transcript_reqs.requested_refrigerant or "").upper() == "R290" and not has_window_or_well:
            flags.append(
                CopilotFlag(
                    flag_type="overlooked",
                    severity="high",
                    title="Overlooked R290 safety hazard: ground-level openings visible in photo",
                    detail=(
                        f"Transcript specifies R290 (propane) refrigerant without mentioning window/vent clearances, "
                        f"but photo reveals {len(r290_openings)} ground-level opening(s) requiring >= 1.0 m exclusion zone."
                    ),
                    evidence=[f"Photo openings: {', '.join(o.label for o in r290_openings)}"],
                )
            )

    # Deduplicate by title
    seen: set[str] = set()
    unique_flags: list[dict[str, Any]] = []
    for f in flags:
        key = f.title.lower().strip()
        if key not in seen:
            seen.add(key)
            unique_flags.append(f.model_dump())
    return unique_flags


def _rects_overlap(
    ax0: float, ay0: float, ax1: float, ay1: float,
    bx0: float, by0: float, bx1: float, by1: float,
) -> bool:
    return (ax0 < bx1 - 1e-4) and (ax1 > bx0 + 1e-4) and (ay0 < by1 - 1e-4) and (ay1 > by0 + 1e-4)


def _layout_solar_array_in_zone(
    zone: CandidateZone,
    panel: dict[str, Any],
    obstacles: list[Any],
) -> dict[str, Any]:
    """
    Pack solar panels in portrait and landscape orientations inside `zone`, enforcing
    perimeter setbacks (ridge/eave/gable), inter-module gaps, and obstacle exclusion zones
    (skylights, chimneys, dormers, vent pipes, hatches, satellite dishes, solar thermal).
    Returns the highest-kWp compliant layout.
    """
    dims = panel["dimensions_mm"]
    clr = panel.get("mounting_clearances_mm") or {}
    ridge_m = clr.get("ridge_setback", 300) / 1000.0
    eave_m = clr.get("eave_setback", 300) / 1000.0
    gable_m = clr.get("gable_edge_setback", 300) / 1000.0
    obs_pad_m = clr.get("obstacle_setback", 400) / 1000.0
    gap_m = clr.get("module_gap", 20) / 1000.0

    is_flat = zone.surface_type == "flat_roof_gravel"
    # Flat roofs use east-west ballast row spacing (~0.35 m maintenance aisle between pairs)
    row_gap_m = 0.35 if is_flat else gap_m

    ux0 = zone.x_m + gable_m
    uy0 = zone.y_m + ridge_m
    ux1 = zone.x_m + zone.width_m - gable_m
    uy1 = zone.y_m + zone.depth_m - eave_m

    roof_obstacles = [
        o for o in obstacles
        if o.obstacle_type in (
            "skylight",
            "chimney",
            "dormer",
            "vent_pipe",
            "roof_hatch",
            "satellite_dish",
            "solar_thermal",
            "tree_shading",
            "other",
        )
    ]

    mod_len_m = dims["length"] / 1000.0
    mod_wid_m = dims["width"] / 1000.0
    orientations = (
        [("landscape", mod_len_m, mod_wid_m), ("portrait", mod_wid_m, mod_len_m)]
        if is_flat
        else [("portrait", mod_wid_m, mod_len_m), ("landscape", mod_len_m, mod_wid_m)]
    )

    best_layout: dict[str, Any] = {
        "orientation": orientations[0][0],
        "module_w_m": orientations[0][1],
        "module_h_m": orientations[0][2],
        "modules": [],
        "rows": 0,
        "cols": 0,
        "usable_rect": {"x": round(ux0, 3), "y": round(uy0, 3), "w": round(max(0.0, ux1 - ux0), 3), "h": round(max(0.0, uy1 - uy0), 3)},
    }

    if ux1 <= ux0 or uy1 <= uy0:
        return best_layout

    for orient_name, mw, mh in orientations:
        cols = int((ux1 - ux0 + gap_m) // (mw + gap_m))
        rows = int((uy1 - uy0 + row_gap_m) // (mh + row_gap_m))
        if cols <= 0 or rows <= 0:
            continue

        grid_w = cols * mw + (cols - 1) * gap_m
        grid_h = rows * mh + (rows - 1) * row_gap_m
        start_x = ux0 + (ux1 - ux0 - grid_w) / 2.0
        start_y = uy0 + (uy1 - uy0 - grid_h) / 2.0

        placed: list[dict[str, float]] = []
        for r in range(rows):
            my = start_y + r * (mh + row_gap_m)
            for c in range(cols):
                mx = start_x + c * (mw + gap_m)
                blocked = False
                for o in roof_obstacles:
                    if _rects_overlap(
                        mx, my, mx + mw, my + mh,
                        o.x_m - obs_pad_m, o.y_m - obs_pad_m,
                        o.x_m + o.width_m + obs_pad_m, o.y_m + o.depth_m + obs_pad_m,
                    ):
                        blocked = True
                        break
                if not blocked:
                    placed.append({"x": round(mx, 3), "y": round(my, 3), "w": round(mw, 3), "h": round(mh, 3)})

        if len(placed) > len(best_layout["modules"]):
            best_layout = {
                "orientation": orient_name,
                "module_w_m": round(mw, 3),
                "module_h_m": round(mh, 3),
                "modules": placed,
                "rows": rows,
                "cols": cols,
                "usable_rect": {
                    "x": round(ux0, 3),
                    "y": round(uy0, 3),
                    "w": round(ux1 - ux0, 3),
                    "h": round(uy1 - uy0, 3),
                },
            }

    return best_layout


def _build_insufficient_framing_result(
    scene: SceneAnalysis,
    copilot_flags: list[dict[str, Any]],
) -> dict[str, Any]:
    """Short-circuit feasibility to NEEDS_WIDER_PHOTO when the photo lacks mounting surface or boundary context."""
    missing_items = list(scene.missing_context) or [
        "Adjacent mounting surface and floor/boundary reference not visible — step back 2 m and re-shoot wide."
    ]
    checks = [
        {
            "rule": "Photo Adequacy & Framing",
            "status": "fail",
            "detail": item,
        }
        for item in missing_items
    ]
    return {
        "site_id": scene.site_id,
        "verdict": "needs_wider_photo",
        "verdict_label": "Needs Wider Photo",
        "selection_mode": "needs_wider_photo",
        "selection_reason": (
            "Photo framing is too tight to verify mounting surface and clearances — "
            "short-circuited before equipment placement."
        ),
        "verdict_headline": missing_items[0],
        "checks": checks,
        "copilot_flags": copilot_flags,
        "recommended_models": [],
        "primary_recommendation": None,
    }


def _check_mount_surface_compatibility(
    hp: dict[str, Any],
    zone: CandidateZone,
) -> tuple[str, str]:
    """Enforce deterministic compatibility between equipment mount_type (floor vs wall) and zone surface_type."""
    mount_type = str(hp.get("mount_type") or "floor").lower()
    weight_kg = float(hp.get("weight_kg") or 0.0)
    surface = zone.surface_type

    if mount_type == "floor" and surface == "masonry_wall" and zone.supports_floor_mount is not True:
        return (
            "fail",
            (
                f"Floor-standing unit ({weight_kg:.0f} kg, mount_type='floor') cannot be mounted on "
                f"wall-only zone '{zone.label}' ('masonry_wall') unless clear load-bearing floor space "
                f"underneath is explicitly verified."
            ),
        )
    if mount_type == "wall" and surface in ("grass", "gravel", "uneven_slope", "pitched_roof_tiles", "flat_roof_gravel"):
        return (
            "fail",
            f"Wall-mounted unit (mount_type='wall') cannot be installed on '{surface}' zone '{zone.label}' without a load-bearing wall.",
        )
    return (
        "pass",
        f"Mount type ('{mount_type}') is compatible with '{surface}' zone '{zone.label}'.",
    )


def _evaluate_roof_pv_site(
    scene: SceneAnalysis,
    catalog: dict[str, Any],
    transcript_reqs: TranscriptRequirements | None,
    copilot_flags: list[dict[str, Any]],
) -> dict[str, Any]:
    """Evaluate every curated solar panel model on a roof scene with exact obstacle-avoiding array packing."""
    panels = catalog.get("curated_solar_panels", [])
    is_asbestos = (scene.roof_material or "").lower() in ("fiber_cement_asbestos", "asbestos", "welleternit")
    heavy_shade = (scene.shading_pct or 0.0) >= 50.0

    if not scene.candidate_zones or is_asbestos or heavy_shade:
        checks: list[dict[str, str]] = []
        if is_asbestos:
            checks.append({
                "rule": "Roof Material & Asbestos Check (TRGS 519)",
                "status": "fail",
                "detail": "Suspected fiber-cement / asbestos roof covering (Welleternit) — PV mounting prohibited by German TRGS 519 without full roof remediation.",
            })
        if heavy_shade:
            checks.append({
                "rule": "Solar Irradiance & Shading",
                "status": "fail",
                "detail": f"Estimated ~{scene.shading_pct:.0f}% severe roof shading degrades PV yield below economic viability.",
            })
        if not scene.candidate_zones:
            checks.append({
                "rule": "Usable Roof Plane",
                "status": "fail",
                "detail": "No structurally safe, unshaded roof mounting zone detected.",
            })
        for blocker in scene.hard_blockers:
            checks.append({"rule": "Site Constraint", "status": "fail", "detail": blocker})

        return {
            "site_id": scene.site_id,
            "verdict": "not_possible",
            "verdict_label": "Not Possible",
            "selection_mode": "blocked",
            "selection_reason": "Hard roof safety or shading blockers prevent compliant solar PV installation.",
            "verdict_headline": (
                scene.hard_blockers[0]
                if scene.hard_blockers
                else "No compliant roof solar PV placement zone available here."
            ),
            "checks": checks,
            "copilot_flags": copilot_flags,
            "recommended_models": [],
            "primary_recommendation": None,
        }

    evaluated_models: list[dict[str, Any]] = []
    for panel in panels:
        dims = panel["dimensions_mm"]
        clr = panel.get("mounting_clearances_mm") or {}
        best_eval: dict[str, Any] | None = None

        for zone in scene.candidate_zones:
            layout = _layout_solar_array_in_zone(zone, panel, scene.obstacles)
            mods = layout["modules"]
            mod_count = len(mods)
            array_kwp = round((mod_count * panel["rated_power_wp"]) / 1000.0, 2)
            array_area_m2 = round(mod_count * panel["area_m2"], 2)
            total_weight_kg = round(mod_count * panel["weight_kg"], 1)
            is_flat = zone.surface_type == "flat_roof_gravel"
            load_kg_m2 = round(panel.get("weight_per_m2_kg", 11.0) + (4.5 if is_flat else 2.5), 1)

            checks = []
            hard_fail = False
            needs_prep = False
            score = 80.0 + array_kwp * 4.0 + (panel["efficiency_pct"] - 21.5) * 6.0
            transcript_match_notes: list[str] = []

            # 1. Array Fit & Module Count
            if mod_count >= 4:
                checks.append({
                    "rule": "Solar Array Layout & Capacity",
                    "status": "pass",
                    "detail": (
                        f"{mod_count}× {panel['manufacturer']} modules ({layout['orientation']}) = {array_kwp:.2f} kWp "
                        f"({array_area_m2:.1f} m² active glass) fit inside '{zone.label}'."
                    ),
                })
            elif mod_count >= 1:
                needs_prep = True
                score -= 20.0
                checks.append({
                    "rule": "Solar Array Layout & Capacity",
                    "status": "warn",
                    "detail": f"Only {mod_count} module(s) ({array_kwp:.2f} kWp) fit — verify minimum inverter MPPT start voltage.",
                })
            else:
                hard_fail = True
                score -= 60.0
                checks.append({
                    "rule": "Solar Array Layout & Capacity",
                    "status": "fail",
                    "detail": f"Module size ({dims['length']}×{dims['width']} mm) cannot fit inside usable roof plane after edge/obstacle setbacks.",
                })

            # 2. Edge, Ridge & Obstacle Setbacks
            ridge_mm = clr.get("ridge_setback", 300)
            obs_mm = clr.get("obstacle_setback", 400)
            checks.append({
                "rule": "Roof Edge & Obstacle Setbacks",
                "status": "pass" if mod_count > 0 else "fail",
                "detail": (
                    f"Enforced {ridge_mm} mm ridge/eave/gable edge margin, {clr.get('module_gap', 20)} mm module clamp gap, "
                    f"and {obs_mm} mm clearance around roof obstacles ({len(scene.obstacles)} mapped)."
                ),
            })

            # 3. Structural & Snow/Wind Load
            snow_pa = panel.get("snow_load_pa", 5400)
            if is_flat:
                needs_prep = True
                checks.append({
                    "rule": "Flat-Roof Ballast & Structural Reserve",
                    "status": "warn",
                    "detail": (
                        f"Total array {total_weight_kg:.0f} kg (~{load_kg_m2:.1f} kg/m² incl. racks, {snow_pa} Pa snow rating); "
                        "verify roof slab ballast load reserve & EPDM protection mats."
                    ),
                })
            else:
                checks.append({
                    "rule": "Roof Dead Load & Snow Rating",
                    "status": "pass",
                    "detail": f"Total array {total_weight_kg:.0f} kg (~{load_kg_m2:.1f} kg/m² incl. aluminum rails), rated to {snow_pa} Pa snow / {panel.get('wind_load_pa', 2400)} Pa wind.",
                })

            # 4. Pitch & Shading check
            pitch = scene.roof_pitch_deg
            shade = scene.shading_pct or 0.0
            if shade >= 20.0:
                needs_prep = True
                score -= 8.0
                checks.append({
                    "rule": "Shading & Pitch Suitability",
                    "status": "warn",
                    "detail": f"Partial shading (~{shade:.0f}%) detected; use MPPT shadow management or module optimizers.",
                })
            elif is_flat:
                checks.append({
                    "rule": "Shading & Pitch Suitability",
                    "status": "pass",
                    "detail": "Flat roof (0°): aerodynamic 10°–15° east-west ballast mounting minimizes self-shading.",
                })
            else:
                checks.append({
                    "rule": "Shading & Pitch Suitability",
                    "status": "pass",
                    "detail": f"Roof pitch ~{pitch:.0f}° with low shading (~{shade:.0f}%) is ideal for residential PV yield." if pitch is not None else "Unshaded pitched roof plane suitable for standard roof-hook mounting.",
                })

            # 5. Transcript PV Sizing & Brand Match
            if transcript_reqs is not None:
                if transcript_reqs.target_pv_kwp is not None and mod_count > 0:
                    req_kwp = transcript_reqs.target_pv_kwp
                    rel_diff = abs(array_kwp - req_kwp) / max(req_kwp, 1.0)
                    if rel_diff <= 0.25:
                        score += 24.0 - rel_diff * 30.0
                        transcript_match_notes.append(f"Matches transcript PV target (~{req_kwp:g} kWp vs {array_kwp:.2f} kWp array)")
                        checks.append({
                            "rule": "Transcript PV Capacity Match",
                            "status": "pass",
                            "detail": f"Layout delivers {array_kwp:.2f} kWp ({mod_count} panels) matching ~{req_kwp:g} kWp target.",
                        })
                    else:
                        checks.append({
                            "rule": "Transcript PV Capacity Match",
                            "status": "warn",
                            "detail": f"Single roof plane fits {array_kwp:.2f} kWp vs ~{req_kwp:g} kWp target (combine opposite roof slope if needed).",
                        })
                if transcript_reqs.requested_pv_brand:
                    if transcript_reqs.requested_pv_brand.lower() in panel["manufacturer"].lower():
                        score += 22.0
                        transcript_match_notes.append(f"Matches requested PV brand ({transcript_reqs.requested_pv_brand})")

            # 6. Site Prep & Photo Adequacy
            if scene.photo_adequacy == "partial_verify":
                needs_prep = True
                score -= 6.0
                checks.append({
                    "rule": "Photo Adequacy & Framing",
                    "status": "warn",
                    "detail": (
                        "; ".join(scene.missing_context)
                        if scene.missing_context
                        else "Roof boundary partially cropped in photo — verify full ridge/eave span on site."
                    ),
                })

            prep_steps = list(zone.prep_required)
            if prep_steps:
                needs_prep = True
                checks.append({
                    "rule": "Site Preparation",
                    "status": "warn",
                    "detail": "; ".join(prep_steps) + ".",
                })
            else:
                checks.append({
                    "rule": "Site Preparation",
                    "status": "pass",
                    "detail": f"Roof surface '{zone.surface_type}' ready for standard aluminum mounting rail installation.",
                })

            fit_status = "not_possible" if hard_fail else ("possible_with_prep" if needs_prep else "possible")
            if mods:
                ax0 = min(m["x"] for m in mods)
                ay0 = min(m["y"] for m in mods)
                ax1 = max(m["x"] + m["w"] for m in mods)
                ay1 = max(m["y"] + m["h"] for m in mods)
                placed_rect = {"x": round(ax0, 3), "y": round(ay0, 3), "w": round(ax1 - ax0, 3), "h": round(ay1 - ay0, 3)}
            else:
                placed_rect = {"x": zone.x_m, "y": zone.y_m, "w": 0.0, "h": 0.0}

            zone_eval = {
                "model_id": panel["id"],
                "manufacturer": panel["manufacturer"],
                "model": panel["model"],
                "system_type": panel.get("system_type", "PV Solar Module"),
                "unit_role": "roof_pv",
                "rated_power_kw": array_kwp,
                "rated_power_wp": panel["rated_power_wp"],
                "efficiency_pct": panel["efficiency_pct"],
                "module_count": mod_count,
                "array_kwp": array_kwp,
                "array_area_m2": array_area_m2,
                "orientation": layout["orientation"],
                "placed_modules": mods,
                "refrigerant": panel.get("technology", "N-Type PV"),
                "scop_35c": None,
                "sound_power_dba": 0.0,
                "dimensions_mm": {"width": dims["width"], "depth": dims["length"], "height": dims["depth"]},
                "module_dimensions_mm": dims,
                "footprint_shape": "pv_array",
                "footprint_components": [],
                "clearances_mm": clr,
                "weight_kg": total_weight_kg,
                "module_weight_kg": panel["weight_kg"],
                "roof_load_kg_per_m2": load_kg_m2,
                "snow_load_pa": snow_pa,
                "wind_load_pa": panel.get("wind_load_pa", 2400),
                "voc_v": panel.get("voc_v"),
                "isc_a": panel.get("isc_a"),
                "fit_status": fit_status,
                "score": round(score, 1),
                "transcript_match_notes": transcript_match_notes,
                "zone_label": zone.label,
                "placed_rect_m": placed_rect,
                "clearance_envelope_m": layout["usable_rect"],
                "unit_facing_deg": zone.unit_facing_deg,
                "r290_radius_m": 0.0,
                "min_r290_opening_distance_m": None,
                "prep_steps": prep_steps,
                "photo_placement_description": zone.photo_placement_description,
                "visual_description": panel.get("visual_description", "black monocrystalline solar panels on roof rails"),
                "notes": panel.get("notes", ""),
                "checks": checks,
            }

            if best_eval is None or zone_eval["score"] > best_eval["score"]:
                best_eval = zone_eval

        if best_eval is not None:
            evaluated_models.append(best_eval)

    rank_order = {"possible": 3, "possible_with_prep": 2, "not_possible": 0}
    evaluated_models.sort(key=lambda m: (rank_order.get(m["fit_status"], 0), m["score"]), reverse=True)
    feasible = [m for m in evaluated_models if m["fit_status"] != "not_possible"]

    if not feasible:
        top = evaluated_models[0] if evaluated_models else None
        return {
            "site_id": scene.site_id,
            "verdict": "not_possible",
            "verdict_label": "Not Possible",
            "selection_mode": "blocked",
            "selection_reason": "No curated solar module fits inside the roof setback envelope.",
            "verdict_headline": "No curated solar module fits inside the roof setback envelope.",
            "checks": top["checks"] if top else [],
            "copilot_flags": copilot_flags,
            "recommended_models": evaluated_models,
            "primary_recommendation": None,
        }

    primary = feasible[0]
    verdict = "possible" if primary["fit_status"] == "possible" else "possible_with_prep"
    verdict_label = "Possible" if verdict == "possible" else "Possible with Prep"

    if transcript_reqs and (transcript_reqs.requested_pv_brand or transcript_reqs.target_pv_kwp is not None):
        selection_mode = "matched_from_transcript" if transcript_reqs.requested_pv_brand else "needs_user_choice"
        selection_reason = (
            f"Best layout: {primary['module_count']}× {primary['manufacturer']} {primary['model']} "
            f"({primary['array_kwp']:.2f} kWp, {primary['orientation']}) on '{primary['zone_label']}'."
        )
    else:
        selection_mode = "needs_user_choice"
        selection_reason = (
            f"{len(feasible)} solar panel models fit '{primary['zone_label']}' — top layout packs "
            f"{primary['module_count']}× {primary['manufacturer']} ({primary['array_kwp']:.2f} kWp, {primary['orientation']})."
        )

    headline = (
        f"Roof fits {primary['module_count']}× {primary['manufacturer']} {primary['model']} "
        f"({primary['array_kwp']:.2f} kWp, {primary['orientation']}) on '{primary['zone_label']}'."
    )
    return {
        "site_id": scene.site_id,
        "verdict": verdict,
        "verdict_label": verdict_label,
        "selection_mode": selection_mode,
        "selection_reason": selection_reason,
        "verdict_headline": headline,
        "checks": primary["checks"],
        "copilot_flags": copilot_flags,
        "recommended_models": evaluated_models,
        "primary_recommendation": primary,
    }


def evaluate_site(
    scene: SceneAnalysis,
    catalog: dict[str, Any],
    transcript_reqs: TranscriptRequirements | None = None,
) -> dict[str, Any]:
    """
    Evaluate catalog equipment (heat pumps, solar panels, PV inverters, PV batteries) against
    site geometry AND optional transcript requirements.
    Never silently guesses when transcript sizing/brand is missing — flags missing/conflicting/overlooked
    items and exposes compatible options for user choice.
    """
    role = scene.target_unit_role
    copilot_flags = _build_cross_check_flags(scene, transcript_reqs)

    # Stage 0: Photo Adequacy & Framing Gate — never hallucinate dimensions or place equipment on close-ups
    if scene.photo_adequacy == "insufficient_framing":
        return _build_insufficient_framing_result(scene, copilot_flags)

    if role == "roof_pv":
        return _evaluate_roof_pv_site(scene, catalog, transcript_reqs, copilot_flags)

    if role == "pv_inverter":
        candidates = list(catalog.get("curated_pv_inverters", []))
    elif role == "pv_battery":
        candidates = list(catalog.get("curated_pv_batteries", []))
    else:
        all_hps = catalog.get("curated_heat_pumps", [])
        candidates = [hp for hp in all_hps if hp["unit_role"] == role]

    # Case 1: Scene is not suitable for heat pump placement at all or has hard terrain blockers
    if role == "none" or not scene.candidate_zones or scene.ground_slope_deg > 12.0:
        checks = []
        if role == "none":
            checks.append({
                "rule": "Scene Eligibility",
                "status": "fail",
                "detail": f"Scene classified as '{scene.scene_category}' — not a valid heat pump placement area.",
            })
        if scene.ground_slope_deg > 12.0:
            checks.append({
                "rule": "Ground Flatness & Foundation",
                "status": "fail",
                "detail": f"Estimated slope ~{scene.ground_slope_deg:.0f}° exceeds safe level pad limit (<=10°) without major retaining earthworks.",
            })
        if not scene.candidate_zones:
            checks.append({
                "rule": "Available Clear Footprint",
                "status": "fail",
                "detail": "No contiguous clear, load-bearing installation zone detected.",
            })
        for blocker in scene.hard_blockers:
            checks.append({"rule": "Site Constraint", "status": "fail", "detail": blocker})

        return {
            "site_id": scene.site_id,
            "verdict": "not_possible",
            "verdict_label": "Not Possible",
            "selection_mode": "blocked",
            "selection_reason": "Hard site blockers prevent safe placement regardless of model choice.",
            "verdict_headline": (
                scene.hard_blockers[0]
                if scene.hard_blockers
                else "No compliant heat pump placement zone available at this location."
            ),
            "checks": checks,
            "copilot_flags": copilot_flags,
            "recommended_models": [],
            "primary_recommendation": None,
        }

    evaluated_models: list[dict[str, Any]] = []

    for hp in candidates:
        dims = hp["dimensions_mm"]
        w_m = dims["width"] / 1000.0
        d_m = dims["depth"] / 1000.0
        h_m = dims["height"] / 1000.0
        clr = hp["clearances_mm"]
        rear_m = clr.get("rear_wall", 300) / 1000.0
        front_m = (clr.get("front_discharge") or clr.get("front_service") or 800) / 1000.0
        side_m = (clr.get("left_side", 500) + clr.get("right_side", 500)) / 1000.0
        r290_m = hp.get("r290_protection_zone_mm", 0) / 1000.0

        best_zone_eval: dict[str, Any] | None = None

        for zone in scene.candidate_zones:
            udx, udy = _oriented_footprint(w_m, d_m, zone.unit_facing_deg)
            ux, uy, min_open_dist = _place_unit_in_zone(
                zone, udx, udy, rear_m, scene.openings, r290_m
            )
            env = _clearance_envelope(ux, uy, udx, udy, zone.unit_facing_deg, clr)

            checks: list[dict[str, str]] = []
            hard_fail = False
            needs_prep = False
            score = 100.0
            transcript_match_notes: list[str] = []

            # 1. Footprint fit inside candidate zone
            fits_footprint = (udx <= zone.width_m + 0.05) and (udy <= zone.depth_m + 0.05)
            if fits_footprint:
                checks.append({
                    "rule": "Physical Footprint",
                    "status": "pass",
                    "detail": f"Unit ({w_m:.2f} × {d_m:.2f} × {h_m:.2f} m) fits inside '{zone.label}' (~{zone.width_m:.1f} × {zone.depth_m:.1f} m).",
                })
            else:
                hard_fail = True
                score -= 50
                checks.append({
                    "rule": "Physical Footprint",
                    "status": "fail",
                    "detail": f"Unit footprint ({udx:.2f} × {udy:.2f} m) exceeds zone '{zone.label}' ({zone.width_m:.1f} × {zone.depth_m:.1f} m).",
                })

            # 1b. Mounting Surface Compatibility (floor-standing vs wall-only masonry_wall)
            mount_status, mount_detail = _check_mount_surface_compatibility(hp, zone)
            if mount_status == "fail":
                hard_fail = True
                score -= 55
            checks.append({
                "rule": "Mounting Surface Compatibility",
                "status": mount_status,
                "detail": mount_detail,
            })

            # 1c. Partial photo framing warning
            if scene.photo_adequacy == "partial_verify":
                needs_prep = True
                score -= 6
                checks.append({
                    "rule": "Photo Adequacy & Framing",
                    "status": "warn",
                    "detail": (
                        "; ".join(scene.missing_context)
                        if scene.missing_context
                        else "Partial photo framing — verify adjacent wall/floor clearances with a tape measure."
                    ),
                })

            # 2. Airflow / Service clearance check
            in_bounds = (
                env["x"] >= -0.15
                and env["y"] >= -0.15
                and env["x"] + env["w"] <= scene.area_width_m + 0.25
                and env["y"] + env["h"] <= scene.area_depth_m + 0.25
            )
            if in_bounds:
                checks.append({
                    "rule": "Airflow & Service Clearance",
                    "status": "pass",
                    "detail": f"Front clearance ({front_m:.2f} m), rear wall gap ({rear_m:.2f} m), and side access ({side_m/2:.2f} m each) are clear.",
                })
            else:
                overflow = max(
                    -env["x"],
                    -env["y"],
                    (env["x"] + env["w"]) - scene.area_width_m,
                    (env["y"] + env["h"]) - scene.area_depth_m,
                )
                if overflow > 0.6:
                    hard_fail = True
                    score -= 35
                    checks.append({
                        "rule": "Airflow & Service Clearance",
                        "status": "fail",
                        "detail": f"Insufficient discharge/service clearance (short by ~{overflow:.2f} m within visible bounds).",
                    })
                else:
                    needs_prep = True
                    score -= 12
                    checks.append({
                        "rule": "Airflow & Service Clearance",
                        "status": "warn",
                        "detail": f"Tight clearance near boundary (margin tight by ~{overflow:.2f} m); verify on-site.",
                    })

            # 3. Outdoor-specific physical rules (R290 + Acoustic setback)
            if role == "outdoor":
                r290_openings = [o for o in scene.openings if o.triggers_r290_exclusion]
                if r290_m > 0 and r290_openings:
                    if min_open_dist >= r290_m:
                        checks.append({
                            "rule": "R290 Safety Protection Zone",
                            "status": "pass",
                            "detail": f"Closest ground-level opening is ~{min_open_dist:.2f} m away (meets >= {r290_m:.1f} m R290 clearance).",
                        })
                    else:
                        hard_fail = True
                        score -= 45
                        checks.append({
                            "rule": "R290 Safety Protection Zone",
                            "status": "fail",
                            "detail": f"Only ~{min_open_dist:.2f} m from ground-level opening — violates {r290_m:.1f} m R290 propane protection zone.",
                        })
                elif r290_m == 0 and r290_openings:
                    checks.append({
                        "rule": "Refrigerant Window Clearance (R32)",
                        "status": "pass",
                        "detail": "Uses R32 refrigerant (no R290 basement-window exclusion radius required).",
                    })

                # Prefer measured neighbor distance from transcript if available; otherwise photo estimate
                eff_neighbor_m = (
                    transcript_reqs.stated_neighbor_distance_m
                    if (transcript_reqs and transcript_reqs.stated_neighbor_distance_m is not None)
                    else scene.neighbor_boundary_distance_m
                )
                min_nb = hp.get("min_neighbor_distance_m", 3.0)
                if eff_neighbor_m is not None:
                    if eff_neighbor_m >= min_nb:
                        checks.append({
                            "rule": "Acoustic / TA Lärm Setback",
                            "status": "pass",
                            "detail": f"~{eff_neighbor_m:.1f} m to neighbor with {hp['sound_power_dba']:.0f} dB(A) sound power (target >= {min_nb:.1f} m).",
                        })
                        noise_weight = 0.7 if (transcript_reqs and transcript_reqs.noise_sensitivity_high) else 0.35
                        score += max(0.0, (55.0 - hp["sound_power_dba"]) * noise_weight)
                    else:
                        needs_prep = True
                        score -= 18
                        checks.append({
                            "rule": "Acoustic / TA Lärm Setback",
                            "status": "warn",
                            "detail": f"~{eff_neighbor_m:.1f} m to neighbor (< {min_nb:.1f} m target for {hp['sound_power_dba']:.0f} dB(A)); verify BWP Schallrechner / silent mode.",
                        })

            # 4. Indoor-specific physical rules (Ceiling height + Carry-in Passage + PV Inverter/Battery Cooling)
            if role in ("indoor", "pv_inverter", "pv_battery"):
                min_ceil_m = hp.get("min_ceiling_height_mm", 1900) / 1000.0
                if scene.ceiling_height_m is not None:
                    if scene.ceiling_height_m >= min_ceil_m:
                        checks.append({
                            "rule": "Ceiling Height & Top Clearance",
                            "status": "pass",
                            "detail": f"Estimated ceiling ~{scene.ceiling_height_m:.2f} m meets >= {min_ceil_m:.2f} m requirement (unit {h_m:.2f} m tall).",
                        })
                    else:
                        hard_fail = True
                        score -= 40
                        checks.append({
                            "rule": "Ceiling Height & Top Clearance",
                            "status": "fail",
                            "detail": f"Estimated ceiling ~{scene.ceiling_height_m:.2f} m is below {min_ceil_m:.2f} m required for this unit.",
                        })

                if role == "pv_inverter":
                    top_c = clr.get("top", 300)
                    bot_c = clr.get("bottom", 300)
                    checks.append({
                        "rule": "Inverter Thermal Convection & IP Rating",
                        "status": "pass",
                        "detail": (
                            f"{hp.get('ip_rating', 'IP65')} rated ({hp.get('mppt_count', 2)} MPPT, max {hp.get('max_pv_power_kwp', 15.0)} kWp DC); "
                            f"requires {top_c} mm top / {bot_c} mm bottom cooling clearance."
                        ),
                    })
                    score += max(0.0, (48.0 - hp.get("sound_power_dba", 35.0)) * 0.25)
                elif role == "pv_battery":
                    cap = hp.get("usable_capacity_kwh", 10.0)
                    checks.append({
                        "rule": "Battery Capacity, Chemistry & Floor Load",
                        "status": "pass" if hp["weight_kg"] <= 200 else "warn",
                        "detail": (
                            f"{cap:g} kWh {hp.get('chemistry', 'LFP')} ({hp.get('ip_rating', 'IP55')}), "
                            f"{hp['weight_kg']:.0f} kg floor load"
                            + (" — verify screed/floor bearing capacity." if hp["weight_kg"] > 200 else " — standard basement floor compliant.")
                        ),
                    })
                    if hp["weight_kg"] > 200:
                        needs_prep = True

                if transcript_reqs and (
                    transcript_reqs.narrowest_passage_width_cm is not None
                    or transcript_reqs.narrowest_passage_height_cm is not None
                ):
                    pw_mm = (transcript_reqs.narrowest_passage_width_cm or 999) * 10.0
                    ph_mm = (transcript_reqs.narrowest_passage_height_cm or 999) * 10.0
                    carry_min_dim = 600 if "separate" in hp["system_type"].lower() else min(dims["width"], dims["depth"])
                    if carry_min_dim > pw_mm - 20:
                        hard_fail = True
                        score -= 40
                        checks.append({
                            "rule": "Carry-In Passage Fit (Transcript)",
                            "status": "fail",
                            "detail": f"Smallest carry-in dimension ({carry_min_dim:.0f} mm) will not clear measured {pw_mm:.0f} mm door/passage.",
                        })
                    elif dims["height"] > ph_mm:
                        needs_prep = True
                        score -= 6
                        checks.append({
                            "rule": "Carry-In Passage Fit (Transcript)",
                            "status": "warn",
                            "detail": f"Width ({carry_min_dim:.0f} mm) clears {pw_mm:.0f} mm door, but height ({dims['height']} mm) exceeds {ph_mm:.0f} mm low beam — must tilt during carry-in.",
                        })
                    else:
                        score += 8
                        checks.append({
                            "rule": "Carry-In Passage Fit (Transcript)",
                            "status": "pass",
                            "detail": f"Clears measured {pw_mm:.0f} × {ph_mm:.0f} mm narrowest access passage upright without tilting.",
                        })

            # 5. TRANSCRIPT-GROUNDED MATCHING (Sizing, Refrigerant, Brand, Low-Tank, PV kWp / kWh)
            if transcript_reqs is not None:
                # 5a. Thermal capacity (kW) match — critical for outdoor heat pumps!
                if role == "outdoor" and transcript_reqs.target_power_kw is not None:
                    req_kw = transcript_reqs.target_power_kw
                    unit_kw = float(hp["rated_power_kw"])
                    rel_diff = abs(unit_kw - req_kw) / max(req_kw, 1.0)
                    if rel_diff <= 0.18:
                        score += 35.0 - rel_diff * 40.0
                        transcript_match_notes.append(f"Matches transcript load (~{req_kw:g} kW vs {unit_kw:g} kW unit)")
                        checks.append({
                            "rule": "Transcript Heating Load Match",
                            "status": "pass",
                            "detail": f"Unit rated {unit_kw:g} kW closely matches transcript requirement ({req_kw:g} kW).",
                        })
                    elif rel_diff <= 0.35:
                        score += 8.0 - rel_diff * 20.0
                        checks.append({
                            "rule": "Transcript Heating Load Match",
                            "status": "warn",
                            "detail": f"Unit rated {unit_kw:g} kW differs from transcript target ({req_kw:g} kW) — verify final DIN EN 12831 heat load.",
                        })
                    else:
                        score -= 45.0
                        checks.append({
                            "rule": "Transcript Heating Load Match",
                            "status": "fail",
                            "detail": f"Capacity mismatch: unit is {unit_kw:g} kW, but transcript requires ~{req_kw:g} kW.",
                        })

                # 5a-pv. PV inverter / battery sizing match
                if role == "pv_inverter" and transcript_reqs.target_pv_kwp is not None:
                    req_kwp = transcript_reqs.target_pv_kwp
                    max_dc = float(hp.get("max_pv_power_kwp", hp["rated_power_kw"] * 1.5))
                    if req_kwp <= max_dc and req_kwp >= hp["rated_power_kw"] * 0.6:
                        score += 24.0
                        transcript_match_notes.append(f"Supports {req_kwp:g} kWp PV array (max {max_dc:g} kWp DC)")
                        checks.append({
                            "rule": "Transcript PV Array Match",
                            "status": "pass",
                            "detail": f"Inverter ({hp['rated_power_kw']:g} kW AC / {max_dc:g} kWp max DC) cleanly handles ~{req_kwp:g} kWp PV array.",
                        })
                    else:
                        score -= 15.0
                        checks.append({
                            "rule": "Transcript PV Array Match",
                            "status": "warn",
                            "detail": f"Planned ~{req_kwp:g} kWp array vs inverter limit {max_dc:g} kWp DC — verify DC/AC ratio.",
                        })

                if role == "pv_battery" and transcript_reqs.target_battery_kwh is not None:
                    req_kwh = transcript_reqs.target_battery_kwh
                    unit_kwh = float(hp.get("usable_capacity_kwh", 10.0))
                    rel_diff = abs(unit_kwh - req_kwh) / max(req_kwh, 1.0)
                    if rel_diff <= 0.20:
                        score += 26.0 - rel_diff * 30.0
                        transcript_match_notes.append(f"Matches transcript battery target ({req_kwh:g} kWh vs {unit_kwh:g} kWh)")
                        checks.append({
                            "rule": "Transcript Battery Storage Match",
                            "status": "pass",
                            "detail": f"Usable capacity {unit_kwh:g} kWh matches transcript target (~{req_kwh:g} kWh).",
                        })
                    else:
                        checks.append({
                            "rule": "Transcript Battery Storage Match",
                            "status": "warn",
                            "detail": f"Battery holds {unit_kwh:g} kWh vs transcript target (~{req_kwh:g} kWh).",
                        })

                # 5b. Refrigerant preference (e.g. R290 explicitly discussed)
                if role == "outdoor" and transcript_reqs.requested_refrigerant:
                    req_ref = transcript_reqs.requested_refrigerant.upper()
                    if hp.get("refrigerant", "").upper() == req_ref:
                        score += 12.0
                        transcript_match_notes.append(f"Matches transcript refrigerant ({req_ref})")
                    else:
                        score -= 22.0
                        checks.append({
                            "rule": "Transcript Refrigerant Match",
                            "status": "warn",
                            "detail": f"Transcript specified {req_ref}, whereas this model uses {hp.get('refrigerant', 'N/A')}.",
                        })

                # 5c. Explicit brand match (ONLY if transcript named a brand!)
                brand_pref = transcript_reqs.requested_pv_brand if role in ("pv_inverter", "pv_battery") else transcript_reqs.requested_brand
                if brand_pref:
                    if brand_pref.lower() in hp["manufacturer"].lower():
                        score += 25.0
                        transcript_match_notes.append(f"Matches requested brand ({brand_pref})")
                    else:
                        score -= 10.0

                # 5d. Low-tank / low basement requirement (indoor)
                if role == "indoor" and transcript_reqs.needs_low_height_indoor_tank:
                    if dims["height"] <= 1600:
                        score += 22.0
                        transcript_match_notes.append("Matches transcript low-tank / low-ceiling requirement")
                        checks.append({
                            "rule": "Transcript Low-Tank Requirement",
                            "status": "pass",
                            "detail": f"Low-profile height ({dims['height']} mm) matches transcript note requiring a low tank.",
                        })
                    else:
                        score -= 18.0
                        checks.append({
                            "rule": "Transcript Low-Tank Requirement",
                            "status": "warn",
                            "detail": f"Tower is {dims['height']} mm tall; transcript specifically noted a low-tank requirement.",
                        })

                # 5e. Radiator-only high flow temperature check
                if role == "outdoor" and transcript_reqs.heating_distribution == "radiators_only":
                    if hp.get("max_flow_temp_c", 60) >= 70:
                        score += 5.0
                        transcript_match_notes.append(f"Supports {hp['max_flow_temp_c']} °C high flow temp for radiators")

            # 6. Surface & site prep requirements
            prep_steps = list(zone.prep_required)
            if role == "outdoor" and zone.needs_concrete_pad:
                pad_step = "Pour level concrete strip foundation / frost-free plinth with condensate gravel drain"
                if pad_step not in prep_steps:
                    prep_steps.append(pad_step)
            if prep_steps:
                needs_prep = True
                checks.append({
                    "rule": "Site Preparation",
                    "status": "warn",
                    "detail": "; ".join(prep_steps) + ".",
                })
            else:
                checks.append({
                    "rule": "Site Preparation",
                    "status": "pass",
                    "detail": f"Existing '{zone.surface_type}' surface is ready with standard mounting rails.",
                })

            # Capacity mismatch is a soft/hard filter depending on severity
            cap_failed = any(c["rule"] == "Transcript Heating Load Match" and c["status"] == "fail" for c in checks)
            fit_status = (
                "not_possible"
                if hard_fail
                else ("capacity_mismatch" if cap_failed else ("possible_with_prep" if needs_prep else "possible"))
            )

            default_ref = (
                f"{hp.get('ip_rating', 'IP65')} · {hp.get('mppt_count', 2)} MPPT"
                if role == "pv_inverter"
                else (f"{hp.get('usable_capacity_kwh', 10):g} kWh {hp.get('chemistry', 'LFP')}" if role == "pv_battery" else "N/A")
            )
            zone_eval = {
                "model_id": hp["id"],
                "manufacturer": hp["manufacturer"],
                "model": hp["model"],
                "system_type": hp["system_type"],
                "unit_role": hp["unit_role"],
                "mount_type": hp.get("mount_type", "floor"),
                "elevation_base_mm": hp.get("elevation_base_mm", 0),
                "rated_power_kw": hp["rated_power_kw"],
                "usable_capacity_kwh": hp.get("usable_capacity_kwh"),
                "max_pv_power_kwp": hp.get("max_pv_power_kwp"),
                "ip_rating": hp.get("ip_rating"),
                "refrigerant": hp.get("refrigerant", default_ref),
                "scop_35c": hp.get("scop_35c"),
                "sound_power_dba": hp.get("sound_power_dba", 30.0),
                "dimensions_mm": dims,
                "footprint_shape": hp.get("footprint_shape", "rectangle"),
                "footprint_components": hp.get("footprint_components", []),
                "clearances_mm": clr,
                "weight_kg": hp["weight_kg"],
                "fit_status": fit_status,
                "score": round(score, 1),
                "transcript_match_notes": transcript_match_notes,
                "zone_label": zone.label,
                "placed_rect_m": {"x": ux, "y": uy, "w": round(udx, 3), "h": round(udy, 3)},
                "clearance_envelope_m": {k: round(v, 3) for k, v in env.items()},
                "unit_facing_deg": zone.unit_facing_deg,
                "r290_radius_m": r290_m,
                "min_r290_opening_distance_m": min_open_dist if min_open_dist < 90 else None,
                "prep_steps": prep_steps,
                "photo_placement_description": zone.photo_placement_description,
                "visual_description": hp["visual_description"],
                "notes": hp.get("notes", ""),
                "checks": checks,
            }

            if best_zone_eval is None or zone_eval["score"] > best_zone_eval["score"]:
                best_zone_eval = zone_eval

        if best_zone_eval is not None:
            evaluated_models.append(best_zone_eval)

    rank_order = {"possible": 3, "possible_with_prep": 2, "capacity_mismatch": 1, "not_possible": 0}
    evaluated_models.sort(key=lambda m: (rank_order[m["fit_status"]], m["score"]), reverse=True)

    physically_feasible = [m for m in evaluated_models if m["fit_status"] != "not_possible"]
    spec_matched = [m for m in physically_feasible if m["fit_status"] != "capacity_mismatch"]

    if not physically_feasible:
        top = evaluated_models[0] if evaluated_models else None
        return {
            "site_id": scene.site_id,
            "verdict": "not_possible",
            "verdict_label": "Not Possible",
            "selection_mode": "blocked",
            "selection_reason": "No catalog heat pump satisfies all physical and safety clearance constraints here.",
            "verdict_headline": "No catalog heat pump satisfies all physical and safety clearance constraints here.",
            "checks": top["checks"] if top else [],
            "copilot_flags": copilot_flags,
            "recommended_models": evaluated_models,
            "primary_recommendation": None,
        }

    # Decide selection_mode: matched_from_transcript vs needs_user_choice!
    if transcript_reqs is None:
        selection_mode = "needs_user_choice"
        selection_reason = (
            f"No transcript/sizing spec provided — refusing to guess a single model. "
            f"{len(physically_feasible)} physically compatible options are listed below for user selection."
        )
        primary = physically_feasible[0]  # Used only as blueprint preview option #1
    elif not spec_matched:
        selection_mode = "needs_user_choice"
        selection_reason = (
            f"Transcript requested ~{transcript_reqs.target_power_kw} kW, which does not closely match any "
            f"physically fitting catalog unit — flag for engineer review / cascade sizing."
        )
        copilot_flags.append(
            CopilotFlag(
                flag_type="conflicting",
                severity="high",
                title="No catalog model matches transcript kW capacity cleanly",
                detail=selection_reason,
                evidence=[f"Transcript target: {transcript_reqs.target_power_kw} kW"],
            ).model_dump()
        )
        primary = physically_feasible[0]
    else:
        primary = spec_matched[0]
        # Is the transcript sufficiently specific to commit to one model, or ambiguous (e.g., unnamed brand + close alternatives)?
        has_sizing_signal = (
            (role == "outdoor" and transcript_reqs.target_power_kw is not None)
            or (role == "indoor" and (transcript_reqs.needs_low_height_indoor_tank or transcript_reqs.narrowest_passage_width_cm is not None))
            or (role == "pv_inverter" and (transcript_reqs.target_pv_kwp is not None or bool(transcript_reqs.requested_pv_brand)))
            or (role == "pv_battery" and (transcript_reqs.target_battery_kwh is not None or bool(transcript_reqs.requested_pv_brand)))
        )
        has_clear_winner = (
            len(spec_matched) == 1
            or (primary["score"] - spec_matched[1]["score"] >= 10.0)
            or bool(transcript_reqs.requested_pv_brand if role in ("pv_inverter", "pv_battery") else transcript_reqs.requested_brand)
        )
        if has_sizing_signal and has_clear_winner:
            selection_mode = "matched_from_transcript"
            match_str = "; ".join(primary["transcript_match_notes"]) or "Best physical & transcript spec alignment"
            selection_reason = f"Selected from transcript ({transcript_reqs.transcript_filename}): {match_str}."
        else:
            selection_mode = "needs_user_choice"
            selection_reason = (
                f"Transcript ({transcript_reqs.transcript_filename}) narrows options to {len(spec_matched)} compatible "
                f"model(s), but exact brand/model is unnamed or tied — presenting options for user confirmation."
            )

    verdict = "possible" if primary["fit_status"] == "possible" else "possible_with_prep"
    verdict_label = "Possible" if verdict == "possible" else "Possible with Prep"

    if selection_mode == "matched_from_transcript":
        headline = f"Matched {primary['manufacturer']} {primary['model']} from transcript in '{primary['zone_label']}'."
    else:
        headline = (
            f"Site is {verdict_label.lower()} ({len(spec_matched) or len(physically_feasible)} compatible options) — "
            f"missing/ambiguous transcript spec; user confirmation required."
        )

    return {
        "site_id": scene.site_id,
        "verdict": verdict,
        "verdict_label": verdict_label,
        "selection_mode": selection_mode,
        "selection_reason": selection_reason,
        "verdict_headline": headline,
        "checks": primary["checks"],
        "copilot_flags": copilot_flags,
        "recommended_models": evaluated_models,
        "primary_recommendation": primary,
    }
