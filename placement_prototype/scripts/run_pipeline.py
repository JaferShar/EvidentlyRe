"""
End-to-end Heat Pump Placement Pipeline (Live Gemini API + Offline Demo Mode).

Live Mode (requires `GEMINI_API_KEY` + `google-genai>=3.5.0`):
  Stage 1: `gemini-4-hydrogen` (Interactions API + JSON Schema Structured Output)
           extracts approximate metric measurements, scale anchors, walls, openings,
           obstacles, and candidate zones directly from each site photograph.
  Stage 2: Deterministic Feasibility Engine checks every matching heat pump in
           `data/catalog.json` (footprint, clearances, R290 window safety zones,
           acoustic neighbor setback, ceiling height, ground flatness).
  Stage 3: Programmatic Top-Down 2D Metric Blueprint SVG rendered to `output/blueprints/`.
  Stage 4: `gemini-nano-banana-2.1` (Nano Banana 2.1 Interactions API image editing)
           photorealistically places the top-ranked heat pump into feasible site photos.
  Stage 5: Builds the interactive HTML collection dashboard (`output/index.html`).

Usage:
  # Offline demo on 4 curated real photos from Hackathon Images/:
  python placement_prototype/scripts/run_pipeline.py --demo

  # Live Gemini API run on custom images (requires GEMINI_API_KEY env var):
  python placement_prototype/scripts/run_pipeline.py --live --images "Hackathon Images/Gemini_Generated_Image_5cq8xi5cq8xi5cq8.jpeg"
"""

from __future__ import annotations

import argparse
import base64
import json
import mimetypes
import os
import re
import shutil
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from blueprint_svg import render_blueprint_from_scene_spec
from build_report import build_html_report
from demo_scenes import get_demo_scenes
from feasibility_engine import evaluate_site
from homography import normalize_live_scene
from i18n import normalize_locale
from photo_overlay import generate_photo_overlay
from scene_spec import build_scene_spec_from_analysis
from schemas import SceneAnalysis, TranscriptRequirements
from svg_rasterizer import rasterize_svg_to_png
from technical_drawing import (
    build_technical_drawing_prompt_b,
    generate_technical_drawing_nano_banana,
)
from transcript_extractor import extract_transcript_requirements
from visual_critic import (
    OverlayCriticReport,
    RenderCriticReport,
    render_and_verify_placement,
    run_detect_and_verify_loop,
    verify_overlay_with_critic,
)

ROOT = Path(__file__).resolve().parent.parent
WORKSPACE_ROOT = ROOT.parent
IMAGES_DIR = WORKSPACE_ROOT / "Hackathon Images"
TRANSCRIPTS_DIR = WORKSPACE_ROOT / "data_reonic_big_hack"
MOCK_TRANSCRIPTS_DIR = ROOT / "data" / "mock_transcripts"
CATALOG_PATH = ROOT / "data" / "catalog.json"
OUT_DIR = ROOT / "output"
ANALYSES_DIR = OUT_DIR / "analyses"
SCENES_DIR = OUT_DIR / "scenes"
OCR_DIR = OUT_DIR / "ocr"
CRITIC_DIR = OUT_DIR / "critic"
TRANSCRIPT_CACHE_DIR = OUT_DIR / "transcripts"
BLUEPRINTS_DIR = OUT_DIR / "blueprints"
DRAWINGS_DIR = OUT_DIR / "drawings"
RENDERS_DIR = OUT_DIR / "renders"
ORIGINALS_DIR = OUT_DIR / "originals"

# In --demo mode, pair each sample site with its matching mock transcript covering all 4 scenarios:
#  1) Specified Model #1 (Outdoor): Viessmann Vitocal 250-A 10 kW R290 -> matched_from_transcript
#  2) Specified Model #2 (Indoor):  Bosch Compress 5800i AW AWE 12 E + 200L Tank -> matched_from_transcript
#  3) Missing Device & kW Sizing:   No model/kW specified -> needs_user_choice + [MISSING] flags + options list
#  4) Not Possible (Blocked):       Vaillant 12 kW requested on ~32° slope -> blocked + [CONFLICTING] terrain flag
DEMO_TRANSCRIPT_MAP: dict[str, str | None] = {
    "side_yard_lawn": "mock_transcript_1_specified_viessmann.json",
    "basement_boiler_room": "mock_transcript_2_specified_bosch.json",
    "walkway_dual_windows": "mock_transcript_3_missing_device.json",
    "steep_conservatory_slope": "mock_transcript_4_not_possible.json",
}

ANALYSIS_MODEL = "gemini-4-hydrogen"
NANO_BANANA_MODEL = "gemini-nano-banana-2.1"

