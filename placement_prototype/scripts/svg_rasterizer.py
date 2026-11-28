"""
Pixel-accurate SVG -> PNG Rasterizer for the 1600×1000 architectural blueprint.

Rasterization priority:
  1. `cairosvg` (in-process if installed)
  2. `resvg_py` (in-process if installed)
  3. Headless Chrome / Microsoft Edge (browser-grade vector fidelity on Windows/macOS/Linux)
"""

from __future__ import annotations

import shutil
import subprocess
import tempfile
from pathlib import Path

from PIL import Image


def _find_headless_browser() -> Path | None:
    candidates = [
        Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
        Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
        Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
        Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
    ]
    for p in candidates:
        if p.is_file():
            return p
    for name in ("google-chrome", "chromium", "chromium-browser", "chrome", "msedge"):
        found = shutil.which(name)
        if found:
            return Path(found)
    return None


def rasterize_svg_to_png(
    svg_path_or_markup: Path | str,
    out_png: Path,
    *,
    width: int = 1600,
    height: int = 1000,
) -> Path:
    """Rasterize a 1600×1000 SVG blueprint into an exact crisp PNG image."""
    out_png.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(svg_path_or_markup, Path):
        svg_markup = svg_path_or_markup.read_text(encoding="utf-8")
    else:
        svg_markup = svg_path_or_markup

    # 1. Try cairosvg
    try:
        import cairosvg  # type: ignore

        cairosvg.svg2png(bytestring=svg_markup.encode("utf-8"), write_to=str(out_png), output_width=width, output_height=height)
        return out_png
    except Exception:
        pass

    # 2. Try resvg_py
    try:
        import resvg_py  # type: ignore

        png_bytes = resvg_py.svg_to_bytes(svg_string=svg_markup, width=width, height=height)
        out_png.write_bytes(png_bytes)
        return out_png
    except Exception:
        pass

    # 3. Headless Chrome / Edge (exact browser SVG engine!)
    browser = _find_headless_browser()
    if browser is None:
        raise RuntimeError(
            "No SVG rasterizer available (install cairosvg/resvg-py or ensure Chrome/Edge is installed)."
        )

    with tempfile.TemporaryDirectory(prefix="svg_raster_") as tmp:
        tmp_dir = Path(tmp)
        html_file = tmp_dir / "render.html"
        html_file.write_text(
            f"""<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8"/>
<style>
  html, body {{ margin: 0; padding: 0; width: {width}px; height: {height}px; overflow: hidden; background: #ffffff; }}
  svg {{ display: block; width: {width}px; height: {height}px; }}
</style>
</head>
<body>{svg_markup}</body>
</html>""",
            encoding="utf-8",
        )
        raw_shot = tmp_dir / "shot.png"
        # Add +88 px window height safety for headless viewport chrome variance, then crop cleanly to exact W×H
        cmd = [
            str(browser),
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--hide-scrollbars",
            "--force-device-scale-factor=1",
            f"--window-size={width},{height + 120}",
            f"--screenshot={raw_shot}",
            html_file.as_uri(),
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
        if res.returncode != 0 or not raw_shot.exists():
            raise RuntimeError(f"Headless browser SVG rasterization failed (rc={res.returncode}): {res.stderr[:300]}")

        with Image.open(raw_shot) as im:
            rgb = im.convert("RGB")
            if rgb.size != (width, height):
                rgb = rgb.crop((0, 0, min(width, rgb.width), min(height, rgb.height)))
                if rgb.size != (width, height):
                    rgb = rgb.resize((width, height), Image.Resampling.LANCZOS)
            rgb.save(out_png, format="PNG")
    return out_png
