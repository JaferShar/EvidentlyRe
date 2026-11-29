"""
Lightweight local server for `output/index.html` with live on-demand Nano Banana 2.1
rendering (`POST /api/render`) whenever you click any unrendered catalog model option!

Usage:
  python placement_prototype/scripts/serve_dashboard.py
  # Opens http://127.0.0.1:8765
"""

from __future__ import annotations

import base64
import json
import sys
import time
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
from visual_critic import render_and_verify_placement  # noqa: E402

OUT_DIR = rp.OUT_DIR
UPLOADS_DIR = OUT_DIR / "uploads"


def _decode_uploaded_image(image_b64: str, filename: str) -> tuple[bytes, str]:
    raw = image_b64.strip()
    ext = Path(filename or "field_photo.jpg").suffix.lower()
    if raw.startswith("data:") and "," in raw:
        header, raw = raw.split(",", 1)
        if "png" in header.lower():
            ext = ".png"
        elif "webp" in header.lower():
            ext = ".webp"
        elif "jpeg" in header.lower() or "jpg" in header.lower():
            ext = ".jpg"
    if ext not in (".jpg", ".jpeg", ".png", ".webp"):
        ext = ".jpg"
    return base64.b64decode(raw), ext


class DashboardHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(OUT_DIR), **kwargs)

    def _send_json(self, status: int, data: dict) -> None:
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_POST(self) -> None:
        if self.path not in ("/api/analyze", "/api/render", "/api/render-drawing"):
            self.send_error(404)
            return

        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length).decode("utf-8"))

        if self.path == "/api/analyze":
            try:
                image_b64 = body.get("image_base64") or ""
                filename = body.get("filename") or "field_photo.jpg"
                if not image_b64:
                    raise ValueError("Missing image_base64 in request body")

                img_bytes, ext = _decode_uploaded_image(image_b64, filename)
                stem = rp._slugify(Path(filename).stem) or "field_photo"
                site_id = f"{stem}_{int(time.time()) % 100000}"
                UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
                upload_path = UPLOADS_DIR / f"{site_id}{ext}"
                upload_path.write_bytes(img_bytes)

                catalog = json.loads(rp.CATALOG_PATH.read_text(encoding="utf-8"))
                locale = body.get("locale") or "en"
                gen_render = bool(body.get("generate_render", False))
                enable_critic = bool(body.get("enable_visual_critic", True))

                print(f"[API /api/analyze] Processing new field photo '{filename}' as site_id='{site_id}'...")
                record = rp.analyze_new_field_photo(
                    upload_path,
                    catalog,
                    site_id=site_id,
                    live_nano_banana=gen_render,
                    live_technical_drawings=False,
                    enable_visual_critic=enable_critic,
                    force_render=True,
                    locale=locale,
                )
                rp.upsert_collection_record(record, catalog, prepend=True)
                self._send_json(200, {"record": record})
                return
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
                return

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
            render_critic_rep = None
            if not out_img.exists() or bool(body.get("force")):
                ov_img = rp.RENDERS_DIR / f"{site_id}__{model_id}_overlay.jpg"
                if not ov_img.exists():
                    ov_img = rp.RENDERS_DIR / f"{site_id}_overlay.jpg"
                print(f"[LIVE RENDER + CRITIC] {site_id} -> {m_obj['manufacturer']} {m_obj['model']}...")
                _, render_critic_rep = render_and_verify_placement(
                    original_image=src_img,
                    overlay_image=ov_img if ov_img.exists() else None,
                    scene=scene,
                    primary=m_obj,
                    out_path=out_img,
                    render_fn=rp.render_with_nano_banana,
                    enable_critic=bool(body.get("enable_visual_critic", True)),
                    max_retries=1,
                )

            rel_url = f"renders/{out_img.name}"
            rec["assets"].setdefault("model_renders", {})[model_id] = rel_url
            if render_critic_rep is not None:
                rec["visual_critic"] = rec.get("visual_critic") or {}
                rec["visual_critic"]["render"] = render_critic_rep.model_dump()
                rp.CRITIC_DIR.mkdir(parents=True, exist_ok=True)
                (rp.CRITIC_DIR / f"{site_id}_critic.json").write_text(
                    json.dumps(rec["visual_critic"], indent=2, ensure_ascii=False), encoding="utf-8"
                )
            analysis_path.write_text(json.dumps(rec, indent=2, ensure_ascii=False), encoding="utf-8")

            # Also update collection.json & index.html so the new render persists across reloads
            col_path = OUT_DIR / "collection.json"
            col = json.loads(col_path.read_text(encoding="utf-8"))
            for item in col:
                if item["scene"]["site_id"] == site_id:
                    item["assets"].setdefault("model_renders", {})[model_id] = rel_url
                    if render_critic_rep is not None:
                        item["visual_critic"] = rec["visual_critic"]
            col_path.write_text(json.dumps(col, indent=2, ensure_ascii=False), encoding="utf-8")
            catalog = json.loads(rp.CATALOG_PATH.read_text(encoding="utf-8"))
            rp.build_html_report(col, catalog, OUT_DIR / "index.html")

            self._send_json(
                200,
                {
                    "render_url": rel_url,
                    "render_critic": render_critic_rep.model_dump() if render_critic_rep else None,
                },
            )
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