VISION_ANALYSIS_PROMPT = """You are a senior German HVAC, heat pump & solar PV site survey engineer.
Analyze the uploaded site photograph and estimate an approximate top-down 2D metric map (in meters)
for evaluating heat pump OR solar PV (roof panels / hybrid inverter / battery storage) installation feasibility.

Coordinate frame convention (CRITICAL):
- Top of map (Y = 0) = far background of the photo (or roof ridge for pitched roofs).
- Bottom of map (Y = area_depth_m) = foreground / camera side (or roof eave for pitched roofs).
- Left of map (X = 0) = left side of photo; Right (X = area_width_m) = right side of photo.

Instructions:
0. FIRST — Photo Adequacy & Framing Gate (CRITICAL):
   - Evaluate whether the target mounting surface AND at least one boundary/floor reference are clearly visible.
   - Set `photo_adequacy`:
     * `"sufficient"` when the mounting surface, adjacent clearances, and a floor/edge reference are clearly visible.
     * `"partial_verify"` when a boundary edge is partially cropped and needs on-site tape verification.
     * `"insufficient_framing"` when the photo is a tight close-up (e.g. an open electrical meter cabinet filling
       the frame with no visible adjacent wall or floor space). In this case, populate `missing_context` with exact
       retake instructions (e.g. "Adjacent wall and floor not visible — step back 2 m and re-shoot wide"), leave
       `candidate_zones` empty, and DO NOT hallucinate unseen room spans or place equipment over live breakers!
1. Classify `scene_category` and `target_unit_role`:
   - Outdoor yard / house exterior wall -> `outdoor_yard`, role `outdoor`
   - Pitched or flat roof surface -> `roof`, role `roof_pv` (also estimate `roof_pitch_deg`, `roof_azimuth_deg`, `roof_material`, and `shading_pct`)
   - Basement boiler room / utility room -> `indoor_technical_room`, role `indoor` (or `pv_inverter` beside meter cabinet / `pv_battery` in clear dry corner)
   - Close-up meter reading or non-placement shot -> `electrical_cabinet` or `not_applicable`, role `none` (or `pv_inverter` with `photo_adequacy="insufficient_framing"`)
2. Identify 2–3 visible standard-size `scale_anchors` (roof tiles, skylights, floor tiles, paving slabs, doors, windows,
   boilers, meter cabinets, sockets, fences) and use them to estimate `area_width_m`, `area_depth_m`, and `ceiling_height_m` (indoor only).
3. Detect all exterior/interior `walls` (or `roof_ridge`/`roof_eave`/`roof_gable`/`roof_parapet`), `openings` (flag `triggers_r290_exclusion=true` for every
   ground-level basement window / Kellerfenster, light well, door, or drain/vent outdoors!), and individual `obstacles`
   (give EVERY skylight, chimney, dormer, vent_pipe, roof_hatch, meter_cabinet its own separate entry AND its own normalized [0..1] 4-point `photo_polygon`!).
4. Estimate `ground_slope_deg` (0 for flat floors/lawns; >15 for steep embankments) and `neighbor_boundary_distance_m` outdoors.
5. Propose 0–2 realistic `candidate_zones` where equipment could physically sit while avoiding walkways,
   slopes, skylights, and R290 window zones. Set `supports_floor_mount=true` on a `masonry_wall` zone ONLY if clear,
   unobstructed load-bearing floor space directly beneath that wall is clearly visible in the photo. If the site is unbuildable
   (e.g. steep embankment, suspected asbestos Welleternit roof, severe shading), return an empty `candidate_zones` list and clear `hard_blockers`.
6. For `unit_facing_deg`: 0 = front faces right (+X), 90 = front faces down (+Y toward camera), 180 = left (-X), 270 = up (-Y).
7. Perspective Grounding (`plane_quad` & `photo_boxes`):
   - For roofs, walls, and flat floors, ALWAYS provide `plane_quad` as the 4 exact normalized [0..1] corners of the
     primary plane in clockwise order `[top_left, top_right, bottom_right, bottom_left]`
     (for roofs: `[top_left_ridge, top_right_ridge, bottom_right_eave, bottom_left_eave]`).
   - Populate `photo_boxes` with normalized [0..1] `polygon` vertices (preferred for tilted/perspective planes) and/or
     `(x, y, w, h)` for the target placement zone (`kind="target_placement"`), each R290 opening (`kind="r290_hazard"`),
     and major blockers (`kind="blocker"`). Never let a placement polygon spill into the sky, gable wall, or breakers.
"""


