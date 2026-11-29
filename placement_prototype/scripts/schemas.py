"""Pydantic v2 schemas for site scene analysis, approximate measurements, and placement verdicts."""

from __future__ import annotations

from typing import Literal, Optional
from pydantic import BaseModel, Field, model_validator


class Point2D(BaseModel):
    """Normalized [0..1] 2D image coordinate (origin top-left)."""

    x: float = Field(ge=0.0, le=1.0)
    y: float = Field(ge=0.0, le=1.0)


class ScaleAnchor(BaseModel):
    object_name: str = Field(description="Visible standard-size reference object used to calibrate scale.")
    estimated_size_m: float = Field(description="Assumed real-world dimension in meters.")
    rationale: str = Field(description="How this object anchors the room/yard measurement estimate.")


class WallSegment(BaseModel):
    label: str
    x1_m: float
    y1_m: float
    x2_m: float
    y2_m: float
    wall_type: Literal[
        "exterior_house",
        "interior",
        "fence_boundary",
        "glass_conservatory",
        "roof_ridge",
        "roof_eave",
        "roof_gable",
        "roof_parapet",
    ] = "exterior_house"


class Opening(BaseModel):
    label: str
    opening_type: Literal["basement_window", "window", "door", "drain_vent", "electrical_outlet"]
    x_m: float = Field(description="Center X coordinate in meters in top-down site frame.")
    y_m: float = Field(description="Center Y coordinate in meters in top-down site frame.")
    width_m: float = Field(default=0.8)
    wall_side: Literal["left", "top", "right", "bottom"] = "left"
    triggers_r290_exclusion: bool = Field(
        default=False,
        description="True for basement windows, light wells, doors, vents, or unsealed drains near ground level.",
    )


class Obstacle(BaseModel):
    label: str
    obstacle_type: Literal[
        "existing_boiler",
        "walkway",
        "vegetation",
        "slope_embankment",
        "pipes",
        "expansion_tank",
        "stairs",
        "downspout",
        "skylight",
        "chimney",
        "dormer",
        "vent_pipe",
        "roof_hatch",
        "satellite_dish",
        "tree_shading",
        "meter_cabinet",
        "solar_thermal",
        "other",
    ]
    x_m: float = Field(description="Top-left X coordinate in meters.")
    y_m: float = Field(description="Top-left Y coordinate in meters.")
    width_m: float
    depth_m: float
    removable: bool = False
    prep_note: str = ""
    photo_polygon: list[Point2D] = Field(
        default_factory=list,
        description="Optional normalized [0..1] polygon corners of this obstacle in the original photo for homography projection into CAD coordinates.",
    )


class CandidateZone(BaseModel):
    label: str
    x_m: float = Field(description="Top-left X coordinate of candidate zone in meters.")
    y_m: float = Field(description="Top-left Y coordinate of candidate zone in meters.")
    width_m: float = Field(description="Available width along X in meters.")
    depth_m: float = Field(description="Available depth along Y in meters.")
    surface_type: Literal[
        "grass",
        "paving",
        "concrete_slab",
        "tiled_floor",
        "gravel",
        "uneven_slope",
        "pitched_roof_tiles",
        "flat_roof_gravel",
        "masonry_wall",
    ]
    unit_facing_deg: int = Field(
        default=0,
        description="Direction the front (air discharge/service face) points in top-down SVG coords: 0=right(+X), 90=down(+Y), 180=left(-X), 270=up(-Y).",
    )
    needs_concrete_pad: bool = False
    supports_floor_mount: Optional[bool] = Field(
        default=None,
        description="Whether verified clear load-bearing floor space sits beneath this zone (required before placing floor-standing units on a 'masonry_wall' zone).",
    )
    prep_required: list[str] = Field(default_factory=list)
    photo_placement_description: str = Field(
        description="Precise visual description of where the unit sits inside the original photograph for image editing."
    )


class CameraPose2D(BaseModel):
    x_m: float
    y_m: float
    look_at_x_m: float
    look_at_y_m: float


