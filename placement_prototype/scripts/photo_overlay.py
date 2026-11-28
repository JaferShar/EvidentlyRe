"""
Generates crisp translucent architectural placement & constraint overlays on site photos using PIL.
Serves two purposes:
  1. Immediate visual preview in the dashboard before Nano Banana photorealistic rendering is run.
  2. Visual spatial guidance image that can be passed alongside the original photo to
     `gemini-nano-banana-2.1` so the edited heat pump lands in the exact compliant zone.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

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

    font_lg = _load_font(max(18, int(H * 0.028)))
    font_sm = _load_font(max(14, int(H * 0.020)))

    primary = model_override or feasibility.get("primary_recommendation")
    verdict = feasibility.get("verdict", "not_possible")

    styles = {
        "target_placement": ((16, 185, 129, 75), (52, 211, 153, 245), (6, 78, 59, 230)),
        "r290_hazard": ((239, 68, 68, 70), (248, 113, 113, 245), (127, 29, 29, 230)),
        "blocker": ((220, 38, 38, 75), (248, 113, 113, 240), (127, 29, 29, 230)),
        "reference": ((56, 189, 248, 50), (125, 211, 252, 230), (15, 23, 42, 220)),
    }

    for box in scene.photo_boxes:
        x1 = int(box.x * W)
        y1 = int(box.y * H)
        x2 = int((box.x + box.w) * W)
        y2 = int((box.y + box.h) * H)
        fill, border, pill_bg = styles.get(box.kind, styles["reference"])

        draw.rounded_rectangle([x1, y1, x2, y2], radius=10, fill=fill, outline=border, width=4)

        # Corner tick accents for target placement box
        if box.kind == "target_placement":
            # Draw subtle crosshair + model dimensions
            cx, cy = (x1 + x2) // 2, (y1 + y2) // 2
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
                label_text = f"{box.label}: {primary['manufacturer']} {primary['model'].split(' ')[0]} ({dims['width']}×{dims['depth']}×{dims['height']} mm)"

        tb = draw.textbbox((0, 0), label_text, font=font_sm)
        tw, th = tb[2] - tb[0], tb[3] - tb[1]
        pad_x, pad_y = 10, 5
        lx = max(10, min(x1, W - tw - 2 * pad_x - 10))
        ly = y1 - th - 2 * pad_y - 6
        if ly < 10:
            ly = min(H - th - 2 * pad_y - 10, y2 + 6)

        draw.rounded_rectangle(
            [lx, ly, lx + tw + 2 * pad_x, ly + th + 2 * pad_y],
            radius=6,
            fill=pill_bg,
            outline=border,
            width=2,
        )
        draw.text((lx + pad_x - tb[0], ly + pad_y - tb[1]), label_text, fill=(248, 250, 252, 255), font=font_sm)

    # Top-left status banner
    banner_colors = {
        "possible": ((6, 95, 70, 225), (52, 211, 153, 255), "POSSIBLE — APPROVED TARGET ZONE"),
        "possible_with_prep": ((120, 53, 15, 225), (251, 191, 36, 255), "POSSIBLE WITH PREP — APPROVED TARGET ZONE"),
        "not_possible": ((127, 29, 29, 230), (248, 113, 113, 255), "NOT POSSIBLE — HARD SITE BLOCKERS"),
    }
    b_bg, b_border, b_text = banner_colors.get(verdict, banner_colors["not_possible"])
    tb = draw.textbbox((0, 0), b_text, font=font_lg)
    tw, th = tb[2] - tb[0], tb[3] - tb[1]
    draw.rounded_rectangle([18, 18, 18 + tw + 28, 18 + th + 18], radius=8, fill=b_bg, outline=b_border, width=2)
    draw.text((18 + 14 - tb[0], 18 + 9 - tb[1]), b_text, fill=(255, 255, 255, 255), font=font_lg)

    combined = Image.alpha_composite(base, overlay).convert("RGB")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    combined.save(out_path, quality=92)
    return out_path
