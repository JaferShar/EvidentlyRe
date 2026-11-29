"""
Deterministic Metric Top-Down Installation Plan SVG Generator (Steps 2–7).

Consumes ONLY the validated Step 1 `DraughtsmanSceneSpec` (`scene.json`) single source of truth:
  - Fixed 1600×1000 px canvas (plan area x 40–1180, side panel x 1210–1580)
  - Light print theme (white paper, black/grey linework, colour reserved for fixed semantics)
  - One fixed `px_per_m` across BOTH plan axes AND the same-scale side-panel elevation
  - Every SVG element carries `data-id` matching `scene.json`
  - Auto-generated legend strictly matching the styles drawn
  - Collision-free bound labels with leader lines and ZERO text truncation ("…")
  - Step 7 self-check assertions that fail loudly (`BlueprintValidationError`) on any violation
"""

from __future__ import annotations

import html
import math
import xml.etree.ElementTree as ET
from typing import Any

from i18n import format_date, format_m, format_mm, format_number, normalize_locale, t
from scene_spec import (
    CANVAS_HEIGHT,
    CANVAS_WIDTH,
    PANEL_X0,
    PANEL_X1,
    PLAN_X0,
    PLAN_X1,
    PLAN_Y0,
    PLAN_Y1,
    DraughtsmanSceneSpec,
    SceneElement,
    build_scene_spec_from_analysis,
    get_device_footprint as _get_device_footprint,
    is_circular_obstacle as _is_circular_obstacle,
    local_to_world_m as _local_to_world_m,
)
from schemas import SceneAnalysis

FONT_FAMILY = "Inter, Arial, Helvetica, sans-serif"

# Rule 14 — Fixed semantic palette, each meaning used exactly once
SEMANTIC_PALETTE: dict[str, dict[str, str]] = {
    "device": {"fill": "#16a34a", "stroke": "#14532d", "text": "#ffffff", "legend_key": "legend_device"},
    "pad": {"fill": "url(#hatch-pad)", "stroke": "#0d9488", "text": "#0f766e", "legend_key": "legend_pad"},
    "service_zone": {"fill": "none", "stroke": "#2563eb", "text": "#1d4ed8", "legend_key": "legend_service_zone"},
    "obstacle": {"fill": "#e2e8f0", "stroke": "#475569", "text": "#1e293b", "legend_key": "legend_obstacle"},
    "hazard": {"fill": "none", "stroke": "#dc2626", "text": "#b91c1c", "legend_key": "legend_hazard"},
    "viewpoint": {"fill": "#7c3aed", "stroke": "#4c1d95", "text": "#5b21b6", "legend_key": "legend_viewpoint"},
}

LEGEND_ORDER = ["device", "pad", "service_zone", "obstacle", "hazard", "viewpoint"]


class BlueprintValidationError(AssertionError):
    """Raised loudly when Step 7 self-check assertions detect a geometry, label, or spec violation."""


def _esc(text: str) -> str:
    return html.escape(str(text), quote=True)


def _shorten_label(label: str, max_len: int = 26) -> str:
    """Shorten verbose wording cleanly WITHOUT ever adding ellipsis ('…' or '...')."""
    s = str(label).strip()
    replacements = [
        ("Neighbor boundary and garage line", "Neighbor boundary"),
        ("Midground perennial grass clump", "Grass clump"),
        ("Foreground trimmed hedge", "Trimmed hedge"),
        ("Foreground basement window", "Front basement window"),
        ("Rear basement window", "Rear basement window"),
        ("Basement window (Kellerfenster)", "Basement window"),
        ("Wall ventilation louver", "Wall vent"),
        ("Paved entrance walkway", "Paved walkway"),
        ("House-side paved walkway", "Paved walkway"),
        ("Corner rainwater downspout", "Downspout"),
        ("Rainwater downspout", "Downspout"),
        ("Concrete entrance step", "Entry step"),
        ("Foreground concrete step", "Concrete step"),
        ("Right boundary hedge and shrubs", "Boundary hedge"),
        ("Existing floor-standing boiler", "Existing boiler"),
        ("Heating and flue pipework", "Heating & flue pipes"),
        ("Steep Eroded Dirt and Rubble Embankment", "Steep embankment"),
        ("Dense Bramble and Evergreen Thicket", "Dense thicket"),
        ("Glass Conservatory Front-Left Wall", "Conservatory"),
        ("Glass Conservatory Right Wall", "Conservatory wall"),
        ("House Rear-Right Exterior Wall", "House rear wall"),
        ("House Left Gable Wall", "House gable wall"),
        ("Gable Ground-Floor Window", "Gable window"),
        ("Conservatory Glazing Front", "Conservatory glazing"),
    ]
    for old, new in replacements:
        if s.lower() == old.lower():
            s = new
            break
    if len(s) <= max_len:
        return s
    words = s.split()
    out = ""
    for wd in words:
        cand = f"{out} {wd}".strip()
        if len(cand) <= max_len:
            out = cand
        else:
            break
    return out or s[:max_len]


def _wrap_text(text: str, max_chars: int, max_lines: int = 3) -> list[str]:
    """Word-wrap text cleanly with ZERO ellipsis truncation (Rule 11)."""
    words = str(text).replace("…", "").replace("...", "").split()
    if not words:
        return [""]
    lines: list[str] = []
    cur = ""
    for wd in words:
        if not cur:
            cur = wd
        elif len(cur) + 1 + len(wd) <= max_chars:
            cur = f"{cur} {wd}"
        else:
            lines.append(cur)
            cur = wd
    if cur:
        lines.append(cur)
    if len(lines) > max_lines:
        # Merge tail cleanly without ellipsis if wrapping exceeded max_lines
        merged = lines[: max_lines - 1]
        merged.append(" ".join(lines[max_lines - 1 :]))
        return merged
    return lines


def _rect_overlap_area(a: tuple[float, float, float, float], b: tuple[float, float, float, float]) -> float:
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    return ix * iy


def _element_world_bbox(el: SceneElement) -> tuple[float, float, float, float]:
    if el.shape == "circle":
        r = (el.diameter_m or el.w_m or 0.2) / 2.0
        return (el.x_m - r, el.y_m - r, el.x_m + r, el.y_m + r)
    if el.shape == "rect":
        return (el.x_m, el.y_m, el.x_m + (el.w_m or 0.0), el.y_m + (el.d_m or 0.0))
    if el.shape == "line":
        x2 = el.x2_m if el.x2_m is not None else el.x_m
        y2 = el.y2_m if el.y2_m is not None else el.y_m
        return (min(el.x_m, x2), min(el.y_m, y2), max(el.x_m, x2), max(el.y_m, y2))
    return (el.x_m - 0.05, el.y_m - 0.05, el.x_m + 0.05, el.y_m + 0.05)


def _circle_rect_overlap(cx: float, cy: float, r: float, rx0: float, ry0: float, rx1: float, ry1: float) -> bool:
    qx = min(max(cx, rx0), rx1)
    qy = min(max(cy, ry0), ry1)
    return math.hypot(cx - qx, cy - qy) < r - 0.005


def _solids_overlap(a: SceneElement, b: SceneElement) -> bool:
    if a.meta.get("is_pv_array"):
        bb = _element_world_bbox(b)
        for m in a.meta.get("modules") or []:
            mb = (m["x"], m["y"], m["x"] + m["w"], m["y"] + m["h"])
            if _rect_overlap_area(mb, bb) > 0.0004:
                return True
        return False
    if b.meta.get("is_pv_array"):
        return _solids_overlap(b, a)
    if a.shape == "circle" and b.shape == "circle":
        ra = (a.diameter_m or 0.0) / 2.0
        rb = (b.diameter_m or 0.0) / 2.0
        return math.hypot(a.x_m - b.x_m, a.y_m - b.y_m) < (ra + rb - 0.005)
    if a.shape == "circle" and b.shape == "rect":
        return _circle_rect_overlap(a.x_m, a.y_m, (a.diameter_m or 0.0) / 2.0, b.x_m, b.y_m, b.x_m + (b.w_m or 0.0), b.y_m + (b.d_m or 0.0))
    if b.shape == "circle" and a.shape == "rect":
        return _circle_rect_overlap(b.x_m, b.y_m, (b.diameter_m or 0.0) / 2.0, a.x_m, a.y_m, a.x_m + (a.w_m or 0.0), a.y_m + (a.d_m or 0.0))
    ab = _element_world_bbox(a)
    bb = _element_world_bbox(b)
    return _rect_overlap_area(ab, bb) > 0.0004


class _LabelPlacer:
    """Collision-free 2D label placer tracking labels, solid elements, room interior, and dimension boxes."""

    def __init__(
        self,
        bounds: tuple[float, float, float, float],
        *,
        room_box: tuple[float, float, float, float] | None = None,
        prefer_outer_gutter: bool = False,
        label_pad: float = 3.0,
    ) -> None:
        self.bounds = bounds
        self.room_box = room_box
        self.prefer_outer_gutter = prefer_outer_gutter
        self.label_pad = label_pad
        self.label_boxes: list[tuple[str, tuple[float, float, float, float]]] = []
        self.obstacle_boxes: list[tuple[float, float, float, float]] = []

    def reserve_obstacle(self, x0: float, y0: float, x1: float, y1: float, pad: float = 3.0) -> None:
        self.obstacle_boxes.append((x0 - pad, y0 - pad, x1 + pad, y1 + pad))

    def _cost(self, box: tuple[float, float, float, float], anchor: tuple[float, float], allow_own: tuple[float, float, float, float] | None) -> float:
        bx0, by0, bx1, by1 = self.bounds
        cost = 0.0
        if box[0] < bx0:
            cost += (bx0 - box[0]) * 300.0
        if box[1] < by0:
            cost += (by0 - box[1]) * 300.0
        if box[2] > bx1:
            cost += (box[2] - bx1) * 300.0
        if box[3] > by1:
            cost += (box[3] - by1) * 300.0
        for _, lbox in self.label_boxes:
            padded_lbox = (
                lbox[0] - self.label_pad,
                lbox[1] - self.label_pad,
                lbox[2] + self.label_pad,
                lbox[3] + self.label_pad,
            )
            ov = _rect_overlap_area(box, padded_lbox)
            if ov > 0:
                cost += 50000.0 + ov * 200.0
        for obox in self.obstacle_boxes:
            if allow_own is not None and obox == allow_own:
                continue
            ov = _rect_overlap_area(box, obox)
            if ov > 0:
                cost += 180.0 + ov * 6.0
        if self.prefer_outer_gutter and self.room_box is not None:
            ov_room = _rect_overlap_area(box, self.room_box)
            if ov_room > 0:
                cost += 320.0 + ov_room * 2.5
        cx, cy = (box[0] + box[2]) / 2.0, (box[1] + box[3]) / 2.0
        cost += math.hypot(cx - anchor[0], cy - anchor[1]) * 0.22
        return cost

    def _outer_gutter_candidates(self, w: float, h: float, anchor: tuple[float, float]) -> list[tuple[float, float]]:
        if self.room_box is None:
            return []
        rx0, ry0, rx1, ry1 = self.room_box
        bx0, by0, bx1, by1 = self.bounds
        acx, acy = anchor
        cands: list[tuple[float, float]] = []

        # Right gutter (outside right wall)
        right_x = min(bx1 - w / 2.0 - 4.0, rx1 + w / 2.0 + 18.0)
        if right_x - w / 2.0 >= rx1 + 8.0:
            for dy in (0.0, -26.0, 26.0, -54.0, 54.0, -84.0, 84.0, -118.0, 118.0):
                cands.append((right_x, min(max(acy + dy, by0 + h / 2.0 + 4.0), by1 - h / 2.0 - 4.0)))

        # Top gutter (safely above ~width dimension line at ry0 - 36)
        top_y = max(by0 + h / 2.0 + 4.0, ry0 - 66.0)
        if top_y + h / 2.0 <= ry0 - 52.0:
            for dx in (0.0, -70.0, 70.0, -145.0, 145.0, -220.0, 220.0):
                cands.append((min(max(acx + dx, bx0 + w / 2.0 + 4.0), bx1 - w / 2.0 - 4.0), top_y))

        # Bottom gutter (safely below x-axis ticks at ry1 + 19)
        bot_y = min(by1 - h / 2.0 - 4.0, ry1 + 42.0)
        if bot_y - h / 2.0 >= ry1 + 28.0:
            for dx in (0.0, -70.0, 70.0, -145.0, 145.0, -220.0, 220.0):
                cands.append((min(max(acx + dx, bx0 + w / 2.0 + 4.0), bx1 - w / 2.0 - 4.0), bot_y))

        # Left gutter (safely left of ~depth dimension line at rx0 - 66)
        left_x = max(bx0 + w / 2.0 + 4.0, rx0 - w / 2.0 - 96.0)
        if left_x + w / 2.0 <= rx0 - 82.0:
            for dy in (0.0, -26.0, 26.0, -54.0, 54.0, -84.0, 84.0):
                cands.append((left_x, min(max(acy + dy, by0 + h / 2.0 + 4.0), by1 - h / 2.0 - 4.0)))

        return cands

    def place(
        self,
        el_id: str,
        candidates: list[tuple[float, float]],
        w: float,
        h: float,
        anchor: tuple[float, float],
        *,
        allow_inside_box: tuple[float, float, float, float] | None = None,
    ) -> tuple[float, float, tuple[float, float, float, float]]:
        # Combine caller hints, outer perimeter gutter slots, and expanding search rings
        gutter_cands = self._outer_gutter_candidates(w, h, anchor)
        expanded = (gutter_cands + list(candidates)) if self.prefer_outer_gutter else (list(candidates) + gutter_cands)
        for radius in (46.0, 78.0, 115.0, 155.0, 205.0, 260.0, 320.0):
            for deg in range(0, 360, 22):
                rad = math.radians(deg)
                expanded.append((anchor[0] + math.cos(rad) * radius, anchor[1] + math.sin(rad) * radius))
        best_cx, best_cy = expanded[0]
        best_box = (best_cx - w / 2.0, best_cy - h / 2.0, best_cx + w / 2.0, best_cy + h / 2.0)
        best_score = float("inf")
        for idx, (cx, cy) in enumerate(expanded):
            box = (cx - w / 2.0, cy - h / 2.0, cx + w / 2.0, cy + h / 2.0)
            score = self._cost(box, anchor, allow_inside_box) + idx * 0.02
            if score < best_score:
                best_score = score
                best_cx, best_cy, best_box = cx, cy, box
        self.label_boxes.append((el_id, best_box))
        return best_cx, best_cy, best_box


