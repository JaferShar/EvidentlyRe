"""
Step 1 — Single Source of Truth `scene.json` Schema, LLM Scene Extractor, and Deterministic Builder.

Responsibilities split cleanly:
  - The LLM (or offline deterministic builder from `SceneAnalysis` + catalog device) outputs ONLY
    a validated `DraughtsmanSceneSpec` (`scene.json`) containing metric geometry, tags, mounting,
    data sources, and uncertainties.
  - `blueprint_svg.py` consumes `scene.json` deterministically to validate and render the 1600×1000
    top-down installation plan + same-scale elevation + verdict + equipment schedule.
"""

from __future__ import annotations

import base64
import math
import mimetypes
from datetime import date
from pathlib import Path
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

from i18n import format_m, format_number, normalize_locale, t
from schemas import SceneAnalysis

CANVAS_WIDTH = 1600
CANVAS_HEIGHT = 1000
PLAN_X0 = 40
PLAN_X1 = 1180
PLAN_Y0 = 40
PLAN_Y1 = 960
PANEL_X0 = 1210
PANEL_X1 = 1580

CIRCLED_TAGS = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩", "⑪", "⑫", "⑬", "⑭", "⑮"]


class RoomSpec(BaseModel):
    site_id: str
    title: str
    unit_role: Literal["indoor", "outdoor", "roof_pv", "pv_inverter", "pv_battery", "none"]
    width_m: float = Field(gt=0)
    depth_m: float = Field(gt=0)
    ceiling_m: Optional[float] = Field(default=None)
    uncertainty_pct: int = Field(default=15, ge=0, le=50)
    ground_slope_deg: float = Field(default=0.0)
    neighbor_boundary_distance_m: Optional[float] = None


class SceneElement(BaseModel):
    """Single canonical geometric element in metres from inner top-left wall corner (0, 0)."""

    id: str
    tag: Optional[str] = None
    type: Literal[
        "device",
        "pad",
        "service_zone",
        "obstacle",
        "opening",
        "outlet",
        "pipe",
        "viewpoint",
        "wall",
        "hazard",
    ]
    shape: Literal["rect", "circle", "line", "point"]
    x_m: float = Field(description="Top-left X for rect, center X for circle/point, start X for line.")
    y_m: float = Field(description="Top-left Y for rect, center Y for circle/point, start Y for line.")
    x2_m: Optional[float] = None
    y2_m: Optional[float] = None
    w_m: Optional[float] = None
    d_m: Optional[float] = None
    diameter_m: Optional[float] = None
    h_m: Optional[float] = None
    elevation_base_m: float = 0.0
    mount: Literal["floor", "wall", "roof", "none"] = "floor"
    wall: Optional[Literal["top", "left", "right", "bottom"]] = None
    source: Literal["manufacturer", "estimated"] = "estimated"
    uncertainty_m: float = 0.0
    label: str
    label_key: Optional[str] = None
    real_color: Optional[str] = None
    unit_scope: Optional[Literal["indoor", "outdoor", "tank", "roof_pv", "pv_inverter", "pv_battery", "site"]] = None
    facing_deg: Optional[int] = None
    removable: bool = False
    meta: dict[str, Any] = Field(default_factory=dict)


class ScaleAnchorSpec(BaseModel):
    id: str
    name: str
    size_m: float
    rationale: str


class VerdictCheckSpec(BaseModel):
    id: str
    rule_key: str
    available_m: Optional[float] = None
    required_m: Optional[float] = None
    margin_m: Optional[float] = None
    uncertainty_m: float = 0.0
    status: Literal["OK", "VERIFY", "FAIL"]
    detail: str


class ScheduleRowSpec(BaseModel):
    id: str
    tag: str
    name: str
    dims_mm_text: str
    mount: Literal["floor", "wall", "roof", "none"]
    source: Literal["manufacturer", "estimated"]
    unit_scope: Literal["indoor", "outdoor", "tank", "roof_pv", "pv_inverter", "pv_battery", "site"]


class DeviceSpecRow(BaseModel):
    id: str
    metric_key: str
    unit_scope: Literal["indoor", "outdoor", "tank", "roof_pv", "pv_inverter", "pv_battery"]
    value_text: str
    source: Literal["manufacturer", "estimated"] = "manufacturer"


class DraughtsmanSceneSpec(BaseModel):
    """Step 1 single source of truth (`scene.json`) consumed deterministically by `blueprint_svg.py`."""

    schema_version: str = "1.0"
    locale: Literal["en", "de"] = "en"
    project: str = "Reonic Heat Pump Site Plan"
    date_iso: str = Field(default_factory=lambda: date.today().isoformat())
    revision: str = "Rev 1.0"
    canvas_px: dict[str, int] = Field(
        default_factory=lambda: {
            "width": CANVAS_WIDTH,
            "height": CANVAS_HEIGHT,
            "plan_x0": PLAN_X0,
            "plan_x1": PLAN_X1,
            "plan_y0": PLAN_Y0,
            "plan_y1": PLAN_Y1,
            "panel_x0": PANEL_X0,
            "panel_x1": PANEL_X1,
        }
    )
    px_per_m: float = Field(gt=0)
    elevation_px_per_m: Optional[float] = Field(default=None, gt=0)
    origin_px: dict[str, float]
    print_scale_label: str = "1:25"
    elevation_print_scale_label: Optional[str] = None
    room: RoomSpec
    verdict: Literal["FITS", "FITS_WITH_PREP", "DOES_NOT_FIT", "NEEDS_WIDER_PHOTO"]
    verdict_checks: list[VerdictCheckSpec] = Field(default_factory=list)
    prep_steps: list[str] = Field(default_factory=list)
    tape_measurements: list[str] = Field(default_factory=list)
    hard_blockers: list[str] = Field(default_factory=list)
    elements: list[SceneElement] = Field(default_factory=list)
    schedule_rows: list[ScheduleRowSpec] = Field(default_factory=list)
    device_spec_rows: list[DeviceSpecRow] = Field(default_factory=list)
    scale_anchors: list[ScaleAnchorSpec] = Field(default_factory=list)
    device_summary: Optional[dict[str, Any]] = None


def is_circular_obstacle(obs: Any) -> bool:
    """Return True when a site obstacle is physically circular/cylindrical in top-down plan."""
    if obs.obstacle_type in ("expansion_tank", "downspout"):
        return True
    if obs.obstacle_type == "existing_boiler":
        return False
    lbl = str(getattr(obs, "label", "")).lower()
    return any(
        k in lbl
        for k in (
            "cylinder",
            "cylindrical",
            "expansion tank",
            "expansion vessel",
            "buffer tank",
            "pressure vessel",
            "downspout",
            "manhole",
            "drum",
            "barrel",
            "silo",
        )
    )


def get_device_footprint(primary: dict[str, Any]) -> tuple[str, list[dict[str, Any]]]:
    """Return (footprint_shape, footprint_components) for a catalog heat pump model."""
    shape = primary.get("footprint_shape")
    comps = primary.get("footprint_components") or []
    if comps:
        return (shape or "split_cylinder_rect"), comps
    if shape == "circle":
        dims = primary["dimensions_mm"]
        diam = min(dims["width"], dims["depth"])
        return "circle", [
            {
                "id": "cylinder_unit",
                "label": primary.get("model", "Unit"),
                "short_label": "HP",
                "shape": "circle",
                "cx_mm": dims["width"] / 2.0,
                "cy_mm": dims["depth"] / 2.0,
                "diameter_mm": diam,
                "height_mm": dims["height"],
                "elevation_base_mm": 0,
                "wall_mounted": False,
            }
        ]
    sys_t = str(primary.get("system_type", "")).lower()
    mod_t = str(primary.get("model", "")).lower()
    if "separate" in sys_t and ("cylinder" in sys_t or "tank" in mod_t):
        dims = primary["dimensions_mm"]
        w_mm = dims["width"]
        d_mm = dims["depth"]
        h_mm = dims["height"]
        tank_d = min(600, d_mm - 50 if d_mm >= 650 else d_mm)
        gap = 65
        box_w = max(360, w_mm - tank_d - gap)
        box_d = min(398, d_mm)
        return "split_cylinder_rect", [
            {
                "id": "dhw_cylinder",
                "label": "200L DHW Cylinder",
                "short_label": "200L",
                "shape": "circle",
                "cx_mm": tank_d / 2.0,
                "cy_mm": d_mm / 2.0,
                "diameter_mm": tank_d,
                "height_mm": h_mm,
                "elevation_base_mm": 0,
                "wall_mounted": False,
            },
            {
                "id": "wall_hydrobox",
                "label": "Wall Hydrobox (AWE 12 E)",
                "short_label": "AWE",
                "shape": "rect",
                "x_mm": tank_d + gap,
                "y_mm": 0,
                "width_mm": box_w,
                "depth_mm": box_d,
                "height_mm": 700,
                "elevation_base_mm": 680,
                "wall_mounted": True,
            },
        ]
    return "rectangle", []


