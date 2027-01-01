#!/usr/bin/env python3
"""Export strictly license-safe aggregate VCT scouting results (no raw telemetry or per-round coordinates)."""

from __future__ import annotations

import argparse
import csv
import json
import math
import os
import re
import sys
from pathlib import Path
from typing import Any

PARSER_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = PARSER_DIR.parent
if str(PARSER_DIR) not in sys.path:
    sys.path.insert(0, str(PARSER_DIR))

from angle_classifier import classify_angle_aggression  # noqa: E402
from parse_grid import (  # noqa: E402
    _canonical_agent,
    normalize_sniper_weapon,
    open_jsonl,
    parse_match,
    parse_match_games,
)
from statistical_confidence import assess_statistical_confidence  # noqa: E402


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
    scout_mode: str = "opponent",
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
        if scout_mode == "self":
            callout = (
                f"Exposure risk — opponents can pressure {drop.get('dropperArea', 'the weak site')}, "
                f"where the anchor kept {drop.get('keptWeapon', 'a sidearm')}."
            )
        else:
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
        if scout_mode == "self" and res["status"] == "role_requirement":
            action = format_counter_action(
                "role_requirement",
                role_needed=res["roleNeeded"],
                anchor_name=anchor_name,
            )
            callout = f"Opponents lacking a dome smoker would need to {action[0].lower() + action[1:]}."
        elif scout_mode == "self" and res["status"] in {"executable", "adapted"}:
            callout = f"Opponents can answer with {res['agent']} {res['ability']} at {_short_choke_label(anchor_name)}."
        elif scout_mode == "self":
            callout = f"How opponents punish this: clear with flash/recon and swing in pairs at {anchor_name}."
        elif res["status"] == "executable":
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
    if scout_mode == "self" and res["status"] in {"executable", "adapted"}:
        callout = f"How opponents punish this: answer with {res['agent']} {res['ability']} on {primary_zone} and swing in pairs."
    elif scout_mode == "self":
        callout = f"How opponents punish this: clear with flash/recon and swing in pairs on {primary_zone}."
    elif res["status"] in {"executable", "adapted"}:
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


def _site_for_callout(value: str | None) -> str | None:
    text = str(value or "").strip().lower()
    if re.search(r"\bmid\b", text):
        return "Mid"
    match = re.search(r"\b([ab])\b", text)
    return match.group(1).upper() if match else None


def _same_site_hold_zones(anchor_name: str, hold_zones: list[str]) -> list[str]:
    anchor_site = _site_for_callout(anchor_name)
    if not anchor_site:
        return []
    return [zone for zone in hold_zones if _site_for_callout(zone) == anchor_site]


def format_counter_action(
    status: str,
    agent: str | None = None,
    ability: str | None = None,
    *,
    role_needed: str | None = None,
    anchor_name: str | None = None,
) -> str:
    anchor = _short_choke_label(anchor_name) if anchor_name else "this angle"
    if status in {"executable", "adapted"} and agent and ability:
        suffix = f" at {anchor}" if anchor_name else ""
        return f"Use {agent} {ability}{suffix}"
    if status == "role_requirement":
        role = re.sub(r"^(?:requires|needs|missing)\s+", "", str(role_needed or "utility"), flags=re.I).strip()
        return f"Bring a {role} for the {anchor} (not in match comp)"
    return "Clear with flash/recon and swing in pairs"


def _format_primary_hold_text(
    hold_zones: list[str],
    best_cp: dict[str, Any] | None,
    pace_phrase: str,
    sample_str: str,
    scout_mode: str = "opponent",
) -> str:
    zones = [str(zone).strip() for zone in hold_zones if str(zone).strip()]
    primary = " & ".join(zones)
    if scout_mode == "self":
        return f"Predictability risk — your sniper contacts cluster around {primary}; vary timing and defaults so opponents cannot pre-aim one choke."
    if len(zones) > 1 and not best_cp:
        pace = pace_phrase.strip().split(" (", 1)[0].capitalize()
        return f"{pace} holds split between {primary} — vary defaults rather than committing one choke smoke."
    if best_cp and best_cp.get("anchorName"):
        anchor = str(best_cp["anchorName"]).strip()
        same_site = _same_site_hold_zones(anchor, zones)
        other_zones = [zone for zone in zones if zone not in same_site]
        status = best_cp.get("abilityStatus")
        action = format_counter_action(
            status or "directional_cue",
            agent=best_cp.get("recommendedAgent"),
            ability=best_cp.get("recommendedAbility"),
            role_needed=best_cp.get("roleNeeded"),
            anchor_name=anchor,
        )
        if status in {"role_requirement", "executable", "adapted"}:
            if other_zones and same_site:
                other = " & ".join(other_zones)
                same = " & ".join(same_site)
                pace = pace_phrase.strip().split(" (", 1)[0].capitalize()
                return (
                    f"{pace} holds split across {primary} — {action} "
                    f"against {same} holds, and prep separate {other[0]}-side utility for {other}."
                )
            same_clause = f" against {', '.join(same_site)} holds" if same_site else ""
            return f"{action}{same_clause} — contested in {sample_str}."
    return f"Contest {primary}{pace_phrase} with paired utility and trade support — contested in {sample_str}."


def _confidence_fields(count: int, total: int, match_count: int = 1, kind: str = "pattern") -> dict[str, Any]:
    confidence = assess_statistical_confidence(count, total, match_count, kind)
    return {
        "confidence": confidence,
        "confidenceTier": confidence["tier"],
        "confidenceLabel": confidence["label"],
        "confidenceGuidance": confidence["guidance"],
        "ci95": confidence["ci95"],
        "isWatchlist": confidence["tier"] in {"observed_once", "insufficient"},
    }


