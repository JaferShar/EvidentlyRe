"""
Download real open datasets (hplib European KEYMARK heat pumps + NREL SAM CEC PV modules)
and build an enriched `data/catalog.json` combining raw performance records with verified
physical housing dimensions, airflow clearances, and R290 protection-zone rules needed for
room/site placement feasibility and blueprint rendering.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd
import requests

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "data" / "raw"
CATALOG_PATH = ROOT / "data" / "catalog.json"

HPLIB_URLS = [
    "https://raw.githubusercontent.com/RE-Lab-Projects/hplib/main/hplib/hplib_database.csv",
    "https://raw.githubusercontent.com/RE-Lab-Projects/hplib/master/hplib/hplib_database.csv",
]

CEC_URLS = [
    "https://raw.githubusercontent.com/NREL/SAM/develop/deploy/libraries/CEC%20Modules.csv",
    "https://raw.githubusercontent.com/NREL/SAM/main/deploy/libraries/CEC%20Modules.csv",
]

# Verified real-world dimensions, weights, clearances, and R290 safety zones for top
# German/European residential heat pump models (outdoor monoblock units & indoor towers/hydroboxes).
CURATED_HEAT_PUMPS: list[dict[str, Any]] = [
    {
        "id": "vaillant-arotherm-plus-vwl-55-6",
        "manufacturer": "Vaillant",
        "model": "aroTHERM plus VWL 55/6 A",
        "unit_role": "outdoor",
        "system_type": "Air/Water Monoblock",
        "rated_power_kw": 5.4,
        "heating_area_sqm_range": [70, 130],
        "refrigerant": "R290",
        "refrigerant_charge_kg": 0.6,
        "scop_35c": 4.6,
        "sound_power_dba": 51.0,
        "max_flow_temp_c": 75,
        "dimensions_mm": {"width": 1104, "depth": 454, "height": 750},
        "weight_kg": 100,
        "clearances_mm": {
            "front_discharge": 1500,
            "rear_wall": 300,
            "left_side": 500,
            "right_side": 500,
            "top": 500,
        },
        "r290_protection_zone_mm": 1000,
        "min_neighbor_distance_m": 3.0,
        "visual_description": (
            "compact dark anthracite-grey rectangular monoblock outdoor air-to-water heat pump "
            "(Vaillant aroTHERM plus style) with a single large black circular horizontal fan grille "
            "on the front left, matte grey louvered metal casing, standing on two low dark rubber/concrete mounting rails"
        ),
        "notes": "Very compact footprint and quietest small R290 monoblock; ideal for tight side yards.",
    },
    {
        "id": "bosch-compress-5800i-aw-7",
        "manufacturer": "Bosch",
        "model": "Compress 5800i AW 7 OR-S",
        "unit_role": "outdoor",
        "system_type": "Air/Water Monoblock",
        "rated_power_kw": 7.0,
        "heating_area_sqm_range": [110, 175],
        "refrigerant": "R290",
        "refrigerant_charge_kg": 0.95,
        "scop_35c": 4.85,
        "sound_power_dba": 42.0,
        "max_flow_temp_c": 75,
        "dimensions_mm": {"width": 1100, "depth": 540, "height": 800},
        "weight_kg": 146,
        "clearances_mm": {
            "front_discharge": 1500,
            "rear_wall": 400,
            "left_side": 500,
            "right_side": 500,
            "top": 500,
        },
        "r290_protection_zone_mm": 1000,
        "min_neighbor_distance_m": 2.5,
        "visual_description": (
            "modern sleek Bosch Compress 5800i AW outdoor heat pump unit with clean dark charcoal "
            "horizontal slatted front panel hiding the fan, metallic silver-grey side housing, "
            "mounted on a low concrete plinth pad"
        ),
        "notes": "Ultra-quiet (42 dB(A) ErP) — best choice when close to neighbor boundaries/fences.",
    },
    {
        "id": "stiebel-eltron-wpl-a-07-hk-230-plus",
        "manufacturer": "Stiebel Eltron",
        "model": "WPL-A 07 HK 230 Plus",
        "unit_role": "outdoor",
        "system_type": "Air/Water Monoblock",
        "rated_power_kw": 7.4,
        "heating_area_sqm_range": [120, 190],
        "refrigerant": "R290",
        "refrigerant_charge_kg": 1.2,
        "scop_35c": 4.7,
        "sound_power_dba": 48.0,
        "max_flow_temp_c": 75,
        "dimensions_mm": {"width": 1170, "depth": 727, "height": 960},
        "weight_kg": 150,
        "clearances_mm": {
            "front_discharge": 2000,
            "rear_wall": 400,
            "left_side": 500,
            "right_side": 500,
            "top": 600,
        },
        "r290_protection_zone_mm": 1000,
        "min_neighbor_distance_m": 3.0,
        "visual_description": (
            "Stiebel Eltron WPL-A outdoor air-source heat pump with clean matte silver-grey housing, "
            "dark grey recessed front air grille, sturdy minimalist German industrial casing on a concrete slab"
        ),
        "notes": "Robust all-season performance with deeper footprint (727 mm).",
    },
    {
        "id": "viessmann-vitocal-250-a-10",
        "manufacturer": "Viessmann",
        "model": "Vitocal 250-A AWO-E-AC 251.A10",
        "unit_role": "outdoor",
        "system_type": "Air/Water Monoblock",
        "rated_power_kw": 10.0,
        "heating_area_sqm_range": [150, 240],
        "refrigerant": "R290",
        "refrigerant_charge_kg": 2.0,
        "scop_35c": 4.9,
        "sound_power_dba": 53.0,
        "max_flow_temp_c": 70,
        "dimensions_mm": {"width": 1144, "depth": 600, "height": 1382},
        "weight_kg": 212,
        "clearances_mm": {
            "front_discharge": 2000,
            "rear_wall": 350,
            "left_side": 500,
            "right_side": 500,
            "top": 600,
        },
        "r290_protection_zone_mm": 1000,
        "min_neighbor_distance_m": 3.0,
        "visual_description": (
            "tall modern Viessmann Vitocal 250-A outdoor heat pump unit with distinctive diamond-textured "
            "anthracite-grey Vitographite front casing and dark vertical louvered side vents, sitting on a poured concrete base"
        ),
        "notes": "High-flow retrofit specialist (up to 70 °C) for older radiator-heated German homes; tall 1.38 m cabinet.",
    },
    {
        "id": "stiebel-eltron-wpl-a-17-hk-230-plus",
        "manufacturer": "Stiebel Eltron",
        "model": "WPL-A 17 HK 230 Plus",
        "unit_role": "outdoor",
        "system_type": "Air/Water Monoblock",
        "rated_power_kw": 16.5,
        "heating_area_sqm_range": [210, 340],
        "refrigerant": "R290",
        "refrigerant_charge_kg": 2.4,
        "scop_35c": 4.65,
        "sound_power_dba": 52.0,
        "max_flow_temp_c": 75,
        "dimensions_mm": {"width": 1170, "depth": 727, "height": 1365},
        "weight_kg": 209,
        "clearances_mm": {
            "front_discharge": 2500,
            "rear_wall": 400,
            "left_side": 500,
            "right_side": 500,
            "top": 600,
        },
        "r290_protection_zone_mm": 1000,
        "min_neighbor_distance_m": 3.5,
        "visual_description": (
            "large tall Stiebel Eltron WPL-A 17 outdoor air-source heat pump with clean matte silver-grey housing "
            "and dark grey front air grille, sitting on a heavy-duty concrete plinth"
        ),
        "notes": "High-output R290 unit (16.5 kW) suited for large 220–340 m² uninsulated or multi-floor homes.",
    },
    {
        "id": "viessmann-vitocal-250-a-19",
        "manufacturer": "Viessmann",
        "model": "Vitocal 250-A AWO-E-AC 251.A19",
        "unit_role": "outdoor",
        "system_type": "Air/Water Monoblock",
        "rated_power_kw": 18.5,
        "heating_area_sqm_range": [230, 380],
        "refrigerant": "R290",
        "refrigerant_charge_kg": 3.3,
        "scop_35c": 4.8,
        "sound_power_dba": 54.0,
        "max_flow_temp_c": 70,
        "dimensions_mm": {"width": 1144, "depth": 600, "height": 1382},
        "weight_kg": 225,
        "clearances_mm": {
            "front_discharge": 2500,
            "rear_wall": 350,
            "left_side": 500,
            "right_side": 500,
            "top": 600,
        },
        "r290_protection_zone_mm": 1000,
        "min_neighbor_distance_m": 3.5,
        "visual_description": (
            "large high-capacity Viessmann Vitocal 250-A 19 kW outdoor heat pump with diamond-textured "
            "anthracite-grey Vitographite front casing and dark vertical louvered side vents on a concrete foundation"
        ),
        "notes": "18.5–19 kW flagship R290 retrofit heat pump for large radiator-heated older buildings (up to 70 °C flow).",
    },
    {
        "id": "vaillant-arotherm-plus-vwl-125-6",
        "manufacturer": "Vaillant",
        "model": "aroTHERM plus VWL 125/6 A",
        "unit_role": "outdoor",
        "system_type": "Air/Water Monoblock",
        "rated_power_kw": 12.1,
        "heating_area_sqm_range": [180, 280],
        "refrigerant": "R290",
        "refrigerant_charge_kg": 1.3,
        "scop_35c": 4.7,
        "sound_power_dba": 58.0,
        "max_flow_temp_c": 75,
        "dimensions_mm": {"width": 1104, "depth": 450, "height": 1565},
        "weight_kg": 200,
        "clearances_mm": {
            "front_discharge": 2000,
            "rear_wall": 300,
            "left_side": 500,
            "right_side": 500,
            "top": 500,
        },
        "r290_protection_zone_mm": 1000,
        "min_neighbor_distance_m": 4.0,
        "visual_description": (
            "tall dual-fan dark anthracite-grey Vaillant aroTHERM plus outdoor heat pump unit "
            "with two stacked black circular fan grilles on the front face, mounted on dark support rails"
        ),
        "notes": "High-capacity dual-fan unit; slim 450 mm depth, requires generous neighbor noise clearance.",
    },
    {
        "id": "daikin-altherma-3-h-ht-14",
        "manufacturer": "Daikin",
        "model": "Altherma 3 H HT EPRA14DV3",
        "unit_role": "outdoor",
        "system_type": "Air/Water Monoblock",
        "rated_power_kw": 12.0,
        "heating_area_sqm_range": [170, 270],
        "refrigerant": "R32",
        "refrigerant_charge_kg": 3.25,
        "scop_35c": 4.56,
        "sound_power_dba": 54.0,
        "max_flow_temp_c": 70,
        "dimensions_mm": {"width": 1270, "depth": 533, "height": 1003},
        "weight_kg": 146,
        "clearances_mm": {
            "front_discharge": 1500,
            "rear_wall": 300,
            "left_side": 500,
            "right_side": 500,
            "top": 500,
        },
        "r290_protection_zone_mm": 0,
        "min_neighbor_distance_m": 3.0,
        "visual_description": (
            "Daikin Altherma 3 H HT outdoor heat pump unit with sleek horizontal black slatted front grille "
            "and matte dark grey casing, set on a concrete foundation pad"
        ),
        "notes": "R32 refrigerant (no propane basement-window protection zone); useful fallback when windows block all R290 zones.",
    },
    # --- Indoor Units / Hydronic Towers (for basement boiler / utility rooms) ---
    {
        "id": "vaillant-unitower-plus-190",
        "manufacturer": "Vaillant",
        "model": "uniTOWER plus VIH QW 190/6 E",
        "unit_role": "indoor",
        "system_type": "Indoor Hydronic Tower (190L DHW)",
        "rated_power_kw": 12.0,
        "heating_area_sqm_range": [70, 220],
        "refrigerant": "Water/Glycol (No Indoor Refrigerant)",
        "refrigerant_charge_kg": 0.0,
        "scop_35c": None,
        "sound_power_dba": 39.0,
        "max_flow_temp_c": 75,
        "dimensions_mm": {"width": 599, "depth": 693, "height": 1880},
        "weight_kg": 145,
        "clearances_mm": {
            "front_service": 700,
            "rear_wall": 50,
            "left_side": 100,
            "right_side": 100,
            "top": 200,
        },
        "r290_protection_zone_mm": 0,
        "min_ceiling_height_mm": 2080,
        "visual_description": (
            "clean matte white fridge-sized Vaillant uniTOWER indoor heat pump hydronic tower "
            "(~1.88 m tall, 60 cm wide) with a minimalist small dark digital controller screen at eye level "
            "and neat insulated copper heating pipes rising neatly from the top into the ceiling manifold"
        ),
        "notes": "All-in-one fridge-footprint indoor unit with 190L DHW cylinder; fits most German basements with >=2.08 m ceiling.",
    },
    {
        "id": "viessmann-vitocal-252-a-indoor-tower",
        "manufacturer": "Viessmann",
        "model": "Vitocal 252-A Indoor Tower (190L DHW)",
        "unit_role": "indoor",
        "system_type": "Indoor Hydronic Tower (190L DHW)",
        "rated_power_kw": 13.0,
        "heating_area_sqm_range": [100, 260],
        "refrigerant": "Water/Glycol (No Indoor Refrigerant)",
        "refrigerant_charge_kg": 0.0,
        "scop_35c": None,
        "sound_power_dba": 38.0,
        "max_flow_temp_c": 70,
        "dimensions_mm": {"width": 600, "depth": 597, "height": 1900},
        "weight_kg": 157,
        "clearances_mm": {
            "front_service": 700,
            "rear_wall": 50,
            "left_side": 100,
            "right_side": 100,
            "top": 200,
        },
        "r290_protection_zone_mm": 0,
        "min_ceiling_height_mm": 2100,
        "visual_description": (
            "sleek matte white Viessmann Vitocal 252-A indoor floor-standing hydronic tower "
            "with a slim dark glass touch display strip near the top front and clean vertical copper/insulated pipes "
            "connecting neatly at the top"
        ),
        "notes": "Ultra-compact 600 × 597 mm floor footprint; requires >=2.10 m ceiling height.",
    },
    {
        "id": "bosch-compress-5800i-aw-indoor-wall-plus-tank",
        "manufacturer": "Bosch",
        "model": "Compress 5800i AW AWE 12 E (Wall Hydrobox + Separate 200L Tank)",
        "unit_role": "indoor",
        "system_type": "Indoor Wall-Hung Hydrobox + Separate DHW Cylinder",
        "rated_power_kw": 12.0,
        "heating_area_sqm_range": [90, 240],
        "refrigerant": "Water/Glycol (No Indoor Refrigerant)",
        "refrigerant_charge_kg": 0.0,
        "scop_35c": None,
        "sound_power_dba": 36.0,
        "max_flow_temp_c": 75,
        "dimensions_mm": {"width": 1150, "depth": 650, "height": 1490},
        "footprint_shape": "split_cylinder_rect",
        "footprint_components": [
            {
                "id": "dhw_cylinder",
                "label": "200L DHW Cylinder",
                "short_label": "200L",
                "shape": "circle",
                "cx_mm": 300,
                "cy_mm": 325,
                "diameter_mm": 600,
                "height_mm": 1490,
                "elevation_base_mm": 0,
                "wall_mounted": False,
            },
            {
                "id": "wall_hydrobox",
                "label": "Wall Hydrobox (AWE 12 E)",
                "short_label": "AWE",
                "shape": "rect",
                "x_mm": 665,
                "y_mm": 0,
                "width_mm": 485,
                "depth_mm": 398,
                "height_mm": 700,
                "elevation_base_mm": 680,
                "wall_mounted": True,
            },
        ],
        "weight_kg": 118,
        "clearances_mm": {
            "front_service": 800,
            "rear_wall": 50,
            "left_side": 100,
            "right_side": 100,
            "top": 350,
        },
        "r290_protection_zone_mm": 0,
        "min_ceiling_height_mm": 1850,
        "visual_description": (
            "modern white Bosch wall-mounted compact indoor hydrobox unit with sleek black glass touch panel "
            "mounted on the masonry wall next to a clean cylindrical white insulated 200L hot water buffer tank "
            "standing on the tiled floor, with neat copper piping"
        ),
        "notes": "Ideal for low-ceiling basements (<2.05 m) where a 1.9 m monolithic tower will not fit.",
    },
]

CURATED_SOLAR_PANELS: list[dict[str, Any]] = [
    {
        "id": "trina-vertex-s-plus-445",
        "manufacturer": "Trina Solar",
        "model": "Vertex S+ TSM-445NEG9R.28",
        "technology": "N-Type i-TOPCon Dual-Glass",
        "rated_power_wp": 445,
        "efficiency_pct": 22.3,
        "dimensions_mm": {"length": 1762, "width": 1134, "depth": 30},
        "area_m2": 1.998,
        "weight_kg": 21.0,
        "voc_v": 52.6,
        "isc_a": 10.71,
        "warranty_product_years": 25,
        "warranty_performance_years": 30,
    },
    {
        "id": "jinko-tiger-neo-440",
        "manufacturer": "JinkoSolar",
        "model": "Tiger Neo N-Type JKM440N-54HL4R",
        "technology": "N-Type TOPCon",
        "rated_power_wp": 440,
        "efficiency_pct": 22.02,
        "dimensions_mm": {"length": 1762, "width": 1134, "depth": 30},
        "area_m2": 1.998,
        "weight_kg": 22.0,
        "voc_v": 39.38,
        "isc_a": 13.86,
        "warranty_product_years": 25,
        "warranty_performance_years": 30,
    },
    {
        "id": "aiko-neostar-2s-455",
        "manufacturer": "AIKO Solar",
        "model": "Neostar 2S A455-MAH54Mb",
        "technology": "N-Type ABC (All Back Contact)",
        "rated_power_wp": 455,
        "efficiency_pct": 22.8,
        "dimensions_mm": {"length": 1757, "width": 1134, "depth": 30},
        "area_m2": 1.992,
        "weight_kg": 21.5,
        "voc_v": 41.0,
        "isc_a": 14.15,
        "warranty_product_years": 25,
        "warranty_performance_years": 30,
    },
    {
        "id": "ja-solar-deepblue-4-pro-445",
        "manufacturer": "JA Solar",
        "model": "DeepBlue 4.0 Pro JAM54D40-445/LB",
        "technology": "N-Type Bifacial Dual-Glass",
        "rated_power_wp": 445,
        "efficiency_pct": 22.3,
        "dimensions_mm": {"length": 1762, "width": 1134, "depth": 30},
        "area_m2": 1.998,
        "weight_kg": 22.0,
        "voc_v": 39.1,
        "isc_a": 14.4,
        "warranty_product_years": 25,
        "warranty_performance_years": 30,
    },
    {
        "id": "qcells-qtron-blk-m-g2-440",
        "manufacturer": "Qcells",
        "model": "Q.TRON BLK M-G2+ 440",
        "technology": "N-Type Q.ANTUM NEO",
        "rated_power_wp": 440,
        "efficiency_pct": 22.5,
        "dimensions_mm": {"length": 1722, "width": 1134, "depth": 30},
        "area_m2": 1.953,
        "weight_kg": 21.2,
        "voc_v": 39.5,
        "isc_a": 13.9,
        "warranty_product_years": 25,
        "warranty_performance_years": 25,
    },
]


def download_first_working(urls: list[str], dest: Path) -> str | None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    for url in urls:
        try:
            resp = requests.get(url, timeout=30)
            if resp.status_code == 200 and len(resp.content) > 1000:
                dest.write_bytes(resp.content)
                print(f"[OK] Downloaded {dest.name} ({len(resp.content):,} bytes) from {url}")
                return url
            print(f"[WARN] HTTP {resp.status_code} for {url}")
        except Exception as exc:
            print(f"[WARN] Failed {url}: {exc}")
    return None


def summarize_hplib(csv_path: Path) -> dict[str, Any]:
    if not csv_path.exists():
        return {"downloaded": False, "record_count": 0, "top_manufacturers": {}, "sample_records": []}

    df = pd.read_csv(csv_path, encoding="utf-8", on_bad_lines="skip")
    mfr_col = "Manufacturer" if "Manufacturer" in df.columns else df.columns[0]
    counts = df[mfr_col].dropna().astype(str).value_counts().head(15).to_dict()

    # Pull matching European residential records for key manufacturers
    target_brands = ("Viessmann", "Vaillant", "Bosch", "Stiebel", "Daikin", "Buderus", "Wolf", "NIBE")
    mask = df[mfr_col].astype(str).apply(lambda x: any(b.lower() in x.lower() for b in target_brands))
    subset = df[mask].copy()

    keep_cols = [
        c
        for c in [
            "Manufacturer",
            "Model",
            "Titel",
            "Type",
            "Subtype",
            "Rated Power low T [kW]",
            "Rated Power medium T [kW]",
            "Refrigerant",
            "Mass of Refrigerant [kg]",
            "SPL indoor low Power [dBA]",
            "SPL outdoor low Power [dBA]",
            "SPL outdoor high Power [dBA]",
            "Max. water heating temperature [°C]",
            "SCOP",
            "P_th_h_ref [W]",
            "COP_ref",
        ]
        if c in subset.columns
    ]
    sample_records = (
        subset[keep_cols]
        .dropna(how="all")
        .head(40)
        .where(pd.notnull(subset[keep_cols].head(40)), None)
        .to_dict(orient="records")
    )

    return {
        "downloaded": True,
        "file": str(csv_path.relative_to(ROOT)).replace("\\", "/"),
        "record_count": int(len(df)),
        "columns": list(df.columns),
        "top_manufacturers": {str(k): int(v) for k, v in counts.items()},
        "key_eu_brand_records": int(len(subset)),
        "sample_records": sample_records,
    }


def summarize_cec(csv_path: Path) -> dict[str, Any]:
    if not csv_path.exists():
        return {"downloaded": False, "record_count": 0, "sample_records": []}

    # NREL SAM CEC Modules.csv has 2 metadata header rows below row 0 (units + descriptions)
    df = pd.read_csv(csv_path, skiprows=[1, 2], low_memory=False)
    name_col = df.columns[0]
    target_brands = ("Trina", "Jinko", "JA Solar", "Q CELLS", "Hanwha", "LONGi", "AIKO")
    mask = df[name_col].astype(str).apply(lambda x: any(b.lower() in x.lower() for b in target_brands))
    subset = df[mask].copy()

    # Sort by highest STC wattage if available
    if "STC" in subset.columns:
        subset["STC_num"] = pd.to_numeric(subset["STC"], errors="coerce")
        subset = subset.sort_values("STC_num", ascending=False)

    keep_cols = [
        c
        for c in [name_col, "Technology", "STC", "PTC", "A_c", "Length", "Width", "V_oc_ref", "I_sc_ref"]
        if c in subset.columns
    ]
    top_rows = subset[keep_cols].head(30)
    sample_records = top_rows.where(pd.notnull(top_rows), None).to_dict(orient="records")

    return {
        "downloaded": True,
        "file": str(csv_path.relative_to(ROOT)).replace("\\", "/"),
        "record_count": int(len(df)),
        "columns": list(df.columns)[:20],
        "key_brand_records": int(len(subset)),
        "sample_records": sample_records,
    }


def main() -> None:
    hplib_path = RAW_DIR / "hplib_database.csv"
    cec_path = RAW_DIR / "cec_modules.csv"

    hplib_src = download_first_working(HPLIB_URLS, hplib_path) if not hplib_path.exists() else "cached"
    cec_src = download_first_working(CEC_URLS, cec_path) if not cec_path.exists() else "cached"

    catalog = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "sources": {
            "hplib_keymark": hplib_src,
            "nrel_sam_cec_modules": cec_src,
            "physical_dimensions": "Manufacturer German/EU planning datasheets (2025/2026)",
        },
        "curated_heat_pumps": CURATED_HEAT_PUMPS,
        "curated_solar_panels": CURATED_SOLAR_PANELS,
        "raw_datasets": {
            "hplib_keymark": summarize_hplib(hplib_path),
            "nrel_cec_modules": summarize_cec(cec_path),
        },
    }

    CATALOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    CATALOG_PATH.write_text(json.dumps(catalog, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"[OK] Wrote {CATALOG_PATH}")
    print(f"     Curated heat pumps: {len(CURATED_HEAT_PUMPS)} (outdoor + indoor)")
    print(f"     Curated solar panels: {len(CURATED_SOLAR_PANELS)}")
    print(f"     Raw hplib rows: {catalog['raw_datasets']['hplib_keymark']['record_count']}")
    print(f"     Raw CEC PV rows: {catalog['raw_datasets']['nrel_cec_modules']['record_count']}")


if __name__ == "__main__":
    main()
