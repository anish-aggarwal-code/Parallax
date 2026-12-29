#!/usr/bin/env python3
"""Export strictly license-safe aggregate VCT scouting results (no raw telemetry or per-round coordinates)."""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
from pathlib import Path
from typing import Any

PARSER_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = PARSER_DIR.parent
if str(PARSER_DIR) not in sys.path:
    sys.path.insert(0, str(PARSER_DIR))

from angle_classifier import classify_angle_aggression  # noqa: E402
from parse_grid import _canonical_agent, normalize_sniper_weapon, parse_match  # noqa: E402


def normalize_agent_name(value: Any) -> str:
    canon = _canonical_agent(value)
    return canon or ""

SMALL_SAMPLE_SIZE = 4
DUEL_OUTCOMES = {"kill", "death", "trade"}
OP_DEATH_OUTCOMES = {"death", "trade"}
HERO_DROP_ELIGIBLE_WEAPONS = {"operator", "outlaw"}

WEAPON_ORDER = ("operator", "outlaw", "marshal", "tour_de_force")
WEAPON_LABELS = {
    "operator": "Operator",
    "outlaw": "Outlaw",
    "marshal": "Marshal",
    "tour_de_force": "Tour de Force",
}

ECONOMY_TIER_ORDER = ("full_buy", "force", "bonus", "eco")
ECONOMY_TIER_LABELS = {
    "full_buy": "Full Buy",
    "force": "Force",
    "bonus": "Bonus",
    "eco": "Eco",
}

ANGLE_ORDER = ("aggressive", "passive", "off_angle")
ANGLE_LABELS = {
    "aggressive": "Aggressive",
    "passive": "Passive",
    "off_angle": "Off-angle",
}

TIMING_BUCKETS = (
    ("early_0_20", "Opening (0–20s)", "0–20s"),
    ("mid_20_40", "Mid-Round (20–40s)", "20–40s"),
    ("late_40_plus", "Late Pre-Plant (40s+)", "40s+"),
    ("post_plant", "Post-Plant", "Post-Plant"),
)

# Synced cleanly with web/src/utils/chokeAnchors.js for verified choke labeling
CURATED_CHOKE_ANCHORS: dict[str, list[dict[str, Any]]] = {
    "pearl": [
        {"id": "pearl_a_main_entrance", "name": "A Main Entrance", "x": 81.4, "y": 40.5, "validUtility": ["smoke", "flash", "molly"], "lanes": ["a main", "a site", "a link"]},
        {"id": "pearl_a_art_archway", "name": "A Art Archway", "x": 73.35, "y": 54.5, "validUtility": ["smoke", "flash", "molly"], "lanes": ["a art", "a link", "a restaurant"]},
        {"id": "pearl_a_secret_dugout", "name": "A Secret / Dugout", "x": 87.5, "y": 29.0, "validUtility": ["smoke", "flash", "molly"], "lanes": ["a secret", "a dugout", "a site"]},
        {"id": "pearl_mid_doors", "name": "Mid Doors", "x": 52.7, "y": 56.25, "validUtility": ["smoke", "flash", "molly"], "lanes": ["mid doors", "mid top"]},
        {"id": "pearl_mid_plaza_connector", "name": "Mid Plaza Connector", "x": 48.0, "y": 62.95, "validUtility": ["smoke", "flash", "molly"], "lanes": ["mid plaza", "mid connector", "mid doors"]},
        {"id": "pearl_b_main_choke", "name": "B Main Choke", "x": 12.25, "y": 60.0, "validUtility": ["smoke", "flash", "molly"], "lanes": ["b main", "b ramp"]},
        {"id": "pearl_b_link_archway", "name": "B Link Archway", "x": 34.5, "y": 50.8, "validUtility": ["smoke", "flash", "molly"], "lanes": ["b link", "b site", "mid"]},
        {"id": "pearl_b_screen_flush", "name": "B Screen Flush", "x": 10.2, "y": 48.8, "validUtility": ["smoke", "flash", "molly"], "lanes": ["b screen", "b main", "b site"]},
    ],
    "ascent": [
        {"id": "ascent_a_main_arch", "name": "A Main Arch", "x": 48.1, "y": 17.5, "validUtility": ["smoke", "flash", "molly"], "lanes": ["a main", "a wine", "a site"]},
        {"id": "ascent_a_tree_door", "name": "A Tree Door", "x": 39.8, "y": 28.0, "validUtility": ["smoke", "flash", "molly"], "lanes": ["a tree", "a garden", "a main"]},
        {"id": "ascent_a_heaven", "name": "A Heaven", "x": 24.35, "y": 29.1, "validUtility": ["smoke", "flash", "molly"], "lanes": ["a heaven", "a window", "a rafters"]},
        {"id": "ascent_mid_top_catwalk", "name": "Mid Top / Catwalk", "x": 51.8, "y": 44.0, "validUtility": ["smoke", "flash", "molly"], "lanes": ["mid catwalk", "mid top", "mid courtyard"]},
        {"id": "ascent_mid_market_door", "name": "Mid Market Door", "x": 34.2, "y": 49.6, "validUtility": ["smoke", "flash", "molly"], "lanes": ["mid market", "mid bottom"]},
        {"id": "ascent_b_main_choke", "name": "B Main Choke", "x": 37.5, "y": 65.4, "validUtility": ["smoke", "flash", "molly"], "lanes": ["b main", "b lobby", "b site"]},
        {"id": "ascent_b_lane_entrance", "name": "B Lane Entrance", "x": 26.5, "y": 79.5, "validUtility": ["smoke", "flash", "molly"], "lanes": ["b boat house", "b site", "b lane"]},
    ],
}

AGENT_UTILITY_CAPABILITIES: dict[str, dict[str, dict[str, Any]]] = {
    "dome_smoke": {
        "Omen": {"ability": "Dark Cover", "utilityType": "smoke"},
        "Astra": {"ability": "Nebula", "utilityType": "smoke"},
        "Brimstone": {"ability": "Sky Smoke", "utilityType": "smoke"},
        "Clove": {"ability": "Ruse", "utilityType": "smoke"},
    },
    "wall_smoke": {
        "Viper": {"ability": "Toxic Screen", "utilityType": "smoke"},
        "Harbor": {"ability": "High Tide", "utilityType": "smoke"},
    },
    "flash": {
        "KAY/O": {"ability": "FLASH/drive", "utilityType": "flash"},
        "Breach": {"ability": "Flashpoint", "utilityType": "flash"},
        "Skye": {"ability": "Guiding Light", "utilityType": "flash"},
        "Yoru": {"ability": "Blindside", "utilityType": "flash"},
        "Phoenix": {"ability": "Curveball", "utilityType": "flash"},
        "Gekko": {"ability": "Dizzy", "utilityType": "flash"},
        "Omen": {"ability": "Paranoia", "utilityType": "flash"},
        "Reyna": {"ability": "Leer", "utilityType": "flash"},
        "Vyse": {"ability": "Arc Rose", "utilityType": "flash"},
    },
    "recon_clear": {
        "Sova": {"ability": "Owl Drone", "utilityType": "recon"},
        "Fade": {"ability": "Prowler", "utilityType": "recon"},
        "Skye": {"ability": "Trailblazer", "utilityType": "recon"},
        "Gekko": {"ability": "Dizzy", "utilityType": "recon"},
        "KAY/O": {"ability": "ZERO/point", "utilityType": "recon"},
    },
    "flush_molly": {
        "Killjoy": {"ability": "Nanoswarm", "utilityType": "molly"},
        "Brimstone": {"ability": "Incendiary", "utilityType": "molly"},
        "Viper": {"ability": "Snake Bite", "utilityType": "molly"},
        "KAY/O": {"ability": "FRAG/ment", "utilityType": "molly"},
        "Gekko": {"ability": "Mosh Pit", "utilityType": "molly"},
        "Raze": {"ability": "Paint Shells", "utilityType": "molly"},
        "Breach": {"ability": "Aftershock", "utilityType": "molly"},
        "Tejo": {"ability": "Guided Salvo", "utilityType": "molly"},
        "Phoenix": {"ability": "Hot Hands", "utilityType": "molly"},
    },
}

