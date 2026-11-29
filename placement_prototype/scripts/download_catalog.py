"""
Download real open datasets (hplib European KEYMARK heat pumps + NREL SAM CEC PV modules +
NREL SAM CEC PV inverters) and build an enriched `data/catalog.json` combining raw performance
records with verified physical housing dimensions, airflow/cooling clearances, roof mounting
setbacks, and R290 protection-zone rules needed for site placement feasibility and blueprint rendering.
"""

from __future__ import annotations

import json
import math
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

CEC_INVERTER_URLS = [
    "https://raw.githubusercontent.com/NREL/SAM/develop/deploy/libraries/CEC%20Inverters.csv",
    "https://raw.githubusercontent.com/NREL/SAM/main/deploy/libraries/CEC%20Inverters.csv",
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
        "unit_role": "roof_pv",
        "system_type": "PV Solar Module",
        "technology": "N-Type i-TOPCon Dual-Glass",
        "cell_count": 144,
        "frame_color": "Black anodized aluminum",
        "rated_power_wp": 445,
        "efficiency_pct": 22.3,
        "dimensions_mm": {"length": 1762, "width": 1134, "depth": 30},
        "area_m2": 1.998,
        "weight_kg": 21.0,
        "weight_per_m2_kg": 10.5,
        "voc_v": 52.6,
        "isc_a": 10.71,
        "vmp_v": 44.3,
        "imp_a": 10.05,
        "temp_coeff_pmax_pct_per_c": -0.30,
        "snow_load_pa": 5400,
        "wind_load_pa": 4000,
        "mounting_clearances_mm": {
            "ridge_setback": 300,
            "eave_setback": 300,
            "gable_edge_setback": 300,
            "obstacle_setback": 400,
            "module_gap": 20,
            "rail_standoff": 110,
            "fire_wall_setback_lbo": 500,
        },
        "warranty_product_years": 25,
        "warranty_performance_years": 30,
        "visual_description": (
            "sleek full-black Trina Vertex S+ dual-glass monocrystalline solar panels (1762 × 1134 mm) "
            "mounted flush on anodized dark aluminum roof rails with minimal 20 mm inter-module clamps"
        ),
        "notes": "High-voltage 144-cell dual-glass module; ideal for shorter strings and German LBO 0.5 m fire-wall setback.",
    },
    {
        "id": "jinko-tiger-neo-440",
        "manufacturer": "JinkoSolar",
        "model": "Tiger Neo N-Type JKM440N-54HL4R",
        "unit_role": "roof_pv",
        "system_type": "PV Solar Module",
        "technology": "N-Type TOPCon",
        "cell_count": 108,
        "frame_color": "Black anodized aluminum",
        "rated_power_wp": 440,
        "efficiency_pct": 22.02,
        "dimensions_mm": {"length": 1762, "width": 1134, "depth": 30},
        "area_m2": 1.998,
        "weight_kg": 22.0,
        "weight_per_m2_kg": 11.0,
        "voc_v": 39.38,
        "isc_a": 13.86,
        "vmp_v": 32.81,
        "imp_a": 13.41,
        "temp_coeff_pmax_pct_per_c": -0.29,
        "snow_load_pa": 6000,
        "wind_load_pa": 4000,
        "mounting_clearances_mm": {
            "ridge_setback": 300,
            "eave_setback": 300,
            "gable_edge_setback": 300,
            "obstacle_setback": 400,
            "module_gap": 20,
            "rail_standoff": 110,
            "fire_wall_setback_lbo": 500,
        },
        "warranty_product_years": 25,
        "warranty_performance_years": 30,
        "visual_description": (
            "matte black Jinko Tiger Neo N-Type solar panels (1762 × 1134 mm) with subtle dark silver busbars "
            "mounted cleanly in uniform rows on black roof hooks and rails"
        ),
        "notes": "Heavy-duty 6000 Pa snow load rating; widely deployed across German pitched residential roofs.",
    },
    {
        "id": "aiko-neostar-2s-455",
        "manufacturer": "AIKO Solar",
        "model": "Neostar 2S A455-MAH54Mb",
        "unit_role": "roof_pv",
        "system_type": "PV Solar Module",
        "technology": "N-Type ABC (All Back Contact)",
        "cell_count": 108,
        "frame_color": "Full-black anodized aluminum",
        "rated_power_wp": 455,
        "efficiency_pct": 22.8,
        "dimensions_mm": {"length": 1757, "width": 1134, "depth": 30},
        "area_m2": 1.992,
        "weight_kg": 21.5,
        "weight_per_m2_kg": 10.8,
        "voc_v": 41.0,
        "isc_a": 14.15,
        "vmp_v": 34.4,
        "imp_a": 13.23,
        "temp_coeff_pmax_pct_per_c": -0.26,
        "snow_load_pa": 5400,
        "wind_load_pa": 2400,
        "mounting_clearances_mm": {
            "ridge_setback": 300,
            "eave_setback": 300,
            "gable_edge_setback": 300,
            "obstacle_setback": 400,
            "module_gap": 20,
            "rail_standoff": 110,
            "fire_wall_setback_lbo": 500,
        },
        "warranty_product_years": 25,
        "warranty_performance_years": 30,
        "visual_description": (
            "ultra-uniform obsidian full-black AIKO Neostar 2S All-Back-Contact solar panels (1757 × 1134 mm) "
            "with zero visible front gridlines or busbars, flush-mounted on black aluminum rails"
        ),
        "notes": "Top residential efficiency (22.8%) with partial-shading optimization and pure-black aesthetics.",
    },
    {
        "id": "ja-solar-deepblue-4-pro-445",
        "manufacturer": "JA Solar",
        "model": "DeepBlue 4.0 Pro JAM54D40-445/LB",
        "unit_role": "roof_pv",
        "system_type": "PV Solar Module",
        "technology": "N-Type Bifacial Dual-Glass",
        "cell_count": 108,
        "frame_color": "Black anodized aluminum",
        "rated_power_wp": 445,
        "efficiency_pct": 22.3,
        "dimensions_mm": {"length": 1762, "width": 1134, "depth": 30},
        "area_m2": 1.998,
        "weight_kg": 22.0,
        "weight_per_m2_kg": 11.0,
        "voc_v": 39.1,
        "isc_a": 14.4,
        "vmp_v": 32.65,
        "imp_a": 13.63,
        "temp_coeff_pmax_pct_per_c": -0.29,
        "snow_load_pa": 5400,
        "wind_load_pa": 2400,
        "mounting_clearances_mm": {
            "ridge_setback": 300,
            "eave_setback": 300,
            "gable_edge_setback": 300,
            "obstacle_setback": 400,
            "module_gap": 20,
            "rail_standoff": 110,
            "fire_wall_setback_lbo": 500,
        },
        "warranty_product_years": 25,
        "warranty_performance_years": 30,
        "visual_description": (
            "black-framed JA Solar DeepBlue 4.0 Pro bifacial dual-glass PV modules (1762 × 1134 mm) "
            "mounted on dark roof rails or low-tilt aerodynamic flat-roof ballast racks"
        ),
        "notes": "Bifacial gain (+5–15% on bright gravel flat roofs); strong cost-performance residential benchmark.",
    },
    {
        "id": "qcells-qtron-blk-m-g2-440",
        "manufacturer": "Qcells",
        "model": "Q.TRON BLK M-G2+ 440",
        "unit_role": "roof_pv",
        "system_type": "PV Solar Module",
        "technology": "N-Type Q.ANTUM NEO",
        "cell_count": 108,
        "frame_color": "Black anodized aluminum",
        "rated_power_wp": 440,
        "efficiency_pct": 22.5,
        "dimensions_mm": {"length": 1722, "width": 1134, "depth": 30},
        "area_m2": 1.953,
        "weight_kg": 21.2,
        "weight_per_m2_kg": 10.9,
        "voc_v": 39.5,
        "isc_a": 13.9,
        "vmp_v": 33.1,
        "imp_a": 13.29,
        "temp_coeff_pmax_pct_per_c": -0.30,
        "snow_load_pa": 5400,
        "wind_load_pa": 4000,
        "mounting_clearances_mm": {
            "ridge_setback": 300,
            "eave_setback": 300,
            "gable_edge_setback": 300,
            "obstacle_setback": 400,
            "module_gap": 20,
            "rail_standoff": 110,
            "fire_wall_setback_lbo": 500,
        },
        "warranty_product_years": 25,
        "warranty_performance_years": 25,
        "visual_description": (
            "compact all-black Qcells Q.TRON BLK M-G2+ solar panels (1722 × 1134 mm) with anti-reflective glass "
            "arranged neatly on dark anodized mounting rails"
        ),
        "notes": "40 mm shorter length (1722 mm) fits roofs where 1762 mm modules squeeze eave/ridge clearances.",
    },
    {
        "id": "longi-himo-x6-scientist-445",
        "manufacturer": "LONGi",
        "model": "Hi-MO X6 Scientist LR5-54HTH-445M",
        "unit_role": "roof_pv",
        "system_type": "PV Solar Module",
        "technology": "HPBC (Hybrid Passivated Back Contact)",
        "cell_count": 108,
        "frame_color": "Black anodized aluminum",
        "rated_power_wp": 445,
        "efficiency_pct": 22.8,
        "dimensions_mm": {"length": 1722, "width": 1134, "depth": 30},
        "area_m2": 1.953,
        "weight_kg": 20.8,
        "weight_per_m2_kg": 10.7,
        "voc_v": 39.93,
        "isc_a": 14.37,
        "vmp_v": 33.64,
        "imp_a": 13.23,
        "temp_coeff_pmax_pct_per_c": -0.29,
        "snow_load_pa": 5400,
        "wind_load_pa": 2400,
        "mounting_clearances_mm": {
            "ridge_setback": 300,
            "eave_setback": 300,
            "gable_edge_setback": 300,
            "obstacle_setback": 400,
            "module_gap": 20,
            "rail_standoff": 110,
            "fire_wall_setback_lbo": 500,
        },
        "warranty_product_years": 25,
        "warranty_performance_years": 25,
        "visual_description": (
            "clean gridless dark LONGi Hi-MO X6 back-contact solar panels (1722 × 1134 mm) "
            "with uniform black surface and slim anodized frame"
        ),
        "notes": "Compact 1722 mm format at 20.8 kg — lowest roof dead load per Wp among 445 Wp modules.",
    },
    {
        "id": "meyer-burger-glass-420",
        "manufacturer": "Meyer Burger",
        "model": "Meyer Burger Glass 420",
        "unit_role": "roof_pv",
        "system_type": "PV Solar Module",
        "technology": "Heterojunction (HJT) Glass-Glass",
        "cell_count": 120,
        "frame_color": "Black anodized aluminum",
        "rated_power_wp": 420,
        "efficiency_pct": 23.4,
        "dimensions_mm": {"length": 1722, "width": 1041, "depth": 35},
        "area_m2": 1.793,
        "weight_kg": 24.4,
        "weight_per_m2_kg": 13.6,
        "voc_v": 44.6,
        "isc_a": 11.4,
        "vmp_v": 38.0,
        "imp_a": 11.05,
        "temp_coeff_pmax_pct_per_c": -0.259,
        "snow_load_pa": 5400,
        "wind_load_pa": 2400,
        "mounting_clearances_mm": {
            "ridge_setback": 300,
            "eave_setback": 300,
            "gable_edge_setback": 300,
            "obstacle_setback": 350,
            "module_gap": 20,
            "rail_standoff": 110,
            "fire_wall_setback_lbo": 500,
        },
        "warranty_product_years": 30,
        "warranty_performance_years": 30,
        "visual_description": (
            "compact narrow-format Meyer Burger Glass 420 HJT glass-glass solar panels (1722 × 1041 mm) "
            "with deep black cell grid and 35 mm sturdy frame"
        ),
        "notes": "93 mm narrower than standard 1134 mm panels — unlocks an extra column on roofs with dormers or skylights.",
    },
    {
        "id": "solarwatt-panel-vision-gm-3-440",
        "manufacturer": "Solarwatt",
        "model": "Panel vision GM 3.0 construct 440",
        "unit_role": "roof_pv",
        "system_type": "PV Solar Module",
        "technology": "N-Type TOPCon Glass-Glass (German DIBt)",
        "cell_count": 108,
        "frame_color": "Black anodized aluminum",
        "rated_power_wp": 440,
        "efficiency_pct": 22.0,
        "dimensions_mm": {"length": 1762, "width": 1134, "depth": 30},
        "area_m2": 1.998,
        "weight_kg": 21.5,
        "weight_per_m2_kg": 10.8,
        "voc_v": 39.2,
        "isc_a": 14.3,
        "vmp_v": 32.8,
        "imp_a": 13.42,
        "temp_coeff_pmax_pct_per_c": -0.29,
        "snow_load_pa": 8100,
        "wind_load_pa": 4000,
        "mounting_clearances_mm": {
            "ridge_setback": 300,
            "eave_setback": 300,
            "gable_edge_setback": 300,
            "obstacle_setback": 400,
            "module_gap": 20,
            "rail_standoff": 110,
            "fire_wall_setback_lbo": 500,
        },
        "warranty_product_years": 30,
        "warranty_performance_years": 30,
        "visual_description": (
            "German-engineered black-framed Solarwatt Panel vision GM 3.0 glass-glass modules (1762 × 1134 mm) "
            "with high-durability tempered dual glass"
        ),
        "notes": "Extreme 8100 Pa snow load rating + 30-year product warranty; certified for alpine/snow-zone German roofs.",
    },
    {
        "id": "bauer-bs-445-108m10hbb-gg",
        "manufacturer": "Bauer Solar",
        "model": "BS-445-108M10HBB-GG",
        "unit_role": "roof_pv",
        "system_type": "PV Solar Module",
        "technology": "N-Type Bifacial Glass-Glass (Fire Class A)",
        "cell_count": 108,
        "frame_color": "Black anodized aluminum",
        "rated_power_wp": 445,
        "efficiency_pct": 22.27,
        "dimensions_mm": {"length": 1762, "width": 1134, "depth": 30},
        "area_m2": 1.998,
        "weight_kg": 24.0,
        "weight_per_m2_kg": 12.0,
        "voc_v": 39.1,
        "isc_a": 14.4,
        "vmp_v": 32.7,
        "imp_a": 13.61,
        "temp_coeff_pmax_pct_per_c": -0.29,
        "snow_load_pa": 5400,
        "wind_load_pa": 2400,
        "mounting_clearances_mm": {
            "ridge_setback": 300,
            "eave_setback": 300,
            "gable_edge_setback": 300,
            "obstacle_setback": 400,
            "module_gap": 20,
            "rail_standoff": 110,
            "fire_wall_setback_lbo": 500,
        },
        "warranty_product_years": 30,
        "warranty_performance_years": 30,
        "visual_description": (
            "black-framed Bauer Solar bifacial dual-glass PV panels (1762 × 1134 mm) with transparent inter-cell spacing "
            "and Class-A fire-certified tempered glass"
        ),
        "notes": "IEC 61730 Fire Class A glass-glass certified for German row houses (Reihenhäuser) with 0.5 m party-wall setback.",
    },
    {
        "id": "rec-alpha-pure-rx-460",
        "manufacturer": "REC Solar",
        "model": "Alpha Pure-RX 460",
        "unit_role": "roof_pv",
        "system_type": "PV Solar Module",
        "technology": "Gapless Heterojunction (HJT)",
        "cell_count": 88,
        "frame_color": "Black anodized aluminum",
        "rated_power_wp": 460,
        "efficiency_pct": 22.1,
        "dimensions_mm": {"length": 1728, "width": 1205, "depth": 30},
        "area_m2": 2.082,
        "weight_kg": 22.7,
        "weight_per_m2_kg": 10.9,
        "voc_v": 64.9,
        "isc_a": 8.85,
        "vmp_v": 54.6,
        "imp_a": 8.43,
        "temp_coeff_pmax_pct_per_c": -0.24,
        "snow_load_pa": 7000,
        "wind_load_pa": 4000,
        "mounting_clearances_mm": {
            "ridge_setback": 300,
            "eave_setback": 300,
            "gable_edge_setback": 300,
            "obstacle_setback": 400,
            "module_gap": 20,
            "rail_standoff": 110,
            "fire_wall_setback_lbo": 500,
        },
        "warranty_product_years": 25,
        "warranty_performance_years": 25,
        "visual_description": (
            "wide high-output full-black REC Alpha Pure-RX HJT solar modules (1728 × 1205 mm) "
            "with gapless dark cell layout and black perimeter frame"
        ),
        "notes": "Industry-leading -0.24%/°C heat coefficient and 7000 Pa snow load; slightly wider (1205 mm) footprint.",
    },
]

