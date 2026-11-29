"""
Centralized localization lookup table and single numeric formatter for architectural plans.

Supports `locale` in ("en", "de"), defaulting to "en":
  - `en`: English labels, dot decimal separator ("."), ISO dates ("2026-11-28")
  - `de`: German architectural terms (Wartungsbereich, Fliesenpodest, Ausdehnungsgefäß),
          comma decimal separator (","), DIN 5008 dates ("28.11.2026")

All numbers in plans, schedules, elevations, and OCR checks MUST flow through `format_number()`.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

Locale = Literal["en", "de"]

STRINGS: dict[str, dict[str, str]] = {
    "en": {
        "decimal_sep": ".",
        "plan_title_prefix": "TOP-DOWN INSTALLATION PLAN",
        "verdict_heading": "VERDICT & CHECKS",
        "verdict_fits": "FITS",
        "verdict_fits_with_prep": "FITS WITH PREP",
        "verdict_does_not_fit": "DOES NOT FIT",
        "verdict_needs_wider_photo": "NEEDS WIDER PHOTO",
        "status_ok": "OK",
        "status_verify": "VERIFY",
        "status_fail": "FAIL",
        "check_photo_adequacy": "Photo framing",
        "check_mount_compatibility": "Mount surface",
        "check_pad_size": "Pad size",
        "check_service_clearance": "Service clearance",
        "check_wall_distance": "Wall distance",
        "check_headroom": "Headroom",
        "check_distance_boiler": "Distance to boiler",
        "check_r290_clearance": "R290 clearance",
        "check_acoustic_setback": "Neighbor setback",
        "check_site_terrain": "Site terrain",
        "check_pv_array": "Solar array fit",
        "check_pv_setbacks": "Roof setbacks",
        "check_pv_load": "Roof dead load",
        "check_pv_cooling": "Thermal clearance",
        "prep_heading": "PREPARATION",
        "tape_heading": "TAPE MEASUREMENTS (VERIFY ON SITE)",
        "schedule_heading": "EQUIPMENT SCHEDULE",
        "col_tag": "Tag",
        "col_name": "Name",
        "col_dims": "W×D×H (mm)",
        "col_mount": "Mount",
        "col_source": "Source",
        "row_weight": "Weight",
        "row_sound": "Sound power",
        "row_power": "Thermal output",
        "row_pv_output": "PV array output",
        "row_pv_load": "Roof dead load",
        "row_ac_power": "AC / max DC",
        "row_capacity": "Usable storage",
        "mount_floor": "Floor",
        "mount_wall": "Wall",
        "mount_roof": "Roof",
        "mount_none": "—",
        "source_manufacturer": "Manufacturer",
        "source_manufacturer_short": "Mfr.",
        "source_estimated": "Estimated",
        "source_estimated_short": "Est.",
        "scope_indoor": "Indoor",
        "scope_outdoor": "Outdoor",
        "scope_tank": "Tank",
        "scope_roof_pv": "PV Array",
        "scope_pv_inverter": "Inverter",
        "scope_pv_battery": "Battery",
        "scope_site": "Site",
        "elevation_heading": "ELEVATION (SAME SCALE AS PLAN)",
        "elevation_heading_scaled": "ELEVATION",
        "elevation_floor": "Floor 0.00 m",
        "elevation_ceiling": "Ceiling",
        "elevation_headroom": "Headroom",
        "elevation_min_anode": "min. 0.30 m anode",
        "elevation_no_device": "No unit placed (site blocked)",
        "elevation_needs_wider_photo": "Re-shoot wide to verify wall & floor",
        "legend_heading": "LEGEND",
        "legend_device": "New device",
        "legend_pad": "Pad",
        "legend_service_zone": "Service zone",
        "legend_obstacle": "Obstacle / existing",
        "legend_hazard": "Hazard / R290 exclusion",
        "legend_viewpoint": "Photo viewpoint",
        "anchors_heading": "SCALE ANCHORS",
        "title_block_heading": "TITLE BLOCK",
        "tb_project": "Project",
        "tb_room": "Room / Site",
        "tb_scale": "Print scale",
        "tb_date": "Date",
        "tb_revision": "Revision",
        "tb_uncertainty": "Dimensions",
        "tb_at_a4": "at A4",
        "project_name": "Reonic Heat Pump Site Plan",
        "project_name_pv": "Reonic Solar PV Site Plan",
        "scale_bar_suffix": "scale",
        "lbl_dhw_cylinder": "200L Tank",
        "lbl_hydrobox": "Hydrobox",
        "lbl_heat_pump": "Heat pump",
        "lbl_pv_array": "PV array",
        "lbl_pv_inverter": "Hybrid inverter",
        "lbl_pv_battery": "PV battery",
        "lbl_tiled_pad": "Tiled floor pad",
        "lbl_concrete_pad": "Foundation pad",
        "lbl_roof_plane": "Usable roof plane",
        "lbl_flat_roof_zone": "Ballast roof zone",
        "lbl_wall_mount_zone": "Wall mount zone",
        "lbl_service_zone": "Service zone",
        "lbl_airflow_zone": "Airflow zone",
        "lbl_setback_zone": "Setback perimeter",
        "lbl_existing_boiler": "Existing boiler",
        "lbl_expansion_vessel": "Expansion vessel",
        "lbl_pipes": "Heating & flue pipes",
        "lbl_skylight": "Skylight",
        "lbl_chimney": "Chimney",
        "lbl_dormer": "Dormer",
        "lbl_vent_pipe": "Roof vent",
        "lbl_roof_hatch": "Roof hatch",
        "lbl_satellite_dish": "Satellite dish",
        "lbl_tree_shading": "Tree shade",
        "lbl_meter_cabinet": "Meter cabinet",
        "lbl_solar_thermal": "Solar thermal",
        "lbl_basement_window": "Basement window",
        "lbl_window": "Window",
        "lbl_door": "Entrance door",
        "lbl_vent": "Wall vent",
        "lbl_outlet": "Power outlet",
        "lbl_walkway": "Paved walkway",
        "lbl_downspout": "Downspout",
        "lbl_stairs": "Entry step",
        "lbl_hedge": "Hedge",
        "lbl_grass_clump": "Grass clump",
        "lbl_slope": "Steep embankment",
        "lbl_thicket": "Dense thicket",
        "lbl_viewpoint": "Viewpoint",
        "lbl_r290_zone": "R290 zone",
        "lbl_no_valid_zone": "NO VALID PLACEMENT ZONE",
        "lbl_needs_wider_photo": "INSUFFICIENT FRAMING — RE-SHOOT WIDE",
        "lbl_roof_ridge": "Roof Ridge",
        "lbl_roof_eave": "Roof Eave",
        "color_red": "red",
        "tape_retake_wide_photo": "Step back ~2 m and re-shoot wide showing full wall, floor & adjacent cabinet",
        "tape_verify_room": "Measure room width, depth and clear ceiling height",
        "tape_verify_headroom": "Measure clear height below overhead pipes above tank",
        "tape_verify_passage": "Measure narrowest doorway width and lowest stair beam",
        "tape_verify_r290": "Measure distance from unit to basement window & vent",
        "tape_verify_boundary": "Measure distance from unit pad to neighbor boundary",
        "tape_verify_pad": "Verify level pad footprint and wall pipe penetration point",
        "tape_verify_slope": "Survey alternative flat wall away from steep embankment",
        "tape_verify_roof": "Measure ridge-to-eave rafter length, gable width and roof pitch",
        "tape_verify_roof_obs": "Measure exact skylight, chimney and vent offsets from ridge/gable",
        "tape_verify_roof_struct": "Verify tile profile, rafter spacing and roof ballast load reserve",
        "tape_verify_pv_wall": "Verify load-bearing masonry wall, cooling clearances and DC cable route",
        "ocr_verified": "OCR Verified",
        "ocr_warnings": "OCR Check Warnings",
    },
    "de": {
        "decimal_sep": ",",
        "plan_title_prefix": "AUFSTELLPLAN DRAUFSICHT",
        "verdict_heading": "BEWERTUNG & PRÜFUNGEN",
        "verdict_fits": "PASST",
        "verdict_fits_with_prep": "PASST MIT VORBEREITUNG",
        "verdict_does_not_fit": "PASST NICHT",
        "verdict_needs_wider_photo": "WEITERES FOTO NÖTIG",
        "status_ok": "OK",
        "status_verify": "PRÜFEN",
        "status_fail": "FEHLER",
        "check_photo_adequacy": "Fotoausschnitt",
        "check_mount_compatibility": "Montagefläche",
        "check_pad_size": "Podestgröße",
        "check_service_clearance": "Wartungsbereich",
        "check_wall_distance": "Wandabstand",
        "check_headroom": "Kopffreiheit",
        "check_distance_boiler": "Abstand Bestandskessel",
        "check_r290_clearance": "R290-Schutzabstand",
        "check_acoustic_setback": "Nachbarabstand",
        "check_site_terrain": "Gelände / Untergrund",
        "check_pv_array": "PV-Belegung",
        "check_pv_setbacks": "Dach-Randabstände",
        "check_pv_load": "Dachlast",
        "check_pv_cooling": "Kühlabstand",
        "prep_heading": "VORBEREITUNG",
        "tape_heading": "BANDMASS-KONTROLLE VOR ORT",
        "schedule_heading": "GERÄTELISTE",
        "col_tag": "Pos.",
        "col_name": "Bezeichnung",
        "col_dims": "B×T×H (mm)",
        "col_mount": "Montage",
        "col_source": "Quelle",
        "row_weight": "Gewicht",
        "row_sound": "Schallleistung",
        "row_power": "Heizleistung",
        "row_pv_output": "PV-Leistung",
        "row_pv_load": "Flächenlast",
        "row_ac_power": "AC / max. DC",
        "row_capacity": "Nutzbare Kapazität",
        "mount_floor": "Boden",
        "mount_wall": "Wand",
        "mount_roof": "Dach",
        "mount_none": "—",
        "source_manufacturer": "Hersteller",
        "source_manufacturer_short": "Herst.",
        "source_estimated": "Geschätzt",
        "source_estimated_short": "Schätz.",
        "scope_indoor": "Innengerät",
        "scope_outdoor": "Außengerät",
        "scope_tank": "Speicher",
        "scope_roof_pv": "PV-Feld",
        "scope_pv_inverter": "Wechselrichter",
        "scope_pv_battery": "Speicher",
        "scope_site": "Standort",
        "elevation_heading": "ANSICHT (GLEICHER MASSSTAB)",
        "elevation_heading_scaled": "ANSICHT",
        "elevation_floor": "Boden 0,00 m",
        "elevation_ceiling": "Decke",
        "elevation_headroom": "Kopffreiheit",
        "elevation_min_anode": "min. 0,30 m Anode",
        "elevation_no_device": "Kein Gerät platziert (blockiert)",
        "elevation_needs_wider_photo": "Weitwinkel-Foto für Wand & Boden nötig",
        "legend_heading": "LEGENDE",
        "legend_device": "Neue Wärmepumpe",
        "legend_pad": "Fliesenpodest / Fundament",
        "legend_service_zone": "Wartungsbereich",
        "legend_obstacle": "Bestand / Hindernis",
        "legend_hazard": "Gefahren- / R290-Bereich",
        "legend_viewpoint": "Fotostandpunkt",
        "anchors_heading": "MASSSTABSANKER",
        "title_block_heading": "SCHRIFTFELD",
        "tb_project": "Projekt",
        "tb_room": "Raum / Standort",
        "tb_scale": "Druckmaßstab",
        "tb_date": "Datum",
        "tb_revision": "Revision",
        "tb_uncertainty": "Maße",
        "tb_at_a4": "bei A4",
        "project_name": "Reonic Wärmepumpen-Aufstellplan",
        "project_name_pv": "Reonic Photovoltaik-Belegungsplan",
        "scale_bar_suffix": "Maßstab",
        "lbl_dhw_cylinder": "200L Speicher",
        "lbl_hydrobox": "Hydrobox",
        "lbl_heat_pump": "Wärmepumpe",
        "lbl_pv_array": "PV-Modulfeld",
        "lbl_pv_inverter": "Hybrid-Wechselrichter",
        "lbl_pv_battery": "PV-Speicher",
        "lbl_tiled_pad": "Fliesenpodest",
        "lbl_concrete_pad": "Fundamentpad",
        "lbl_roof_plane": "Belegbare Dachfläche",
        "lbl_flat_roof_zone": "Flachdach-Ballastfeld",
        "lbl_wall_mount_zone": "Wandmontagebereich",
        "lbl_service_zone": "Wartungsbereich",
        "lbl_airflow_zone": "Ausblasbereich",
        "lbl_setback_zone": "Randabstandszone",
        "lbl_existing_boiler": "Bestandskessel",
        "lbl_expansion_vessel": "Ausdehnungsgefäß",
        "lbl_pipes": "Heiz- & Abgasrohre",
        "lbl_skylight": "Dachfenster",
        "lbl_chimney": "Schornstein",
        "lbl_dormer": "Dachgaube",
        "lbl_vent_pipe": "Entlüftungsrohr",
        "lbl_roof_hatch": "Dachausstieg",
        "lbl_satellite_dish": "Satellitenschüssel",
        "lbl_tree_shading": "Starkverschattung",
        "lbl_meter_cabinet": "Zählerschrank",
        "lbl_solar_thermal": "Solarthermie",
        "lbl_basement_window": "Kellerfenster",
        "lbl_window": "Fenster",
        "lbl_door": "Nebeneingangstür",
        "lbl_vent": "Wandlüftung",
        "lbl_outlet": "Steckdose",
        "lbl_walkway": "Gehweg",
        "lbl_downspout": "Regenfallrohr",
        "lbl_stairs": "Eingangsstufe",
        "lbl_hedge": "Hecke",
        "lbl_grass_clump": "Grasbüschel",
        "lbl_slope": "Steilhang",
        "lbl_thicket": "Dichtes Gebüsch",
        "lbl_viewpoint": "Standpunkt",
        "lbl_r290_zone": "R290-Zone",
        "lbl_no_valid_zone": "KEINE ZULÄSSIGE AUFSTELLFLÄCHE",
        "lbl_needs_wider_photo": "AUSSCHNITT ZU ENG — WEITER AUFNEHMEN",
        "lbl_roof_ridge": "Dachfirst",
        "lbl_roof_eave": "Dachtraufe",
        "color_red": "rot",
        "tape_retake_wide_photo": "~2 m zurücktreten und Wand, Boden & Zählerschrank vollständig fotografieren",
        "tape_verify_room": "Raumbreite, Raumtiefe und lichte Raumhöhe nachmessen",
        "tape_verify_headroom": "Lichte Höhe unter Deckenrohren über dem Speicher messen",
        "tape_verify_passage": "Engste Türbreite und niedrigste Balkenhöhe messen",
        "tape_verify_r290": "Abstand Gerät zu Kellerfenster & Wandlüftung messen",
        "tape_verify_boundary": "Abstand Aufstellfläche zur Nachbargrenze messen",
        "tape_verify_pad": "Ebene Fundamentfläche und Wanddurchführung prüfen",
        "tape_verify_slope": "Alternative ebene Hauswand abseits der Böschung prüfen",
        "tape_verify_roof": "Sparrenlänge, Dachbreite und Dachneigung vor Ort messen",
        "tape_verify_roof_obs": "Abstände zu Dachfenstern, Schornstein und Lüftern messen",
        "tape_verify_roof_struct": "Ziegelprofil, Sparrenabstand und Traglastreserve prüfen",
        "tape_verify_pv_wall": "Tragfähige Wandfläche, Kühlabstände und DC-Kabelweg prüfen",
        "ocr_verified": "OCR geprüft",
        "ocr_warnings": "OCR-Prüfhinweise",
    },
}


def normalize_locale(locale: str | None) -> Locale:
    if locale and str(locale).strip().lower().startswith("de"):
        return "de"
    return "en"


def t(key: str, locale: str = "en") -> str:
    loc = normalize_locale(locale)
    return STRINGS[loc].get(key, STRINGS["en"].get(key, key))


def format_number(
    value: float | int,
    decimals: int = 2,
    locale: str = "en",
    *,
    approx: bool = False,
) -> str:
    """Single canonical number formatter for all plans, schedules, elevations, and OCR checks."""
    loc = normalize_locale(locale)
    sep = STRINGS[loc]["decimal_sep"]
    if decimals <= 0:
        formatted = f"{int(round(float(value)))}"
    else:
        formatted = f"{float(value):.{decimals}f}".replace(".", sep)
    return f"~{formatted}" if approx else formatted


def format_m(value: float, locale: str = "en", *, approx: bool = False) -> str:
    """Room / site dimension in metres with 2 decimal places (Rule 17)."""
    return f"{format_number(value, 2, locale, approx=approx)} m"


def format_mm(value: float | int, locale: str = "en", *, approx: bool = False, diameter: bool = False) -> str:
    """Device dimension in exact integer millimetres (Rule 17)."""
    prefix = "Ø " if diameter else ""
    return f"{prefix}{format_number(value, 0, locale, approx=approx)} mm"


def format_date(iso_date: str | date | datetime, locale: str = "en") -> str:
    """Format date per locale: ISO for en, DIN 5008 DD.MM.YYYY for de."""
    loc = normalize_locale(locale)
    if isinstance(iso_date, datetime):
        d = iso_date.date()
    elif isinstance(iso_date, date):
        d = iso_date
    else:
        try:
            d = date.fromisoformat(str(iso_date)[:10])
        except ValueError:
            return str(iso_date)
    if loc == "de":
        return d.strftime("%d.%m.%Y")
    return d.strftime("%Y-%m-%d")