ROLE_REQUIREMENT_NOTES = {
    "smoke": ("dome smoker", "Requires Controller dome smoke"),
    "flash": ("flash initiator", "Requires flash utility to swing safely"),
    "recon": ("recon initiator", "Requires Initiator recon clear"),
    "molly": ("flush molly", "Requires flush molly or Initiator displacement"),
}


def _norm(val: Any) -> str:
    return val.strip().lower() if isinstance(val, str) else ""


def _pluralize(count: int, noun: str) -> str:
    return noun if count == 1 else f"{noun}s"


def _format_sample(count: int, total: int, noun: str) -> str:
    return f"{count} of {total} {_pluralize(total, noun)}"


def _format_list(items: list[str]) -> str:
    clean = [item for item in items if item]
    if not clean:
        return ""
    if len(clean) == 1:
        return clean[0]
    if len(clean) == 2:
        return f"{clean[0]} & {clean[1]}"
    return f"{', '.join(clean[:-1])}, & {clean[-1]}"


def _format_clock(sec: Any) -> str | None:
    if isinstance(sec, bool) or not isinstance(sec, (int, float)) or not math.isfinite(sec) or sec < 0:
        return None
    whole = int(round(sec))
    return f"{whole // 60}:{whole % 60:02d}"


def _js_round(value: float) -> int:
    """Match JavaScript Math.round() for non-negative half-up integers."""
    return int(math.floor(value + 0.5))


def _allocate_rounded_percentages(counts: list[int], total: int) -> list[int]:
    if total <= 0:
        return [0 for _ in counts]
    raw = [(c * 100.0) / total for c in counts]
    floored = [int(math.floor(v)) for v in raw]
    remainder = 100 - sum(floored)
    if remainder > 0:
        order = sorted(
            range(len(counts)),
            key=lambda idx: (-(raw[idx] - floored[idx]), -counts[idx], idx),
        )
        for i in range(remainder):
            floored[order[i]] += 1
    return floored


def _clean_team_name(raw_name: Any) -> str:
    if not isinstance(raw_name, str) or not raw_name.strip():
        return "MIBR"
    # Strip trailing GRID seed tags like "MIBR (1)"
    return re.sub(r"\s*\(\d+\)\s*$", "", raw_name).strip() or raw_name.strip()


def _load_floor_geometry() -> dict[str, Any]:
    geo_path = PROJECT_ROOT / "web" / "src" / "data" / "mapFloorGeometry.js"
    if not geo_path.exists():
        return {}
    text = geo_path.read_text(encoding="utf-8")
    marker = "export const MAP_FLOOR_GEOMETRY = "
    idx = text.find(marker)
    if idx < 0:
        return {}
    data, _ = json.JSONDecoder().raw_decode(text, idx + len(marker))
    return data if isinstance(data, dict) else {}


def _parse_wall_segments_svg(clip_path_d: Any) -> list[tuple[float, float, float, float]]:
    if not isinstance(clip_path_d, str) or not clip_path_d:
        return []
    segs: list[tuple[float, float, float, float]] = []
    for sub in re.split(r"[Zz]", clip_path_d):
        s = sub.strip()
        if not s:
            continue
        cleaned = re.sub(r"^[Mm]\s*", "", s)
        pts: list[tuple[float, float]] = []
        for pair in re.split(r"\s*[Ll]\s*", cleaned):
            parts = pair.strip().split(",")
            if len(parts) != 2:
                continue
            try:
                pts.append((float(parts[0]), float(parts[1])))
            except ValueError:
                continue
        for idx, (x1, y1) in enumerate(pts):
            x2, y2 = pts[(idx + 1) % len(pts)]
            if x1 != x2 or y1 != y2:
                segs.append((x1, y1, x2, y2))
    return segs


def _raycast_to_first_wall_svg(
    ox: float, oy: float, ex: float, ey: float, segments: list[tuple[float, float, float, float]]
) -> tuple[float, float]:
    dx = ex - ox
    dy = ey - oy
    length = math.hypot(dx, dy)
    if not segments or length < 1.0:
        return (ex, ey)
    ux = dx / length
    uy = dy / length
    min_dist = length
    for x1, y1, x2, y2 in segments:
        sx = x2 - x1
        sy = y2 - y1
        denom = ux * sy - uy * sx
        if abs(denom) < 1e-6:
            continue
        qpx = x1 - ox
        qpy = y1 - oy
        t = (qpx * sy - qpy * sx) / denom
        u = (qpx * uy - qpy * ux) / denom
        if 2.5 < t < min_dist and 0.0 <= u <= 1.0:
            min_dist = t
    stop_dist = max(2.5, min_dist - 0.5) if min_dist < length - 0.5 else length
    return (ox + ux * stop_dist, oy + uy * stop_dist)


def _dist_point_to_segment_svg(
    px: float, py: float, x1: float, y1: float, x2: float, y2: float
) -> tuple[float, float, float]:
    vx = x2 - x1
    vy = y2 - y1
    len_sq = vx * vx + vy * vy
    if len_sq < 1e-6:
        return (math.hypot(px - x1, py - y1), 0.0, 0.0)
    raw_t = ((px - x1) * vx + (py - y1) * vy) / len_sq
    t = max(0.0, min(1.0, raw_t))
    return (math.hypot(px - (x1 + vx * t), py - (y1 + vy * t)), t, raw_t)


def _find_verified_choke_anchor(
    map_name: str,
    start: dict[str, Any] | None,
    end: dict[str, Any] | None,
    hold_zone: str,
    utility_type: str,
    wall_segments: list[tuple[float, float, float, float]],
) -> dict[str, Any]:
    anchors = CURATED_CHOKE_ANCHORS.get(_norm(map_name), [])
    if not anchors or not isinstance(start, dict) or not isinstance(end, dict):
        return {"placementBasis": "directional_cue", "anchorName": None}
    try:
        sx, sy = float(start["x"]) * 10.0, float(start["y"]) * 10.0
        ex, ey = float(end["x"]) * 10.0, float(end["y"]) * 10.0
    except (KeyError, TypeError, ValueError):
        return {"placementBasis": "directional_cue", "anchorName": None}

    clipped_x, clipped_y = _raycast_to_first_wall_svg(sx, sy, ex, ey, wall_segments)
    req_util = _norm(utility_type) or "smoke"
    norm_zone = _norm(hold_zone)

    candidates = []
    for anchor in anchors:
        allowed = req_util in anchor["validUtility"] or (
            req_util == "recon" and "flash" in anchor["validUtility"]
        )
        if not allowed:
            continue
        ax, ay = anchor["x"] * 10.0, anchor["y"] * 10.0
        if math.hypot(ax - sx, ay - sy) < 24.0:
            continue
        seg_dist, t, raw_t = _dist_point_to_segment_svg(ax, ay, sx, sy, clipped_x, clipped_y)
        if raw_t < 0.05 or raw_t > 1.15 or seg_dist > 42.0:
            continue
        matches_lane = bool(norm_zone) and any(lane in norm_zone for lane in anchor["lanes"])
        score = seg_dist + (-12.0 if matches_lane else 0.0) + abs(t - 0.5) * 10.0
        candidates.append((score, seg_dist, anchor))

    if not candidates:
        return {"placementBasis": "directional_cue", "anchorName": None}

    candidates.sort(key=lambda row: (row[0], row[1]))
    best = candidates[0][2]
    return {"placementBasis": "verified_choke", "anchorName": best["name"]}