class PhotoBox(BaseModel):
    """Normalized [0..1] bounding box or perspective polygon in the original photo for visual overlays and guided Nano Banana editing."""

    label: str
    kind: Literal["target_placement", "r290_hazard", "blocker", "reference"]
    x: float = Field(default=0.0, ge=0.0, le=1.0)
    y: float = Field(default=0.0, ge=0.0, le=1.0)
    w: float = Field(default=0.0, ge=0.0, le=1.0)
    h: float = Field(default=0.0, ge=0.0, le=1.0)
    polygon: list[Point2D] = Field(
        default_factory=list,
        description="Optional normalized [0..1] perspective polygon vertices (e.g. 4 corners [TL, TR, BR, BL]). Takes precedence over axis-aligned (x, y, w, h) when rendered.",
    )
    linked_element_label: Optional[str] = Field(
        default=None,
        description="Optional matching obstacle or opening label to lock this photo region with top-down CAD geometry.",
    )

    @model_validator(mode="after")
    def _sync_bbox_from_polygon(self) -> "PhotoBox":
        if len(self.polygon) >= 3 and self.w == 0.0 and self.h == 0.0:
            xs = [p.x for p in self.polygon]
            ys = [p.y for p in self.polygon]
            self.x = max(0.0, min(1.0, min(xs)))
            self.y = max(0.0, min(1.0, min(ys)))
            self.w = max(0.0, min(1.0 - self.x, max(xs) - self.x))
            self.h = max(0.0, min(1.0 - self.y, max(ys) - self.y))
        return self


class SceneAnalysis(BaseModel):
    site_id: str
    image_filename: str
    title: str
    photo_adequacy: Literal["sufficient", "partial_verify", "insufficient_framing"] = Field(
        default="sufficient",
        description=(
            "First-stage framing adequacy gate: 'sufficient' when the target mounting surface and at least one "
            "boundary/floor reference are clearly visible; 'partial_verify' when edges are cropped and need tape check; "
            "'insufficient_framing' for close-ups (e.g. open meter cabinet) where no clear mounting surface/floor is visible."
        ),
    )
    missing_context: list[str] = Field(
        default_factory=list,
        description="Actionable retake notes when photo_adequacy != 'sufficient' (e.g. 'Adjacent wall and floor not visible — step back 2 m and re-shoot wide').",
    )
    scene_category: Literal[
        "outdoor_yard",
        "indoor_technical_room",
        "roof",
        "electrical_cabinet",
        "not_applicable",
    ]
    target_unit_role: Literal["outdoor", "indoor", "roof_pv", "pv_inverter", "pv_battery", "none"]
    summary: str
    area_width_m: float = Field(description="Approximate mapped width (X axis) in meters.")
    area_depth_m: float = Field(description="Approximate mapped depth (Y axis) in meters.")
    ceiling_height_m: Optional[float] = Field(
        default=None, description="Approximate ceiling height in meters (indoor rooms only)."
    )
    roof_pitch_deg: Optional[float] = Field(
        default=None, description="Approximate roof pitch angle in degrees (roof PV scenes only; 0 for flat roof)."
    )
    roof_azimuth_deg: Optional[float] = Field(
        default=None, description="Roof compass azimuth in degrees (180=South, 90=East, 270=West)."
    )
    roof_material: Optional[str] = Field(
        default=None,
        description="Roof covering material (e.g. 'concrete_tiles', 'clay_tiles', 'gravel_flat', 'fiber_cement_asbestos').",
    )
    shading_pct: Optional[float] = Field(
        default=None, description="Estimated percentage of roof area affected by heavy shading (0-100)."
    )
    measurement_confidence: Literal["high", "medium", "low"] = "medium"
    measurement_uncertainty_pct: int = Field(default=20, description="Estimated +/- percentage error.")
    ground_slope_deg: float = Field(default=0.0, description="Approximate ground slope in degrees.")
    neighbor_boundary_distance_m: Optional[float] = Field(
        default=None, description="Approximate distance from placement wall to neighbor boundary/fence in meters."
    )
    camera_pose_2d: CameraPose2D
    scale_anchors: list[ScaleAnchor] = Field(default_factory=list)
    walls: list[WallSegment] = Field(default_factory=list)
    openings: list[Opening] = Field(default_factory=list)
    obstacles: list[Obstacle] = Field(default_factory=list)
    candidate_zones: list[CandidateZone] = Field(default_factory=list)
    hard_blockers: list[str] = Field(default_factory=list)
    plane_quad: list[Point2D] = Field(
        default_factory=list,
        description=(
            "Optional 4 normalized [0..1] corner points [top_left, top_right, bottom_right, bottom_left] "
            "of the primary installation plane (e.g. [TL_ridge, TR_ridge, BR_eave, BL_eave] for roofs, or "
            "wall/floor corners) used to compute a 2D homography between the photo and CAD map."
        ),
    )
    photo_boxes: list[PhotoBox] = Field(
        default_factory=list,
        description="Normalized [0..1] photo bounding boxes or perspective polygons marking target placement zone, R290 windows, and blockers.",
    )


