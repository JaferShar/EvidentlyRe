"""
Pure-NumPy 2D Projective Homography & Photo<->CAD Spatial Synchronization.

Maps normalized [0..1] 4-point perspective plane quadrilaterals (`plane_quad`:
[top_left, top_right, bottom_right, bottom_left]) in a field photograph to the
metric [0..area_width_m, 0..area_depth_m] top-down CAD plane and back:

  1. Photo -> CAD (`H_photo_to_cad`): Projects detected obstacle polygons
     (skylights, chimneys, vents, cabinets) directly from the photo into exact
     top-down CAD coordinates — guaranteeing 100% spatial consistency between
     the left photo and right CAD blueprint.
  2. CAD -> Photo (`H_cad_to_photo`): Projects the computed PV solar module
     grid or equipment footprint back onto the photograph in true perspective
     for crisp overlays and accurate Nano Banana spatial guidance.
"""

from __future__ import annotations

from typing import Sequence

import numpy as np

from schemas import PhotoBox, Point2D, SceneAnalysis


def quad_to_tuples(pts: Sequence[Point2D | tuple[float, float]]) -> list[tuple[float, float]]:
    out: list[tuple[float, float]] = []
    for p in pts:
        if isinstance(p, Point2D):
            out.append((float(p.x), float(p.y)))
        else:
            out.append((float(p[0]), float(p[1])))
    return out


def canonicalize_quad(
    pts: Sequence[Point2D | tuple[float, float]],
) -> list[tuple[float, float]]:
    """
    Order 4 quadrilateral vertices deterministically into clockwise
    `[top_left, top_right, bottom_right, bottom_left]` image coordinates
    (origin top-left, +X right, +Y down).

    Prevents flipped or mirrored homographies when a vision model emits the
    4 corners in counter-clockwise or rotated starting order.
    """
    coords = quad_to_tuples(pts)
    if len(coords) != 4:
        return coords

    # Sort clockwise around centroid in screen coordinates (+Y down -> atan2 increases clockwise)
    cx = sum(p[0] for p in coords) / 4.0
    cy = sum(p[1] for p in coords) / 4.0
    cw = sorted(coords, key=lambda p: float(np.arctan2(p[1] - cy, p[0] - cx)))

    # Pick the two topmost edges (top-left has minimum x+y, or pick top two by y then left/right)
    # Using cyclic rotation starting from the vertex with smallest (x + y) works cleanly even on
    # strongly tilted oblique roofs (like a 28° pitched gable roof).
    tl_idx = min(range(4), key=lambda i: cw[i][0] + cw[i][1])
    ordered = cw[tl_idx:] + cw[:tl_idx]

    # Verify clockwise winding (positive signed area in +Y-down screen space)
    signed_area = 0.0
    for i in range(4):
        x1, y1 = ordered[i]
        x2, y2 = ordered[(i + 1) % 4]
        signed_area += (x1 * y2) - (x2 * y1)
    if signed_area < 0:
        ordered = [ordered[0], ordered[3], ordered[2], ordered[1]]

    # Guard edge case where steep diagonal makes ordered[1] lower-left than ordered[3]:
    # top_right (ordered[1]) must sit to the right of bottom_left (ordered[3]) or above it.
    if ordered[1][0] < ordered[3][0] and ordered[1][1] > ordered[3][1]:
        ordered = [ordered[0], ordered[3], ordered[2], ordered[1]]

    return ordered


def validate_quad(
    pts: Sequence[Point2D | tuple[float, float]],
    *,
    min_area: float = 1e-4,
    check_normalized_bounds: bool = True,
) -> bool:
    """Return True if `pts` is a valid non-degenerate convex 4-point quadrilateral."""
    if len(pts) != 4:
        return False
    coords = quad_to_tuples(pts)
    for x, y in coords:
        if not (np.isfinite(x) and np.isfinite(y)):
            return False
        if check_normalized_bounds and (x < -0.05 or x > 1.05 or y < -0.05 or y > 1.05):
            return False

    # Shoelace area
    area = 0.0
    for i in range(4):
        x1, y1 = coords[i]
        x2, y2 = coords[(i + 1) % 4]
        area += x1 * y2 - x2 * y1
    area = abs(area) * 0.5
    if area < min_area:
        return False

    # Convexity check: all 4 vertex cross products must share the same non-zero sign
    signs: list[int] = []
    for i in range(4):
        ax, ay = coords[i]
        bx, by = coords[(i + 1) % 4]
        cx, cy = coords[(i + 2) % 4]
        cross = (bx - ax) * (cy - by) - (by - ay) * (cx - bx)
        if abs(cross) < 1e-7:
            return False
        signs.append(1 if cross > 0 else -1)
    return len(set(signs)) == 1


