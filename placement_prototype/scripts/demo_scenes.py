"""
Golden pre-analyzed SceneAnalysis records for 4 representative photos from `Hackathon Images/`.
Matches the exact Pydantic `SceneAnalysis` schema produced by `gemini-4-hydrogen` in live mode,
allowing immediate end-to-end testing of the feasibility engine, SVG blueprint generator,
Nano Banana visual renders, and interactive collection dashboard even offline.
"""

from __future__ import annotations

from schemas import (
    CameraPose2D,
    CandidateZone,
    Obstacle,
    Opening,
    PhotoBox,
    Point2D,
    ScaleAnchor,
    SceneAnalysis,
    WallSegment,
)


def get_demo_scenes() -> list[SceneAnalysis]:
    return [
        # 1. Outdoor Side Yard (Flat Lawn + Basement Window -> Possible with Prep)
        SceneAnalysis(
            site_id="side_yard_lawn",
            image_filename="Gemini_Generated_Image_5cq8xi5cq8xi5cq8.jpeg",
            title="Side Yard Lawn (Single Basement Window)",
            scene_category="outdoor_yard",
            target_unit_role="outdoor",
            summary=(
                "Level grassy side yard bordered on the left by a plastered house wall with a narrow paved "
                "walkway, one foreground basement window (Kellerfenster), and a small wall vent. A wooden "
                "property fence (~3.8 m across) sits at the back with a neighboring house beyond. Placing "
                "an R290 monoblock further down the lawn past the basement window keeps the 1.0 m propane "
                "protection zone and footpath clear."
            ),
            area_width_m=4.6,
            area_depth_m=7.5,
            ceiling_height_m=None,
            measurement_confidence="medium",
            measurement_uncertainty_pct=18,
            ground_slope_deg=1.0,
            neighbor_boundary_distance_m=3.8,
            camera_pose_2d=CameraPose2D(x_m=2.1, y_m=7.2, look_at_x_m=2.0, look_at_y_m=1.5),
            scale_anchors=[
                ScaleAnchor(
                    object_name="Concrete footpath slabs",
                    estimated_size_m=0.50,
                    rationale="Standard ~50 × 50 cm German footpath slabs (~12 slabs visible along facade ≈ 6.0 m).",
                ),
                ScaleAnchor(
                    object_name="Basement window (Kellerfenster)",
                    estimated_size_m=0.85,
                    rationale="Typical German residential basement window width ~80–90 cm.",
                ),
                ScaleAnchor(
                    object_name="Wooden boundary fence",
                    estimated_size_m=1.80,
                    rationale="Standard 1.80 m privacy fence anchors depth and yard width (~4.6 m).",
                ),
            ],
            walls=[
                WallSegment(
                    label="House Exterior Wall",
                    x1_m=0.0,
                    y1_m=1.4,
                    x2_m=0.0,
                    y2_m=7.5,
                    wall_type="exterior_house",
                ),
                WallSegment(
                    label="Neighbor Fence Boundary",
                    x1_m=0.0,
                    y1_m=0.0,
                    x2_m=4.6,
                    y2_m=0.0,
                    wall_type="fence_boundary",
                ),
            ],
            openings=[
                Opening(
                    label="Basement Window",
                    opening_type="basement_window",
                    x_m=0.0,
                    y_m=5.6,
                    width_m=0.85,
                    wall_side="left",
                    triggers_r290_exclusion=True,
                ),
                Opening(
                    label="Wall Vent",
                    opening_type="drain_vent",
                    x_m=0.0,
                    y_m=4.7,
                    width_m=0.25,
                    wall_side="left",
                    triggers_r290_exclusion=True,
                ),
            ],
            obstacles=[
                Obstacle(
                    label="Paved Footpath",
                    obstacle_type="walkway",
                    x_m=0.0,
                    y_m=1.4,
                    width_m=0.55,
                    depth_m=6.1,
                    removable=False,
                    prep_note="Maintain walkable access along wall.",
                ),
                Obstacle(
                    label="Garden Shrubs & Bushes",
                    obstacle_type="vegetation",
                    x_m=3.4,
                    y_m=0.4,
                    width_m=1.2,
                    depth_m=6.9,
                    removable=True,
                    prep_note="Clear overhanging branches if needed.",
                ),
                Obstacle(
                    label="Entry Step",
                    obstacle_type="stairs",
                    x_m=0.0,
                    y_m=6.8,
                    width_m=0.55,
                    depth_m=0.7,
                    removable=False,
                ),
                Obstacle(
                    label="Downspout",
                    obstacle_type="downspout",
                    x_m=0.0,
                    y_m=1.55,
                    width_m=0.18,
                    depth_m=0.18,
                    removable=False,
                ),
            ],
            candidate_zones=[
                CandidateZone(
                    label="Flat Lawn Past Basement Window",
                    x_m=0.65,
                    y_m=1.8,
                    width_m=2.55,
                    depth_m=2.3,
                    surface_type="grass",
                    unit_facing_deg=0,
                    needs_concrete_pad=True,
                    prep_required=[
                        "Pour frost-free concrete strip foundation with gravel condensate soakaway",
                        "Core-drill insulated hydronic pipe wall penetration behind downspout",
                    ],
                    photo_placement_description=(
                        "On the flat green lawn immediately to the right of the narrow concrete footpath, "
                        "positioned further back along the light-grey house wall near the back corner downspout "
                        "(clearly past the foreground basement window and small vent), facing right across the open lawn"
                    ),
                )
            ],
            hard_blockers=[],
            photo_boxes=[
                PhotoBox(label="R290 NO-GO: Basement Window & Vent", kind="r290_hazard", x=0.145, y=0.565, w=0.112, h=0.205),
                PhotoBox(label="Target Placement", kind="target_placement", x=0.415, y=0.545, w=0.125, h=0.145),
            ],
        ),
        # 2. Indoor Basement Boiler Room (Tiled Pad + Old Buderus Boiler -> Possible!)
        SceneAnalysis(
            site_id="basement_boiler_room",
            image_filename="Gemini_Generated_Image_b30evsb30evsb30e.jpeg",
            title="Basement Boiler Room (Tiled Floor Pad)",
            scene_category="indoor_technical_room",
            target_unit_role="indoor",
            summary=(
                "Dedicated concrete-block basement heating room with an existing floor-standing Buderus "
                "boiler on the right, overhead copper heating distribution pipes, wall power socket, and "
                "a clean level 6×3 tiled concrete floor pad (~2.0 m × 1.0 m) ready on the left/center for "
                "a compact indoor hydronic tower or wall-hung hydrobox + DHW cylinder."
            ),
            area_width_m=4.2,
            area_depth_m=3.2,
            ceiling_height_m=2.15,
            measurement_confidence="high",
            measurement_uncertainty_pct=12,
            ground_slope_deg=0.0,
            neighbor_boundary_distance_m=None,
            camera_pose_2d=CameraPose2D(x_m=1.9, y_m=3.0, look_at_x_m=2.1, look_at_y_m=0.4),
            scale_anchors=[
                ScaleAnchor(
                    object_name="Floor tile grid (6 × 3 tiles)",
                    estimated_size_m=0.33,
                    rationale="6 × 3 terrazzo/ceramic basement tiles (~33 cm each) give a ~2.0 m × 1.0 m level pad.",
                ),
                ScaleAnchor(
                    object_name="Existing Buderus boiler cabinet",
                    estimated_size_m=0.70,
                    rationale="Standard ~65–75 cm wide residential boiler confirms room width (~4.2 m) and ~2.15 m ceiling.",
                ),
                ScaleAnchor(
                    object_name="Schuko wall electrical socket",
                    estimated_size_m=0.08,
                    rationale="Standard 80 × 80 mm German socket mounted ~95 cm above floor confirms vertical scale.",
                ),
            ],
            walls=[
                WallSegment(label="Back Masonry Wall", x1_m=0.0, y1_m=0.0, x2_m=4.2, y2_m=0.0, wall_type="interior"),
                WallSegment(label="Left Basement Wall", x1_m=0.0, y1_m=0.0, x2_m=0.0, y2_m=3.2, wall_type="interior"),
                WallSegment(label="Right Basement Wall", x1_m=4.2, y1_m=0.0, x2_m=4.2, y2_m=3.2, wall_type="interior"),
            ],
            openings=[
                Opening(
                    label="High Basement Window",
                    opening_type="window",
                    x_m=2.85,
                    y_m=0.0,
                    width_m=0.75,
                    wall_side="top",
                    triggers_r290_exclusion=False,
                ),
                Opening(
                    label="230V Socket",
                    opening_type="electrical_outlet",
                    x_m=1.80,
                    y_m=0.0,
                    width_m=0.18,
                    wall_side="top",
                    triggers_r290_exclusion=False,
                ),
            ],
            obstacles=[
                Obstacle(
                    label="Old Buderus Boiler",
                    obstacle_type="existing_boiler",
                    x_m=3.05,
                    y_m=0.75,
                    width_m=0.85,
                    depth_m=1.10,
                    removable=True,
                    prep_note="Can be decommissioned/removed during heating retrofit.",
                ),
                Obstacle(
                    label="Expansion Tank & Pipes",
                    obstacle_type="expansion_tank",
                    x_m=2.55,
                    y_m=0.08,
                    width_m=0.55,
                    depth_m=0.55,
                    removable=True,
                ),
            ],
            candidate_zones=[
                CandidateZone(
                    label="Level Tiled Floor Pad",
                    x_m=0.65,
                    y_m=0.05,
                    width_m=1.90,
                    depth_m=1.40,
                    surface_type="tiled_floor",
                    unit_facing_deg=90,
                    needs_concrete_pad=False,
                    prep_required=[],
                    photo_placement_description=(
                        "Standing squarely on the left-center portion of the clean grey speckled floor tile "
                        "grid against the concrete-block back wall (to the left of the existing yellow Buderus "
                        "boiler and below the ceiling copper distribution pipes), facing directly forward toward the room"
                    ),
                )
            ],
            hard_blockers=[],
            photo_boxes=[
                PhotoBox(label="Target Placement", kind="target_placement", x=0.23, y=0.20, w=0.27, h=0.57),
                PhotoBox(label="Existing Buderus Boiler", kind="reference", x=0.68, y=0.28, w=0.22, h=0.47),
            ],
        ),
        # 3. Narrow Side Walkway with Dual Basement Windows -> Possible with Prep (Window-Constrained!)
        SceneAnalysis(
            site_id="walkway_dual_windows",
            image_filename="Gemini_Generated_Image_pg4729pg4729pg47.jpeg",
            title="Side Walkway with Dual Basement Windows",
            scene_category="outdoor_yard",
            target_unit_role="outdoor",
            summary=(
                "White house facade featuring TWO ground-level basement windows, a central downspout, "
                "and a recessed front entrance door bordering a ~1.25 m concrete slab walkway. Because "
                "both basement windows trigger 1.0 m R290 protection zones and the walkway must stay clear, "
                "wall-side placement is blocked — the heat pump must sit freestanding on the open lawn "
                "across the footpath beyond the foreground hedge."
            ),
            area_width_m=5.4,
            area_depth_m=8.0,
            ceiling_height_m=None,
            measurement_confidence="medium",
            measurement_uncertainty_pct=20,
            ground_slope_deg=1.0,
            neighbor_boundary_distance_m=3.4,
            camera_pose_2d=CameraPose2D(x_m=1.8, y_m=7.7, look_at_x_m=2.2, look_at_y_m=2.0),
            scale_anchors=[
                ScaleAnchor(
                    object_name="Concrete walkway tiles (3 across)",
                    estimated_size_m=0.40,
                    rationale="3 standard 40 × 40 cm paving slabs across give a ~1.25 m footpath width.",
                ),
                ScaleAnchor(
                    object_name="Basement windows (2×)",
                    estimated_size_m=0.80,
                    rationale="Two ~80 cm wide ground-level basement windows spaced ~2.0 m apart.",
                ),
                ScaleAnchor(
                    object_name="Front entrance doorway",
                    estimated_size_m=2.05,
                    rationale="Standard ~2.05 m door height in midground anchors wall length (~6.5 m).",
                ),
            ],
            walls=[
                WallSegment(
                    label="House Facade Wall",
                    x1_m=0.0,
                    y1_m=1.2,
                    x2_m=0.0,
                    y2_m=8.0,
                    wall_type="exterior_house",
                ),
                WallSegment(
                    label="Neighbor Side Yard",
                    x1_m=5.4,
                    y1_m=0.0,
                    x2_m=5.4,
                    y2_m=8.0,
                    wall_type="fence_boundary",
                ),
            ],
            openings=[
                Opening(
                    label="Basement Window #1",
                    opening_type="basement_window",
                    x_m=0.0,
                    y_m=6.1,
                    width_m=0.80,
                    wall_side="left",
                    triggers_r290_exclusion=True,
                ),
                Opening(
                    label="Basement Window #2",
                    opening_type="basement_window",
                    x_m=0.0,
                    y_m=4.1,
                    width_m=0.80,
                    wall_side="left",
                    triggers_r290_exclusion=True,
                ),
                Opening(
                    label="Front Entry Door",
                    opening_type="door",
                    x_m=0.0,
                    y_m=2.6,
                    width_m=1.00,
                    wall_side="left",
                    triggers_r290_exclusion=True,
                ),
            ],
            obstacles=[
                Obstacle(
                    label="Main Paved Walkway",
                    obstacle_type="walkway",
                    x_m=0.0,
                    y_m=0.5,
                    width_m=1.25,
                    depth_m=7.5,
                    removable=False,
                    prep_note="Primary house access — cannot obstruct.",
                ),
                Obstacle(
                    label="Downspout",
                    obstacle_type="downspout",
                    x_m=0.0,
                    y_m=5.1,
                    width_m=0.18,
                    depth_m=0.18,
                    removable=False,
                ),
                Obstacle(
                    label="Foreground Hedge",
                    obstacle_type="vegetation",
                    x_m=1.95,
                    y_m=4.6,
                    width_m=1.75,
                    depth_m=3.1,
                    removable=True,
                    prep_note="Keep clear or trim edge for maintenance access.",
                ),
            ],
            candidate_zones=[
                CandidateZone(
                    label="Freestanding Lawn Pad (Beyond Hedge)",
                    x_m=1.85,
                    y_m=1.9,
                    width_m=2.1,
                    depth_m=2.3,
                    surface_type="grass",
                    unit_facing_deg=0,
                    needs_concrete_pad=True,
                    prep_required=[
                        "Trench insulated pre-fabricated ground pipe (Fernwärmeleitung) under walkway slabs",
                        "Pour freestanding frost-free concrete pad on lawn clear of hedge & windows",
                    ],
                    photo_placement_description=(
                        "Freestanding on a neat concrete pad on the flat green lawn across the paved walkway, "
                        "positioned just behind the dark green foreground hedge on the right midground — keeping "
                        "the entire concrete walkway and both white basement windows completely unobstructed"
                    ),
                )
            ],
            hard_blockers=[],
            photo_boxes=[
                PhotoBox(label="R290 NO-GO: Window #1", kind="r290_hazard", x=0.34, y=0.635, w=0.072, h=0.20),
                PhotoBox(label="R290 NO-GO: Window #2", kind="r290_hazard", x=0.478, y=0.555, w=0.036, h=0.115),
                PhotoBox(label="Target Placement", kind="target_placement", x=0.665, y=0.495, w=0.125, h=0.135),
            ],
        ),
        # 4. Steep Uneven Overgrown Slope by Conservatory -> NOT POSSIBLE!
        SceneAnalysis(
            site_id="steep_conservatory_slope",
            image_filename="Gemini_Generated_Image_63anpk63anpk63an.jpeg",
            title="Sloped Embankment & Glass Conservatory",
            scene_category="outdoor_yard",
            target_unit_role="outdoor",
            summary=(
                "Steep, uneven muddy soil embankment (~28° grade) covered in dense thorny brambles and "
                "overgrown evergreens directly adjacent to a corner glass conservatory. No level load-bearing "
                "surface, severe airflow obstruction, and high vibration/noise impact against the glass structure."
            ),
            area_width_m=6.0,
            area_depth_m=6.5,
            ceiling_height_m=None,
            measurement_confidence="low",
            measurement_uncertainty_pct=25,
            ground_slope_deg=28.0,
            neighbor_boundary_distance_m=5.5,
            camera_pose_2d=CameraPose2D(x_m=1.8, y_m=6.2, look_at_x_m=3.0, look_at_y_m=2.2),
            scale_anchors=[
                ScaleAnchor(
                    object_name="Glass conservatory glazing bays",
                    estimated_size_m=2.20,
                    rationale="Standard ~2.1–2.3 m tall conservatory panels anchor elevation drop and slope grade.",
                ),
                ScaleAnchor(
                    object_name="Ground-floor window",
                    estimated_size_m=1.10,
                    rationale="Standard ~1.1 m window on left gable wall confirms facade width (~5.5 m).",
                ),
            ],
            walls=[
                WallSegment(label="House Gable Wall", x1_m=0.5, y1_m=1.2, x2_m=2.4, y2_m=2.8, wall_type="exterior_house"),
                WallSegment(label="Glass Conservatory", x1_m=2.4, y1_m=2.8, x2_m=4.6, y2_m=1.4, wall_type="glass_conservatory"),
            ],
            openings=[
                Opening(
                    label="Conservatory Glazing",
                    opening_type="window",
                    x_m=3.5,
                    y_m=2.1,
                    width_m=2.2,
                    wall_side="top",
                    triggers_r290_exclusion=True,
                ),
            ],
            obstacles=[
                Obstacle(
                    label="Steep Unstable Embankment (~28°)",
                    obstacle_type="slope_embankment",
                    x_m=0.2,
                    y_m=2.6,
                    width_m=3.1,
                    depth_m=3.6,
                    removable=False,
                    prep_note="Requires engineered retaining wall & excavation.",
                ),
                Obstacle(
                    label="Dense Brambles & Evergreens",
                    obstacle_type="vegetation",
                    x_m=2.8,
                    y_m=2.2,
                    width_m=3.0,
                    depth_m=3.8,
                    removable=True,
                    prep_note="Heavy brush clearing needed; slope remains underneath.",
                ),
            ],
            candidate_zones=[],
            hard_blockers=[
                "Steep unstable earth embankment (~28° slope) cannot support a 100–210 kg unit without engineered retaining-wall civil works",
                "Dense thorny brambles and overgrown shrubs completely obstruct airflow intake, discharge, and service access",
                "Corner glass conservatory leaves no vibration-safe wall routing or compliant R290 opening clearance",
            ],
            photo_boxes=[
                PhotoBox(label="BLOCKER: ~28° Unstable Embankment", kind="blocker", x=0.02, y=0.50, w=0.39, h=0.46),
                PhotoBox(label="Glass Conservatory (No Wall Route)", kind="r290_hazard", x=0.39, y=0.20, w=0.24, h=0.35),
                PhotoBox(label="BLOCKER: Dense Brambles & Thicket", kind="blocker", x=0.64, y=0.32, w=0.33, h=0.62),
            ],
        ),
        # 5. Pitched Gable Roof with 2 Skylights & Chimney -> Solar PV Array (Possible with Prep)
        SceneAnalysis(
            site_id="pitched_roof_solar",
            image_filename="Gemini_Generated_Image_lvx4omlvx4omlvx4.jpeg",
            title="Pitched Gable Roof — Solar PV Array (2 Skylights)",
            scene_category="roof",
            target_unit_role="roof_pv",
            summary=(
                "1.5-story detached gable house with weathered dark concrete interlocking tiles (Frankfurter Pfanne), "
                "~28° roof pitch, two centered roof skylights, and a brick chimney near the upper right ridge. "
                "Enforcing 300 mm ridge/eave/gable setbacks and 400 mm obstacle clearances yields a clean 14–18 module "
                "solar PV layout (~6.5–8.0 kWp) on this primary roof slope."
            ),
            area_width_m=10.8,
            area_depth_m=6.2,
            ceiling_height_m=None,
            roof_pitch_deg=28.0,
            roof_azimuth_deg=180.0,
            roof_material="concrete_tiles",
            shading_pct=5.0,
            measurement_confidence="medium",
            measurement_uncertainty_pct=15,
            ground_slope_deg=0.0,
            neighbor_boundary_distance_m=None,
            camera_pose_2d=CameraPose2D(x_m=5.2, y_m=6.0, look_at_x_m=5.4, look_at_y_m=1.8),
            scale_anchors=[
                ScaleAnchor(
                    object_name="Concrete roof tiles (Frankfurter Pfanne)",
                    estimated_size_m=0.30,
                    rationale="Standard 30 cm cover width × ~34 cm exposed course height (~36 tiles across ≈ 10.8 m ridge).",
                ),
                ScaleAnchor(
                    object_name="Standard Velux roof skylights (2×)",
                    estimated_size_m=1.14,
                    rationale="Typical German 78–114 cm roof windows anchor horizontal bay spacing and obstacle cutouts.",
                ),
                ScaleAnchor(
                    object_name="Brick chimney stack",
                    estimated_size_m=0.75,
                    rationale="Standard ~75 × 75 cm masonry chimney near upper ridge confirms rafter span (~6.2 m).",
                ),
            ],
            walls=[
                WallSegment(label="Roof Ridge (First)", x1_m=0.0, y1_m=0.0, x2_m=10.8, y2_m=0.0, wall_type="roof_ridge"),
                WallSegment(label="Roof Eave (Traufe)", x1_m=0.0, y1_m=6.2, x2_m=10.8, y2_m=6.2, wall_type="roof_eave"),
                WallSegment(label="Left Gable Edge", x1_m=0.0, y1_m=0.0, x2_m=0.0, y2_m=6.2, wall_type="roof_gable"),
                WallSegment(label="Right Gable Edge", x1_m=10.8, y1_m=0.0, x2_m=10.8, y2_m=6.2, wall_type="roof_gable"),
            ],
            openings=[],
            obstacles=[
                Obstacle(
                    label="Left Skylight",
                    obstacle_type="skylight",
                    x_m=4.8,
                    y_m=3.7,
                    width_m=1.15,
                    depth_m=1.10,
                    removable=False,
                    photo_polygon=[
                        Point2D(x=0.600, y=0.313),
                        Point2D(x=0.640, y=0.324),
                        Point2D(x=0.659, y=0.371),
                        Point2D(x=0.620, y=0.362),
                    ],
                ),
                Obstacle(
                    label="Right Skylight",
                    obstacle_type="skylight",
                    x_m=6.9,
                    y_m=3.7,
                    width_m=1.25,
                    depth_m=1.10,
                    removable=False,
                    photo_polygon=[
                        Point2D(x=0.680, y=0.330),
                        Point2D(x=0.718, y=0.341),
                        Point2D(x=0.740, y=0.388),
                        Point2D(x=0.701, y=0.378),
                    ],
                ),
                Obstacle(
                    label="Brick Chimney",
                    obstacle_type="chimney",
                    x_m=6.0,
                    y_m=0.5,
                    width_m=0.95,
                    depth_m=0.85,
                    removable=False,
                    photo_polygon=[
                        Point2D(x=0.576, y=0.200),
                        Point2D(x=0.608, y=0.210),
                        Point2D(x=0.616, y=0.240),
                        Point2D(x=0.584, y=0.230),
                    ],
                ),
                Obstacle(
                    label="Roof Hatch",
                    obstacle_type="roof_hatch",
                    x_m=4.7,
                    y_m=0.8,
                    width_m=0.65,
                    depth_m=0.60,
                    removable=False,
                    photo_polygon=[
                        Point2D(x=0.542, y=0.195),
                        Point2D(x=0.563, y=0.201),
                        Point2D(x=0.567, y=0.220),
                        Point2D(x=0.548, y=0.214),
                    ],
                ),
            ],
            candidate_zones=[
                CandidateZone(
                    label="Main South Pitched Roof Plane",
                    x_m=0.0,
                    y_m=0.0,
                    width_m=10.8,
                    depth_m=6.2,
                    surface_type="pitched_roof_tiles",
                    unit_facing_deg=90,
                    needs_concrete_pad=False,
                    prep_required=[
                        "Erect edge fall-protection scaffolding along eave before roof-hook mounting",
                        "Route DC string conduits under ridge tile to basement inverter",
                    ],
                    photo_placement_description=(
                        "Flush-mounted black monocrystalline solar PV panels arranged cleanly across the dark concrete "
                        "tiled front roof slope around the two white skylights, roof hatch, and brick chimney, maintaining neat "
                        "margins from the roof ridge, gutter eave, and gable edges"
                    ),
                )
            ],
            hard_blockers=[],
            plane_quad=[
                Point2D(x=0.319, y=0.098),
                Point2D(x=0.701, y=0.223),
                Point2D(x=0.873, y=0.468),
                Point2D(x=0.422, y=0.402),
            ],
            photo_boxes=[
                PhotoBox(
                    label="Target PV Roof Plane",
                    kind="target_placement",
                    polygon=[
                        Point2D(x=0.319, y=0.098),
                        Point2D(x=0.701, y=0.223),
                        Point2D(x=0.873, y=0.468),
                        Point2D(x=0.422, y=0.402),
                    ],
                ),
            ],
        ),
        # 6. Gravel-Ballasted Flat Roof (Kiesflachdach) -> East-West Ballast PV Array (Possible with Prep)
        SceneAnalysis(
            site_id="flat_roof_pv_ballast",
            image_filename="Gemini_Generated_Image_89lk0k89lk0k89lk.jpeg",
            title="Gravel-Ballasted Flat Roof (Kiesflachdach PV)",
            scene_category="roof",
            target_unit_role="roof_pv",
            summary=(
                "Level gravel-ballasted flat roof enclosed by a low sheet-metal capped parapet (Attika) with one "
                "central capped exhaust vent pipe and a right-side metal roof access hatch. Well suited for a "
                "non-penetrating aerodynamic 10°–15° east-west ballasted solar array with 0.35 m maintenance aisles."
            ),
            area_width_m=9.6,
            area_depth_m=6.4,
            ceiling_height_m=None,
            roof_pitch_deg=0.0,
            roof_azimuth_deg=180.0,
            roof_material="gravel_flat",
            shading_pct=5.0,
            measurement_confidence="medium",
            measurement_uncertainty_pct=18,
            ground_slope_deg=0.0,
            neighbor_boundary_distance_m=None,
            camera_pose_2d=CameraPose2D(x_m=1.6, y_m=6.1, look_at_x_m=5.0, look_at_y_m=2.4),
            scale_anchors=[
                ScaleAnchor(
                    object_name="Square metal roof access hatch",
                    estimated_size_m=0.90,
                    rationale="Standard ~90 × 90 cm flat-roof maintenance hatch anchors depth and width.",
                ),
                ScaleAnchor(
                    object_name="Parapet wall coping (Attika)",
                    estimated_size_m=0.35,
                    rationale="Standard ~30–40 cm coping width frames the 9.6 × 6.4 m gravel roof basin.",
                ),
            ],
            walls=[
                WallSegment(label="Rear Parapet", x1_m=0.0, y1_m=0.0, x2_m=9.6, y2_m=0.0, wall_type="roof_parapet"),
                WallSegment(label="Front Parapet", x1_m=0.0, y1_m=6.4, x2_m=9.6, y2_m=6.4, wall_type="roof_parapet"),
                WallSegment(label="Left Parapet", x1_m=0.0, y1_m=0.0, x2_m=0.0, y2_m=6.4, wall_type="roof_parapet"),
                WallSegment(label="Right Parapet", x1_m=9.6, y1_m=0.0, x2_m=9.6, y2_m=6.4, wall_type="roof_parapet"),
            ],
            openings=[],
            obstacles=[
                Obstacle(
                    label="Exhaust Vent Pipe",
                    obstacle_type="vent_pipe",
                    x_m=4.5,
                    y_m=2.7,
                    width_m=0.35,
                    depth_m=0.35,
                    removable=False,
                ),
                Obstacle(
                    label="Roof Access Hatch",
                    obstacle_type="roof_hatch",
                    x_m=7.4,
                    y_m=2.3,
                    width_m=0.95,
                    depth_m=0.95,
                    removable=False,
                ),
            ],
            candidate_zones=[
                CandidateZone(
                    label="Gravel Flat-Roof Ballast Basin",
                    x_m=0.3,
                    y_m=0.3,
                    width_m=9.0,
                    depth_m=5.8,
                    surface_type="flat_roof_gravel",
                    unit_facing_deg=90,
                    needs_concrete_pad=False,
                    prep_required=[
                        "Verify roof structural ballast reserve (kg/m²) and lay EPDM membrane protection mats",
                        "Keep >=0.5 m clear access perimeter around roof hatch and parapet drains",
                    ],
                    photo_placement_description=(
                        "Low-tilt aerodynamic east-west ballasted rows of black bifacial solar panels resting cleanly "
                        "on the flat gravel roof surface, keeping the central exhaust vent pipe, right-hand metal "
                        "access hatch, and parapet perimeter unobstructed"
                    ),
                )
            ],
            hard_blockers=[],
            photo_boxes=[
                PhotoBox(label="Target Flat-Roof Ballast Zone", kind="target_placement", x=0.14, y=0.30, w=0.72, h=0.45),
                PhotoBox(label="Roof Hatch & Exhaust Vent", kind="reference", x=0.46, y=0.42, w=0.34, h=0.22),
            ],
        ),
        # 7. Corrugated Fiber-Cement Annex Roof (Suspected Asbestos) -> NOT POSSIBLE (TRGS 519)
        SceneAnalysis(
            site_id="asbestos_roof_blocked",
            image_filename="Gemini_Generated_Image_j2dsl7j2dsl7j2ds.jpeg",
            title="Corrugated Fiber-Cement Roof (Asbestos Ban)",
            scene_category="roof",
            target_unit_role="roof_pv",
            summary=(
                "Low-pitched weathered grey corrugated fiber-cement sheet annex roof (classic German Welleternit / "
                "suspected asbestos-cement) with heavy moss growth and rusted vent penetration. Drilling or mounting "
                "solar PV hooks on asbestos-cement roofs is strictly prohibited under German TRGS 519."
            ),
            area_width_m=7.5,
            area_depth_m=4.6,
            ceiling_height_m=None,
            roof_pitch_deg=12.0,
            roof_azimuth_deg=180.0,
            roof_material="fiber_cement_asbestos",
            shading_pct=10.0,
            measurement_confidence="medium",
            measurement_uncertainty_pct=20,
            ground_slope_deg=0.0,
            neighbor_boundary_distance_m=None,
            camera_pose_2d=CameraPose2D(x_m=1.2, y_m=4.4, look_at_x_m=4.2, look_at_y_m=1.8),
            scale_anchors=[
                ScaleAnchor(
                    object_name="Corrugated fiber-cement sheet profile",
                    estimated_size_m=0.92,
                    rationale="Standard ~92 cm Profile-5 Welleternit sheet width anchors annex roof span (~7.5 m).",
                ),
            ],
            walls=[
                WallSegment(label="Annex Roof Ridge", x1_m=0.0, y1_m=0.0, x2_m=7.5, y2_m=0.0, wall_type="roof_ridge"),
                WallSegment(label="Annex Roof Eave", x1_m=0.0, y1_m=4.6, x2_m=7.5, y2_m=4.6, wall_type="roof_eave"),
            ],
            openings=[],
            obstacles=[
                Obstacle(
                    label="Rusted Roof Vent Pipe",
                    obstacle_type="vent_pipe",
                    x_m=4.8,
                    y_m=1.6,
                    width_m=0.35,
                    depth_m=0.35,
                    removable=False,
                ),
            ],
            candidate_zones=[],
            hard_blockers=[
                "Suspected asbestos-containing corrugated fiber-cement roof (Welleternit) — PV installation legally prohibited by German TRGS 519 until certified roof replacement",
                "Brittle weathered sheets cannot safely carry roof-hook uplift or maintenance foot traffic",
            ],
            photo_boxes=[
                PhotoBox(label="BLOCKER: Suspected Asbestos (TRGS 519)", kind="blocker", x=0.06, y=0.22, w=0.88, h=0.68),
            ],
        ),
        # 8. Close-up Open Meter Cabinet -> Triggers Photo Adequacy Gate (Needs Wider Photo)
        SceneAnalysis(
            site_id="basement_pv_inverter_wall",
            image_filename="Gemini_Generated_Image_qej4l7qej4l7qej4.jpeg",
            title="Meter Cabinet Close-Up — PV Inverter Wall Check",
            photo_adequacy="insufficient_framing",
            missing_context=[
                "Adjacent mounting wall and floor space not visible — step back ~2 m and re-shoot wide",
                "Open meter cabinet door on the right and cropped window on the left obscure wall clearance spans",
            ],
            scene_category="electrical_cabinet",
            target_unit_role="pv_inverter",
            summary=(
                "Tight vertical close-up of an open modern 2-bay German DIN meter cabinet (Zählerschrank) "
                "with a cropped window frame on the far left and the open cabinet door blocking the right side. "
                "No adjacent clear mounting wall or floor space is visible in frame — Photo Adequacy Gate "
                "short-circuits placement to NEEDS_WIDER_PHOTO instead of overlaying equipment over live breakers."
            ),
            area_width_m=1.6,
            area_depth_m=1.5,
            ceiling_height_m=2.30,
            measurement_confidence="low",
            measurement_uncertainty_pct=30,
            ground_slope_deg=0.0,
            neighbor_boundary_distance_m=None,
            camera_pose_2d=CameraPose2D(x_m=0.8, y_m=1.4, look_at_x_m=0.8, look_at_y_m=0.1),
            scale_anchors=[
                ScaleAnchor(
                    object_name="Open 2-bay DIN meter cabinet",
                    estimated_size_m=0.80,
                    rationale="Standard ~80 × 110 cm German meter cabinet fills nearly the entire vertical frame.",
                ),
            ],
            walls=[
                WallSegment(label="Utility Wall (Cropped)", x1_m=0.0, y1_m=0.0, x2_m=1.6, y2_m=0.0, wall_type="interior"),
            ],
            openings=[
                Opening(
                    label="Left Window Edge",
                    opening_type="window",
                    x_m=0.12,
                    y_m=0.0,
                    width_m=0.25,
                    wall_side="top",
                    triggers_r290_exclusion=False,
                ),
            ],
            obstacles=[
                Obstacle(
                    label="Open Meter Cabinet",
                    obstacle_type="meter_cabinet",
                    x_m=0.35,
                    y_m=0.0,
                    width_m=0.80,
                    depth_m=0.28,
                    removable=False,
                ),
            ],
            candidate_zones=[],
            hard_blockers=[],
            photo_boxes=[
                PhotoBox(label="Open Meter Cabinet (Live Breakers — No Mount)", kind="blocker", x=0.11, y=0.14, w=0.69, h=0.73),
                PhotoBox(label="Cropped Window Edge", kind="reference", x=0.00, y=0.19, w=0.06, h=0.25),
            ],
        ),
        # 9. Indoor Tiled Basement Corner -> PV Home Battery Storage (Heimspeicher) (Possible)
        SceneAnalysis(
            site_id="utility_room_pv_battery",
            image_filename="Gemini_Generated_Image_3pcwxa3pcwxa3pcw.jpeg",
            title="Tiled Utility Corner — PV Battery Storage",
            scene_category="indoor_technical_room",
            target_unit_role="pv_battery",
            summary=(
                "Bright tiled basement utility room with an unobstructed level ceramic-tiled corner (~1.7 m × 1.3 m), "
                "dedicated 230V wall outlet, floor drain, and ~2.25 m ceiling height. Ideal cool, dry indoor footprint "
                "for a modular 10–16.6 kWh LFP home battery tower (BYD HVS/HVM, Huawei LUNA2000, Sungrow SBR, sonnen)."
            ),
            area_width_m=3.8,
            area_depth_m=3.0,
            ceiling_height_m=2.25,
            measurement_confidence="high",
            measurement_uncertainty_pct=12,
            ground_slope_deg=0.0,
            neighbor_boundary_distance_m=None,
            camera_pose_2d=CameraPose2D(x_m=1.9, y_m=2.8, look_at_x_m=2.0, look_at_y_m=0.3),
            scale_anchors=[
                ScaleAnchor(
                    object_name="Ceramic floor tiles (30 × 30 cm)",
                    estimated_size_m=0.30,
                    rationale="Uniform 30 × 30 cm grey ceramic floor tiles calibrate the open 1.7 × 1.3 m installation pad.",
                ),
                ScaleAnchor(
                    object_name="Wall electrical socket & doorway",
                    estimated_size_m=0.90,
                    rationale="Standard ~90 cm basement doorway and socket height confirm ~2.25 m ceiling clearance.",
                ),
            ],
            walls=[
                WallSegment(label="Back Utility Wall", x1_m=0.0, y1_m=0.0, x2_m=3.8, y2_m=0.0, wall_type="interior"),
                WallSegment(label="Left Utility Wall", x1_m=0.0, y1_m=0.0, x2_m=0.0, y2_m=3.0, wall_type="interior"),
                WallSegment(label="Right Utility Wall", x1_m=3.8, y1_m=0.0, x2_m=3.8, y2_m=3.0, wall_type="interior"),
            ],
            openings=[
                Opening(
                    label="230V Socket",
                    opening_type="electrical_outlet",
                    x_m=2.45,
                    y_m=0.0,
                    width_m=0.18,
                    wall_side="top",
                    triggers_r290_exclusion=False,
                ),
            ],
            obstacles=[
                Obstacle(
                    label="Existing Gas Boiler",
                    obstacle_type="existing_boiler",
                    x_m=0.15,
                    y_m=0.05,
                    width_m=0.65,
                    depth_m=0.45,
                    removable=False,
                ),
                Obstacle(
                    label="Red Expansion Vessel",
                    obstacle_type="expansion_tank",
                    x_m=0.85,
                    y_m=0.08,
                    width_m=0.38,
                    depth_m=0.38,
                    removable=False,
                ),
            ],
            candidate_zones=[
                CandidateZone(
                    label="Clear Tiled Battery Floor Corner",
                    x_m=1.45,
                    y_m=0.05,
                    width_m=1.70,
                    depth_m=1.30,
                    surface_type="tiled_floor",
                    unit_facing_deg=90,
                    needs_concrete_pad=False,
                    prep_required=[],
                    photo_placement_description=(
                        "Standing squarely on the clean light-grey ceramic tiled floor flush against the blank white "
                        "back masonry wall (to the right of the existing heating pipes and clear of the floor drain), "
                        "facing directly into the utility room with neat grey DC cable conduit"
                    ),
                )
            ],
            hard_blockers=[],
            photo_boxes=[
                PhotoBox(label="Target PV Battery Floor Zone", kind="target_placement", x=0.36, y=0.22, w=0.34, h=0.56),
                PhotoBox(label="Existing Boiler & Expansion Tank", kind="reference", x=0.02, y=0.12, w=0.22, h=0.55),
            ],
        ),
    ]
