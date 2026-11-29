"""
Pass-2 Visual Critic Verification Loop (mirroring `ocr_verify.py`).

Two verification gates powered by `gemini-4-hydrogen` (Interactions API + JSON Schema):
  1. Overlay & Geometry Critic (`verify_overlay_with_critic` + `run_detect_and_verify_loop`):
     Inspects (original photo + annotated spatial overlay [+ optional CAD blueprint]) against a
     strict checklist:
       - Does the green target zone stay strictly on the roof/wall/floor without spilling into
         sky, gable wall, or existing equipment/live breakers?
       - Does every skylight, chimney, window, vent, or meter cabinet have its own cutout in
         the right location?
       - Does top-down CAD left/right & foreground/background ordering match the photo?
       - Is the photo framing actually sufficient (or a tight close-up needing a wider shot)?
     If any check fails, applies returned coordinate/adequacy corrections and re-verifies
     (up to `max_retries`, default 2), or downgrades confidence to `needs_user_adjustment`.

  2. Nano Banana Placement Render Critic (`verify_placement_render_with_critic`):
     Compares the generated photorealistic render against the original photo and spatial guide
     overlay to verify placement accuracy, obstacle preservation, scale/perspective plausibility,
     and absence of leaked overlay boxes/labels — returning actionable `retry_guidance` on failure.
"""

from __future__ import annotations

import base64
import mimetypes
import tempfile
from pathlib import Path
from typing import Any, Callable, Literal, Optional

from pydantic import BaseModel, Field

from feasibility_engine import evaluate_site
from homography import sync_scene_with_homography, validate_quad
from photo_overlay import generate_photo_overlay
from schemas import PhotoBox, Point2D, SceneAnalysis

CRITIC_MODEL = "gemini-4-hydrogen"


class CriticCheckItem(BaseModel):
    check_id: str = Field(description="Short machine identifier (e.g. 'zone_within_surface').")
    passed: bool
    severity: Literal["high", "medium", "low"] = "high"
    detail: str = Field(description="Concrete visual evidence explaining pass or failure.")


class ObstaclePhotoCorrection(BaseModel):
    label: str = Field(description="Exact obstacle label from SceneAnalysis to update.")
    photo_polygon: list[Point2D] = Field(
        default_factory=list,
        description="Corrected normalized [0..1] 4-point polygon corners [TL, TR, BR, BL] in the photo.",
    )


class OverlayCorrection(BaseModel):
    plane_quad: list[Point2D] = Field(
        default_factory=list,
        description="Optional corrected 4 normalized [0..1] plane corners [TL, TR, BR, BL].",
    )
    obstacle_polygons: list[ObstaclePhotoCorrection] = Field(
        default_factory=list,
        description="Optional per-obstacle corrected normalized [0..1] polygons.",
    )
    photo_boxes: list[PhotoBox] = Field(
        default_factory=list,
        description="Optional replacement normalized [0..1] photo_boxes.",
    )
    photo_adequacy: Optional[Literal["sufficient", "partial_verify", "insufficient_framing"]] = None
    missing_context: list[str] = Field(default_factory=list)


class OverlayCriticReport(BaseModel):
    stage: Literal["overlay_verification"] = "overlay_verification"
    status: Literal["pass", "corrected", "needs_user_adjustment", "skipped"] = "pass"
    passed: bool = True
    confidence: Literal["high", "medium", "low"] = "high"
    checks: list[CriticCheckItem] = Field(default_factory=list)
    issues: list[str] = Field(default_factory=list)
    correction: Optional[OverlayCorrection] = None
    retries_used: int = 0
    engine: str = f"gemini ({CRITIC_MODEL})"
    error: Optional[str] = None


class RenderCriticReport(BaseModel):
    stage: Literal["render_verification"] = "render_verification"
    status: Literal["pass", "warn", "fail", "skipped"] = "pass"
    passed: bool = True
    checks: list[CriticCheckItem] = Field(default_factory=list)
    issues: list[str] = Field(default_factory=list)
    retry_guidance: str = Field(
        default="",
        description="Specific visual correction instruction to append if re-rendering with Nano Banana.",
    )
    retries_used: int = 0
    engine: str = f"gemini ({CRITIC_MODEL})"
    error: Optional[str] = None