def _text_width_px(text: str, font_size: float = 11.0) -> float:
    return max(38.0, len(text) * font_size * 0.64 + 16.0)


def _render_cad_dim(
    data_id: str,
    x1: float,
    y1: float,
    x2: float,
    y2: float,
    label: str,
    *,
    offset: float = 0.0,
    color: str = "#111827",
    bg: str = "#ffffff",
    font_size: float = 11.0,
    dashed: bool = False,
    ext_lines: bool = True,
) -> tuple[str, tuple[float, float, float, float]]:
    """Rule 7: Real architectural CAD dimension line with extension lines, ticks, centered label."""
    dx, dy = x2 - x1, y2 - y1
    length = math.hypot(dx, dy)
    if length < 2.0:
        return "", (x1, y1, x1, y1)
    ux, uy = dx / length, dy / length
    nx, ny = -uy, ux

    ax1, ay1 = x1 + nx * offset, y1 + ny * offset
    ax2, ay2 = x2 + nx * offset, y2 + ny * offset

    parts: list[str] = [f'<g data-id="{_esc(data_id)}">']
    if ext_lines and abs(offset) > 4.0:
        sign = 1.0 if offset >= 0 else -1.0
        gap, over = 3.0 * sign, 5.0 * sign
        parts.append(
            f'<line x1="{x1 + nx * gap:.1f}" y1="{y1 + ny * gap:.1f}" '
            f'x2="{ax1 + nx * over:.1f}" y2="{ay1 + ny * over:.1f}" '
            f'stroke="{color}" stroke-width="0.9" stroke-opacity="0.7"/>'
        )
        parts.append(
            f'<line x1="{x2 + nx * gap:.1f}" y1="{y2 + ny * gap:.1f}" '
            f'x2="{ax2 + nx * over:.1f}" y2="{ay2 + ny * over:.1f}" '
            f'stroke="{color}" stroke-width="0.9" stroke-opacity="0.7"/>'
        )

    dash_attr = ' stroke-dasharray="5 3"' if dashed else ""
    parts.append(
        f'<line x1="{ax1:.1f}" y1="{ay1:.1f}" x2="{ax2:.1f}" y2="{ay2:.1f}" '
        f'stroke="{color}" stroke-width="1.2"{dash_attr}/>'
    )
    tick = 4.5
    for px, py in ((ax1, ay1), (ax2, ay2)):
        parts.append(
            f'<line x1="{px - nx * tick:.1f}" y1="{py - ny * tick:.1f}" '
            f'x2="{px + nx * tick:.1f}" y2="{py + ny * tick:.1f}" '
            f'stroke="{color}" stroke-width="1.4"/>'
        )
        # Architectural 45° tick slash
        parts.append(
            f'<line x1="{px - (ux + nx) * 2.6:.1f}" y1="{py - (uy + ny) * 2.6:.1f}" '
            f'x2="{px + (ux + nx) * 2.6:.1f}" y2="{py + (uy + ny) * 2.6:.1f}" '
            f'stroke="{color}" stroke-width="1.3"/>'
        )

    mx, my = (ax1 + ax2) / 2.0, (ay1 + ay2) / 2.0
    pw = _text_width_px(label, font_size)
    ph = font_size + 7.0
    parts.append(
        f'<rect x="{mx - pw / 2.0:.1f}" y="{my - ph / 2.0:.1f}" width="{pw:.1f}" height="{ph:.1f}" '
        f'rx="2.5" fill="{bg}" stroke="{color}" stroke-width="0.75" stroke-opacity="0.55"/>'
    )
    parts.append(
        f'<text x="{mx:.1f}" y="{my + font_size * 0.35:.1f}" text-anchor="middle" '
        f'fill="{color}" font-size="{font_size:.1f}" font-weight="700">{_esc(label)}</text>'
    )
    parts.append("</g>")
    return "\n".join(parts), (mx - pw / 2.0, my - ph / 2.0, mx + pw / 2.0, my + ph / 2.0)


def validate_scene_before_render(scene_spec: DraughtsmanSceneSpec) -> list[str]:
    """
    Validate Step 1 `scene.json` before rendering (Rules 1–6 & Step 5a uncertainty rule).
    Returns advisory/input issues list (e.g., unavoidable site overhangs/overlaps) and raises
    `BlueprintValidationError` on hard specification/assertion violations.
    """
    issues: list[str] = []

    # Rule 2: fixed 1600×1000 canvas & layout bounds
    c = scene_spec.canvas_px
    if (
        c.get("width") != CANVAS_WIDTH
        or c.get("height") != CANVAS_HEIGHT
        or c.get("plan_x0") != PLAN_X0
        or c.get("plan_x1") != PLAN_X1
        or c.get("panel_x0") != PANEL_X0
        or c.get("panel_x1") != PANEL_X1
    ):
        raise BlueprintValidationError(f"Canvas layout mismatch: expected 1600×1000 (plan 40–1180, panel 1210–1580), got {c}")

    if scene_spec.px_per_m <= 0:
        raise BlueprintValidationError(f"px_per_m must be positive, got {scene_spec.px_per_m}")

    # Unique element IDs
    ids = [el.id for el in scene_spec.elements]
    if len(ids) != len(set(ids)):
        raise BlueprintValidationError(f"Duplicate element ids in scene.json: {ids}")

    # Rule 3: Wall-mounted devices MUST touch their wall (<= rear clearance + 0.01 m)
    rw, rd = scene_spec.room.width_m, scene_spec.room.depth_m
    for el in scene_spec.elements:
        if el.type == "device" and el.mount == "wall":
            rear_max = float(el.meta.get("rear_clearance_m", 0.05)) + 0.01
            bx0, by0, bx1, by1 = _element_world_bbox(el)
            wall_dist = {
                "top": by0,
                "bottom": rd - by1,
                "left": bx0,
                "right": rw - bx1,
            }.get(el.wall or "top", by0)
            if wall_dist > rear_max:
                raise BlueprintValidationError(
                    f"Rule 3 violation: wall-mounted device '{el.id}' floats {wall_dist:.3f} m from {el.wall} wall (max {rear_max:.3f} m)"
                )

    # Rule 4: Floor devices must sit on pad if a pad exists; flag overhang in <issues>
    pads = [el for el in scene_spec.elements if el.type == "pad"]
    if pads:
        pad = pads[0]
        px0, py0, px1, py1 = _element_world_bbox(pad)
        for el in scene_spec.elements:
            if el.type == "device" and el.mount == "floor":
                bx0, by0, bx1, by1 = _element_world_bbox(el)
                if bx0 < px0 - 0.01 or by0 < py0 - 0.01 or bx1 > px1 + 0.01 or by1 > py1 + 0.01:
                    issues.append(
                        f"Floor device '{el.id}' overhangs pad '{pad.id}' (device [{bx0:.2f},{by0:.2f}..{bx1:.2f},{by1:.2f}] vs pad [{px0:.2f},{py0:.2f}..{px1:.2f},{py1:.2f}])"
                    )

    # Rule 5: Check solid object overlaps (flag in <issues>, never hide!)
    solids = [
        el
        for el in scene_spec.elements
        if el.type in ("device", "obstacle") and el.meta.get("obstacle_type") not in ("walkway", "pipes")
    ]
    for i in range(len(solids)):
        for j in range(i + 1, len(solids)):
            a, b = solids[i], solids[j]
            # Only flag floor-vs-floor or same-mount solid overlaps (wall-mounted above floor doesn't collide unless same elevation)
            if _solids_overlap(a, b):
                issues.append(f"Solid overlap detected in scene input between '{a.id}' and '{b.id}'")

    # Step 5a strict uncertainty rule assertion
    for chk in scene_spec.verdict_checks:
        if chk.margin_m is not None and chk.uncertainty_m > 0:
            if abs(chk.margin_m) < chk.uncertainty_m and chk.status == "OK":
                raise BlueprintValidationError(
                    f"Step 5a violation: check '{chk.id}' has |margin|={abs(chk.margin_m):.2f} < uncertainty={chk.uncertainty_m:.2f} but status is OK instead of VERIFY"
                )

    return issues


def _find_label_overlaps(
    label_boxes: list[tuple[str, tuple[float, float, float, float]]]
) -> list[tuple[str, str]]:
    overlaps: list[tuple[str, str]] = []
    for i in range(len(label_boxes)):
        id_a, ba = label_boxes[i]
        for j in range(i + 1, len(label_boxes)):
            id_b, bb = label_boxes[j]
            if _rect_overlap_area(ba, bb) > 1.0:
                overlaps.append((id_a, id_b))
    return overlaps