def local_to_world_m(
    lx_m: float,
    ly_m: float,
    rect: dict[str, float],
    dims_mm: dict[str, int],
    facing: int,
) -> tuple[float, float]:
    """Map device-local coords (lx along width, ly from rear=0 to front=depth) to world metres."""
    w_m = dims_mm["width"] / 1000.0
    d_m = dims_mm["depth"] / 1000.0
    ux, uy = rect["x"], rect["y"]
    if facing == 90:
        return ux + lx_m, uy + ly_m
    if facing == 270:
        return ux + (w_m - lx_m), uy + (d_m - ly_m)
    if facing == 0:
        return ux + ly_m, uy + lx_m
    return ux + (d_m - ly_m), uy + (w_m - lx_m)


def _extract_clearances_m(primary: dict[str, Any]) -> dict[str, float]:
    clr_mm = primary.get("clearances_mm") or {}
    return {
        "front": (clr_mm.get("front_discharge") or clr_mm.get("front_service") or 800) / 1000.0,
        "rear": clr_mm.get("rear_wall", 300) / 1000.0,
        "left": clr_mm.get("left_side", 500) / 1000.0,
        "right": clr_mm.get("right_side", 500) / 1000.0,
        "top": clr_mm.get("top", 300) / 1000.0,
    }


def _din_print_scale(ratio: float) -> str:
    for std in (10, 20, 25, 50, 75, 100):
        if ratio <= std:
            return f"1:{std}"
    return "1:100"


def _compute_px_per_m(
    area_w: float,
    area_d: float,
    ceiling_m: float | None,
    device_w_m: float,
    device_h_m: float,
) -> tuple[float, float, float, float, str, str]:
    """
    Compute plan `px_per_m` and side-panel `elevation_px_per_m`.

    Uses ONE shared scale when the top-down plan fills enough of the 1140×920 plan canvas
    (>= 460 px wide and >= 320 px tall). For compact indoor rooms where the side-panel elevation
    box (max 185 px tall) would crush the plan into a cramped rectangle, decouples the plan scale
    so the room fills ~65–72% of the canvas with generous outer label gutters while keeping an
    explicit DIN scale on the side-panel elevation.
    """
    # Reserve margins inside plan area (x: 40..1180, y: 40..960) for axis ticks, CAD dims, and outer callout gutter
    avail_plan_w = (PLAN_X1 - PLAN_X0) - 240.0  # 900 px
    avail_plan_h = (PLAN_Y1 - PLAN_Y0) - 230.0  # 690 px

    # Elevation box inside side panel (x: 1210..1580, width=370 px -> inner draw width 240 px, max height 185 px)
    elev_span_h = max(ceiling_m or 0.0, device_h_m + 0.35, 1.8)
    elev_span_w = max(device_w_m + 0.4, 1.4)
    max_elev_scale = min(240.0 / elev_span_w, 185.0 / elev_span_h)

    plan_fit_scale = min(avail_plan_w / max(area_w, 1.5), avail_plan_h / max(area_d, 1.5))
    shared_scale = min(plan_fit_scale, max_elev_scale)

    elev_px_per_m = float(max(25, int(math.floor(shared_scale))))
    if shared_scale * area_w >= 460.0 and shared_scale * area_d >= 320.0:
        px_per_m = elev_px_per_m
    else:
        # Let small rooms fill ~72% of available plan span while preserving a wide outer label gutter
        decoupled_raw = min((avail_plan_w * 0.78) / max(area_w, 1.5), (avail_plan_h * 0.78) / max(area_d, 1.5))
        px_per_m = float(max(elev_px_per_m, int(math.floor(decoupled_raw))))

    plan_cx = (PLAN_X0 + PLAN_X1) / 2.0 + 18.0
    plan_cy = (PLAN_Y0 + PLAN_Y1) / 2.0 + 12.0
    origin_x = round(plan_cx - (area_w * px_per_m) / 2.0, 1)
    origin_y = round(plan_cy - (area_d * px_per_m) / 2.0, 1)

    # Approximate DIN architectural print scale at A4 landscape (~180 mm printable plan width)
    plan_ratio = (max(area_w, area_d) / 180.0) * 1000.0
    print_scale = _din_print_scale(plan_ratio)
    if abs(elev_px_per_m - px_per_m) <= 1e-6:
        elev_print_scale = print_scale
    else:
        elev_ratio = plan_ratio * (px_per_m / max(elev_px_per_m, 1.0))
        elev_print_scale = _din_print_scale(elev_ratio)

    return px_per_m, elev_px_per_m, origin_x, origin_y, print_scale, elev_print_scale


def _wall_from_facing(facing_deg: int) -> Literal["top", "left", "right", "bottom"]:
    return {90: "top", 270: "bottom", 0: "left", 180: "right"}.get(facing_deg, "top")  # type: ignore[return-value]


def _obstacle_label_key(obs: Any) -> tuple[str, str | None]:
    ot = obs.obstacle_type
    lbl = obs.label.lower()
    if ot == "existing_boiler":
        return "lbl_existing_boiler", None
    if ot == "expansion_tank":
        return "lbl_expansion_vessel", "red" if "red" in lbl else None
    if ot == "pipes":
        return "lbl_pipes", None
    if ot == "walkway":
        return "lbl_walkway", None
    if ot == "downspout":
        return "lbl_downspout", None
    if ot == "stairs":
        return "lbl_stairs", None
    if ot == "slope_embankment":
        return "lbl_slope", None
    if ot == "skylight":
        return "lbl_skylight", None
    if ot == "chimney":
        return "lbl_chimney", None
    if ot == "dormer":
        return "lbl_dormer", None
    if ot == "vent_pipe":
        return "lbl_vent_pipe", None
    if ot == "roof_hatch":
        return "lbl_roof_hatch", None
    if ot == "satellite_dish":
        return "lbl_satellite_dish", None
    if ot == "tree_shading":
        return "lbl_tree_shading", None
    if ot == "meter_cabinet":
        return "lbl_meter_cabinet", None
    if ot == "solar_thermal":
        return "lbl_solar_thermal", None
    if ot == "vegetation":
        if "grass" in lbl or "clump" in lbl:
            return "lbl_grass_clump", None
        if "thicket" in lbl or "bramble" in lbl:
            return "lbl_thicket", None
        return "lbl_hedge", None
    return "", None


def _opening_label_key(op: Any) -> str:
    if op.opening_type == "basement_window":
        return "lbl_basement_window"
    if op.opening_type == "door":
        return "lbl_door"
    if op.opening_type == "drain_vent":
        return "lbl_vent"
    if op.opening_type == "electrical_outlet":
        return "lbl_outlet"
    return "lbl_window"


