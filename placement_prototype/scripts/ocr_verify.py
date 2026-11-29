"""
OCR Verification Check: Compares visible text & numeric measurements in a generated
technical drawing image against the canonical Step 1 `scene.json` (`DraughtsmanSceneSpec`).

Supports:
  1. Gemini Vision Structured OCR (`gemini-4-hydrogen`) — highest accuracy on German/English
     architectural callouts (`Ø 600 mm`, `~3,80 m`, `Ausdehnungsgefäß`, `Wartungsbereich`).
  2. Local `pytesseract` fallback if offline and installed.
"""

from __future__ import annotations

import base64
import mimetypes
import re
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from i18n import format_m, format_mm, format_number, normalize_locale, t
from scene_spec import DraughtsmanSceneSpec

OCR_MODEL = "gemini-4-hydrogen"


class ExtractedImageText(BaseModel):
    all_lines: list[str] = Field(description="Every visible text string / label / measurement read verbatim from the drawing image.")
    measurements: list[str] = Field(description="All numeric measurements with units read verbatim from the image (e.g. '1150 mm', 'Ø 600 mm', '~3.80 m').")


def _extract_text_gemini(image_path: Path) -> ExtractedImageText:
    from google import genai  # Requires google-genai>=3.5.0

    mime, _ = mimetypes.guess_type(str(image_path))
    b64 = base64.b64encode(image_path.read_bytes()).decode("utf-8")
    prompt = (
        "Perform exact verbatim OCR on this architectural technical drawing image. "
        "Return every visible text label, heading, tag, and numeric measurement with units "
        "(preserving exact symbols like Ø, ~, decimal dots/commas, mm, m, kW, dB(A), kg). "
        "Do NOT correct spelling or invent missing text — transcribe strictly what is drawn."
    )
    client = genai.Client()
    interaction = client.interactions.create(
        model=OCR_MODEL,
        input=[
            {"type": "text", "text": prompt},
            {"type": "image", "data": b64, "mime_type": mime or "image/jpeg"},
        ],
        response_format={
            "type": "text",
            "mime_type": "application/json",
            "schema": ExtractedImageText.model_json_schema(),
        },
    )
    return ExtractedImageText.model_validate_json(interaction.output_text)


def _extract_text_tesseract(image_path: Path) -> ExtractedImageText:
    import pytesseract  # type: ignore
    from PIL import Image

    raw = pytesseract.image_to_string(Image.open(image_path))
    lines = [ln.strip() for ln in raw.splitlines() if ln.strip()]
    meas = re.findall(r"(?:~|Ø\s*)?\d+(?:[.,]\d+)?\s*(?:mm|m|kW|kg|dB\(A\))", raw)
    return ExtractedImageText(all_lines=lines, measurements=meas)


def _norm(s: str) -> str:
    return re.sub(r"\s+", " ", s.strip().lower()).replace("ø", "Ø")


def _build_expected_checks(scene_spec: DraughtsmanSceneSpec) -> list[dict[str, Any]]:
    """Derive canonical expected strings & measurements strictly from `scene.json` + locale."""
    loc = normalize_locale(scene_spec.locale)
    expected: list[dict[str, Any]] = []

    def _add(key: str, display: str, patterns: list[str], critical: bool = True) -> None:
        expected.append({"key": key, "expected": display, "patterns": patterns, "critical": critical})

    # Room dimensions (in metres)
    rw = scene_spec.room.width_m
    rd = scene_spec.room.depth_m
    _add(
        "room_width",
        format_m(rw, loc, approx=True),
        [format_number(rw, 2, loc), format_number(rw, 1, loc)],
        critical=True,
    )
    _add(
        "room_depth",
        format_m(rd, loc, approx=True),
        [format_number(rd, 2, loc), format_number(rd, 1, loc)],
        critical=True,
    )
    if scene_spec.room.ceiling_m is not None:
        ch = scene_spec.room.ceiling_m
        _add(
            "ceiling_height",
            format_m(ch, loc, approx=True),
            [format_number(ch, 2, loc), format_number(ch, 1, loc)],
            critical=True,
        )

    # Device manufacturer, exact mm dimensions, and circular diameters
    device_els = [el for el in scene_spec.elements if el.type == "device"]
    if scene_spec.device_summary:
        ds = scene_spec.device_summary
        _add("manufacturer", ds["manufacturer"], [ds["manufacturer"].lower()], critical=True)
        dims = ds["dimensions_mm"]
        if len(device_els) <= 1:
            for dkey in ("width", "depth", "height"):
                val = str(int(dims[dkey]))
                _add(f"device_{dkey}_mm", format_mm(dims[dkey], loc), [val], critical=True)
        else:
            for el in device_els:
                if el.shape == "circle" and el.diameter_m:
                    dm = int(round(el.diameter_m * 1000))
                    _add(f"{el.id}_diameter", format_mm(dm, loc, diameter=True), [str(dm)], critical=True)
                elif el.shape == "rect" and el.w_m and el.d_m:
                    wm = int(round(el.w_m * 1000))
                    dm = int(round(el.d_m * 1000))
                    _add(f"{el.id}_width", format_mm(wm, loc), [str(wm)], critical=True)
                    _add(f"{el.id}_depth", format_mm(dm, loc), [str(dm)], critical=True)
                if el.h_m:
                    hm = int(round(el.h_m * 1000))
                    _add(f"{el.id}_height", format_mm(hm, loc), [str(hm)], critical=True)

    for el in scene_spec.elements:
        if el.type == "device":
            _add(f"{el.id}_label", el.label, [el.label.lower().split()[0]], critical=True)
        elif el.type == "service_zone":
            fm = float(el.meta.get("front_clearance_m", 0.8))
            _add(
                "front_clearance",
                format_m(fm, loc),
                [format_number(fm, 2, loc), format_number(fm, 1, loc)],
                critical=True,
            )
        elif el.type == "obstacle" and el.meta.get("obstacle_type") in ("existing_boiler", "expansion_tank"):
            _add(f"{el.id}_label", el.label, [el.label.lower().split()[0]], critical=False)

    # Verdict keyword
    v_key = {
        "FITS": "verdict_fits",
        "FITS_WITH_PREP": "verdict_fits_with_prep",
        "DOES_NOT_FIT": "verdict_does_not_fit",
        "NEEDS_WIDER_PHOTO": "verdict_needs_wider_photo",
    }[scene_spec.verdict]
    v_str = t(v_key, loc)
    _add("verdict", v_str, [v_str.lower()], critical=False)

    return expected