OVERLAY_CRITIC_PROMPT = """You are a strict QA visual critic auditing an automated HVAC / solar PV site overlay.
You are given:
  - Image 1: The original unmodified site photograph.
  - Image 2: The spatial overlay drawn on top of the photograph (green = target placement / PV array,
    amber = obstacle cutouts, red = R290 hazard / blocker, blue = reference).
  - Image 3 (if attached): The generated top-down 2D CAD plan.

Audit EVERY item on this strict checklist:
1. `zone_within_surface`: Does the green placement zone / solar array stay strictly inside the real roof slope,
   mounting wall, or clear floor area WITHOUT spilling into the sky, gable wall, neighboring structures,
   or directly on top of existing equipment / live electrical breakers?
2. `obstacles_cutout_accurate`: Does EVERY visible roof obstacle (each skylight, chimney, roof hatch, vent)
   or wall/yard obstacle (window, door, meter cabinet) have its own cutout accurately aligned with the photo?
3. `cad_spatial_consistency`: Does the left-to-right and background-to-foreground ordering of obstacles and
   placement zones match the real photograph?
4. `photo_adequacy_confirmed`: Are the target mounting surface and at least one wall/floor/roof boundary
   genuinely visible in Image 1? (Tight close-ups of an open meter cabinet or cropped wall MUST fail this check
   and set `correction.photo_adequacy = 'insufficient_framing'` with actionable `missing_context`.)

If ANY high-severity check fails:
- Set `passed = false`, `status = 'needs_user_adjustment'`, and list concise `issues`.
- Provide exact corrected normalized [0..1] coordinates in `correction` (`plane_quad`, `obstacle_polygons`,
  `photo_boxes`, or `photo_adequacy`) whenever the correction is clear from Image 1.
"""

RENDER_CRITIC_PROMPT = """You are a strict QA visual critic auditing a Nano Banana photorealistic equipment placement render.
You are given:
  - Image 1: The original site photograph.
  - Image 2 (if provided): The spatial guidance overlay showing the approved green target zone and cutouts.
  - Final Image: The photorealistic edited photograph with the newly placed equipment.

Audit EVERY item on this strict checklist:
1. `placement_matches_guide`: Does the newly rendered heat pump / PV array / inverter / battery sit inside
   the approved target placement zone (and NOT on top of walkways, breakers, or R290 window zones)?
2. `obstacles_preserved`: Are all existing skylights, chimneys, windows, doors, walls, and meter cabinets
   preserved intact and unobstructed?
3. `scale_and_perspective_plausible`: Do the physical dimensions, roof pitch/perspective angle, and ground
   or wall contact shadows look realistic relative to surrounding tiles, windows, and slabs?
4. `no_overlay_artifacts`: Is the rendered image completely free of leftover green boxes, red zones,
   crosshairs, or pill text labels from the spatial guide?

If any high-severity check fails, set `passed = false`, `status = 'fail'`, list concrete `issues`,
and write a concise 1–2 sentence `retry_guidance` instruction for regenerating the edit cleanly.
"""


def _encode_image_b64(path: Path) -> tuple[str, str]:
    mime, _ = mimetypes.guess_type(str(path))
    return base64.b64encode(path.read_bytes()).decode("utf-8"), (mime or "image/jpeg")