def _status_with_uncertainty(margin_m: float, uncertainty_m: float) -> Literal["OK", "VERIFY", "FAIL"]:
    """Step 5a strict rule: if |margin| < uncertainty -> VERIFY (never OK)."""
    if margin_m < 0.0 and abs(margin_m) >= uncertainty_m:
        return "FAIL"
    if abs(margin_m) < uncertainty_m:
        return "VERIFY"
    return "OK"


def _rect_distance(ax0: float, ay0: float, ax1: float, ay1: float, bx0: float, by0: float, bx1: float, by1: float) -> float:
    dx = max(ax0 - bx1, bx0 - ax1, 0.0)
    dy = max(ay0 - by1, by0 - ay1, 0.0)
    return math.hypot(dx, dy)


def build_scene_spec_from_analysis(
    scene: SceneAnalysis,
    feasibility: dict[str, Any],
    model_override: dict[str, Any] | None = None,
    *,
    locale: str = "en",
) -> DraughtsmanSceneSpec:
    """
    Deterministically convert a `SceneAnalysis` + selected catalog model into the strict
    Step 1 `scene.json` specification (single source of truth).
    """
    loc = normalize_locale(locale)
    primary = model_override or feasibility.get("primary_recommendation")
    has_unit = bool(primary and primary.get("fit_status") != "not_possible")

    area_w = max(scene.area_width_m, 1.5)
    area_d = max(scene.area_depth_m, 1.5)
    unc_pct = max(scene.measurement_uncertainty_pct, 5)
    room_unc_m = round(max(area_w, area_d) * (unc_pct / 100.0) * 0.25, 2)
    # Per-element estimated uncertainty (~10-15% of local span, floor 0.05 m)
    est_unc_m = round(max(0.08, (unc_pct / 100.0) * 1.0), 2)

    dims_mm = primary["dimensions_mm"] if has_unit else {"width": 1100, "depth": 600, "height": 1400}
    is_roof_pv = scene.target_unit_role == "roof_pv"
    is_pv_role = scene.target_unit_role in ("roof_pv", "pv_inverter", "pv_battery")
    dev_w_m = (dims_mm["width"] / 1000.0) if not is_roof_pv else min(dims_mm["width"] / 1000.0, 1.8)
    dev_h_m = (dims_mm["height"] / 1000.0) if not is_roof_pv else 0.45
    px_per_m, elev_px_per_m, origin_x, origin_y, print_scale, elev_print_scale = _compute_px_per_m(
        area_w, area_d, scene.ceiling_height_m, dev_w_m, dev_h_m
    )

    elements: list[SceneElement] = []
    schedule_rows: list[ScheduleRowSpec] = []
    device_spec_rows: list[DeviceSpecRow] = []
    tag_idx = 0

    def _next_tag() -> str:
        nonlocal tag_idx
        tag = CIRCLED_TAGS[tag_idx] if tag_idx < len(CIRCLED_TAGS) else f"({tag_idx + 1})"
        tag_idx += 1
        return tag

    # 1. Structural Walls
    for idx, w in enumerate(scene.walls):
        elements.append(
            SceneElement(
                id=f"wall-{idx + 1}",
                type="wall",
                shape="line",
                x_m=round(w.x1_m, 3),
                y_m=round(w.y1_m, 3),
                x2_m=round(w.x2_m, 3),
                y2_m=round(w.y2_m, 3),
                mount="none",
                source="estimated",
                uncertainty_m=est_unc_m,
                label=w.label,
                unit_scope="site",
                meta={"wall_type": w.wall_type},
            )
        )

    # 2. Candidate Zone / Pad
    primary_pad: SceneElement | None = None
    for idx, cz in enumerate(scene.candidate_zones):
        pad_lbl_map = {
            "tiled_floor": "lbl_tiled_pad",
            "pitched_roof_tiles": "lbl_roof_plane",
            "flat_roof_gravel": "lbl_flat_roof_zone",
            "masonry_wall": "lbl_wall_mount_zone",
        }
        lbl_key = pad_lbl_map.get(cz.surface_type, "lbl_concrete_pad")
        pad_el = SceneElement(
            id=f"pad-{idx + 1}",
            type="pad",
            shape="rect",
            x_m=round(cz.x_m, 3),
            y_m=round(cz.y_m, 3),
            w_m=round(cz.width_m, 3),
            d_m=round(cz.depth_m, 3),
            mount="roof" if is_roof_pv else "floor",
            source="estimated",
            uncertainty_m=round(max(cz.width_m, cz.depth_m) * (unc_pct / 100.0), 2),
            label=t(lbl_key, loc),
            label_key=lbl_key,
            unit_scope="site",
            meta={"surface_type": cz.surface_type, "raw_label": cz.label},
        )
        elements.append(pad_el)
        if primary_pad is None:
            primary_pad = pad_el

    # 3. Hero Device(s) & Service Zone
    device_elements: list[SceneElement] = []
    service_zone_el: SceneElement | None = None
    device_summary: dict[str, Any] | None = None

    if has_unit and primary is not None and is_roof_pv:
        rect = dict(primary["placed_rect_m"])
        tag = _next_tag()
        mod_dims = primary.get("module_dimensions_mm") or {"length": dims_mm["depth"], "width": dims_mm["width"], "depth": dims_mm["height"]}
        mod_count = int(primary.get("module_count", 0))
        array_kwp = float(primary.get("array_kwp", primary.get("rated_power_kw", 0.0)))
        clr_mm = primary.get("clearances_mm") or {}
        el = SceneElement(
            id="device-pv-array",
            tag=tag,
            type="device",
            shape="rect",
            x_m=round(rect["x"], 3),
            y_m=round(rect["y"], 3),
            w_m=round(rect["w"], 3),
            d_m=round(rect["h"], 3),
            h_m=round((clr_mm.get("rail_standoff", 110) + mod_dims.get("depth", 30)) / 1000.0, 3),
            elevation_base_m=0.0,
            mount="roof",
            wall=None,
            source="manufacturer",
            uncertainty_m=0.0,
            label=f"{mod_count}× {primary['manufacturer']} {t('lbl_pv_array', loc)}",
            label_key="lbl_pv_array",
            unit_scope="roof_pv",
            facing_deg=int(primary.get("unit_facing_deg", 90)),
            meta={
                "is_pv_array": True,
                "modules": primary.get("placed_modules", []),
                "module_count": mod_count,
                "orientation": primary.get("orientation", "portrait"),
                "module_length_mm": mod_dims.get("length", 1762),
                "module_width_mm": mod_dims.get("width", 1134),
                "module_depth_mm": mod_dims.get("depth", 30),
                "array_kwp": array_kwp,
            },
        )
        elements.append(el)
        device_elements.append(el)
        schedule_rows.append(
            ScheduleRowSpec(
                id=el.id,
                tag=tag,
                name=f"{mod_count}× {primary['manufacturer']}",
                dims_mm_text=f"{mod_dims.get('length', 1762)}×{mod_dims.get('width', 1134)}×{mod_dims.get('depth', 30)}",
                mount="roof",
                source="manufacturer",
                unit_scope="roof_pv",
            )
        )
        device_spec_rows.append(
            DeviceSpecRow(
                id="spec-pv-output",
                metric_key="row_pv_output",
                unit_scope="roof_pv",
                value_text=f"{format_number(array_kwp, 2, loc)} kWp ({mod_count}× {primary.get('rated_power_wp', 445)} Wp)",
            )
        )
        device_spec_rows.append(
            DeviceSpecRow(
                id="spec-weight",
                metric_key="row_weight",
                unit_scope="roof_pv",
                value_text=f"{format_number(primary['weight_kg'], 0, loc)} kg ({format_number(primary.get('module_weight_kg', 21.5), 1, loc)} kg/mod)",
            )
        )
        device_spec_rows.append(
            DeviceSpecRow(
                id="spec-pv-load",
                metric_key="row_pv_load",
                unit_scope="roof_pv",
                value_text=f"{format_number(primary.get('roof_load_kg_per_m2', 13.5), 1, loc)} kg/m² · {primary.get('snow_load_pa', 5400)} Pa",
            )
        )

        env = primary.get("clearance_envelope_m") or rect
        service_zone_el = SceneElement(
            id="service-zone-1",
            type="service_zone",
            shape="rect",
            x_m=round(env["x"], 3),
            y_m=round(env["y"], 3),
            w_m=round(env["w"], 3),
            d_m=round(env["h"], 3),
            mount="roof",
            source="manufacturer",
            uncertainty_m=0.0,
            label=t("lbl_setback_zone", loc),
            label_key="lbl_setback_zone",
            unit_scope="roof_pv",
            facing_deg=int(primary.get("unit_facing_deg", 90)),
            meta={"is_setback_envelope": True, "edge_setback_m": clr_mm.get("ridge_setback", 300) / 1000.0},
        )
        elements.append(service_zone_el)

        device_summary = {
            "model_id": primary["model_id"],
            "manufacturer": primary["manufacturer"],
            "model": primary["model"],
            "unit_role": "roof_pv",
            "footprint_shape": "pv_array",
            "dimensions_mm": dims_mm,
            "module_dimensions_mm": mod_dims,
            "clearances_mm": clr_mm,
            "rated_power_kw": array_kwp,
            "module_count": mod_count,
            "orientation": primary.get("orientation", "portrait"),
            "refrigerant": primary.get("refrigerant", "N-Type PV"),
            "weight_kg": primary["weight_kg"],
            "sound_power_dba": 0.0,
            "facing_deg": int(primary.get("unit_facing_deg", 90)),
        }
    elif has_unit and primary is not None:
        rect = dict(primary["placed_rect_m"])
        clrs = _extract_clearances_m(primary)
        facing = int(primary.get("unit_facing_deg", 90))
        attach_wall = _wall_from_facing(facing)
        fp_shape, fp_comps = get_device_footprint(primary)
        unit_role = primary.get("unit_role", "outdoor")
        scope_map: dict[str, Literal["indoor", "outdoor", "pv_inverter", "pv_battery"]] = {
            "indoor": "indoor",
            "outdoor": "outdoor",
            "pv_inverter": "pv_inverter",
            "pv_battery": "pv_battery",
        }
        scope = scope_map.get(unit_role, "outdoor")

        if fp_comps:
            for comp in fp_comps:
                tag = _next_tag()
                is_wall = bool(comp.get("wall_mounted", False))
                c_mount: Literal["floor", "wall"] = "wall" if is_wall else "floor"
                c_wall = attach_wall if is_wall else None
                c_scope: Literal["indoor", "outdoor", "tank"] = (
                    "tank" if comp.get("shape") == "circle" and unit_role == "indoor" else scope
                )
                if comp.get("shape") == "circle":
                    diam_m = round(comp["diameter_mm"] / 1000.0, 3)
                    r_m = diam_m / 2.0
                    wcx, wcy = local_to_world_m(
                        comp["cx_mm"] / 1000.0, comp["cy_mm"] / 1000.0, rect, dims_mm, facing
                    )
                    # Rule 4: ensure floor cylinder sits fully inside pad when a pad exists
                    if primary_pad is not None and not is_wall:
                        px0, py0 = primary_pad.x_m, primary_pad.y_m
                        px1, py1 = px0 + (primary_pad.w_m or 0.0), py0 + (primary_pad.d_m or 0.0)
                        wcx = min(max(wcx, px0 + r_m + 0.02), px1 - r_m - 0.02)
                        wcy = min(max(wcy, py0 + r_m + 0.02), py1 - r_m - 0.02)
                    c_lbl_key = "lbl_dhw_cylinder" if c_scope == "tank" else "lbl_heat_pump"
                    el = SceneElement(
                        id=f"device-{comp['id']}",
                        tag=tag,
                        type="device",
                        shape="circle",
                        x_m=round(wcx, 3),
                        y_m=round(wcy, 3),
                        diameter_m=diam_m,
                        w_m=diam_m,
                        d_m=diam_m,
                        h_m=round(comp.get("height_mm", dims_mm["height"]) / 1000.0, 3),
                        elevation_base_m=round(comp.get("elevation_base_mm", 0) / 1000.0, 3),
                        mount=c_mount,
                        wall=c_wall,
                        source="manufacturer",
                        uncertainty_m=0.0,
                        label=t(c_lbl_key, loc),
                        label_key=c_lbl_key,
                        unit_scope=c_scope,
                        facing_deg=facing,
                        meta={
                            "diameter_mm": comp["diameter_mm"],
                            "height_mm": comp.get("height_mm", dims_mm["height"]),
                            "rear_clearance_m": clrs["rear"],
                            "front_clearance_m": clrs["front"],
                            "min_headroom_m": 0.30 if c_scope == "tank" else clrs["top"],
                        },
                    )
                    elements.append(el)
                    device_elements.append(el)
                    schedule_rows.append(
                        ScheduleRowSpec(
                            id=el.id,
                            tag=tag,
                            name=el.label,
                            dims_mm_text=f"Ø{comp['diameter_mm']}×{comp.get('height_mm', dims_mm['height'])}",
                            mount=c_mount,
                            source="manufacturer",
                            unit_scope=c_scope,
                        )
                    )
                else:
                    wx0, wy0 = local_to_world_m(
                        comp["x_mm"] / 1000.0, comp["y_mm"] / 1000.0, rect, dims_mm, facing
                    )
                    wx1, wy1 = local_to_world_m(
                        (comp["x_mm"] + comp["width_mm"]) / 1000.0,
                        (comp["y_mm"] + comp["depth_mm"]) / 1000.0,
                        rect,
                        dims_mm,
                        facing,
                    )
                    rx0, ry0 = min(wx0, wx1), min(wy0, wy1)
                    rw_m, rd_m = round(abs(wx1 - wx0), 3), round(abs(wy1 - wy0), 3)
                    # Rule 3: Wall-mounted devices MUST touch their wall (distance = rear clearance from spec!)
                    if is_wall:
                        rear_gap = min(clrs["rear"], 0.05)
                        if c_wall == "top":
                            ry0 = rear_gap
                        elif c_wall == "bottom":
                            ry0 = max(0.0, area_d - rd_m - rear_gap)
                        elif c_wall == "left":
                            rx0 = rear_gap
                        elif c_wall == "right":
                            rx0 = max(0.0, area_w - rw_m - rear_gap)
                    c_lbl_key = "lbl_hydrobox"
                    el = SceneElement(
                        id=f"device-{comp['id']}",
                        tag=tag,
                        type="device",
                        shape="rect",
                        x_m=round(rx0, 3),
                        y_m=round(ry0, 3),
                        w_m=rw_m,
                        d_m=rd_m,
                        h_m=round(comp.get("height_mm", 700) / 1000.0, 3),
                        elevation_base_m=round(comp.get("elevation_base_mm", 680) / 1000.0, 3),
                        mount=c_mount,
                        wall=c_wall,
                        source="manufacturer",
                        uncertainty_m=0.0,
                        label=t(c_lbl_key, loc),
                        label_key=c_lbl_key,
                        unit_scope=c_scope,
                        facing_deg=facing,
                        meta={
                            "width_mm": comp["width_mm"],
                            "depth_mm": comp["depth_mm"],
                            "height_mm": comp.get("height_mm", 700),
                            "rear_clearance_m": min(clrs["rear"], 0.05) if is_wall else clrs["rear"],
                            "front_clearance_m": clrs["front"],
                            "min_headroom_m": 0.20,
                        },
                    )
                    elements.append(el)
                    device_elements.append(el)
                    schedule_rows.append(
                        ScheduleRowSpec(
                            id=el.id,
                            tag=tag,
                            name=f"{el.label} ({comp.get('short_label', 'AWE')})",
                            dims_mm_text=f"{comp['width_mm']}×{comp['depth_mm']}×{comp.get('height_mm', 700)}",
                            mount=c_mount,
                            source="manufacturer",
                            unit_scope=c_scope,
                        )
                    )
        else:
            # Standard single rectangular unit (floor-standing or wall-mounted PV inverter)
            tag = _next_tag()
            ux, uy, uw, uh = rect["x"], rect["y"], rect["w"], rect["h"]
            is_wall_dev = primary.get("mount_type") == "wall"
            dev_mount: Literal["floor", "wall"] = "wall" if is_wall_dev else "floor"
            dev_wall = attach_wall if is_wall_dev else None
            if is_wall_dev:
                rear_gap = min(clrs["rear"], 0.05)
                if dev_wall == "top":
                    uy = rear_gap
                elif dev_wall == "bottom":
                    uy = max(0.0, area_d - uh - rear_gap)
                elif dev_wall == "left":
                    ux = rear_gap
                elif dev_wall == "right":
                    ux = max(0.0, area_w - uw - rear_gap)
            elif primary_pad is not None:
                # Rule 4: ensure floor device sits fully inside pad when a pad exists & fits
                px0, py0 = primary_pad.x_m, primary_pad.y_m
                px1, py1 = px0 + (primary_pad.w_m or 0.0), py0 + (primary_pad.d_m or 0.0)
                if uw <= (px1 - px0) + 1e-6:
                    ux = min(max(ux, px0), px1 - uw)
                if uh <= (py1 - py0) + 1e-6:
                    uy = min(max(uy, py0), py1 - uh)

            dev_lbl_key = (
                "lbl_pv_inverter"
                if unit_role == "pv_inverter"
                else ("lbl_pv_battery" if unit_role == "pv_battery" else "lbl_heat_pump")
            )
            elev_base = round(float(primary.get("elevation_base_mm", 0)) / 1000.0, 3) if is_wall_dev else 0.0
            el = SceneElement(
                id="device-primary",
                tag=tag,
                type="device",
                shape="rect",
                x_m=round(ux, 3),
                y_m=round(uy, 3),
                w_m=round(uw, 3),
                d_m=round(uh, 3),
                h_m=round(dims_mm["height"] / 1000.0, 3),
                elevation_base_m=elev_base,
                mount=dev_mount,
                wall=dev_wall,
                source="manufacturer",
                uncertainty_m=0.0,
                label=f"{primary['manufacturer']} {t(dev_lbl_key, loc)}",
                label_key=dev_lbl_key,
                unit_scope=scope,
                facing_deg=facing,
                meta={
                    "width_mm": dims_mm["width"],
                    "depth_mm": dims_mm["depth"],
                    "height_mm": dims_mm["height"],
                    "rear_clearance_m": min(clrs["rear"], 0.05) if is_wall_dev else clrs["rear"],
                    "front_clearance_m": clrs["front"],
                    "min_headroom_m": clrs["top"],
                },
            )
            elements.append(el)
            device_elements.append(el)
            schedule_rows.append(
                ScheduleRowSpec(
                    id=el.id,
                    tag=tag,
                    name=f"{primary['manufacturer']} {primary['model'].split('(')[0].strip()}",
                    dims_mm_text=f"{dims_mm['width']}×{dims_mm['depth']}×{dims_mm['height']}",
                    mount=dev_mount,
                    source="manufacturer",
                    unit_scope=scope,
                )
            )

        # Separate manufacturer spec rows (Step 5b: one value per row, weight & sound separate, each states unit scope!)
        if unit_role == "pv_inverter":
            device_spec_rows.append(
                DeviceSpecRow(
                    id="spec-ac-power",
                    metric_key="row_ac_power",
                    unit_scope=scope,
                    value_text=f"{format_number(primary['rated_power_kw'], 1, loc)} kW AC / {format_number(primary.get('max_pv_power_kwp', 15.0), 1, loc)} kWp",
                )
            )
        elif unit_role == "pv_battery":
            device_spec_rows.append(
                DeviceSpecRow(
                    id="spec-capacity",
                    metric_key="row_capacity",
                    unit_scope=scope,
                    value_text=f"{format_number(primary.get('usable_capacity_kwh', 10.0), 1, loc)} kWh LFP ({primary.get('ip_rating', 'IP55')})",
                )
            )
        else:
            device_spec_rows.append(
                DeviceSpecRow(
                    id="spec-power",
                    metric_key="row_power",
                    unit_scope=scope,
                    value_text=f"{format_number(primary['rated_power_kw'], 1, loc)} kW ({primary['refrigerant'].split('(')[0].strip()})",
                )
            )
        device_spec_rows.append(
            DeviceSpecRow(
                id="spec-weight",
                metric_key="row_weight",
                unit_scope=scope,
                value_text=f"{format_number(primary['weight_kg'], 0, loc)} kg",
            )
        )
        device_spec_rows.append(
            DeviceSpecRow(
                id="spec-sound",
                metric_key="row_sound",
                unit_scope=scope,
                value_text=f"{format_number(primary['sound_power_dba'], 1, loc)} dB(A)",
            )
        )

        # Rule 6: Service zone = combined device footprint extended by front clearance from spec (blue dashed, no fill)
        dev_x0 = min(d.x_m - (d.diameter_m / 2.0) if d.shape == "circle" else d.x_m for d in device_elements)
        dev_y0 = min(d.y_m - (d.diameter_m / 2.0) if d.shape == "circle" else d.y_m for d in device_elements)
        dev_x1 = max(
            d.x_m + (d.diameter_m / 2.0) if d.shape == "circle" else d.x_m + (d.w_m or 0.0)
            for d in device_elements
        )
        dev_y1 = max(
            d.y_m + (d.diameter_m / 2.0) if d.shape == "circle" else d.y_m + (d.d_m or 0.0)
            for d in device_elements
        )
        front_m = clrs["front"]
        sz_x0, sz_y0, sz_x1, sz_y1 = dev_x0, dev_y0, dev_x1, dev_y1
        if facing == 90:
            sz_y1 += front_m
        elif facing == 270:
            sz_y0 -= front_m
        elif facing == 0:
            sz_x1 += front_m
        else:
            sz_x0 -= front_m
        sz_key = "lbl_airflow_zone" if unit_role == "outdoor" else "lbl_service_zone"
        service_zone_el = SceneElement(
            id="service-zone-1",
            type="service_zone",
            shape="rect",
            x_m=round(sz_x0, 3),
            y_m=round(sz_y0, 3),
            w_m=round(sz_x1 - sz_x0, 3),
            d_m=round(sz_y1 - sz_y0, 3),
            mount="floor",
            source="manufacturer",
            uncertainty_m=0.0,
            label=t(sz_key, loc),
            label_key=sz_key,
            unit_scope=scope,
            facing_deg=facing,
            meta={"front_clearance_m": front_m, "rear_clearance_m": clrs["rear"]},
        )
        elements.append(service_zone_el)

        device_summary = {
            "model_id": primary["model_id"],
            "manufacturer": primary["manufacturer"],
            "model": primary["model"],
            "unit_role": unit_role,
            "footprint_shape": fp_shape,
            "dimensions_mm": dims_mm,
            "clearances_mm": primary.get("clearances_mm", {}),
            "rated_power_kw": primary["rated_power_kw"],
            "refrigerant": primary["refrigerant"],
            "weight_kg": primary["weight_kg"],
            "sound_power_dba": primary["sound_power_dba"],
            "facing_deg": facing,
        }

    # 4. Obstacles & Pipes (Rule 13: real_color stored as text only, NEVER legend color!)
    boiler_el: SceneElement | None = None
    for idx, obs in enumerate(scene.obstacles):
        # Skip small removable vegetation that sits directly under the placed unit/pad
        if obs.removable and has_unit and obs.obstacle_type == "vegetation" and primary_pad is not None:
            ix = max(0.0, min(obs.x_m + obs.width_m, primary_pad.x_m + (primary_pad.w_m or 0.0)) - max(obs.x_m, primary_pad.x_m))
            iy = max(0.0, min(obs.y_m + obs.depth_m, primary_pad.y_m + (primary_pad.d_m or 0.0)) - max(obs.y_m, primary_pad.y_m))
            if ix * iy > 0.1:
                continue

        lbl_key, real_col = _obstacle_label_key(obs)
        base_lbl = t(lbl_key, loc) if lbl_key else obs.label
        if real_col:
            col_word = t(f"color_{real_col}", loc)
            disp_lbl = f"{base_lbl} ({col_word})"
        else:
            disp_lbl = base_lbl

        if obs.obstacle_type == "pipes":
            el = SceneElement(
                id=f"pipe-{idx + 1}",
                type="pipe",
                shape="rect",
                x_m=round(obs.x_m, 3),
                y_m=round(obs.y_m, 3),
                w_m=round(obs.width_m, 3),
                d_m=round(obs.depth_m, 3),
                mount="wall",
                wall="top",
                source="estimated",
                uncertainty_m=est_unc_m,
                label=disp_lbl,
                label_key=lbl_key or None,
                unit_scope="site",
                removable=obs.removable,
                meta={"obstacle_type": obs.obstacle_type},
            )
            elements.append(el)
            continue

        is_circ = is_circular_obstacle(obs)
        tag = _next_tag() if obs.obstacle_type in ("existing_boiler", "expansion_tank", "slope_embankment") else None
        if is_circ:
            diam = round(min(obs.width_m, obs.depth_m), 3)
            cx = round(obs.x_m + obs.width_m / 2.0, 3)
            cy = round(obs.y_m + obs.depth_m / 2.0, 3)
            el = SceneElement(
                id=f"obstacle-{idx + 1}",
                tag=tag,
                type="obstacle",
                shape="circle",
                x_m=cx,
                y_m=cy,
                diameter_m=diam,
                w_m=diam,
                d_m=diam,
                mount="wall" if obs.obstacle_type in ("expansion_tank", "downspout") else "floor",
                wall="left" if obs.obstacle_type == "downspout" else ("top" if obs.obstacle_type == "expansion_tank" else None),
                source="estimated",
                uncertainty_m=round(max(0.03, diam * (unc_pct / 100.0)), 2),
                label=disp_lbl,
                label_key=lbl_key or None,
                real_color=real_col,
                unit_scope="site",
                removable=obs.removable,
                meta={"obstacle_type": obs.obstacle_type},
            )
        else:
            el_type: Literal["obstacle", "hazard"] = (
                "hazard" if obs.obstacle_type == "slope_embankment" else "obstacle"
            )
            el = SceneElement(
                id=f"obstacle-{idx + 1}",
                tag=tag,
                type=el_type,
                shape="rect",
                x_m=round(obs.x_m, 3),
                y_m=round(obs.y_m, 3),
                w_m=round(obs.width_m, 3),
                d_m=round(obs.depth_m, 3),
                mount="floor",
                source="estimated",
                uncertainty_m=est_unc_m,
                label=disp_lbl,
                label_key=lbl_key or None,
                real_color=real_col,
                unit_scope="site",
                removable=obs.removable,
                meta={"obstacle_type": obs.obstacle_type},
            )
        elements.append(el)
        if obs.obstacle_type == "existing_boiler":
            boiler_el = el

    # 5. Openings, Outlets, and R290 Exclusion Hazard Zones
    r290_openings: list[Any] = []
    for idx, op in enumerate(scene.openings):
        op_key = _opening_label_key(op)
        el_type_op: Literal["opening", "outlet"] = "outlet" if op.opening_type == "electrical_outlet" else "opening"
        elements.append(
            SceneElement(
                id=f"{el_type_op}-{idx + 1}",
                type=el_type_op,
                shape="point",
                x_m=round(op.x_m, 3),
                y_m=round(op.y_m, 3),
                w_m=round(op.width_m, 3),
                mount="wall",
                wall=op.wall_side,
                source="estimated",
                uncertainty_m=round(max(0.05, op.width_m * (unc_pct / 100.0)), 2),
                label=t(op_key, loc),
                label_key=op_key,
                unit_scope="site",
                meta={
                    "opening_type": op.opening_type,
                    "triggers_r290_exclusion": op.triggers_r290_exclusion,
                },
            )
        )
        if op.triggers_r290_exclusion and (scene.target_unit_role == "outdoor" or not has_unit):
            r290_openings.append(op)
            elements.append(
                SceneElement(
                    id=f"hazard-r290-{idx + 1}",
                    type="hazard",
                    shape="circle",
                    x_m=round(op.x_m, 3),
                    y_m=round(op.y_m, 3),
                    diameter_m=2.0,  # R = 1.0 m -> diameter = 2.0 m
                    w_m=2.0,
                    d_m=2.0,
                    mount="none",
                    source="manufacturer",
                    uncertainty_m=0.0,
                    label=t("lbl_r290_zone", loc),
                    label_key="lbl_r290_zone",
                    unit_scope="site",
                    meta={"radius_m": 1.0, "opening_id": f"{el_type_op}-{idx + 1}"},
                )
            )

    # 6. Camera Viewpoint
    cam = scene.camera_pose_2d
    elements.append(
        SceneElement(
            id="viewpoint-1",
            type="viewpoint",
            shape="point",
            x_m=round(cam.x_m, 3),
            y_m=round(cam.y_m, 3),
            mount="none",
            source="estimated",
            uncertainty_m=est_unc_m,
            label=t("lbl_viewpoint", loc),
            label_key="lbl_viewpoint",
            unit_scope="site",
            meta={"look_at_x_m": round(cam.look_at_x_m, 3), "look_at_y_m": round(cam.look_at_y_m, 3)},
        )
    )

    # 7. Uncertainty-Aware Verdict & Quantitative Margin Checks (Step 5a!)
    verdict_checks: list[VerdictCheckSpec] = []
    if has_unit and primary is not None and is_roof_pv:
        mod_count = int(primary.get("module_count", 0))
        array_kwp = float(primary.get("array_kwp", 0.0))
        clr_mm = primary.get("clearances_mm") or {}
        edge_m = clr_mm.get("ridge_setback", 300) / 1000.0
        obs_m = clr_mm.get("obstacle_setback", 400) / 1000.0
        verdict_checks.append(
            VerdictCheckSpec(
                id="chk-pv-array",
                rule_key="check_pv_array",
                available_m=round(float(primary.get("array_area_m2", 0.0)), 2),
                required_m=round(float(mod_count) * 1.8, 2),
                margin_m=None,
                uncertainty_m=0.0,
                status="OK" if mod_count >= 4 else "VERIFY",
                detail=f"{mod_count}× ({format_number(array_kwp, 2, loc)} kWp)",
            )
        )
        verdict_checks.append(
            VerdictCheckSpec(
                id="chk-pv-setbacks",
                rule_key="check_pv_setbacks",
                available_m=round(edge_m, 2),
                required_m=round(edge_m, 2),
                margin_m=0.0,
                uncertainty_m=est_unc_m,
                status="VERIFY",
                detail=f"{format_m(edge_m, loc)} edge / {format_m(obs_m, loc)} obs",
            )
        )
        load_val = float(primary.get("roof_load_kg_per_m2", 13.0))
        is_flat = bool(scene.candidate_zones and scene.candidate_zones[0].surface_type == "flat_roof_gravel")
        verdict_checks.append(
            VerdictCheckSpec(
                id="chk-pv-load",
                rule_key="check_pv_load",
                status="VERIFY" if is_flat else "OK",
                detail=f"{format_number(load_val, 1, loc)} kg/m² ({primary.get('snow_load_pa', 5400)} Pa)",
            )
        )
    elif has_unit and primary is not None:
        clrs = _extract_clearances_m(primary)
        floor_devs = [d for d in device_elements if d.mount == "floor"]
        wall_devs = [d for d in device_elements if d.mount == "wall"]

        # Check A: Pad size
        if primary_pad is not None and floor_devs:
            fx0 = min(d.x_m - (d.diameter_m / 2.0) if d.shape == "circle" else d.x_m for d in floor_devs)
            fy0 = min(d.y_m - (d.diameter_m / 2.0) if d.shape == "circle" else d.y_m for d in floor_devs)
            fx1 = max(d.x_m + (d.diameter_m / 2.0) if d.shape == "circle" else d.x_m + (d.w_m or 0.0) for d in floor_devs)
            fy1 = max(d.y_m + (d.diameter_m / 2.0) if d.shape == "circle" else d.y_m + (d.d_m or 0.0) for d in floor_devs)
            req_w = fx1 - fx0
            req_d = fy1 - fy0
            avail_w = primary_pad.w_m or 0.0
            avail_d = primary_pad.d_m or 0.0
            margin = min(avail_w - req_w, avail_d - req_d)
            unc = primary_pad.uncertainty_m
            verdict_checks.append(
                VerdictCheckSpec(
                    id="chk-pad",
                    rule_key="check_pad_size",
                    available_m=round(min(avail_w, avail_d), 2),
                    required_m=round(max(req_w, req_d), 2),
                    margin_m=round(margin, 2),
                    uncertainty_m=unc,
                    status=_status_with_uncertainty(margin, unc),
                    detail=f"~{format_number(avail_w, 2, loc)}×{format_number(avail_d, 2, loc)} vs {format_number(req_w, 2, loc)}×{format_number(req_d, 2, loc)} m",
                )
            )

        # Check B: Service / Airflow clearance
        if service_zone_el is not None:
            sx0, sy0 = service_zone_el.x_m, service_zone_el.y_m
            sx1, sy1 = sx0 + (service_zone_el.w_m or 0.0), sy0 + (service_zone_el.d_m or 0.0)
            overflow = max(-sx0, -sy0, sx1 - area_w, sy1 - area_d)
            avail_clr = clrs["front"] - max(0.0, overflow)
            # Also compute remaining room clearance in front of unit
            facing = int(primary.get("unit_facing_deg", 90))
            if facing == 90:
                avail_clr = area_d - (sy1 - clrs["front"])
            elif facing == 270:
                avail_clr = sy0 + clrs["front"]
            elif facing == 0:
                avail_clr = area_w - (sx1 - clrs["front"])
            else:
                avail_clr = sx0 + clrs["front"]
            margin = avail_clr - clrs["front"]
            verdict_checks.append(
                VerdictCheckSpec(
                    id="chk-service",
                    rule_key="check_service_clearance",
                    available_m=round(avail_clr, 2),
                    required_m=round(clrs["front"], 2),
                    margin_m=round(margin, 2),
                    uncertainty_m=room_unc_m,
                    status=_status_with_uncertainty(margin, room_unc_m),
                    detail=f"{format_m(avail_clr, loc, approx=True)} vs {format_m(clrs['front'], loc)}",
                )
            )

        # Check C: Wall distance (for wall-mounted units or rear clearance)
        if wall_devs:
            wd = wall_devs[0]
            dist_wall = wd.y_m if wd.wall == "top" else (wd.x_m if wd.wall == "left" else 0.0)
            req_rear = min(clrs["rear"], 0.05)
            margin = dist_wall - req_rear
            wall_unc = 0.02
            verdict_checks.append(
                VerdictCheckSpec(
                    id="chk-wall",
                    rule_key="check_wall_distance",
                    available_m=round(dist_wall, 2),
                    required_m=round(req_rear, 2),
                    margin_m=round(margin, 2),
                    uncertainty_m=wall_unc,
                    status=_status_with_uncertainty(margin, wall_unc),
                    detail=f"{format_m(dist_wall, loc)} ({t('mount_wall', loc)})",
                )
            )
        else:
            verdict_checks.append(
                VerdictCheckSpec(
                    id="chk-wall",
                    rule_key="check_wall_distance",
                    available_m=round(clrs["rear"], 2),
                    required_m=round(clrs["rear"], 2),
                    margin_m=0.0,
                    uncertainty_m=est_unc_m,
                    status="VERIFY",
                    detail=f"{format_m(clrs['rear'], loc)} req. (±{format_m(est_unc_m, loc)})",
                )
            )

        # Check D: Headroom (indoor / PV indoor) OR R290 clearance (outdoor)
        if scene.target_unit_role in ("indoor", "pv_inverter", "pv_battery") and scene.ceiling_height_m is not None:
            tallest = max(device_elements, key=lambda d: (d.elevation_base_m + (d.h_m or 0.0)))
            top_h = tallest.elevation_base_m + (tallest.h_m or 0.0)
            req_headroom = float(tallest.meta.get("min_headroom_m", 0.30))
            avail_headroom = scene.ceiling_height_m - top_h
            margin = avail_headroom - req_headroom
            ceil_unc = round(scene.ceiling_height_m * (unc_pct / 100.0), 2)
            verdict_checks.append(
                VerdictCheckSpec(
                    id="chk-headroom",
                    rule_key="check_headroom",
                    available_m=round(avail_headroom, 2),
                    required_m=round(req_headroom, 2),
                    margin_m=round(margin, 2),
                    uncertainty_m=ceil_unc,
                    status=_status_with_uncertainty(margin, ceil_unc),
                    detail=f"{format_m(avail_headroom, loc, approx=True)} vs {format_m(req_headroom, loc)}",
                )
            )
        elif scene.target_unit_role == "outdoor" and r290_openings:
            r290_req = float(primary.get("r290_radius_m", 1.0))
            min_d = float(primary.get("min_r290_opening_distance_m") or 0.0)
            margin = min_d - r290_req
            verdict_checks.append(
                VerdictCheckSpec(
                    id="chk-r290",
                    rule_key="check_r290_clearance",
                    available_m=round(min_d, 2),
                    required_m=round(r290_req, 2),
                    margin_m=round(margin, 2),
                    uncertainty_m=room_unc_m,
                    status=_status_with_uncertainty(margin, room_unc_m),
                    detail=f"{format_m(min_d, loc, approx=True)} vs {format_m(r290_req, loc)}",
                )
            )

        # Check E: Distance to existing boiler (indoor) OR Neighbor setback (outdoor)
        if boiler_el is not None:
            dev_x0 = min(d.x_m - (d.diameter_m / 2.0) if d.shape == "circle" else d.x_m for d in device_elements)
            dev_y0 = min(d.y_m - (d.diameter_m / 2.0) if d.shape == "circle" else d.y_m for d in device_elements)
            dev_x1 = max(d.x_m + (d.diameter_m / 2.0) if d.shape == "circle" else d.x_m + (d.w_m or 0.0) for d in device_elements)
            dev_y1 = max(d.y_m + (d.diameter_m / 2.0) if d.shape == "circle" else d.y_m + (d.d_m or 0.0) for d in device_elements)
            b_dist = _rect_distance(
                dev_x0, dev_y0, dev_x1, dev_y1,
                boiler_el.x_m, boiler_el.y_m, boiler_el.x_m + (boiler_el.w_m or 0.0), boiler_el.y_m + (boiler_el.d_m or 0.0),
            )
            req_b = 0.50
            margin = b_dist - req_b
            verdict_checks.append(
                VerdictCheckSpec(
                    id="chk-boiler",
                    rule_key="check_distance_boiler",
                    available_m=round(b_dist, 2),
                    required_m=req_b,
                    margin_m=round(margin, 2),
                    uncertainty_m=est_unc_m,
                    status=_status_with_uncertainty(margin, est_unc_m),
                    detail=f"{format_m(b_dist, loc, approx=True)} vs {format_m(req_b, loc)}",
                )
            )
        elif scene.target_unit_role == "outdoor" and scene.neighbor_boundary_distance_m is not None:
            nb_d = scene.neighbor_boundary_distance_m
            req_nb = float(primary.get("min_neighbor_distance_m", 3.0))
            margin = nb_d - req_nb
            nb_unc = round(nb_d * (unc_pct / 100.0), 2)
            verdict_checks.append(
                VerdictCheckSpec(
                    id="chk-neighbor",
                    rule_key="check_acoustic_setback",
                    available_m=round(nb_d, 2),
                    required_m=round(req_nb, 2),
                    margin_m=round(margin, 2),
                    uncertainty_m=nb_unc,
                    status=_status_with_uncertainty(margin, nb_unc),
                    detail=f"{format_m(nb_d, loc, approx=True)} vs {format_m(req_nb, loc)}",
                )
            )
    elif feasibility.get("verdict") == "needs_wider_photo" or scene.photo_adequacy == "insufficient_framing":
        verdict_checks.append(
            VerdictCheckSpec(
                id="chk-photo-adequacy",
                rule_key="check_photo_adequacy",
                status="FAIL",
                detail=(
                    scene.missing_context[0]
                    if scene.missing_context
                    else t("lbl_needs_wider_photo", loc)
                ),
            )
        )
    else:
        verdict_checks.append(
            VerdictCheckSpec(
                id="chk-terrain",
                rule_key="check_site_terrain",
                available_m=0.0,
                required_m=1.5,
                margin_m=-1.5,
                uncertainty_m=room_unc_m,
                status="FAIL",
                detail=scene.hard_blockers[0] if scene.hard_blockers else t("lbl_no_valid_zone", loc),
            )
        )

    # Top 3 most critical tape measurements (Step 5a)
    raw_verdict = feasibility.get("verdict", "not_possible")
    if raw_verdict == "needs_wider_photo" or scene.photo_adequacy == "insufficient_framing":
        tape_measurements = [t("tape_retake_wide_photo", loc)]
    elif not has_unit:
        tape_measurements = [t("tape_verify_roof_struct" if is_roof_pv else "tape_verify_slope", loc)]
    elif is_roof_pv:
        tape_measurements = [
            t("tape_verify_roof", loc),
            t("tape_verify_roof_obs", loc),
            t("tape_verify_roof_struct", loc),
        ]
    elif scene.target_unit_role in ("pv_inverter", "pv_battery"):
        tape_measurements = [
            t("tape_verify_pv_wall", loc),
            t("tape_verify_passage", loc),
            t("tape_verify_room", loc),
        ]
    elif scene.target_unit_role == "indoor":
        tape_measurements = [
            t("tape_verify_headroom", loc),
            t("tape_verify_passage", loc),
            t("tape_verify_room", loc),
        ]
    else:
        tape_measurements = [
            t("tape_verify_r290", loc),
            t("tape_verify_boundary", loc),
            t("tape_verify_pad", loc),
        ]

    # Map feasibility verdict to strict Step 5a verdict code
    if raw_verdict == "needs_wider_photo" or scene.photo_adequacy == "insufficient_framing":
        verdict_code: Literal["FITS", "FITS_WITH_PREP", "DOES_NOT_FIT", "NEEDS_WIDER_PHOTO"] = "NEEDS_WIDER_PHOTO"
    elif not has_unit or raw_verdict == "not_possible" or any(c.status == "FAIL" for c in verdict_checks):
        verdict_code = "DOES_NOT_FIT"
    elif raw_verdict == "possible_with_prep" or (primary and primary.get("prep_steps")):
        verdict_code = "FITS_WITH_PREP"
    else:
        verdict_code = "FITS"

    prep_steps = list(primary.get("prep_steps", [])) if has_unit and primary else []

    anchors = [
        ScaleAnchorSpec(
            id=f"anchor-{i + 1}",
            name=anc.object_name,
            size_m=anc.estimated_size_m,
            rationale=anc.rationale,
        )
        for i, anc in enumerate(scene.scale_anchors)
    ]

    return DraughtsmanSceneSpec(
        locale=loc,
        project=t("project_name_pv" if is_pv_role else "project_name", loc),
        date_iso=date.today().isoformat(),
        revision="Rev 1.0",
        px_per_m=px_per_m,
        elevation_px_per_m=elev_px_per_m,
        origin_px={"x": origin_x, "y": origin_y},
        print_scale_label=print_scale,
        elevation_print_scale_label=elev_print_scale,
        room=RoomSpec(
            site_id=scene.site_id,
            title=scene.title,
            unit_role=scene.target_unit_role,
            width_m=round(area_w, 2),
            depth_m=round(area_d, 2),
            ceiling_m=round(scene.ceiling_height_m, 2) if scene.ceiling_height_m else None,
            uncertainty_pct=unc_pct,
            ground_slope_deg=scene.ground_slope_deg,
            neighbor_boundary_distance_m=scene.neighbor_boundary_distance_m,
        ),
        verdict=verdict_code,
        verdict_checks=verdict_checks,
        prep_steps=prep_steps[:3],
        tape_measurements=tape_measurements[:3],
        hard_blockers=scene.hard_blockers[:3],
        elements=elements,
        schedule_rows=schedule_rows,
        device_spec_rows=device_spec_rows,
        scale_anchors=anchors,
        device_summary=device_summary,
    )