def verify_drawing_ocr(
    image_path: Path,
    scene_spec: DraughtsmanSceneSpec,
    *,
    engine: Literal["auto", "gemini", "tesseract"] = "auto",
) -> dict[str, Any]:
    """
    Run OCR on `image_path` and compare every extracted label and numeric measurement
    against `scene_spec` (`scene.json`).
    """
    used_engine = "none"
    extracted: ExtractedImageText | None = None
    error_msg: str | None = None

    if engine in ("auto", "gemini"):
        try:
            extracted = _extract_text_gemini(image_path)
            used_engine = f"gemini ({OCR_MODEL})"
        except Exception as exc:
            error_msg = str(exc)

    if extracted is None and engine in ("auto", "tesseract"):
        try:
            extracted = _extract_text_tesseract(image_path)
            used_engine = "tesseract"
            error_msg = None
        except Exception as exc:
            error_msg = error_msg or str(exc)

    if extracted is None:
        return {
            "image": image_path.name,
            "locale": scene_spec.locale,
            "engine": used_engine,
            "status": "skipped",
            "passed": False,
            "score_pct": 0.0,
            "matched": [],
            "missing": [],
            "locale_warnings": [],
            "error": error_msg or "No OCR backend available",
        }

    corpus = " | ".join(extracted.all_lines + extracted.measurements)
    corpus_low = _norm(corpus)
    expected = _build_expected_checks(scene_spec)

    matched: list[dict[str, str]] = []
    missing: list[dict[str, Any]] = []

    for item in expected:
        found = any(_norm(pat) in corpus_low for pat in item["patterns"])
        if found:
            matched.append({"key": item["key"], "expected": item["expected"]})
        else:
            missing.append({"key": item["key"], "expected": item["expected"], "critical": item["critical"]})

    # Check locale decimal separator consistency on metre measurements
    loc = normalize_locale(scene_spec.locale)
    locale_warnings: list[str] = []
    for meas in extracted.measurements:
        if loc == "de" and re.search(r"\d+\.\d+\s*m\b", meas):
            locale_warnings.append(f"Dot decimal found in DE drawing: '{meas}'")
        elif loc == "en" and re.search(r"\d+,\d+\s*m\b", meas):
            locale_warnings.append(f"Comma decimal found in EN drawing: '{meas}'")

    total = max(len(expected), 1)
    score_pct = round((len(matched) / total) * 100.0, 1)
    critical_missing = [m for m in missing if m["critical"]]
    passed = (len(critical_missing) == 0) and (score_pct >= 80.0)

    return {
        "image": image_path.name,
        "locale": loc,
        "engine": used_engine,
        "status": "pass" if passed else "warn",
        "passed": passed,
        "score_pct": score_pct,
        "matched_count": len(matched),
        "total_expected": len(expected),
        "matched": matched,
        "missing": missing,
        "locale_warnings": locale_warnings,
        "extracted_lines_count": len(extracted.all_lines),
        "extracted_measurements": extracted.measurements[:40],
    }