def _resolve_executable_counter(preferred_type: str, counter_agents: list[str]) -> dict[str, Any]:
    target = preferred_type if preferred_type in {"smoke", "flash", "recon", "molly"} else "smoke"
    missing_label, role_note = ROLE_REQUIREMENT_NOTES.get(
        target, ("dome smoker", "Requires Controller dome smoke")
    )
    roster = []
    seen = set()
    for a in counter_agents:
        canon = normalize_agent_name(a)
        if canon and canon not in seen:
            seen.add(canon)
            roster.append(canon)

    if not roster:
        return {
            "status": "role_requirement",
            "recommendedType": target,
            "agent": None,
            "ability": None,
            "roleNeeded": role_note,
            "note": f"{role_note} (opposing match comp not available)",
        }

    def pick(bucket: str) -> dict[str, Any] | None:
        table = AGENT_UTILITY_CAPABILITIES.get(bucket, {})
        for agent in roster:
            if agent in table:
                entry = table[agent]
                return {"agent": agent, "ability": entry["ability"], "utilityType": entry["utilityType"]}
        return None

    direct_order = {
        "smoke": ["dome_smoke", "wall_smoke"],
        "flash": ["flash"],
        "recon": ["recon_clear"],
        "molly": ["flush_molly"],
    }.get(target, ["dome_smoke"])

    for bucket in direct_order:
        hit = pick(bucket)
        if hit:
            return {
                "status": "executable",
                "recommendedType": hit["utilityType"],
                "agent": hit["agent"],
                "ability": hit["ability"],
                "roleNeeded": None,
                "note": f"Executable via {hit['agent']} ({hit['ability']})",
            }

    fallback_order = {
        "smoke": ["flash", "recon_clear", "flush_molly"],
        "molly": ["recon_clear", "flash", "dome_smoke", "wall_smoke"],
        "flash": ["recon_clear", "dome_smoke", "wall_smoke", "flush_molly"],
        "recon": ["flash", "dome_smoke", "wall_smoke", "flush_molly"],
    }.get(target, ["flash", "recon_clear", "dome_smoke"])

    for bucket in fallback_order:
        hit = pick(bucket)
        if hit:
            return {
                "status": "adapted",
                "recommendedType": hit["utilityType"],
                "agent": hit["agent"],
                "ability": hit["ability"],
                "roleNeeded": role_note,
                "note": f"Adapted to {hit['agent']} ({hit['ability']}) — no {missing_label} in match comp",
            }

    return {
        "status": "role_requirement",
        "recommendedType": "trade_swing",
        "agent": None,
        "ability": None,
        "roleNeeded": role_note,
        "note": role_note,
    }


def _round_timing_and_phase(round_row: dict[str, Any]) -> tuple[str | None, str]:
    t = round_row.get("timeSec")
    contact_time = float(t) if isinstance(t, (int, float)) and not isinstance(t, bool) and math.isfinite(t) and t >= 0 else None
    timing_window = None
    if contact_time is not None:
        if contact_time <= 20:
            timing_window = "0_20"
        elif contact_time <= 40:
            timing_window = "20_40"
        else:
            timing_window = "40_plus"

    has_spike_bool = isinstance(round_row.get("spikePlanted"), bool)
    raw_plant = round_row.get("plantTimeSec")
    plant_time = (
        float(raw_plant)
        if isinstance(raw_plant, (int, float)) and not isinstance(raw_plant, bool) and math.isfinite(raw_plant) and raw_plant >= 0
        else None
    )
    if has_spike_bool and not round_row["spikePlanted"]:
        plant_time = None
    spike_planted = (
        round_row["spikePlanted"]
        if has_spike_bool
        else (plant_time is not None or round_row.get("isPostPlant") is True)
    )
    if (
        (spike_planted and plant_time is not None and contact_time is not None and contact_time >= plant_time)
        or (round_row.get("isPostPlant") is True and (not has_spike_bool or round_row.get("spikePlanted") is True))
    ):
        phase = "post_plant"
    elif contact_time is not None:
        phase = "opening" if contact_time <= 20 else ("mid" if contact_time <= 40 else "late_preplant")
    else:
        raw_p = _norm(round_row.get("phase"))
        if raw_p in {"post_plant", "post-plant"}:
            phase = "post_plant" if spike_planted else "late_preplant"
        elif raw_p in {"late_preplant", "late-preplant", "late"}:
            phase = "late_preplant"
        elif raw_p in {"mid", "mid-round"}:
            phase = "mid"
        else:
            phase = "opening"
    return timing_window, phase


def _infer_round_weapon(round_row: dict[str, Any]) -> str:
    tok = normalize_sniper_weapon(round_row.get("sniperWeapon"))
    return tok if tok in WEAPON_ORDER else "operator"


def _infer_round_economy_tier(round_row: dict[str, Any]) -> str:
    raw = _norm(round_row.get("economyTier")).replace("-", "_").replace(" ", "_")
    aliases = {
        "eco": "eco",
        "save": "eco",
        "pistol": "eco",
        "force": "force",
        "force_buy": "force",
        "half_buy": "force",
        "bonus": "bonus",
        "full_buy": "full_buy",
        "full": "full_buy",
        "buy": "full_buy",
    }
    if raw in aliases:
        return aliases[raw]
    weapon = _infer_round_weapon(round_row)
    if weapon == "outlaw":
        return "force"
    if weapon == "marshal":
        rn = round_row.get("roundNumber")
        return "eco" if rn in {1, 13} else "force"
    return "full_buy"


def _round_position_basis(round_row: dict[str, Any]) -> str:
    if isinstance(round_row.get("setupPos"), dict):
        raw_b = _norm(round_row.get("positionBasis"))
        return "ability_and_contact" if raw_b == "ability_and_contact" else "setup_and_contact"
    return "first_contact"


def _build_provenance_summary(rounds: list[dict[str, Any]]) -> dict[str, Any]:
    total = len(rounds)
    setup_verified = 0
    barrier_setup = 0
    ability_contact = 0
    first_contact_only = 0
    measured = 0
    for r in rounds:
        if r.get("holdDurationMeasured") is True:
            measured += 1
        basis = _round_position_basis(r)
        if basis in {"setup_and_contact", "ability_and_contact"}:
            setup_verified += 1
            if basis == "ability_and_contact":
                ability_contact += 1
            else:
                barrier_setup += 1
        else:
            first_contact_only += 1

    hold_duration_measured = total > 0 and measured == total
    if total == 0:
        mode = "first_contact_only"
        summary_text = "No sniper rounds matched this filter."
    elif setup_verified == 0:
        mode = "first_contact_only"
        summary_text = (
            "Positions reflect first-contact events (initial setup & hold duration not logged in event-only GRID feeds)."
        )
    elif setup_verified == total:
        mode = "setup_verified"
        summary_text = (
            f"Barrier-drop setup and first-contact coordinates recorded across all {total} rounds (continuous static hold duration not directly timed)."
        )
    else:
        mode = "mixed"
        summary_text = (
            f"{setup_verified} of {total} rounds include pre-contact setup coordinates; {first_contact_only} rely solely on first-contact combat events (static hold duration not directly measured)."
        )

    return {
        "mode": mode,
        "setupVerifiedCount": setup_verified,
        "barrierSetupCount": barrier_setup,
        "abilityAndContactCount": ability_contact,
        "firstContactOnlyCount": first_contact_only,
        "totalRounds": total,
        "holdDurationMeasured": hold_duration_measured,
        "summaryText": summary_text,
    }


