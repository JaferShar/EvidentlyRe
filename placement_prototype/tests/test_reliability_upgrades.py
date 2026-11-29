"""
Comprehensive unit & integration tests for the 3 reliability upgrades:
  1. Quick deterministic fixes: Photo Adequacy Gate, mount-type compatibility,
     decoupled small-room CAD scaling, outer label gutters & overlap retry.
  2. Perspective polygons + pure-NumPy 2D homography & Photo<->CAD locking.
  3. Pass-2 visual critic loop (overlay verification/correction + render verification).
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = ROOT / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from blueprint_svg import _find_label_overlaps, render_blueprint_from_scene_spec  # noqa: E402
from demo_scenes import get_demo_scenes  # noqa: E402
from feasibility_engine import evaluate_site  # noqa: E402
from homography import (  # noqa: E402
    cad_rect_to_photo_polygon,
    canonicalize_quad,
    compute_homography,
    get_plane_homographies,
    normalize_live_scene,
    project_points,
    sync_scene_with_homography,
    validate_quad,
)
from photo_overlay import generate_photo_overlay  # noqa: E402
import run_pipeline as rp  # noqa: E402
from scene_spec import build_scene_spec_from_analysis  # noqa: E402
from schemas import (  # noqa: E402
    CameraPose2D,
    CandidateZone,
    Obstacle,
    PhotoBox,
    Point2D,
    SceneAnalysis,
    WallSegment,
)
from serve_dashboard import _decode_uploaded_image  # noqa: E402
from visual_critic import (  # noqa: E402
    CriticCheckItem,
    ObstaclePhotoCorrection,
    OverlayCorrection,
    OverlayCriticReport,
    RenderCriticReport,
    apply_overlay_correction,
    render_and_verify_placement,
    run_detect_and_verify_loop,
    verify_overlay_with_critic,
    verify_placement_render_with_critic,
)


@pytest.fixture(scope="module")
def catalog() -> dict:
    return json.loads((ROOT / "data" / "catalog.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def demo_scenes_map() -> dict[str, SceneAnalysis]:
    return {s.site_id: s for s in get_demo_scenes()}


def _make_wide_inverter_wall_scene(*, supports_floor_mount: bool | None = None) -> SceneAnalysis:
    return SceneAnalysis(
        site_id="test_wide_inverter_wall",
        image_filename="wide_wall.jpg",
        title="Wide Utility Wall Beside Meter Cabinet",
        photo_adequacy="sufficient",
        scene_category="indoor_technical_room",
        target_unit_role="pv_inverter",
        summary="Wide view showing meter cabinet on left and 1.35 m clear masonry wall on right.",
        area_width_m=3.6,
        area_depth_m=2.8,
        ceiling_height_m=2.30,
        camera_pose_2d=CameraPose2D(x_m=1.8, y_m=2.6, look_at_x_m=1.8, look_at_y_m=0.2),
        walls=[
            WallSegment(label="Back Wall", x1_m=0.0, y1_m=0.0, x2_m=3.6, y2_m=0.0, wall_type="interior"),
        ],
        obstacles=[
            Obstacle(label="Meter Cabinet", obstacle_type="meter_cabinet", x_m=0.35, y_m=0.0, width_m=0.80, depth_m=0.24),
        ],
        candidate_zones=[
            CandidateZone(
                label="Clear Masonry Wall",
                x_m=1.40,
                y_m=0.0,
                width_m=1.35,
                depth_m=1.20,
                surface_type="masonry_wall",
                unit_facing_deg=90,
                supports_floor_mount=supports_floor_mount,
                photo_placement_description="Wall-mounted on the plastered wall to the right of the meter cabinet.",
            )
        ],
    )


# ---------------------------------------------------------------------------
# 1. Photo Adequacy Gate & Mount-Type Compatibility
# ---------------------------------------------------------------------------


def test_photo_adequacy_gate_short_circuits_closeup(catalog: dict, demo_scenes_map: dict[str, SceneAnalysis]) -> None:
    scene = demo_scenes_map["basement_pv_inverter_wall"]
    assert scene.photo_adequacy == "insufficient_framing"

    res = evaluate_site(scene, catalog)
    assert res["verdict"] == "needs_wider_photo"
    assert res["selection_mode"] == "needs_wider_photo"
    assert res["primary_recommendation"] is None
    assert res["recommended_models"] == []
    assert any(c["rule"] == "Photo Adequacy & Framing" and c["status"] == "fail" for c in res["checks"])
    assert any("Insufficient photo framing" in f["title"] for f in res["copilot_flags"])

    spec = build_scene_spec_from_analysis(scene, res, locale="en")
    assert spec.verdict == "NEEDS_WIDER_PHOTO"
    svg, issues = render_blueprint_from_scene_spec(spec)
    assert "NEEDS WIDER PHOTO" in svg
    assert "INSUFFICIENT FRAMING" in svg
    assert not [i for i in issues if "overlap" in i.lower()]


def test_photo_adequacy_partial_verify_adds_warning(catalog: dict) -> None:
    scene = _make_wide_inverter_wall_scene().model_copy(
        update={
            "photo_adequacy": "partial_verify",
            "missing_context": ["Right wall corner cropped — verify clear width on site"],
        }
    )
    res = evaluate_site(scene, catalog)
    assert res["verdict"] == "possible_with_prep"
    assert any(c["rule"] == "Photo Adequacy & Framing" and c["status"] == "warn" for c in res["checks"])
    assert any("Partial photo framing" in f["title"] for f in res["copilot_flags"])


def test_mount_type_rejects_floor_inverter_on_wall_only_zone(catalog: dict) -> None:
    wall_only_scene = _make_wide_inverter_wall_scene(supports_floor_mount=None)
    res = evaluate_site(wall_only_scene, catalog)

    vx3 = next(m for m in res["recommended_models"] if "vitocharge" in m["model_id"])
    assert vx3["mount_type"] == "floor"
    assert vx3["fit_status"] == "not_possible"
    assert any(c["rule"] == "Mounting Surface Compatibility" and c["status"] == "fail" for c in vx3["checks"])

    assert res["primary_recommendation"] is not None
    assert res["primary_recommendation"]["mount_type"] == "wall"

    # When floor space underneath IS explicitly verified, floor-standing VX3 becomes eligible
    floor_verified_scene = _make_wide_inverter_wall_scene(supports_floor_mount=True)
    res_floor = evaluate_site(floor_verified_scene, catalog)
    vx3_ok = next(m for m in res_floor["recommended_models"] if "vitocharge" in m["model_id"])
    assert vx3_ok["fit_status"] in ("possible", "possible_with_prep")


# ---------------------------------------------------------------------------
# 2. Small-Room CAD Scaling & Zero Label Overlaps
# ---------------------------------------------------------------------------


def test_small_room_decouples_plan_scale_from_elevation(catalog: dict) -> None:
    scene = _make_wide_inverter_wall_scene()
    feas = evaluate_site(scene, catalog)
    spec = build_scene_spec_from_analysis(scene, feas, locale="en")

    # Plan must NOT be crushed to 288 px wide by the 185 px elevation box
    plan_w_px = spec.room.width_m * spec.px_per_m
    assert plan_w_px >= 550.0, f"Compact room plan too narrow: {plan_w_px} px"
    assert spec.elevation_px_per_m is not None
    assert spec.elevation_px_per_m < spec.px_per_m

    svg, issues = render_blueprint_from_scene_spec(spec)
    assert "ELEVATION (" in svg
    assert not [i for i in issues if "overlap" in i.lower()]


def test_all_demo_scenes_render_zero_label_overlaps_en_and_de(
    catalog: dict, demo_scenes_map: dict[str, SceneAnalysis]
) -> None:
    for site_id, raw_scene in demo_scenes_map.items():
        scene = sync_scene_with_homography(raw_scene)
        feas = evaluate_site(scene, catalog)
        for loc in ("en", "de"):
            spec = build_scene_spec_from_analysis(scene, feas, locale=loc)
            svg, issues = render_blueprint_from_scene_spec(spec)
            overlaps = [i for i in issues if "overlap" in i.lower() or "proximity" in i.lower()]
            assert not overlaps, f"{site_id} ({loc}) had label overlaps: {overlaps}"
            if scene.target_unit_role == "roof_pv":
                assert 'data-id="roof-ridge-margin"' in svg
                assert 'data-id="roof-eave-margin"' in svg


# ---------------------------------------------------------------------------
# 3. Pure-NumPy 2D Homography & Perspective Overlays
# ---------------------------------------------------------------------------


def test_homography_validation_and_exact_round_trip() -> None:
    valid = [(0.319, 0.098), (0.701, 0.223), (0.873, 0.468), (0.422, 0.402)]
    cad = [(0.0, 0.0), (10.8, 0.0), (10.8, 6.2), (0.0, 6.2)]
    assert validate_quad(valid)
    # Self-intersecting bowtie & collinear quads must be rejected
    assert not validate_quad([(0.1, 0.1), (0.9, 0.9), (0.1, 0.9), (0.9, 0.1)])
    assert not validate_quad([(0.1, 0.1), (0.2, 0.2), (0.3, 0.3), (0.4, 0.4)])

    H_p2c = compute_homography(valid, cad)
    H_c2p = compute_homography(cad, valid)
    assert H_p2c is not None and H_c2p is not None

    test_pts = [(0.55, 0.28), (0.64, 0.35), (0.71, 0.37)]
    round_trip = project_points(H_c2p, project_points(H_p2c, test_pts))
    for (x0, y0), (x1, y1) in zip(test_pts, round_trip):
        assert abs(x0 - x1) < 1e-6 and abs(y0 - y1) < 1e-6


def test_sync_scene_with_homography_locks_roof_obstacles_and_overlay(
    catalog: dict, demo_scenes_map: dict[str, SceneAnalysis], tmp_path: Path
) -> None:
    roof = demo_scenes_map["pitched_roof_solar"]
    assert get_plane_homographies(roof) is not None

    synced = sync_scene_with_homography(roof)
    left_sky = next(o for o in synced.obstacles if o.label == "Left Skylight")
    right_sky = next(o for o in synced.obstacles if o.label == "Right Skylight")
    chimney = next(o for o in synced.obstacles if o.label == "Brick Chimney")

    # Skylights sit on the right side of the roof slope in matching horizontal row
    assert right_sky.x_m > left_sky.x_m > 4.2
    assert abs(left_sky.y_m - right_sky.y_m) < 0.25
    # Chimney sits near the ridge (small y_m)
    assert chimney.y_m < 1.2

    feas = evaluate_site(synced, catalog)
    assert feas["primary_recommendation"] is not None
    assert feas["primary_recommendation"]["module_count"] >= 8

    # Overlay renders perspective PV modules + individual cutouts cleanly
    src_img = ROOT / "output" / "originals" / "pitched_roof_solar.jpeg"
    if src_img.exists():
        ov_path = tmp_path / "roof_overlay.jpg"
        generate_photo_overlay(src_img, synced, feas, ov_path)
        assert ov_path.exists() and ov_path.stat().st_size > 20_000


def test_photobox_auto_syncs_bbox_from_polygon() -> None:
    pb = PhotoBox(
        label="Oblique Plane",
        kind="target_placement",
        polygon=[
            Point2D(x=0.30, y=0.10),
            Point2D(x=0.70, y=0.20),
            Point2D(x=0.85, y=0.45),
            Point2D(x=0.40, y=0.40),
        ],
    )
    assert abs(pb.x - 0.30) < 1e-6
    assert abs(pb.y - 0.10) < 1e-6
    assert abs(pb.w - 0.55) < 1e-6
    assert abs(pb.h - 0.35) < 1e-6


# ---------------------------------------------------------------------------
# 4. Pass-2 Visual Critic Loop
# ---------------------------------------------------------------------------


def test_visual_critic_detect_and_verify_corrects_and_syncs(
    catalog: dict, demo_scenes_map: dict[str, SceneAnalysis], tmp_path: Path
) -> None:
    roof = demo_scenes_map["pitched_roof_solar"].model_copy(deep=True)
    # Start with no plane_quad and wrong centered skylight coords
    roof.plane_quad = []
    roof.obstacles[0].x_m = 2.0
    roof.obstacles[0].photo_polygon = []

    src_img = ROOT / "output" / "originals" / "pitched_roof_solar.jpeg"
    calls = {"n": 0}

    def fake_critic(_orig: Path, _ov: Path, _sc: SceneAnalysis) -> OverlayCriticReport:
        calls["n"] += 1
        if calls["n"] == 1:
            return OverlayCriticReport(
                status="needs_user_adjustment",
                passed=False,
                confidence="low",
                checks=[CriticCheckItem(check_id="zone_within_surface", passed=False, detail="Axis box bleeds into sky")],
                issues=["Axis-aligned box spills into sky"],
                correction=OverlayCorrection(
                    plane_quad=[
                        Point2D(x=0.319, y=0.098),
                        Point2D(x=0.701, y=0.223),
                        Point2D(x=0.873, y=0.468),
                        Point2D(x=0.422, y=0.402),
                    ],
                    obstacle_polygons=[
                        ObstaclePhotoCorrection(
                            label="Left Skylight",
                            photo_polygon=[
                                Point2D(x=0.600, y=0.313),
                                Point2D(x=0.640, y=0.324),
                                Point2D(x=0.659, y=0.371),
                                Point2D(x=0.620, y=0.362),
                            ],
                        )
                    ],
                ),
            )
        return OverlayCriticReport(status="pass", passed=True, confidence="high")

    final_scene, report = run_detect_and_verify_loop(
        src_img,
        "pitched_roof_solar",
        catalog,
        analyze_fn=lambda _p, _s: roof,
        critic_fn=fake_critic,
        work_dir=tmp_path,
    )
    assert report.status == "corrected"
    assert report.passed is True
    assert report.retries_used == 1
    assert len(final_scene.plane_quad) == 4
    assert final_scene.obstacles[0].x_m > 4.2


def test_visual_critic_downgrades_confidence_when_retries_exhausted(
    catalog: dict, demo_scenes_map: dict[str, SceneAnalysis], tmp_path: Path
) -> None:
    roof = demo_scenes_map["pitched_roof_solar"]
    src_img = ROOT / "output" / "originals" / "pitched_roof_solar.jpeg"

    def always_fail(_orig: Path, _ov: Path, _sc: SceneAnalysis) -> OverlayCriticReport:
        return OverlayCriticReport(
            status="needs_user_adjustment",
            passed=False,
            issues=["Could not verify ridge edge due to tree occlusion"],
        )

    final_scene, report = run_detect_and_verify_loop(
        src_img,
        "pitched_roof_solar",
        catalog,
        analyze_fn=lambda _p, _s: roof,
        critic_fn=always_fail,
        max_retries=2,
        work_dir=tmp_path,
    )
    assert report.status == "needs_user_adjustment"
    assert report.passed is False
    assert final_scene.measurement_confidence == "low"
    assert final_scene.photo_adequacy == "partial_verify"


def test_verify_overlay_and_render_with_mock_gemini_client(
    catalog: dict, demo_scenes_map: dict[str, SceneAnalysis], tmp_path: Path
) -> None:
    roof = sync_scene_with_homography(demo_scenes_map["pitched_roof_solar"])
    feas = evaluate_site(roof, catalog)
    src_img = ROOT / "output" / "originals" / "pitched_roof_solar.jpeg"
    ov_img = tmp_path / "ov.jpg"
    generate_photo_overlay(src_img, roof, feas, ov_img)

    # Mock client returning valid OverlayCriticReport JSON
    ov_resp = OverlayCriticReport(
        status="pass",
        passed=True,
        confidence="high",
        checks=[CriticCheckItem(check_id="zone_within_surface", passed=True, detail="Stays strictly on tiles")],
    )
    mock_client_ov = SimpleNamespace(
        interactions=SimpleNamespace(create=lambda **_kw: SimpleNamespace(output_text=ov_resp.model_dump_json()))
    )
    res_ov = verify_overlay_with_critic(src_img, ov_img, roof, client=mock_client_ov)
    assert res_ov.passed and res_ov.status == "pass"

    # Mock client returning failing RenderCriticReport with retry guidance
    rend_resp = RenderCriticReport(
        status="fail",
        passed=False,
        checks=[CriticCheckItem(check_id="obstacles_preserved", passed=False, detail="Panel overlaps right skylight")],
        issues=["One panel partially covered right skylight"],
        retry_guidance="Leave 400 mm clear dark tiles around the right skylight.",
    )
    mock_client_rend = SimpleNamespace(
        interactions=SimpleNamespace(create=lambda **_kw: SimpleNamespace(output_text=rend_resp.model_dump_json()))
    )
    res_rend = verify_placement_render_with_critic(
        src_img, ov_img, ov_img, roof, feas["primary_recommendation"], client=mock_client_rend
    )
    assert not res_rend.passed
    assert "400 mm" in res_rend.retry_guidance


# ---------------------------------------------------------------------------
# 5. Live Field-Photo Hardening (New Field Photos Treated Identically)
# ---------------------------------------------------------------------------


def test_canonicalize_quad_handles_all_rotations_and_reversals() -> None:
    expected = [(0.319, 0.098), (0.701, 0.223), (0.873, 0.468), (0.422, 0.402)]
    for k in range(4):
        rot = expected[k:] + expected[:k]
        rev = list(reversed(rot))
        assert canonicalize_quad(rot) == expected
        assert canonicalize_quad(rev) == expected


def test_normalize_live_scene_guards_closeup_and_promotes_target_polygon() -> None:
    # A. Close-up cabinet occupying >45% of photo overlapping target_placement -> insufficient_framing
    bad_closeup = SceneAnalysis(
        site_id="new_field_closeup",
        image_filename="field_cabinet.jpg",
        title="New Field Meter Cabinet",
        photo_adequacy="sufficient",
        scene_category="indoor_technical_room",
        target_unit_role="pv_inverter",
        summary="Tight cabinet close-up",
        area_width_m=3.2,
        area_depth_m=2.5,
        camera_pose_2d=CameraPose2D(x_m=1.6, y_m=2.3, look_at_x_m=1.6, look_at_y_m=0.1),
        candidate_zones=[
            CandidateZone(
                label="Wall",
                x_m=1.0,
                y_m=0.0,
                width_m=1.2,
                depth_m=1.0,
                surface_type="masonry_wall",
                photo_placement_description="Wall beside cabinet",
            )
        ],
        photo_boxes=[
            PhotoBox(label="Meter Cabinet", kind="blocker", x=0.10, y=0.12, w=0.72, h=0.75),
            PhotoBox(label="Target Inverter", kind="target_placement", x=0.42, y=0.24, w=0.34, h=0.38),
        ],
    )
    norm_bad = normalize_live_scene(bad_closeup)
    assert norm_bad.photo_adequacy == "insufficient_framing"
    assert norm_bad.candidate_zones == []
    assert all(b.kind != "target_placement" for b in norm_bad.photo_boxes)

    # B. New roof photo with counter-clockwise target_placement polygon and empty plane_quad -> promoted + canonicalized
    reversed_roof_poly = [
        Point2D(x=0.422, y=0.402),
        Point2D(x=0.873, y=0.468),
        Point2D(x=0.701, y=0.223),
        Point2D(x=0.319, y=0.098),
    ]
    raw_roof = SceneAnalysis(
        site_id="new_field_roof",
        image_filename="field_roof.jpg",
        title="New Field Pitched Roof",
        photo_adequacy="sufficient",
        scene_category="roof",
        target_unit_role="roof_pv",
        summary="Pitched roof",
        area_width_m=10.8,
        area_depth_m=6.2,
        camera_pose_2d=CameraPose2D(x_m=5.0, y_m=6.0, look_at_x_m=5.4, look_at_y_m=2.0),
        obstacles=[
            Obstacle(
                label="Skylight 1",
                obstacle_type="skylight",
                x_m=2.0,
                y_m=2.0,
                width_m=1.0,
                depth_m=1.0,
                photo_polygon=[
                    Point2D(x=0.600, y=0.313),
                    Point2D(x=0.640, y=0.324),
                    Point2D(x=0.659, y=0.371),
                    Point2D(x=0.620, y=0.362),
                ],
            )
        ],
        photo_boxes=[
            PhotoBox(label="Roof Plane", kind="target_placement", polygon=reversed_roof_poly),
        ],
    )
    norm_roof = normalize_live_scene(raw_roof)
    assert len(norm_roof.plane_quad) == 4
    assert (norm_roof.plane_quad[0].x, norm_roof.plane_quad[0].y) == (0.319, 0.098)
    assert norm_roof.obstacles[0].x_m > 4.2


def test_pass2_critic_receives_rasterized_cad_blueprint_and_render_retries(
    catalog: dict, demo_scenes_map: dict[str, SceneAnalysis], tmp_path: Path
) -> None:
    roof = demo_scenes_map["pitched_roof_solar"]
    src_img = ROOT / "output" / "originals" / "pitched_roof_solar.jpeg"
    received: dict[str, Path | None] = {"bp": None}

    def critic_with_bp(_orig: Path, _ov: Path, _sc: SceneAnalysis, *, blueprint_image: Path | None = None) -> OverlayCriticReport:
        received["bp"] = blueprint_image
        return OverlayCriticReport(status="pass", passed=True, confidence="high")

    _, rep = run_detect_and_verify_loop(
        src_img,
        "field_roof_bp_check",
        catalog,
        analyze_fn=lambda _p, _s: roof,
        critic_fn=critic_with_bp,
        work_dir=tmp_path,
    )
    assert rep.passed
    assert received["bp"] is not None and received["bp"].exists() and received["bp"].stat().st_size > 10_000

    # Shared render_and_verify_placement retries once with retry_guidance
    feas = evaluate_site(sync_scene_with_homography(roof), catalog)
    primary = feas["primary_recommendation"]
    render_calls: list[str] = []

    def fake_render(img: Path, ov: Path | None, sc: SceneAnalysis, pr: dict, out: Path, extra_guidance: str = "") -> Path:
        render_calls.append(extra_guidance)
        out.write_bytes(img.read_bytes())
        return out

    critic_calls = {"n": 0}

    def fake_render_critic(_orig: Path, _ov: Path | None, _rend: Path, _sc: SceneAnalysis, _pr: dict) -> RenderCriticReport:
        critic_calls["n"] += 1
        if critic_calls["n"] == 1:
            return RenderCriticReport(
                status="fail",
                passed=False,
                issues=["Panel clipped skylight"],
                retry_guidance="Keep 400 mm clear tiles around right skylight.",
            )
        return RenderCriticReport(status="pass", passed=True)

    out_rend, r_rep = render_and_verify_placement(
        original_image=src_img,
        overlay_image=None,
        scene=roof,
        primary=primary,
        out_path=tmp_path / "placed.jpg",
        render_fn=fake_render,
        critic_fn=fake_render_critic,
        enable_critic=True,
        max_retries=1,
    )
    assert out_rend.exists()
    assert r_rep is not None and r_rep.passed and r_rep.retries_used == 1
    assert render_calls == ["", "Keep 400 mm clear tiles around right skylight."]


def test_analyze_new_field_photo_end_to_end_and_upload_decoder(
    catalog: dict, demo_scenes_map: dict[str, SceneAnalysis], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import base64

    # Redirect pipeline output dirs to tmp_path so test never mutates repo output/
    monkeypatch.setattr(rp, "OUT_DIR", tmp_path)
    monkeypatch.setattr(rp, "ANALYSES_DIR", tmp_path / "analyses")
    monkeypatch.setattr(rp, "SCENES_DIR", tmp_path / "scenes")
    monkeypatch.setattr(rp, "OCR_DIR", tmp_path / "ocr")
    monkeypatch.setattr(rp, "CRITIC_DIR", tmp_path / "critic")
    monkeypatch.setattr(rp, "BLUEPRINTS_DIR", tmp_path / "blueprints")
    monkeypatch.setattr(rp, "DRAWINGS_DIR", tmp_path / "drawings")
    monkeypatch.setattr(rp, "RENDERS_DIR", tmp_path / "renders")
    monkeypatch.setattr(rp, "ORIGINALS_DIR", tmp_path / "originals")

    src_img = ROOT / "output" / "originals" / "pitched_roof_solar.jpeg"
    roof = demo_scenes_map["pitched_roof_solar"].model_copy(update={"site_id": "new_field_roof_01"})

    rec = rp.analyze_new_field_photo(
        src_img,
        catalog,
        site_id="new_field_roof_01",
        live_nano_banana=False,
        live_technical_drawings=False,
        enable_visual_critic=True,
        analyze_fn=lambda _p, _s: roof,
        critic_fn=lambda _o, _v, _s, **_kw: OverlayCriticReport(status="pass", passed=True, confidence="high"),
    )
    assert rec["scene_source"] == "live_gemini"
    assert rec["visual_critic"]["overlay"]["status"] == "pass"
    assert (tmp_path / rec["assets"]["overlay_image"]).exists()
    assert (tmp_path / rec["assets"]["blueprint_svg"]).exists()
    assert (tmp_path / "critic" / "new_field_roof_01_critic.json").exists()

    # Upload data-URL decoder check
    raw_b64 = base64.b64encode(b"fake-png-bytes").decode("ascii")
    decoded, ext = _decode_uploaded_image(f"data:image/png;base64,{raw_b64}", "photo.unknown")
    assert decoded == b"fake-png-bytes" and ext == ".png"

