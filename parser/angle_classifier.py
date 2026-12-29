"""Deterministic sniper angle aggression classifier mirrored with web/src/utils/angleClassifier.js."""

from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any

ANGLE_TYPES = ("aggressive", "passive", "off_angle")
ANGLE_LABELS = {
    "aggressive": "Aggressive",
    "passive": "Passive",
    "off_angle": "Off-angle",
}

DEFAULT_OFF_ANGLE_CLEARANCE = 5.8
DUEL_OUTCOMES = {"kill", "death", "trade"}

DEEP_ZONE_RE = re.compile(
    r"\b(post[\s-]?plant|back\s*site|screen|heaven|rafter|ct|spawn|market|tree|secret|boat\s*house|boat|dugout|retake|tower|hell|nest|waterfall|site)\b",
    re.IGNORECASE,
)
ATTACK_NEUTRAL_RE = re.compile(r"\b(lobby|bottom|spawn)\b", re.IGNORECASE)
FORWARD_ZONE_RE = re.compile(
    r"\b(main|lobby|link|courtyard|doors|top|art|catwalk|plaza|alley|rubble|mound|arcade|wine|cubby|dish|showers|bath|garage|window|short|mid)\b",
    re.IGNORECASE,
)
POCKET_ZONE_RE = re.compile(
    r"\b(mid\s*plaza|plaza|b\s*link|a\s*link|link|a\s*art|art|mid\s*courtyard|courtyard|mid\s*bottom|mid\s*doors|arcade|pillars|connector)\b",
    re.IGNORECASE,
)
CATWALK_POCKET_RE = re.compile(r"\b(catwalk|cubby|short)\b", re.IGNORECASE)
SITE_BOX_RE = re.compile(
    r"\b(back\s*site|site|screen|heaven|ct|spawn|tree|market|waterfall|boat)\b",
    re.IGNORECASE,
)
POST_PLANT_RE = re.compile(r"\b(post[\s-]?plant|retake)\b", re.IGNORECASE)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
FLOOR_GEOMETRY_PATH = PROJECT_ROOT / "web" / "src" / "data" / "mapFloorGeometry.js"

_GEO_RAW_CACHE: dict[str, Any] | None = None
_WALL_SEGMENTS_CACHE: dict[str, list[tuple[float, float, float, float]]] = {}


def _norm(value: Any) -> str:
    return value.strip().casefold() if isinstance(value, str) else ""


def _as_finite_float(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _format_clock(sec: float | None) -> str | None:
    if sec is None or not math.isfinite(sec) or sec < 0:
        return None
    whole = int(round(sec))
    return f"{whole // 60}:{whole % 60:02d}"


def _load_floor_geometry() -> dict[str, Any]:
    global _GEO_RAW_CACHE
    if _GEO_RAW_CACHE is not None:
        return _GEO_RAW_CACHE
    if not FLOOR_GEOMETRY_PATH.exists():
        _GEO_RAW_CACHE = {}
        return _GEO_RAW_CACHE
    try:
        text = FLOOR_GEOMETRY_PATH.read_text(encoding="utf-8")
        marker = "export const MAP_FLOOR_GEOMETRY = "
        idx = text.find(marker)
        if idx < 0:
            _GEO_RAW_CACHE = {}
            return _GEO_RAW_CACHE
        data, _ = json.JSONDecoder().raw_decode(text, idx + len(marker))
        _GEO_RAW_CACHE = data if isinstance(data, dict) else {}
    except Exception:
        _GEO_RAW_CACHE = {}
    return _GEO_RAW_CACHE


def _parse_wall_segments(clip_path_d: Any) -> list[tuple[float, float, float, float]]:
    if not isinstance(clip_path_d, str) or not clip_path_d:
        return []
    segments: list[tuple[float, float, float, float]] = []
    for subpath in re.split(r"[Zz]", clip_path_d):
        sub = subpath.strip()
        if not sub:
            continue
        cleaned = re.sub(r"^[Mm]\s*", "", sub)
        pts: list[tuple[float, float]] = []
        for pair in re.split(r"\s*[Ll]\s*", cleaned):
            parts = pair.strip().split(",")
            if len(parts) != 2:
                continue
            x = _as_finite_float(parts[0])
            y = _as_finite_float(parts[1])
            if x is not None and y is not None:
                pts.append((x / 10.0, y / 10.0))
        for idx, (ax, ay) in enumerate(pts):
            bx, by = pts[(idx + 1) % len(pts)]
            if ax != bx or ay != by:
                segments.append((ax, ay, bx, by))
    return segments


def _get_wall_segments(
    map_name: Any, context: dict[str, Any] | None = None
) -> list[tuple[float, float, float, float]]:
    if context and isinstance(context.get("wallSegments"), list):
        return [
            (float(s[0]), float(s[1]), float(s[2]), float(s[3]))
            for s in context["wallSegments"]
            if len(s) >= 4
        ]
    key = _norm(map_name)
    if not key:
        return []
    if key in _WALL_SEGMENTS_CACHE:
        return _WALL_SEGMENTS_CACHE[key]
    geo = _load_floor_geometry()
    clip_d = (geo.get(key) or {}).get("clipPathD") if isinstance(geo.get(key), dict) else None
    parsed = _parse_wall_segments(clip_d)
    _WALL_SEGMENTS_CACHE[key] = parsed
    return parsed


def _min_wall_clearance(
    pos: Any, wall_segments: list[tuple[float, float, float, float]]
) -> float | None:
    if not isinstance(pos, dict) or not wall_segments:
        return None
    px = _as_finite_float(pos.get("x"))
    py = _as_finite_float(pos.get("y"))
    if px is None or py is None:
        return None
    best = math.inf
    for x1, y1, x2, y2 in wall_segments:
        dx = x2 - x1
        dy = y2 - y1
        len_sq = dx * dx + dy * dy
        t = (
            max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / len_sq))
            if len_sq > 1e-8
            else 0.0
        )
        dist = math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
        if dist < best:
            best = dist
    return round(best, 2) if math.isfinite(best) else None