class EvidenceQuote(BaseModel):
    time_seconds: Optional[float] = None
    speaker: Optional[str] = None
    quote: str
    field: str = Field(description="Which extracted requirement or flag this quote supports.")


class CopilotFlag(BaseModel):
    flag_type: Literal["missing", "conflicting", "overlooked"]
    severity: Literal["high", "medium", "low"] = "medium"
    title: str
    detail: str
    evidence: list[str] = Field(default_factory=list)


class TranscriptRequirements(BaseModel):
    """Structured heat pump sizing, model preference, and site constraint requirements extracted from a meeting transcript."""

    transcript_filename: str
    meeting_name: str = ""
    customer_name: Optional[str] = None
    target_power_kw: Optional[float] = Field(
        default=None, description="Explicitly calculated or requested heat pump thermal output in kW, if stated."
    )
    power_range_kw: list[float] = Field(
        default_factory=list, description="Optional [min_kw, max_kw] if a preliminary range was discussed (e.g. [13, 16])."
    )
    requested_brand: Optional[str] = Field(
        default=None, description="Explicitly requested or proposed heat pump brand (null if unnamed/not decided)."
    )
    target_pv_kwp: Optional[float] = Field(
        default=None, description="Requested or planned solar PV system capacity in kWp, if stated."
    )
    target_battery_kwh: Optional[float] = Field(
        default=None, description="Requested or planned PV home battery storage capacity in kWh, if stated."
    )
    requested_pv_brand: Optional[str] = Field(
        default=None, description="Explicitly requested solar panel, inverter, or battery brand, if stated."
    )
    competitor_brand_mentioned: Optional[str] = None
    requested_refrigerant: Optional[str] = Field(
        default=None, description="e.g., 'R290' or 'R32' if mentioned, else null."
    )
    heating_distribution: Optional[Literal["radiators_only", "underfloor_only", "mixed"]] = None
    living_area_sqm: Optional[float] = None
    annual_heating_kwh: Optional[float] = None
    stated_noise_max_dba: Optional[float] = Field(
        default=None, description="Explicit dB(A) target or noise claim if stated."
    )
    noise_sensitivity_high: bool = Field(
        default=False, description="True if customer/consultant stressed ultra-quiet operation or close neighbors."
    )
    stated_neighbor_distance_m: Optional[float] = None
    stated_outdoor_depth_cm: Optional[float] = None
    stated_indoor_width_cm: Optional[float] = None
    needs_low_height_indoor_tank: bool = Field(
        default=False, description="True if transcript mentions low basement ceiling or 'low tank' surcharge."
    )
    narrowest_passage_width_cm: Optional[float] = Field(
        default=None, description="Measured narrowest door/corridor width on the way to the boiler room (cm)."
    )
    narrowest_passage_height_cm: Optional[float] = Field(
        default=None, description="Measured lowest beam/ceiling/door height on the way to the boiler room (cm)."
    )
    outdoor_location_notes: Optional[str] = None
    indoor_location_notes: Optional[str] = None
    mentioned_outdoor_hazards: list[str] = Field(
        default_factory=list,
        description="Hazards mentioned outdoors (e.g. 'light well', 'drainage shaft 1.10 m', 'boiler room window', '60 cm narrow passage').",
    )
    evidence_quotes: list[EvidenceQuote] = Field(default_factory=list)
    transcript_flags: list[CopilotFlag] = Field(
        default_factory=list,
        description="Missing info, internal transcript contradictions, or overlooked hazards found in the transcript.",
    )