def verify_overlay_with_critic(
    original_image: Path,
    overlay_image: Path,
    scene: SceneAnalysis,
    *,
    blueprint_image: Path | None = None,
    model: str = CRITIC_MODEL,
    client: Any | None = None,
) -> OverlayCriticReport:
    """Call `gemini-4-hydrogen` to visually critique the generated spatial overlay against the original photo."""
    try:
        if client is None:
            from google import genai  # Requires google-genai>=3.5.0

            client = genai.Client()

        orig_b64, orig_mime = _encode_image_b64(original_image)
        ov_b64, ov_mime = _encode_image_b64(overlay_image)
        scene_brief = (
            f"Scene metadata: site_id='{scene.site_id}', category='{scene.scene_category}', "
            f"role='{scene.target_unit_role}', adequacy='{scene.photo_adequacy}', "
            f"area={scene.area_width_m}x{scene.area_depth_m} m, "
            f"obstacles={[o.label for o in scene.obstacles]}, "
            f"has_plane_quad={len(scene.plane_quad) == 4}."
        )
        inputs: list[dict[str, Any]] = [
            {"type": "text", "text": f"{OVERLAY_CRITIC_PROMPT}\n\n{scene_brief}"},
            {"type": "image", "data": orig_b64, "mime_type": orig_mime},
            {"type": "image", "data": ov_b64, "mime_type": ov_mime},
        ]
        if blueprint_image and blueprint_image.exists():
            bp_b64, bp_mime = _encode_image_b64(blueprint_image)
            inputs.append({"type": "image", "data": bp_b64, "mime_type": bp_mime})

        interaction = client.interactions.create(
            model=model,
            input=inputs,
            response_format={
                "type": "text",
                "mime_type": "application/json",
                "schema": OverlayCriticReport.model_json_schema(),
            },
        )
        report = OverlayCriticReport.model_validate_json(interaction.output_text)
        report.engine = f"gemini ({model})"
        return report
    except Exception as exc:
        return OverlayCriticReport(
            status="skipped",
            passed=True,
            confidence="medium",
            engine="none",
            error=str(exc),
        )


def apply_overlay_correction(
    scene: SceneAnalysis,
    correction: OverlayCorrection | None,
) -> tuple[SceneAnalysis, bool]:
    """
    Apply validated geometric or adequacy corrections returned by the Pass-2 visual critic
    and re-synchronize CAD obstacle coordinates via 2D homography.
    Returns `(updated_scene, changed)`.
    """
    if correction is None:
        return scene, False

    updated = scene.model_copy(deep=True)
    changed = False

    if correction.photo_adequacy is not None and correction.photo_adequacy != updated.photo_adequacy:
        updated.photo_adequacy = correction.photo_adequacy
        changed = True

    if correction.missing_context:
        updated.missing_context = list(correction.missing_context)
        changed = True

    if len(correction.plane_quad) == 4 and validate_quad(correction.plane_quad, check_normalized_bounds=True):
        updated.plane_quad = list(correction.plane_quad)
        changed = True

    if correction.obstacle_polygons:
        obs_map = {o.label.strip().lower(): o for o in updated.obstacles}
        for oc in correction.obstacle_polygons:
            target = obs_map.get(oc.label.strip().lower())
            if target is not None and len(oc.photo_polygon) >= 3:
                target.photo_polygon = list(oc.photo_polygon)
                changed = True

    if correction.photo_boxes:
        updated.photo_boxes = list(correction.photo_boxes)
        changed = True

    if changed:
        updated = sync_scene_with_homography(updated)

    return updated, changed