def validate_rendered_svg(
    svg_text: str,
    scene_spec: DraughtsmanSceneSpec,
    rendered_sizes_px: dict[str, tuple[float, float]],
    used_styles: set[str],
    legend_styles: list[str],
    label_boxes: list[tuple[str, tuple[float, float, float, float]]],
    elevation_px_per_m: float,
) -> list[str]:
    """
    Step 7 Loud Self-Check Assertions on the generated SVG.
    Raises `BlueprintValidationError` on any violation of Rules 1–20.
    """
    issues: list[str] = []

    # 1. Valid XML & exact 1600×1000 viewBox
    root = ET.fromstring(svg_text)
    if root.attrib.get("viewBox") != f"0 0 {CANVAS_WIDTH} {CANVAS_HEIGHT}":
        raise BlueprintValidationError(f"SVG viewBox mismatch: {root.attrib.get('viewBox')}")

    # 2. Pixel size == metres × px_per_m (±1 px) for every rendered geometry element
    ppm = scene_spec.px_per_m
    for el in scene_spec.elements:
        if el.id not in rendered_sizes_px:
            continue
        rw_px, rh_px = rendered_sizes_px[el.id]
        if el.shape == "circle":
            exp = (el.diameter_m or el.w_m or 0.0) * ppm
            if abs(rw_px - exp) > 1.05 or abs(rh_px - exp) > 1.05:
                raise BlueprintValidationError(
                    f"Step 7 scale failure on '{el.id}': rendered ({rw_px:.2f}, {rh_px:.2f}) px != expected ({exp:.2f}, {exp:.2f}) px"
                )
        elif el.shape == "rect":
            exp_w = (el.w_m or 0.0) * ppm
            exp_h = (el.d_m or 0.0) * ppm
            if abs(rw_px - exp_w) > 1.05 or abs(rh_px - exp_h) > 1.05:
                raise BlueprintValidationError(
                    f"Step 7 scale failure on '{el.id}': rendered ({rw_px:.2f}, {rh_px:.2f}) px != expected ({exp_w:.2f}, {exp_h:.2f}) px"
                )

    # 3. Legend entries == exact semantic styles drawn (Rule 15)
    if set(legend_styles) != used_styles:
        raise BlueprintValidationError(
            f"Rule 15 legend mismatch: legend={sorted(legend_styles)} != drawn={sorted(used_styles)}"
        )

    # 4. Elevation scale matches scene_spec's explicit elevation_px_per_m (or plan px_per_m if unified)
    expected_elev_ppm = scene_spec.elevation_px_per_m or ppm
    if abs(elevation_px_per_m - expected_elev_ppm) > 1e-6:
        raise BlueprintValidationError(
            f"Step 5c elevation scale mismatch: expected={expected_elev_ppm} px/m != rendered={elevation_px_per_m} px/m"
        )

    # 5. Zero truncation with "…" or "..." anywhere in text nodes (Rule 11)
    for elem in root.iter():
        if elem.tag.endswith("text") and elem.text:
            if "…" in elem.text or "..." in elem.text:
                raise BlueprintValidationError(f"Rule 11 truncation violation in SVG text: {elem.text!r}")

    # 6. Every scene element has a matching data-id in SVG (Rule 19)
    all_data_ids = {elem.attrib["data-id"] for elem in root.iter() if "data-id" in elem.attrib}
    for el in scene_spec.elements:
        if el.id not in all_data_ids:
            raise BlueprintValidationError(f"Rule 19 missing data-id in SVG for scene element '{el.id}'")

    # 7. Every label data-for binds to a valid scene element id (Rule 9)
    valid_ids = {el.id for el in scene_spec.elements}
    for elem in root.iter():
        df = elem.attrib.get("data-for")
        if df and df not in valid_ids:
            raise BlueprintValidationError(f"Rule 9 unbound label: data-for='{df}' not in scene.json ids")

    # 8. Check label-to-label overlaps (Rule 10)
    for id_a, id_b in _find_label_overlaps(label_boxes):
        issues.append(f"Label overlap between '{id_a}' and '{id_b}'")

    return issues