STEP1_LLM_SCENE_PROMPT = """You are a technical draughtsman creating the Step 1 `scene.json` specification (single source of truth) for a metric top-down heat pump installation plan.

Output ONLY valid JSON matching the provided `DraughtsmanSceneSpec` schema — NEVER output SVG.

Strict rules for `scene.json`:
1. Every coordinate (`x_m`, `y_m`) is in metres from the inner top-left wall corner `(0, 0)`.
2. Preserve true geometry: circular objects (DHW cylinder tanks, expansion vessels, round downspouts) MUST have `shape="circle"` and exact `diameter_m`. Rectangular cabinets/hydroboxes/boilers have `shape="rect"` with `w_m` and `d_m`.
3. Wall-mounted devices (`mount="wall"`) MUST touch their wall (distance = rear clearance from spec, 0.00–0.05 m). Never float them in the room.
4. Floor devices (`mount="floor"`) must sit fully on the pad if a pad exists.
5. No two solid objects may overlap.
6. Keep `pad` and `service_zone` as separate elements (`service_zone` = device footprint extended by front clearance from manufacturer spec).
7. Describe an obstacle's real colour ONLY in `real_color` (text), never via hazard type.
8. Mark exact datasheet values as `source="manufacturer"` (`uncertainty_m=0.0`) and photo-estimated values as `source="estimated"` with realistic `uncertainty_m`.
"""


