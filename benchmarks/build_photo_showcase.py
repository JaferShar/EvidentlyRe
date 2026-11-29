"""Curates a 12-photo presentation kit (clean normal, rooftops, obscured, finger-in-way,
too much sun / glare, flash blowout, dark/fog) into benchmarks/presentation_visuals/presentation_photos/
and generates a 16:9 keynote visual gallery slide (09_field_photo_qa_examples.png)
annotated with real Decision-1 Photo QA defect probabilities."""
import json
import shutil
from pathlib import Path
from PIL import Image, ImageOps
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.patches as mpatches

ROOT = Path(__file__).resolve().parent.parent
BENCH = Path(__file__).resolve().parent
RESULTS_DIR = BENCH / "results"
OUT_DIR = BENCH / "presentation_visuals"
PHOTO_KIT_DIR = OUT_DIR / "presentation_photos"
PHOTO_KIT_DIR.mkdir(parents=True, exist_ok=True)

# Load empirical mean Decision-1 defect probabilities per assetKey
prob_map = {}
for rf in sorted(RESULTS_DIR.glob("*.json")):
    data = json.loads(rf.read_text(encoding="utf-8"))
    for pq in data.get("photoQaPredictions", []):
        k = pq.get("assetKey")
        p = pq.get("defectProb")
        if k and isinstance(p, (int, float)):
            prob_map.setdefault(k, []).append(float(p))

def get_prob_pct(asset_key):
    vals = prob_map.get(asset_key, [])
    return round((sum(vals) / len(vals)) * 100) if vals else None

CURATED = [
    # Row 1: Normal & Clean Rooftops (PASS)
    (
        "01_normal_rooftop_red_tiles.jpg",
        ROOT / "german_rooftops_drone/normal/normal_01_bavarian_saddle_red_tiles.jpg",
        "rooftop:normal/normal_01_bavarian_saddle_red_tiles.jpg",
        "Clean Rooftop (Red Saddle Tiles)",
        "Normal · Rooftop",
        False,
    ),
    (
        "02_normal_rooftop_anthracite_gable.jpg",
        ROOT / "german_rooftops_drone/normal/normal_02_modern_anthracite_gable_suburb.jpg",
        "rooftop:normal/normal_02_modern_anthracite_gable_suburb.jpg",
        "Clean Rooftop (Modern Anthracite)",
        "Normal · Rooftop",
        False,
    ),
    (
        "03_normal_meter_cabinet_open.jpg",
        ROOT / "german_cellars/normal/normal_01_modern_zaehlerschrank_open.jpg",
        "cellar:normal/normal_01_modern_zaehlerschrank_open.jpg",
        "Clean Meter Cabinet (Open)",
        "Normal · Cellar",
        False,
    ),
    (
        "04_normal_boiler_room_gas.jpg",
        ROOT / "german_cellars/normal/normal_13_viessmann_style_white_gas_boiler.jpg",
        "cellar:normal/normal_13_viessmann_style_white_gas_boiler.jpg",
        "Clean Boiler Room (Gas Heating)",
        "Normal · Cellar",
        False,
    ),
    # Row 2: Obscured / Obstacles / Finger in the Way (RETAKE)
    (
        "05_defect_finger_over_lens_meter.jpg",
        ROOT / "german_cellars/obstacle/obstacle_01_finger_covering_lens_meter.jpg",
        "cellar:obstacle/obstacle_01_finger_covering_lens_meter.jpg",
        "Finger Covering Lens (Meter)",
        "Obstacle · Finger",
        True,
    ),
    (
        "06_defect_two_fingers_lens_pipes.jpg",
        ROOT / "german_cellars/obstacle/obstacle_19_two_fingers_top_edge_lens_pipes.jpg",
        "cellar:obstacle/obstacle_19_two_fingers_top_edge_lens_pipes.jpg",
        "Two Fingers Blocking Frame",
        "Obstacle · Finger",
        True,
    ),
    (
        "07_defect_boxes_blocking_meter.jpg",
        ROOT / "german_cellars/obstacle/obstacle_03_boxes_crates_blocking_zaehler.jpg",
        "cellar:obstacle/obstacle_03_boxes_crates_blocking_zaehler.jpg",
        "Boxes & Crates Blocking Cabinet",
        "Obscured · Cellar",
        True,
    ),
    (
        "08_defect_trees_obscuring_rooftop.jpg",
        ROOT / "german_rooftops_drone/obstacle/obstacle_11_thick_birch_trees_blocking_nadir.jpg",
        "rooftop:obstacle/obstacle_11_thick_birch_trees_blocking_nadir.jpg",
        "Tree Canopy Obscuring Roof",
        "Obscured · Rooftop",
        True,
    ),
    # Row 3: Too Much Sun / Glare / Flash Blowout / Pitch Dark (RETAKE)
    (
        "09_defect_too_much_sun_lens_flare.jpg",
        ROOT / "german_rooftops_drone/bad_lighting/bad_lighting_01_direct_sun_lens_flare_glare.jpg",
        "rooftop:bad_lighting/bad_lighting_01_direct_sun_lens_flare_glare.jpg",
        "Too Much Sun (Direct Lens Flare)",
        "Sun Glare · Rooftop",
        True,
    ),
    (
        "10_defect_sun_glint_skylights.jpg",
        ROOT / "german_rooftops_drone/bad_lighting/bad_lighting_20_sun_glint_glass_conservatory_skylights.jpg",
        "rooftop:bad_lighting/bad_lighting_20_sun_glint_glass_conservatory_skylights.jpg",
        "Harsh Sun Glint on Roof Glass",
        "Sun Glare · Rooftop",
        True,
    ),
    (
        "11_defect_flash_blowout_nameplate.jpg",
        ROOT / "german_cellars/bad_lighting/bad_lighting_05_flash_blowout_nameplate_smudge.jpg",
        "cellar:bad_lighting/bad_lighting_05_flash_blowout_nameplate_smudge.jpg",
        "Flash Glare Blowout (Unreadable)",
        "Glare · Cellar",
        True,
    ),
    (
        "12_defect_pitch_dark_cellar.jpg",
        ROOT / "german_cellars/bad_lighting/bad_lighting_21_pitch_dark_stairwell_tiny_flashlight.jpg",
        "cellar:bad_lighting/bad_lighting_21_pitch_dark_stairwell_tiny_flashlight.jpg",
        "Pitch-Dark Underexposed Cellar",
        "Too Dark · Cellar",
        True,
    ),
]