def compute_homography(
    src_pts: Sequence[Point2D | tuple[float, float]],
    dst_pts: Sequence[Point2D | tuple[float, float]],
) -> np.ndarray | None:
    """
    Compute exact 3x3 projective homography H such that `dst ~ H @ src`
    using an 8x8 Direct Linear Transform (DLT) linear solve in pure NumPy.
    Returns None if points are degenerate or ill-conditioned.
    """
    if len(src_pts) != 4 or len(dst_pts) != 4:
        return None
    src = quad_to_tuples(src_pts)
    dst = quad_to_tuples(dst_pts)

    A = np.zeros((8, 8), dtype=np.float64)
    b = np.zeros(8, dtype=np.float64)
    for i in range(4):
        x, y = src[i]
        u, v = dst[i]
        A[2 * i] = [x, y, 1.0, 0.0, 0.0, 0.0, -u * x, -u * y]
        b[2 * i] = u
        A[2 * i + 1] = [0.0, 0.0, 0.0, x, y, 1.0, -v * x, -v * y]
        b[2 * i + 1] = v

    try:
        cond = float(np.linalg.cond(A))
        if not np.isfinite(cond) or cond > 1e12:
            return None
        h = np.linalg.solve(A, b)
    except np.linalg.LinAlgError:
        return None

    H = np.array(
        [
            [h[0], h[1], h[2]],
            [h[3], h[4], h[5]],
            [h[6], h[7], 1.0],
        ],
        dtype=np.float64,
    )
    # Sanity-check corner reprojection
    reproj = project_points(H, src)
    if len(reproj) != 4:
        return None
    max_err = max(
        abs(rx - dx) + abs(ry - dy)
        for (rx, ry), (dx, dy) in zip(reproj, dst)
    )
    if max_err > 1e-3:
        return None
    return H


def project_points(
    H: np.ndarray,
    pts: Sequence[Point2D | tuple[float, float]],
) -> list[tuple[float, float]]:
    """Project 2D points through 3x3 homography matrix `H`."""
    coords = quad_to_tuples(pts)
    out: list[tuple[float, float]] = []
    for x, y in coords:
        vec = H @ np.array([x, y, 1.0], dtype=np.float64)
        w = float(vec[2])
        if abs(w) < 1e-9:
            return []
        out.append((float(vec[0] / w), float(vec[1] / w)))
    return out


def get_plane_homographies(scene: SceneAnalysis) -> tuple[np.ndarray, np.ndarray] | None:
    """
    Build `(H_photo_to_cad, H_cad_to_photo)` when `scene.plane_quad` defines a valid
    4-corner perspective quad [TL, TR, BR, BL] matching `[0..area_width_m, 0..area_depth_m]`.
    """
    if len(scene.plane_quad) != 4:
        return None
    photo_corners = canonicalize_quad(scene.plane_quad)
    if not validate_quad(photo_corners, check_normalized_bounds=True):
        return None
    cad_corners = [
        (0.0, 0.0),
        (float(scene.area_width_m), 0.0),
        (float(scene.area_width_m), float(scene.area_depth_m)),
        (0.0, float(scene.area_depth_m)),
    ]
    H_p2c = compute_homography(photo_corners, cad_corners)
    H_c2p = compute_homography(cad_corners, photo_corners)
    if H_p2c is None or H_c2p is None:
        return None
    return H_p2c, H_c2p


def cad_rect_to_photo_polygon(
    H_cad_to_photo: np.ndarray,
    x_m: float,
    y_m: float,
    w_m: float,
    h_m: float,
) -> list[tuple[float, float]]:
    """Project a top-down CAD metric rectangle onto normalized [0..1] photo polygon corners."""
    corners_m = [
        (x_m, y_m),
        (x_m + w_m, y_m),
        (x_m + w_m, y_m + h_m),
        (x_m, y_m + h_m),
    ]
    return project_points(H_cad_to_photo, corners_m)


def photo_polygon_to_cad_bbox(
    H_photo_to_cad: np.ndarray,
    polygon: Sequence[Point2D | tuple[float, float]],
    area_w: float,
    area_d: float,
) -> tuple[float, float, float, float] | None:
    """
    Project a photo polygon into top-down CAD coordinates and return its clamped
    `(x_m, y_m, width_m, depth_m)` bounding box in metres.
    """
    if len(polygon) < 3:
        return None
    cad_pts = project_points(H_photo_to_cad, polygon)
    if not cad_pts:
        return None
    xs = [min(max(p[0], 0.0), area_w) for p in cad_pts]
    ys = [min(max(p[1], 0.0), area_d) for p in cad_pts]
    x0, x1 = min(xs), max(xs)
    y0, y1 = min(ys), max(ys)
    w = x1 - x0
    d = y1 - y0
    if w < 0.05 or d < 0.05:
        return None
    return (round(x0, 2), round(y0, 2), round(w, 2), round(d, 2))


