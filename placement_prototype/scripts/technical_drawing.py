"""
Non-SVG Architectural Technical Drawing Generator (Rasterized SVG -> Image Model with Prompt B -> OCR Check).

Pipeline:
  1. Build/validate the single-source-of-truth `scene.json` (`DraughtsmanSceneSpec`).
  2. Render the strict 1600×1000 deterministic SVG blueprint (`blueprint_svg.py`) with Step 7 assertions.
  3. Rasterize the validated SVG into a crisp 1600×1000 PNG (`svg_rasterizer.py`).
  4. Pass the rasterized SVG PNG (Image 2), real site photo (Image 1), and German Grundriss style
     reference (Image 3) to `gemini-nano-banana-2.1` using **Prompt B** (`build_technical_drawing_prompt_b`),
     which preserves EVERY shape, scale, tag, circular vs. rectangular footprint, and numeric value from `scene.json`.
  5. Run `verify_drawing_ocr(...)` (`ocr_verify.py`) to compare the generated image's text against `scene.json`.
"""

from __future__ import annotations

import base64
import mimetypes
from pathlib import Path
from typing import Any

from blueprint_svg import render_blueprint_from_scene_spec
from i18n import format_date, format_m, format_mm, normalize_locale, t
from scene_spec import DraughtsmanSceneSpec, build_scene_spec_from_analysis
from schemas import SceneAnalysis
from svg_rasterizer import rasterize_svg_to_png

ROOT = Path(__file__).resolve().parent.parent
STYLE_REF_PATH = ROOT / "data" / "style_reference_grundriss.jpg"
NANO_BANANA_MODEL = "gemini-nano-banana-2.1"


DEFAULT_THEME = "light print — white paper, black/grey linework, colour only where the master uses it"

PROMPT_B_TEMPLATE = """The attached image is the MASTER DRAWING. Produce a polished technical-drawing rendition of it.
This is a re-style, not a redesign. Someone will overlay your output on the master to check it.

KEEP EXACTLY (do not move, resize, add or remove):
- Canvas size and aspect ratio, margins, the position of the plan area and the side panel.
- Every wall, rectangle, circle, dimension line, grid line, tick and the scale bar, at the same pixel position and size.
- Every text string, copied character for character: numbers, units, decimal separators, tags (①②③), “~” signs.
  Do not translate, round, rephrase or add any text.
- The legend entries and their colours/line styles, and which element uses which style.
- The verdict, the schedule rows and the elevation view as given.

YOU MAY CHANGE ONLY:
- Line quality: crisp CAD line weights (walls heavy, objects medium, dimensions/grid thin).
- Hatching and fill rendering, subtle paper texture, clean technical typography.
- Small symbol detail INSIDE an object's outline (e.g. connection stubs on the hydrobox,
  a tank dome), without crossing its outline.

FORBIDDEN:
- New objects, pipes, arrows, people, furniture, labels or numbers not in the master.
- Perspective, 3D, shadows that change outlines, cropping, rotating or zooming.
- Moving labels “for better layout”.

If something in the master looks wrong, reproduce it anyway. Correctness is checked upstream.
Style: {theme}."""


def build_technical_drawing_prompt_b(
    scene_spec: DraughtsmanSceneSpec | None = None,
    *,
    theme: str = DEFAULT_THEME,
) -> str:
    """
    Prompt B: Strict overlay-safe re-style prompt for `gemini-nano-banana-2.1`
    receiving ONLY the rasterized 1600×1000 MASTER DRAWING PNG.
    """
    return PROMPT_B_TEMPLATE.format(theme=theme)


def build_technical_drawing_prompt(
    scene: SceneAnalysis,
    feasibility: dict[str, Any],
    model_override: dict[str, Any] | None = None,
    *,
    locale: str = "en",
    scene_spec: DraughtsmanSceneSpec | None = None,
    theme: str = DEFAULT_THEME,
) -> str:
    """Wrapper returning exact Prompt B."""
    return build_technical_drawing_prompt_b(scene_spec, theme=theme)