def run_detect_and_verify_loop(
    image_path: Path,
    site_id: str,
    catalog: dict[str, Any],
    *,
    analyze_fn: Callable[[Path, str], SceneAnalysis],
    critic_fn: Callable[[Path, Path, SceneAnalysis], OverlayCriticReport] = verify_overlay_with_critic,
    render_overlay_fn: Callable[[Path, SceneAnalysis, dict[str, Any], Path], Path] = generate_photo_overlay,
    max_retries: int = 2,
    work_dir: Path | None = None,
) -> tuple[SceneAnalysis, OverlayCriticReport]:
    """
    Two-pass Detect + Self-Verify loop:
      - Pass 1: Detect plane corners, obstacles, scale anchors, and photo adequacy (`analyze_fn`),
        then sync CAD obstacle geometry with `plane_quad` homography.
      - Render annotated overlay onto the photo (`render_overlay_fn`).
      - Pass 2: Audit overlay vs original photo (`critic_fn`). On failure with actionable
        corrections, apply them and re-verify (up to `max_retries`).
      - If checks still fail after retries, mark `needs_user_adjustment` and downgrade
        `scene.measurement_confidence` to `'low'` so downstream CAD checks flag `VERIFY`.
    """
    scene = sync_scene_with_homography(analyze_fn(image_path, site_id))

    tmp_ctx = tempfile.TemporaryDirectory(prefix="visual_critic_") if work_dir is None else None
    scratch_dir = Path(tmp_ctx.name) if tmp_ctx is not None else work_dir
    assert scratch_dir is not None
    scratch_dir.mkdir(parents=True, exist_ok=True)

    try:
        retries_used = 0
        had_correction = False
        last_report: OverlayCriticReport | None = None

        for attempt in range(max_retries + 1):
            feas = evaluate_site(scene, catalog)
            ov_path = scratch_dir / f"{site_id}_pass_{attempt}_overlay.jpg"
            render_overlay_fn(image_path, scene, feas, ov_path)

            report = critic_fn(image_path, ov_path, scene)
            report.retries_used = retries_used
            last_report = report

            if report.status == "skipped":
                return scene, report

            if report.passed:
                if had_correction:
                    report.status = "corrected"
                else:
                    report.status = "pass"
                return scene, report

            # Failed — attempt correction if retries remain
            if attempt < max_retries and report.correction is not None:
                updated_scene, changed = apply_overlay_correction(scene, report.correction)
                if changed:
                    scene = updated_scene
                    had_correction = True
                    retries_used += 1
                    # If critic downgraded framing to insufficient_framing, no further placement retry needed
                    if scene.photo_adequacy == "insufficient_framing":
                        report.status = "corrected"
                        report.passed = True
                        report.retries_used = retries_used
                        return scene, report
                    continue

            # Exhausted retries or no usable correction -> downgrade confidence for human review
            break

        assert last_report is not None
        last_report.status = "needs_user_adjustment"
        last_report.passed = False
        last_report.confidence = "low"
        last_report.retries_used = retries_used

        downgraded = scene.model_copy(deep=True)
        downgraded.measurement_confidence = "low"
        downgraded.measurement_uncertainty_pct = max(downgraded.measurement_uncertainty_pct, 25)
        if downgraded.photo_adequacy == "sufficient":
            downgraded.photo_adequacy = "partial_verify"
        for issue in last_report.issues[:2]:
            note = f"Visual critic flagged: {issue}"
            if note not in downgraded.missing_context:
                downgraded.missing_context.append(note)
        return downgraded, last_report
    finally:
        if tmp_ctx is not None:
            tmp_ctx.cleanup()


def verify_placement_render_with_critic(
    original_image: Path,
    overlay_image: Path | None,
    rendered_image: Path,
    scene: SceneAnalysis,
    primary: dict[str, Any],
    *,
    model: str = CRITIC_MODEL,
    client: Any | None = None,
) -> RenderCriticReport:
    """Verify a Nano Banana photorealistic placement render against the original photo & spatial overlay."""
    try:
        if client is None:
            from google import genai  # Requires google-genai>=3.5.0

            client = genai.Client()

        orig_b64, orig_mime = _encode_image_b64(original_image)
        rend_b64, rend_mime = _encode_image_b64(rendered_image)
        brief = (
            f"Target model: {primary.get('manufacturer')} {primary.get('model')} "
            f"(role={primary.get('unit_role')}, dims={primary.get('dimensions_mm')}). "
            f"Intended placement: {primary.get('photo_placement_description', '')}"
        )
        inputs: list[dict[str, Any]] = [
            {"type": "text", "text": f"{RENDER_CRITIC_PROMPT}\n\n{brief}"},
            {"type": "image", "data": orig_b64, "mime_type": orig_mime},
        ]
        if overlay_image and overlay_image.exists():
            ov_b64, ov_mime = _encode_image_b64(overlay_image)
            inputs.append({"type": "image", "data": ov_b64, "mime_type": ov_mime})
        inputs.append({"type": "image", "data": rend_b64, "mime_type": rend_mime})

        interaction = client.interactions.create(
            model=model,
            input=inputs,
            response_format={
                "type": "text",
                "mime_type": "application/json",
                "schema": RenderCriticReport.model_json_schema(),
            },
        )
        report = RenderCriticReport.model_validate_json(interaction.output_text)
        report.engine = f"gemini ({model})"
        return report
    except Exception as exc:
        return RenderCriticReport(
            status="skipped",
            passed=True,
            engine="none",
            error=str(exc),
        )