def _slugify(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")[:48]


def _encode_image_b64(path: Path) -> tuple[str, str]:
    mime, _ = mimetypes.guess_type(str(path))
    mime = mime or "image/jpeg"
    data = base64.b64encode(path.read_bytes()).decode("utf-8")
    return data, mime


def analyze_image_with_gemini(image_path: Path, site_id: str) -> SceneAnalysis:
    """Call `gemini-4-hydrogen` via official Interactions API with Pydantic JSON schema."""
    from google import genai  # Requires google-genai>=3.5.0

    client = genai.Client()
    b64_data, mime = _encode_image_b64(image_path)

    prompt = (
        f"{VISION_ANALYSIS_PROMPT}\n\n"
        f"Set site_id='{site_id}' and image_filename='{image_path.name}'."
    )
    interaction = client.interactions.create(
        model=ANALYSIS_MODEL,
        input=[
            {"type": "text", "text": prompt},
            {"type": "image", "data": b64_data, "mime_type": mime},
        ],
        response_format={
            "type": "text",
            "mime_type": "application/json",
            "schema": SceneAnalysis.model_json_schema(),
        },
    )
    return SceneAnalysis.model_validate_json(interaction.output_text)


def build_nano_banana_prompt(scene: SceneAnalysis, primary: dict[str, Any]) -> str:
    """Create a grounded, scale-aware Nano Banana edit prompt for photorealistic unit placement."""
    dims = primary["dimensions_mm"]
    role = primary["unit_role"]
    if role == "roof_pv":
        mod_dims = primary.get("module_dimensions_mm") or dims
        mod_count = primary.get("module_count", 12)
        array_kwp = primary.get("array_kwp", primary.get("rated_power_kw", 5.0))
        orient = primary.get("orientation", "portrait")
        return (
            f"Edit this photograph photorealistically to show an installed {mod_count}-module ({array_kwp:.2f} kWp) "
            f"{primary['manufacturer']} {primary['model']} solar PV array in {orient} orientation "
            f"(each panel {mod_dims.get('length', 1762)} mm × {mod_dims.get('width', 1134)} mm × {mod_dims.get('depth', 30)} mm). "
            f"Panel appearance: {primary['visual_description']}. "
            f"Exact placement location: {primary['photo_placement_description']}. "
            "Maintain exact physical scale relative to roof tiles, skylights, chimneys, and parapet walls, "
            "keeping 300 mm edge margins and 400 mm clearances around every skylight, vent, and chimney. "
            "Match natural daylight reflections, roof perspective angle, and subtle rail shadows seamlessly. "
            "Do NOT alter the house facade, windows, trees, sky, or background scenery."
        )
    if role == "pv_inverter":
        base_note = (
            "mounted cleanly on the plastered utility wall at eye level (~1.15 m above floor) with neat "
            "surface-mounted grey PVC electrical conduit routing straight to the adjacent meter cabinet"
        )
    elif role == "pv_battery":
        base_note = (
            "standing level on the tiled basement floor flush against the masonry wall with neat "
            "surface-mounted DC conduit and clear front maintenance access"
        )
    elif role == "outdoor":
        base_note = (
            "sitting level on dark anti-vibration feet atop a neat low light-grey concrete strip foundation, "
            "with hydronic pipes routed cleanly straight down underground beneath the concrete pad "
            "(do NOT draw any pipes floating in mid-air or crossing over paved footpaths/walkways)"
        )
    else:
        base_note = (
            "installed level with neat insulated copper supply/return pipes rising "
            "tidily to connect into the existing ceiling heating distribution manifold"
        )

    return (
        f"Edit this photograph photorealistically to show an installed {primary['manufacturer']} {primary['model']} "
        f"({dims['width']} mm wide × {dims['depth']} mm deep × {dims['height']} mm tall). "
        f"Unit appearance: {primary['visual_description']}, {base_note}. "
        f"Exact placement location: {primary['photo_placement_description']}. "
        "Keep exact realistic physical scale relative to the surrounding windows, floor tiles, paving slabs, "
        "and house proportions. Match the original photo's natural lighting, color temperature, camera lens perspective, "
        "sharpness, and ground contact shadows seamlessly. Do NOT alter, move, or remove the house walls, windows, "
        "fences, sky, existing tiles, or background scenery."
    )


def render_with_nano_banana(
    image_path: Path,
    overlay_path: Path | None,
    scene: SceneAnalysis,
    primary: dict[str, Any],
    out_path: Path,
    extra_guidance: str = "",
) -> Path:
    """Call `gemini-nano-banana-2.1` via Interactions API to edit the site photo."""
    from google import genai  # Requires google-genai>=3.5.0

    client = genai.Client()
    b64_data, mime = _encode_image_b64(image_path)
    edit_prompt = build_nano_banana_prompt(scene, primary)
    if extra_guidance:
        edit_prompt = f"{edit_prompt} IMPORTANT CORRECTION: {extra_guidance}"

    inputs: list[dict[str, Any]] = [
        {
            "type": "text",
            "text": (
                edit_prompt
                + (
                    " Use the second annotated image ONLY as a spatial guide showing the green "
                    "'Target Placement' box and red 'R290 NO-GO' zones — do NOT draw any boxes, labels, "
                    "or overlays in the final edited photograph; output a clean, natural photograph."
                    if overlay_path and overlay_path.exists()
                    else ""
                )
            ),
        },
        {"type": "image", "data": b64_data, "mime_type": mime},
    ]
    if overlay_path and overlay_path.exists():
        ov_b64, ov_mime = _encode_image_b64(overlay_path)
        inputs.append({"type": "image", "data": ov_b64, "mime_type": ov_mime})

    interaction = client.interactions.create(
        model=NANO_BANANA_MODEL,
        input=inputs,
        response_format={
            "type": "image",
            "mime_type": "image/jpeg",
            "aspect_ratio": "16:9",
            "image_size": "2K",
        },
    )
    if not interaction.output_image or not interaction.output_image.data:
        raise RuntimeError(f"Nano Banana returned no image for {scene.site_id}")

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(base64.b64decode(interaction.output_image.data))
    return out_path


def process_scene(
    scene: SceneAnalysis,
    source_image: Path,
    catalog: dict[str, Any],
    transcript_reqs: TranscriptRequirements | None = None,
    live_nano_banana: bool = False,
    live_technical_drawings: bool = False,
    enable_visual_critic: bool = True,
    overlay_critic_report: OverlayCriticReport | None = None,
    force_render: bool = False,
    locale: str = "en",
) -> dict[str, Any]:
    loc = normalize_locale(locale)
    ANALYSES_DIR.mkdir(parents=True, exist_ok=True)
    SCENES_DIR.mkdir(parents=True, exist_ok=True)
    OCR_DIR.mkdir(parents=True, exist_ok=True)
    CRITIC_DIR.mkdir(parents=True, exist_ok=True)
    BLUEPRINTS_DIR.mkdir(parents=True, exist_ok=True)
    DRAWINGS_DIR.mkdir(parents=True, exist_ok=True)
    RENDERS_DIR.mkdir(parents=True, exist_ok=True)
    ORIGINALS_DIR.mkdir(parents=True, exist_ok=True)

    # Deterministic hardening: quad canonicalization, close-up blocker guard, and 2D homography sync
    scene = normalize_live_scene(scene)

    # Copy original into output/originals so index.html is completely self-contained
    orig_copy = ORIGINALS_DIR / f"{scene.site_id}{source_image.suffix.lower()}"
    if source_image.exists() and (not orig_copy.exists() or force_render):
        shutil.copy2(source_image, orig_copy)

    # Stage 2: Deterministic feasibility & transcript-grounded matching
    feasibility = evaluate_site(scene, catalog, transcript_reqs=transcript_reqs)

    # Stage 3: Step 1 `scene.json` -> Validated 1600×1000 SVG (with loud Step 7 assertions!) -> Rasterized PNG
    primary_spec = build_scene_spec_from_analysis(scene, feasibility, locale=loc)
    primary_scene_path = SCENES_DIR / f"{scene.site_id}_scene.json"
    primary_scene_path.write_text(primary_spec.model_dump_json(indent=2), encoding="utf-8")

    primary_svg, primary_issues = render_blueprint_from_scene_spec(primary_spec)
    svg_path = BLUEPRINTS_DIR / f"{scene.site_id}.svg"
    svg_path.write_text(primary_svg, encoding="utf-8")

    # Per-model scene.json, validated SVGs, rasterized PNG technical plans, Prompt B & OCR reports
    model_svgs: dict[str, str] = {}
    model_drawings: dict[str, str] = {}
    model_overlays: dict[str, str] = {}
    model_renders: dict[str, str] = {}
    model_prompts: dict[str, str] = {}
    model_tech_prompts: dict[str, str] = {}
    model_scene_specs: dict[str, dict[str, Any]] = {}
    model_issues: dict[str, list[str]] = {}
    ocr_reports: dict[str, dict[str, Any]] = {}
    raster_jobs: list[tuple[str, Path]] = []

    feasible_models = [m for m in feasibility.get("recommended_models", []) if m["fit_status"] != "not_possible"]
    for m in feasible_models:
        mid = m["model_id"]
        m_spec = build_scene_spec_from_analysis(scene, feasibility, model_override=m, locale=loc)
        m_scene_path = SCENES_DIR / f"{scene.site_id}__{mid}_scene.json"
        m_scene_path.write_text(m_spec.model_dump_json(indent=2), encoding="utf-8")
        model_scene_specs[mid] = m_spec.model_dump()

        m_svg, m_iss = render_blueprint_from_scene_spec(m_spec)
        m_svg_path = BLUEPRINTS_DIR / f"{scene.site_id}__{mid}.svg"
        m_svg_path.write_text(m_svg, encoding="utf-8")
        model_svgs[mid] = f"blueprints/{m_svg_path.name}"
        model_issues[mid] = m_iss
        model_prompts[mid] = build_nano_banana_prompt(scene, m)
        model_tech_prompts[mid] = build_technical_drawing_prompt_b(m_spec)

        # Schedule crisp 1600×1000 rasterization of the validated SVG
        m_raster = DRAWINGS_DIR / f"{scene.site_id}__{mid}_technical_raster.png"
        raster_jobs.append((m_svg, m_raster))

        # Prefer pre-rendered AI Nano Banana per-model technical drawing if present, else rasterized SVG PNG
        found_ai_draw = None
        if not (live_technical_drawings and force_render):
            for ext in (".jpg", ".png", ".jpeg"):
                m_draw = DRAWINGS_DIR / f"{scene.site_id}__{mid}_technical{ext}"
                if m_draw.exists():
                    found_ai_draw = f"drawings/{m_draw.name}"
                    break
        model_drawings[mid] = found_ai_draw or f"drawings/{m_raster.name}"

        ocr_cache = OCR_DIR / f"{scene.site_id}__{mid}_ocr.json"
        if ocr_cache.exists():
            try:
                ocr_reports[mid] = json.loads(ocr_cache.read_text(encoding="utf-8"))
            except Exception:
                pass

        if source_image.exists() and (scene.photo_boxes or len(scene.plane_quad) == 4):
            m_ov_path = RENDERS_DIR / f"{scene.site_id}__{mid}_overlay.jpg"
            generate_photo_overlay(source_image, scene, feasibility, m_ov_path, model_override=m)
            model_overlays[mid] = f"renders/{m_ov_path.name}"

        for ext in (".jpg", ".png", ".jpeg"):
            m_rend = RENDERS_DIR / f"{scene.site_id}__{mid}_placed{ext}"
            if m_rend.exists():
                model_renders[mid] = f"renders/{m_rend.name}"
                break

    if not feasible_models:
        blocked_raster = DRAWINGS_DIR / f"{scene.site_id}_technical_raster.png"
        raster_jobs.append((primary_svg, blocked_raster))

    if raster_jobs:
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(lambda job: rasterize_svg_to_png(job[0], job[1], width=1600, height=1000), raster_jobs))

    # Stage 3c: Non-SVG Architectural Technical Drawing (Rasterized SVG -> Nano Banana Prompt B -> OCR Check)
    primary = feasibility.get("primary_recommendation")
    tech_prompt = build_technical_drawing_prompt_b(primary_spec)
    primary_draw_path = DRAWINGS_DIR / f"{scene.site_id}_technical.jpg"
    tech_drawing_rel: str | None = None

    primary_has_ai_draw = bool(
        primary is not None
        and primary["model_id"] in model_drawings
        and not model_drawings[primary["model_id"]].endswith(("_raster.png", "_pil.png"))
    )

    if primary_has_ai_draw and not force_render:
        tech_drawing_rel = model_drawings[primary["model_id"]]
    elif live_technical_drawings and (not primary_draw_path.exists() or force_render or (primary is not None and not primary_has_ai_draw)):
        print(f"[TECHNICAL DRAWING] Rasterizing SVG & generating Prompt B drawing for {scene.site_id}...")
        _, ocr_rep = generate_technical_drawing_nano_banana(
            source_image,
            scene,
            feasibility,
            primary_draw_path,
            locale=loc,
            scene_spec=primary_spec,
            svg_markup=primary_svg,
            run_ocr_check=True,
        )
        tech_drawing_rel = f"drawings/{primary_draw_path.name}"
        if primary is not None:
            pid = primary["model_id"]
            m_copy = DRAWINGS_DIR / f"{scene.site_id}__{pid}_technical.jpg"
            shutil.copy2(primary_draw_path, m_copy)
            model_drawings[pid] = f"drawings/{m_copy.name}"
            tech_drawing_rel = model_drawings[pid]
            if ocr_rep:
                ocr_reports[pid] = ocr_rep
                (OCR_DIR / f"{scene.site_id}__{pid}_ocr.json").write_text(
                    json.dumps(ocr_rep, indent=2, ensure_ascii=False), encoding="utf-8"
                )
        elif ocr_rep:
            ocr_reports["_site"] = ocr_rep
            (OCR_DIR / f"{scene.site_id}_ocr.json").write_text(
                json.dumps(ocr_rep, indent=2, ensure_ascii=False), encoding="utf-8"
            )
    elif primary is not None and primary["model_id"] in model_drawings:
        tech_drawing_rel = model_drawings[primary["model_id"]]
    elif primary_draw_path.exists() and not force_render:
        tech_drawing_rel = f"drawings/{primary_draw_path.name}"
    else:
        tech_drawing_rel = f"drawings/{scene.site_id}_technical_raster.png"

    # Stage 3b: Primary annotated spatial placement / constraint overlay on original photo
    overlay_path = RENDERS_DIR / f"{scene.site_id}_overlay.jpg"
    overlay_rel: str | None = None
    if source_image.exists() and (scene.photo_boxes or len(scene.plane_quad) == 4 or feasibility.get("verdict") == "needs_wider_photo"):
        generate_photo_overlay(source_image, scene, feasibility, overlay_path)
        overlay_rel = f"renders/{overlay_path.name}"

    # Stage 4: Nano Banana photorealistic render (only when feasible) + Pass-2 Render Visual Critic
    render_rel: str | None = None
    nano_prompt: str | None = None
    render_critic_report: RenderCriticReport | None = None

    existing_render = None
    for ext in (".png", ".jpg", ".jpeg"):
        cand = RENDERS_DIR / f"{scene.site_id}_placed{ext}"
        if cand.exists():
            existing_render = cand
            break

    if primary is not None:
        pid = primary["model_id"]
        nano_prompt = build_nano_banana_prompt(scene, primary)
        if pid in model_renders and not (live_nano_banana and force_render):
            render_rel = model_renders[pid]
        elif live_nano_banana and (existing_render is None or force_render):
            out_img = RENDERS_DIR / f"{scene.site_id}__{pid}_placed.jpg"
            print(f"[NANO BANANA] Generating placed render for {scene.site_id} ({primary['manufacturer']} {primary['model']})...")
            ov_guide = overlay_path if overlay_rel else None
            _, render_critic_report = render_and_verify_placement(
                original_image=source_image,
                overlay_image=ov_guide,
                scene=scene,
                primary=primary,
                out_path=out_img,
                render_fn=render_with_nano_banana,
                enable_critic=enable_visual_critic,
                max_retries=1,
            )
            # Keep legacy primary filename synced too
            shutil.copy2(out_img, RENDERS_DIR / f"{scene.site_id}_placed.jpg")
            render_rel = f"renders/{out_img.name}"
            model_renders[pid] = render_rel
        elif existing_render is not None:
            render_rel = f"renders/{existing_render.name}"
            model_renders.setdefault(pid, render_rel)

    visual_critic_payload: dict[str, Any] = {}
    if overlay_critic_report is not None:
        visual_critic_payload["overlay"] = overlay_critic_report.model_dump()
    if render_critic_report is not None:
        visual_critic_payload["render"] = render_critic_report.model_dump()
    if visual_critic_payload:
        (CRITIC_DIR / f"{scene.site_id}_critic.json").write_text(
            json.dumps(visual_critic_payload, indent=2, ensure_ascii=False), encoding="utf-8"
        )

    record = {
        "locale": loc,
        "scene": scene.model_dump(),
        "scene_spec": primary_spec.model_dump(),
        "model_scene_specs": model_scene_specs,
        "validation_issues": primary_issues,
        "model_validation_issues": model_issues,
        "ocr_reports": ocr_reports,
        "visual_critic": visual_critic_payload or None,
        "transcript": transcript_reqs.model_dump() if transcript_reqs else None,
        "feasibility": feasibility,
        "assets": {
            "original_image": f"originals/{orig_copy.name}",
            "blueprint_svg": f"blueprints/{svg_path.name}",
            "model_blueprints": model_svgs,
            "technical_drawing": tech_drawing_rel,
            "model_drawings": model_drawings,
            "overlay_image": overlay_rel,
            "model_overlays": model_overlays,
            "placed_render": render_rel,
            "model_renders": model_renders,
        },
        "nano_banana_prompt": nano_prompt,
        "technical_drawing_prompt": tech_prompt,
        "model_prompts": model_prompts,
        "model_technical_drawing_prompts": model_tech_prompts,
    }

    (ANALYSES_DIR / f"{scene.site_id}.json").write_text(
        json.dumps(record, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    print(
        f"[OK] {scene.site_id:26s} | verdict={feasibility['verdict']:18s} | "
        f"mode={feasibility['selection_mode']:23s} | flags={len(feasibility['copilot_flags'])} | "
        f"top={(primary['manufacturer'] + ' ' + primary['model']) if primary else 'NONE'}"
    )
    return record


def analyze_new_field_photo(
    image_path: Path,
    catalog: dict[str, Any],
    *,
    site_id: str | None = None,
    transcript_reqs: TranscriptRequirements | None = None,
    live_nano_banana: bool = False,
    live_technical_drawings: bool = False,
    enable_visual_critic: bool = True,
    force_render: bool = True,
    locale: str = "en",
    analyze_fn: Any = None,
    critic_fn: Any = None,
) -> dict[str, Any]:
    """
    Canonical end-to-end entry point for EVERY brand-new field photograph (CLI `--images`
    and Dashboard `POST /api/analyze`):
      1. Pass-1 Gemini Vision (`gemini-4-hydrogen`) with Photo Adequacy Gate + 4-corner `plane_quad`
         + per-obstacle polygons.
      2. Deterministic `normalize_live_scene` (quad canonicalization, close-up breaker overlap guard,
         2D homography obstacle syncing).
      3. Pass-2 Visual Critic loop auditing (original photo + perspective overlay + rasterized top-down
         CAD plan), automatically applying coordinate/adequacy corrections up to 2 retries or
         downgrading to `needs_user_adjustment`.
      4. Full deterministic feasibility (adequacy gate + mount-type check), decoupled small-room CAD
         blueprints with gutter retry, perspective overlays, and optional Nano Banana render + critic.
    """
    img_path = Path(image_path).resolve()
    if not img_path.exists():
        raise FileNotFoundError(f"Field photo not found: {img_path}")
    resolved_site_id = site_id or _slugify(img_path.stem)
    vision_fn = analyze_fn or analyze_image_with_gemini
    used_critic_fn = critic_fn or verify_overlay_with_critic

    overlay_critic_rep: OverlayCriticReport | None = None
    if enable_visual_critic:
        print(f"[FIELD PHOTO] Detect + Homography + Pass-2 Visual Critic for {img_path.name}...")
        scene, overlay_critic_rep = run_detect_and_verify_loop(
            img_path,
            resolved_site_id,
            catalog,
            analyze_fn=vision_fn,
            critic_fn=used_critic_fn,
        )
    else:
        print(f"[FIELD PHOTO] Pass-1 Vision + Homography normalization for {img_path.name}...")
        scene = normalize_live_scene(vision_fn(img_path, resolved_site_id))

    record = process_scene(
        scene,
        img_path,
        catalog,
        transcript_reqs=transcript_reqs,
        live_nano_banana=live_nano_banana,
        live_technical_drawings=live_technical_drawings,
        enable_visual_critic=enable_visual_critic,
        overlay_critic_report=overlay_critic_rep,
        force_render=force_render,
        locale=locale,
    )
    record["scene_source"] = "live_gemini"
    (ANALYSES_DIR / f"{scene.site_id}.json").write_text(
        json.dumps(record, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    return record


def upsert_collection_record(
    record: dict[str, Any],
    catalog: dict[str, Any],
    *,
    prepend: bool = True,
) -> list[dict[str, Any]]:
    """Insert or update `record` inside `output/collection.json` and rebuild `output/index.html`."""
    col_path = OUT_DIR / "collection.json"
    existing: list[dict[str, Any]] = []
    if col_path.exists():
        try:
            existing = json.loads(col_path.read_text(encoding="utf-8"))
        except Exception:
            existing = []
    sid = record["scene"]["site_id"]
    filtered = [item for item in existing if item.get("scene", {}).get("site_id") != sid]
    updated = ([record] + filtered) if prepend else (filtered + [record])
    col_path.write_text(json.dumps(updated, indent=2, ensure_ascii=False), encoding="utf-8")
    build_html_report(updated, catalog, OUT_DIR / "index.html")
    return updated


def _load_dotenv() -> None:
    """Load KEY=VALUE pairs from `.env` in placement_prototype/ or workspace root."""
    for env_path in (ROOT / ".env", WORKSPACE_ROOT / ".env"):
        if not env_path.is_file():
            continue
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            if line.startswith("export "):
                line = line[len("export "):].strip()
            key, _, val = line.partition("=")
            key = key.strip()
            val = val.strip()
            if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
                val = val[1:-1]
            if key and val and not os.environ.get(key):
                os.environ[key] = val


def main() -> None:
    _load_dotenv()
    parser = argparse.ArgumentParser(description="Heat Pump Site Measurement, Blueprint & Nano Banana Pipeline")
    parser.add_argument("--demo", action="store_true", help="Run on the 4 curated Hackathon Images demo scenes.")
    parser.add_argument("--live", action="store_true", help="Call live Gemini API (gemini-4-hydrogen + gemini-nano-banana-2.1).")
    parser.add_argument("--technical-drawings", action="store_true", help="Generate non-SVG German Grundriss technical drawings via Nano Banana 2.1.")
    parser.add_argument("--skip-vision", action="store_true", help="Reuse cached site JSON analyses instead of re-running vision.")
    parser.add_argument("--transcript", type=str, default=None, help="Path to a Reonic meeting transcript JSON to ground heat pump selection.")
    parser.add_argument("--images", nargs="*", help="One or more image file paths to analyze in live mode.")
    parser.add_argument("--locale", choices=["en", "de"], default="en", help="Plan language & decimal locale (en | de, default en).")
    parser.add_argument("--no-visual-critic", action="store_true", help="Skip Pass-2 visual critic verification loop in live mode.")
    parser.add_argument("--no-nano-banana", action="store_true", help="Skip Nano Banana image editing (still produces perspective overlay + CAD).")
    parser.add_argument("--append", action="store_true", help="Keep existing sites in collection.json and prepend new --images analyses.")
    parser.add_argument("--force", action="store_true", help="Overwrite existing cached renders/analyses.")
    args = parser.parse_args()

    if not CATALOG_PATH.exists():
        raise FileNotFoundError(f"Catalog missing at {CATALOG_PATH}. Run scripts/download_catalog.py first.")
    catalog = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))

    use_live = args.live or (bool(args.images) and bool(os.environ.get("GEMINI_API_KEY")))
    use_nano = use_live and not args.no_nano_banana
    use_tech_drawings = (args.technical_drawings or use_live) and not args.no_nano_banana
    if (use_live or use_tech_drawings) and not os.environ.get("GEMINI_API_KEY"):
        raise EnvironmentError("GEMINI_API_KEY must be set in environment or .env when using --live or --technical-drawings.")

    # Cache loaded transcripts in memory per run
    transcript_memo: dict[str, TranscriptRequirements] = {}

    def _get_transcript(path_str: str | None) -> TranscriptRequirements | None:
        if not path_str:
            return None
        tp = Path(path_str)
        if not tp.is_absolute():
            if (MOCK_TRANSCRIPTS_DIR / tp).exists():
                tp = MOCK_TRANSCRIPTS_DIR / tp
            elif (TRANSCRIPTS_DIR / tp).exists():
                tp = TRANSCRIPTS_DIR / tp
            else:
                tp = Path(path_str).resolve()
        key = str(tp.resolve())
        if key not in transcript_memo:
            print(f"[TRANSCRIPT] Loading/extracting requirements from {tp.name}...")
            transcript_memo[key] = extract_transcript_requirements(
                tp, cache_dir=TRANSCRIPT_CACHE_DIR, force=(args.force and use_live)
            )
        return transcript_memo[key]

    records: list[dict[str, Any]] = []

    if args.images:
        t_reqs = _get_transcript(args.transcript)
        for img_str in args.images:
            rec = analyze_new_field_photo(
                Path(img_str),
                catalog,
                transcript_reqs=t_reqs,
                live_nano_banana=use_nano,
                live_technical_drawings=use_tech_drawings,
                enable_visual_critic=not args.no_visual_critic,
                force_render=args.force,
                locale=args.locale,
            )
            records.append(rec)
            if args.append:
                upsert_collection_record(rec, catalog, prepend=True)
        if args.append:
            print(f"\n[DONE] Prepended {len(records)} new field photo(s) into {OUT_DIR / 'index.html'}")
            return
    else:
        # Default / --demo mode
        for demo_scene in get_demo_scenes():
            src_img = IMAGES_DIR / demo_scene.image_filename
            if not src_img.exists():
                alt_img = ORIGINALS_DIR / f"{demo_scene.site_id}{Path(demo_scene.image_filename).suffix.lower()}"
                if alt_img.exists():
                    src_img = alt_img
            cached_analysis = ANALYSES_DIR / f"{demo_scene.site_id}.json"

            overlay_critic_rep = None
            if use_live and not args.skip_vision:
                if args.no_visual_critic:
                    print(f"[GEMINI] Live-analyzing {src_img.name} with {ANALYSIS_MODEL}...")
                    scene = analyze_image_with_gemini(src_img, demo_scene.site_id)
                else:
                    print(f"[GEMINI] Live Detect + Pass-2 Visual Critic for {src_img.name}...")
                    scene, overlay_critic_rep = run_detect_and_verify_loop(
                        src_img, demo_scene.site_id, catalog, analyze_fn=analyze_image_with_gemini
                    )
            elif cached_analysis.exists() and not args.force:
                scene = SceneAnalysis.model_validate(
                    json.loads(cached_analysis.read_text(encoding="utf-8"))["scene"]
                )
            else:
                scene = demo_scene

            t_path = args.transcript if args.transcript is not None else DEMO_TRANSCRIPT_MAP.get(scene.site_id)
            t_reqs = _get_transcript(t_path) if (t_path and (use_live or (TRANSCRIPT_CACHE_DIR / f"{Path(t_path).stem}_requirements.json").exists())) else None

            records.append(
                process_scene(
                    scene,
                    src_img,
                    catalog,
                    transcript_reqs=t_reqs,
                    live_nano_banana=use_live,
                    live_technical_drawings=use_tech_drawings,
                    enable_visual_critic=not args.no_visual_critic,
                    overlay_critic_report=overlay_critic_rep,
                    force_render=args.force,
                    locale=args.locale,
                )
            )

    # Build collection index JSON & interactive HTML dashboard
    collection_path = OUT_DIR / "collection.json"
    collection_path.write_text(json.dumps(records, indent=2, ensure_ascii=False), encoding="utf-8")
    html_path = build_html_report(records, catalog, OUT_DIR / "index.html")
    print(f"\n[DONE] Collection saved to {collection_path}")
    print(f"[DONE] Interactive Dashboard ready at {html_path}")


if __name__ == "__main__":
    main()