def _resolve_map_meta(
    map_name: Any, context: dict[str, Any] | None = None
) -> dict[str, Any] | None:
    if context and isinstance(context.get("mapMeta"), dict):
        return context["mapMeta"]
    maps_data = context.get("mapsData") if context else None
    if isinstance(maps_data, dict):
        if map_name in maps_data:
            return maps_data[map_name]
        needle = _norm(map_name)
        for key, value in maps_data.items():
            if _norm(key) == needle and isinstance(value, dict):
                return value
    return None


def _compute_own_depth_ratio(
    pos: Any, side: str, map_meta: dict[str, Any] | None
) -> float | None:
    if not isinstance(pos, dict) or not map_meta:
        return None
    px = _as_finite_float(pos.get("x"))
    py = _as_finite_float(pos.get("y"))
    if px is None or py is None:
        return None

    spawns = map_meta.get("spawnLabels") if isinstance(map_meta.get("spawnLabels"), list) else []
    atk = next((s for s in spawns if _norm(s.get("side")) == "attack"), None)
    defn = next((s for s in spawns if _norm(s.get("side")) == "defense"), None)
    if (not atk or not defn) and isinstance(map_meta.get("callouts"), list):
        for c in map_meta["callouts"]:
            sr = _norm(c.get("superRegionName"))
            if sr == "attacker side" and not atk:
                atk = c
            elif sr == "defender side" and not defn:
                defn = c
    if not atk or not defn:
        return None
    ax, ay = _as_finite_float(atk.get("x")), _as_finite_float(atk.get("y"))
    dx, dy = _as_finite_float(defn.get("x")), _as_finite_float(defn.get("y"))
    if ax is None or ay is None or dx is None or dy is None:
        return None

    d_atk = math.hypot(px - ax, py - ay)
    d_def = math.hypot(px - dx, py - dy)
    denom = d_atk + d_def
    if denom <= 1e-6:
        return None
    d_own = d_atk if side == "attack" else d_def
    return d_own / denom


def _detect_mobility_escape(round_data: dict[str, Any]) -> str | None:
    esc = round_data.get("escapeProfile")
    esc_type = _norm(esc.get("type")) if isinstance(esc, dict) else ""
    if esc_type == "dash":
        return "Tailwind Dash"
    if esc_type == "teleport":
        return "Rendezvous TP"
    hint = _norm(
        f"{round_data.get('escapeUsed') or ''} {round_data.get('abilityUsed') or ''} {round_data.get('note') or ''}"
    )
    if "tailwind" in hint or "dash" in hint:
        return "Tailwind Dash"
    if "rendezvous" in hint or " tp" in hint:
        return "Rendezvous TP"
    return None