def _clamp_point2d(x: float, y: float) -> Point2D:
    return Point2D(x=round(min(max(x, 0.0), 1.0), 4), y=round(min(max(y, 0.0), 1.0), 4))


def _bbox_from_photobox(pb: PhotoBox) -> tuple[float, float, float, float]:
    if len(pb.polygon) >= 3:
        xs = [p.x for p in pb.polygon]
        ys = [p.y for p in pb.polygon]
        return (min(xs), min(ys), max(xs), max(ys))
    return (pb.x, pb.y, pb.x + pb.w, pb.y + pb.h)


def _rect_intersection_ratio(
    a: tuple[float, float, float, float],
    b: tuple[float, float, float, float],
) -> float:
    """Fraction of box `a`'s area overlapped by box `b`."""
    aw = max(0.0, a[2] - a[0])
    ah = max(0.0, a[3] - a[1])
    area_a = aw * ah
    if area_a <= 1e-6:
        return 0.0
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    return (ix * iy) / area_a


def normalize_live_scene(scene: SceneAnalysis) -> SceneAnalysis:
    """
    Deterministic hardening applied to EVERY new field photo analysis (Pass 1 and after Pass-2
    critic corrections) so live Gemini outputs receive the exact same geometric guarantees as
    curated scenes:
      1. Promotes a valid 4-point `target_placement` polygon to `plane_quad` if `plane_quad`
         was left empty on a roof or wall scene.
      2. Canonicalizes `plane_quad`, every 4-point `PhotoBox.polygon`, and every 4-point
         `Obstacle.photo_polygon` into `[TL, TR, BR, BL]` clockwise order.
      3. Enforces a deterministic close-up / blocker overlap guard: if a `blocker` or
         meter-cabinet box fills >= 45% of the photo AND the proposed `target_placement`
         overlaps it by >= 35%, downgrades `photo_adequacy` to `'insufficient_framing'`.
      4. Strips stray `candidate_zones` / `target_placement` boxes when `insufficient_framing`.
      5. Synchronizes all obstacle photo polygons <-> CAD coordinates via 2D homography.
    """
    s = scene.model_copy(deep=True)

    # 1. Promote valid 4-point target_placement polygon to plane_quad if missing
    if len(s.plane_quad) != 4:
        for pb in s.photo_boxes:
            if pb.kind == "target_placement" and len(pb.polygon) == 4:
                cand = canonicalize_quad(pb.polygon)
                if validate_quad(cand, check_normalized_bounds=True):
                    s.plane_quad = [_clamp_point2d(x, y) for x, y in cand]
                    break

    # 2. Canonicalize 4-point quads to clockwise [TL, TR, BR, BL]
    if len(s.plane_quad) == 4:
        cand = canonicalize_quad(s.plane_quad)
        if validate_quad(cand, check_normalized_bounds=True):
            s.plane_quad = [_clamp_point2d(x, y) for x, y in cand]
        else:
            s.plane_quad = []

    for pb in s.photo_boxes:
        if len(pb.polygon) == 4:
            cand = canonicalize_quad(pb.polygon)
            if validate_quad(cand, check_normalized_bounds=True):
                pb.polygon = [_clamp_point2d(x, y) for x, y in cand]
                xs = [p.x for p in pb.polygon]
                ys = [p.y for p in pb.polygon]
                pb.x = round(min(xs), 4)
                pb.y = round(min(ys), 4)
                pb.w = round(max(xs) - min(xs), 4)
                pb.h = round(max(ys) - min(ys), 4)

    for obs in s.obstacles:
        if len(obs.photo_polygon) == 4:
            cand = canonicalize_quad(obs.photo_polygon)
            if validate_quad(cand, check_normalized_bounds=True):
                obs.photo_polygon = [_clamp_point2d(x, y) for x, y in cand]

    # 3. Deterministic close-up / blocker overlap guard (prevents green overlay on live breakers)
    if s.photo_adequacy != "insufficient_framing" and s.target_unit_role in ("pv_inverter", "pv_battery", "indoor"):
        blocker_boxes = [
            _bbox_from_photobox(pb)
            for pb in s.photo_boxes
            if pb.kind == "blocker"
            or ("cabinet" in pb.label.lower() or "breaker" in pb.label.lower() or "zähler" in pb.label.lower())
        ]
        target_boxes = [_bbox_from_photobox(pb) for pb in s.photo_boxes if pb.kind == "target_placement"]
        for bb in blocker_boxes:
            b_area = max(0.0, bb[2] - bb[0]) * max(0.0, bb[3] - bb[1])
            if b_area >= 0.45:
                overlaps_target = any(_rect_intersection_ratio(tb, bb) >= 0.35 for tb in target_boxes)
                if overlaps_target or (not target_boxes and s.area_width_m <= 1.8):
                    s.photo_adequacy = "insufficient_framing"
                    note = (
                        "Existing cabinet/blocker fills >=45% of the photo and overlaps the target zone — "
                        "step back ~2 m and re-shoot wide with clear adjacent wall and floor visible."
                    )
                    if note not in s.missing_context:
                        s.missing_context.append(note)
                    break

    # 4. If insufficient_framing, clear hallucinated candidate_zones & target_placement boxes
    if s.photo_adequacy == "insufficient_framing":
        s.candidate_zones = []
        s.plane_quad = []
        s.photo_boxes = [pb for pb in s.photo_boxes if pb.kind != "target_placement"]
        if not s.missing_context:
            s.missing_context.append(
                "Adjacent mounting surface and floor/boundary reference not visible — step back ~2 m and re-shoot wide."
            )
        return s

    # 5. Lock photo obstacle polygons <-> CAD obstacle geometry via 2D homography
    return sync_scene_with_homography(s)