def _resolve_counter_play_meta(
    round_row: dict[str, Any],
    map_name: str,
    counter_agents: list[str],
    sniper_map: dict[str, dict[str, Any]],
    wall_segments: list[tuple[float, float, float, float]],
) -> dict[str, Any]:
    existing = round_row.get("counterPlay") if isinstance(round_row.get("counterPlay"), dict) else {}
    weapon = _infer_round_weapon(round_row)
    is_hero_drop = (
        weapon in HERO_DROP_ELIGIBLE_WEAPONS
        and (isinstance(round_row.get("heroDrop"), dict) or _norm(round_row.get("economy")) in {"hero-drop", "hero drop"})
    )
    existing_strat = _norm(existing.get("strategyType"))
    drop = round_row.get("heroDrop") if isinstance(round_row.get("heroDrop"), dict) else {}
    sniper_name = (sniper_map.get(round_row.get("sniperId")) or {}).get("name") or "the sniper"
    target_area = round_row.get("targetArea") or "this angle"
    primary_zone = str(target_area).split("/")[0].strip() or str(target_area)
    t_sec = existing.get("utilityTimeSec") if isinstance(existing.get("utilityTimeSec"), (int, float)) else 8
    clock = _format_clock(t_sec) or "0:08"

    if is_hero_drop and (drop.get("dropperArea") or existing_strat == "exploit_weak_anchor"):
        callout = existing.get("callout", "").strip() or (
            f"Avoid {sniper_name}'s {target_area} {WEAPON_LABELS.get(weapon, 'Operator')}; "
            f"pressure {drop.get('dropperArea', 'the weak site')} against {drop.get('dropperName', 'their dropper')}'s "
            f"{drop.get('keptWeapon', 'a sidearm')}."
        )
        return {
            "priority": "macro_exploit",
            "placementBasis": "macro_exploit",
            "strategyType": "exploit_weak_anchor",
            "utilityType": existing.get("utilityType") or "smoke",
            "anchorName": None,
            "recommendedAgent": None,
            "recommendedAbility": None,
            "abilityStatus": None,
            "roleNeeded": None,
            "callout": callout,
        }

    pref = _norm(existing.get("utilityType")) or "smoke"
    if pref not in {"smoke", "flash", "recon", "molly"}:
        pref = "smoke"

    origin = round_row.get("contactPos") or round_row.get("position")
    choke = _find_verified_choke_anchor(
        map_name,
        origin,
        round_row.get("sightlineEnd"),
        str(target_area),
        pref,
        wall_segments,
    )

    if choke["placementBasis"] == "verified_choke":
        res = _resolve_executable_counter(pref, counter_agents)
        anchor_name = choke["anchorName"]
        if res["status"] == "executable":
            verb = {"smoke": "Flush", "flash": "Pop", "recon": "Lead with", "molly": "Drop"}.get(
                res["recommendedType"], "Deploy"
            )
            clause = (
                f"to cut off {sniper_name}'s {WEAPON_LABELS.get(weapon, 'Operator')} line"
                if res["recommendedType"] == "smoke"
                else f"to clear {sniper_name} off {primary_zone}"
            )
            callout = f"{verb} {res['agent']} {res['ability']} on {anchor_name} at {clock} {clause}."
        elif res["status"] == "adapted":
            verb = {"smoke": "Flush", "flash": "Pop", "recon": "Lead with", "molly": "Drop"}.get(
                res["recommendedType"], "Use"
            )
            callout = f"{verb} {res['agent']} {res['ability']} on {anchor_name} at {clock} ({res['note']})."
        else:
            callout = f"{res['note']} on {anchor_name} at {clock} to contest {sniper_name}'s {primary_zone} line."

        return {
            "priority": "verified_choke",
            "placementBasis": "verified_choke",
            "strategyType": "utility_deny",
            "utilityType": pref if res["recommendedType"] == "trade_swing" else res["recommendedType"],
            "anchorName": anchor_name,
            "recommendedAgent": res["agent"],
            "recommendedAbility": res["ability"],
            "abilityStatus": res["status"],
            "roleNeeded": res["roleNeeded"],
            "callout": callout,
        }

    disruption_pref = "recon" if pref == "smoke" else pref
    res = _resolve_executable_counter(disruption_pref, counter_agents)
    util_type = "flash" if res["recommendedType"] in {"trade_swing", "smoke"} else res["recommendedType"]
    if res["status"] in {"executable", "adapted"}:
        extra = f" ({res['note']})" if res["status"] == "adapted" else ""
        callout = f"No flush choke on {primary_zone} — clear with {res['agent']} {res['ability']} at {clock} and swing in pairs.{extra}"
    else:
        callout = f"No flush choke on {primary_zone} — {res['note']}; clear together and double-swing at {clock}."

    return {
        "priority": "directional_cue",
        "placementBasis": "directional_cue",
        "strategyType": "utility_deny",
        "utilityType": util_type,
        "anchorName": None,
        "recommendedAgent": res["agent"],
        "recommendedAbility": res["ability"],
        "abilityStatus": res["status"],
        "roleNeeded": res["roleNeeded"],
        "callout": callout,
    }


def _short_choke_label(anchor_name: str | None) -> str:
    if not anchor_name:
        return "choke"
    core = re.sub(r"\s+choke$", "", re.sub(r"\s+flush$", "", anchor_name.strip(), flags=re.I), flags=re.I).strip()
    return f"{core} choke"


def _summarize_escape(rounds: list[dict[str, Any]], sniper_map: dict[str, dict[str, Any]]) -> dict[str, Any]:
    total = len(rounds)
    mobility_rounds = []
    mob_types = set()
    for r in rounds:
        esc = r.get("escapeProfile") if isinstance(r.get("escapeProfile"), dict) else {}
        t = _norm(esc.get("type"))
        if not t:
            # Mirror inferEscapeProfile for legacy pre-parsed inputs lacking explicit escapeProfile
            agent = (sniper_map.get(r.get("sniperId")) or {}).get("agent", "")
            out = _norm(r.get("outcome"))
            if out == "death":
                t = "traded_death"
            elif agent == "Jett":
                t = "dash"
            elif agent == "Chamber":
                t = "teleport"
            else:
                t = "reposition"
        if t in {"dash", "teleport"}:
            mobility_rounds.append(r)
            mob_types.add(t)

    mob_count = len(mobility_rounds)
    mob_pct = _js_round((mob_count / total) * 100) if total > 0 else 0
    names = []
    seen = set()
    for r in mobility_rounds:
        s_name = (sniper_map.get(r.get("sniperId")) or {}).get("name") or r.get("sniperId")
        if s_name and s_name not in seen:
            seen.add(s_name)
            names.append(s_name)
    return {
        "total": total,
        "mobilityCount": mob_count,
        "mobilityPct": mob_pct,
        "mobilityTypes": sorted(mob_types),
        "mobilityNames": names,
    }