def _frame_self_hero_drop(
    confidence: dict[str, Any],
    count: int,
    total: int,
    match_count: int,
    area: str,
    kept_weapons: list[str],
) -> str:
    weapon_text = ", ".join(kept_weapons) if kept_weapons else "a downgraded sidearm"
    anchor_text = f"Anchor exposure — on Hero-Drop rounds, {area} is defended with a downgraded {weapon_text}."
    if confidence["tier"] == "observed_once":
        return f"Observed once — investigate further in VOD. {anchor_text} ({count} of {total})."
    if confidence["tier"] == "emerging":
        return f"Emerging tendency — {count} of {total} Hero-Drop rounds show exposure. {anchor_text}"
    if confidence["tier"] == "established":
        return f"Established tendency — repeated across {count} of {total} rounds in {match_count} matches. {anchor_text}"
    return f"{confidence['guidance']} {anchor_text}"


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
    scout_mode: str = "opponent",
    match_count: int = 1,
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
    kpis["buyRate"].update(_confidence_fields(unique_buy_rounds, total_side_rounds, match_count, "rate"))
    kpis["duelWinRate"].update(_confidence_fields(duel_wins, duels_fought, match_count, "rate"))
    kpis["sniperDeathLoss"].update(_confidence_fields(op_death_losses, op_deaths, match_count, "rate"))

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
        economy_tier_rates[-1].update(
            _confidence_fields(u_rds, t_total or 0, match_count, "rate")
        )

    group_by_map = _norm(map_name) == "all maps"

    def _zone_text(area_val: str | None, map_val: str | None = None) -> str:
        area_s = str(area_val or "").strip()
        map_s = str(map_val or "").strip()
        if group_by_map and map_s and area_s:
            return f"{map_s} {area_s}"
        return area_s

    # Hold Zone Distribution (no coordinates!)
    zone_counts: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for r in ordered:
        area = r.get("targetArea")
        if isinstance(area, str) and area.strip():
            row_map = str(r.get("map") or "").strip() if group_by_map else ""
            zone_counts.setdefault((row_map, area.strip()), []).append(r)
    hold_zone_dist = [
        {
            "area": key_area,
            **({"map": key_map} if key_map else {}),
            "count": len(rs),
            "pct": _js_round((len(rs) / total_rounds) * 100) if total_rounds > 0 else 0,
        }
        for (key_map, key_area), rs in sorted(
            zone_counts.items(),
            key=lambda kv: (-len(kv[1]), kv[0][1], kv[0][0]),
        )
    ]
    for zone_row in hold_zone_dist:
        zone_row.update(_confidence_fields(zone_row["count"], total_rounds, match_count, "rate"))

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
        b_zones: dict[tuple[str, str], int] = {}
        for r in b_rounds:
            ar = r.get("targetArea")
            if isinstance(ar, str) and ar.strip():
                r_map = str(r.get("map") or "").strip() if group_by_map else ""
                b_key = (r_map, ar.strip())
                b_zones[b_key] = b_zones.get(b_key, 0) + 1
        top_pair = sorted(b_zones.items(), key=lambda kv: (-kv[1], kv[0][1], kv[0][0]))[0][0] if b_zones else None
        top_zone_map = top_pair[0] if (top_pair and top_pair[0]) else None
        top_zone = top_pair[1] if top_pair else None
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
                **({"topZoneMap": top_zone_map} if top_zone_map else {}),
            }
        )
        timing_windows[-1].update(
            _confidence_fields(len(b_rounds), known_timing_rounds, match_count, "rate")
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
        angle_breakdown[-1].update(
            _confidence_fields(len(a_rounds), total_rounds, match_count, "rate")
        )

    # Hero-Drop Summary (aggregate patterns only — NO raw coordinates)
    hd_rounds = [r for r in ordered if isinstance(r.get("heroDrop"), dict)]
    weak_sites: dict[tuple[str, str], list[dict[str, Any]]] = {}
    pattern_counts: dict[tuple[str, str, str], int] = {}
    dropper_names: dict[str, int] = {}
    for r in hd_rounds:
        d = r["heroDrop"]
        area = (d.get("dropperArea") or "Unknown site").strip()
        row_map = str(r.get("map") or "").strip() if group_by_map else ""
        weak_sites.setdefault((row_map, area), []).append(r)
        dropped = (d.get("droppedWeapon") or "Operator").strip()
        kept = (d.get("keptWeapon") or "Sidearm").strip()
        role = (d.get("dropperAgent") or "Unknown").strip()
        d_name = (d.get("dropperName") or "Dropper").strip()
        pattern_counts[(dropped, kept, role)] = pattern_counts.get((dropped, kept, role), 0) + 1
        dropper_names[d_name] = dropper_names.get(d_name, 0) + 1

    top_weak_sites = []
    for (s_map, s_area), s_rounds in sorted(
        weak_sites.items(),
        key=lambda kv: (-len(kv[1]), kv[0][1], kv[0][0]),
    ):
        site_droppers = list(
            dict.fromkeys(
                (item["heroDrop"].get("dropperName") or "").strip()
                for item in s_rounds
                if (item["heroDrop"].get("dropperName") or "").strip()
            )
        )
        site_kept = list(
            dict.fromkeys(
                (item["heroDrop"].get("keptWeapon") or "").strip()
                for item in s_rounds
                if (item["heroDrop"].get("keptWeapon") or "").strip()
            )
        )
        pat_parts = [
            " / ".join(site_droppers) if site_droppers else None,
            " / ".join(site_kept) if site_kept else None,
        ]
        top_weak_sites.append(
            {
                "area": s_area,
                **({"map": s_map} if s_map else {}),
                "count": len(s_rounds),
                **({"patternSummary": " · ".join(p for p in pat_parts if p)} if any(pat_parts) else {}),
            }
        )
    downgrade_patterns = [
        {
            "droppedWeapon": k[0],
            "keptWeapon": k[1],
            "dropperAgent": k[2],
            "count": v,
        }
        for k, v in sorted(pattern_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    ]
    top_weak_label = (
        _zone_text(top_weak_sites[0]["area"], top_weak_sites[0].get("map"))
        if top_weak_sites
        else ""
    )
    hero_drop_summary = {
        "totalHeroDrops": len(hd_rounds),
        "totalSniperRounds": total_rounds,
        "heroDropRatePct": _js_round((len(hd_rounds) / total_rounds) * 100) if total_rounds > 0 else 0,
        "weakAnchorSites": top_weak_sites,
        "downgradePatterns": downgrade_patterns,
        "summaryText": (
            f"{len(hd_rounds)} of {total_rounds} {_pluralize(total_rounds, op_noun)} featured a Hero-Drop "
            f"(weak anchor: {top_weak_label}, kept {downgrade_patterns[0]['keptWeapon']})"
            if hd_rounds
            else "No Hero-Drop weapon handoffs recorded on this side."
        ),
    }
    hero_drop_summary.update(
        _confidence_fields(len(hd_rounds), total_rounds, match_count, "rate")
    )

    # Sniper Share (track per-slice primary agent when a player flexes across maps/series)
    sniper_counts: dict[str, int] = {}
    sniper_agent_counts: dict[str, dict[str, int]] = {}
    for r in ordered:
        sid = str(r.get("sniperId") or "")
        if sid:
            sniper_counts[sid] = sniper_counts.get(sid, 0) + 1
            round_agent = r.get("_aggregateSniperAgent") or (sniper_map.get(sid) or {}).get("agent")
            if round_agent:
                counts_for_player = sniper_agent_counts.setdefault(sid, {})
                counts_for_player[str(round_agent)] = counts_for_player.get(str(round_agent), 0) + 1
    sniper_share = []
    for sid, cnt in sorted(sniper_counts.items(), key=lambda kv: (-kv[1], kv[0])):
        agent_hist = sniper_agent_counts.get(sid, {})
        primary_agent = (
            max(agent_hist.items(), key=lambda kv: (kv[1], kv[0]))[0]
            if agent_hist
            else ((sniper_map.get(sid) or {}).get("agent") or "Unknown")
        )
        sniper_share.append(
            {
                "playerId": sid,
                "name": (sniper_map.get(sid) or {}).get("name") or sid,
                "agent": primary_agent,
                "count": cnt,
                "total": total_rounds,
                "sharePct": _js_round((cnt / total_rounds) * 100) if total_rounds > 0 else 0,
            }
        )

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
    opening_duels_summary.update(
        _confidence_fields(open_wins, open_total, match_count, "rate")
    )

    # Counter-Play Meta + Aggregated Top Calls (zero coordinates)
    resolved_cps = [
        (
            r,
            _resolve_counter_play_meta(
                r,
                str(r.get("map") or map_name),
                r.get("_aggregateCounterTeamAgents", counter_agents),
                sniper_map,
                wall_segments,
                scout_mode,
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
        )[:10]
    ]
    for call in top_counter_play_calls:
        call.update(_confidence_fields(call["count"], total_rounds, match_count, "rate"))

    # Coaching Takeaways (mirroring web/src/utils/generateTakeaways.js confidence tiers, copy & ranking)
    takeaways: list[dict[str, Any]] = []
    tier_rank = {"established": 3, "emerging": 2, "observed_once": 1, "insufficient": 0}
    impact_by_id = {"weak-anchor": 1.8, "primary-hold": 1.25}

    def _add_takeaway(
        row_id: str,
        category: str,
        accent_color: str,
        evidence_label: str,
        text: str,
        count: int,
        denominator: int,
        kind: str = "rate",
    ) -> None:
        fields = _confidence_fields(count, denominator, match_count, kind)
        takeaways.append(
            {
                "id": row_id,
                "category": category,
                "accentColor": accent_color,
                "evidenceLabel": evidence_label,
                "text": text,
                **fields,
            }
        )

    if total_rounds > 0:
        if hd_rounds:
            top_anchor = top_weak_sites[0]["area"]
            top_anchor_map = top_weak_sites[0].get("map")
            top_anchor_label = _zone_text(top_anchor, top_anchor_map)
            top_anchor_cnt = top_weak_sites[0]["count"]
            matching_hd = [
                r
                for r in hd_rounds
                if (r["heroDrop"].get("dropperArea") or "Unknown site").strip() == top_anchor
                and (not top_anchor_map or str(r.get("map") or "").strip() == top_anchor_map)
            ]
            droppers = sorted({(r["heroDrop"].get("dropperName") or "their dropper").strip() for r in matching_hd})
            dropped_ws = sorted({(r["heroDrop"].get("droppedWeapon") or "Operator").strip() for r in matching_hd})
            kept_ws = sorted({(r["heroDrop"].get("keptWeapon") or "a sidearm").strip() for r in matching_hd})
            drop_sample = _format_sample(top_anchor_cnt, len(hd_rounds), "Hero-Drop")
            hero_confidence = assess_statistical_confidence(
                top_anchor_cnt, len(hd_rounds), match_count, "pattern"
            )
            drop_verb = "drops" if len(droppers) == 1 else "drop"
            anchor_verb = "anchors" if len(droppers) == 1 else "anchor"
            if scout_mode == "self":
                hero_text = _frame_self_hero_drop(
                    hero_confidence,
                    top_anchor_cnt,
                    len(hd_rounds),
                    match_count,
                    top_anchor_label,
                    kept_ws,
                )
            elif hero_confidence["tier"] in {"observed_once", "insufficient"}:
                hero_text = (
                    f"{hero_confidence['guidance']} Weak-anchor read — pressure {top_anchor_label} on Hero-Drop rounds: "
                    f"{' / '.join(droppers)} {drop_verb} {' / '.join(dropped_ws)} and {anchor_verb} with {' / '.join(kept_ws)} "
                    f"in {drop_sample}."
                )
            elif hero_confidence["tier"] == "emerging":
                hero_text = (
                    f"Emerging Hero-Drop pattern ({drop_sample}) — potential weak-anchor read targeting {top_anchor_label}: "
                    f"{' / '.join(droppers)} {drop_verb} {' / '.join(dropped_ws)} and {anchor_verb} with {' / '.join(kept_ws)}; "
                    f"verify in VOD before committing the call."
                )
            else:
                hero_text = (
                    f"Established Hero-Drop vulnerability ({drop_sample} across {match_count} matches) — "
                    f"pressure {top_anchor_label} on Hero-Drop rounds: {' / '.join(droppers)} {drop_verb} {' / '.join(dropped_ws)} "
                    f"and {anchor_verb} with {' / '.join(kept_ws)}."
                )
            _add_takeaway(
                "weak-anchor",
                "WEAK ANCHOR",
                "#EAB308",
                drop_sample,
                hero_text,
                top_anchor_cnt,
                len(hd_rounds),
                "pattern",
            )

        if hold_zone_dist:
            top_cnt = hold_zone_dist[0]["count"]
            top_area_name = _zone_text(hold_zone_dist[0]["area"], hold_zone_dist[0].get("map"))
            tied = [h for h in hold_zone_dist if h["count"] == top_cnt]
            primary_holds = tied[:2] if len(tied) > 1 else [hold_zone_dist[0]]
            primary_keys = {(h.get("map") or "", h["area"]) for h in primary_holds}
            primary_text = (
                _zone_text(primary_holds[0]["area"], primary_holds[0].get("map"))
                if len(primary_holds) == 1
                else f"{_zone_text(primary_holds[0]['area'], primary_holds[0].get('map'))} & {_zone_text(primary_holds[1]['area'], primary_holds[1].get('map'))}"
            )
            primary_rounds = [
                r
                for r in ordered
                if ((str(r.get("map") or "").strip() if group_by_map else ""), (r.get("targetArea") or "").strip()) in primary_keys
            ]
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
            held_pct = _js_round((held_cnt / total_rounds) * 100) if total_rounds > 0 else 0
            sample_str = _format_sample(held_cnt, total_rounds, op_noun)
            hold_conf = assess_statistical_confidence(top_cnt, total_rounds, match_count, "rate")

            def _pick_choke_tool(subset_pairs: list[tuple[dict[str, Any], dict[str, Any]]]) -> dict[str, Any] | None:
                hold_areas = [h["area"] for h in primary_holds]
                choke_cands = [
                    cp
                    for _, cp in subset_pairs
                    if cp["placementBasis"] == "verified_choke"
                    and cp.get("anchorName")
                    and (
                        _same_site_hold_zones(cp["anchorName"], hold_areas)
                        or not any(_site_for_callout(area) for area in hold_areas)
                    )
                ]
                if not choke_cands:
                    return None
                status_rank = {"executable": 3, "adapted": 2, "role_requirement": 1}
                choke_cands.sort(
                    key=lambda c: (-status_rank.get(c.get("abilityStatus") or "", 1), c["anchorName"])
                )
                return choke_cands[0]

            primary_pairs = [(r, cp) for r, cp in resolved_cps if r in primary_rounds]
            best_cp = (
                None
                if _norm(map_name) == "all maps"
                else (_pick_choke_tool(primary_pairs) or _pick_choke_tool(resolved_cps))
            )
            if scout_mode == "self":
                timing_window = (
                    "across the round"
                    if avg_p is None
                    else ("in 0–20s" if avg_p <= 20 else ("in 20–40s" if avg_p <= 40 else "in 40s+"))
                )
                self_action = ""
                if best_cp:
                    anchor_name = best_cp.get("anchorName")
                    if best_cp.get("abilityStatus") == "role_requirement" and anchor_name:
                        action = format_counter_action(
                            "role_requirement",
                            role_needed=best_cp.get("roleNeeded"),
                            anchor_name=anchor_name,
                        )
                        self_action = f" Opponents lacking a dome smoker would need to {action[0].lower() + action[1:]}."
                    elif best_cp.get("recommendedAgent") and best_cp.get("recommendedAbility") and anchor_name:
                        same_site = _same_site_hold_zones(anchor_name, [h["area"] for h in primary_holds])
                        self_action = (
                            f" Opponents can answer with {best_cp['recommendedAgent']} "
                            f"{best_cp['recommendedAbility']} at {_short_choke_label(anchor_name)}"
                            + (f" against {' & '.join(same_site)} holds" if same_site else "")
                            + "."
                        )
                else:
                    dir_cands = [cp for _, cp in primary_pairs if cp["placementBasis"] == "directional_cue"]
                    if dir_cands and dir_cands[0].get("recommendedAgent") and dir_cands[0].get("recommendedAbility"):
                        self_action = (
                            f" Opponents can answer with {dir_cands[0]['recommendedAgent']} "
                            f"{dir_cands[0]['recommendedAbility']} on {primary_text}."
                        )

                if hold_conf["tier"] in {"observed_once", "insufficient"}:
                    t_text = (
                        f"Observed once per lane ({top_cnt} of {total_rounds} at {top_area_name}) — "
                        f"treat as a single-round VOD check rather than assuming a predictable default.{self_action}"
                    )
                elif hold_conf["tier"] == "emerging":
                    t_text = (
                        f"Early hold pattern in this limited sample — {held_pct}% ({held_cnt} of {total_rounds}) "
                        f"of your sniper contacts hit {timing_window} around {primary_text}; vary timing and defaults "
                        f"so opponents cannot pre-aim or pre-smoke one choke.{self_action}"
                    )
                else:
                    t_text = (
                        f"Predictability risk across {match_count} matches — {held_pct}% ({held_cnt} of {total_rounds}) "
                        f"of your sniper contacts occur {timing_window} around {primary_text}; rotate defaults so "
                        f"opponents cannot pre-aim or pre-smoke one choke.{self_action}"
                    )
            else:
                if best_cp:
                    base_text = _format_primary_hold_text(
                        [h["area"] for h in primary_holds], best_cp, pace_phrase, sample_str, scout_mode
                    )
                else:
                    dir_cands = [cp for _, cp in primary_pairs if cp["placementBasis"] == "directional_cue"]
                    if dir_cands and dir_cands[0].get("recommendedAgent") and dir_cands[0].get("recommendedAbility"):
                        base_text = (
                            f"Clear {primary_text}{pace_phrase} with directional "
                            f"{dir_cands[0]['recommendedAgent']} {dir_cands[0]['recommendedAbility']} + paired swing "
                            f"(no flush choke) — contested in {sample_str}."
                        )
                    else:
                        base_text = (
                            f"Contest {primary_text}{pace_phrase} with directional disruption + paired swing "
                            f"(no flush choke) — contested in {sample_str}."
                        )

                if hold_conf["tier"] in {"observed_once", "insufficient"}:
                    t_text = (
                        f"Observed once per lane ({top_cnt} of {total_rounds} at {top_area_name}): "
                        f"{base_text} Verify in VOD before committing anti-strat defaults."
                    )
                elif hold_conf["tier"] == "emerging":
                    confirm_scope = "rounds" if total_rounds < 4 else "matches"
                    t_text = (
                        f"Limited-sample hold note: {base_text} "
                        f"Confirm across additional {confirm_scope} before over-committing utility."
                    )
                else:
                    t_text = f"Established hold pattern across {match_count} matches: {base_text}"

            _add_takeaway(
                "primary-hold",
                "PRIMARY HOLD",
                "#5EEAD4",
                sample_str,
                t_text,
                top_cnt,
                total_rounds,
                "rate",
            )

        if known_timing_rounds > 0:
            early = timing_windows[0]
            mid = timing_windows[1]
            late_pre = timing_windows[2]
            post_pl = timing_windows[3]
            dominant_window = max(timing_windows, key=lambda window: window["count"])
            timing_conf = assess_statistical_confidence(
                dominant_window["count"], known_timing_rounds, match_count, "rate"
            )
            early_zone = _zone_text(early.get("topZone"), early.get("topZoneMap"))
            mid_zone = _zone_text(mid.get("topZone"), mid.get("topZoneMap"))
            dom_zone = _zone_text(dominant_window.get("topZone"), dominant_window.get("topZoneMap"))
            if timing_conf["tier"] in {"observed_once", "insufficient"}:
                non_zero_wins = [w for w in timing_windows if w["count"] > 0]
                if len(non_zero_wins) <= 1:
                    only_w = non_zero_wins[0] if non_zero_wins else dominant_window
                    only_label = _zone_text(only_w.get("topZone"), only_w.get("topZoneMap"))
                    zone_paren = f" ({only_label})" if only_label else ""
                    if scout_mode == "self":
                        t_text = (
                            f"Observed once — single timed contact occurred in {only_w['shortLabel']}{zone_paren} "
                            f"({only_w['count']} of {known_timing_rounds}); inspect in VOD before changing your team's round pacing."
                        )
                    else:
                        t_text = (
                            f"Observed once — single timed contact occurred in {only_w['shortLabel']}{zone_paren} "
                            f"({only_w['count']} of {known_timing_rounds}); check VODs before building utility around round clock."
                        )
                else:
                    split_parts = [
                        f"{w['count']} of {known_timing_rounds} in {w['shortLabel']}"
                        + (f" ({_zone_text(w.get('topZone'), w.get('topZoneMap'))})" if w.get("topZone") else "")
                        for w in non_zero_wins
                    ]
                    split_summary = " · ".join(split_parts)
                    if scout_mode == "self":
                        t_text = (
                            f"Single contacts split across windows ({split_summary}) — limited to 1 round per timing window; "
                            f"check VODs before treating this as a fixed pacing tell."
                        )
                    else:
                        t_text = (
                            f"Single contacts split across windows ({split_summary}) — limited to 1 round per timing window; "
                            f"check VODs before assuming a repeatable contact clock."
                        )
            elif scout_mode == "self":
                time_zone = f" around {dom_zone}" if dom_zone else " around multiple holds"
                if timing_conf["tier"] == "established":
                    t_text = (
                        f"Predictability risk across {match_count} matches — {dominant_window['pct']}% "
                        f"({dominant_window['count']} of {known_timing_rounds}) of your sniper contacts occur in "
                        f"{dominant_window['shortLabel']}{time_zone}; vary timing and default setups so opponents cannot "
                        f"pre-aim or pre-smoke one choke."
                    )
                else:
                    t_text = (
                        f"Emerging timing cluster in this limited sample — {dominant_window['pct']}% "
                        f"({dominant_window['count']} of {known_timing_rounds}) of your sniper contacts hit in "
                        f"{dominant_window['shortLabel']}{time_zone}; monitor over more rounds and vary default setups "
                        f"so opponents cannot anticipate round timing."
                    )
            elif timing_conf["tier"] == "emerging":
                if early["count"] > mid["count"] and early["count"] > 0:
                    mid_clause = (
                        f" vs {mid['pct']}% ({_format_sample(mid['count'], known_timing_rounds, op_noun)}) in 20–40s"
                        + (
                            f" (pivoting toward {mid_zone})"
                            if mid_zone and early_zone and mid_zone != early_zone
                            else (f" ({mid_zone})" if mid_zone else "")
                        )
                        if mid["count"] > 0
                        else " with 0 in 20–40s"
                    )
                    t_text = (
                        f"Early 0–20s skew in this limited sample — {early['pct']}% ({_format_sample(early['count'], known_timing_rounds, op_noun)}) "
                        f"occurred in 0–20s"
                        + (f" around {early_zone}" if early_zone else "")
                        + f"{mid_clause}; test barrier-drop utility and track across more matches."
                    )
                elif mid["count"] > early["count"] and mid["count"] > 0:
                    t_text = (
                        f"Delayed 20–40s contacts in this limited sample — {mid['pct']}% ({_format_sample(mid['count'], known_timing_rounds, op_noun)}) "
                        f"occurred in 20–40s"
                        + (f" around {mid_zone}" if mid_zone else "")
                        + f" vs {early['pct']}% ({_format_sample(early['count'], known_timing_rounds, op_noun)}) in 0–20s; "
                        f"monitor across more rounds whether saving recon past 0:20 holds."
                    )
                elif early["count"] > 0 and early["count"] == mid["count"]:
                    t_text = (
                        f"Split 0–20s and 20–40s contacts in this limited sample — {early['pct']}% ({early['count']} of {known_timing_rounds}) "
                        f"in 0–20s"
                        + (f" ({early_zone})" if early_zone else "")
                        + f" and {mid['pct']}% ({mid['count']} of {known_timing_rounds}) in 20–40s"
                        + (f" ({mid_zone})" if mid_zone else "")
                        + "; verify across more matches whether both timing windows repeat."
                    )
                else:
                    parts = []
                    if late_pre["count"] > 0:
                        parts.append(f"{late_pre['pct']}% ({late_pre['count']} of {known_timing_rounds}) in 40s+ Pre-Plant")
                    if post_pl["count"] > 0:
                        parts.append(f"{post_pl['pct']}% ({post_pl['count']} of {known_timing_rounds}) Post-Plant")
                    t_text = (
                        f"Late-round contacts in this limited sample — {' · '.join(parts) or f'{known_timing_rounds} late contacts'} "
                        f"with 0 contacts in 0–20s or 20–40s; monitor whether late-round pacing repeats across more rounds."
                    )
            else:
                if early["count"] > mid["count"] and early["count"] > 0:
                    mid_clause = (
                        f" vs {mid['pct']}% ({_format_sample(mid['count'], known_timing_rounds, op_noun)}) in 20–40s"
                        + (
                            f" (pivoting toward {mid_zone})"
                            if mid_zone and early_zone and mid_zone != early_zone
                            else (f" ({mid_zone})" if mid_zone else "")
                        )
                        if mid["count"] > 0
                        else " with 0 in 20–40s"
                    )
                    t_text = (
                        f"Established 0–20s tendency across {match_count} matches — {early['pct']}% ({_format_sample(early['count'], known_timing_rounds, op_noun)}) "
                        f"happen in 0–20s"
                        + (f" around {early_zone}" if early_zone else "")
                        + f"{mid_clause}; invest opening utility immediately at barrier drop."
                    )
                elif mid["count"] > early["count"] and mid["count"] > 0:
                    t_text = (
                        f"Established 20–40s tendency across {match_count} matches — {mid['pct']}% ({_format_sample(mid['count'], known_timing_rounds, op_noun)}) "
                        f"occur in 20–40s"
                        + (f" around {mid_zone}" if mid_zone else "")
                        + f" vs {early['pct']}% ({_format_sample(early['count'], known_timing_rounds, op_noun)}) in 0–20s; "
                        f"hold secondary recon and flash past 0:20 instead of burning utility at barrier drop."
                    )
                elif early["count"] > 0 and early["count"] == mid["count"]:
                    t_text = (
                        f"Established 0–20s & 20–40s split across {match_count} matches — {early['pct']}% ({early['count']} of {known_timing_rounds}) "
                        f"hit in 0–20s"
                        + (f" ({early_zone})" if early_zone else "")
                        + f" and {mid['pct']}% ({mid['count']} of {known_timing_rounds}) in 20–40s"
                        + (f" ({mid_zone})" if mid_zone else "")
                        + "; layer barrier-drop smoke with a 0:20+ mid-round re-clear."
                    )
                else:
                    parts = []
                    if late_pre["count"] > 0:
                        parts.append(f"{late_pre['pct']}% ({late_pre['count']} of {known_timing_rounds}) in 40s+ Pre-Plant")
                    if post_pl["count"] > 0:
                        parts.append(f"{post_pl['pct']}% ({post_pl['count']} of {known_timing_rounds}) Post-Plant")
                    t_text = (
                        f"Established late-round contact profile across {match_count} matches — {' · '.join(parts) or f'{known_timing_rounds} late contacts'} "
                        f"with 0 contacts in 0–20s or 20–40s; keep late-round utility available for site hits and retake stalls."
                    )
            _add_takeaway(
                "timing-split",
                "TIMING SPLIT",
                "#38BDF8",
                f"0–20s: {early['count']} vs 20–40s: {mid['count']}",
                t_text,
                dominant_window["count"],
                known_timing_rounds,
                "rate",
            )

        esc_info = _summarize_escape(ordered, sniper_map)
        has_clear_mob = esc_info["total"] > 0 and esc_info["mobilityCount"] > 0 and esc_info["mobilityPct"] >= 50
        mob_verb = (
            "Dash/TP"
            if len(esc_info["mobilityTypes"]) >= 2
            else ("Tailwind Dash" if "dash" in esc_info["mobilityTypes"] else "Rendezvous TP")
        )
        mob_who = "/".join(esc_info["mobilityNames"]) if esc_info["mobilityNames"] else "their sniper"
        mob_sample = f"{esc_info['mobilityCount']} of {esc_info['total']}"
        if has_clear_mob:
            mob_conf = assess_statistical_confidence(esc_info["mobilityCount"], esc_info["total"], match_count, "rate")
            if mob_conf["tier"] == "observed_once":
                mob_suffix = (
                    f" Observed 1 post-shot exit ({mob_who} · {mob_verb} in {mob_sample} exits); "
                    f"check VOD before pre-aiming a re-peek."
                )
            elif mob_conf["tier"] == "emerging":
                mob_suffix = (
                    f" Early post-shot mobility pattern — {mob_who} escaped via {mob_verb} in "
                    f"{mob_sample} exits in this limited sample; pair flash with a fast trade swing."
                )
            else:
                mob_suffix = (
                    f" Consistent post-shot mobility across matches — {mob_who} escaped via {mob_verb} in "
                    f"{mob_sample} exits; pair flash with an immediate trade swing rather than dry baiting."
                )
        else:
            mob_conf = None
            mob_suffix = ""

        if open_total > 0:
            open_pct = opening_duels_summary["winPct"]
            duel_sample = _format_sample(open_wins, open_total, "opening duel")
            duel_conf = assess_statistical_confidence(open_wins, open_total, match_count, "rate")
            if duel_conf["tier"] == "insufficient":
                base_text = (
                    f"No opening-duel wins recorded in this small sample ({duel_sample}) — "
                    f"review those rounds in VOD before adjusting your team’s opening spacing."
                    if scout_mode == "self"
                    else f"No opening-duel wins observed in this small sample ({duel_sample}) — "
                    f"avoid assuming opening-duel weakness from {open_total} {_pluralize(open_total, 'duel')}."
                )
            elif duel_conf["tier"] == "observed_once":
                base_text = (
                    f"Observed once — your snipers won {duel_sample} ({open_pct}%); "
                    f"inspect that round in VOD before changing opening duel spacing."
                    if scout_mode == "self"
                    else f"Observed once — their sniper won {duel_sample} ({open_pct}%); "
                    f"inspect in VOD before adjusting dry-peek discipline."
                )
            elif duel_conf["tier"] == "emerging":
                if scout_mode == "self":
                    base_text = (
                        f"Early opening strength — your snipers won {duel_sample} ({open_pct}%) in this limited sample; "
                        f"keep trade support nearby as opponents adjust."
                        if open_pct >= 60
                        else f"Mixed early duel conversion ({duel_sample}, {open_pct}%) in this limited sample — "
                        f"monitor across more rounds and test support flashes on barrier peeks."
                    )
                else:
                    base_text = (
                        f"Early conversion edge in this limited sample — their snipers won {duel_sample} ({open_pct}%); "
                        f"test utility or double-swing trades and confirm across more matches."
                        if open_pct >= 60
                        else f"Mixed early conversion ({duel_sample}, {open_pct}%) in this limited sample — "
                        f"monitor across more rounds before taking dry opening peeks."
                    )
            else:
                if scout_mode == "self":
                    base_text = (
                        f"Consistent opening strength across {match_count} matches — your snipers won {duel_sample} ({open_pct}%); "
                        f"avoid isolating them without trade support once opponents invest anti-Op utility."
                        if open_pct >= 60
                        else f"Recurring opening duel vulnerability across {match_count} matches — your snipers converted "
                        f"{duel_sample} ({open_pct}%); add support flashes or vary off dry barrier peeks."
                    )
                else:
                    if open_pct >= 60:
                        base_text = (
                            f"Strong opening conversion across {match_count} matches — their snipers won {duel_sample} ({open_pct}%); "
                            f"minimize dry 1v1 peeks and force utility or double-swing trades."
                        )
                    elif open_pct >= 45:
                        base_text = (
                            f"Balanced opening duel conversion across {match_count} matches — their snipers won {duel_sample} ({open_pct}%); "
                            f"force utility or double-swing trades rather than taking dry 1v1 barrier peeks."
                        )
                    else:
                        base_text = (
                            f"Low opening conversion across {match_count} matches — their snipers won {duel_sample} ({open_pct}%); "
                            f"early pressure with utility or pair swings is viable."
                        )
            _add_takeaway(
                "opening-duels",
                "OPENING DUELS",
                "#5EEAD4",
                f"{duel_sample} won",
                f"{base_text}{mob_suffix}",
                open_wins,
                open_total,
                "rate",
            )
        elif has_clear_mob and mob_conf:
            mob_evidence = _format_sample(esc_info["mobilityCount"], esc_info["total"], "escaped duel")
            if mob_conf["tier"] == "observed_once":
                mob_text = (
                    f"Observed once — {mob_who} escaped via {mob_verb} in {mob_sample} exit; "
                    f"check VOD before treating post-shot mobility as a habit."
                )
            elif mob_conf["tier"] == "emerging":
                mob_text = (
                    f"Early post-shot mobility pattern in this limited sample — {mob_who} escaped via {mob_verb} in "
                    f"{mob_sample} exits; monitor over more rounds and pair flash with a fast trade swing."
                )
            else:
                mob_text = (
                    f"Consistent post-shot mobility across {match_count} matches — {mob_who} escaped via {mob_verb} in "
                    f"{mob_sample} exits; pair flash with an immediate trade swing rather than dry baiting."
                )
            _add_takeaway(
                "post-shot-escape",
                "POST-SHOT ESCAPE",
                "#A78BFA",
                mob_evidence,
                mob_text,
                esc_info["mobilityCount"],
                esc_info["total"],
                "rate",
            )

        # Economy Trigger
        active_econ = [e for e in economy_tier_rates if e["count"] > 0]
        low_econ = [e for e in active_econ if e["economyTier"] != "full_buy"]
        if low_econ:
            low_count = sum(e["uniqueRounds"] for e in low_econ) if all(
                e["totalTierRounds"] and e["totalTierRounds"] > 0 for e in low_econ
            ) else sum(e["count"] for e in low_econ)
            low_total_played = sum(e["totalTierRounds"] or 0 for e in low_econ)
            denom = low_total_played if low_total_played > 0 else total_rounds
            econ_sample = _format_sample(
                low_count, denom, "non-Full-Buy round" if low_total_played > 0 else op_noun
            )
            tier_clause = f"{_format_list([e['label'] for e in low_econ])} rounds"
            threats = sorted(
                {
                    w["label"]
                    for e in low_econ
                    for w in e["dominantWeapons"]
                    if w["weapon"] != "operator"
                }
            ) or ["Operator"]
            econ_conf = assess_statistical_confidence(low_count, denom, match_count, "rate")
            if econ_conf["tier"] in {"observed_once", "insufficient"}:
                econ_text = (
                    f"Observed once ({econ_sample}) — {_format_list(threats)} appeared on {tier_clause}; "
                    f"review in VOD before assuming a predictable force tendency."
                    if scout_mode == "self"
                    else f"Observed once ({econ_sample}) — {_format_list(threats)} appeared on {tier_clause}; "
                    f"investigate in VOD before planning around a force buy."
                )
            elif econ_conf["tier"] == "emerging":
                econ_text = (
                    f"Emerging low-buy flag in this limited sample ({econ_sample}) — your team fielded "
                    f"{_format_list(threats)} on {tier_clause}; monitor across more matches so opponents cannot anticipate force buys."
                    if scout_mode == "self"
                    else f"Observed {_format_list(threats)} pressure on {tier_clause} ({econ_sample}) in this limited sample — "
                    f"monitor across more rounds before expecting it outside Full Buys."
                )
            else:
                econ_text = (
                    f"Consistent low-buy pattern across {match_count} matches — {_format_list(threats)} appeared in "
                    f"{tier_clause} ({econ_sample}); vary force-buy weapon choices so opponents cannot anticipate the setup."
                    if scout_mode == "self"
                    else f"Consistent non-Full-Buy threat across {match_count} matches — expect {_format_list(threats)} "
                    f"pressure on {tier_clause} ({econ_sample}), not solely on Full Buys."
                )
            _add_takeaway(
                "economy-trigger",
                "ECONOMY TRIGGER",
                "#38BDF8",
                econ_sample,
                econ_text,
                low_count,
                denom,
                "rate",
            )
        elif active_econ:
            top_tier = max(active_econ, key=lambda e: e["count"])
            tier_name = top_tier["label"]
            tier_plural = "Bonus rounds" if tier_name == "Bonus" else f"{tier_name}s"
            w_labels = [w["label"] for w in sniper_arsenal if w["count"] > 0]
            w_phrase = _format_list(w_labels) if w_labels else "sniper"
            has_tier_total = bool(top_tier.get("totalTierRounds") and top_tier["totalTierRounds"] > 0)
            econ_count = top_tier["uniqueRounds"] if has_tier_total else top_tier["count"]
            denom = top_tier["totalTierRounds"] if has_tier_total else total_rounds
            short_sample = (
                _format_sample(econ_count, denom, f"{tier_name} round")
                if has_tier_total
                else _format_sample(econ_count, total_rounds, op_noun)
            )
            econ_sample = f"{short_sample} ({top_tier['buyRatePct']}%)" if has_tier_total else short_sample
            econ_conf = assess_statistical_confidence(econ_count, denom, match_count, "rate")
            if econ_conf["tier"] in {"observed_once", "insufficient"}:
                econ_text = (
                    f"Observed once — your single sniper buy in this sample fell on a {tier_name} ({short_sample}); "
                    f"keep tracking buy triggers as sample size grows."
                    if scout_mode == "self"
                    else f"Observed once — the single sniper round in this sample came on a {tier_name} ({short_sample}); "
                    f"too few rounds to link sniper buys to economy state."
                )
            elif econ_conf["tier"] == "emerging":
                econ_text = (
                    f"Your observed sniper buys concentrated on {tier_plural} ({short_sample}) in this limited sample — "
                    f"track across more matches whether opponents can read your buy timing."
                    if scout_mode == "self"
                    else f"Observed sniper buys in this sample leaned on {tier_plural} ({short_sample}) — limited evidence so far; "
                    f"monitor across more rounds whether eco pressure actually limits their {w_phrase} access."
                )
            else:
                econ_text = (
                    f"Consistent {tier_name} tendency across {match_count} matches — {econ_sample} of sniper buys "
                    f"came on {tier_plural}; stagger investment timing so opponents cannot script your {w_phrase} rounds."
                    if scout_mode == "self"
                    else f"Consistent {tier_name} trigger — {econ_sample} across {match_count} matches came on {tier_plural}; "
                    f"contesting their economy is a repeatable way to reduce {w_phrase} rounds."
                )
            _add_takeaway(
                "economy-trigger",
                "ECONOMY TRIGGER",
                "#38BDF8",
                short_sample,
                econ_text,
                econ_count,
                denom,
                "rate",
            )

        # Win Condition or Sniper Split
        if op_deaths >= 1 and death_loss_pct >= 65:
            d_sample = _format_sample(op_death_losses, op_deaths, "round")
            wc_conf = assess_statistical_confidence(op_death_losses, op_deaths, match_count, "rate")
            if wc_conf["tier"] == "insufficient":
                wc_text = f"Not observed in this sample ({d_sample}) — too few sniper deaths to evaluate round outcome correlation."
            elif wc_conf["tier"] == "observed_once":
                wc_text = (
                    f"Observed once — your team dropped {d_sample} ({death_loss_pct}%) after losing your sniper; "
                    f"review in VOD before treating it as a systemic issue."
                    if scout_mode == "self"
                    else f"Observed once — they lost {d_sample} ({death_loss_pct}%) after losing their sniper; "
                    f"inspect in VOD before treating sniper picks as a round win condition."
                )
            elif wc_conf["tier"] == "emerging":
                wc_text = (
                    f"Early flag — your team dropped {d_sample} ({death_loss_pct}%) after losing your sniper in this limited sample; "
                    f"review those rounds in VOD before treating it as a systemic flaw."
                    if scout_mode == "self"
                    else f"Early correlation — they lost {d_sample} ({death_loss_pct}%) when their sniper died in this limited sample; "
                    f"too few rounds to confirm causation, but worth pressuring early trades."
                )
            else:
                wc_text = (
                    f"Recurring round dependency — your team dropped {d_sample} ({death_loss_pct}%) across {match_count} matches "
                    f"after losing your sniper; drill 4v5 mid-round resets and non-sniper trade protocols."
                    if scout_mode == "self"
                    else f"Strong recurring vulnerability — they lost {d_sample} ({death_loss_pct}%) across {match_count} matches "
                    f"when their sniper fell; isolating or trading the sniper is a high-leverage win condition."
                )
            _add_takeaway(
                "win-condition",
                "WIN CONDITION",
                "#F87171",
                _format_sample(op_death_losses, op_deaths, "sniper death"),
                wc_text,
                op_death_losses,
                op_deaths,
                "rate",
            )
        elif len(sniper_share) >= 2:
            p1, p2 = sniper_share[0], sniper_share[1]
            split_conf = assess_statistical_confidence(p1["count"], total_rounds, match_count, "rate")
            if split_conf["tier"] in {"observed_once", "insufficient"}:
                sp_text = (
                    f"Observed once per player — {p1['name']} ({p1['sharePct']}%) and {p2['name']} ({p2['sharePct']}%) "
                    f"each took 1 sniper look across {total_rounds} {_pluralize(total_rounds, 'rd')}; too early to infer a dual-sniper default."
                )
            elif split_conf["tier"] == "emerging":
                sp_text = (
                    f"Early multi-sniper split in this limited sample across {p1['name']} ({p1['sharePct']}%) and "
                    f"{p2['name']} ({p2['sharePct']}%); coordinate shared defaults as sample grows."
                    if scout_mode == "self"
                    else f"Split sniper looks in this limited sample — {p1['name']} ({p1['sharePct']}%) and "
                    f"{p2['name']} ({p2['sharePct']}%) both fielded snipers; track both players across additional rounds."
                )
            else:
                sp_text = (
                    f"Established dual-sniper split across {match_count} matches — {p1['name']} ({p1['sharePct']}%) and "
                    f"{p2['name']} ({p2['sharePct']}%); keep defaults flexible so opponents cannot key on one player."
                    if scout_mode == "self"
                    else f"Established dual-sniper setup across {match_count} matches — prep for both {p1['name']} ({p1['sharePct']}%) and "
                    f"{p2['name']} ({p2['sharePct']}%) rather than tracking one player."
                )
            _add_takeaway(
                "sniper-split",
                "SNIPER SPLIT",
                "#38BDF8",
                f"{len(sniper_share)} snipers · {total_rounds} rds",
                sp_text,
                p1["count"],
                total_rounds,
                "rate",
            )

        # Angle Tendency
        agg, pas, off_a = angle_breakdown[0], angle_breakdown[1], angle_breakdown[2]
        mix_summary = f"{agg['pct']}% Aggressive · {pas['pct']}% Passive · {off_a['pct']}% Off-angle"
        if agg["pct"] >= 50:
            ang_key, ang_count = "aggressive", agg["count"]
            ang_accent = "#F87171"
            ang_ev = _format_sample(agg["count"], total_rounds, op_noun)
        elif pas["pct"] >= 50:
            ang_key, ang_count = "passive", pas["count"]
            ang_accent = "#38BDF8"
            ang_ev = _format_sample(pas["count"], total_rounds, op_noun)
        elif off_a["pct"] >= 25:
            ang_key, ang_count = "off_angle", off_a["count"]
            ang_accent = "#F59E0B"
            ang_ev = _format_sample(off_a["count"], total_rounds, op_noun)
        else:
            ang_key, ang_count = "mixed", max(agg["count"], pas["count"], off_a["count"])
            ang_accent = "#F59E0B"
            ang_ev = f"{total_rounds} {_pluralize(total_rounds, op_noun)}"

        ang_conf = assess_statistical_confidence(ang_count, total_rounds, match_count, "rate")
        if ang_conf["tier"] in {"observed_once", "insufficient"}:
            ang_label_map = {
                "aggressive": "an early forward look",
                "passive": "a deep or late hold",
                "off_angle": "an exposed off-angle",
                "mixed": "varied angle depths",
            }
            ang_text = (
                f"Observed once — angle sample ({mix_summary}) has at most 1 round per look; check VODs before treating this as a habit."
                if scout_mode == "self"
                else f"Single-round angle note — {ang_ev} appeared as {ang_label_map[ang_key]} ({mix_summary}); check VODs before locking utility timing."
            )
        elif ang_conf["tier"] == "emerging":
            if ang_key == "aggressive":
                ang_text = (
                    f"Early forward-peek skew in this limited sample ({agg['pct']}% · {ang_ev}) — "
                    f"monitor over more rounds and consider mixing passive holds if opponents pre-flash chokes."
                    if scout_mode == "self"
                    else f"Early forward-peek skew in this limited sample — {agg['pct']}% ({ang_ev}) came from early forward peeks; "
                    f"test opening flash or smoke on main chokes while monitoring whether the aggression repeats."
                )
            elif ang_key == "passive":
                ang_text = (
                    f"Observed holds leaned deep or late in this limited sample ({pas['pct']}% · {ang_ev}) — "
                    f"track across more rounds so opponents cannot hold all recon utility exclusively for late hits."
                    if scout_mode == "self"
                    else f"Deep or late holds skewed high in this limited sample — {pas['pct']}% ({ang_ev}) avoided early forward contests; "
                    f"worth keeping recon or flash for late site hits, though more rounds are needed to call it a fixed style."
                )
            elif ang_key == "off_angle":
                ang_text = (
                    f"Off-angle looks appeared in {off_a['pct']}% ({ang_ev}) of this limited sample; "
                    f"vary setups between rounds so opponents cannot pre-clear the same pocket."
                    if scout_mode == "self"
                    else f"Off-angle setups appeared in {off_a['pct']}% ({ang_ev}) of this limited sample — "
                    f"clear non-default pockets in pairs while monitoring if this repeats across matches."
                )
            else:
                ang_text = (
                    f"Mixed angles in this limited sample ({mix_summary}) — "
                    + (
                        "monitor across more matches whether opponents begin reading any specific depth."
                        if scout_mode == "self"
                        else "keep testing layered utility until a clearer tendency emerges over more rounds."
                    )
                )
        else:
            if ang_key == "aggressive":
                ang_text = (
                    f"Established forward-peek habit across {match_count} matches — {agg['pct']}% ({ang_ev}) are early forward looks; "
                    f"mix in deeper holds so opponents cannot script barrier-drop utility."
                    if scout_mode == "self"
                    else f"Established aggressive profile across {match_count} matches — {agg['pct']}% ({ang_ev}) come from early forward peeks; "
                    f"open rounds with flash or smoke on main chokes rather than slow-defaulting."
                )
            elif ang_key == "passive":
                ang_text = (
                    f"Established deep-hold habit across {match_count} matches — {pas['pct']}% ({ang_ev}) play deep site or late holds; "
                    f"mix in occasional early peeks so opponents cannot save all recon for late hits."
                    if scout_mode == "self"
                    else f"Established passive hold profile across {match_count} matches — {pas['pct']}% ({ang_ev}) play deep site or late holds; "
                    f"preserve recon drone, dart, or flash for late site hits rather than spending utility early."
                )
            elif ang_key == "off_angle":
                ang_text = (
                    f"Established off-angle pattern across {match_count} matches — {off_a['pct']}% ({ang_ev}) use cross-angles; "
                    f"rotate pockets across rounds to prevent pre-clearing."
                    if scout_mode == "self"
                    else f"Established off-angle tendency across {match_count} matches — {off_a['pct']}% ({ang_ev}) are exposed cross-angles; "
                    f"clear non-default pockets with utility and swing in pairs."
                )
            else:
                ang_text = (
                    f"Balanced angle mix across {match_count} matches ({mix_summary}) — "
                    + (
                        "varied depths make timing harder for opponents to script."
                        if scout_mode == "self"
                        else "vary default utility timing across rounds since no single depth dominates."
                    )
                )
        _add_takeaway(
            "angle-tendency",
            "ANGLE TENDENCY",
            ang_accent,
            ang_ev,
            ang_text,
            ang_count,
            total_rounds,
            "rate",
        )

    if takeaways:
        takeaways.sort(
            key=lambda item: (
                -tier_rank.get(item.get("confidenceTier", ""), 0),
                -(item["confidence"]["score"] * impact_by_id.get(item["id"], 1.0)),
                -impact_by_id.get(item["id"], 1.0),
                item["id"],
            )
        )

    return {
        "side": side,
        "sideLabel": "Attack" if side == "attack" else "Defense",
        "scoutMode": scout_mode,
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


def _is_grid_event_file(path: Path) -> bool:
    name = path.name.lower()
    return name.endswith(".jsonl") or name.endswith(".jsonl.zst")


def _profile_meta(profile: dict[str, Any]) -> dict[str, Any]:
    meta = profile.get("meta")
    return meta if isinstance(meta, dict) else {}


def _resolve_series_csv_asset(csv_path: Path, rel_or_abs: str | None) -> Path | None:
    if not isinstance(rel_or_abs, str) or not rel_or_abs.strip():
        return None
    raw = Path(rel_or_abs.strip())
    if raw.is_absolute():
        return raw if raw.exists() else None
    for base in (csv_path.parent, csv_path.parent.parent, PROJECT_ROOT):
        cand = (base / raw).resolve()
        if cand.exists() and cand.is_file():
            return cand
    return None


def _load_series_csv_entries(csv_path: Path, team_query: str) -> list[dict[str, Any]]:
    resolved_csv = Path(csv_path).expanduser().resolve()
    if not resolved_csv.is_file():
        raise FileNotFoundError(f"GRID series CSV was not found: {resolved_csv}")
    target_clean = _norm(_clean_team_name(team_query))
    entries: list[dict[str, Any]] = []
    with resolved_csv.open(encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            raw_teams = str(row.get("teams") or "")
            team_parts = [
                _norm(_clean_team_name(part))
                for part in re.split(r"\s+vs\s+", raw_teams, flags=re.I)
                if part.strip()
            ]
            if target_clean not in team_parts:
                continue
            main_path = _resolve_series_csv_asset(resolved_csv, row.get("file"))
            if main_path is None:
                continue
            abilities_path = _resolve_series_csv_asset(
                resolved_csv, row.get("ability_supplement")
            )
            entries.append(
                {
                    "path": main_path,
                    "abilities_path": abilities_path,
                    "series_id": str(row.get("series_id") or "").strip() or None,
                    "event": str(row.get("event") or "").strip() or None,
                    "stage": str(row.get("stage") or "").strip() or None,
                }
            )
    return entries


def _load_match_profiles(
    input_path: Path,
    team_query: str,
    *,
    abilities_path: Path | None = None,
    series_id_hint: str | None = None,
    event_hint: str | None = None,
) -> list[dict[str, Any]]:
    if _is_grid_event_file(input_path):
        game_profiles = parse_match_games(
            input_path,
            team_name=team_query,
            abilities_path=abilities_path,
        )
        out: list[dict[str, Any]] = []
        for prof in game_profiles:
            meta = _profile_meta(prof)
            if series_id_hint and not meta.get("seriesId"):
                meta["seriesId"] = series_id_hint
            if event_hint:
                meta["seriesEvent"] = event_hint
            out.append(prof)
        return out

    match_data = json.loads(input_path.read_text(encoding="utf-8"))
    if not isinstance(match_data, dict):
        raise ValueError(f"Input {input_path} is not a parsed GRID match object.")
    meta = _profile_meta(match_data)
    perspectives = meta.get("teamPerspectives")
    perspectives = perspectives if isinstance(perspectives, dict) else {}
    selected = next(
        (value for name, value in perspectives.items() if _norm(name) == _norm(team_query)),
        None,
    )
    base_team = meta.get("teamName") or meta.get("opponentTeam")
    if isinstance(selected, dict):
        selected_meta = _profile_meta(selected)
        match_data = {
            **selected,
            "meta": {**meta, **selected_meta},
        }
    elif base_team and _norm(_clean_team_name(base_team)) != _norm(_clean_team_name(team_query)):
        raise ValueError(
            f"Team {team_query!r} is not present in {input_path}; re-parse raw GRID with --team {team_query}."
        )
    if not isinstance(match_data.get("rounds"), list):
        raise ValueError(f"Input {input_path} has no parsed round profile; raw events are not re-aggregated JSON.")
    if series_id_hint and not _profile_meta(match_data).get("seriesId"):
        match_data.setdefault("meta", {})["seriesId"] = series_id_hint
    if event_hint:
        match_data.setdefault("meta", {})["seriesEvent"] = event_hint
    return [match_data]


def _load_match_profile(input_path: Path, team_query: str) -> dict[str, Any]:
    profiles = _load_match_profiles(input_path, team_query)
    return profiles[0]


def _match_identity(profile: dict[str, Any], input_path: Path) -> str:
    meta = _profile_meta(profile)
    series_id = meta.get("seriesId") or profile.get("seriesId")
    map_number = meta.get("mapNumber") or profile.get("mapNumber")
    if series_id is not None and map_number is not None:
        return f"series:{str(series_id).strip()}:map:{str(map_number).strip()}"
    match_id = meta.get("matchId") or profile.get("matchId")
    if match_id is not None and str(match_id).strip():
        return f"match:{str(match_id).strip()}"
    return f"path:{input_path.resolve()}"


def _profile_maps(profile: dict[str, Any]) -> list[str]:
    meta = _profile_meta(profile)
    found: list[str] = []
    meta_maps = meta.get("maps") if isinstance(meta.get("maps"), list) else []
    rounds = profile.get("rounds") if isinstance(profile.get("rounds"), list) else []
    for candidate in [*meta_maps, *[
        row.get("map") for row in rounds if isinstance(row, dict)
    ]]:
        if not isinstance(candidate, str) or not candidate.strip():
            continue
        if all(_norm(candidate) != _norm(existing) for existing in found):
            found.append(candidate.strip())
    return found


def _map_value(mapping: Any, map_name: str, default: Any = None) -> Any:
    if not isinstance(mapping, dict):
        return default
    return next((value for key, value in mapping.items() if _norm(key) == _norm(map_name)), default)


def _counter_agents_for_map(profile: dict[str, Any], map_name: str) -> list[str]:
    agent_map = _profile_meta(profile).get("counterTeamAgents")
    agents = _map_value(agent_map, map_name, [])
    if not isinstance(agents, list):
        return []
    return list(dict.fromkeys(normalize_agent_name(agent) for agent in agents if normalize_agent_name(agent)))


def _combine_profiles(
    profiles: list[tuple[Path, dict[str, Any]]],
) -> tuple[dict[str, Any], dict[str, dict[str, Any]]]:
    """Combine local profile rows in memory; these rows never enter the exported JSON."""
    combined_rounds: list[dict[str, Any]] = []
    combined_snipers: dict[str, dict[str, Any]] = {}
    map_round_totals: dict[str, dict[str, int]] = {}
    tier_totals: dict[str, dict[str, dict[str, int]]] = {}
    map_agents: dict[str, list[str]] = {}
    maps: list[str] = []
    round_number_lookup: dict[tuple[int, str, str], int] = {}
    next_round_number = 1

    for profile_index, (_, profile) in enumerate(profiles):
        meta = _profile_meta(profile)
        profile_maps = _profile_maps(profile)
        for map_name in profile_maps:
            if all(_norm(map_name) != _norm(existing) for existing in maps):
                maps.append(map_name)
            display_map = next((name for name in maps if _norm(name) == _norm(map_name)), map_name)
            totals = map_round_totals.setdefault(display_map, {"attack": 0, "defense": 0})
            source_totals = _map_value(meta.get("mapRoundTotals"), map_name, {})
            source_totals = source_totals if isinstance(source_totals, dict) else {}
            for side in ("attack", "defense"):
                side_value = source_totals.get(side)
                if isinstance(side_value, (int, float)) and side_value >= 0:
                    totals[side] += int(side_value)
            source_tiers = _map_value(meta.get("roundsByEconomyTier"), map_name, {})
            if isinstance(source_tiers, dict):
                side_tier_map = tier_totals.setdefault(display_map, {"attack": {}, "defense": {}})
                for side in ("attack", "defense"):
                    if not isinstance(source_tiers.get(side), dict):
                        continue
                    for tier, count in source_tiers[side].items():
                        if isinstance(count, (int, float)) and count >= 0:
                            side_tier_map[side][tier] = side_tier_map[side].get(tier, 0) + int(count)
            counter_agents = _counter_agents_for_map(profile, map_name)
            agent_list = map_agents.setdefault(display_map, [])
            agent_list.extend(agent for agent in counter_agents if agent not in agent_list)

        id_remap: dict[str, str] = {}
        source_snipers = profile.get("snipers") if isinstance(profile.get("snipers"), list) else []
        for sniper in source_snipers:
            if not isinstance(sniper, dict) or sniper.get("playerId") is None:
                continue
            old_id = str(sniper["playerId"])
            new_id = old_id
            existing = combined_snipers.get(new_id)
            if existing and _norm(existing.get("name")) != _norm(sniper.get("name")):
                new_id = f"match{profile_index + 1}:{old_id}"
            id_remap[old_id] = new_id
            if new_id not in combined_snipers:
                combined_snipers[new_id] = {**sniper, "playerId": new_id}

        rounds = profile.get("rounds") if isinstance(profile.get("rounds"), list) else []
        for source_round in rounds:
            if not isinstance(source_round, dict):
                continue
            row = dict(source_round)
            map_name = str(row.get("map") or (profile_maps[0] if profile_maps else "Unknown"))
            key = (profile_index, _norm(map_name), str(row.get("roundNumber", "unknown")))
            if key not in round_number_lookup:
                round_number_lookup[key] = next_round_number
                next_round_number += 1
            row["roundNumber"] = round_number_lookup[key]
            if row.get("sniperId") is not None:
                orig_sid = str(row["sniperId"])
                orig_sniper = next(
                    (s for s in source_snipers if isinstance(s, dict) and str(s.get("playerId")) == orig_sid),
                    None,
                )
                if orig_sniper and orig_sniper.get("agent"):
                    row["_aggregateSniperAgent"] = orig_sniper["agent"]
                row["sniperId"] = id_remap.get(orig_sid, orig_sid)
            row["_aggregateCounterTeamAgents"] = _counter_agents_for_map(profile, map_name)
            combined_rounds.append(row)

        # Parsed profiles can omit map totals; preserve a useful denominator from their known round rows.
        for map_name in profile_maps:
            display_map = next(name for name in maps if _norm(name) == _norm(map_name))
            totals = map_round_totals.setdefault(display_map, {"attack": 0, "defense": 0})
            for side in ("attack", "defense"):
                if not _map_value(meta.get("mapRoundTotals"), map_name):
                    round_keys = {
                        str(row.get("roundNumber"))
                        for row in rounds
                        if isinstance(row, dict)
                        and _norm(row.get("map")) == _norm(map_name)
                        and _norm(row.get("side")) == side
                        and row.get("roundNumber") is not None
                    }
                    totals[side] += len(round_keys)

    merged_meta = {
        "maps": maps,
        "mapRoundTotals": map_round_totals,
        "roundsByEconomyTier": tier_totals,
        "counterTeamAgents": map_agents,
    }
    return {"meta": merged_meta, "rounds": combined_rounds, "snipers": list(combined_snipers.values())}, map_agents


def _distinct_series_count(items: list[tuple[Path, dict[str, Any]]]) -> int:
    series_ids = {
        str(_profile_meta(profile).get("seriesId")).strip()
        for _, profile in items
        if _profile_meta(profile).get("seriesId") is not None
        and str(_profile_meta(profile).get("seriesId")).strip()
    }
    if series_ids:
        return len(series_ids)
    return len(items)


def _format_aggregate_breadth(match_count: int, series_count: int) -> str:
    if match_count <= 1:
        return "Single-match aggregate (n = 1 match)"
    if series_count > 1 and series_count != match_count:
        return f"Multi-match aggregate ({match_count} matches · {series_count} series)"
    return f"Multi-match aggregate (n = {match_count} matches)"


def _summarize_tournament_label(
    profiles: list[tuple[Path, dict[str, Any]]], explicit_tournament: str | None
) -> str:
    if explicit_tournament and explicit_tournament.strip():
        return explicit_tournament.strip()
    csv_events = list(
        dict.fromkeys(
            str(_profile_meta(profile).get("seriesEvent")).strip()
            for _, profile in profiles
            if _profile_meta(profile).get("seriesEvent")
            and str(_profile_meta(profile).get("seriesEvent")).strip()
        )
    )
    if len(csv_events) == 1:
        return csv_events[0]
    if len(csv_events) > 1:
        has_americas = any("vct americas" in ev.casefold() for ev in csv_events)
        has_masters = any("masters" in ev.casefold() for ev in csv_events)
        if has_americas and has_masters:
            return f"VCT Americas & Masters 2025 ({len(csv_events)} events)"
        if has_americas:
            return f"VCT Americas 2025 ({len(csv_events)} events)"
        return f"VCT 2025 ({len(csv_events)} events)"

    labels = list(
        dict.fromkeys(
            str(_profile_meta(profile).get("matchLabel")).strip()
            for _, profile in profiles
            if _profile_meta(profile).get("matchLabel")
            and str(_profile_meta(profile).get("matchLabel")).strip()
        )
    )
    if len(profiles) == 1 and labels:
        return labels[0]
    tournaments = list(
        dict.fromkeys(
            label.split("·", 1)[0].strip()
            for label in labels
            if label.split("·", 1)[0].strip()
        )
    )
    if len(tournaments) == 1:
        return tournaments[0]
    if len(tournaments) > 1:
        return f"VCT Series ({len(tournaments)} events)"
    return "VCT Americas (GRID Match)"


def _aggregate_map_slice(
    match_data: dict[str, Any],
    map_name: str,
    *,
    match_count: int,
    series_count: int | None = None,
    scout_mode: str,
    map_agents: dict[str, list[str]],
    wall_segments_by_map: dict[str, list[tuple[float, float, float, float]]],
) -> dict[str, Any]:
    resolved_series_count = match_count if series_count is None else series_count
    meta = _profile_meta(match_data)
    all_rounds = match_data.get("rounds", [])
    map_rounds = [r for r in all_rounds if _norm(r.get("map")) == _norm(map_name)]
    counter_agents = _map_value(map_agents, map_name, []) or []
    round_totals = _map_value(meta.get("mapRoundTotals"), map_name, {}) or {}
    tier_totals = _map_value(meta.get("roundsByEconomyTier"), map_name, {}) or {}
    sniper_map = {
        str(s.get("playerId")): s
        for s in match_data.get("snipers", [])
        if isinstance(s, dict) and s.get("playerId") is not None
    }
    sides: dict[str, Any] = {}
    for side_key, side_title in (("Attack", "attack"), ("Defense", "defense")):
        side_rounds = [r for r in map_rounds if _norm(r.get("side")) == side_title]
        side_tiers = tier_totals.get(side_title) if isinstance(tier_totals, dict) else None
        sides[side_key] = _aggregate_side_stats(
            match_data=match_data,
            map_name=map_name,
            side=side_title,
            side_rounds=side_rounds,
            total_side_rounds=int(round_totals.get(side_title, 0) or 0) if isinstance(round_totals, dict) else 0,
            tier_totals=side_tiers if isinstance(side_tiers, dict) else None,
            counter_agents=counter_agents,
            sniper_map=sniper_map,
            wall_segments=wall_segments_by_map.get(_norm(map_name), []),
            scout_mode=scout_mode,
            match_count=match_count,
        )
    return {
        "mapName": map_name,
        "matchCount": match_count,
        "seriesCount": resolved_series_count,
        "aggregateBreadth": _format_aggregate_breadth(match_count, resolved_series_count),
        "positionProvenanceSummary": _build_provenance_summary(map_rounds),
        "counterTeamAgents": counter_agents,
        "seriesContext": {
            "totalSeriesSniperRounds": len(all_rounds),
            "totalMapSniperRounds": len(map_rounds),
            "totalMapHeroDrops": sum(1 for row in map_rounds if isinstance(row.get("heroDrop"), dict)),
        },
        "sides": sides,
    }


def _opponent_summary(opponents: list[str]) -> str | None:
    if len(opponents) == 1:
        return opponents[0]
    if len(opponents) > 1:
        other_count = len(opponents) - 1
        other_label = "VCT opponent" if other_count == 1 else "VCT opponents"
        return f"{opponents[0]} + {other_count} {other_label}"
    return None


def export_aggregate_case_study(
    input_path: Path | list[Path] | tuple[Path, ...] | None = None,
    *,
    team_query: str = "MIBR",
    map_name: str | None = None,
    tournament: str | None = None,
    opponent_name: str | None = None,
    scout_mode: str = "opponent",
    series_csv: Path | str | None = None,
) -> dict[str, Any]:
    """Aggregate one or more local GRID match profiles without exporting raw rounds."""
    scout_mode = "self" if _norm(scout_mode) == "self" else "opponent"
    map_name = map_name.strip() if isinstance(map_name, str) and map_name.strip() else None

    input_specs: list[dict[str, Any]] = []
    if input_path is not None:
        raw_paths = (
            [Path(input_path)]
            if isinstance(input_path, (str, Path))
            else [Path(path) for path in input_path]
        )
        input_specs.extend({"path": path} for path in raw_paths)
    if series_csv is not None:
        input_specs.extend(_load_series_csv_entries(Path(series_csv), team_query))
    if not input_specs:
        raise ValueError("At least one --input file, --input-dir, or --series-csv is required.")

    loaded: list[tuple[Path, dict[str, Any], str]] = []
    seen: set[str] = set()
    for spec in input_specs:
        path = Path(spec["path"])
        try:
            profiles_for_input = _load_match_profiles(
                path,
                team_query,
                abilities_path=spec.get("abilities_path"),
                series_id_hint=spec.get("series_id"),
                event_hint=spec.get("event"),
            )
        except ValueError as exc:
            msg = str(exc)
            if (
                msg.startswith(f"Team {team_query!r} is not present")
                or msg.startswith(f"Team {team_query!r} was not found")
                or "No valid map rounds were found" in msg
            ):
                continue
            raise
        for profile in profiles_for_input:
            identity = _match_identity(profile, path)
            if identity in seen:
                continue
            seen.add(identity)
            loaded.append((path, profile, identity))
    if not loaded:
        raise ValueError(f"No distinct match profiles found for {team_query!r}.")

    if opponent_name:
        has_opponent_metadata = any(
            _profile_meta(item[1]).get(key)
            for item in loaded
            for key in ("opposingTeam", "vsTeam")
        )
        if has_opponent_metadata:
            opponent_query = _norm(opponent_name)
            filtered = [
                item for item in loaded
                if any(
                    _norm(_clean_team_name(_profile_meta(item[1]).get(key))) == opponent_query
                    for key in ("opposingTeam", "vsTeam")
                    if _profile_meta(item[1]).get(key)
                )
            ]
            if not filtered:
                raise ValueError(f"No selected matches for {team_query!r} face opponent {opponent_name!r}.")
            loaded = filtered

    profiles = [(path, profile) for path, profile, _ in loaded]
    match_count = len(profiles)
    series_count = _distinct_series_count(profiles)
    match_data, map_agents = _combine_profiles(profiles)
    combined_meta = _profile_meta(match_data)
    all_map_names = _profile_maps(match_data)
    if not all_map_names:
        all_map_names = [map_name.strip()] if map_name and map_name.strip() else ["Unknown"]
    map_profiles_by_name = {
        candidate: [
            (path, profile)
            for path, profile in profiles
            if any(_norm(candidate) == _norm(profile_map) for profile_map in _profile_maps(profile))
        ]
        for candidate in all_map_names
    }
    map_match_counts = {
        candidate: len(items) for candidate, items in map_profiles_by_name.items()
    }
    map_series_counts = {
        candidate: _distinct_series_count(items)
        for candidate, items in map_profiles_by_name.items()
    }
    if map_name and map_name.strip():
        selected_map = next(
            (name for name in all_map_names if _norm(name) == _norm(map_name)),
            None,
        )
        if selected_map is None:
            raise ValueError(f"Map {map_name!r} is not present in the selected match inputs.")
        output_maps = [selected_map]
        rollup_name = selected_map
    else:
        sniper_counts_by_map = {
            candidate: sum(
                1 for row in match_data.get("rounds", []) if _norm(row.get("map")) == _norm(candidate)
            )
            for candidate in all_map_names
        }
        output_maps = (
            all_map_names
            if len(all_map_names) <= 1
            else sorted(all_map_names, key=lambda name: (-sniper_counts_by_map.get(name, 0), name.casefold()))
        )
        rollup_name = "All Maps"

    floor_geo = _load_floor_geometry()
    wall_segments_by_map: dict[str, list[tuple[float, float, float, float]]] = {}
    for map_item in all_map_names:
        floor = floor_geo.get(_norm(map_item)) or {}
        wall_segments_by_map[_norm(map_item)] = _parse_wall_segments_svg(floor.get("clipPathD"))

    map_aggregates = {
        name: _aggregate_map_slice(
            match_data,
            name,
            match_count=map_match_counts.get(name, match_count),
            series_count=map_series_counts.get(name, series_count),
            scout_mode=scout_mode,
            map_agents=map_agents,
            wall_segments_by_map=wall_segments_by_map,
        )
        for name in output_maps
    }
    if map_name is None:
        all_rounds = match_data.get("rounds", [])
        all_counter_agents = list(dict.fromkeys(agent for agents in map_agents.values() for agent in agents))
        map_agents[rollup_name] = all_counter_agents
        combined_meta["mapRoundTotals"][rollup_name] = {
            side: sum(
                int((_map_value(combined_meta.get("mapRoundTotals"), map_item, {}) or {}).get(side, 0) or 0)
                for map_item in all_map_names
            )
            for side in ("attack", "defense")
        }
        combined_meta["roundsByEconomyTier"][rollup_name] = {
            side: {
                tier: sum(
                    int(((_map_value(combined_meta.get("roundsByEconomyTier"), map_item, {}) or {}).get(side, {}) or {}).get(tier, 0) or 0)
                    for map_item in all_map_names
                )
                for tier in ECONOMY_TIER_ORDER
            }
            for side in ("attack", "defense")
        }
        map_aggregates[rollup_name] = _aggregate_map_slice(
            match_data,
            rollup_name,
            match_count=match_count,
            series_count=series_count,
            scout_mode=scout_mode,
            map_agents=map_agents,
            wall_segments_by_map=wall_segments_by_map,
        )
        # The all-map rollup uses every map's rows; each row retains its own map for choke binding.
        all_rounds_by_side = {
            side: [row for row in all_rounds if _norm(row.get("side")) == side]
            for side in ("attack", "defense")
        }
        sniper_map = {
            str(s.get("playerId")): s
            for s in match_data.get("snipers", [])
            if isinstance(s, dict) and s.get("playerId") is not None
        }
        all_sides: dict[str, Any] = {}
        for side_key, side_title in (("Attack", "attack"), ("Defense", "defense")):
            tier_totals = combined_meta["roundsByEconomyTier"][rollup_name].get(side_title, {})
            all_sides[side_key] = _aggregate_side_stats(
                match_data=match_data,
                map_name=rollup_name,
                side=side_title,
                side_rounds=all_rounds_by_side[side_title],
                total_side_rounds=combined_meta["mapRoundTotals"][rollup_name][side_title],
                tier_totals=tier_totals,
                counter_agents=all_counter_agents,
                sniper_map=sniper_map,
                wall_segments=[],
                scout_mode=scout_mode,
                match_count=match_count,
            )
        map_aggregates[rollup_name]["sides"] = all_sides
        map_aggregates[rollup_name]["positionProvenanceSummary"] = _build_provenance_summary(all_rounds)
        map_aggregates[rollup_name]["seriesContext"] = {
            "totalSeriesSniperRounds": len(all_rounds),
            "totalMapSniperRounds": len(all_rounds),
            "totalMapHeroDrops": sum(1 for row in all_rounds if isinstance(row.get("heroDrop"), dict)),
        }

    primary = map_aggregates[rollup_name]
    report_profiles = profiles
    report_match_count = match_count
    report_series_count = series_count
    if map_name:
        report_profiles = map_profiles_by_name.get(rollup_name, profiles)
        report_match_count = map_match_counts.get(rollup_name, match_count)
        report_series_count = map_series_counts.get(rollup_name, series_count)
    opponents = sorted(
        {
            _clean_team_name(_profile_meta(profile).get("opposingTeam") or _profile_meta(profile).get("vsTeam"))
            for _, profile in report_profiles
            if _profile_meta(profile).get("opposingTeam") or _profile_meta(profile).get("vsTeam")
        },
        key=str.casefold,
    )
    if opponent_name and not opponents:
        opponents = [opponent_name.strip()]
    team_clean = _clean_team_name(
        _profile_meta(report_profiles[0][1]).get("teamName")
        or _profile_meta(report_profiles[0][1]).get("opponentTeam")
        or team_query
    )
    resolved_tournament = _summarize_tournament_label(report_profiles, tournament)
    result = {
        "dataMode": "aggregate_vct_case_study",
        "scoutMode": scout_mode,
        "licenseNotice": "Strictly aggregate summary statistics derived locally from GRID VCT telemetry; contains zero raw event feeds, round logs, or player coordinates.",
        "teamName": team_clean,
        "opponentName": _opponent_summary(opponents),
        "opponents": opponents,
        "matchCount": report_match_count,
        "seriesCount": report_series_count,
        "aggregateBreadth": _format_aggregate_breadth(report_match_count, report_series_count),
        "tournament": resolved_tournament,
        "mapName": rollup_name,
        "mapsIncluded": output_maps,
        "mapAggregates": map_aggregates,
        "seriesContext": primary["seriesContext"],
        "positionProvenanceSummary": primary["positionProvenanceSummary"],
        "counterTeamAgents": primary["counterTeamAgents"],
        "sides": primary["sides"],
    }
    return result


def _default_input_path() -> Path:
    for rel in (
        "data-local/mibr_2775970.json",
        "parser/output/mibr_2775970.json",
        "parser/fixtures/mibr_2775970.json",
    ):
        cand = PROJECT_ROOT / rel
        if cand.exists():
            return cand
    raise FileNotFoundError("Could not find mibr_2775970.json; pass --input <path>.")


def _input_files(input_paths: list[Path], input_dirs: list[Path]) -> list[Path]:
    candidates = list(input_paths)
    for directory in input_dirs:
        if not directory.exists():
            continue
        candidates.extend(
            path for path in directory.rglob("*")
            if path.is_file() and (path.name.lower().endswith((".jsonl.zst", ".jsonl", ".json")))
        )
    unique_paths: list[Path] = []
    seen: set[Path] = set()
    for path in candidates:
        resolved = path.expanduser().resolve()
        if resolved.is_file() and resolved not in seen:
            seen.add(resolved)
            unique_paths.append(resolved)
    return unique_paths


def _discover_team_names(path: Path) -> list[str]:
    if not _is_grid_event_file(path):
        try:
            profile = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return []
        if not isinstance(profile, dict):
            return []
        meta = _profile_meta(profile)
        names = [meta.get("teamName"), meta.get("opponentTeam"), meta.get("opposingTeam"), meta.get("vsTeam")]
        perspectives = meta.get("teamPerspectives")
        if isinstance(perspectives, dict):
            names.extend(perspectives.keys())
        return list(dict.fromkeys(_clean_team_name(name) for name in names if isinstance(name, str) and name.strip()))

    names: list[str] = []
    with open_jsonl(path) as source:
        for line in source:
            if not line.strip():
                continue
            try:
                envelope = json.loads(line)
            except json.JSONDecodeError:
                continue
            if not isinstance(envelope, dict):
                continue
            events = envelope.get("events") if isinstance(envelope.get("events"), list) else []
            if isinstance(envelope.get("event"), dict):
                events = [*events, envelope["event"]]
            for event in events:
                if not isinstance(event, dict):
                    continue
                for state in (event.get("seriesState"), event.get("seriesStateDelta")):
                    stack = [state]
                    while stack:
                        current = stack.pop()
                        if isinstance(current, dict):
                            teams = current.get("teams")
                            if isinstance(teams, dict):
                                team_rows = teams.values()
                            elif isinstance(teams, list):
                                team_rows = teams
                            else:
                                team_rows = []
                            for team in team_rows:
                                if isinstance(team, dict) and isinstance(team.get("name"), str):
                                    clean = _clean_team_name(team["name"])
                                    if clean not in names:
                                        names.append(clean)
                            stack.extend(current.values())
                        elif isinstance(current, list):
                            stack.extend(current)
    return names


def discover_matches(input_paths: list[Path]) -> list[dict[str, Any]]:
    """Return a ranked, aggregate-only inventory of teams and map samples."""
    team_paths: dict[str, tuple[str, list[Path]]] = {}
    for path in input_paths:
        for team in _discover_team_names(path):
            key = _norm(team)
            entry = team_paths.setdefault(key, (team, []))
            if path not in entry[1]:
                entry[1].append(path)
    result_rows: list[dict[str, Any]] = []
    for team, paths in team_paths.values():
        try:
            result = export_aggregate_case_study(paths, team_query=team)
        except (ValueError, KeyError, OSError, json.JSONDecodeError):
            continue
        for map_item in result.get("mapsIncluded", []):
            aggregate = result.get("mapAggregates", {}).get(map_item, {})
            sides = aggregate.get("sides", {})
            result_rows.append(
                {
                    "team": team,
                    "map": map_item,
                    "matches": result.get("matchCount", 0),
                    "attack": int((sides.get("Attack", {}).get("sampleSummary", {}) or {}).get("totalSniperRounds", 0) or 0),
                    "defense": int((sides.get("Defense", {}).get("sampleSummary", {}) or {}).get("totalSniperRounds", 0) or 0),
                    "heroDrops": sum(
                        int((sides.get(side, {}).get("heroDropSummary", {}) or {}).get("totalHeroDrops", 0) or 0)
                        for side in ("Attack", "Defense")
                    ),
                    "opponents": result.get("opponents", []),
                }
            )
    result_rows.sort(key=lambda row: (-(row["attack"] + row["defense"]), row["team"].casefold(), row["map"].casefold()))
    return result_rows


def print_discovery_table(rows: list[dict[str, Any]]) -> None:
    headers = ("Team", "Map", "Matches", "Attack Sniper Rds", "Defense Sniper Rds", "Hero-Drops", "Opponents")
    values = [
        (
            row["team"], row["map"], str(row["matches"]), str(row["attack"]), str(row["defense"]),
            str(row["heroDrops"]), ", ".join(row["opponents"]) or "—",
        )
        for row in rows
    ]
    widths = [max(len(headers[index]), *(len(row[index]) for row in values)) if values else len(headers[index]) for index in range(len(headers))]
    print(" | ".join(headers[index].ljust(widths[index]) for index in range(len(headers))))
    print("-+-".join("-" * width for width in widths))
    for row in values:
        print(" | ".join(row[index].ljust(widths[index]) for index in range(len(headers))))


def main() -> int:
    ap = argparse.ArgumentParser(
        description="Export a strictly license-safe aggregate VCT scouting case study JSON (zero raw GRID events or coordinates)."
    )
    ap.add_argument("--input", type=Path, action="append", default=[], help="Local parsed match JSON or raw GRID JSONL; repeat for batches")
    ap.add_argument("--input-dir", type=Path, action="append", default=[], help="Recursively scan a local directory for GRID JSONL and parsed JSON files")
    ap.add_argument("--series-csv", type=Path, default=None, help="GRID series.csv catalog to filter team series and stream .jsonl.zst feeds in memory")
    ap.add_argument("--discover", action="store_true", help="Print a local team/map inventory ranked by sniper sample size")
    ap.add_argument(
        "--output",
        type=Path,
        default=PROJECT_ROOT / "web" / "src" / "data" / "mibrAggregateCaseStudy.json",
        help="Output path for aggregate JSON",
    )
    ap.add_argument("--team", default="MIBR", help="Team display/filter name")
    ap.add_argument("--map", default=None, help="Optional map filter; omit for per-map slices plus an All Maps rollup")
    ap.add_argument("--tournament", default=None, help="Optional tournament/match label override")
    ap.add_argument("--opponent", default=None, help="Optional opposing team name")
    ap.add_argument("--mode", choices=("opponent", "self"), default="opponent", help="Coaching perspective (default: opponent)")
    args = ap.parse_args()

    input_dirs = list(args.input_dir)
    if args.discover:
        if not args.input and not args.input_dir and not args.series_csv:
            input_dirs.append(PROJECT_ROOT / "data-local")
        if os.environ.get("STL_DATA_DIR"):
            input_dirs.append(Path(os.environ["STL_DATA_DIR"]))
    input_paths = _input_files(args.input, input_dirs)
    if args.series_csv and not args.input and not args.input_dir and args.discover:
        entries = _load_series_csv_entries(args.series_csv, args.team)
        input_paths = [entry["path"] for entry in entries]
    if args.discover:
        print_discovery_table(discover_matches(input_paths))
        return 0
    if not input_paths and not args.series_csv:
        input_paths = [_default_input_path()]
    result = export_aggregate_case_study(
        input_paths or None,
        team_query=args.team,
        map_name=args.map,
        tournament=args.tournament,
        opponent_name=args.opponent,
        scout_mode=args.mode,
        series_csv=args.series_csv,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    rendered = json.dumps(result, indent=2, ensure_ascii=False)
    args.output.write_text(rendered + "\n", encoding="utf-8")
    print(f"Wrote aggregate case study ({len(rendered)} bytes) -> {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
