"""Pre-resize all 252 benchmark images into benchmarks/.img_cache/ (max 1024px JPEG Q82)
so 100-scenario multimodal evaluation runs fast and stays well under API payload limits
without modifying any original images."""
import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BENCH = Path(__file__).resolve().parent
CACHE = BENCH / ".img_cache"
CACHE.mkdir(parents=True, exist_ok=True)

data = json.loads((BENCH / "scenarios_100.json").read_text(encoding="utf-8"))
url_to_disk = {}

for sc in data["scenarios"]:
    for ph in sc["photos"]:
        u = ph["url"]
        if u in url_to_disk:
            continue
        if u.startswith("/assets/photos/"):
            p = ROOT / "Hackathon Images" / u[len("/assets/photos/"):]
        elif u.startswith("/assets/cellars/"):
            p = ROOT / "german_cellars" / u[len("/assets/cellars/"):]
        elif u.startswith("/assets/rooftops/"):
            p = ROOT / "german_rooftops_drone" / u[len("/assets/rooftops/"):]
        elif u.startswith("/assets/benchmark-photos/"):
            p = BENCH / "extra_images" / u[len("/assets/benchmark-photos/"):]
        else:
            continue
        url_to_disk[u] = p


def process_one(item):
    u, src = item
    safe_name = u.strip("/").replace("/", "__")
    if not safe_name.lower().endswith((".jpg", ".jpeg")):
        safe_name += ".jpg"
    dst = CACHE / safe_name
    if dst.exists() and dst.stat().st_size > 1000:
        return (u, str(dst), True)
    with Image.open(src) as im:
        im = im.convert("RGB")
        im.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
        im.save(dst, format="JPEG", quality=82, optimize=True)
    return (u, str(dst), False)


with ThreadPoolExecutor(max_workers=8) as ex:
    results = list(ex.map(process_one, url_to_disk.items()))

index = {u: dst for u, dst, _ in results}
(CACHE / "index.json").write_text(json.dumps(index, indent=2), encoding="utf-8")
cached = sum(1 for _, _, c in results if c)
print(f"Image cache ready: {len(results)} unique images ({cached} cached, {len(results)-cached} resized)")
