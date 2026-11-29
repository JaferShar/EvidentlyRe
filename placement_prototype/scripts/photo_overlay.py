"""
Generates crisp translucent architectural placement & constraint overlays on site photos using PIL.
Serves two purposes:
  1. Immediate visual preview in the dashboard before Nano Banana photorealistic rendering is run.
  2. Visual spatial guidance image that can be passed alongside the original photo to
     `gemini-nano-banana-2.1` so the edited heat pump or solar array lands in the exact compliant zone.

Supports both:
  - True 4-point perspective polygons + 2D homography projection (projecting the exact CAD PV panel
    grid, setback envelope, equipment footprint, and individual obstacle cutouts onto the photo).
  - Classic axis-aligned `PhotoBox` rectangles for backwards compatibility.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

from homography import (
    cad_rect_to_photo_polygon,
    get_plane_homographies,
    quad_to_tuples,
)
from schemas import SceneAnalysis


def _load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for candidate in (
        "C:/Windows/Fonts/segoeui.ttf",
        "C:/Windows/Fonts/segoeuib.ttf",
        "C:/Windows/Fonts/arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    ):
        if Path(candidate).exists():
            try:
                return ImageFont.truetype(candidate, size)
            except Exception:
                pass
    return ImageFont.load_default()


def _norm_poly_to_px(
    pts: list[tuple[float, float]],
    W: int,
    H: int,
) -> list[tuple[float, float]]:
    return [(x * W, y * H) for x, y in pts]


def _draw_poly(
    draw: ImageDraw.ImageDraw,
    pts_px: list[tuple[float, float]],
    fill: tuple[int, int, int, int] | None,
    outline: tuple[int, int, int, int] | None,
    width: int = 3,
) -> None:
    if len(pts_px) < 3:
        return
    draw.polygon(pts_px, fill=fill)
    if outline is not None and width > 0:
        closed = list(pts_px) + [pts_px[0]]
        draw.line(closed, fill=outline, width=width, joint="curve")


def _rects_overlap_px(a: tuple[float, float, float, float], b: tuple[float, float, float, float]) -> bool:
    return a[0] < b[2] and a[2] > b[0] and a[1] < b[3] and a[3] > b[1]


def _draw_pill_label(
    draw: ImageDraw.ImageDraw,
    text: str,
    anchor_x: float,
    anchor_y: float,
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    pill_bg: tuple[int, int, int, int],
    border: tuple[int, int, int, int],
    placed_pills: list[tuple[float, float, float, float]],
    W: int,
    H: int,
    *,
    fallback_below_y: float | None = None,
) -> None:
    tb = draw.textbbox((0, 0), text, font=font)
    tw, th = tb[2] - tb[0], tb[3] - tb[1]
    pad_x, pad_y = 10, 5
    pw = tw + 2 * pad_x
    ph = th + 2 * pad_y

    cand_ys = [anchor_y - ph - 6]
    if fallback_below_y is not None:
        cand_ys.append(fallback_below_y + 6)
    cand_ys.extend([anchor_y + 6, anchor_y - 2 * ph - 12, anchor_y + ph + 14])

    lx = max(10.0, min(anchor_x - pw / 2.0, W - pw - 10.0))
    chosen: tuple[float, float, float, float] | None = None
    for cy in cand_ys:
        ly = max(10.0, min(cy, H - ph - 10.0))
        cand_box = (lx, ly, lx + pw, ly + ph)
        if not any(_rects_overlap_px(cand_box, prev) for prev in placed_pills):
            chosen = cand_box
            break
    if chosen is None:
        # Nudge vertically until clear
        ly = max(10.0, min(cand_ys[0], H - ph - 10.0))
        for step in range(1, 10):
            for sign in (1, -1):
                ny = max(10.0, min(ly + sign * step * (ph + 6), H - ph - 10.0))
                cand_box = (lx, ny, lx + pw, ny + ph)
                if not any(_rects_overlap_px(cand_box, prev) for prev in placed_pills):
                    chosen = cand_box
                    break
            if chosen is not None:
                break
    if chosen is None:
        ly = max(10.0, min(cand_ys[0], H - ph - 10.0))
        chosen = (lx, ly, lx + pw, ly + ph)

    placed_pills.append((chosen[0] - 4, chosen[1] - 4, chosen[2] + 4, chosen[3] + 4))
    draw.rounded_rectangle(
        [chosen[0], chosen[1], chosen[2], chosen[3]],
        radius=6,
        fill=pill_bg,
        outline=border,
        width=2,
    )
    draw.text(
        (chosen[0] + pad_x - tb[0], chosen[1] + pad_y - tb[1]),
        text,
        fill=(248, 250, 252, 255),
        font=font,
    )


def generate_photo_overlay(
    source_image: Path,
    scene: SceneAnalysis,
    feasibility: dict[str, Any],
    out_path: Path,
    model_override: dict[str, Any] | None = None,
) -> Path:
    base = Image.open(source_image).convert("RGBA")
    W, H = base.size
    overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)

    min_dim = min(W, H)
    font_lg = _load_font(max(16, int(min_dim * 0.030)))
    font_sm = _load_font(max(13, int(min_dim * 0.021)))

    primary = model_override or feasibility.get("primary_recommendation")
    verdict = feasibility.get("verdict", "not_possible")

    styles = {
        "target_placement": ((16, 185, 129, 72), (52, 211, 153, 245), (6, 78, 59, 232)),
        "r290_hazard": ((239, 68, 68, 70), (248, 113, 113, 245), (127, 29, 29, 232)),
        "blocker": ((220, 38, 38, 75), (248, 113, 113, 240), (127, 29, 29, 232)),
        "reference": ((56, 189, 248, 52), (125, 211, 252, 235), (15, 23, 42, 228)),
        "cutout": ((245, 158, 11, 90), (251, 191, 36, 250), (120, 53, 15, 235)),
    }

    placed_pills: list[tuple[float, float, float, float]] = []

    # Reserve top-left status banner area first so labels never collide with it
    banner_colors = {
        "possible": ((6, 95, 70, 228), (52, 211, 153, 255), "POSSIBLE — APPROVED TARGET ZONE"),
        "possible_with_prep": ((120, 53, 15, 228), (251, 191, 36, 255), "POSSIBLE WITH PREP — APPROVED TARGET ZONE"),
        "not_possible": ((127, 29, 29, 232), (248, 113, 113, 255), "NOT POSSIBLE — HARD SITE BLOCKERS"),
        "needs_wider_photo": ((154, 52, 18, 235), (251, 146, 60, 255), "NEEDS WIDER PHOTO — RE-SHOOT WIDE"),
    }
    b_bg, b_border, b_text = banner_colors.get(verdict, banner_colors["not_possible"])
    tb_b = draw.textbbox((0, 0), b_text, font=font_lg)
    tw_b, th_b = tb_b[2] - tb_b[0], tb_b[3] - tb_b[1]
    banner_box = (18.0, 18.0, 18.0 + tw_b + 28.0, 18.0 + th_b + 18.0)
    placed_pills.append((banner_box[0] - 6, banner_box[1] - 6, banner_box[2] + 6, banner_box[3] + 6))

    # 1. Perspective homography layer (projects CAD plane, PV array modules, or unit footprint!)
    homs = get_plane_homographies(scene)
    rendered_target_via_homography = False
    drawn_obstacle_labels: set[str] = set()

    if homs is not None and verdict != "needs_wider_photo":
        _, H_c2p = homs
        plane_px = _norm_poly_to_px(quad_to_tuples(scene.plane_quad), W, H)
        # Subtle outer plane contour
        _draw_poly(draw, plane_px, fill=(16, 185, 129, 26), outline=(52, 211, 153, 210), width=3)

        # Draw projected PV array modules OR projected equipment footprint in true perspective
        if primary and primary.get("fit_status") != "not_possible":
            if primary.get("unit_role") == "roof_pv" and primary.get("placed_modules"):
                env = primary.get("clearance_envelope_m")
                if env and env.get("w", 0) > 0 and env.get("h", 0) > 0:
                    env_poly = cad_rect_to_photo_polygon(H_c2p, env["x"], env["y"], env["w"], env["h"])
                    _draw_poly(draw, _norm_poly_to_px(env_poly, W, H), fill=None, outline=(167, 243, 208, 175), width=2)

                all_mod_px: list[tuple[float, float]] = []
                for mod in primary["placed_modules"]:
                    m_poly = cad_rect_to_photo_polygon(H_c2p, mod["x"], mod["y"], mod["w"], mod["h"])
                    if len(m_poly) == 4:
                        m_px = _norm_poly_to_px(m_poly, W, H)
                        all_mod_px.extend(m_px)
                        _draw_poly(
                            draw,
                            m_px,
                            fill=(16, 185, 129, 118),
                            outline=(209, 250, 229, 245),
                            width=2,
                        )
                        # Subtle perspective centerline inside each module
                        mid_top = ((m_px[0][0] + m_px[1][0]) / 2.0, (m_px[0][1] + m_px[1][1]) / 2.0)
                        mid_bot = ((m_px[3][0] + m_px[2][0]) / 2.0, (m_px[3][1] + m_px[2][1]) / 2.0)
                        draw.line([mid_top, mid_bot], fill=(236, 253, 245, 130), width=1)

                if all_mod_px:
                    rendered_target_via_homography = True
                    md = primary.get("module_dimensions_mm") or primary["dimensions_mm"]
                    arr_label = (
                        f"PV Array: {primary.get('module_count', 0)}× {primary['manufacturer']} "
                        f"({primary.get('array_kwp', primary['rated_power_kw'])} kWp · {primary.get('orientation', 'portrait')} · "
                        f"{md.get('length', md.get('depth', 1762))}×{md['width']} mm)"
                    )
                    top_x = sum(p[0] for p in plane_px[:2]) / 2.0
                    top_y = min(p[1] for p in plane_px)
                    bot_y = max(p[1] for p in plane_px)
                    _, border, pill_bg = styles["target_placement"]
                    _draw_pill_label(
                        draw, arr_label, top_x, top_y, font_sm, pill_bg, border, placed_pills, W, H,
                        fallback_below_y=bot_y,
                    )
            elif primary.get("placed_rect_m"):
                pr = primary["placed_rect_m"]
                if pr.get("w", 0) > 0 and pr.get("h", 0) > 0:
                    u_poly = cad_rect_to_photo_polygon(H_c2p, pr["x"], pr["y"], pr["w"], pr["h"])
                    if len(u_poly) == 4:
                        u_px = _norm_poly_to_px(u_poly, W, H)
                        fill, border, pill_bg = styles["target_placement"]
                        _draw_poly(draw, u_px, fill=fill, outline=border, width=4)
                        rendered_target_via_homography = True
                        dims = primary["dimensions_mm"]
                        lbl = (
                            f"Target Placement: {primary['manufacturer']} {primary['model'].split(' ')[0]} "
                            f"({dims['width']}×{dims['depth']}×{dims['height']} mm)"
                        )
                        cx = sum(p[0] for p in u_px) / 4.0
                        top_y = min(p[1] for p in u_px)
                        bot_y = max(p[1] for p in u_px)
                        _draw_pill_label(
                            draw, lbl, cx, top_y, font_sm, pill_bg, border, placed_pills, W, H,
                            fallback_below_y=bot_y,
                        )

        # Draw individual obstacle cutouts (skylights, chimneys, vents, roof hatches, meter cabinets)
        cutout_types = {
            "skylight", "chimney", "dormer", "vent_pipe", "roof_hatch",
            "satellite_dish", "solar_thermal", "meter_cabinet",
        }
        c_fill, c_border, c_pill = styles["cutout"]
        for obs in scene.obstacles:
            if obs.obstacle_type not in cutout_types:
                continue
            if len(obs.photo_polygon) >= 3:
                o_poly = quad_to_tuples(obs.photo_polygon)
            else:
                o_poly = cad_rect_to_photo_polygon(H_c2p, obs.x_m, obs.y_m, obs.width_m, obs.depth_m)
            if len(o_poly) >= 3:
                o_px = _norm_poly_to_px(o_poly, W, H)
                _draw_poly(draw, o_px, fill=c_fill, outline=c_border, width=3)
                # Diagonal X accent inside cutout
                if len(o_px) == 4:
                    draw.line([o_px[0], o_px[2]], fill=(254, 243, 199, 175), width=2)
                    draw.line([o_px[1], o_px[3]], fill=(254, 243, 199, 175), width=2)
                cx = sum(p[0] for p in o_px) / len(o_px)
                top_y = min(p[1] for p in o_px)
                bot_y = max(p[1] for p in o_px)
                _draw_pill_label(
                    draw, f"Cutout: {obs.label}", cx, bot_y + 22, font_sm, c_pill, c_border, placed_pills, W, H,
                    fallback_below_y=top_y - 24,
                )
                drawn_obstacle_labels.add(obs.label.strip().lower())

    # 2. Render explicit photo_boxes (perspective polygon when supplied, else axis-aligned rounded rect)
    for box in scene.photo_boxes:
        if box.kind == "target_placement" and rendered_target_via_homography:
            continue
        if box.linked_element_label and box.linked_element_label.strip().lower() in drawn_obstacle_labels:
            continue
        if box.label.strip().lower() in drawn_obstacle_labels:
            continue
        if verdict == "needs_wider_photo" and box.kind == "target_placement":
            # Never paint an approved green target box on an insufficient-framing close-up
            continue

        fill, border, pill_bg = styles.get(box.kind, styles["reference"])

        if len(box.polygon) >= 3:
            pts_px = _norm_poly_to_px(quad_to_tuples(box.polygon), W, H)
            _draw_poly(draw, pts_px, fill=fill, outline=border, width=4)
            cx = sum(p[0] for p in pts_px) / len(pts_px)
            cy = sum(p[1] for p in pts_px) / len(pts_px)
            top_y = min(p[1] for p in pts_px)
            bot_y = max(p[1] for p in pts_px)
        else:
            x1 = int(box.x * W)
            y1 = int(box.y * H)
            x2 = int((box.x + box.w) * W)
            y2 = int((box.y + box.h) * H)
            draw.rounded_rectangle([x1, y1, x2, y2], radius=10, fill=fill, outline=border, width=4)
            cx, cy = (x1 + x2) / 2.0, (y1 + y2) / 2.0
            top_y, bot_y = float(y1), float(y2)

        if box.kind == "target_placement":
            draw.line([(cx - 12, cy), (cx + 12, cy)], fill=(236, 253, 245, 220), width=2)
            draw.line([(cx, cy - 12), (cx, cy + 12)], fill=(236, 253, 245, 220), width=2)

        label_text = box.label
        if box.kind == "target_placement" and primary:
            if primary.get("unit_role") == "roof_pv":
                md = primary.get("module_dimensions_mm") or primary["dimensions_mm"]
                label_text = (
                    f"{box.label}: {primary.get('module_count', 0)}× {primary['manufacturer']} "
                    f"({primary.get('array_kwp', primary['rated_power_kw'])} kWp · {md.get('length', md.get('depth', 1762))}×{md['width']} mm)"
                )
            else:
                dims = primary["dimensions_mm"]
                label_text = (
                    f"{box.label}: {primary['manufacturer']} {primary['model'].split(' ')[0]} "
                    f"({dims['width']}×{dims['depth']}×{dims['height']} mm)"
                )

        _draw_pill_label(
            draw, label_text, cx, top_y, font_sm, pill_bg, border, placed_pills, W, H,
            fallback_below_y=bot_y,
        )

    # 3. Top-left status banner (drawn last so it always sits cleanly on top)
    draw.rounded_rectangle(
        [banner_box[0], banner_box[1], banner_box[2], banner_box[3]],
        radius=8,
        fill=b_bg,
        outline=b_border,
        width=2,
    )
    draw.text(
        (banner_box[0] + 14 - tb_b[0], banner_box[1] + 9 - tb_b[1]),
        b_text,
        fill=(255, 255, 255, 255),
        font=font_lg,
    )

    combined = Image.alpha_composite(base, overlay).convert("RGB")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    combined.save(out_path, quality=92)
    return out_path
