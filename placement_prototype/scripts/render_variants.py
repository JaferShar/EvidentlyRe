"""
Generate photorealistic Nano Banana 2.1 renders in parallel for key alternative catalog
models so clicking between options in `output/index.html` swaps real placed renders
instantaneously even offline.
"""

from __future__ import annotations

import json
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS_DIR))

import run_pipeline as rp  # noqa: E402
from schemas import SceneAnalysis  # noqa: E402

TARGETS = [
    ("walkway_dual_windows", "vaillant-arotherm-plus-vwl-55-6"),
    ("walkway_dual_windows", "viessmann-vitocal-250-a-10"),
    ("walkway_dual_windows", "stiebel-eltron-wpl-a-07-hk-230-plus"),
    ("basement_boiler_room", "vaillant-unitower-plus-190"),
]


def _render_one(site_id: str, model_id: str) -> str:
    out_img = rp.RENDERS_DIR / f"{site_id}__{model_id}_placed.jpg"
    if out_img.exists():
        return f"[CACHED] {out_img.name}"

    rec = json.loads((rp.ANALYSES_DIR / f"{site_id}.json").read_text(encoding="utf-8"))
    scene = SceneAnalysis.model_validate(rec["scene"])
    m_obj = next(m for m in rec["feasibility"]["recommended_models"] if m["model_id"] == model_id)
    src_img = rp.IMAGES_DIR / scene.image_filename
    ov_img = rp.RENDERS_DIR / f"{site_id}_overlay.jpg"

    rp.render_with_nano_banana(src_img, ov_img if ov_img.exists() else None, scene, m_obj, out_img)
    return f"[OK] {out_img.name}"


def main() -> None:
    rp._load_dotenv()
    with ThreadPoolExecutor(max_workers=4) as pool:
        futs = {pool.submit(_render_one, sid, mid): (sid, mid) for sid, mid in TARGETS}
        for fut in as_completed(futs):
            print(fut.result(), flush=True)


if __name__ == "__main__":
    main()