def classify_angle_aggression(
    round_data: dict[str, Any], context: dict[str, Any] | None = None
) -> dict[str, Any]:
    """Deterministically classify sniper round hold into aggressive, passive, or off_angle."""
    ctx = context or {}
    raw_area = (
        round_data.get("targetArea").strip()
        if isinstance(round_data.get("targetArea"), str)
        else ""
    )
    primary_hold = raw_area.split("/")[0].strip() if raw_area else ""
    hold_zone = primary_hold or raw_area or "Hold"
    raw_phase = _norm(round_data.get("phase"))
    phase = "post_plant" if raw_phase == "post-plant" else raw_phase
    side = _norm(round_data.get("side")) or "defense"
    outcome = _norm(round_data.get("outcome"))
    time_sec = _as_finite_float(round_data.get("timeSec"))
    plant_time_sec = _as_finite_float(round_data.get("plantTimeSec"))
    spike_planted_flag = round_data.get("spikePlanted")
    time_tag = _format_clock(time_sec)

    explicitly_not_planted = (spike_planted_flag is False) or (phase == "late_preplant")
    has_timestamped_post_plant = (
        spike_planted_flag is True
        and plant_time_sec is not None
        and time_sec is not None
        and time_sec >= plant_time_sec
    )
    is_post_plant_or_retake = phase == "retake" or (
        not explicitly_not_planted
        and (
            phase == "post_plant"
            or round_data.get("isPostPlant") is True
            or has_timestamped_post_plant
            or (
                (spike_planted_flag is True or spike_planted_flag is None)
                and bool(POST_PLANT_RE.search(raw_area))
            )
        )
    )

    # Signal B — Contact Timing ('early' <= 20s | 'mid' 21–40s | 'late' > 40s or post_plant)
    if (
        is_post_plant_or_retake
        or phase == "late_preplant"
        or (time_sec is not None and time_sec > 40.0)
    ):
        timing_bucket = "late"
    elif time_sec is not None and time_sec <= 20.0:
        timing_bucket = "early"
    else:
        timing_bucket = "mid"

    # Signal A — Zone Depth ('forward' | 'neutral' | 'deep')
    map_meta = _resolve_map_meta(round_data.get("map"), ctx)
    own_depth_ratio = _compute_own_depth_ratio(round_data.get("position"), side, map_meta)

    if is_post_plant_or_retake:
        zone_depth = "deep"
    elif (
        side == "attack"
        and timing_bucket != "late"
        and own_depth_ratio is not None
        and own_depth_ratio >= 0.51
        and not re.search(r"\b(spawn|back\s*site)\b", primary_hold, re.IGNORECASE)
    ):
        zone_depth = "forward"
    elif DEEP_ZONE_RE.search(primary_hold):
        zone_depth = "deep"
    elif side == "attack" and ATTACK_NEUTRAL_RE.search(primary_hold):
        zone_depth = (
            "forward"
            if (own_depth_ratio is not None and own_depth_ratio >= 0.55)
            else "neutral"
        )
    elif FORWARD_ZONE_RE.search(primary_hold):
        zone_depth = "forward"
    elif own_depth_ratio is not None:
        zone_depth = (
            "forward"
            if own_depth_ratio >= 0.55
            else "deep"
            if own_depth_ratio <= 0.43
            else "neutral"
        )
    else:
        zone_depth = "neutral"

    # Signal C — Off-Angle Detection
    wall_segments = _get_wall_segments(round_data.get("map"), ctx)
    wall_clearance = _min_wall_clearance(round_data.get("position"), wall_segments)
    threshold_override = _as_finite_float(ctx.get("offAngleThreshold"))
    off_angle_threshold = (
        threshold_override if threshold_override is not None else DEFAULT_OFF_ANGLE_CLEARANCE
    )

    mobility_escape = _detect_mobility_escape(round_data)
    in_mid_window = time_sec is not None and 11.0 <= time_sec <= 22.0
    is_pocket_zone = bool(POCKET_ZONE_RE.search(primary_hold))
    is_catwalk_step_out = bool(CATWALK_POCKET_RE.search(primary_hold)) and (
        in_mid_window or (wall_clearance is not None and wall_clearance > 2.8)
    )
    is_pocket_candidate = is_pocket_zone or is_catwalk_step_out

    geometry_open_off_angle = (
        wall_clearance is not None
        and wall_clearance > off_angle_threshold
        and (bool(mobility_escape) or not SITE_BOX_RE.search(primary_hold))
    )
    telemetry_off_angle = is_pocket_candidate and (bool(mobility_escape) or in_mid_window)

    is_off_axis_or_exposed = (
        not is_post_plant_or_retake
        and timing_bucket != "late"
        and (geometry_open_off_angle or telemetry_off_angle)
    )

    if is_off_axis_or_exposed:
        angle_type = "off_angle"
    elif (zone_depth == "forward" and timing_bucket != "late") or (
        timing_bucket == "early" and zone_depth == "neutral" and outcome in DUEL_OUTCOMES
    ):
        angle_type = "aggressive"
    else:
        angle_type = "passive"

    raw_basis = _norm(round_data.get("positionBasis") or ctx.get("positionBasis"))
    setup_pos = round_data.get("setupPos")
    has_setup_pos = (
        isinstance(setup_pos, dict)
        and isinstance(setup_pos.get("x"), (int, float))
        and not isinstance(setup_pos.get("x"), bool)
        and isinstance(setup_pos.get("y"), (int, float))
        and not isinstance(setup_pos.get("y"), bool)
    )
    if raw_basis in ("setup_and_contact", "ability_and_contact", "first_contact"):
        position_basis = raw_basis
    elif has_setup_pos:
        position_basis = "setup_and_contact"
    else:
        position_basis = ""
    is_first_contact_only = position_basis == "first_contact"
    verified_post_plant = (
        is_post_plant_or_retake
        and zone_depth == "deep"
        and round_data.get("spikePlanted") is True
        and timing_bucket == "late"
    )

    if angle_type == "off_angle":
        confidence = (
            "high"
            if (is_pocket_candidate and bool(mobility_escape))
            or (geometry_open_off_angle and bool(mobility_escape))
            or (wall_clearance is not None and wall_clearance > off_angle_threshold + 0.8)
            else "medium"
        )
    elif angle_type == "aggressive":
        confidence = "high" if (zone_depth == "forward" and timing_bucket == "early") else "medium"
    else:
        confidence = (
            "high"
            if (timing_bucket == "late" or (zone_depth == "deep" and timing_bucket != "early"))
            else "medium"
        )

    if is_first_contact_only:
        confidence = "high" if verified_post_plant else "medium"
    elif position_basis == "setup_and_contact":
        confidence = "high"

    suffix = f" ({time_tag})" if time_tag else ""
    if is_first_contact_only:
        if angle_type == "off_angle":
            if mobility_escape:
                reason = f"Exposed non-default cross-angle in {hold_zone}{suffix} with {mobility_escape} escape · inferred from first-contact position"
            else:
                reason = f"Exposed cross-angle in open floor at {hold_zone}{suffix} · inferred from first-contact position"
        elif angle_type == "aggressive":
            if timing_bucket == "early":
                reason = f"Early forward contact{suffix} in {hold_zone} · inferred from first-contact position"
            else:
                reason = f"Proactive forward contact{suffix} in {hold_zone} · inferred from first-contact position"
        elif is_post_plant_or_retake:
            reason = f"Post-plant contact{suffix} at {hold_zone} · inferred from first-contact position"
        elif timing_bucket == "late" or phase == "late_preplant":
            reason = f"Late pre-plant contact{suffix} at {hold_zone} · inferred from first-contact position"
        else:
            reason = f"Anchored contact{suffix} at {hold_zone} · inferred from first-contact position"
    elif angle_type == "off_angle":
        if mobility_escape:
            reason = f"Exposed non-default cross-angle in {hold_zone}{suffix} with {mobility_escape} escape"
        else:
            reason = f"Exposed cross-angle in open floor at {hold_zone}{suffix}"
    elif angle_type == "aggressive":
        if timing_bucket == "early":
            reason = f"Early forward push{suffix} contesting {hold_zone}"
        else:
            reason = f"Proactive forward hold{suffix} contesting {hold_zone}"
    elif is_post_plant_or_retake:
        reason = f"Post-plant pixel hold{suffix} anchoring {hold_zone}"
    elif timing_bucket == "late" or phase == "late_preplant":
        reason = f"Late pre-plant pixel hold{suffix} anchoring {hold_zone}"
    elif SITE_BOX_RE.search(hold_zone):
        reason = f"Anchored site hold{suffix} at {hold_zone}"
    else:
        reason = f"Anchored pixel hold{suffix} at {hold_zone}"

    return {
        "angleType": angle_type,
        "label": ANGLE_LABELS[angle_type],
        "confidence": confidence,
        "reason": reason,
        "signals": {
            "zoneDepth": zone_depth,
            "timingBucket": timing_bucket,
            "isOffAxisOrExposed": is_off_axis_or_exposed,
        },
    }


def build_round_angle_classification(
    round_data: dict[str, Any], context: dict[str, Any] | None = None
) -> dict[str, Any]:
    """Return the serialized `angleClassification` object attached to each round."""
    result = classify_angle_aggression(round_data, context)
    return {
        "angleType": result["angleType"],
        "angleLabel": result["label"],
        "angleReason": result["reason"],
        "angleConfidence": result["confidence"],
        "signals": result["signals"],
    }