def _aggregate_side_stats(
    *,
    match_data: dict[str, Any],
    map_name: str,
    side: str,
    side_rounds: list[dict[str, Any]],
    total_side_rounds: int,
    tier_totals: dict[str, int] | None,
    counter_agents: list[str],
    sniper_map: dict[str, dict[str, Any]],
    wall_segments: list[tuple[float, float, float, float]],
) -> dict[str, Any]:
    ordered = sorted(
        side_rounds,
        key=lambda r: (int(r.get("roundNumber") or 0), str(r.get("sniperId") or "")),
    )
    total_rounds = len(ordered)
    op_noun = "sniper round" if len({r.get("roundNumber") for r in ordered}) == total_rounds else "sniper hold"
    unique_buy_rounds = len({r.get("roundNumber") for r in ordered if r.get("roundNumber") is not None})

    duel_rounds = [r for r in ordered if _norm(r.get("outcome")) in DUEL_OUTCOMES]
    duel_wins = sum(1 for r in ordered if _norm(r.get("outcome")) == "kill")
    duels_fought = len(duel_rounds)
    total_kills = sum(
        int(r["killsInRound"])
        for r in ordered
        if isinstance(r.get("killsInRound"), int) and not isinstance(r.get("killsInRound"), bool)
    )
    op_death_rounds = [r for r in ordered if _norm(r.get("outcome")) in OP_DEATH_OUTCOMES]
    op_deaths = len(op_death_rounds)
    op_death_losses = sum(1 for r in op_death_rounds if r.get("opponentWonRound") is True)

    buy_rate_pct = _js_round((unique_buy_rounds / total_side_rounds) * 100) if total_side_rounds > 0 else 0
    duel_win_pct = _js_round((duel_wins / duels_fought) * 100) if duels_fought > 0 else 0
    avg_kills = round(total_kills / total_rounds, 2) if total_rounds > 0 else 0
    if isinstance(avg_kills, float) and avg_kills.is_integer():
        avg_kills = int(avg_kills)
    death_loss_pct = _js_round((op_death_losses / op_deaths) * 100) if op_deaths > 0 else 0

    kpis = {
        "buyRate": {
            "pct": buy_rate_pct,
            "count": unique_buy_rounds,
            "total": total_side_rounds,
            "label": _format_sample(unique_buy_rounds, total_side_rounds, "round")
            if total_side_rounds > 0
            else "round total unavailable",
        },
        "duelWinRate": {
            "pct": duel_win_pct,
            "wins": duel_wins,
            "total": duels_fought,
            "label": _format_sample(duel_wins, duels_fought, "duel"),
        },
        "avgKills": {
            "value": avg_kills,
            "totalKills": total_kills,
            "totalRounds": total_rounds,
            "label": f"{total_kills} {_pluralize(total_kills, 'kill')} in {total_rounds} {_pluralize(total_rounds, op_noun)}",
        },
        "sniperDeathLoss": {
            "pct": death_loss_pct,
            "losses": op_death_losses,
            "deaths": op_deaths,
            "label": _format_sample(op_death_losses, op_deaths, "death"),
        },
    }

    # Sniper Arsenal breakdown
    sniper_arsenal = []
    for weapon in WEAPON_ORDER:
        sub = [r for r in ordered if _infer_round_weapon(r) == weapon]
        cnt = len(sub)
        w_duels = [r for r in sub if _norm(r.get("outcome")) in DUEL_OUTCOMES]
        w_wins = sum(1 for r in sub if _norm(r.get("outcome")) == "kill")
        w_kills = sum(
            int(r["killsInRound"])
            for r in sub
            if isinstance(r.get("killsInRound"), int) and not isinstance(r.get("killsInRound"), bool)
        )
        sniper_arsenal.append(
            {
                "weapon": weapon,
                "label": WEAPON_LABELS[weapon],
                "count": cnt,
                "sharePct": _js_round((cnt / total_rounds) * 100) if total_rounds > 0 else 0,
                "duelWins": w_wins,
                "duelsFought": len(w_duels),
                "duelWinPct": _js_round((w_wins / len(w_duels)) * 100) if w_duels else 0,
                "totalKills": w_kills,
                "avgKills": round(w_kills / cnt, 2) if cnt > 0 else 0,
            }
        )

    # Economy-Tier Buy Rates
    economy_tier_rates = []
    for tier in ECONOMY_TIER_ORDER:
        sub = [r for r in ordered if _infer_round_economy_tier(r) == tier]
        u_rds = len({r.get("roundNumber") for r in sub if r.get("roundNumber") is not None})
        t_total = int(tier_totals.get(tier, 0)) if isinstance(tier_totals, dict) and tier in tier_totals else None
        dom = []
        for w in WEAPON_ORDER:
            wc = sum(1 for r in sub if _infer_round_weapon(r) == w)
            if wc > 0:
                dom.append({"weapon": w, "label": WEAPON_LABELS[w], "count": wc})
        dom.sort(key=lambda item: -item["count"])
        economy_tier_rates.append(
            {
                "economyTier": tier,
                "label": ECONOMY_TIER_LABELS[tier],
                "count": len(sub),
                "uniqueRounds": u_rds,
                "totalTierRounds": t_total,
                "buyRatePct": _js_round((u_rds / t_total) * 100) if (t_total and t_total > 0) else None,
                "dominantWeapons": dom,
            }
        )

    # Hold Zone Distribution (no coordinates!)
    zone_counts: dict[str, list[dict[str, Any]]] = {}
    for r in ordered:
        area = r.get("targetArea")
        if isinstance(area, str) and area.strip():
            zone_counts.setdefault(area.strip(), []).append(r)
    hold_zone_dist = [
        {
            "area": area,
            "count": len(rs),
            "pct": _js_round((len(rs) / total_rounds) * 100) if total_rounds > 0 else 0,
        }
        for area, rs in sorted(zone_counts.items(), key=lambda kv: (-len(kv[1]), kv[0]))
    ]

    # Timing Breakdown (0–20s, 20–40s, 40s+ Pre-Plant, Post-Plant)
    timed_groups: dict[str, list[dict[str, Any]]] = {b[0]: [] for b in TIMING_BUCKETS}
    times_list: list[float] = []
    known_timing_rounds = 0
    for r in ordered:
        t_val = r.get("timeSec")
        if isinstance(t_val, (int, float)) and not isinstance(t_val, bool) and math.isfinite(t_val):
            times_list.append(float(t_val))
        tw, ph = _round_timing_and_phase(r)
        if ph == "post_plant":
            timed_groups["post_plant"].append(r)
            known_timing_rounds += 1
        elif tw == "0_20":
            timed_groups["early_0_20"].append(r)
            known_timing_rounds += 1
        elif tw == "20_40":
            timed_groups["mid_20_40"].append(r)
            known_timing_rounds += 1
        elif tw == "40_plus":
            timed_groups["late_40_plus"].append(r)
            known_timing_rounds += 1

    avg_contact = _js_round(sum(times_list) / len(times_list)) if times_list else None
    agg_profile = (
        None
        if avg_contact is None
        else ("Early Peeker" if avg_contact <= 20 else ("Mid-Round Hold" if avg_contact <= 40 else "Late Pre-Plant"))
    )
    timing_pcts = _allocate_rounded_percentages(
        [len(timed_groups[b[0]]) for b in TIMING_BUCKETS], known_timing_rounds
    )
    timing_windows = []
    for idx, (b_id, b_label, b_short) in enumerate(TIMING_BUCKETS):
        b_rounds = timed_groups[b_id]
        b_duels = [r for r in b_rounds if _norm(r.get("outcome")) in DUEL_OUTCOMES]
        b_wins = sum(1 for r in b_rounds if _norm(r.get("outcome")) == "kill")
        b_zones: dict[str, int] = {}
        for r in b_rounds:
            ar = r.get("targetArea")
            if isinstance(ar, str) and ar.strip():
                b_zones[ar.strip()] = b_zones.get(ar.strip(), 0) + 1
        top_zone = sorted(b_zones.items(), key=lambda kv: (-kv[1], kv[0]))[0][0] if b_zones else None
        timing_windows.append(
            {
                "id": b_id,
                "label": b_label,
                "shortLabel": b_short,
                "count": len(b_rounds),
                "pct": timing_pcts[idx],
                "duelWins": b_wins,
                "duelTotal": len(b_duels),
                "duelWinPct": _js_round((b_wins / len(b_duels)) * 100) if b_duels else 0,
                "topZone": top_zone,
            }
        )

    # Angle Breakdown
    angle_buckets: dict[str, list[dict[str, Any]]] = {a: [] for a in ANGLE_ORDER}
    for r in ordered:
        tw, ph = _round_timing_and_phase(r)
        enriched = {**r, "phase": ph, "timingWindow": tw}
        ang = classify_angle_aggression(enriched).get("angleType", "passive")
        if ang not in angle_buckets:
            ang = "passive"
        angle_buckets[ang].append(r)

    angle_pcts = _allocate_rounded_percentages(
        [len(angle_buckets[a]) for a in ANGLE_ORDER], total_rounds
    )
    angle_breakdown = []
    for idx, a_type in enumerate(ANGLE_ORDER):
        a_rounds = angle_buckets[a_type]
        a_duels = [r for r in a_rounds if _norm(r.get("outcome")) in DUEL_OUTCOMES]
        a_wins = sum(1 for r in a_rounds if _norm(r.get("outcome")) == "kill")
        angle_breakdown.append(
            {
                "type": a_type,
                "label": ANGLE_LABELS[a_type],
                "count": len(a_rounds),
                "pct": angle_pcts[idx] if total_rounds > 0 else 0,
                "duelWins": a_wins,
                "duelTotal": len(a_duels),
                "duelWinPct": _js_round((a_wins / len(a_duels)) * 100) if a_duels else 0,
            }
        )

    # Hero-Drop Summary (aggregate patterns only — NO raw coordinates)
    hd_rounds = [r for r in ordered if isinstance(r.get("heroDrop"), dict)]
    weak_sites: dict[str, int] = {}
    pattern_counts: dict[tuple[str, str, str], int] = {}
    dropper_names: dict[str, int] = {}
    for r in hd_rounds:
        d = r["heroDrop"]
        area = (d.get("dropperArea") or "Unknown site").strip()
        weak_sites[area] = weak_sites.get(area, 0) + 1
        dropped = (d.get("droppedWeapon") or "Operator").strip()
        kept = (d.get("keptWeapon") or "Sidearm").strip()
        role = (d.get("dropperAgent") or "Unknown").strip()
        d_name = (d.get("dropperName") or "Dropper").strip()
        pattern_counts[(dropped, kept, role)] = pattern_counts.get((dropped, kept, role), 0) + 1
        dropper_names[d_name] = dropper_names.get(d_name, 0) + 1

    top_weak_sites = [
        {"area": k, "count": v}
        for k, v in sorted(weak_sites.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
    downgrade_patterns = [
        {
            "droppedWeapon": k[0],
            "keptWeapon": k[1],
            "dropperAgent": k[2],
            "count": v,
        }
        for k, v in sorted(pattern_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
    hero_drop_summary = {
        "totalHeroDrops": len(hd_rounds),
        "totalSniperRounds": total_rounds,
        "heroDropRatePct": _js_round((len(hd_rounds) / total_rounds) * 100) if total_rounds > 0 else 0,
        "weakAnchorSites": top_weak_sites,
        "downgradePatterns": downgrade_patterns,
        "summaryText": (
            f"{len(hd_rounds)} of {total_rounds} {_pluralize(total_rounds, op_noun)} featured a Hero-Drop "
            f"(weak anchor: {top_weak_sites[0]['area']}, kept {downgrade_patterns[0]['keptWeapon']})"
            if hd_rounds
            else "No Hero-Drop weapon handoffs recorded on this side."
        ),
    }

    # Sniper Share
    sniper_counts: dict[str, int] = {}
    for r in ordered:
        sid = str(r.get("sniperId") or "")
        if sid:
            sniper_counts[sid] = sniper_counts.get(sid, 0) + 1
    sniper_share = [
        {
            "playerId": sid,
            "name": (sniper_map.get(sid) or {}).get("name") or sid,
            "agent": (sniper_map.get(sid) or {}).get("agent") or "Unknown",
            "count": cnt,
            "total": total_rounds,
            "sharePct": _js_round((cnt / total_rounds) * 100) if total_rounds > 0 else 0,
        }
        for sid, cnt in sorted(sniper_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]

    # Opening Duels Summary (mirrors getOpeningDuelSummary in matchAnalytics.js)
    opening_duel_rounds = [
        r
        for r in ordered
        if _round_timing_and_phase(r)[1] == "opening" and _norm(r.get("outcome")) in DUEL_OUTCOMES
    ]
    open_wins = sum(1 for r in opening_duel_rounds if _norm(r.get("outcome")) == "kill")
    open_total = len(opening_duel_rounds)
    opening_duels_summary = {
        "wins": open_wins,
        "lossesOrTraded": open_total - open_wins,
        "total": open_total,
        "winPct": _js_round((open_wins / open_total) * 100) if open_total > 0 else None,
    }

    # Counter-Play Meta + Aggregated Top Calls (zero coordinates)
    resolved_cps = [
        (
            r,
            _resolve_counter_play_meta(
                r,
                map_name,
                counter_agents,
                sniper_map,
                wall_segments,
            ),
        )
        for r in ordered
    ]

    cp_groups: dict[tuple[str, str], dict[str, Any]] = {}
    for _, cp in resolved_cps:
        key = (cp["strategyType"], re.sub(r"\s+", " ", cp["callout"].lower()))
        if key not in cp_groups:
            cp_groups[key] = {**cp, "count": 0}
        cp_groups[key]["count"] += 1

    rank_pri = {"macro_exploit": 0, "verified_choke": 1, "directional_cue": 2}
    top_counter_play_calls = [
        {
            **g,
            "pct": _js_round((g["count"] / total_rounds) * 100) if total_rounds > 0 else 0,
        }
        for g in sorted(
            cp_groups.values(),
            key=lambda item: (rank_pri.get(item["priority"], 2), -item["count"], item["callout"]),
        )
    ]

    # Coaching Takeaways (mirroring web/src/utils/generateTakeaways.js priority & copy)
    takeaways: list[dict[str, Any]] = []
    if total_rounds > 0:
        if hd_rounds:
            top_anchor = top_weak_sites[0]["area"]
            top_anchor_cnt = top_weak_sites[0]["count"]
            matching_hd = [r for r in hd_rounds if (r["heroDrop"].get("dropperArea") or "Unknown site").strip() == top_anchor]
            droppers = sorted({(r["heroDrop"].get("dropperName") or "their dropper").strip() for r in matching_hd})
            dropped_ws = sorted({(r["heroDrop"].get("droppedWeapon") or "Operator").strip() for r in matching_hd})
            kept_ws = sorted({(r["heroDrop"].get("keptWeapon") or "a sidearm").strip() for r in matching_hd})
            drop_sample = _format_sample(top_anchor_cnt, len(hd_rounds), "Hero-Drop")
            takeaways.append(
                {
                    "id": "weak-anchor",
                    "category": "WEAK ANCHOR",
                    "accentColor": "#EAB308",
                    "evidenceLabel": drop_sample,
                    "text": (
                        f"Highest-confidence call — exploit {top_anchor} on Hero-Drop rounds: "
                        f"{' / '.join(droppers)} drops {' / '.join(dropped_ws)} and anchors with {' / '.join(kept_ws)} in {drop_sample}."
                    ),
                }
            )

        if hold_zone_dist:
            top_cnt = hold_zone_dist[0]["count"]
            tied = [h for h in hold_zone_dist if h["count"] == top_cnt]
            primary_holds = tied[:2] if len(tied) > 1 else [hold_zone_dist[0]]
            primary_areas = {h["area"] for h in primary_holds}
            primary_text = (
                primary_holds[0]["area"]
                if len(primary_holds) == 1
                else f"{primary_holds[0]['area']} & {primary_holds[1]['area']}"
            )
            primary_rounds = [r for r in ordered if (r.get("targetArea") or "").strip() in primary_areas]
            primary_times = [
                float(r["timeSec"])
                for r in primary_rounds
                if isinstance(r.get("timeSec"), (int, float)) and not isinstance(r.get("timeSec"), bool)
            ]
            avg_p = _js_round(sum(primary_times) / len(primary_times)) if primary_times else avg_contact
            clock = _format_clock(avg_p)
            pace = (
                None
                if avg_p is None
                else ("early" if avg_p <= 20 else ("mid-round" if avg_p <= 40 else "late"))
            )
            pace_phrase = f" {pace} (avg {clock})" if pace and clock else (f" (avg {clock})" if clock else "")
            held_cnt = hold_zone_dist[0]["count"] if len(primary_holds) == 1 else len(primary_rounds)
            sample_str = _format_sample(held_cnt, total_rounds, op_noun)

            def _pick_choke_tool(subset_pairs: list[tuple[dict[str, Any], dict[str, Any]]]) -> dict[str, Any] | None:
                choke_cands = [
                    cp
                    for _, cp in subset_pairs
                    if cp["placementBasis"] == "verified_choke" and cp.get("anchorName")
                ]
                if not choke_cands:
                    return None
                status_rank = {"executable": 3, "adapted": 2, "role_requirement": 1}
                choke_cands.sort(
                    key=lambda c: (-status_rank.get(c.get("abilityStatus") or "", 1), c["anchorName"])
                )
                return choke_cands[0]

            primary_pairs = [(r, cp) for r, cp in resolved_cps if r in primary_rounds]
            best_cp = _pick_choke_tool(primary_pairs) or _pick_choke_tool(resolved_cps)
            if best_cp:
                choke_lbl = _short_choke_label(best_cp["anchorName"])
                if best_cp.get("recommendedAgent") and best_cp.get("recommendedAbility"):
                    t_text = (
                        f"Default {best_cp['recommendedAgent']} {best_cp['recommendedAbility']} to {choke_lbl}"
                        f"{pace_phrase} — {primary_text} contested in {sample_str}."
                    )
                else:
                    t_text = (
                        f"Prepare {best_cp.get('roleNeeded') or 'Controller utility'} at {choke_lbl} "
                        f"against {primary_text}{pace_phrase} — contested in {sample_str}."
                    )
            else:
                dir_cands = [cp for _, cp in primary_pairs if cp["placementBasis"] == "directional_cue"]
                if dir_cands and dir_cands[0].get("recommendedAgent") and dir_cands[0].get("recommendedAbility"):
                    t_text = (
                        f"Clear {primary_text}{pace_phrase} with directional "
                        f"{dir_cands[0]['recommendedAgent']} {dir_cands[0]['recommendedAbility']} + paired swing "
                        f"(no flush choke) — contested in {sample_str}."
                    )
                else:
                    t_text = (
                        f"Contest {primary_text}{pace_phrase} with directional disruption + paired swing "
                        f"(no flush choke) — contested in {sample_str}."
                    )
            takeaways.append(
                {
                    "id": "primary-hold",
                    "category": "PRIMARY HOLD",
                    "accentColor": "#5EEAD4",
                    "evidenceLabel": sample_str,
                    "text": t_text,
                }
            )

        if known_timing_rounds > 0:
            early = timing_windows[0]
            mid = timing_windows[1]
            late_pre = timing_windows[2]
            post_pl = timing_windows[3]
            if early["count"] > mid["count"] and early["count"] > 0:
                t_text = (
                    f"Front-loaded 0–20s pressure — {early['pct']}% ({_format_sample(early['count'], known_timing_rounds, op_noun)}) "
                    f"happen in 0–20s"
                    + (f" around {early['topZone']}" if early["topZone"] else "")
                    + (
                        f" vs {mid['pct']}% ({_format_sample(mid['count'], known_timing_rounds, op_noun)}) in 20–40s"
                        if mid["count"] > 0
                        else " with 0 in 20–40s"
                    )
                    + "; invest opening utility immediately at barrier drop."
                )
            elif mid["count"] > early["count"] and mid["count"] > 0:
                t_text = (
                    f"Delayed 20–40s tendency — {mid['pct']}% ({_format_sample(mid['count'], known_timing_rounds, op_noun)}) "
                    f"occur in 20–40s"
                    + (f" around {mid['topZone']}" if mid["topZone"] else "")
                    + f" vs {early['pct']}% ({_format_sample(early['count'], known_timing_rounds, op_noun)}) in 0–20s"
                    + "; hold secondary recon and flash past 0:20 instead of burning utility at barrier drop."
                )
            elif early["count"] > 0 and early["count"] == mid["count"]:
                t_text = (
                    f"Balanced 0–20s vs 20–40s tempo — {early['pct']}% ({early['count']} of {known_timing_rounds}) "
                    f"hit in 0–20s"
                    + (f" ({early['topZone']})" if early["topZone"] else "")
                    + f" and {mid['pct']}% ({mid['count']} of {known_timing_rounds}) in 20–40s"
                    + (f" ({mid['topZone']})" if mid["topZone"] else "")
                    + "; layer barrier-drop smoke with a 0:20+ mid-round re-clear."
                )
            else:
                parts = []
                if late_pre["count"] > 0:
                    parts.append(f"{late_pre['pct']}% ({late_pre['count']} of {known_timing_rounds}) in 40s+ Pre-Plant")
                if post_pl["count"] > 0:
                    parts.append(f"{post_pl['pct']}% ({post_pl['count']} of {known_timing_rounds}) Post-Plant")
                t_text = (
                    f"Late-round contact profile — {' · '.join(parts)} with 0 contacts in 0–20s or 20–40s; "
                    f"keep late-round utility available for site hits and retake stalls."
                )
            takeaways.append(
                {
                    "id": "timing-split",
                    "category": "TIMING SPLIT",
                    "accentColor": "#38BDF8",
                    "evidenceLabel": f"0–20s: {early['count']} vs 20–40s: {mid['count']}",
                    "text": t_text,
                }
            )

        esc_info = _summarize_escape(ordered, sniper_map)
        has_clear_mob = esc_info["total"] > 0 and esc_info["mobilityCount"] > 0 and esc_info["mobilityPct"] >= 50
        mob_verb = (
            "Dash/TP"
            if len(esc_info["mobilityTypes"]) >= 2
            else ("Tailwind Dash" if "dash" in esc_info["mobilityTypes"] else "Rendezvous TP")
        )
        mob_who = "/".join(esc_info["mobilityNames"]) if esc_info["mobilityNames"] else "their sniper"
        if open_total > 0:
            open_pct = opening_duels_summary["winPct"]
            duel_sample = _format_sample(open_wins, open_total, "opening duel")
            base_text = (
                f"Avoid dry 1v1 peeks — their snipers won {duel_sample} ({open_pct}%); force utility or double-swing trades."
                if open_pct >= 60
                else f"Pressure early sniper angles — their snipers only converted {duel_sample} ({open_pct}%)."
            )
            if has_clear_mob:
                base_text += (
                    f" Respect post-shot mobility — {mob_who} escaped via {mob_verb} in "
                    f"{esc_info['mobilityCount']} of {esc_info['total']} exits; pair flash with an immediate trade swing rather than dry baiting."
                )
            takeaways.append(
                {
                    "id": "opening-duels",
                    "category": "OPENING DUELS",
                    "accentColor": "#5EEAD4",
                    "evidenceLabel": f"{duel_sample} won",
                    "text": base_text,
                }
            )

        # Economy Trigger
        active_econ = [e for e in economy_tier_rates if e["count"] > 0]
        low_econ = [e for e in active_econ if e["economyTier"] != "full_buy"]
        if low_econ:
            low_count = sum(e["count"] for e in low_econ)
            low_total_played = sum(e["totalTierRounds"] or 0 for e in low_econ)
            denom = low_total_played if low_total_played > 0 else total_rounds
            econ_sample = _format_sample(
                low_count, denom, "non-Full-Buy round" if low_total_played > 0 else op_noun
            )
            threats = sorted(
                {
                    w["label"]
                    for e in low_econ
                    for w in e["dominantWeapons"]
                    if w["weapon"] != "operator"
                }
            ) or ["Operator"]
            takeaways.append(
                {
                    "id": "economy-trigger",
                    "category": "ECONOMY TRIGGER",
                    "accentColor": "#38BDF8",
                    "evidenceLabel": econ_sample,
                    "text": f"Expect {_format_list(threats)} pressure on {_format_list([e['label'] for e in low_econ])} rounds ({econ_sample}), not just Full Buys.",
                }
            )
        elif active_econ:
            top_tier = max(active_econ, key=lambda e: e["count"])
            w_labels = [w["label"] for w in sniper_arsenal if w["count"] > 0]
            w_phrase = f"the {_format_list(w_labels)}" if w_labels else "the sniper"
            sample_str = _format_sample(top_tier["count"], total_rounds, op_noun)
            takeaways.append(
                {
                    "id": "economy-trigger",
                    "category": "ECONOMY TRIGGER",
                    "accentColor": "#38BDF8",
                    "evidenceLabel": sample_str,
                    "text": (
                        f"Sniper buys stay locked to {top_tier['label']}s ({sample_str}, {buy_rate_pct}% half buy rate) — "
                        f"breaking economy denies {w_phrase}."
                    ),
                }
            )

        # Win Condition or Sniper Split
        if op_deaths >= 1 and death_loss_pct >= 65:
            d_sample = _format_sample(op_death_losses, op_deaths, "round")
            takeaways.append(
                {
                    "id": "win-condition",
                    "category": "WIN CONDITION",
                    "accentColor": "#F87171",
                    "evidenceLabel": _format_sample(op_death_losses, op_deaths, "sniper death"),
                    "text": f"Eliminating the sniper breaks their round — they lost {d_sample} ({death_loss_pct}%) when their sniper died.",
                }
            )
        elif len(sniper_share) >= 2:
            p1, p2 = sniper_share[0], sniper_share[1]
            takeaways.append(
                {
                    "id": "sniper-split",
                    "category": "SNIPER SPLIT",
                    "accentColor": "#38BDF8",
                    "evidenceLabel": f"{len(sniper_share)} snipers · {total_rounds} rds",
                    "text": (
                        f"Dual-sniper setup — prep for both {p1['name']} ({p1['sharePct']}%) and "
                        f"{p2['name']} ({p2['sharePct']}%) rather than tracking one player."
                    ),
                }
            )

        # Angle Tendency
        agg, pas, off_a = angle_breakdown[0], angle_breakdown[1], angle_breakdown[2]
        if agg["pct"] >= 50:
            ang_ev = _format_sample(agg["count"], total_rounds, op_noun)
            ang_text = f"Aggressive forward profile — {agg['pct']}% ({ang_ev}) are early forward peeks; open rounds with flash/smoke on main chokes to punish early lines instead of slow-defaulting."
        elif pas["pct"] >= 50:
            ang_ev = _format_sample(pas["count"], total_rounds, op_noun)
            ang_text = f"Passive pixel-hold profile — {pas['pct']}% ({ang_ev}) are deep site or late holds; save recon drone, dart, or flash for late site hits rather than burning utility early."
        elif off_a["pct"] >= 25:
            ang_ev = _format_sample(off_a["count"], total_rounds, op_noun)
            ang_text = f"Frequent off-angle trapper — {off_a['pct']}% ({ang_ev}) are exposed cross-angles; clear non-default pockets with utility and swing in pairs to force trades."
        else:
            ang_ev = f"{total_rounds} {_pluralize(total_rounds, op_noun)}"
            ang_text = (
                f"Mixed angle profile ({agg['pct']}% Aggressive · {pas['pct']}% Passive · {off_a['pct']}% Off-angle) "
                f"— vary default timing so they cannot script early peeks or late pixel holds."
            )
        takeaways.append(
            {
                "id": "angle-tendency",
                "category": "ANGLE TENDENCY",
                "accentColor": "#F87171" if agg["pct"] >= 50 else ("#38BDF8" if pas["pct"] >= 50 else "#F59E0B"),
                "evidenceLabel": ang_ev,
                "text": ang_text,
            }
        )

    return {
        "side": side,
        "sideLabel": "Attack" if side == "attack" else "Defense",
        "sampleSummary": {
            "totalSideRounds": total_side_rounds,
            "totalSniperRounds": total_rounds,
            "uniqueSniperRounds": unique_buy_rounds,
            "isLowSample": total_rounds < SMALL_SAMPLE_SIZE,
            "noSniperRounds": total_rounds == 0,
        },
        "positionProvenanceSummary": _build_provenance_summary(ordered),
        "kpis": kpis,
        "sniperArsenal": sniper_arsenal,
        "economyTierBuyRates": economy_tier_rates,
        "holdZoneDistribution": hold_zone_dist,
        "timingBreakdown": {
            "avgContactTimeSec": avg_contact,
            "aggressionProfile": agg_profile,
            "knownTimingRounds": known_timing_rounds,
            "windows": timing_windows,
        },
        "angleBreakdown": angle_breakdown,
        "heroDropSummary": hero_drop_summary,
        "sniperShare": sniper_share,
        "openingDuelsSummary": opening_duels_summary,
        "topCounterPlayCalls": top_counter_play_calls,
        "coachingTakeaways": takeaways,
    }


def export_aggregate_case_study(
    input_path: Path,
    *,
    team_query: str = "MIBR",
    map_name: str = "Pearl",
    tournament: str | None = None,
    opponent_name: str | None = None,
) -> dict[str, Any]:
    """Load local GRID or parsed match JSON and return strictly aggregate, license-safe JSON."""
    raw_name = input_path.name.lower()
    if raw_name.endswith(".jsonl") or raw_name.endswith(".jsonl.zst") or raw_name.endswith(".zst"):
        match_data = parse_match(input_path, team_name=team_query, abilities_path=None)
    else:
        match_data = json.loads(input_path.read_text(encoding="utf-8"))

    meta = match_data.get("meta") if isinstance(match_data.get("meta"), dict) else {}
    snipers_list = match_data.get("snipers") if isinstance(match_data.get("snipers"), list) else []
    sniper_map = {
        str(s.get("playerId")): s
        for s in snipers_list
        if isinstance(s, dict) and s.get("playerId") is not None
    }
    all_rounds = match_data.get("rounds") if isinstance(match_data.get("rounds"), list) else []
    target_map = map_name.strip() or "Pearl"
    map_rounds = [r for r in all_rounds if _norm(r.get("map")) == _norm(target_map)]

    counter_map = meta.get("counterTeamAgents") if isinstance(meta.get("counterTeamAgents"), dict) else {}
    counter_agents: list[str] = []
    for k, agents in counter_map.items():
        if _norm(k) == _norm(target_map) and isinstance(agents, list):
            counter_agents = [normalize_agent_name(a) for a in agents if normalize_agent_name(a)]
            break

    floor_geo = _load_floor_geometry()
    clip_d = (floor_geo.get(_norm(target_map)) or {}).get("clipPathD")
    wall_segments = _parse_wall_segments_svg(clip_d)

    round_totals = (meta.get("mapRoundTotals") or {}).get(target_map) or {}
    tier_totals_map = (meta.get("roundsByEconomyTier") or {}).get(target_map) or {}

    sides: dict[str, Any] = {}
    for side_key, side_title in (("Attack", "attack"), ("Defense", "defense")):
        s_rounds = [r for r in map_rounds if _norm(r.get("side")) == side_title]
        total_side = int(round_totals.get(side_title, 0) or 0)
        side_tiers = tier_totals_map.get(side_title) if isinstance(tier_totals_map, dict) else None
        sides[side_key] = _aggregate_side_stats(
            match_data=match_data,
            map_name=target_map,
            side=side_title,
            side_rounds=s_rounds,
            total_side_rounds=total_side,
            tier_totals=side_tiers if isinstance(side_tiers, dict) else None,
            counter_agents=counter_agents,
            sniper_map=sniper_map,
            wall_segments=wall_segments,
        )

    team_clean = _clean_team_name(meta.get("opponentTeam") or team_query)
    resolved_tournament = tournament or meta.get("matchLabel") or "VCT Americas (GRID Match)"
    resolved_opponent = opponent_name or meta.get("vsTeam") or meta.get("opposingTeam") or None

    return {
        "dataMode": "aggregate_vct_case_study",
        "licenseNotice": "Strictly aggregate summary statistics derived locally from GRID VCT telemetry; contains zero raw event feeds, round logs, or player coordinates.",
        "teamName": team_clean,
        "opponentName": resolved_opponent,
        "tournament": resolved_tournament,
        "mapName": target_map,
        "seriesContext": {
            "mapsPlayed": meta.get("maps") or [target_map],
            "totalSeriesSniperRounds": len(all_rounds),
            "totalMapSniperRounds": len(map_rounds),
            "totalMapHeroDrops": sum(1 for r in map_rounds if isinstance(r.get("heroDrop"), dict)),
        },
        "positionProvenanceSummary": _build_provenance_summary(map_rounds),
        "counterTeamAgents": counter_agents,
        "sides": sides,
    }


def _default_input_path() -> Path:
    for rel in (
        "parser/output/mibr_2775970.json",
        "parser/fixtures/mibr_2775970.json",
    ):
        cand = PROJECT_ROOT / rel
        if cand.exists():
            return cand
    raise FileNotFoundError("Could not find mibr_2775970.json; pass --input <path>.")


def main() -> int:
    ap = argparse.ArgumentParser(
        description="Export a strictly license-safe aggregate VCT scouting case study JSON (zero raw GRID events or coordinates)."
    )
    ap.add_argument("--input", type=Path, default=None, help="Path to local parsed match JSON or raw GRID .jsonl/.zst")
    ap.add_argument(
        "--output",
        type=Path,
        default=PROJECT_ROOT / "web" / "src" / "data" / "mibrAggregateCaseStudy.json",
        help="Output path for aggregate JSON",
    )
    ap.add_argument("--team", default="MIBR", help="Team display/filter name")
    ap.add_argument("--map", default="Pearl", help="Target map name (default: Pearl)")
    ap.add_argument("--tournament", default=None, help="Optional tournament/match label override")
    ap.add_argument("--opponent", default=None, help="Optional opposing team name")
    args = ap.parse_args()

    input_path = args.input or _default_input_path()
    result = export_aggregate_case_study(
        input_path,
        team_query=args.team,
        map_name=args.map,
        tournament=args.tournament,
        opponent_name=args.opponent,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    rendered = json.dumps(result, indent=2, ensure_ascii=False)
    args.output.write_text(rendered + "\n", encoding="utf-8")
    print(f"Wrote aggregate case study ({len(rendered)} bytes) -> {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
