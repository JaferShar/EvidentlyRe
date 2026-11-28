"""
Lightweight local server for `output/index.html` with live on-demand Nano Banana 2.1
rendering (`POST /api/render`) whenever you click any unrendered catalog model option!

Usage:
  python placement_prototype/scripts/serve_dashboard.py
  # Opens http://127.0.0.1:8765
"""

from __future__ import annotations

import json
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS_DIR))

import run_pipeline as rp  # noqa: E402
from scene_spec import build_scene_spec_from_analysis  # noqa: E402
from schemas import SceneAnalysis  # noqa: E402
from technical_drawing import (  # noqa: E402
    build_technical_drawing_prompt_b,
    generate_technical_drawing_nano_banana,
)

OUT_DIR = rp.OUT_DIR


class DashboardHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(OUT_DIR), **kwargs)

    def _send_json(self, status: int, data: dict) -> None:
        payload = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_POST(self) -> None:
        if self.path not in ("/api/render", "/api/render-drawing"):
            self.send_error(404)
            return

        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length).decode("utf-8"))
        site_id = body.get("site_id")
        model_id = body.get("model_id")

        try:
            analysis_path = rp.ANALYSES_DIR / f"{site_id}.json"
            if not analysis_path.exists():
                raise FileNotFoundError(f"Unknown site_id: {site_id}")
            rec = json.loads(analysis_path.read_text(encoding="utf-8"))
            scene = SceneAnalysis.model_validate(rec["scene"])
            m_obj = (
                next(
                    (m for m in rec["feasibility"]["recommended_models"] if m["model_id"] == model_id),
                    None,
                )
                if model_id
                else rec["feasibility"].get("primary_recommendation")
            )

            src_img = rp.IMAGES_DIR / scene.image_filename
            if not src_img.exists():
                orig_rel = rec.get("assets", {}).get("original_image")
                if orig_rel:
                    src_img = OUT_DIR / orig_rel

            if self.path == "/api/render-drawing":
                loc = body.get("locale") or rec.get("locale", "en")
                suffix = f"__{m_obj['model_id']}" if m_obj else ""
                out_draw = rp.DRAWINGS_DIR / f"{site_id}{suffix}_technical.jpg"
                force = bool(body.get("force"))
                spec = build_scene_spec_from_analysis(scene, rec["feasibility"], model_override=m_obj, locale=loc)
                ocr_rep = None
                if not out_draw.exists() or force:
                    label = f"{m_obj['manufacturer']} {m_obj['model']}" if m_obj else "BLOCKED"
                    print(f"[LIVE DRAWING + OCR] {site_id} -> {label} ({loc})...")
                    _, ocr_rep = generate_technical_drawing_nano_banana(
                        src_img,
                        scene,
                        rec["feasibility"],
                        out_draw,
                        model_override=m_obj,
                        locale=loc,
                        scene_spec=spec,
                        run_ocr_check=True,
                    )
                rel_url = f"drawings/{out_draw.name}"
                primary_id = (rec["feasibility"].get("primary_recommendation") or {}).get("model_id")
                prompt_b = build_technical_drawing_prompt_b(spec)
                if m_obj:
                    mid = m_obj["model_id"]
                    rec["assets"].setdefault("model_drawings", {})[mid] = rel_url
                    rec.setdefault("model_technical_drawing_prompts", {})[mid] = prompt_b
                    if ocr_rep:
                        rec.setdefault("ocr_reports", {})[mid] = ocr_rep
                        rp.OCR_DIR.mkdir(parents=True, exist_ok=True)
                        (rp.OCR_DIR / f"{site_id}__{mid}_ocr.json").write_text(
                            json.dumps(ocr_rep, indent=2, ensure_ascii=False), encoding="utf-8"
                        )
                    if mid == primary_id:
                        rec["assets"]["technical_drawing"] = rel_url
                else:
                    rec["assets"]["technical_drawing"] = rel_url
                    if ocr_rep:
                        rec.setdefault("ocr_reports", {})["_site"] = ocr_rep
                analysis_path.write_text(json.dumps(rec, indent=2, ensure_ascii=False), encoding="utf-8")

                col_path = OUT_DIR / "collection.json"
                col = json.loads(col_path.read_text(encoding="utf-8"))
                for item in col:
                    if item["scene"]["site_id"] == site_id:
                        if m_obj:
                            mid = m_obj["model_id"]
                            item["assets"].setdefault("model_drawings", {})[mid] = rel_url
                            item.setdefault("model_technical_drawing_prompts", {})[mid] = prompt_b
                            if ocr_rep:
                                item.setdefault("ocr_reports", {})[mid] = ocr_rep
                        item["assets"]["technical_drawing"] = rec["assets"]["technical_drawing"]
                col_path.write_text(json.dumps(col, indent=2, ensure_ascii=False), encoding="utf-8")
                catalog = json.loads(rp.CATALOG_PATH.read_text(encoding="utf-8"))
                rp.build_html_report(col, catalog, OUT_DIR / "index.html")
                self._send_json(200, {"drawing_url": rel_url, "ocr_report": ocr_rep})
                return

            if m_obj is None:
                raise ValueError(f"Model '{model_id}' not found for site '{site_id}'")

            out_img = rp.RENDERS_DIR / f"{site_id}__{model_id}_placed.jpg"
            if not out_img.exists():
                ov_img = rp.RENDERS_DIR / f"{site_id}__{model_id}_overlay.jpg"
                if not ov_img.exists():
                    ov_img = rp.RENDERS_DIR / f"{site_id}_overlay.jpg"
                print(f"[LIVE RENDER] {site_id} -> {m_obj['manufacturer']} {m_obj['model']}...")
                rp.render_with_nano_banana(src_img, ov_img if ov_img.exists() else None, scene, m_obj, out_img)

            rel_url = f"renders/{out_img.name}"
            rec["assets"].setdefault("model_renders", {})[model_id] = rel_url
            analysis_path.write_text(json.dumps(rec, indent=2, ensure_ascii=False), encoding="utf-8")

            # Also update collection.json & index.html so the new render persists across reloads
            col_path = OUT_DIR / "collection.json"
            col = json.loads(col_path.read_text(encoding="utf-8"))
            for item in col:
                if item["scene"]["site_id"] == site_id:
                    item["assets"].setdefault("model_renders", {})[model_id] = rel_url
            col_path.write_text(json.dumps(col, indent=2, ensure_ascii=False), encoding="utf-8")
            catalog = json.loads(rp.CATALOG_PATH.read_text(encoding="utf-8"))
            rp.build_html_report(col, catalog, OUT_DIR / "index.html")

            self._send_json(200, {"render_url": rel_url})
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})


def main() -> None:
    rp._load_dotenv()
    port = 8765
    server = ThreadingHTTPServer(("127.0.0.1", port), DashboardHandler)
    print(f"[SERVER] Heat Pump Placement Dashboard running at http://127.0.0.1:{port}")
    print("[SERVER] Click any catalog option -> click 'Generate Nano Banana Render' for live on-demand edits.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[SERVER] Stopped.")


if __name__ == "__main__":
    main()