# Verified real-world dimensions, weights, and thermal/service clearances for top
# German/European residential PV hybrid inverters (wall-mounted in basement/utility rooms or covered exterior).
CURATED_PV_INVERTERS: list[dict[str, Any]] = [
    {
        "id": "fronius-symo-gen24-10-plus",
        "manufacturer": "Fronius",
        "model": "Symo GEN24 10.0 Plus",
        "unit_role": "pv_inverter",
        "system_type": "3-Phase Hybrid PV Inverter",
        "rated_power_kw": 10.0,
        "max_pv_power_kwp": 15.0,
        "mppt_count": 2,
        "phases": 3,
        "max_efficiency_pct": 98.2,
        "ip_rating": "IP66",
        "sound_power_dba": 47.0,
        "mount_type": "wall",
        "dimensions_mm": {"width": 595, "depth": 180, "height": 529},
        "weight_kg": 23.4,
        "clearances_mm": {
            "front_service": 800,
            "rear_wall": 0,
            "left_side": 200,
            "right_side": 200,
            "top": 300,
            "bottom": 300,
        },
        "min_ceiling_height_mm": 1900,
        "elevation_base_mm": 1150,
        "backup_power": "PV Point + Full Backup (with switchover)",
        "visual_description": (
            "modern red-and-silver wall-mounted Fronius Symo GEN24 Plus hybrid PV inverter "
            "(595 × 529 × 180 mm) with clean beveled housing, DC isolator dial below, and neat black/red solar conduits"
        ),
        "notes": "Active-cooled Austrian hybrid inverter; pairs natively with BYD Battery-Box HVS/HVM.",
    },
    {
        "id": "sma-sunny-tripower-se-10",
        "manufacturer": "SMA",
        "model": "Sunny Tripower Smart Energy 10.0",
        "unit_role": "pv_inverter",
        "system_type": "3-Phase Hybrid PV Inverter",
        "rated_power_kw": 10.0,
        "max_pv_power_kwp": 15.0,
        "mppt_count": 2,
        "phases": 3,
        "max_efficiency_pct": 98.2,
        "ip_rating": "IP65",
        "sound_power_dba": 30.0,
        "mount_type": "wall",
        "dimensions_mm": {"width": 500, "depth": 236, "height": 598},
        "weight_kg": 30.0,
        "clearances_mm": {
            "front_service": 800,
            "rear_wall": 0,
            "left_side": 300,
            "right_side": 300,
            "top": 500,
            "bottom": 500,
        },
        "min_ceiling_height_mm": 2000,
        "elevation_base_mm": 1100,
        "backup_power": "Integrated 3-phase automatic backup output",
        "visual_description": (
            "sleek matte-white and dark-blue wall-mounted SMA Sunny Tripower Smart Energy hybrid inverter "
            "(500 × 598 × 236 mm) with subtle LED status strip and clean grey conduit routing below"
        ),
        "notes": "Whisper-quiet passive convection cooling (30 dB(A)); requires 500 mm vertical convection clearance.",
    },
    {
        "id": "sungrow-sh10rt-20",
        "manufacturer": "Sungrow",
        "model": "SH10RT-20",
        "unit_role": "pv_inverter",
        "system_type": "3-Phase Hybrid PV Inverter",
        "rated_power_kw": 10.0,
        "max_pv_power_kwp": 15.0,
        "mppt_count": 2,
        "phases": 3,
        "max_efficiency_pct": 98.4,
        "ip_rating": "IP65",
        "sound_power_dba": 30.0,
        "mount_type": "wall",
        "dimensions_mm": {"width": 460, "depth": 170, "height": 540},
        "weight_kg": 27.0,
        "clearances_mm": {
            "front_service": 800,
            "rear_wall": 0,
            "left_side": 200,
            "right_side": 200,
            "top": 300,
            "bottom": 500,
        },
        "min_ceiling_height_mm": 1950,
        "elevation_base_mm": 1150,
        "backup_power": "Seamless <20 ms 3-phase backup port",
        "visual_description": (
            "compact white wall-mounted Sungrow SH10RT hybrid PV inverter (460 × 540 × 170 mm) "
            "with orange-accented status bar and neat bottom MC4 DC connectors"
        ),
        "notes": "Slim 460 mm width fits narrow basement utility walls; native match for Sungrow SBR battery stacks.",
    },
    {
        "id": "huawei-sun2000-10ktl-m1",
        "manufacturer": "Huawei",
        "model": "SUN2000-10KTL-M1",
        "unit_role": "pv_inverter",
        "system_type": "3-Phase Hybrid PV Inverter",
        "rated_power_kw": 10.0,
        "max_pv_power_kwp": 15.0,
        "mppt_count": 2,
        "phases": 3,
        "max_efficiency_pct": 98.6,
        "ip_rating": "IP65",
        "sound_power_dba": 29.0,
        "mount_type": "wall",
        "dimensions_mm": {"width": 525, "depth": 147, "height": 470},
        "weight_kg": 17.0,
        "clearances_mm": {
            "front_service": 800,
            "rear_wall": 0,
            "left_side": 200,
            "right_side": 200,
            "top": 300,
            "bottom": 500,
        },
        "min_ceiling_height_mm": 1900,
        "elevation_base_mm": 1200,
        "backup_power": "Backup Box-B1 optional",
        "visual_description": (
            "ultra-slim matte-white wall-mounted Huawei SUN2000-10KTL-M1 hybrid inverter (525 × 470 × 147 mm) "
            "with black front LED strip and minimal depth profile against the basement masonry wall"
        ),
        "notes": "Lightest (17 kg) and slimmest (147 mm deep) 10 kW 3-phase hybrid inverter; ideal for tight corridors.",
    },
    {
        "id": "kostal-plenticore-g3-m-10",
        "manufacturer": "KOSTAL",
        "model": "PLENTICORE G3 M 10",
        "unit_role": "pv_inverter",
        "system_type": "3-Phase Hybrid PV Inverter",
        "rated_power_kw": 10.0,
        "max_pv_power_kwp": 15.0,
        "mppt_count": 3,
        "phases": 3,
        "max_efficiency_pct": 97.9,
        "ip_rating": "IP65",
        "sound_power_dba": 39.0,
        "mount_type": "wall",
        "dimensions_mm": {"width": 405, "depth": 233, "height": 561},
        "weight_kg": 21.6,
        "clearances_mm": {
            "front_service": 800,
            "rear_wall": 0,
            "left_side": 200,
            "right_side": 200,
            "top": 300,
            "bottom": 300,
        },
        "min_ceiling_height_mm": 1900,
        "elevation_base_mm": 1150,
        "backup_power": "Manual/Auto Backup Switch ready",
        "visual_description": (
            "narrow German-built white-and-black KOSTAL PLENTICORE G3 wall-mounted PV inverter (405 × 561 × 233 mm) "
            "with integrated display and DC surge protection"
        ),
        "notes": "3 independent MPP trackers (ideal for complex east/west + dormer roofs) in a 405 mm narrow cabinet.",
    },
    {
        "id": "viessmann-vitocharge-vx3-8a10",
        "manufacturer": "Viessmann",
        "model": "Vitocharge VX3 8.0A10 (Hybrid + 10 kWh)",
        "unit_role": "pv_inverter",
        "system_type": "All-in-One Hybrid Inverter + 10 kWh LFP Tower",
        "rated_power_kw": 8.0,
        "max_pv_power_kwp": 12.0,
        "mppt_count": 3,
        "phases": 3,
        "max_efficiency_pct": 97.5,
        "ip_rating": "IP22",
        "sound_power_dba": 35.0,
        "mount_type": "floor",
        "dimensions_mm": {"width": 600, "depth": 250, "height": 1500},
        "weight_kg": 134.0,
        "clearances_mm": {
            "front_service": 800,
            "rear_wall": 50,
            "left_side": 200,
            "right_side": 200,
            "top": 300,
            "bottom": 0,
        },
        "min_ceiling_height_mm": 1850,
        "elevation_base_mm": 0,
        "battery_capacity_kwh": 10.0,
        "backup_power": "Integrated 3-phase backup switchover ready",
        "visual_description": (
            "slim floor-standing white-and-vitographite Viessmann Vitocharge VX3 all-in-one PV inverter and "
            "10 kWh battery tower (600 × 250 × 1500 mm) standing flush against the basement wall"
        ),
        "notes": "Single-footprint hybrid inverter + 10 kWh battery tower; integrates with Vitocal heat pumps via Viessmann One Base.",
    },
]