def sync_scene_with_homography(scene: SceneAnalysis) -> SceneAnalysis:
    """
    Synchronize photo polygons and top-down CAD obstacle geometry using `scene.plane_quad`:
      - Obstacles with `photo_polygon` (or a linked `PhotoBox`) are projected through
        `H_photo_to_cad` to update their `(x_m, y_m, width_m, depth_m)` in exact agreement
        with the photograph.
      - Obstacles without `photo_polygon` receive projected `photo_polygon` corners from
        `H_cad_to_photo` so overlays draw individual cutouts at exact matching locations.
      - Any `target_placement` PhotoBox without an explicit polygon inherits `plane_quad`
        (or the projected first candidate zone) so overlays never fall back to misaligned
        axis-aligned rectangles.
    Returns a new `SceneAnalysis` (does not mutate input in place).
    """
    homs = get_plane_homographies(scene)
    if homs is None:
        return scene
    H_p2c, H_c2p = homs

    synced = scene.model_copy(deep=True)
    area_w = float(synced.area_width_m)
    area_d = float(synced.area_depth_m)

    # Index photo_boxes by linked_element_label or label (lowercased)
    pb_by_label: dict[str, PhotoBox] = {}
    for pb in synced.photo_boxes:
        if pb.linked_element_label:
            pb_by_label[pb.linked_element_label.strip().lower()] = pb
        pb_by_label.setdefault(pb.label.strip().lower(), pb)

    # 1. Sync every obstacle between photo polygon <-> CAD rectangle
    for obs in synced.obstacles:
        key = obs.label.strip().lower()
        poly_pts: list[tuple[float, float]] = []
        if len(obs.photo_polygon) >= 3:
            poly_pts = quad_to_tuples(obs.photo_polygon)
        elif key in pb_by_label:
            pb = pb_by_label[key]
            if len(pb.polygon) >= 3:
                poly_pts = quad_to_tuples(pb.polygon)
            elif pb.w > 0 and pb.h > 0:
                poly_pts = [
                    (pb.x, pb.y),
                    (pb.x + pb.w, pb.y),
                    (pb.x + pb.w, pb.y + pb.h),
                    (pb.x, pb.y + pb.h),
                ]

        if poly_pts:
            bbox = photo_polygon_to_cad_bbox(H_p2c, poly_pts, area_w, area_d)
            if bbox is not None:
                obs.x_m, obs.y_m, obs.width_m, obs.depth_m = bbox
                if len(obs.photo_polygon) < 3:
                    obs.photo_polygon = [_clamp_point2d(px, py) for px, py in poly_pts]
        else:
            # Back-project CAD obstacle onto photo so individual cutouts can be drawn
            proj = cad_rect_to_photo_polygon(H_c2p, obs.x_m, obs.y_m, obs.width_m, obs.depth_m)
            if len(proj) == 4:
                obs.photo_polygon = [_clamp_point2d(px, py) for px, py in proj]

    # 2. Populate polygon on target_placement PhotoBoxes if missing
    for pb in synced.photo_boxes:
        if pb.kind == "target_placement" and len(pb.polygon) < 3:
            if synced.candidate_zones:
                cz = synced.candidate_zones[0]
                proj = cad_rect_to_photo_polygon(H_c2p, cz.x_m, cz.y_m, cz.width_m, cz.depth_m)
                if len(proj) == 4:
                    pb.polygon = [_clamp_point2d(px, py) for px, py in proj]
            if len(pb.polygon) < 3:
                pb.polygon = list(synced.plane_quad)

    return synced