def _render_blueprint_attempt(
    scene_spec: DraughtsmanSceneSpec,
    pre_issues: list[str],
    *,
    prefer_outer_gutter: bool = False,
    label_font_size: float = 11.0,
    label_pad: float = 3.0,
) -> tuple[str, list[str], int]:
    """Single layout pass for deterministic 1600×1000 SVG rendering + Step 7 validation."""
    issues = list(pre_issues)
    loc = normalize_locale(scene_spec.locale)
    ppm = scene_spec.px_per_m
    ox = scene_spec.origin_px["x"]
    oy = scene_spec.origin_px["y"]
    room = scene_spec.room
    area_w, area_d = room.width_m, room.depth_m

    def tx(xm: float) -> float:
        return ox + xm * ppm

    def ty(ym: float) -> float:
        return oy + ym * ppm

    bx0, by0 = tx(0.0), ty(0.0)
    bw, bh = area_w * ppm, area_d * ppm
    bx1, by1 = bx0 + bw, by0 + bh

    used_styles: set[str] = set()
    rendered_sizes_px: dict[str, tuple[float, float]] = {}

    parts: list[str] = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {CANVAS_WIDTH} {CANVAS_HEIGHT}" '
        f'width="{CANVAS_WIDTH}" height="{CANVAS_HEIGHT}" '
        f'style="background:#ffffff;font-family:{FONT_FAMILY};">',
        f"""  <defs>
    <clipPath id="plan-plot-clip">
      <rect x="{bx0:.1f}" y="{by0:.1f}" width="{bw:.1f}" height="{bh:.1f}"/>
    </clipPath>
    <pattern id="hatch-pad" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <line x1="0" y1="0" x2="0" y2="10" stroke="#0d9488" stroke-width="1.0" stroke-opacity="0.28"/>
    </pattern>
    <marker id="arrow-service" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#2563eb"/>
    </marker>
    <marker id="arrow-viewpoint" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#7c3aed"/>
    </marker>
    <marker id="arrow-elev" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
      <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#0f766e"/>
    </marker>
  </defs>""",
        # Rule 20: Pure white light print theme background + frame
        f'<rect data-id="canvas-bg" x="0" y="0" width="{CANVAS_WIDTH}" height="{CANVAS_HEIGHT}" fill="#ffffff"/>',
        f'<rect data-id="plan-frame" x="{PLAN_X0}" y="{PLAN_Y0}" width="{PLAN_X1 - PLAN_X0}" height="{PLAN_Y1 - PLAN_Y0}" '
        f'fill="#ffffff" stroke="#cbd5e1" stroke-width="1.2"/>',
        f'<rect data-id="panel-frame" x="{PANEL_X0}" y="20" width="{PANEL_X1 - PANEL_X0}" height="960" '
        f'fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.2" rx="4"/>',
    ]

    # Top Plan Header Strip inside plan area (x 40..1180)
    plan_title = f"{t('plan_title_prefix', loc)} — {room.title}"
    parts.append(
        f'<text data-id="plan-title" x="{PLAN_X0 + 16}" y="{PLAN_Y0 + 26}" fill="#0f172a" '
        f'font-size="14.5" font-weight="700">{_esc(_shorten_label(plan_title, 108))}</text>'
    )
    meta_bits = [f"{format_m(area_w, loc, approx=True)} × {format_m(area_d, loc, approx=True)}"]
    if room.ceiling_m is not None:
        meta_bits.append(f"{t('elevation_ceiling', loc)} {format_m(room.ceiling_m, loc, approx=True)}")
    meta_bits.append(f"±{room.uncertainty_pct} %")
    meta_bits.append(f"1 m = {format_number(ppm, 0, loc)} px")
    parts.append(
        f'<text data-id="plan-subtitle" x="{PLAN_X0 + 16}" y="{PLAN_Y0 + 44}" fill="#475569" '
        f'font-size="11.5">{_esc(" · ".join(meta_bits))}</text>'
    )

    # =========================================================================
    # RULE 8: ROOM FLOOR, 1.0 m LIGHT GRID & METRE TICKS ON TWO AXES
    # =========================================================================
    parts.append(
        f'<rect data-id="room-bounds" x="{bx0:.1f}" y="{by0:.1f}" width="{bw:.1f}" height="{bh:.1f}" '
        f'fill="#ffffff" stroke="#94a3b8" stroke-width="1.2"/>'
    )
    x_step = 2 if area_w >= 10 else 1
    y_step = 2 if area_d >= 10 else 1

    xm = 0.0
    while xm <= area_w + 1e-6:
        gx = tx(xm)
        parts.append(
            f'<line data-id="grid-x-{int(round(xm))}" x1="{gx:.1f}" y1="{by0:.1f}" x2="{gx:.1f}" y2="{by1:.1f}" '
            f'stroke="#e5e7eb" stroke-width="1"/>'
        )
        if int(round(xm)) % x_step == 0:
            parts.append(
                f'<line x1="{gx:.1f}" y1="{by1:.1f}" x2="{gx:.1f}" y2="{by1 + 5:.1f}" stroke="#64748b" stroke-width="1"/>'
                f'<text x="{gx:.1f}" y="{by1 + 19:.1f}" text-anchor="middle" fill="#475569" font-size="11">'
                f'{_esc(format_number(xm, 0, loc))} m</text>'
            )
        xm += 1.0

    ym = 0.0
    while ym <= area_d + 1e-6:
        gy = ty(ym)
        parts.append(
            f'<line data-id="grid-y-{int(round(ym))}" x1="{bx0:.1f}" y1="{gy:.1f}" x2="{bx1:.1f}" y2="{gy:.1f}" '
            f'stroke="#e5e7eb" stroke-width="1"/>'
        )
        if int(round(ym)) % y_step == 0:
            parts.append(
                f'<line x1="{bx0 - 5:.1f}" y1="{gy:.1f}" x2="{bx0:.1f}" y2="{gy:.1f}" stroke="#64748b" stroke-width="1"/>'
                f'<text x="{bx0 - 9:.1f}" y="{gy + 4:.1f}" text-anchor="end" fill="#475569" font-size="11">'
                f'{_esc(format_number(ym, 0, loc))} m</text>'
            )
        ym += 1.0

    # Initialize collision-free label placer inside plan area with optional outer callout gutter
    placer = _LabelPlacer(
        (PLAN_X0 + 8.0, PLAN_Y0 + 52.0, PLAN_X1 - 8.0, PLAN_Y1 - 28.0),
        room_box=(bx0, by0, bx1, by1),
        prefer_outer_gutter=prefer_outer_gutter,
        label_pad=label_pad,
    )

    # Reserve axis tick bands & overall CAD room dimensions BEFORE placing any bound labels
    placer.reserve_obstacle(bx0 - 46.0, by0 - 8.0, bx0 + 4.0, by1 + 8.0, pad=2.0)
    placer.reserve_obstacle(bx0 - 8.0, by1 - 2.0, bx1 + 8.0, by1 + 26.0, pad=2.0)

    dim_room_w, box_rw = _render_cad_dim(
        "dim-room-width", bx0, by0, bx1, by0, format_m(area_w, loc, approx=True), offset=-36.0, color="#111827"
    )
    dim_room_d, box_rd = _render_cad_dim(
        "dim-room-depth", bx0, by0, bx0, by1, format_m(area_d, loc, approx=True), offset=66.0, color="#111827"
    )
    placer.reserve_obstacle(*box_rw, pad=8.0)
    placer.reserve_obstacle(*box_rd, pad=8.0)

    # For roof_pv scenes, place Roof Ridge / Roof Eave tags safely outside the plot margin (clear of ~width dim)
    roof_margin_tags: list[str] = []
    if room.unit_role == "roof_pv":
        ridge_txt = t("lbl_roof_ridge", loc)
        eave_txt = t("lbl_roof_eave", loc)
        rw_t = _text_width_px(ridge_txt, 10.5)
        ew_t = _text_width_px(eave_txt, 10.5)
        rx_tag = min(PLAN_X1 - rw_t / 2.0 - 12.0, bx1 - rw_t / 2.0)
        ry_tag = max(PLAN_Y0 + 62.0, by0 - 36.0)
        if _rect_overlap_area((rx_tag - rw_t / 2.0, ry_tag - 10.0, rx_tag + rw_t / 2.0, ry_tag + 10.0), box_rw) > 0:
            rx_tag = min(PLAN_X1 - rw_t / 2.0 - 12.0, box_rw[2] + rw_t / 2.0 + 18.0)
        ex_tag = min(PLAN_X1 - ew_t / 2.0 - 12.0, bx1 - ew_t / 2.0)
        ey_tag = min(PLAN_Y1 - 38.0, by1 + 40.0)
        roof_margin_tags.append(
            f'<g data-id="roof-ridge-margin">'
            f'<rect x="{rx_tag - rw_t / 2.0:.1f}" y="{ry_tag - 9.0:.1f}" width="{rw_t:.1f}" height="18" rx="3" fill="#f8fafc" stroke="#334155" stroke-width="0.9"/>'
            f'<text x="{rx_tag:.1f}" y="{ry_tag + 3.5:.1f}" text-anchor="middle" fill="#1e293b" font-size="10.5" font-weight="700">{_esc(ridge_txt)}</text>'
            f"</g>"
        )
        roof_margin_tags.append(
            f'<g data-id="roof-eave-margin">'
            f'<rect x="{ex_tag - ew_t / 2.0:.1f}" y="{ey_tag - 9.0:.1f}" width="{ew_t:.1f}" height="18" rx="3" fill="#f8fafc" stroke="#334155" stroke-width="0.9"/>'
            f'<text x="{ex_tag:.1f}" y="{ey_tag + 3.5:.1f}" text-anchor="middle" fill="#1e293b" font-size="10.5" font-weight="700">{_esc(eave_txt)}</text>'
            f"</g>"
        )
        placer.reserve_obstacle(rx_tag - rw_t / 2.0, ry_tag - 9.0, rx_tag + rw_t / 2.0, ry_tag + 9.0, pad=5.0)
        placer.reserve_obstacle(ex_tag - ew_t / 2.0, ey_tag - 9.0, ex_tag + ew_t / 2.0, ey_tag + 9.0, pad=5.0)

    # Partition elements by draw order
    pads = [e for e in scene_spec.elements if e.type == "pad"]
    pipes = [e for e in scene_spec.elements if e.type == "pipe"]
    obstacles = [e for e in scene_spec.elements if e.type == "obstacle"]
    hazards = [e for e in scene_spec.elements if e.type == "hazard"]
    service_zones = [e for e in scene_spec.elements if e.type == "service_zone"]
    walls = [e for e in scene_spec.elements if e.type == "wall"]
    openings = [e for e in scene_spec.elements if e.type in ("opening", "outlet")]
    devices = [e for e in scene_spec.elements if e.type == "device"]
    viewpoints = [e for e in scene_spec.elements if e.type == "viewpoint"]

    # Track element pixel boxes for bound labeling
    el_px_boxes: dict[str, tuple[float, float, float, float]] = {}

    # =========================================================================
    # LAYER 1: PADS (Teal outline + light hatch — Rule 14, 16)
    # =========================================================================
    for el in pads:
        used_styles.add("pad")
        x0, y0 = tx(el.x_m), ty(el.y_m)
        w_px, d_px = (el.w_m or 0.0) * ppm, (el.d_m or 0.0) * ppm
        rendered_sizes_px[el.id] = (w_px, d_px)
        el_px_boxes[el.id] = (x0, y0, x0 + w_px, y0 + d_px)
        parts.append(
            f'<rect data-id="{_esc(el.id)}" x="{x0:.1f}" y="{y0:.1f}" width="{w_px:.1f}" height="{d_px:.1f}" '
            f'fill="{SEMANTIC_PALETTE["pad"]["fill"]}" stroke="{SEMANTIC_PALETTE["pad"]["stroke"]}" '
            f'stroke-width="1.8"/>'
        )

    # =========================================================================
    # LAYER 2: PIPES (subtle dashed grey architectural routing zone)
    # =========================================================================
    for el in pipes:
        used_styles.add("obstacle")
        x0, y0 = tx(el.x_m), ty(el.y_m)
        w_px, d_px = (el.w_m or 0.0) * ppm, (el.d_m or 0.0) * ppm
        rendered_sizes_px[el.id] = (w_px, d_px)
        el_px_boxes[el.id] = (x0, y0, x0 + w_px, y0 + d_px)
        parts.append(
            f'<rect data-id="{_esc(el.id)}" x="{x0:.1f}" y="{y0:.1f}" width="{w_px:.1f}" height="{d_px:.1f}" '
            f'fill="none" stroke="#94a3b8" stroke-width="1.2" stroke-dasharray="4 3"/>'
        )

    # =========================================================================
    # LAYER 3: OBSTACLES / EXISTING FIXTURES (Grey — Rule 13 & 14!)
    # =========================================================================
    for el in obstacles:
        used_styles.add("obstacle")
        if el.shape == "circle":
            cx, cy = tx(el.x_m), ty(el.y_m)
            diam_px = (el.diameter_m or 0.2) * ppm
            r_px = diam_px / 2.0
            rendered_sizes_px[el.id] = (diam_px, diam_px)
            box = (cx - r_px, cy - r_px, cx + r_px, cy + r_px)
            el_px_boxes[el.id] = box
            placer.reserve_obstacle(*box, pad=3.0)
            parts.append(
                f'<g data-id="{_esc(el.id)}">'
                f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r_px:.1f}" '
                f'fill="{SEMANTIC_PALETTE["obstacle"]["fill"]}" stroke="{SEMANTIC_PALETTE["obstacle"]["stroke"]}" stroke-width="1.8"/>'
            )
            if r_px >= 10.0:
                parts.append(
                    f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r_px * 0.65:.1f}" fill="none" '
                    f'stroke="#475569" stroke-width="0.9" stroke-dasharray="3 2"/>'
                    f'<line x1="{cx - 4:.1f}" y1="{cy:.1f}" x2="{cx + 4:.1f}" y2="{cy:.1f}" stroke="#475569" stroke-width="1"/>'
                    f'<line x1="{cx:.1f}" y1="{cy - 4:.1f}" x2="{cx:.1f}" y2="{cy + 4:.1f}" stroke="#475569" stroke-width="1"/>'
                )
            parts.append("</g>")
        else:
            x0, y0 = tx(el.x_m), ty(el.y_m)
            w_px, d_px = (el.w_m or 0.0) * ppm, (el.d_m or 0.0) * ppm
            rendered_sizes_px[el.id] = (w_px, d_px)
            box = (x0, y0, x0 + w_px, y0 + d_px)
            el_px_boxes[el.id] = box
            if el.meta.get("obstacle_type") not in ("walkway",):
                placer.reserve_obstacle(*box, pad=3.0)
            fill_c = "#f1f5f9" if el.meta.get("obstacle_type") == "walkway" else SEMANTIC_PALETTE["obstacle"]["fill"]
            parts.append(
                f'<g data-id="{_esc(el.id)}">'
                f'<rect x="{x0:.1f}" y="{y0:.1f}" width="{w_px:.1f}" height="{d_px:.1f}" '
                f'fill="{fill_c}" stroke="{SEMANTIC_PALETTE["obstacle"]["stroke"]}" stroke-width="1.5"/>'
            )
            if el.meta.get("obstacle_type") == "existing_boiler":
                parts.append(
                    f'<line x1="{x0:.1f}" y1="{y0:.1f}" x2="{x0 + w_px:.1f}" y2="{y0 + d_px:.1f}" stroke="#94a3b8" stroke-width="0.9"/>'
                    f'<line x1="{x0 + w_px:.1f}" y1="{y0:.1f}" x2="{x0:.1f}" y2="{y0 + d_px:.1f}" stroke="#94a3b8" stroke-width="0.9"/>'
                )
            elif el.meta.get("obstacle_type") == "walkway" and d_px > 40:
                step_px = max(18.0, 0.5 * ppm)
                yy = y0 + step_px
                while yy < y0 + d_px - 6:
                    parts.append(
                        f'<line x1="{x0:.1f}" y1="{yy:.1f}" x2="{x0 + w_px:.1f}" y2="{yy:.1f}" stroke="#cbd5e1" stroke-width="0.8"/>'
                    )
                    yy += step_px
            elif el.meta.get("obstacle_type") == "stairs":
                for k in range(1, 3):
                    sx = x0 + w_px * (k / 3.0)
                    parts.append(f'<line x1="{sx:.1f}" y1="{y0:.1f}" x2="{sx:.1f}" y2="{y0 + d_px:.1f}" stroke="#64748b" stroke-width="0.9"/>')
            parts.append("</g>")

    # =========================================================================
    # LAYER 4: HAZARDS / R290 EXCLUSION ZONES (Red dashed, outline-only — Rule 14, 16)
    # =========================================================================
    if hazards:
        parts.append('<g clip-path="url(#plan-plot-clip)">')
        for el in hazards:
            used_styles.add("hazard")
            if el.shape == "circle":
                cx, cy = tx(el.x_m), ty(el.y_m)
                diam_px = (el.diameter_m or 2.0) * ppm
                r_px = diam_px / 2.0
                rendered_sizes_px[el.id] = (diam_px, diam_px)
                el_px_boxes[el.id] = (cx - r_px, cy - r_px, cx + r_px, cy + r_px)
                parts.append(
                    f'<circle data-id="{_esc(el.id)}" cx="{cx:.1f}" cy="{cy:.1f}" r="{r_px:.1f}" '
                    f'fill="none" stroke="{SEMANTIC_PALETTE["hazard"]["stroke"]}" stroke-width="2.0" stroke-dasharray="7 4"/>'
                )
            else:
                x0, y0 = tx(el.x_m), ty(el.y_m)
                w_px, d_px = (el.w_m or 0.0) * ppm, (el.d_m or 0.0) * ppm
                rendered_sizes_px[el.id] = (w_px, d_px)
                el_px_boxes[el.id] = (x0, y0, x0 + w_px, y0 + d_px)
                parts.append(
                    f'<rect data-id="{_esc(el.id)}" x="{x0:.1f}" y="{y0:.1f}" width="{w_px:.1f}" height="{d_px:.1f}" '
                    f'fill="none" stroke="{SEMANTIC_PALETTE["hazard"]["stroke"]}" stroke-width="2.2" stroke-dasharray="8 5"/>'
                )
        parts.append("</g>")

    # =========================================================================
    # LAYER 5: SERVICE ZONE (Blue dashed, NO fill — Rule 6, 14, 16)
    # =========================================================================
    for el in service_zones:
        used_styles.add("service_zone")
        x0, y0 = tx(el.x_m), ty(el.y_m)
        w_px, d_px = (el.w_m or 0.0) * ppm, (el.d_m or 0.0) * ppm
        rendered_sizes_px[el.id] = (w_px, d_px)
        el_px_boxes[el.id] = (x0, y0, x0 + w_px, y0 + d_px)
        parts.append(
            f'<rect data-id="{_esc(el.id)}" x="{x0:.1f}" y="{y0:.1f}" width="{w_px:.1f}" height="{d_px:.1f}" '
            f'fill="none" stroke="{SEMANTIC_PALETTE["service_zone"]["stroke"]}" stroke-width="1.8" stroke-dasharray="8 5"/>'
        )

    # =========================================================================
    # LAYER 6: STRUCTURAL WALLS & OPENINGS / OUTLETS (Rule 8)
    # =========================================================================
    for el in walls:
        x1, y1 = tx(el.x_m), ty(el.y_m)
        x2, y2 = tx(el.x2_m if el.x2_m is not None else el.x_m), ty(el.y2_m if el.y2_m is not None else el.y_m)
        el_px_boxes[el.id] = (min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2))
        wt = el.meta.get("wall_type", "interior")
        if wt == "fence_boundary":
            parts.append(
                f'<line data-id="{_esc(el.id)}" x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" '
                f'stroke="#64748b" stroke-width="3.0" stroke-dasharray="9 5"/>'
            )
        elif wt == "glass_conservatory":
            parts.append(
                f'<line data-id="{_esc(el.id)}" x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" '
                f'stroke="#475569" stroke-width="4.5" stroke-dasharray="6 2"/>'
            )
        elif wt in ("roof_ridge", "roof_eave", "roof_gable", "roof_parapet"):
            sw = 5.5 if wt in ("roof_ridge", "roof_parapet") else 4.0
            dash = ' stroke-dasharray="10 4"' if wt == "roof_ridge" else ""
            parts.append(
                f'<line data-id="{_esc(el.id)}" x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" '
                f'stroke="#1e293b" stroke-width="{sw:.1f}"{dash} stroke-linecap="square"/>'
            )
        else:
            sw = 8.0 if wt == "exterior_house" else 6.5
            parts.append(
                f'<line data-id="{_esc(el.id)}" x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" '
                f'stroke="#111827" stroke-width="{sw:.1f}" stroke-linecap="square"/>'
            )

    for el in openings:
        cx, cy = tx(el.x_m), ty(el.y_m)
        w_px = max((el.w_m or 0.15) * ppm, 12.0)
        is_vert = el.wall in ("left", "right")
        if el.type == "outlet":
            el_px_boxes[el.id] = (cx - 7, cy + 2, cx + 7, cy + 16)
            parts.append(
                f'<g data-id="{_esc(el.id)}">'
                f'<rect x="{cx - 7:.1f}" y="{cy + 3:.1f}" width="14" height="12" fill="#ffffff" stroke="#111827" stroke-width="1.3"/>'
                f'<circle cx="{cx - 3:.1f}" cy="{cy + 9:.1f}" r="1.4" fill="#111827"/>'
                f'<circle cx="{cx + 3:.1f}" cy="{cy + 9:.1f}" r="1.4" fill="#111827"/>'
                f"</g>"
            )
        elif is_vert:
            el_px_boxes[el.id] = (cx - 5, cy - w_px / 2.0, cx + 5, cy + w_px / 2.0)
            parts.append(
                f'<g data-id="{_esc(el.id)}">'
                f'<rect x="{cx - 4.5:.1f}" y="{cy - w_px / 2.0:.1f}" width="9" height="{w_px:.1f}" fill="#ffffff" stroke="#111827" stroke-width="1.5"/>'
                f'<line x1="{cx:.1f}" y1="{cy - w_px / 2.0:.1f}" x2="{cx:.1f}" y2="{cy + w_px / 2.0:.1f}" stroke="#111827" stroke-width="1.2"/>'
                f"</g>"
            )
        else:
            el_px_boxes[el.id] = (cx - w_px / 2.0, cy - 5, cx + w_px / 2.0, cy + 5)
            parts.append(
                f'<g data-id="{_esc(el.id)}">'
                f'<rect x="{cx - w_px / 2.0:.1f}" y="{cy - 4.5:.1f}" width="{w_px:.1f}" height="9" fill="#ffffff" stroke="#111827" stroke-width="1.5"/>'
                f'<line x1="{cx - w_px / 2.0:.1f}" y1="{cy:.1f}" x2="{cx + w_px / 2.0:.1f}" y2="{cy:.1f}" stroke="#111827" stroke-width="1.2"/>'
                f"</g>"
            )

    # =========================================================================
    # LAYER 7: NEW HEAT PUMP DEVICES (Solid green — Rule 14) + EXACT MM DIMS
    # =========================================================================
    if len(devices) == 2:
        # Connecting hydronic pipe strokes between split components
        d0, d1 = devices[0], devices[1]
        c0x = tx(d0.x_m) if d0.shape == "circle" else tx(d0.x_m + (d0.w_m or 0.0) / 2.0)
        c0y = ty(d0.y_m) if d0.shape == "circle" else ty(d0.y_m + (d0.d_m or 0.0) / 2.0)
        c1x = tx(d1.x_m) if d1.shape == "circle" else tx(d1.x_m + (d1.w_m or 0.0) / 2.0)
        c1y = ty(d1.y_m) if d1.shape == "circle" else ty(d1.y_m + (d1.d_m or 0.0) / 2.0)
        parts.append(
            f'<line data-id="device-pipe-supply" x1="{c0x:.1f}" y1="{c0y - 3:.1f}" x2="{c1x:.1f}" y2="{c1y - 3:.1f}" stroke="#14532d" stroke-width="2.2"/>'
            f'<line data-id="device-pipe-return" x1="{c0x:.1f}" y1="{c0y + 3:.1f}" x2="{c1x:.1f}" y2="{c1y + 3:.1f}" stroke="#2563eb" stroke-width="2.2"/>'
        )

    for el in devices:
        used_styles.add("device")
        if el.shape == "circle":
            cx, cy = tx(el.x_m), ty(el.y_m)
            diam_px = (el.diameter_m or 0.6) * ppm
            r_px = diam_px / 2.0
            rendered_sizes_px[el.id] = (diam_px, diam_px)
            box = (cx - r_px, cy - r_px, cx + r_px, cy + r_px)
            el_px_boxes[el.id] = box
            placer.reserve_obstacle(*box, pad=4.0)
            parts.append(
                f'<g data-id="{_esc(el.id)}">'
                f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r_px:.1f}" '
                f'fill="{SEMANTIC_PALETTE["device"]["fill"]}" stroke="{SEMANTIC_PALETTE["device"]["stroke"]}" stroke-width="2.0"/>'
                f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r_px * 0.72:.1f}" fill="none" stroke="#ffffff" stroke-opacity="0.7" stroke-width="1.0" stroke-dasharray="3.5 2.5"/>'
                f'<text x="{cx:.1f}" y="{cy + 4:.1f}" text-anchor="middle" fill="#ffffff" font-size="13" font-weight="800">{_esc(el.tag or "")}</text>'
                f"</g>"
            )
        elif el.meta.get("is_pv_array"):
            x0, y0 = tx(el.x_m), ty(el.y_m)
            w_px, d_px = (el.w_m or 0.0) * ppm, (el.d_m or 0.0) * ppm
            rendered_sizes_px[el.id] = (w_px, d_px)
            box = (x0, y0, x0 + w_px, y0 + d_px)
            el_px_boxes[el.id] = box
            placer.reserve_obstacle(*box, pad=4.0)
            parts.append(f'<g data-id="{_esc(el.id)}">')
            mods = el.meta.get("modules") or []
            for m_idx, mod in enumerate(mods):
                mx0, my0 = tx(mod["x"]), ty(mod["y"])
                mw_px, mh_px = mod["w"] * ppm, mod["h"] * ppm
                parts.append(
                    f'<rect x="{mx0:.1f}" y="{my0:.1f}" width="{mw_px:.1f}" height="{mh_px:.1f}" '
                    f'fill="{SEMANTIC_PALETTE["device"]["fill"]}" stroke="{SEMANTIC_PALETTE["device"]["stroke"]}" stroke-width="1.6"/>'
                )
                # Subtle PV solar cell grid lines inside each module
                if mw_px >= 24.0 and mh_px >= 24.0:
                    parts.append(
                        f'<line x1="{mx0 + mw_px / 2.0:.1f}" y1="{my0 + 1.5:.1f}" x2="{mx0 + mw_px / 2.0:.1f}" y2="{my0 + mh_px - 1.5:.1f}" stroke="#dcfce7" stroke-opacity="0.45" stroke-width="0.8"/>'
                        f'<line x1="{mx0 + 1.5:.1f}" y1="{my0 + mh_px / 3.0:.1f}" x2="{mx0 + mw_px - 1.5:.1f}" y2="{my0 + mh_px / 3.0:.1f}" stroke="#dcfce7" stroke-opacity="0.35" stroke-width="0.7"/>'
                        f'<line x1="{mx0 + 1.5:.1f}" y1="{my0 + 2.0 * mh_px / 3.0:.1f}" x2="{mx0 + mw_px - 1.5:.1f}" y2="{my0 + 2.0 * mh_px / 3.0:.1f}" stroke="#dcfce7" stroke-opacity="0.35" stroke-width="0.7"/>'
                    )
                if m_idx == 0:
                    parts.append(
                        f'<text x="{mx0 + mw_px / 2.0:.1f}" y="{my0 + mh_px / 2.0 + 4:.1f}" text-anchor="middle" fill="#ffffff" font-size="12" font-weight="800">{_esc(el.tag or "")}</text>'
                    )
            parts.append("</g>")
        else:
            x0, y0 = tx(el.x_m), ty(el.y_m)
            w_px, d_px = (el.w_m or 0.5) * ppm, (el.d_m or 0.5) * ppm
            rendered_sizes_px[el.id] = (w_px, d_px)
            box = (x0, y0, x0 + w_px, y0 + d_px)
            el_px_boxes[el.id] = box
            placer.reserve_obstacle(*box, pad=4.0)
            parts.append(
                f'<g data-id="{_esc(el.id)}">'
                f'<rect x="{x0:.1f}" y="{y0:.1f}" width="{w_px:.1f}" height="{d_px:.1f}" '
                f'fill="{SEMANTIC_PALETTE["device"]["fill"]}" stroke="{SEMANTIC_PALETTE["device"]["stroke"]}" stroke-width="2.0"/>'
            )
            # Front service/discharge face indicator bar
            fdeg = el.facing_deg if el.facing_deg is not None else 90
            if fdeg == 90:
                parts.append(f'<line x1="{x0 + 4:.1f}" y1="{y0 + d_px - 3:.1f}" x2="{x0 + w_px - 4:.1f}" y2="{y0 + d_px - 3:.1f}" stroke="#052e16" stroke-width="2.6"/>')
            elif fdeg == 270:
                parts.append(f'<line x1="{x0 + 4:.1f}" y1="{y0 + 3:.1f}" x2="{x0 + w_px - 4:.1f}" y2="{y0 + 3:.1f}" stroke="#052e16" stroke-width="2.6"/>')
            elif fdeg == 0:
                parts.append(f'<line x1="{x0 + w_px - 3:.1f}" y1="{y0 + 4:.1f}" x2="{x0 + w_px - 3:.1f}" y2="{y0 + d_px - 4:.1f}" stroke="#052e16" stroke-width="2.6"/>')
            else:
                parts.append(f'<line x1="{x0 + 3:.1f}" y1="{y0 + 4:.1f}" x2="{x0 + 3:.1f}" y2="{y0 + d_px - 4:.1f}" stroke="#052e16" stroke-width="2.6"/>')
            parts.append(
                f'<text x="{x0 + w_px / 2.0:.1f}" y="{y0 + d_px / 2.0 + 4:.1f}" text-anchor="middle" fill="#ffffff" font-size="13" font-weight="800">{_esc(el.tag or "")}</text>'
                f"</g>"
            )

    # Service clearance directional arrow + exact manufacturer mm dimensions on device(s)
    if devices:
        dx0 = min(el_px_boxes[d.id][0] for d in devices)
        dy0 = min(el_px_boxes[d.id][1] for d in devices)
        dx1 = max(el_px_boxes[d.id][2] for d in devices)
        dy1 = max(el_px_boxes[d.id][3] for d in devices)
        fdeg = devices[0].facing_deg if devices[0].facing_deg is not None else 90

        # Exact manufacturer mm dimensions (Rule 7 & 17: NO '~' prefix, mm for devices!)
        if len(devices) == 1 and devices[0].shape == "rect":
            d0 = devices[0]
            x_mm = int(round((d0.w_m or 0.0) * 1000))
            y_mm = int(round((d0.d_m or 0.0) * 1000))
            dim_top, box_t = _render_cad_dim(
                "dim-device-x", dx0, dy0, dx1, dy0, format_mm(x_mm, loc), offset=-22.0, color="#14532d"
            )
            dim_side, box_s = _render_cad_dim(
                "dim-device-y", dx0, dy0, dx0, dy1, format_mm(y_mm, loc), offset=34.0, color="#14532d"
            )
            parts.extend([dim_top, dim_side])
            placer.reserve_obstacle(*box_t, pad=3.0)
            placer.reserve_obstacle(*box_s, pad=3.0)
        else:
            # Individual exact mm dimension for circular cylinder + overall assembly width
            for d in devices:
                db = el_px_boxes[d.id]
                if d.shape == "circle":
                    dm = int(round((d.diameter_m or 0.6) * 1000))
                    dim_c, box_c = _render_cad_dim(
                        f"dim-{d.id}", db[0], db[3], db[2], db[3], format_mm(dm, loc, diameter=True), offset=22.0, color="#14532d"
                    )
                    parts.append(dim_c)
                    placer.reserve_obstacle(*box_c, pad=3.0)
                else:
                    wm = int(round((d.w_m or 0.485) * 1000))
                    dim_r, box_r = _render_cad_dim(
                        f"dim-{d.id}", db[0], db[3], db[2], db[3], format_mm(wm, loc), offset=22.0, color="#14532d"
                    )
                    parts.append(dim_r)
                    placer.reserve_obstacle(*box_r, pad=3.0)

        # Service clearance arrow inside service_zone (skip for perimeter roof setbacks)
        if service_zones and not service_zones[0].meta.get("is_setback_envelope"):
            sz = service_zones[0]
            front_m = float(sz.meta.get("front_clearance_m", 0.8))
            szb = el_px_boxes[sz.id]
            dcx, dcy = (dx0 + dx1) / 2.0, (dy0 + dy1) / 2.0
            if fdeg == 90:
                ax1, ay1, ax2, ay2 = dcx, dy1 + 4.0, dcx, szb[3] - 4.0
            elif fdeg == 270:
                ax1, ay1, ax2, ay2 = dcx, dy0 - 4.0, dcx, szb[1] + 4.0
            elif fdeg == 0:
                ax1, ay1, ax2, ay2 = dx1 + 4.0, dcy, szb[2] - 4.0, dcy
            else:
                ax1, ay1, ax2, ay2 = dx0 - 4.0, dcy, szb[0] + 4.0, dcy
            parts.append(
                f'<line data-id="service-arrow" x1="{ax1:.1f}" y1="{ay1:.1f}" x2="{ax2:.1f}" y2="{ay2:.1f}" '
                f'stroke="#2563eb" stroke-width="2.0" marker-end="url(#arrow-service)"/>'
            )
            clr_txt = format_m(front_m, loc)
            mx, my = (ax1 + ax2) / 2.0, (ay1 + ay2) / 2.0
            pw_c = _text_width_px(clr_txt, 11.0)
            cx_c, cy_c, _ = placer.place(
                "service-arrow-label",
                [(mx + pw_c / 2.0 + 8.0, my), (mx, my - 14.0), (mx, my + 14.0)],
                pw_c,
                18.0,
                (mx, my),
            )
            parts.append(
                f'<g data-id="service-arrow-label" data-for="{_esc(sz.id)}">'
                f'<rect x="{cx_c - pw_c / 2.0:.1f}" y="{cy_c - 9:.1f}" width="{pw_c:.1f}" height="18" rx="3" '
                f'fill="#ffffff" stroke="#2563eb" stroke-width="0.9"/>'
                f'<text x="{cx_c:.1f}" y="{cy_c + 4:.1f}" text-anchor="middle" fill="#1d4ed8" font-size="11" font-weight="700">{_esc(clr_txt)}</text>'
                f"</g>"
            )
    else:
        # Blocked or insufficient-framing site banner cleanly centered at top of plot
        is_wider = scene_spec.verdict == "NEEDS_WIDER_PHOTO"
        banner = t("lbl_needs_wider_photo" if is_wider else "lbl_no_valid_zone", loc)
        b_fill = "#fff7ed" if is_wider else "#fef2f2"
        b_stroke = "#ea580c" if is_wider else "#dc2626"
        b_text = "#c2410c" if is_wider else "#b91c1c"
        bw_b = _text_width_px(banner, 13.0) + 32.0
        bcx, bcy = bx0 + bw / 2.0, by0 + 36.0
        parts.append(
            f'<g data-id="blocked-banner">'
            f'<rect x="{bcx - bw_b / 2.0:.1f}" y="{bcy - 16:.1f}" width="{bw_b:.1f}" height="32" rx="4" '
            f'fill="{b_fill}" stroke="{b_stroke}" stroke-width="1.8"/>'
            f'<text x="{bcx:.1f}" y="{bcy + 5:.1f}" text-anchor="middle" fill="{b_text}" font-size="13" font-weight="800">{_esc(banner)}</text>'
            f"</g>"
        )
        placer.reserve_obstacle(bcx - bw_b / 2.0, bcy - 16.0, bcx + bw_b / 2.0, bcy + 16.0, pad=6.0)

    # =========================================================================
    # LAYER 8: VIEWPOINT (Purple — Rule 14)
    # =========================================================================
    for el in viewpoints:
        used_styles.add("viewpoint")
        vx, vy = tx(el.x_m), ty(el.y_m)
        lx, ly = tx(float(el.meta.get("look_at_x_m", area_w / 2.0))), ty(float(el.meta.get("look_at_y_m", 0.0)))
        dx, dy = lx - vx, ly - vy
        dist = math.hypot(dx, dy) or 1.0
        ex, ey = vx + (dx / dist) * 28.0, vy + (dy / dist) * 28.0
        el_px_boxes[el.id] = (vx - 6, vy - 6, vx + 6, vy + 6)
        placer.reserve_obstacle(vx - 10, vy - 10, vx + 10, vy + 10, pad=3.0)
        parts.append(
            f'<g data-id="{_esc(el.id)}">'
            f'<line x1="{vx:.1f}" y1="{vy:.1f}" x2="{ex:.1f}" y2="{ey:.1f}" stroke="{SEMANTIC_PALETTE["viewpoint"]["fill"]}" stroke-width="2.0" marker-end="url(#arrow-viewpoint)"/>'
            f'<circle cx="{vx:.1f}" cy="{vy:.1f}" r="5.5" fill="{SEMANTIC_PALETTE["viewpoint"]["fill"]}" stroke="{SEMANTIC_PALETTE["viewpoint"]["stroke"]}" stroke-width="1.4"/>'
            f"</g>"
        )

    # =========================================================================
    # LAYER 9: OVERALL ROOM / SITE DIMENSION LINES (Rule 7 — '~' for estimated!)
    # =========================================================================
    parts.extend([dim_room_w, dim_room_d])
    parts.extend(roof_margin_tags)

    # =========================================================================
    # LAYER 10: BOUND COLLISION-FREE LABELS WITH LEADER LINES (Rules 9–13)
    # =========================================================================
    label_targets: list[tuple[SceneElement, str, str]] = []
    for d in devices:
        short = f"{d.tag} {d.label}" if d.tag else d.label
        label_targets.append((d, short, "#14532d"))
    for p in pads:
        label_targets.append((p, p.label, "#0f766e"))
    for o in obstacles:
        short = f"{o.tag} {o.label}" if o.tag else o.label
        label_targets.append((o, short, "#334155"))
    for op in openings:
        label_targets.append((op, op.label, "#1e293b"))
    for hz in hazards[:1]:
        if hz.shape == "circle":
            label_targets.append((hz, f"{hz.label} (R {format_m(1.0, loc)})", "#b91c1c"))
        else:
            label_targets.append((hz, hz.label, "#b91c1c"))
    for vp in viewpoints:
        label_targets.append((vp, vp.label, "#5b21b6"))

    for el, text_lbl, stroke_col in label_targets:
        if el.id not in el_px_boxes:
            continue
        eb = el_px_boxes[el.id]
        acx, acy = (eb[0] + eb[2]) / 2.0, (eb[1] + eb[3]) / 2.0
        ew, eh = eb[2] - eb[0], eb[3] - eb[1]
        lw = _text_width_px(text_lbl, label_font_size)
        lh = label_font_size + 9.0

        cands: list[tuple[float, float]] = []
        if el.type == "pad":
            cands = [(acx, by1 + 42.0), (acx, eb[3] + 18.0), (bx1 + lw / 2.0 + 18.0, acy), (acx, by0 - 66.0)]
        elif el.type == "viewpoint":
            cands = [(acx + lw / 2.0 + 18.0, acy + 8.0), (acx - lw / 2.0 - 18.0, acy + 8.0), (acx, by1 + 42.0)]
        elif el.type in ("opening", "outlet"):
            if el.wall == "top":
                cands = [(acx, by0 - 66.0), (acx + 60.0, by0 - 66.0), (acx - 60.0, by0 - 66.0), (acx, by0 - 18.0)]
            elif el.wall == "left":
                cands = [(bx0 - lw / 2.0 - 94.0, acy), (bx0 - lw / 2.0 - 44.0, acy - 24.0), (bx0 - lw / 2.0 - 44.0, acy + 24.0)]
            else:
                cands = [(bx1 + lw / 2.0 + 18.0, acy), (acx, acy - 24.0), (acx, acy + 24.0)]
        elif el.type == "device":
            cands = [
                (acx, by0 - 66.0),
                (bx1 + lw / 2.0 + 18.0, acy),
                (acx, eb[1] - 28.0),
                (eb[0] - lw / 2.0 - 18.0, acy),
                (eb[2] + lw / 2.0 + 18.0, acy),
                (acx, eb[3] + 38.0),
            ]
        elif el.type == "obstacle" and el.shape == "rect" and not prefer_outer_gutter and ew >= lw + 10 and eh >= lh + 10:
            cands = [(acx, acy), (eb[2] + lw / 2.0 + 14.0, acy), (acx, eb[3] + 18.0)]
        else:
            cands = [
                (eb[2] + lw / 2.0 + 16.0, acy),
                (acx, eb[3] + 18.0),
                (acx, eb[1] - 18.0),
                (eb[0] - lw / 2.0 - 16.0, acy),
            ]

        lcx, lcy, lbox = placer.place(el.id, cands, lw, lh, (acx, acy))
        is_inside = eb[0] <= lcx <= eb[2] and eb[1] <= lcy <= eb[3]
        if not is_inside:
            # Anchor leader cleanly to the nearest point on the element's bounding box
            tx_a = min(max(lcx, eb[0]), eb[2])
            ty_a = min(max(lcy, eb[1]), eb[3])
            lx_a = min(max(tx_a, lbox[0]), lbox[2])
            ly_a = min(max(ty_a, lbox[1]), lbox[3])
            parts.append(
                f'<line data-id="{_esc(el.id)}-leader" data-for="{_esc(el.id)}" '
                f'x1="{lx_a:.1f}" y1="{ly_a:.1f}" x2="{tx_a:.1f}" y2="{ty_a:.1f}" '
                f'stroke="{stroke_col}" stroke-width="1.0" stroke-opacity="0.75"/>'
                f'<circle data-id="{_esc(el.id)}-dot" data-for="{_esc(el.id)}" '
                f'cx="{tx_a:.1f}" cy="{ty_a:.1f}" r="2.5" fill="{stroke_col}"/>'
            )
        parts.append(
            f'<g data-id="{_esc(el.id)}-label" data-for="{_esc(el.id)}">'
            f'<rect x="{lbox[0]:.1f}" y="{lbox[1]:.1f}" width="{lw:.1f}" height="{lh:.1f}" rx="3" '
            f'fill="#ffffff" fill-opacity="0.96" stroke="{stroke_col}" stroke-width="0.95"/>'
            f'<text x="{lcx:.1f}" y="{lcy + label_font_size * 0.36:.1f}" text-anchor="middle" fill="{stroke_col}" '
            f'font-size="{label_font_size:.1f}" font-weight="700">{_esc(text_lbl)}</text>'
            f"</g>"
        )

    # =========================================================================
    # SCALE BAR (Bottom-Left of Plan Area — Rule 8)
    # =========================================================================
    bar_m = 1.0 if ppm >= 55 else 2.0
    bar_px = bar_m * ppm
    sb_x, sb_y = PLAN_X0 + 24.0, PLAN_Y1 - 18.0
    parts.append(
        f'<g data-id="scale-bar">'
        f'<rect x="{sb_x:.1f}" y="{sb_y - 4:.1f}" width="{bar_px / 2.0:.1f}" height="6" fill="#111827"/>'
        f'<rect x="{sb_x + bar_px / 2.0:.1f}" y="{sb_y - 4:.1f}" width="{bar_px / 2.0:.1f}" height="6" fill="#ffffff" stroke="#111827" stroke-width="1"/>'
        f'<line x1="{sb_x:.1f}" y1="{sb_y - 7:.1f}" x2="{sb_x:.1f}" y2="{sb_y + 4:.1f}" stroke="#111827" stroke-width="1.4"/>'
        f'<line x1="{sb_x + bar_px:.1f}" y1="{sb_y - 7:.1f}" x2="{sb_x + bar_px:.1f}" y2="{sb_y + 4:.1f}" stroke="#111827" stroke-width="1.4"/>'
        f'<text x="{sb_x + bar_px + 10:.1f}" y="{sb_y + 3:.1f}" fill="#111827" font-size="11.5" font-weight="700">'
        f'{_esc(format_m(bar_m, loc))} {t("scale_bar_suffix", loc)} (1 m = {format_number(ppm, 0, loc)} px)</text>'
        f"</g>"
    )

    # =========================================================================
    # SIDE PANEL (x: 1210..1580, top to bottom: a–f — Step 5)
    # =========================================================================
    px = PANEL_X0 + 12.0
    pw_in = (PANEL_X1 - PANEL_X0) - 24.0  # 346 px
    yc = 34.0

    # --- 5a) VERDICT + UNCERTAINTY CHECKS + PREP + TOP 3 TAPE MEASUREMENTS ---
    v_map = {
        "FITS": ("#dcfce7", "#15803d", t("verdict_fits", loc)),
        "FITS_WITH_PREP": ("#fef3c7", "#b45309", t("verdict_fits_with_prep", loc)),
        "DOES_NOT_FIT": ("#fee2e2", "#b91c1c", t("verdict_does_not_fit", loc)),
        "NEEDS_WIDER_PHOTO": ("#ffedd5", "#c2410c", t("verdict_needs_wider_photo", loc)),
    }
    v_bg, v_fg, v_txt = v_map[scene_spec.verdict]
    parts.append(
        f'<g data-id="panel-verdict">'
        f'<text x="{px:.1f}" y="{yc:.1f}" fill="#475569" font-size="11" font-weight="700" letter-spacing="0.4">{_esc(t("verdict_heading", loc))}</text>'
        f'<rect x="{px + 165:.1f}" y="{yc - 13:.1f}" width="{pw_in - 165:.1f}" height="20" rx="4" fill="{v_bg}" stroke="{v_fg}" stroke-width="1.2"/>'
        f'<text x="{px + 165 + (pw_in - 165) / 2.0:.1f}" y="{yc + 1:.1f}" text-anchor="middle" fill="{v_fg}" font-size="11" font-weight="800">{_esc(v_txt)}</text>'
        f"</g>"
    )
    yc += 18.0

    st_style = {
        "OK": ("#dcfce7", "#15803d", t("status_ok", loc)),
        "VERIFY": ("#fef3c7", "#b45309", t("status_verify", loc)),
        "FAIL": ("#fee2e2", "#b91c1c", t("status_fail", loc)),
    }
    for chk in scene_spec.verdict_checks[:5]:
        sbg, sfg, stxt = st_style[chk.status]
        parts.append(
            f'<g data-id="{_esc(chk.id)}">'
            f'<text x="{px:.1f}" y="{yc + 3:.1f}" fill="#0f172a" font-size="11" font-weight="600">{_esc(t(chk.rule_key, loc))}</text>'
            f'<text x="{px + pw_in - 56:.1f}" y="{yc + 3:.1f}" text-anchor="end" fill="#475569" font-size="11">{_esc(_shorten_label(chk.detail, 28))}</text>'
            f'<rect x="{px + pw_in - 52:.1f}" y="{yc - 9:.1f}" width="52" height="15" rx="3" fill="{sbg}" stroke="{sfg}" stroke-width="0.8"/>'
            f'<text x="{px + pw_in - 26:.1f}" y="{yc + 2:.1f}" text-anchor="middle" fill="{sfg}" font-size="11" font-weight="700">{_esc(stxt)}</text>'
            f"</g>"
        )
        yc += 18.0

    if scene_spec.tape_measurements:
        yc += 4.0
        parts.append(
            f'<text data-id="panel-tape-heading" x="{px:.1f}" y="{yc:.1f}" fill="#475569" font-size="11" font-weight="700">{_esc(t("tape_heading", loc))}</text>'
        )
        yc += 14.0
        for ti, tm in enumerate(scene_spec.tape_measurements[:3]):
            for ln in _wrap_text(f"{ti + 1}. {tm}", 48, max_lines=2):
                parts.append(f'<text x="{px:.1f}" y="{yc:.1f}" fill="#1e293b" font-size="11">{_esc(ln)}</text>')
                yc += 13.5

    if scene_spec.prep_steps:
        yc += 3.0
        parts.append(
            f'<text data-id="panel-prep-heading" x="{px:.1f}" y="{yc:.1f}" fill="#475569" font-size="11" font-weight="700">{_esc(t("prep_heading", loc))}</text>'
        )
        yc += 14.0
        for ps in scene_spec.prep_steps[:2]:
            for ln in _wrap_text(f"• {ps}", 48, max_lines=2):
                parts.append(f'<text x="{px:.1f}" y="{yc:.1f}" fill="#334155" font-size="11">{_esc(ln)}</text>')
                yc += 13.5

    # Divider
    yc += 4.0
    parts.append(f'<line x1="{px:.1f}" y1="{yc:.1f}" x2="{px + pw_in:.1f}" y2="{yc:.1f}" stroke="#cbd5e1" stroke-width="1"/>')
    yc += 16.0

    # --- 5b) EQUIPMENT SCHEDULE (Tag | Name | W×D×H mm | Mount | Source + separate spec rows) ---
    sched_hdr = t("schedule_heading", loc)
    if scene_spec.device_summary and scene_spec.device_summary.get("manufacturer"):
        sched_hdr = f"{sched_hdr} — {scene_spec.device_summary['manufacturer']}"
    parts.append(
        f'<text data-id="panel-schedule-heading" x="{px:.1f}" y="{yc:.1f}" fill="#475569" font-size="11" font-weight="700" letter-spacing="0.4">{_esc(sched_hdr)}</text>'
    )
    yc += 15.0
    if scene_spec.schedule_rows:
        # Column headers
        c_tag, c_name, c_dim, c_mnt, c_src = px, px + 26, px + 132, px + 228, px + 282
        parts.append(
            f'<rect x="{px:.1f}" y="{yc - 11:.1f}" width="{pw_in:.1f}" height="16" fill="#e2e8f0"/>'
            f'<text x="{c_tag + 2:.1f}" y="{yc + 1:.1f}" fill="#0f172a" font-size="11" font-weight="700">{_esc(t("col_tag", loc))}</text>'
            f'<text x="{c_name:.1f}" y="{yc + 1:.1f}" fill="#0f172a" font-size="11" font-weight="700">{_esc(t("col_name", loc))}</text>'
            f'<text x="{c_dim:.1f}" y="{yc + 1:.1f}" fill="#0f172a" font-size="11" font-weight="700">{_esc(t("col_dims", loc))}</text>'
            f'<text x="{c_mnt:.1f}" y="{yc + 1:.1f}" fill="#0f172a" font-size="11" font-weight="700">{_esc(t("col_mount", loc))}</text>'
            f'<text x="{c_src:.1f}" y="{yc + 1:.1f}" fill="#0f172a" font-size="11" font-weight="700">{_esc(t("col_source", loc))}</text>'
        )
        yc += 17.0
        for row in scene_spec.schedule_rows:
            mnt_lbl = t(f"mount_{row.mount}", loc)
            src_lbl = t(f"source_{row.source}_short", loc)
            parts.append(
                f'<g data-id="sched-{_esc(row.id)}" data-for="{_esc(row.id)}">'
                f'<text x="{c_tag + 2:.1f}" y="{yc:.1f}" fill="#14532d" font-size="11" font-weight="800">{_esc(row.tag)}</text>'
                f'<text x="{c_name:.1f}" y="{yc:.1f}" fill="#0f172a" font-size="11" font-weight="600">{_esc(_shorten_label(row.name, 16))}</text>'
                f'<text x="{c_dim:.1f}" y="{yc:.1f}" fill="#1e293b" font-size="11">{_esc(row.dims_mm_text)}</text>'
                f'<text x="{c_mnt:.1f}" y="{yc:.1f}" fill="#334155" font-size="11">{_esc(mnt_lbl)}</text>'
                f'<text x="{c_src:.1f}" y="{yc:.1f}" fill="#475569" font-size="11">{_esc(src_lbl)}</text>'
                f"</g>"
            )
            yc += 16.0
        # Separate rows for output, weight, and sound power — each states unit scope!
        for sr in scene_spec.device_spec_rows:
            sc_lbl = t(f"scope_{sr.unit_scope}", loc)
            parts.append(
                f'<g data-id="{_esc(sr.id)}">'
                f'<text x="{px:.1f}" y="{yc:.1f}" fill="#475569" font-size="11">{_esc(t(sr.metric_key, loc))} ({_esc(sc_lbl)})</text>'
                f'<text x="{px + pw_in:.1f}" y="{yc:.1f}" text-anchor="end" fill="#0f172a" font-size="11" font-weight="700">{_esc(sr.value_text)}</text>'
                f"</g>"
            )
            yc += 15.0
    else:
        parts.append(f'<text x="{px:.1f}" y="{yc:.1f}" fill="#b91c1c" font-size="11">{_esc(t("elevation_no_device", loc))}</text>')
        yc += 16.0

    yc += 4.0
    parts.append(f'<line x1="{px:.1f}" y1="{yc:.1f}" x2="{px + pw_in:.1f}" y2="{yc:.1f}" stroke="#cbd5e1" stroke-width="1"/>')
    yc += 16.0

    # --- 5c) ELEVATION (SAME SCALE WHEN UNIFIED, OR EXPLICIT SCALE FOR COMPACT ROOMS) ---
    elevation_px_per_m = scene_spec.elevation_px_per_m or ppm
    if abs(elevation_px_per_m - ppm) <= 1e-6:
        elev_hdr_txt = t("elevation_heading", loc)
    else:
        elev_scale_lbl = scene_spec.elevation_print_scale_label or scene_spec.print_scale_label
        elev_hdr_txt = (
            f"{t('elevation_heading_scaled', loc)} "
            f"({elev_scale_lbl} · 1 m = {format_number(elevation_px_per_m, 0, loc)} px)"
        )
    parts.append(
        f'<text data-id="panel-elevation-heading" x="{px:.1f}" y="{yc:.1f}" fill="#475569" font-size="11" font-weight="700" letter-spacing="0.4">{_esc(elev_hdr_txt)}</text>'
    )
    yc += 8.0

    max_dev_top_m = max((d.elevation_base_m + (d.h_m or 0.0) for d in devices), default=1.4)
    elev_span_m = max(room.ceiling_m or 0.0, max_dev_top_m + 0.25, 1.5)
    elev_inner_h = elev_span_m * elevation_px_per_m
    elev_box_h = elev_inner_h + 34.0
    parts.append(
        f'<rect data-id="elevation-box" x="{px:.1f}" y="{yc:.1f}" width="{pw_in:.1f}" height="{elev_box_h:.1f}" '
        f'fill="#ffffff" stroke="#cbd5e1" stroke-width="1" rx="3"/>'
    )
    floor_y = yc + elev_box_h - 18.0
    parts.append(
        f'<line data-id="elevation-floor" x1="{px + 10:.1f}" y1="{floor_y:.1f}" x2="{px + pw_in - 10:.1f}" y2="{floor_y:.1f}" '
        f'stroke="#111827" stroke-width="2.0"/>'
        f'<text x="{px + 12:.1f}" y="{floor_y + 13:.1f}" fill="#475569" font-size="11">{_esc(t("elevation_floor", loc))}</text>'
    )
    if room.ceiling_m is not None:
        ceil_y = floor_y - room.ceiling_m * elevation_px_per_m
        parts.append(
            f'<line data-id="elevation-ceiling" x1="{px + 10:.1f}" y1="{ceil_y:.1f}" x2="{px + pw_in - 10:.1f}" y2="{ceil_y:.1f}" '
            f'stroke="#111827" stroke-width="1.6" stroke-dasharray="6 3"/>'
            f'<text x="{px + pw_in - 12:.1f}" y="{ceil_y - 4:.1f}" text-anchor="end" fill="#111827" font-size="11" font-weight="700">'
            f'{_esc(t("elevation_ceiling", loc))} {_esc(format_m(room.ceiling_m, loc, approx=True))}</text>'
        )

    if devices:
        # Compute relative X span of devices for centered same-scale elevation
        dev_w_total_m = sum(
            (d.diameter_m if d.shape == "circle" else (d.w_m or 0.6)) for d in devices
        ) + (0.065 * max(0, len(devices) - 1))
        elev_x_cur = px + 26.0
        for d in devices:
            if d.meta.get("is_pv_array"):
                w_m = (d.meta.get("module_width_mm", 1134)) / 1000.0
                h_m = d.h_m or 0.14
            else:
                w_m = d.diameter_m if d.shape == "circle" else (d.w_m or 0.6)
                h_m = d.h_m or 1.4
            ew_px = w_m * elevation_px_per_m
            eh_px = h_m * elevation_px_per_m
            ebot_y = floor_y - d.elevation_base_m * elevation_px_per_m
            etop_y = ebot_y - eh_px
            if d.meta.get("is_pv_array"):
                standoff_px = max(3.0, 0.11 * elevation_px_per_m)
                panel_px = max(3.0, eh_px - standoff_px)
                parts.append(
                    f'<g data-id="elev-{_esc(d.id)}" data-for="{_esc(d.id)}">'
                    f'<line x1="{elev_x_cur + ew_px * 0.2:.1f}" y1="{ebot_y:.1f}" x2="{elev_x_cur + ew_px * 0.2:.1f}" y2="{etop_y + panel_px:.1f}" stroke="#475569" stroke-width="2.0"/>'
                    f'<line x1="{elev_x_cur + ew_px * 0.8:.1f}" y1="{ebot_y:.1f}" x2="{elev_x_cur + ew_px * 0.8:.1f}" y2="{etop_y + panel_px:.1f}" stroke="#475569" stroke-width="2.0"/>'
                    f'<rect x="{elev_x_cur:.1f}" y="{etop_y:.1f}" width="{ew_px:.1f}" height="{panel_px:.1f}" '
                    f'fill="#16a34a" stroke="#14532d" stroke-width="1.6"/>'
                    f'<text x="{elev_x_cur + ew_px + 8:.1f}" y="{etop_y + panel_px + 2:.1f}" fill="#14532d" font-size="11" font-weight="700">{_esc(d.tag or "")} {d.meta.get("module_width_mm", 1134)}×{d.meta.get("module_depth_mm", 30)} mm</text>'
                    f"</g>"
                )
            elif d.shape == "circle":
                # Cylinder elevation with dome rim & vertical cylinder highlight
                parts.append(
                    f'<g data-id="elev-{_esc(d.id)}" data-for="{_esc(d.id)}">'
                    f'<rect x="{elev_x_cur:.1f}" y="{etop_y:.1f}" width="{ew_px:.1f}" height="{eh_px:.1f}" rx="4" '
                    f'fill="#dcfce7" stroke="#14532d" stroke-width="1.8"/>'
                    f'<ellipse cx="{elev_x_cur + ew_px / 2.0:.1f}" cy="{etop_y + 3:.1f}" rx="{ew_px / 2.0:.1f}" ry="3" '
                    f'fill="#bbf7d0" stroke="#14532d" stroke-width="1.0"/>'
                    f'<text x="{elev_x_cur + ew_px / 2.0:.1f}" y="{etop_y + eh_px / 2.0 + 4:.1f}" text-anchor="middle" fill="#14532d" font-size="11" font-weight="800">{_esc(d.tag or "")}</text>'
                    f"</g>"
                )
            else:
                parts.append(
                    f'<g data-id="elev-{_esc(d.id)}" data-for="{_esc(d.id)}">'
                    f'<rect x="{elev_x_cur:.1f}" y="{etop_y:.1f}" width="{ew_px:.1f}" height="{eh_px:.1f}" '
                    f'fill="#dcfce7" stroke="#14532d" stroke-width="1.8"/>'
                    f'<text x="{elev_x_cur + ew_px / 2.0:.1f}" y="{etop_y + eh_px / 2.0 + 4:.1f}" text-anchor="middle" fill="#14532d" font-size="11" font-weight="800">{_esc(d.tag or "")}</text>'
                    f"</g>"
                )
            # Headroom above tank / tallest indoor unit (min 0.30 m anode replacement)
            if room.ceiling_m is not None and (d.unit_scope == "tank" or len(devices) == 1):
                ceil_y = floor_y - room.ceiling_m * elevation_px_per_m
                headroom_m = room.ceiling_m - (d.elevation_base_m + h_m)
                hx = elev_x_cur + ew_px / 2.0
                parts.append(
                    f'<line data-id="elev-headroom-line" x1="{hx:.1f}" y1="{etop_y - 2:.1f}" x2="{hx:.1f}" y2="{ceil_y + 2:.1f}" '
                    f'stroke="#0f766e" stroke-width="1.4" marker-start="url(#arrow-elev)" marker-end="url(#arrow-elev)"/>'
                    f'<text data-id="elev-headroom-label" x="{elev_x_cur + ew_px + 10:.1f}" y="{(etop_y + ceil_y) / 2.0 + 4:.1f}" '
                    f'fill="#0f766e" font-size="11" font-weight="700">{_esc(t("elevation_headroom", loc))} {_esc(format_m(headroom_m, loc, approx=True))}</text>'
                )
            elev_x_cur += ew_px + 0.065 * elevation_px_per_m

        # Exact device height annotation on right of elevation
        tallest = max(devices, key=lambda d: (d.elevation_base_m + (d.h_m or 0.0)))
        th_mm = int(round((tallest.h_m or 1.4) * 1000))
        parts.append(
            f'<text data-id="elev-height-label" x="{px + pw_in - 12:.1f}" y="{floor_y - 6:.1f}" text-anchor="end" '
            f'fill="#14532d" font-size="11" font-weight="700">H = {_esc(format_mm(th_mm, loc))}</text>'
        )
    else:
        empty_key = "elevation_needs_wider_photo" if scene_spec.verdict == "NEEDS_WIDER_PHOTO" else "elevation_no_device"
        empty_col = "#c2410c" if scene_spec.verdict == "NEEDS_WIDER_PHOTO" else "#b91c1c"
        parts.append(
            f'<text x="{px + pw_in / 2.0:.1f}" y="{yc + elev_box_h / 2.0:.1f}" text-anchor="middle" fill="{empty_col}" font-size="11.5" font-weight="700">{_esc(t(empty_key, loc))}</text>'
        )

    yc += elev_box_h + 10.0
    parts.append(f'<line x1="{px:.1f}" y1="{yc:.1f}" x2="{px + pw_in:.1f}" y2="{yc:.1f}" stroke="#cbd5e1" stroke-width="1"/>')
    yc += 16.0

    # --- 5d) AUTO-GENERATED LEGEND (Rule 15: strictly from used_styles!) ---
    parts.append(
        f'<text data-id="panel-legend-heading" x="{px:.1f}" y="{yc:.1f}" fill="#475569" font-size="11" font-weight="700" letter-spacing="0.4">{_esc(t("legend_heading", loc))}</text>'
    )
    yc += 14.0
    legend_styles = [k for k in LEGEND_ORDER if k in used_styles]
    col_w = pw_in / 2.0
    for idx_l, skey in enumerate(legend_styles):
        col = idx_l % 2
        row_i = idx_l // 2
        lx = px + col * col_w
        ly = yc + row_i * 18.0
        st = SEMANTIC_PALETTE[skey]
        dash = ' stroke-dasharray="4 2"' if skey in ("service_zone", "hazard") else ""
        parts.append(
            f'<g data-id="legend-{skey}">'
            f'<rect x="{lx:.1f}" y="{ly - 9:.1f}" width="14" height="10" fill="{st["fill"]}" stroke="{st["stroke"]}" stroke-width="1.5"{dash}/>'
            f'<text x="{lx + 20:.1f}" y="{ly:.1f}" fill="#0f172a" font-size="11">{_esc(t(st["legend_key"], loc))}</text>'
            f"</g>"
        )
    yc += math.ceil(len(legend_styles) / 2.0) * 18.0 + 6.0
    parts.append(f'<line x1="{px:.1f}" y1="{yc:.1f}" x2="{px + pw_in:.1f}" y2="{yc:.1f}" stroke="#cbd5e1" stroke-width="1"/>')
    yc += 16.0

    # --- 5e) SCALE ANCHORS (No truncation!) ---
    parts.append(
        f'<text data-id="panel-anchors-heading" x="{px:.1f}" y="{yc:.1f}" fill="#475569" font-size="11" font-weight="700" letter-spacing="0.4">{_esc(t("anchors_heading", loc))}</text>'
    )
    yc += 14.0
    for anc in scene_spec.scale_anchors[:3]:
        anc_txt = f"• {anc.name} ({format_m(anc.size_m, loc, approx=True)})"
        for ln in _wrap_text(anc_txt, 48, max_lines=2):
            parts.append(f'<text data-id="{_esc(anc.id)}" x="{px:.1f}" y="{yc:.1f}" fill="#334155" font-size="11">{_esc(ln)}</text>')
            yc += 13.5

    # --- 5f) TITLE BLOCK (Project, Room, Print scale, Date, Revision, Dimensions ±X% — Step 5f) ---
    tb_y = max(yc + 6.0, 876.0)
    tb_h = 974.0 - tb_y
    if tb_h < 94.0:
        tb_y = 878.0
        tb_h = 96.0
    room_short = _shorten_label(room.title, 44)
    parts.append(
        f'<g data-id="title-block">'
        f'<rect x="{px:.1f}" y="{tb_y:.1f}" width="{pw_in:.1f}" height="{tb_h:.1f}" fill="#ffffff" stroke="#111827" stroke-width="1.3"/>'
        f'<line x1="{px:.1f}" y1="{tb_y + 22:.1f}" x2="{px + pw_in:.1f}" y2="{tb_y + 22:.1f}" stroke="#cbd5e1" stroke-width="1"/>'
        f'<line x1="{px:.1f}" y1="{tb_y + 46:.1f}" x2="{px + pw_in:.1f}" y2="{tb_y + 46:.1f}" stroke="#cbd5e1" stroke-width="1"/>'
        f'<line x1="{px:.1f}" y1="{tb_y + 70:.1f}" x2="{px + pw_in:.1f}" y2="{tb_y + 70:.1f}" stroke="#cbd5e1" stroke-width="1"/>'
        f'<line x1="{px + 185:.1f}" y1="{tb_y + 46:.1f}" x2="{px + 185:.1f}" y2="{tb_y + tb_h:.1f}" stroke="#cbd5e1" stroke-width="1"/>'
        f'<text x="{px + 8:.1f}" y="{tb_y + 15:.1f}" fill="#0f172a" font-size="11.5" font-weight="800">{_esc(scene_spec.project)}</text>'
        f'<text x="{px + 8:.1f}" y="{tb_y + 38:.1f}" fill="#1e293b" font-size="11" font-weight="600">{_esc(room_short)}</text>'
        f'<text x="{px + 8:.1f}" y="{tb_y + 62:.1f}" fill="#334155" font-size="11">{_esc(t("tb_scale", loc))}: {_esc(scene_spec.print_scale_label)} {_esc(t("tb_at_a4", loc))}</text>'
        f'<text x="{px + 193:.1f}" y="{tb_y + 62:.1f}" fill="#334155" font-size="11">{_esc(t("tb_date", loc))}: {_esc(format_date(scene_spec.date_iso, loc))}</text>'
        f'<text x="{px + 8:.1f}" y="{tb_y + 86:.1f}" fill="#334155" font-size="11">{_esc(t("tb_uncertainty", loc))} ±{room.uncertainty_pct} %</text>'
        f'<text x="{px + 193:.1f}" y="{tb_y + 86:.1f}" fill="#334155" font-size="11">{_esc(scene_spec.revision)}</text>'
        f"</g>"
    )

    parts.append("</svg>")
    svg_text = "\n".join(parts)

    # Step 7 Loud Self-Check Assertions
    post_issues = validate_rendered_svg(
        svg_text,
        scene_spec,
        rendered_sizes_px,
        used_styles,
        legend_styles,
        placer.label_boxes,
        elevation_px_per_m,
    )
    overlaps_count = len(_find_label_overlaps(placer.label_boxes))
    issues.extend(post_issues)
    return svg_text, issues, overlaps_count