# Verified real-world dimensions, weights, and clearances for top German residential
# PV home battery storage systems (Heimspeicher / LFP stacks).
CURATED_PV_BATTERIES: list[dict[str, Any]] = [
    {
        "id": "byd-hvs-10-2",
        "manufacturer": "BYD",
        "model": "Battery-Box Premium HVS 10.2",
        "unit_role": "pv_battery",
        "system_type": "High-Voltage LFP Home Battery (4 Modules)",
        "usable_capacity_kwh": 10.24,
        "rated_power_kw": 10.24,
        "chemistry": "LiFePO4 (LFP)",
        "ip_rating": "IP55",
        "sound_power_dba": 25.0,
        "mount_type": "floor",
        "dimensions_mm": {"width": 585, "depth": 298, "height": 1178},
        "weight_kg": 167.0,
        "clearances_mm": {
            "front_service": 700,
            "rear_wall": 50,
            "left_side": 200,
            "right_side": 200,
            "top": 300,
        },
        "min_ceiling_height_mm": 1600,
        "visual_description": (
            "clean stacked white-and-black BYD Battery-Box Premium HVS 10.2 floor-standing modular battery tower "
            "(585 × 298 × 1178 mm) with dark top BCU controller unit sitting level on the basement floor"
        ),
        "notes": "Germany's #1 HV battery tower; modular 38 kg blocks simplify carry-in through narrow cellar stairs.",
    },
    {
        "id": "byd-hvm-16-6",
        "manufacturer": "BYD",
        "model": "Battery-Box Premium HVM 16.6",
        "unit_role": "pv_battery",
        "system_type": "High-Voltage LFP Home Battery (6 Modules)",
        "usable_capacity_kwh": 16.56,
        "rated_power_kw": 12.2,
        "chemistry": "LiFePO4 (LFP)",
        "ip_rating": "IP55",
        "sound_power_dba": 25.0,
        "mount_type": "floor",
        "dimensions_mm": {"width": 585, "depth": 298, "height": 1644},
        "weight_kg": 242.0,
        "clearances_mm": {
            "front_service": 700,
            "rear_wall": 50,
            "left_side": 200,
            "right_side": 200,
            "top": 300,
        },
        "min_ceiling_height_mm": 1950,
        "visual_description": (
            "tall 6-module white-and-black BYD Battery-Box Premium HVM 16.6 floor-standing storage stack "
            "(585 × 298 × 1644 mm) with top controller cap positioned neatly against the utility room wall"
        ),
        "notes": "High-capacity 16.6 kWh stack for heat pump + EV homes; verify floor load (~242 kg on 0.17 m²).",
    },
    {
        "id": "huawei-luna2000-10-s0",
        "manufacturer": "Huawei",
        "model": "LUNA2000-10-S0",
        "unit_role": "pv_battery",
        "system_type": "Modular LFP Home Battery (2 × 5 kWh)",
        "usable_capacity_kwh": 10.0,
        "rated_power_kw": 5.0,
        "chemistry": "LiFePO4 (LFP)",
        "ip_rating": "IP66",
        "sound_power_dba": 29.0,
        "mount_type": "floor",
        "dimensions_mm": {"width": 670, "depth": 150, "height": 960},
        "weight_kg": 113.8,
        "clearances_mm": {
            "front_service": 700,
            "rear_wall": 20,
            "left_side": 200,
            "right_side": 200,
            "top": 300,
        },
        "min_ceiling_height_mm": 1400,
        "visual_description": (
            "ultra-slim matte-white Huawei LUNA2000-10-S0 battery tower (670 × 150 × 960 mm) "
            "with glowing blue circular ring indicator on the top power module, standing flush against the wall"
        ),
        "notes": "Only 150 mm deep — leaves corridors and tight basement rooms clear while holding 10 kWh.",
    },
    {
        "id": "sungrow-sbr096",
        "manufacturer": "Sungrow",
        "model": "SBR096",
        "unit_role": "pv_battery",
        "system_type": "High-Voltage LFP Home Battery (3 Modules)",
        "usable_capacity_kwh": 9.6,
        "rated_power_kw": 5.76,
        "chemistry": "LiFePO4 (LFP)",
        "ip_rating": "IP55",
        "sound_power_dba": 25.0,
        "mount_type": "floor",
        "dimensions_mm": {"width": 625, "depth": 330, "height": 545},
        "weight_kg": 114.0,
        "clearances_mm": {
            "front_service": 700,
            "rear_wall": 50,
            "left_side": 200,
            "right_side": 200,
            "top": 300,
        },
        "min_ceiling_height_mm": 1200,
        "visual_description": (
            "low-profile matte-white Sungrow SBR096 floor-standing LFP battery stack (625 × 330 × 545 mm) "
            "tucked cleanly beneath a wall-mounted hybrid inverter"
        ),
        "notes": "Ultra-low 545 mm height allows mounting the hybrid inverter directly above it on low basement walls.",
    },
    {
        "id": "sonnenbatterie-10-11",
        "manufacturer": "sonnen",
        "model": "sonnenBatterie 10 (11 kWh)",
        "unit_role": "pv_battery",
        "system_type": "AC-Coupled All-in-One LFP Battery Cabinet",
        "usable_capacity_kwh": 11.0,
        "rated_power_kw": 4.6,
        "chemistry": "LiFePO4 (LFP)",
        "ip_rating": "IP30",
        "sound_power_dba": 35.0,
        "mount_type": "floor",
        "dimensions_mm": {"width": 670, "depth": 230, "height": 1840},
        "weight_kg": 148.0,
        "clearances_mm": {
            "front_service": 800,
            "rear_wall": 50,
            "left_side": 200,
            "right_side": 200,
            "top": 200,
        },
        "min_ceiling_height_mm": 2050,
        "visual_description": (
            "tall minimalist German white-glass sonnenBatterie 10 floor cabinet (670 × 230 × 1840 mm) "
            "with signature circular ambient status light ring, standing flush against the utility room wall"
        ),
        "notes": "AC-coupled retrofit storage compatible with any existing PV inverter; requires >=2.05 m ceiling.",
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


def _df_to_clean_records(df: pd.DataFrame) -> list[dict[str, Any]]:
    """Convert DataFrame rows to JSON-safe dicts with NaN/±inf replaced by None."""
    clean = df.astype(object)
    clean = clean.replace([float("inf"), float("-inf")], None)
    clean = clean.where(pd.notna(clean), None)
    return clean.to_dict(orient="records")


def _strip_non_finite(obj: Any) -> Any:
    """Recursively replace any float NaN / ±inf with None before strict JSON serialization."""
    if isinstance(obj, float):
        return None if (math.isnan(obj) or math.isinf(obj)) else obj
    if isinstance(obj, dict):
        return {k: _strip_non_finite(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_strip_non_finite(v) for v in obj]
    return obj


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
    sample_records = _df_to_clean_records(subset[keep_cols].dropna(how="all").head(40))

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
    sample_records = _df_to_clean_records(top_rows)

    return {
        "downloaded": True,
        "file": str(csv_path.relative_to(ROOT)).replace("\\", "/"),
        "record_count": int(len(df)),
        "columns": list(df.columns)[:20],
        "key_brand_records": int(len(subset)),
        "sample_records": sample_records,
    }


def summarize_cec_inverters(csv_path: Path) -> dict[str, Any]:
    if not csv_path.exists():
        return {"downloaded": False, "record_count": 0, "sample_records": []}

    df = pd.read_csv(csv_path, skiprows=[1, 2], low_memory=False)
    name_col = df.columns[0]
    target_brands = ("Fronius", "SMA", "SolarEdge", "Huawei", "Sungrow", "GoodWe", "Enphase", "Kostal")
    mask = df[name_col].astype(str).apply(lambda x: any(b.lower() in x.lower() for b in target_brands))
    subset = df[mask].copy()

    if "Paco" in subset.columns:
        subset["Paco_num"] = pd.to_numeric(subset["Paco"], errors="coerce")
        subset = subset.sort_values("Paco_num", ascending=False)

    keep_cols = [
        c
        for c in [name_col, "Vac", "Paco", "Pdco", "Vdco", "Mppt_low", "Mppt_high", "Vdcmax"]
        if c in subset.columns
    ]
    top_rows = subset[keep_cols].head(30)
    sample_records = _df_to_clean_records(top_rows)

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
    cec_inv_path = RAW_DIR / "cec_inverters.csv"

    hplib_src = download_first_working(HPLIB_URLS, hplib_path) if not hplib_path.exists() else "cached"
    cec_src = download_first_working(CEC_URLS, cec_path) if not cec_path.exists() else "cached"
    cec_inv_src = download_first_working(CEC_INVERTER_URLS, cec_inv_path) if not cec_inv_path.exists() else "cached"

    catalog = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "sources": {
            "hplib_keymark": hplib_src,
            "nrel_sam_cec_modules": cec_src,
            "nrel_sam_cec_inverters": cec_inv_src,
            "physical_dimensions": "Manufacturer German/EU planning datasheets (2025/2026)",
        },
        "curated_heat_pumps": CURATED_HEAT_PUMPS,
        "curated_solar_panels": CURATED_SOLAR_PANELS,
        "curated_pv_inverters": CURATED_PV_INVERTERS,
        "curated_pv_batteries": CURATED_PV_BATTERIES,
        "raw_datasets": {
            "hplib_keymark": summarize_hplib(hplib_path),
            "nrel_cec_modules": summarize_cec(cec_path),
            "nrel_cec_inverters": summarize_cec_inverters(cec_inv_path),
        },
    }

    CATALOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    clean_catalog = _strip_non_finite(catalog)
    with CATALOG_PATH.open("w", encoding="utf-8") as fh:
        json.dump(clean_catalog, fh, indent=2, ensure_ascii=False, allow_nan=False)
    print(f"[OK] Wrote {CATALOG_PATH}")
    print(f"     Curated heat pumps:   {len(CURATED_HEAT_PUMPS)} (outdoor + indoor)")
    print(f"     Curated solar panels: {len(CURATED_SOLAR_PANELS)}")
    print(f"     Curated PV inverters: {len(CURATED_PV_INVERTERS)}")
    print(f"     Curated PV batteries: {len(CURATED_PV_BATTERIES)}")
    print(f"     Raw hplib rows:       {catalog['raw_datasets']['hplib_keymark']['record_count']}")
    print(f"     Raw CEC PV rows:      {catalog['raw_datasets']['nrel_cec_modules']['record_count']}")
    print(f"     Raw CEC Inv rows:     {catalog['raw_datasets']['nrel_cec_inverters']['record_count']}")


if __name__ == "__main__":
    main()