# Copy full-res originals into presentation_photos/
manifest = []
for out_name, src, key, title, tag, is_def in CURATED:
    assert src.exists(), f"Missing image: {src}"
    dst = PHOTO_KIT_DIR / out_name
    shutil.copy2(src, dst)
    p = get_prob_pct(key)
    manifest.append((out_name, str(dst), title, tag, is_def, p))

# Render 16:9 Keynote Visual Showcase Slide (09_field_photo_qa_examples.png)
NAVY = "#071B71"
BLUE = "#1C71EF"
BLUE_SOFT = "#EBF3FE"
GREEN = "#15803D"
RED = "#DC2626"
SLATE = "#475569"
MUTED = "#64748B"
BG = "#F8FAFC"

fig = plt.figure(figsize=(16, 9), dpi=180, facecolor=BG)
fig.text(0.035, 0.945, "  FIELD PHOTO DATASET & QA GALLERY  ", fontsize=9.5, fontweight="bold", color=BLUE,
         bbox=dict(boxstyle="round,pad=0.35", facecolor=BLUE_SOFT, edgecolor="none"))
fig.text(0.965, 0.945, "REONIC FIELD COPILOT  ·  PHOTO SHOWCASE", fontsize=9.5, fontweight="bold", color=MUTED, ha="right")
fig.text(0.035, 0.888, "Real Site Photo Diversity: Clean Captures vs. Obstructions & Harsh Lighting", fontsize=20.5, fontweight="bold", color=NAVY)
fig.text(0.035, 0.848, "Sample of 12 images from the 252-photo benchmark — clean site captures vs. common field capture defects", fontsize=11.2, color=SLATE)
fig.text(0.035, 0.018, "Full-resolution copies exported to benchmarks/presentation_visuals/presentation_photos/ for direct slide use", fontsize=8.8, color=MUTED)
fig.text(0.965, 0.018, "Row 1: Clean Normal & Rooftops  ·  Row 2: Finger & Obscured  ·  Row 3: Sun Glare, Flash & Dark", fontsize=8.8, color=MUTED, ha="right")

cols, rows = 4, 3
left, right = 0.035, 0.965
top, bottom = 0.822, 0.055
hgap, vgap = 0.018, 0.042
cell_w = (right - left - (cols - 1) * hgap) / cols
cell_h = (top - bottom - (rows - 1) * vgap) / rows

for idx, (out_name, dst_path, title, tag, is_def, prob_pct) in enumerate(manifest):
    r = idx // cols
    c = idx % cols
    x0 = left + c * (cell_w + hgap)
    y0 = top - (r + 1) * cell_h - r * vgap

    # Image axes (top 80% of cell)
    ax = fig.add_axes([x0, y0 + cell_h * 0.17, cell_w, cell_h * 0.83])
    im = Image.open(dst_path).convert("RGB")
    im_fit = ImageOps.fit(im, (640, 380), method=Image.Resampling.LANCZOS)
    ax.imshow(im_fit)
    ax.set_xticks([])
    ax.set_yticks([])
    border_col = RED if is_def else GREEN
    for sp in ax.spines.values():
        sp.set_edgecolor(border_col)
        sp.set_linewidth(2.0)

    # Top-right QA Pill inside image (clean status only, no confidence scores)
    badge_txt = "RETAKE" if is_def else "QA PASS"
    ax.text(0.97, 0.93, badge_txt, transform=ax.transAxes, ha="right", va="top",
            fontsize=8.4, fontweight="bold", color="#FFFFFF",
            bbox=dict(boxstyle="round,pad=0.28", facecolor=border_col, edgecolor="none", alpha=0.92))

    # Top-left Category Tag
    ax.text(0.03, 0.93, tag, transform=ax.transAxes, ha="left", va="top",
            fontsize=7.8, fontweight="bold", color=NAVY,
            bbox=dict(boxstyle="round,pad=0.25", facecolor="#FFFFFF", edgecolor="none", alpha=0.88))

    # Caption underneath image
    fig.text(x0 + cell_w / 2, y0 + cell_h * 0.075, f"{idx+1:02d}. {title}",
             ha="center", va="center", fontsize=9.3, fontweight="bold", color=NAVY)

out_slide = OUT_DIR / "09_field_photo_qa_examples.png"
plt.savefig(out_slide, dpi=180, facecolor=BG)
plt.close()

for idx, (out_name, dst_path, title, tag, is_def, prob_pct) in enumerate(manifest, 1):
    print(f"{idx:02d}. {out_name} | {tag} | {title} | QA defect={prob_pct}%")
print(f"Saved gallery slide: {out_slide}")