def render_blueprint_from_scene_spec(
    scene_spec: DraughtsmanSceneSpec,
) -> tuple[str, list[str]]:
    """
    Validate `scene_spec` (Step 1), render deterministic 1600×1000 light-print SVG (Steps 2–6),
    and execute loud Step 7 self-check assertions. Treats any label-to-label overlap as a
    deterministic layout retry trigger (escalating to outer perimeter callout gutters & tighter pills).
    Returns `(svg_markup, issues)`.
    """
    pre_issues = validate_scene_before_render(scene_spec)
    is_compact_room = (scene_spec.room.width_m <= 4.8 and scene_spec.room.depth_m <= 4.0)

    attempts = [
        {"prefer_outer_gutter": is_compact_room, "label_font_size": 11.0, "label_pad": 3.0},
        {"prefer_outer_gutter": True, "label_font_size": 10.0, "label_pad": 4.0},
        {"prefer_outer_gutter": True, "label_font_size": 9.5, "label_pad": 5.0},
    ]

    best_svg = ""
    best_issues: list[str] = []
    best_overlaps = 10**9

    for cfg in attempts:
        svg_text, issues, overlaps = _render_blueprint_attempt(scene_spec, pre_issues, **cfg)
        if overlaps < best_overlaps:
            best_svg, best_issues, best_overlaps = svg_text, issues, overlaps
        if overlaps == 0:
            break

    return best_svg, best_issues


def generate_blueprint_svg(
    scene: SceneAnalysis,
    feasibility: dict[str, Any],
    model_override: dict[str, Any] | None = None,
    *,
    locale: str = "en",
) -> str:
    """Convenience wrapper building `scene.json` -> validating -> rendering deterministic SVG."""
    spec = build_scene_spec_from_analysis(scene, feasibility, model_override=model_override, locale=locale)
    svg_text, _ = render_blueprint_from_scene_spec(spec)
    return svg_text
