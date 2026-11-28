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
        transcript_reqs.requested_brand is None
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


def evaluate_site(
    scene: SceneAnalysis,
    catalog: dict[str, Any],
    transcript_reqs: TranscriptRequirements | None = None,
) -> dict[str, Any]:
    """
    Evaluate catalog heat pumps against site geometry AND optional transcript requirements.
    Never silently guesses when transcript sizing/brand is missing — flags missing/conflicting/overlooked
    items and exposes compatible options for user choice.
    """
    role = scene.target_unit_role
    all_hps = catalog.get("curated_heat_pumps", [])
    candidates = [hp for hp in all_hps if hp["unit_role"] == role]
    copilot_flags = _build_cross_check_flags(scene, transcript_reqs)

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

            # 4. Indoor-specific physical rules (Ceiling height + Carry-in Passage Check!)
            if role == "indoor":
                min_ceil_m = hp.get("min_ceiling_height_mm", 2000) / 1000.0
                if scene.ceiling_height_m is not None:
                    if scene.ceiling_height_m >= min_ceil_m:
                        checks.append({
                            "rule": "Ceiling Height & Top Pipe Access",
                            "status": "pass",
                            "detail": f"Estimated ceiling ~{scene.ceiling_height_m:.2f} m meets >= {min_ceil_m:.2f} m requirement (unit {h_m:.2f} m tall).",
                        })
                    else:
                        hard_fail = True
                        score -= 40
                        checks.append({
                            "rule": "Ceiling Height & Top Pipe Access",
                            "status": "fail",
                            "detail": f"Estimated ceiling ~{scene.ceiling_height_m:.2f} m is below {min_ceil_m:.2f} m required for this tower.",
                        })

                if transcript_reqs and (
                    transcript_reqs.narrowest_passage_width_cm is not None
                    or transcript_reqs.narrowest_passage_height_cm is not None
                ):
                    pw_mm = (transcript_reqs.narrowest_passage_width_cm or 999) * 10.0
                    ph_mm = (transcript_reqs.narrowest_passage_height_cm or 999) * 10.0
                    # Wall hydrobox + separate tank is delivered in separate pieces (~600 mm cylinder diameter)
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

            # 5. TRANSCRIPT-GROUNDED MATCHING (Sizing, Refrigerant, Brand, Low-Tank, Depth)
            if transcript_reqs is not None:
                # 5a. Thermal capacity (kW) match — critical for outdoor units!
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

                # 5b. Refrigerant preference (e.g. R290 explicitly discussed)
                if role == "outdoor" and transcript_reqs.requested_refrigerant:
                    req_ref = transcript_reqs.requested_refrigerant.upper()
                    if hp["refrigerant"].upper() == req_ref:
                        score += 12.0
                        transcript_match_notes.append(f"Matches transcript refrigerant ({req_ref})")
                    else:
                        score -= 22.0
                        checks.append({
                            "rule": "Transcript Refrigerant Match",
                            "status": "warn",
                            "detail": f"Transcript specified {req_ref}, whereas this model uses {hp['refrigerant']}.",
                        })

                # 5c. Explicit brand match (ONLY if transcript named a brand!)
                if transcript_reqs.requested_brand:
                    if transcript_reqs.requested_brand.lower() in hp["manufacturer"].lower():
                        score += 25.0
                        transcript_match_notes.append(f"Matches requested brand ({transcript_reqs.requested_brand})")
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

            zone_eval = {
                "model_id": hp["id"],
                "manufacturer": hp["manufacturer"],
                "model": hp["model"],
                "system_type": hp["system_type"],
                "unit_role": hp["unit_role"],
                "rated_power_kw": hp["rated_power_kw"],
                "refrigerant": hp["refrigerant"],
                "scop_35c": hp.get("scop_35c"),
                "sound_power_dba": hp["sound_power_dba"],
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
        )
        has_clear_winner = (
            len(spec_matched) == 1
            or (primary["score"] - spec_matched[1]["score"] >= 10.0)
            or bool(transcript_reqs.requested_brand)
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