def render_technical_raster_from_svg(
    scene: SceneAnalysis,
    feasibility: dict[str, Any],
    out_path: Path,
    model_override: dict[str, Any] | None = None,
    *,
    locale: str = "en",
    scene_spec: DraughtsmanSceneSpec | None = None,
    svg_markup: str | None = None,
) -> tuple[Path, DraughtsmanSceneSpec, list[str]]:
    """
    Build/validate `scene.json`, render deterministic 1600×1000 SVG (with Step 7 assertions),
    and rasterize it into a pixel-exact 1600×1000 PNG (zero drift between SVG and technical raster!).
    """
    spec = scene_spec or build_scene_spec_from_analysis(
        scene, feasibility, model_override=model_override, locale=locale
    )
    issues: list[str] = []
    if svg_markup is None:
        svg_markup, issues = render_blueprint_from_scene_spec(spec)
    rasterize_svg_to_png(svg_markup, out_path, width=1600, height=1000)
    return out_path, spec, issues


# Backwards-compatible alias for callers expecting `render_grundriss_pil`
def render_grundriss_pil(
    scene: SceneAnalysis,
    feasibility: dict[str, Any],
    out_path: Path,
    model_override: dict[str, Any] | None = None,
    *,
    locale: str = "en",
) -> Path:
    path, _, _ = render_technical_raster_from_svg(
        scene, feasibility, out_path, model_override=model_override, locale=locale
    )
    return path


def _encode_b64(path: Path) -> tuple[str, str]:
    mime, _ = mimetypes.guess_type(str(path))
    return base64.b64encode(path.read_bytes()).decode("utf-8"), (mime or "image/jpeg")


def generate_technical_drawing_nano_banana(
    source_image: Path,
    scene: SceneAnalysis,
    feasibility: dict[str, Any],
    out_path: Path,
    model_override: dict[str, Any] | None = None,
    *,
    locale: str = "en",
    scene_spec: DraughtsmanSceneSpec | None = None,
    svg_markup: str | None = None,
    run_ocr_check: bool = True,
) -> tuple[Path, dict[str, Any] | None]:
    """
    1. Rasterize the validated 1600×1000 SVG blueprint to PNG.
    2. Pass (Site Photo + Rasterized SVG PNG + Grundriss Style Ref) to `gemini-nano-banana-2.1` with Prompt B.
    3. Optionally run OCR verification (`ocr_verify.verify_drawing_ocr`) against `scene.json`.
    """
    from google import genai  # Requires google-genai>=3.5.0

    spec = scene_spec or build_scene_spec_from_analysis(
        scene, feasibility, model_override=model_override, locale=locale
    )
    guide_png = out_path.with_name(out_path.stem + "_svg_raster.png")
    render_technical_raster_from_svg(
        scene,
        feasibility,
        guide_png,
        model_override=model_override,
        locale=locale,
        scene_spec=spec,
        svg_markup=svg_markup,
    )

    prompt_b = build_technical_drawing_prompt_b(spec)

    # Pass ONLY Prompt B + the single 1600×1000 rasterized MASTER DRAWING PNG
    g_b64, g_mime = _encode_b64(guide_png)
    inputs: list[dict[str, Any]] = [
        {"type": "text", "text": prompt_b},
        {"type": "image", "data": g_b64, "mime_type": g_mime},
    ]

    # Omit aspect_ratio so Nano Banana 2.1 preserves the exact 1600×1000 aspect ratio of the master drawing
    client = genai.Client()
    interaction = client.interactions.create(
        model=NANO_BANANA_MODEL,
        input=inputs,
        response_format={
            "type": "image",
            "mime_type": "image/jpeg",
            "image_size": "2K",
        },
    )
    if not interaction.output_image or not interaction.output_image.data:
        raise RuntimeError(f"Nano Banana returned no technical drawing for {scene.site_id}")

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(base64.b64decode(interaction.output_image.data))

    ocr_report: dict[str, Any] | None = None
    if run_ocr_check:
        from ocr_verify import verify_drawing_ocr

        ocr_report = verify_drawing_ocr(out_path, spec)

    try:
        guide_png.unlink(missing_ok=True)
    except Exception:
        pass

    return out_path, ocr_report