def extract_scene_json_with_llm(
    image_path: Path,
    device_spec: dict[str, Any],
    *,
    locale: str = "en",
    model: str = "gemini-4-hydrogen",
) -> DraughtsmanSceneSpec:
    """
    Live LLM Stage 1: ask Gemini to emit ONLY the validated Step 1 `scene.json`
    (never SVG), ready to be validated and rendered deterministically by `blueprint_svg.py`.
    """
    import json
    from google import genai  # Requires google-genai>=3.5.0

    mime, _ = mimetypes.guess_type(str(image_path))
    b64 = base64.b64encode(image_path.read_bytes()).decode("utf-8")
    prompt = (
        f"{STEP1_LLM_SCENE_PROMPT}\n\n"
        f"LOCALE: {normalize_locale(locale)}\n"
        f"DEVICE_SPEC: {json.dumps(device_spec, ensure_ascii=False)}\n"
    )
    client = genai.Client()
    interaction = client.interactions.create(
        model=model,
        input=[
            {"type": "text", "text": prompt},
            {"type": "image", "data": b64, "mime_type": mime or "image/jpeg"},
        ],
        response_format={
            "type": "text",
            "mime_type": "application/json",
            "schema": DraughtsmanSceneSpec.model_json_schema(),
        },
    )
    return DraughtsmanSceneSpec.model_validate_json(interaction.output_text)
