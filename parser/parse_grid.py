#!/usr/bin/env python3
"""Stream a GRID VALORANT series feed into a Parallax match profile."""

from __future__ import annotations

import argparse
import json
import math
import re
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any, Iterable

from compression import zstd

try:
    from parser.angle_classifier import build_round_angle_classification
except ImportError:
    from angle_classifier import build_round_angle_classification


PROJECT_ROOT = Path(__file__).resolve().parent.parent
MAP_DATA_PATH = PROJECT_ROOT / "web" / "src" / "data" / "valorantMaps.json"
WEAPON_TIERS = (
    ("Operator", "Odin", "Vandal", "Phantom", "Guardian", "Bulldog", "Outlaw"),
    ("Judge", "Spectre", "Ares", "Marshal", "Stinger", "Bucky"),
    ("Sheriff", "Ghost", "Frenzy", "Shorty"),
    ("Classic",),
)
VALID_KEPT_WEAPONS = tuple(weapon for tier in WEAPON_TIERS[1:] for weapon in tier)
OUTLAW_KEPT_WEAPONS = ("Classic", "Shorty", "Ghost", "Frenzy")
CANONICAL_SNIPER_WEAPONS = ("operator", "tour_de_force", "outlaw", "marshal")
SNIPER_PRIORITY = {
    weapon: rank
    for rank, weapon in enumerate(reversed(CANONICAL_SNIPER_WEAPONS), start=1)
}
SNIPER_DISPLAY_NAMES = {
    "operator": "Operator",
    "tour_de_force": "Tour de Force",
    "outlaw": "Outlaw",
    "marshal": "Marshal",
}
CANONICAL_ECONOMY_TIERS = ("eco", "force", "bonus", "full_buy")
RIFLE_OR_HEAVY_NAMES = {"vandal", "phantom", "odin", "guardian", "bulldog", "operator"}
MID_BUY_NAMES = {"spectre", "stinger", "judge", "bucky", "ares", "outlaw", "marshal"}
OPERATOR_NAMES = {"operator"}


def normalize_sniper_weapon(raw_value: Any) -> str | None:
    """Normalize a GRID weapon/ability identifier to a canonical sniper weapon, or None."""
    name = _as_name(raw_value)
    if not name:
        return None
    cleaned = re.sub(r"^(damagedealtsource|weapon|ability)[-_:\s]+", "", name.strip().casefold())
    token = re.sub(r"[\s\-_]+", " ", cleaned).strip()
    if not token:
        return None
    if "headhunter" in token or "head hunter" in token:
        return None
    if token == "operator" or "operator" in token.split():
        return "operator"
    if token == "outlaw" or "outlaw" in token.split():
        return "outlaw"
    if token == "marshal" or "marshal" in token.split():
        return "marshal"
    compact = token.replace(" ", "")
    if token == "tour de force" or "tour de force" in token or "tourdeforce" in compact:
        return "tour_de_force"
    return None


def pick_primary_sniper_weapon(weapons: Iterable[str]) -> str:
    """Select the highest-priority sniper weapon carried/used in a round."""
    best: str | None = None
    best_rank = 0
    for weapon in weapons:
        canonical = normalize_sniper_weapon(weapon)
        if not canonical:
            continue
        rank = SNIPER_PRIORITY.get(canonical, 0)
        if rank > best_rank:
            best = canonical
            best_rank = rank
    return best or "operator"


def normalize_economy_tier(raw_value: Any) -> str | None:
    """Normalize an explicit economy tier token into one of the 4 canonical values."""
    name = _as_name(raw_value)
    if not name:
        return None
    token = re.sub(r"[\s\-]+", "_", name.strip().casefold())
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
    return aliases.get(token)


def infer_economy_tier(
    sniper_weapon: str = "operator",
    player_loadout: float | int | None = None,
    inventory_names: Iterable[str] = (),
    round_number: int | None = None,
    explicit_tag: Any = None,
) -> str:
    """Infer economyTier from player loadout, armor, inventory, and weapon when team avg is unavailable."""
    explicit = normalize_economy_tier(explicit_tag)
    if explicit:
        return explicit

    if (
        isinstance(player_loadout, (int, float))
        and not isinstance(player_loadout, bool)
        and player_loadout >= 0
    ):
        if player_loadout < 2000:
            return "eco"
        if player_loadout < 3900:
            return "force"
        return "full_buy"

    inv_tokens = {str(item).strip().casefold() for item in inventory_names if item}
    canonical = normalize_sniper_weapon(sniper_weapon) or "operator"
    if canonical == "operator":
        return "full_buy"
    if canonical == "outlaw":
        return "force"
    if canonical == "marshal":
        has_heavy = "heavyshield" in inv_tokens or any(
            rifle in inv_tokens for rifle in RIFLE_OR_HEAVY_NAMES
        )
        has_light = "lightshield" in inv_tokens
        upgraded_pistol = any(
            sidearm in inv_tokens for sidearm in ("sheriff", "ghost", "frenzy")
        )
        if round_number in (1, 13):
            return "eco"
        return "force" if (has_heavy or has_light or upgraded_pistol) else "eco"

    # Tour de Force (0 cr ult): infer from companion weapons / armor / round
    if any(weapon in inv_tokens for weapon in RIFLE_OR_HEAVY_NAMES):
        return "full_buy"
    if any(weapon in inv_tokens for weapon in MID_BUY_NAMES) or "heavyshield" in inv_tokens:
        return "force"
    if inv_tokens:
        return "eco"
    if round_number in (1, 13):
        return "eco"
    if round_number in (2, 14):
        return "force"
    return "full_buy"


def classify_economy_tier(
    team_avg_loadout: float | None = None,
    round_number: int | None = None,
    won_prior_two_in_half: bool = False,
    explicit_tag: Any = None,
    sniper_weapon: str = "operator",
    player_loadout: float | int | None = None,
    inventory_names: Iterable[str] = (),
) -> str:
    """Classify a round into one of eco | force | bonus | full_buy (never None)."""
    explicit = normalize_economy_tier(explicit_tag)
    if explicit:
        return explicit

    if won_prior_two_in_half and round_number in (3, 15):
        return "bonus"

    if (
        isinstance(team_avg_loadout, (int, float))
        and not isinstance(team_avg_loadout, bool)
        and team_avg_loadout >= 0
    ):
        if team_avg_loadout < 2000:
            return "eco"
        if team_avg_loadout < 3900:
            return "force"
        return "full_buy"

    return infer_economy_tier(
        sniper_weapon=sniper_weapon,
        player_loadout=player_loadout,
        inventory_names=inventory_names,
        round_number=round_number,
        explicit_tag=explicit_tag,
    )


def open_jsonl(path: str | Path):
    """Open a plain or zstd-compressed JSONL stream as UTF-8 text."""
    path = Path(path)
    if path.suffix == ".zst":
        return zstd.open(path, "rt", encoding="utf-8")
    return path.open("rt", encoding="utf-8")


def read_map_data(path: str | Path = MAP_DATA_PATH) -> dict[str, Any]:
    with Path(path).open(encoding="utf-8") as source:
        return json.load(source)


def _map_key(map_name: str, maps_data: dict[str, Any]) -> str:
    for candidate in maps_data:
        if candidate.casefold() == map_name.casefold():
            return candidate
    raise ValueError(f"Map {map_name!r} is not present in valorantMaps.json")


def project_position(
    position: dict[str, float],
    map_name: str,
    maps_data: dict[str, Any] | None = None,
) -> dict[str, float]:
    """Project Unreal coordinates onto the official 0–100 minimap plane.

    VALORANT world X and Y are swapped for the minimap axes: world Y supplies
    minimap X, and world X supplies minimap Y.
    """
    maps_data = maps_data or read_map_data()
    map_info = maps_data[_map_key(map_name, maps_data)]
    transform = map_info["transform"]
    world_x = float(position["x"])
    world_y = float(position["y"])
    map_x = (
        world_y * transform["xMultiplier"] + transform["xScalarToAdd"]
    ) * 100
    map_y = (
        world_x * transform["yMultiplier"] + transform["yScalarToAdd"]
    ) * 100
    return {
        "x": round(min(100.0, max(0.0, map_x)), 2),
        "y": round(min(100.0, max(0.0, map_y)), 2),
    }


def nearest_callout(
    position: dict[str, float], map_name: str, maps_data: dict[str, Any]
) -> tuple[str, dict[str, float]]:
    map_info = maps_data[_map_key(map_name, maps_data)]
    callout = min(
        map_info["callouts"],
        key=lambda area: math.dist(
            (position["x"], position["y"]), (area["x"], area["y"])
        ),
    )
    super_region = str(callout.get("superRegionName", "")).strip()
    region = str(callout.get("regionName", "")).strip()
    label = " ".join(part for part in (super_region, region) if part)
    return label or region or super_region or "Unknown", {
        "x": round(float(callout["x"]), 2),
        "y": round(float(callout["y"]), 2),
    }


def is_weak_anchor(dropper_area: str, sniper_area: str) -> bool:
    """Return whether the Operator dropper and recipient occupy different zones."""

    def zone(area: str) -> str:
        words = area.casefold().replace("/", " ").split()
        return words[0] if words else ""

    return bool(zone(dropper_area)) and zone(dropper_area) != zone(sniper_area)


def _read_abilities(path: str | Path | None) -> dict[str, dict[str, Any]]:
    if path is None:
        return {}
    abilities: dict[str, dict[str, Any]] = {}
    with open_jsonl(path) as source:
        for line in source:
            if not line.strip():
                continue
            row = json.loads(line)
            if row.get("in_grid") and row.get("grid_event_id"):
                abilities[str(row["grid_event_id"])] = row
    return abilities


def _as_name(value: Any) -> str | None:
    if isinstance(value, dict):
        value = value.get("name") or value.get("id")
    if value is None:
        return None
    return str(value)


def _canonical_agent(value: Any) -> str | None:
    name = _as_name(value)
    if not name:
        return None
    name = name.strip()
    if name.casefold().replace("/", "") == "kayo":
        return "KAY/O"
    return name.title()


def _sniper_metadata(player_id: str, player: dict[str, Any]) -> dict[str, str]:
    return {
        "name": player.get("name") or player_id,
        "agent": _canonical_agent(player.get("agent")) or "Unknown",
    }


def _items(inventory: Any) -> list[dict[str, Any]]:
    if isinstance(inventory, dict):
        inventory = inventory.get("items", [])
    if not isinstance(inventory, list):
        return []
    return [item for item in inventory if isinstance(item, dict)]


def _inventory_names(player: dict[str, Any]) -> list[str]:
    inventory = player.get("inventory")
    if inventory is None:
        inventory = player.get("inventory_items")
    if isinstance(inventory, list):
        items = inventory
    else:
        items = _items(inventory)
    names = []
    for item in items:
        name = (
            _as_name(item.get("name") or item.get("id"))
            if isinstance(item, dict)
            else str(item) if item is not None else None
        )
        if name:
            names.append(name)
    return names


def _sniper_weapons_in_player(player: dict[str, Any]) -> list[str]:
    found = []
    for name in _inventory_names(player):
        canonical = normalize_sniper_weapon(name)
        if canonical and canonical not in found:
            found.append(canonical)
    return found


def _has_operator(player: dict[str, Any]) -> bool:
    return "operator" in _sniper_weapons_in_player(player)


def _timestamp(value: str | None) -> datetime | None:
    if not value:
        return None
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def _round_number(round_id: Any) -> int | None:
    if round_id is None:
        return None
    suffix = str(round_id).rsplit("-", 1)[-1]
    return int(suffix) if suffix.isdigit() else None


def _game_from_state(state: Any, game_id: str | None) -> dict[str, Any] | None:
    if not isinstance(state, dict):
        return None
    if game_id and str(state.get("id")) == game_id and isinstance(
        state.get("teams"), list
    ):
        return state
    games = state.get("games")
    if isinstance(games, list):
        for game in games:
            if isinstance(game, dict) and str(game.get("id")) == game_id:
                return game
    return None


def _player_state(round_data: dict[str, Any], player: dict[str, Any], team=None):
    player_id = player.get("id")
    if player_id is None:
        return None
    player_id = str(player_id)
    current = round_data["players"].setdefault(
        player_id,
        {
            "id": player_id,
            "team_id": None,
            "team_name": None,
            "side": None,
            "name": None,
            "agent": None,
            "position": None,
            "inventory": [],
            "money": None,
            "loadout_value": None,
        },
    )
    if team:
        team_id = str(team.get("id")) if team.get("id") is not None else None
        team_name = team.get("name")
        if team_id:
            current["team_id"] = team_id
            round_data["teams"].setdefault(
                team_id,
                {"id": team_id, "name": team_name, "side": team.get("side")},
            )
        if team_name:
            current["team_name"] = team_name
        if team.get("side"):
            current["side"] = str(team["side"]).casefold()
    for field in ("teamId", "team_id"):
        if player.get(field) is not None:
            current["team_id"] = str(player[field])
    for field in ("name",):
        if player.get(field):
            current[field] = str(player[field])
    character = player.get("character")
    if character:
        current["agent"] = _canonical_agent(character)
    if player.get("money") is not None:
        current["money"] = player["money"]
    loadout_value = player.get("loadoutValue", player.get("loadout_value"))
    if loadout_value is not None:
        current["loadout_value"] = loadout_value
    position = player.get("position")
    if (
        isinstance(position, dict)
        and isinstance(position.get("x"), (int, float))
        and isinstance(position.get("y"), (int, float))
    ):
        current["position"] = {
            "x": float(position["x"]),
            "y": float(position["y"]),
        }
    inventory = player.get("inventory")
    if isinstance(inventory, dict):
        items = _items(inventory)
        # A partial removal contains only an ID and an empty state path; don't
        # let that erase the last complete inventory snapshot.
        if any(item.get("name") for item in items) or not items:
            current["inventory"] = [
                {
                    "id": str(item.get("id", "")),
                    "name": _as_name(item.get("name") or item.get("id")),
                    "equipped": item.get("equipped", 0),
                    "stashed": item.get("stashed", 0),
                }
                for item in items
            ]
    return current


def _update_round_from_game(
    round_data: dict[str, Any], game_state: dict[str, Any] | None
) -> None:
    if not isinstance(game_state, dict):
        return
    map_name = (game_state.get("map") or {}).get("name")
    if map_name:
        round_data["map"] = str(map_name)
    clock = game_state.get("clock")
    if isinstance(clock, dict) and isinstance(clock.get("currentSeconds"), (int, float)):
        round_data["clock"] = float(clock["currentSeconds"])
        round_data["clock_ticks_backwards"] = bool(clock.get("ticksBackwards", True))
    if round_data.get("live") and (
        game_state.get("bombPlanted") is True or game_state.get("spikePlanted") is True
    ):
        round_data["spike_planted"] = True
        if round_data.get("plant_time_sec") is None:
            explicit_plant = game_state.get("plantTimeSec", game_state.get("bombPlantedAt"))
            if isinstance(explicit_plant, (int, float)) and not isinstance(explicit_plant, bool):
                round_data["plant_time_sec"] = max(0.0, float(explicit_plant))
    if round_data.get("live"):
        for objective in game_state.get("objectives", []) or []:
            if not isinstance(objective, dict):
                continue
            obj_type = str(objective.get("type") or objective.get("id") or "").casefold()
            if "plantbomb" in obj_type and (
                bool(objective.get("completed"))
                or (isinstance(objective.get("completionCount"), (int, float)) and objective["completionCount"] >= 1)
            ):
                round_data["spike_planted"] = True
    for team in game_state.get("teams", []):
        if not isinstance(team, dict):
            continue
        team_id = str(team["id"]) if team.get("id") is not None else None
        if team_id:
            round_data["teams"].setdefault(
                team_id,
                {"id": team_id, "name": team.get("name"), "side": team.get("side")},
            )
            saved_team = round_data["teams"][team_id]
            if team.get("name"):
                saved_team["name"] = team["name"]
            if team.get("side"):
                saved_team["side"] = str(team["side"]).casefold()
            team_loadout = team.get("loadoutValue", team.get("loadout_value"))
            if isinstance(team_loadout, (int, float)) and not isinstance(team_loadout, bool):
                saved_team["loadout_value"] = float(team_loadout)
            for eco_field in ("economyTier", "economy_tier", "economyType", "buyType"):
                eco_val = normalize_economy_tier(team.get(eco_field))
                if eco_val:
                    saved_team["explicit_economy_tier"] = eco_val
        for player in team.get("players", []):
            if isinstance(player, dict):
                _player_state(round_data, player, team)


def _update_direct_player(
    round_data: dict[str, Any], participant: dict[str, Any] | None
) -> None:
    if not isinstance(participant, dict) or participant.get("type") != "player":
        return
    state = participant.get("state") or {}
    delta = participant.get("stateDelta") or {}
    if not isinstance(state, dict):
        state = {}
    if not isinstance(delta, dict):
        delta = {}
    combined = dict(delta)
    combined.update({key: value for key, value in state.items() if value is not None})
    combined.setdefault("id", participant.get("id"))
    _player_state(round_data, combined)


def _game_clock(state: dict[str, Any] | None, game_id: str) -> dict[str, Any] | None:
    game = _game_from_state(state, game_id)
    clock = game.get("clock") if game else None
    return clock if isinstance(clock, dict) else None


def _time_seconds(round_data: dict[str, Any], clock: float | None, at: str | None) -> float:
    start_clock = round_data.get("clock_start")
    if clock is not None and start_clock is not None:
        if round_data.get("clock_ticks_backwards", True):
            elapsed = start_clock - clock
        else:
            elapsed = clock - start_clock
        return round(max(0.0, elapsed), 2)
    start_at = _timestamp(round_data.get("freezetime_end_at"))
    event_at = _timestamp(at)
    if start_at and event_at:
        return round(max(0.0, (event_at - start_at).total_seconds()), 2)
    return 0.0


def _record_sniper_weapon(
    round_data: dict[str, Any], player_id: str | None, raw_weapon: Any
) -> str | None:
    if not player_id:
        return None
    canonical = normalize_sniper_weapon(raw_weapon)
    if not canonical:
        return None
    round_data["op_users"].add(player_id)
    round_data["op_holders"].add(player_id)
    round_data["sniper_weapons_by_player"][player_id].add(canonical)
    return canonical


def _weapons_from_event(event: dict[str, Any], player_id: str) -> list[str]:
    weapons: list[str] = []
    actor = event.get("actor") or {}
    state = actor.get("state") or {}
    state_delta = actor.get("stateDelta") or {}

    for container in (
        state,
        state.get("game") if isinstance(state.get("game"), dict) else {},
        state_delta,
        state_delta.get("game") if isinstance(state_delta.get("game"), dict) else {},
    ):
        if not isinstance(container, dict):
            continue
        for field in ("weapon", "weaponName", "weapon_name"):
            if container.get(field):
                name = _as_name(container[field])
                if name and name not in weapons:
                    weapons.append(name)
        for source in container.get("damageDealtSources", []) or []:
            if isinstance(source, dict):
                name = _as_name(source.get("source") or source.get("id"))
                if name and name not in weapons:
                    weapons.append(name)
        for weapon in (container.get("weaponKills") or {}):
            if weapon and str(weapon) not in weapons:
                weapons.append(str(weapon))

    series_delta = state_delta.get("series") if isinstance(state_delta, dict) else None
    if isinstance(series_delta, dict):
        for weapon in (series_delta.get("weaponKills") or {}):
            if weapon and str(weapon) not in weapons:
                weapons.append(str(weapon))

    delta = event.get("seriesStateDelta") or {}
    for game in delta.get("games", []) if isinstance(delta, dict) else []:
        if not isinstance(game, dict):
            continue
        for team in game.get("teams", []) or []:
            if not isinstance(team, dict):
                continue
            for player in team.get("players", []) or []:
                if str(player.get("id")) != player_id:
                    continue
                for source in player.get("damageDealtSources", []) or []:
                    if isinstance(source, dict):
                        name = _as_name(source.get("source") or source.get("id"))
                        if name and name not in weapons:
                            weapons.append(name)
                for weapon in (player.get("weaponKills") or {}):
                    if weapon and str(weapon) not in weapons:
                        weapons.append(str(weapon))
            for source in team.get("damageDealtSources", []) or []:
                if isinstance(source, dict):
                    name = _as_name(source.get("source") or source.get("id"))
                    if name and name not in weapons:
                        weapons.append(name)
    return weapons


def _weapon_from_event(event: dict[str, Any], player_id: str) -> str | None:
    weapons = _weapons_from_event(event, player_id)
    return weapons[0] if weapons else None


def _abilities_from_event(
    event: dict[str, Any],
    player_id: str,
    supplement: dict[str, Any] | None = None,
) -> list[tuple[str | None, str | None]]:
    """Return list of (ability_name_or_id, slot) triggered in an ability event."""
    found: list[tuple[str | None, str | None]] = []
    if supplement:
        found.append((_as_name(supplement.get("ability")), _as_name(supplement.get("slot"))))

    actor = event.get("actor") or {}
    for container in (
        actor.get("state") or {},
        actor.get("stateDelta") or {},
        ((actor.get("state") or {}).get("game") or {}),
        ((actor.get("stateDelta") or {}).get("game") or {}),
    ):
        if not isinstance(container, dict):
            continue
        ab_field = container.get("ability")
        if ab_field:
            found.append((_as_name(ab_field), _as_name(container.get("slot"))))
        for ab in container.get("abilities") or []:
            if isinstance(ab, dict):
                found.append(
                    (
                        _as_name(ab.get("name") or ab.get("id")),
                        _as_name(ab.get("slot") or ab.get("type")),
                    )
                )

    delta = event.get("seriesStateDelta") or {}
    for game in delta.get("games", []) if isinstance(delta, dict) else []:
        if not isinstance(game, dict):
            continue
        for team in game.get("teams", []) or []:
            for player in team.get("players", []) or []:
                if str(player.get("id")) != player_id:
                    continue
                for ab in player.get("abilities") or []:
                    if isinstance(ab, dict):
                        found.append(
                            (
                                _as_name(ab.get("name") or ab.get("id")),
                                _as_name(ab.get("slot") or ab.get("type")),
                            )
                        )
    return found


def _kept_weapon(player: dict[str, Any]) -> str:
    available = {name.casefold() for name in _inventory_names(player)}
    for tier in WEAPON_TIERS:
        for weapon in tier:
            if weapon.casefold() in available:
                return weapon
    return ""


def _economy_snapshot(round_data: dict[str, Any]) -> dict[str, dict[str, Any]]:
    snapshot = {}
    for player_id, player in round_data["players"].items():
        items = _inventory_names(player)
        snipers = _sniper_weapons_in_player({"inventory_items": items})
        snapshot[player_id] = {
            "team_id": player.get("team_id"),
            "team_name": player.get("team_name"),
            "name": player.get("name"),
            "agent": player.get("agent"),
            "money": player.get("money"),
            "loadout_value": player.get("loadout_value"),
            "inventory_items": items,
            "has_operator": "operator" in snipers,
            "has_outlaw": "outlaw" in snipers,
            "position": dict(player["position"]) if player.get("position") else None,
        }
    return snapshot


def _net_in(start: dict[str, Any], end: dict[str, Any]) -> float | None:
    values = (
        start.get("money"),
        end.get("money"),
        start.get("loadout_value"),
        end.get("loadout_value"),
    )
    if any(not isinstance(value, (int, float)) or isinstance(value, bool) for value in values):
        return None
    spent = start["money"] - end["money"]
    return (end["loadout_value"] - start["loadout_value"]) - spent


def _same_team(first: dict[str, Any], second: dict[str, Any]) -> bool:
    if first.get("team_id") is not None and second.get("team_id") is not None:
        return str(first["team_id"]) == str(second["team_id"])
    first_name = str(first.get("team_name") or "").casefold()
    second_name = str(second.get("team_name") or "").casefold()
    return bool(first_name) and first_name == second_name


def _detect_hero_drops(
    start_snapshot: dict[str, dict[str, Any]],
    end_snapshot: dict[str, dict[str, Any]],
) -> dict[str, dict[str, Any]]:
    """Detect economy-breaking teammate Sniper Hero-Drops.

    - Operator (4,700 cr): dropper holds a weapon in VALID_KEPT_WEAPONS (sidearm / SMG / shotgun / Marshal).
    - Outlaw (2,400 cr): dropper holds strictly a starter/light sidearm (Classic, Shorty, Ghost, Frenzy).
    - Marshal (950 cr) and Tour de Force (non-droppable ult) NEVER qualify.
    """
    hero_drops = {}
    for sniper_id, sniper_end in end_snapshot.items():
        sniper_start = start_snapshot.get(sniper_id)
        if sniper_start is None:
            continue

        gained_operator = (
            bool(sniper_end.get("has_operator")) and not bool(sniper_start.get("has_operator"))
        )
        gained_outlaw = (
            not gained_operator
            and bool(sniper_end.get("has_outlaw"))
            and not bool(sniper_start.get("has_outlaw"))
            and not bool(sniper_start.get("has_operator"))
        )
        if not (gained_operator or gained_outlaw):
            continue

        dropped_weapon = "Operator" if gained_operator else "Outlaw"
        weapon_cost = 4700 if gained_operator else 2400
        min_transfer = 2500 if gained_operator else 1400
        allowed_kept = VALID_KEPT_WEAPONS if gained_operator else OUTLAW_KEPT_WEAPONS
        lost_flag = "has_operator" if gained_operator else "has_outlaw"

        receiver_net_in = _net_in(sniper_start, sniper_end)
        starting_money = sniper_start.get("money")
        if not (
            (receiver_net_in is not None and receiver_net_in >= min_transfer)
            or (
                isinstance(starting_money, (int, float))
                and not isinstance(starting_money, bool)
                and starting_money < weapon_cost
            )
        ):
            continue

        candidates: list[tuple[float, str, dict[str, Any], str]] = []
        for dropper_id, dropper_end in end_snapshot.items():
            dropper_start = start_snapshot.get(dropper_id)
            if (
                dropper_start is None
                or dropper_id == sniper_id
                or not _same_team(sniper_end, dropper_end)
            ):
                continue
            dropper_net_in = _net_in(dropper_start, dropper_end)
            lost_sniper = bool(dropper_start.get(lost_flag)) and not bool(dropper_end.get(lost_flag))
            if not (
                (dropper_net_in is not None and dropper_net_in <= -min_transfer)
                or lost_sniper
            ):
                continue
            kept_weapon = _kept_weapon(
                {"inventory_items": dropper_end.get("inventory_items", [])}
            )
            if not kept_weapon:
                continue
            candidates.append(
                (
                    dropper_net_in if dropper_net_in is not None else float("inf"),
                    dropper_id,
                    dropper_end,
                    kept_weapon,
                )
            )

        if not candidates:
            continue
        _, dropper_id, dropper_end, kept_weapon = min(
            candidates, key=lambda row: (row[0], row[1])
        )
        if kept_weapon not in allowed_kept:
            continue
        hero_drops[sniper_id] = {
            "dropper_id": dropper_id,
            "dropper_team_id": dropper_end.get("team_id"),
            "dropper_name": dropper_end.get("name"),
            "dropper_agent": dropper_end.get("agent"),
            "dropped_weapon": dropped_weapon,
            "kept_weapon": kept_weapon,
        }
    return hero_drops


def _extract_event_positions(
    event: dict[str, Any], game_id: str
) -> dict[str, dict[str, float]]:
    positions: dict[str, dict[str, float]] = {}

    def _capture(player_id: Any, pos: Any) -> None:
        if (
            player_id is not None
            and isinstance(pos, dict)
            and isinstance(pos.get("x"), (int, float))
            and not isinstance(pos.get("x"), bool)
            and isinstance(pos.get("y"), (int, float))
            and not isinstance(pos.get("y"), bool)
        ):
            positions[str(player_id)] = {
                "x": float(pos["x"]),
                "y": float(pos["y"]),
            }

    for state in (event.get("seriesState"), event.get("seriesStateDelta")):
        game_slice = _game_from_state(state, game_id)
        if not isinstance(game_slice, dict):
            continue
        for team in game_slice.get("teams", []) or []:
            if not isinstance(team, dict):
                continue
            for player in team.get("players", []) or []:
                if isinstance(player, dict):
                    _capture(player.get("id"), player.get("position"))

    for key in ("actor", "target"):
        participant = event.get(key)
        if not isinstance(participant, dict) or participant.get("type") not in (None, "player"):
            continue
        pid = participant.get("id")
        for container_key in ("state", "stateDelta"):
            container = participant.get(container_key)
            if not isinstance(container, dict):
                continue
            _capture(pid, container.get("position"))
            game_sub = container.get("game")
            if isinstance(game_sub, dict):
                _capture(pid, game_sub.get("position"))

    return positions


def _position_for(round_data: dict[str, Any], player_id: str | None):
    if player_id is None:
        return None
    player = round_data["players"].get(str(player_id))
    return player.get("position") if player else None


def _register_contact(
    round_data: dict[str, Any],
    player_id: str,
    opponent_id: str,
    event_type: str,
    at: str | None,
    time_sec: float,
) -> None:
    if player_id in round_data["contacts"]:
        return
    round_data["contacts"][player_id] = {
        "opponent_id": opponent_id,
        "event_type": event_type,
        "at": at,
        "time_sec": time_sec,
        "position": _position_for(round_data, player_id),
        "opponent_position": _position_for(round_data, opponent_id),
    }


def _new_round(
    game: dict[str, Any],
    number: int,
    game_state: dict[str, Any],
    at: str | None,
) -> dict[str, Any]:
    round_data = {
        "game_id": game["id"],
        "round_number": number,
        "map": game.get("map"),
        "started_at": at,
        "freezetime_end_at": None,
        "clock": None,
        "clock_start": None,
        "clock_ticks_backwards": True,
        "teams": {},
        "players": {},
        "winner_team_id": None,
        "live": False,
        "op_holders": set(),
        "op_users": set(),
        "sniper_weapons_by_player": defaultdict(set),
        "team_loadouts": {},
        "explicit_economy_tier": None,
        "won_prior_two_in_half": False,
        "economy_tier": None,
        "contacts": {},
        "first_contact_positions": {},
        "post_contact_positions": {},
        "ability_events": defaultdict(list),
        "kills": [],
        "hero_drops": {},
        "economy_start": {},
        "economy_end": {},
        "spike_planted": False,
        "plant_time_sec": None,
        "postfreeze_positions": {},
        "spawn_positions": {},
        "freezetime_end_positions": {},
        "ability_anchor_positions": {},
    }
    _update_round_from_game(round_data, game_state)
    round_data["map"] = round_data.get("map") or game.get("map")
    return round_data


def _apply_event(
    event: dict[str, Any],
    event_type: str,
    at: str | None,
    game_id: str,
    round_data: dict[str, Any] | None,
    abilities: dict[str, dict[str, Any]],
) -> None:
    if round_data is None:
        return
    actor = event.get("actor") or {}
    target = event.get("target") or {}
    _update_direct_player(round_data, actor)
    _update_direct_player(round_data, target)
    for state in (event.get("seriesState"), event.get("seriesStateDelta")):
        game_slice = _game_from_state(state, game_id)
        _update_round_from_game(round_data, game_slice)
        if isinstance(game_slice, dict):
            for eco_field in ("economyTier", "economy_tier", "economyType", "buyType"):
                eco_val = normalize_economy_tier(game_slice.get(eco_field))
                if eco_val:
                    round_data["explicit_economy_tier"] = eco_val

    supplement = abilities.get(str(event.get("id")))
    if supplement:
        player_id = str(supplement.get("player_id", ""))
        position = (supplement.get("interpolated") or {}).get("position") or {}
        if player_id and isinstance(position.get("x"), (int, float)):
            _player_state(
                round_data,
                {"id": player_id, "position": position},
            )

    clock = _game_clock(event.get("seriesState"), game_id)
    if clock and isinstance(clock.get("currentSeconds"), (int, float)):
        round_data["clock"] = float(clock["currentSeconds"])
        round_data["clock_ticks_backwards"] = bool(clock.get("ticksBackwards", True))

    if event_type == "round-started-freezetime":
        round_data["economy_start"] = _economy_snapshot(round_data)
        round_data["spawn_positions"].update(_extract_event_positions(event, game_id))

    if event_type == "round-ended-freezetime":
        round_data["economy_end"] = _economy_snapshot(round_data)
        round_data["hero_drops"] = _detect_hero_drops(
            round_data["economy_start"], round_data["economy_end"]
        )
        for tid, team_info in round_data["teams"].items():
            team_players = [
                p
                for p in round_data["players"].values()
                if p.get("team_id") == tid
            ]
            loadouts = [
                float(p["loadout_value"])
                for p in team_players
                if isinstance(p.get("loadout_value"), (int, float))
                and not isinstance(p.get("loadout_value"), bool)
            ]
            if loadouts:
                round_data["team_loadouts"][tid] = sum(loadouts) / len(loadouts)
            elif (
                isinstance(team_info.get("loadout_value"), (int, float))
                and not isinstance(team_info.get("loadout_value"), bool)
            ):
                round_data["team_loadouts"][tid] = float(
                    team_info["loadout_value"]
                ) / (len(team_players) or 5)
            if team_info.get("explicit_economy_tier"):
                round_data["explicit_economy_tier"] = team_info["explicit_economy_tier"]
        round_data["live"] = True
        round_data["freezetime_end_at"] = at
        round_data["clock_start"] = round_data.get("clock")
        freezetime_positions = _extract_event_positions(event, game_id)
        for player_id, pos in freezetime_positions.items():
            spawn_pos = round_data["spawn_positions"].get(player_id)
            if spawn_pos is None or pos != spawn_pos:
                round_data["freezetime_end_positions"][player_id] = dict(pos)
        for player_id, player in round_data["players"].items():
            for canonical_sniper in _sniper_weapons_in_player(player):
                _record_sniper_weapon(round_data, player_id, canonical_sniper)
            if player.get("position"):
                round_data["postfreeze_positions"][player_id] = player["position"]

    if not round_data["live"]:
        return

    actor_id = str(actor.get("id")) if actor.get("id") is not None else None
    target_id = str(target.get("id")) if target.get("id") is not None else None
    event_cf = event_type.casefold()
    is_plant_completed = event_type in (
        "player-completed-plantBomb",
        "team-completed-plantBomb",
    ) or ("plantbomb" in event_cf and "completed" in event_cf)
    if is_plant_completed:
        round_data["spike_planted"] = True
        if round_data["plant_time_sec"] is None:
            round_data["plant_time_sec"] = _time_seconds(
                round_data, round_data.get("clock"), at
            )

    if event_type == "player-used-ability" and actor_id:
        actor_player = round_data["players"].get(actor_id, {})
        ab_time = _time_seconds(round_data, round_data.get("clock"), at)
        if (
            actor_id not in round_data["contacts"]
            and actor_id not in round_data["ability_anchor_positions"]
        ):
            ab_pos = _extract_event_positions(event, game_id).get(actor_id)
            if ab_pos is None and supplement:
                supp_pos = (supplement.get("interpolated") or {}).get("position")
                if (
                    isinstance(supp_pos, dict)
                    and isinstance(supp_pos.get("x"), (int, float))
                    and isinstance(supp_pos.get("y"), (int, float))
                ):
                    ab_pos = {"x": float(supp_pos["x"]), "y": float(supp_pos["y"])}
            if ab_pos is not None:
                round_data["ability_anchor_positions"][actor_id] = {
                    "pos": dict(ab_pos),
                    "event_type": event_type,
                    "time_sec": ab_time,
                }
        for ab_name, ab_slot in _abilities_from_event(event, actor_id, supplement):
            if ab_name:
                round_data["ability_events"][actor_id].append(
                    {
                        "name": str(ab_name).casefold(),
                        "slot": str(ab_slot or "").casefold(),
                        "time_sec": ab_time,
                    }
                )
            if ab_name and "headhunter" in ab_name.casefold():
                continue
            is_chamber_ult = (
                str(actor_player.get("agent") or "").casefold() == "chamber"
                and str(ab_slot or "").strip().casefold()
                in ("ultimate", "ult", "ability4", "x")
            )
            if normalize_sniper_weapon(ab_name) == "tour_de_force" or is_chamber_ult:
                _record_sniper_weapon(round_data, actor_id, "tour_de_force")
                live_pos = _position_for(round_data, actor_id)
                if live_pos:
                    round_data["postfreeze_positions"].setdefault(
                        actor_id, dict(live_pos)
                    )

    if event_type in ("player-pickedUp-item", "player-purchased-item") and actor_id:
        actor_player = round_data["players"].get(actor_id, {})
        for canonical_sniper in _sniper_weapons_in_player(actor_player):
            _record_sniper_weapon(round_data, actor_id, canonical_sniper)
        for container in (
            target.get("state") or {},
            target.get("stateDelta") or {},
            actor.get("state") or {},
            actor.get("stateDelta") or {},
        ):
            if isinstance(container, dict):
                for key in ("name", "id", "item", "weapon", "weaponName"):
                    if container.get(key):
                        _record_sniper_weapon(round_data, actor_id, container[key])
        if actor_id in round_data["op_users"]:
            live_pos = _position_for(round_data, actor_id)
            if live_pos:
                round_data["postfreeze_positions"].setdefault(actor_id, dict(live_pos))

    if event_type == "player-killed-player":
        round_data["kills"].append(
            {
                "killer_id": actor_id,
                "victim_id": target_id,
                "time_sec": _time_seconds(round_data, round_data.get("clock"), at),
            }
        )

    if event_type in ("player-damaged-player", "player-killed-player"):
        if actor_id:
            for weapon_name in _weapons_from_event(event, actor_id):
                _record_sniper_weapon(round_data, actor_id, weapon_name)
        if actor_id and target_id:
            actor_player = round_data["players"].get(actor_id, {})
            target_player = round_data["players"].get(target_id, {})
            if actor_player.get("team_id") != target_player.get("team_id"):
                for player_id in (actor_id, target_id):
                    position = _position_for(round_data, player_id)
                    if position and player_id not in round_data["first_contact_positions"]:
                        round_data["first_contact_positions"][player_id] = dict(position)
                for sniper_id, opponent_id in ((actor_id, target_id), (target_id, actor_id)):
                    if sniper_id in round_data["op_users"]:
                        _register_contact(
                            round_data,
                            sniper_id,
                            opponent_id,
                            event_type,
                            at,
                            _time_seconds(round_data, round_data.get("clock"), at),
                        )

    if round_data["contacts"]:
        ev_time = _time_seconds(round_data, round_data.get("clock"), at)
        for tracked_id, contact_info in round_data["contacts"].items():
            if contact_info["time_sec"] <= ev_time <= contact_info["time_sec"] + 5.0:
                live_pos = _position_for(round_data, tracked_id)
                if live_pos:
                    prev_entry = round_data["post_contact_positions"].get(tracked_id)
                    c_pos = contact_info.get("position")
                    moved = (
                        math.hypot(
                            float(live_pos.get("x", 0)) - float(c_pos.get("x", 0)),
                            float(live_pos.get("y", 0)) - float(c_pos.get("y", 0)),
                        )
                        if isinstance(c_pos, dict)
                        else 0.0
                    )
                    if prev_entry is None or moved >= prev_entry.get("raw_dist", 0.0):
                        round_data["post_contact_positions"][tracked_id] = {
                            "time_sec": ev_time,
                            "pos": dict(live_pos),
                            "raw_dist": moved,
                        }


def _round_outcome(round_data: dict[str, Any], sniper_id: str, opponent_id: str | None) -> str:
    contact = round_data["contacts"].get(sniper_id)
    if not contact:
        return "no_contact"
    contact_time = contact["time_sec"]
    relevant = [
        kill
        for kill in round_data["kills"]
        if (
            kill["killer_id"] == sniper_id
            or kill["victim_id"] == sniper_id
        )
        and kill["time_sec"] >= contact_time
    ]
    if not relevant:
        return "no_contact"
    first = relevant[0]
    if first["killer_id"] == sniper_id:
        traded = any(
            kill["victim_id"] == sniper_id
            and abs(kill["time_sec"] - first["time_sec"]) <= 5
            for kill in relevant[1:]
        )
        return "trade" if traded else "kill"
    if opponent_id and first["killer_id"] == opponent_id:
        traded = any(
            kill["killer_id"] != sniper_id
            and kill["victim_id"] == first["killer_id"]
            and 0 <= kill["time_sec"] - first["time_sec"] <= 5
            for kill in round_data["kills"]
        )
        return "trade" if traded else "death"
    return "death" if first["victim_id"] == sniper_id else "no_contact"


def _player_for_contact(
    round_data: dict[str, Any],
    player_id: str,
    contact: dict[str, Any] | None,
    maps_data: dict[str, Any],
) -> tuple[dict[str, float], str]:
    raw_position = (contact or {}).get("position") or round_data[
        "postfreeze_positions"
    ].get(player_id) or _position_for(round_data, player_id)
    if not raw_position:
        raw_position = next(iter(maps_data.values()))["callouts"][0]
        projected = {"x": raw_position["x"], "y": raw_position["y"]}
    else:
        projected = project_position(raw_position, round_data["map"], maps_data)
    area, _ = nearest_callout(projected, round_data["map"], maps_data)
    return projected, area


def _opponent_position(
    round_data: dict[str, Any],
    sniper_id: str,
    contact: dict[str, Any] | None,
    maps_data: dict[str, Any],
) -> dict[str, float]:
    raw = (contact or {}).get("opponent_position")
    if raw:
        return project_position(raw, round_data["map"], maps_data)
    sniper = round_data["players"].get(sniper_id, {})
    sniper_position = round_data["postfreeze_positions"].get(sniper_id) or sniper.get(
        "position"
    )
    opponents = [
        player
        for player_id, player in round_data["players"].items()
        if player_id != sniper_id
        and player.get("team_id") != sniper.get("team_id")
        and (
            round_data["postfreeze_positions"].get(player_id)
            or player.get("position")
        )
    ]
    if sniper_position and opponents:
        nearest = min(
            opponents,
            key=lambda player: math.dist(
                sniper_position.values(),
                (
                    round_data["postfreeze_positions"].get(player["id"])
                    or player["position"]
                ).values(),
            ),
        )
        nearest_position = round_data["postfreeze_positions"].get(nearest["id"])
        return project_position(
            nearest_position or nearest["position"], round_data["map"], maps_data
        )
    return project_position(
        sniper_position or {"x": 0.0, "y": 0.0}, round_data["map"], maps_data
    )


def _counter_play(
    map_name: str,
    side: str,
    target_area: str,
    position: dict[str, float],
    sightline_end: dict[str, float],
    hero_drop: dict[str, Any] | None,
    maps_data: dict[str, Any],
    time_sec: float,
    sniper_weapon: str = "operator",
) -> dict[str, Any]:
    weapon_label = SNIPER_DISPLAY_NAMES.get(sniper_weapon, "Operator")
    if hero_drop and is_weak_anchor(hero_drop["dropperArea"], target_area):
        return {
            "callout": (
                f"Pressure {hero_drop['dropperArea']} while "
                f"{hero_drop['dropperName']}'s {hero_drop['keptWeapon']} is separated "
                f"from the {weapon_label} at {target_area}."
            ),
            "strategyType": "exploit_weak_anchor",
            "utilityType": "smoke",
            "utilityTimeSec": round(time_sec, 2),
            "utilityPos": dict(position),
            "repeekPos": dict(sightline_end),
        }
    utility_position = {
        "x": round(position["x"] + 0.45 * (sightline_end["x"] - position["x"]), 2),
        "y": round(position["y"] + 0.45 * (sightline_end["y"] - position["y"]), 2),
    }
    end_area, _ = nearest_callout(sightline_end, map_name, maps_data)
    side_description = (
        "defensive" if _canonical_side(side) == "defense" else "attacking"
    )
    return {
        "callout": (
            f"Smoke {target_area} before crossing {end_area}; deny the "
            f"{side_description} {weapon_label} angle."
        ),
        "strategyType": "utility_deny",
        "utilityType": "smoke",
        "utilityTimeSec": round(min(time_sec, 8.0), 2),
        "utilityPos": utility_position,
        "repeekPos": dict(sightline_end),
    }


def _canonical_side(side: Any) -> str:
    if str(side or "").casefold() in {"attack", "attacker"}:
        return "attack"
    return "defense"


def _derive_escape_profile(
    round_data: dict[str, Any],
    sniper_id: str,
    sniper: dict[str, Any],
    outcome: str,
    time_sec: float,
    position: dict[str, float],
    sightline_end: dict[str, float],
    maps_data: dict[str, Any],
) -> dict[str, Any]:
    victim_kill = next(
        (
            kill
            for kill in round_data.get("kills", ())
            if kill.get("victim_id") == sniper_id
            and kill.get("time_sec", 0.0) >= time_sec - 0.5
        ),
        None,
    )
    if (
        victim_kill is not None
        and victim_kill["time_sec"] - time_sec <= 3.0
    ) or outcome in ("death", "trade"):
        death_t = (
            victim_kill["time_sec"]
            if victim_kill is not None
            else round(time_sec + 1.5, 1)
        )
        return {
            "type": "traded_death",
            "label": "Traded / Eliminated",
            "timeSec": round(float(death_t), 1),
            "endPos": None,
        }

    post_entry = round_data.get("post_contact_positions", {}).get(sniper_id)
    end_pos = None
    disp = 0.0
    if post_entry and isinstance(post_entry.get("pos"), dict):
        end_pos = project_position(post_entry["pos"], round_data["map"], maps_data)
        disp = math.hypot(
            end_pos["x"] - position["x"],
            end_pos["y"] - position["y"],
        )

    agent = str(sniper.get("agent") or "").strip().casefold()
    near_abs = [
        ab
        for ab in round_data.get("ability_events", {}).get(sniper_id, ())
        if time_sec - 0.5 <= ab.get("time_sec", -999) <= time_sec + 3.5
    ]
    used_tailwind = any(
        "tailwind" in ab.get("name", "")
        or "dash" in ab.get("name", "")
        or (agent == "jett" and ab.get("slot") in ("ability1", "dash", "e"))
        for ab in near_abs
    )
    used_rendezvous = any(
        "rendezvous" in ab.get("name", "")
        or "teleport" in ab.get("name", "")
        or (agent == "chamber" and ab.get("slot") in ("ability2", "teleport", "e"))
        for ab in near_abs
    )

    if agent == "jett" and (used_tailwind or disp >= 3.5 or outcome == "kill"):
        escape_t = post_entry["time_sec"] if post_entry else time_sec + 1.8
        return {
            "type": "dash",
            "label": "Tailwind Dash",
            "timeSec": round(float(escape_t), 1),
            "endPos": end_pos if (end_pos and disp >= 2.0) else None,
        }

    if agent == "chamber" and (used_rendezvous or disp >= 3.5 or outcome == "kill"):
        escape_t = post_entry["time_sec"] if post_entry else time_sec + 1.6
        return {
            "type": "teleport",
            "label": "Rendezvous TP",
            "timeSec": round(float(escape_t), 1),
            "endPos": end_pos if (end_pos and disp >= 2.0) else None,
        }

    if post_entry and end_pos and disp >= 3.0:
        dx = sightline_end["x"] - position["x"]
        dy = sightline_end["y"] - position["y"]
        slen = math.hypot(dx, dy)
        vx = end_pos["x"] - position["x"]
        vy = end_pos["y"] - position["y"]
        backward = (
            (vx * (-dx / slen) + vy * (-dy / slen)) >= 1.5 if slen > 0.5 else True
        )
        if backward:
            return {
                "type": "reposition",
                "label": "Dry Fall-Back",
                "timeSec": round(float(post_entry["time_sec"]), 1),
                "endPos": end_pos,
            }

    return {
        "type": "held_angle",
        "label": "Held Angle",
        "timeSec": round(float(time_sec + 2.0), 1),
        "endPos": None,
    }


def _timing_window_for_time(time_sec: float | None) -> str | None:
    if (
        not isinstance(time_sec, (int, float))
        or isinstance(time_sec, bool)
        or time_sec < 0
    ):
        return None
    if time_sec <= 20:
        return "0_20"
    if time_sec <= 40:
        return "20_40"
    return "40_plus"


def _phase_for_time(
    time_sec: float,
    plant_time_sec: float | None = None,
    spike_planted: bool | None = None,
) -> str:
    """Resolve event-gated tactical phase without inferring post_plant from elapsed clock alone."""
    is_planted = (
        spike_planted is True
        or (spike_planted is None and plant_time_sec is not None)
    )
    if is_planted and plant_time_sec is not None and time_sec >= plant_time_sec:
        return "post_plant"
    if time_sec <= 20:
        return "opening"
    if time_sec <= 40:
        return "mid"
    return "late_preplant"


def _build_round_row(
    round_data: dict[str, Any],
    sniper_id: str,
    selected_team_id: str,
    maps_data: dict[str, Any],
) -> dict[str, Any]:
    sniper = round_data["players"][sniper_id]
    sniper_weapon = pick_primary_sniper_weapon(
        round_data.get("sniper_weapons_by_player", {}).get(sniper_id, ())
    )
    weapon_label = SNIPER_DISPLAY_NAMES.get(sniper_weapon, "Operator")
    contact = round_data["contacts"].get(sniper_id)
    position, target_area = _player_for_contact(round_data, sniper_id, contact, maps_data)
    sightline_end = _opponent_position(round_data, sniper_id, contact, maps_data)
    opponent_id = (contact or {}).get("opponent_id")
    outcome = _round_outcome(round_data, sniper_id, opponent_id)
    time_sec = (contact or {}).get("time_sec", 0.0)
    winner = round_data.get("winner_team_id")
    opponent_won = bool(winner and winner != selected_team_id)
    hero_drop_data = round_data["hero_drops"].get(sniper_id)
    hero_drop = None
    allowed_kept = (
        VALID_KEPT_WEAPONS
        if sniper_weapon == "operator"
        else OUTLAW_KEPT_WEAPONS
        if sniper_weapon == "outlaw"
        else ()
    )
    if (
        sniper_weapon in ("operator", "outlaw")
        and hero_drop_data
        and (hero_drop_data.get("dropped_weapon") or "Operator") == weapon_label
        and hero_drop_data.get("dropper_team_id") == selected_team_id
        and hero_drop_data.get("dropper_id") != sniper_id
    ):
        dropper_id = hero_drop_data["dropper_id"]
        dropper_raw_position = (
            round_data["first_contact_positions"].get(dropper_id)
            or round_data["postfreeze_positions"].get(dropper_id)
        )
        kept_weapon = hero_drop_data.get("kept_weapon")
        if dropper_raw_position and kept_weapon in allowed_kept:
            dropper_position = project_position(
                dropper_raw_position, round_data["map"], maps_data
            )
            dropper_area, _ = nearest_callout(
                dropper_position, round_data["map"], maps_data
            )
            hero_drop = {
                "dropperName": hero_drop_data.get("dropper_name") or "Unknown",
                "dropperAgent": _canonical_agent(
                    hero_drop_data.get("dropper_agent")
                )
                or "Unknown",
                "droppedWeapon": weapon_label,
                "keptWeapon": kept_weapon,
                "dropperArea": dropper_area,
                "dropperPosition": dropper_position,
            }
    if hero_drop:
        economy = "hero-drop"
    else:
        economy = "full-buy"
    economy_tier = round_data.get("economy_tier") or classify_economy_tier(
        team_avg_loadout=round_data.get("team_loadouts", {}).get(selected_team_id),
        round_number=round_data["round_number"],
        won_prior_two_in_half=bool(round_data.get("won_prior_two_in_half")),
        explicit_tag=round_data.get("explicit_economy_tier"),
        sniper_weapon=sniper_weapon,
        player_loadout=sniper.get("loadout_value"),
        inventory_names=_inventory_names(sniper),
    )
    side = _canonical_side(sniper.get("side"))
    counter_play = _counter_play(
        round_data["map"],
        side,
        target_area,
        position,
        sightline_end,
        hero_drop,
        maps_data,
        time_sec,
        sniper_weapon=sniper_weapon,
    )
    plant_time_sec = round_data.get("plant_time_sec")
    spike_planted = bool(round_data.get("spike_planted") or plant_time_sec is not None)
    rounded_plant_time = (
        round(float(plant_time_sec), 2) if plant_time_sec is not None else None
    )
    timing_window = _timing_window_for_time(time_sec)
    phase = _phase_for_time(time_sec, plant_time_sec, spike_planted)
    kills = sum(kill["killer_id"] == sniper_id for kill in round_data["kills"])
    escape_profile = _derive_escape_profile(
        round_data,
        sniper_id,
        sniper,
        outcome,
        time_sec,
        position,
        sightline_end,
        maps_data,
    )
    raw_contact_pos = (contact or {}).get("position")
    contact_pos = (
        project_position(raw_contact_pos, round_data["map"], maps_data)
        if raw_contact_pos
        else dict(position)
    )
    freezetime_raw = round_data.get("freezetime_end_positions", {}).get(sniper_id)
    ability_entry = round_data.get("ability_anchor_positions", {}).get(sniper_id)

    if contact is not None and freezetime_raw:
        setup_pos = project_position(freezetime_raw, round_data["map"], maps_data)
        position_basis = "setup_and_contact"
        position_event_type = contact.get("event_type") or "player-damaged-player"
    elif contact is not None and ability_entry and ability_entry.get("pos"):
        setup_pos = project_position(ability_entry["pos"], round_data["map"], maps_data)
        position_basis = "ability_and_contact"
        position_event_type = contact.get("event_type") or "player-damaged-player"
    else:
        setup_pos = None
        position_basis = "first_contact"
        if contact is not None:
            position_event_type = contact.get("event_type") or "player-damaged-player"
        elif ability_entry:
            position_event_type = ability_entry.get("event_type") or "player-used-ability"
        elif freezetime_raw:
            position_event_type = "freezetime-ended"
        else:
            position_event_type = "round_snapshot"

    hold_duration_measured = bool(round_data.get("hold_duration_measured", False))

    round_row = {
        "roundNumber": round_data["round_number"],
        "sniperId": sniper_id,
        "map": _map_key(round_data["map"], maps_data),
        "side": side,
        "phase": phase,
        "spikePlanted": spike_planted,
        "plantTimeSec": rounded_plant_time,
        "timingWindow": timing_window,
        "economy": economy,
        "economyTier": economy_tier,
        "sniperWeapon": sniper_weapon,
        "targetArea": target_area,
        "position": position,
        "contactPos": contact_pos,
        "setupPos": setup_pos,
        "positionBasis": position_basis,
        "positionEventType": position_event_type,
        "holdDurationMeasured": hold_duration_measured,
        "sightlineEnd": sightline_end,
        "outcome": outcome,
        "timeSec": round(time_sec, 2),
        "killsInRound": min(5, int(kills)),
        "opponentWonRound": opponent_won,
        "counterPlay": counter_play,
        "note": (
            f"{sniper.get('name') or f'The {weapon_label} holder'} held {target_area} "
            f"on {str(sniper.get('side') or 'defender').casefold()} side."
        ),
        "escapeProfile": escape_profile,
        "heroDrop": hero_drop,
    }
    round_row["angleClassification"] = build_round_angle_classification(
        round_row, {"mapsData": maps_data}
    )
    return round_row


def compute_position_provenance(rounds: Iterable[dict[str, Any]]) -> dict[str, Any]:
    """Summarize setup vs first-contact telemetry provenance across sniper rounds."""
    round_list = list(rounds)
    total = len(round_list)
    setup_verified_count = 0
    ability_and_contact_count = 0
    first_contact_only_count = 0
    measured_count = 0

    for row in round_list:
        basis = str(row.get("positionBasis") or "").strip().lower()
        setup_pos = row.get("setupPos")
        has_valid_setup = (
            isinstance(setup_pos, dict)
            and isinstance(setup_pos.get("x"), (int, float))
            and isinstance(setup_pos.get("y"), (int, float))
        )
        if row.get("holdDurationMeasured") is True:
            measured_count += 1
        if has_valid_setup and basis in ("setup_and_contact", "ability_and_contact"):
            setup_verified_count += 1
            if basis == "ability_and_contact":
                ability_and_contact_count += 1
        else:
            first_contact_only_count += 1

    hold_duration_measured = total > 0 and measured_count == total
    if total == 0:
        mode = "first_contact_only"
        summary_text = "No sniper rounds matched the active filter."
    elif setup_verified_count == 0:
        mode = "first_contact_only"
        summary_text = (
            "Positions reflect first-contact events (initial setup & hold duration "
            "not logged in event-only GRID feeds)."
        )
    elif setup_verified_count == total:
        mode = "setup_verified"
        if hold_duration_measured:
            summary_text = (
                f"Verified pre-contact setup and combat coordinates recorded across all "
                f"{total} rounds."
            )
        else:
            summary_text = (
                f"Barrier-drop setup and first-contact coordinates recorded across all "
                f"{total} rounds (continuous static hold duration not directly timed)."
            )
    else:
        mode = "mixed"
        summary_text = (
            f"{setup_verified_count} of {total} rounds include pre-contact setup "
            f"coordinates; {first_contact_only_count} rely solely on first-contact "
            f"combat events (static hold duration not directly measured)."
        )

    return {
        "mode": mode,
        "setupVerifiedCount": setup_verified_count,
        "abilityAndContactCount": ability_and_contact_count,
        "firstContactOnlyCount": first_contact_only_count,
        "totalRounds": total,
        "holdDurationMeasured": hold_duration_measured,
        "summaryText": summary_text,
    }


def _counter_plan(
    map_names: list[str], rounds: list[dict[str, Any]]
) -> dict[str, Any]:
    counter_plan = {}
    for map_name in map_names:
        for side in ("attack", "defense"):
            matching = [
                round_data
                for round_data in rounds
                if round_data["map"] == map_name and round_data["side"] == side
            ]
            area_counts: dict[str, int] = defaultdict(int)
            for round_data in matching:
                area_counts[round_data["targetArea"]] += 1
            high_risk = [
                {
                    "area": area,
                    "frequencyPct": round(count * 100 / len(matching), 1),
                    "severity": "high" if count * 2 >= len(matching) else "medium",
                }
                for area, count in sorted(
                    area_counts.items(), key=lambda entry: (-entry[1], entry[0])
                )
            ] if matching else []
            counter_plan[f"{map_name}_{side}"] = {
                "highRiskAngles": high_risk,
                "utilityCounters": [
                    {
                        "type": "Smoke",
                        "target": f"{angle['area']} Operator angle",
                        "timing": "Before first contact",
                    }
                    for angle in high_risk[:3]
                ],
                "ecoPunish": [
                    f"Pressure {angle['area']} when the Operator is isolated."
                    for angle in high_risk[:2]
                ],
            }
    return counter_plan


def _clean_team_label(name: str) -> str:
    """Strip broadcast numeric tags such as '(1)' while keeping distinct team names like 'Cloud9 GC'."""
    return re.sub(r"\s*\(\d+\)\s*$", "", str(name or "").strip())


def _resolve_team_id(team_ids: dict[str, str], team_name: str) -> str | None:
    exact = team_ids.get(team_name.casefold())
    if exact is not None:
        return exact
    cleaned_query = _clean_team_label(team_name).casefold()
    for team_key, team_id in team_ids.items():
        if _clean_team_label(team_key).casefold() == cleaned_query:
            return team_id
    return None


def _summarize_snipers(
    rows: list[dict[str, Any]],
    sniper_metadata: dict[str, dict[str, str]],
    total_team_rounds: int,
) -> list[dict[str, Any]]:
    sniper_rounds: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for row in rows:
        sniper_rounds[row["sniperId"]].append(row)
    snipers = []
    for player_id, player_rows in sorted(sniper_rounds.items()):
        deaths = [row for row in player_rows if row["outcome"] == "death"]
        snipers.append(
            {
                "playerId": player_id,
                "name": sniper_metadata[player_id]["name"],
                "agent": sniper_metadata[player_id]["agent"],
                "opRounds": len(player_rows),
                "buyRatePct": round(len(player_rows) * 100 / total_team_rounds, 1)
                if total_team_rounds
                else 0,
                "openingWinPct": round(
                    sum(row["outcome"] in ("kill", "trade") for row in player_rows)
                    * 100
                    / len(player_rows),
                    1,
                ),
                "avgKillsPerOpRound": round(
                    sum(row["killsInRound"] for row in player_rows) / len(player_rows), 2
                ),
                "opDeathRoundLossPct": round(
                    sum(row["opponentWonRound"] for row in deaths) * 100 / len(deaths), 1
                )
                if deaths
                else 0,
            }
        )
    return snipers


def _parse_series_stream(
    input_path: str | Path,
    team_name: str,
    abilities_path: str | Path | None = None,
    maps_data: dict[str, Any] | None = None,
) -> dict[str, Any]:
    maps_data = maps_data or read_map_data()
    abilities = _read_abilities(abilities_path)
    games: dict[str, dict[str, Any]] = {}
    current_game_id: str | None = None
    active_rounds: dict[str, int] = {}
    tournament_name = "GRID Match"
    match_date: str | None = None
    series_id: str | None = None
    team_ids: dict[str, str] = {}
    selected_team_id: str | None = None
    selected_team_name = team_name

    with open_jsonl(input_path) as source:
        for line in source:
            if not line.strip():
                continue
            envelope = json.loads(line)
            if series_id is None and envelope.get("seriesId") is not None:
                series_id = str(envelope["seriesId"]).strip() or None
            at = envelope.get("occurredAt")
            if match_date is None and at:
                match_date = str(at)[:10]
            for event in envelope.get("events", []):
                event_type = event.get("type", "")
                actor = event.get("actor") or {}
                target = event.get("target") or {}
                actor_state = actor.get("state") or {}
                target_state = target.get("state") or {}
                series_state = event.get("seriesState") or {}
                if series_id is None and isinstance(series_state, dict) and series_state.get("id") is not None:
                    series_id = str(series_state["id"]).strip() or None

                if event_type == "tournament-started-series":
                    tournament_name = (
                        (actor_state.get("name") if isinstance(actor_state, dict) else None)
                        or tournament_name
                    )
                if event_type == "series-started-game":
                    current_game_id = str(target.get("id")) if target.get("id") else None
                    if current_game_id:
                        game_state = target_state if isinstance(target_state, dict) else {}
                        game_state = _game_from_state(game_state, current_game_id) or game_state
                        if not game_state.get("map"):
                            game_state = _game_from_state(series_state, current_game_id) or game_state
                        games.setdefault(
                            current_game_id,
                            {
                                "id": current_game_id,
                                "map": (game_state.get("map") or {}).get("name"),
                                "rounds": {},
                                "start_event_id": event.get("id"),
                            },
                        )
                        map_name = (game_state.get("map") or {}).get("name")
                        if map_name:
                            games[current_game_id]["map"] = str(map_name)
                        for team in game_state.get("teams", []):
                            name = team.get("name")
                            team_id = str(team.get("id")) if team.get("id") is not None else None
                            if name and team_id:
                                team_ids[str(name).casefold()] = team_id
                elif event_type == "series-!started-game":
                    reverted_game_id = str(target.get("id")) if target.get("id") else None
                    if reverted_game_id:
                        games.pop(reverted_game_id, None)
                        active_rounds.pop(reverted_game_id, None)
                    if current_game_id == reverted_game_id:
                        current_game_id = None
                    continue

                if event_type == "game-started-round":
                    game_id = str(actor.get("id")) if actor.get("id") else None
                    number = _round_number(target.get("id"))
                    game_state = actor_state if isinstance(actor_state, dict) else {}
                    if game_id and number is not None:
                        current_game_id = game_id
                        game = games.setdefault(
                            game_id,
                            {
                                "id": game_id,
                                "map": None,
                                "rounds": {},
                                "start_event_id": None,
                            },
                        )
                        game["map"] = (game_state.get("map") or {}).get("name") or game.get("map")
                        round_data = _new_round(game, number, game_state, at)
                        game["rounds"][number] = round_data
                        active_rounds[game_id] = number
                        _update_round_from_game(
                            round_data, _game_from_state(series_state, game_id)
                        )

                if not current_game_id or current_game_id not in games:
                    continue
                game_id = current_game_id
                game = games[game_id]
                game_state = _game_from_state(series_state, game_id)
                if game_state and (game_state.get("map") or {}).get("name"):
                    game["map"] = game_state["map"]["name"]
                number = active_rounds.get(game_id)
                round_data = game["rounds"].get(number) if number is not None else None

                if event_type == "game-started-round" and round_data is not None:
                    _apply_event(event, event_type, at, game_id, round_data, abilities)
                    continue

                if round_data is not None:
                    _apply_event(event, event_type, at, game_id, round_data, abilities)

                if event_type == "team-won-round" and round_data is not None:
                    round_data["winner_team_id"] = (
                        str(actor.get("id")) if actor.get("id") is not None else None
                    )
                if event_type == "game-ended-round" and round_data is not None:
                    round_data["ended_at"] = at

                if event_type == "series-ended-game":
                    game_state = _game_from_state(series_state, game_id)
                    if game_state:
                        game["map"] = (game_state.get("map") or {}).get("name") or game.get("map")

                if game_state:
                    for team in game_state.get("teams", []):
                        name = team.get("name")
                        team_id = str(team.get("id")) if team.get("id") is not None else None
                        if name and team_id:
                            team_ids[str(name).casefold()] = team_id

    selected_team_id = _resolve_team_id(team_ids, team_name)
    if selected_team_id is None:
        raise ValueError(f"Team {team_name!r} was not found in the GRID series")

    for game in games.values():
        for round_data in game["rounds"].values():
            for team in round_data["teams"].values():
                if team["id"] == selected_team_id and team.get("name"):
                    selected_team_name = team["name"]
                    break

    if series_id is None:
        match = re.search(r"events_(\d+)", Path(input_path).name)
        if match:
            series_id = match.group(1)

    game_entries: list[dict[str, Any]] = []
    for game in games.values():
        raw_map = game.get("map")
        if not raw_map:
            continue
        try:
            map_name = _map_key(str(raw_map), maps_data)
        except ValueError:
            continue
        game_rounds = game["rounds"]
        if not game_rounds:
            continue

        totals = {"attack": 0, "defense": 0}
        tiers = {
            "attack": {tier: 0 for tier in CANONICAL_ECONOMY_TIERS},
            "defense": {tier: 0 for tier in CANONICAL_ECONOMY_TIERS},
        }
        counter_agents: list[str] = []
        sniper_metadata: dict[str, dict[str, str]] = {}
        game_round_rows: list[dict[str, Any]] = []
        game_opposing_teams: list[str] = []
        half_wins: dict[int, list[bool]] = {1: [], 2: []}

        for number in sorted(game_rounds):
            round_data = game_rounds[number]
            round_data["map"] = map_name
            selected_players = [
                player_id
                for player_id in round_data["op_users"]
                if round_data["players"].get(player_id, {}).get("team_id") == selected_team_id
            ]
            selected_players.sort(
                key=lambda player_id: round_data["players"].get(player_id, {}).get("name") or player_id
            )
            selected_team = next(
                (
                    team
                    for team in round_data["teams"].values()
                    if team["id"] == selected_team_id
                ),
                None,
            )
            half_index = 1 if number <= 12 else 2
            prior_wins = half_wins.get(half_index, [])
            round_data["won_prior_two_in_half"] = (
                len(prior_wins) >= 2 and prior_wins[-1] and prior_wins[-2]
            )

            team_players = [
                player
                for player in round_data["players"].values()
                if player.get("team_id") == selected_team_id
            ]
            team_avg = round_data.get("team_loadouts", {}).get(selected_team_id)
            if team_avg is None:
                loadouts = [
                    float(player["loadout_value"])
                    for player in team_players
                    if isinstance(player.get("loadout_value"), (int, float))
                    and not isinstance(player.get("loadout_value"), bool)
                ]
                if loadouts:
                    team_avg = sum(loadouts) / len(loadouts)
                elif selected_team and isinstance(
                    selected_team.get("loadout_value"), (int, float)
                ) and not isinstance(selected_team.get("loadout_value"), bool):
                    team_avg = float(selected_team["loadout_value"]) / (
                        len(team_players) or 5
                    )

            primary_sniper = (
                pick_primary_sniper_weapon(
                    round_data.get("sniper_weapons_by_player", {}).get(
                        selected_players[0], ()
                    )
                )
                if selected_players
                else "tour_de_force"
            )
            sample_player = (
                round_data["players"].get(selected_players[0], {})
                if selected_players
                else (team_players[0] if team_players else {})
            )
            round_economy_tier = classify_economy_tier(
                team_avg_loadout=team_avg,
                round_number=number,
                won_prior_two_in_half=round_data["won_prior_two_in_half"],
                explicit_tag=round_data.get("explicit_economy_tier")
                or (selected_team or {}).get("explicit_economy_tier"),
                sniper_weapon=primary_sniper,
                player_loadout=sample_player.get("loadout_value"),
                inventory_names=_inventory_names(sample_player),
            )
            round_data["economy_tier"] = round_economy_tier
            if half_index in half_wins:
                half_wins[half_index].append(
                    round_data.get("winner_team_id") == selected_team_id
                )

            for team in round_data["teams"].values():
                if team.get("id") != selected_team_id and team.get("name"):
                    if team["name"] not in game_opposing_teams:
                        game_opposing_teams.append(team["name"])

            for player in round_data["players"].values():
                if player.get("team_id") == selected_team_id:
                    continue
                opp_agent = _canonical_agent(player.get("agent"))
                if opp_agent and opp_agent not in counter_agents:
                    counter_agents.append(opp_agent)

            side = (selected_team or {}).get("side")
            if side in ("attacker", "defender"):
                side_key = "attack" if side == "attacker" else "defense"
                totals[side_key] += 1
                tiers[side_key][round_economy_tier] += 1

            for player_id in sorted(round_data["op_users"]):
                player = round_data["players"].get(player_id)
                if not player or player.get("team_id") != selected_team_id:
                    continue
                sniper_metadata[player_id] = _sniper_metadata(player_id, player)
                if not player.get("side"):
                    continue
                game_round_rows.append(
                    _build_round_row(round_data, player_id, selected_team_id, maps_data)
                )

        game_entries.append(
            {
                "game_id": game.get("id"),
                "map_number": len(game_entries) + 1,
                "map_name": map_name,
                "totals": totals,
                "tiers": tiers,
                "counter_agents": counter_agents,
                "sniper_metadata": sniper_metadata,
                "rounds": game_round_rows,
                "opposing_teams": sorted(game_opposing_teams),
            }
        )

    if not game_entries:
        raise ValueError("No valid map rounds were found in this GRID feed")

    return {
        "series_id": series_id,
        "tournament_name": tournament_name,
        "match_date": match_date,
        "selected_team_name": selected_team_name,
        "maps_data": maps_data,
        "game_entries": game_entries,
    }


def parse_match_games(
    input_path: str | Path,
    team_name: str,
    abilities_path: str | Path | None = None,
    maps_data: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Return one standalone Parallax profile per valid map-game inside a GRID series."""
    parsed = _parse_series_stream(input_path, team_name, abilities_path, maps_data)
    series_id = parsed["series_id"]
    match_label = f"{parsed['tournament_name']} · {parsed['match_date'] or 'Date unavailable'}"
    team_label = parsed["selected_team_name"]
    profiles: list[dict[str, Any]] = []
    for entry in parsed["game_entries"]:
        map_name = entry["map_name"]
        total_team_rounds = entry["totals"]["attack"] + entry["totals"]["defense"]
        rows = entry["rounds"]
        profiles.append(
            {
                "meta": {
                    "opponentTeam": team_label,
                    "teamName": team_label,
                    "opposingTeam": entry["opposing_teams"][0] if entry["opposing_teams"] else None,
                    "seriesId": series_id,
                    "mapNumber": entry["map_number"],
                    "gameId": entry["game_id"],
                    "matchId": (
                        f"series:{series_id}:map:{entry['map_number']}"
                        if series_id
                        else f"game:{entry['game_id'] or entry['map_number']}"
                    ),
                    "matchCount": 1,
                    "matchLabel": match_label,
                    "isSynthetic": False,
                    "maps": [map_name],
                    "mapRoundTotals": {map_name: entry["totals"]},
                    "roundsByEconomyTier": {map_name: entry["tiers"]},
                    "counterTeamAgents": {map_name: entry["counter_agents"]},
                },
                "snipers": _summarize_snipers(rows, entry["sniper_metadata"], total_team_rounds),
                "rounds": rows,
                "counterPlan": _counter_plan([map_name], rows),
            }
        )
    return profiles


def parse_match(
    input_path: str | Path,
    team_name: str,
    abilities_path: str | Path | None = None,
    maps_data: dict[str, Any] | None = None,
    *,
    _include_team_perspectives: bool = True,
) -> dict[str, Any]:
    parsed = _parse_series_stream(input_path, team_name, abilities_path, maps_data)
    maps_data = parsed["maps_data"]
    tournament_name = parsed["tournament_name"]
    match_date = parsed["match_date"]
    selected_team_name = parsed["selected_team_name"]
    maps: list[str] = []
    map_round_totals: dict[str, dict[str, int]] = {}
    rounds_by_economy_tier: dict[str, dict[str, dict[str, int]]] = {}
    counter_team_agents: dict[str, list[str]] = {}
    sniper_metadata: dict[str, dict[str, str]] = {}
    output_rounds: list[dict[str, Any]] = []
    opposing_set: set[str] = set()

    for entry in parsed["game_entries"]:
        map_name = entry["map_name"]
        if map_name not in maps:
            maps.append(map_name)
            map_round_totals[map_name] = {"attack": 0, "defense": 0}
            rounds_by_economy_tier[map_name] = {
                "attack": {tier: 0 for tier in CANONICAL_ECONOMY_TIERS},
                "defense": {tier: 0 for tier in CANONICAL_ECONOMY_TIERS},
            }
            counter_team_agents[map_name] = []
        for side in ("attack", "defense"):
            map_round_totals[map_name][side] += entry["totals"][side]
            for tier in CANONICAL_ECONOMY_TIERS:
                rounds_by_economy_tier[map_name][side][tier] += entry["tiers"][side][tier]
        for opp_agent in entry["counter_agents"]:
            if opp_agent not in counter_team_agents[map_name]:
                counter_team_agents[map_name].append(opp_agent)
        sniper_metadata.update(entry["sniper_metadata"])
        output_rounds.extend(entry["rounds"])
        opposing_set.update(entry["opposing_teams"])

    total_team_rounds = sum(
        map_round_totals[name][side] for name in maps for side in ("attack", "defense")
    )
    snipers = _summarize_snipers(output_rounds, sniper_metadata, total_team_rounds)
    opposing_team_names = sorted(opposing_set)
    profile = {
        "meta": {
            "opponentTeam": selected_team_name,
            "teamName": selected_team_name,
            "opposingTeam": opposing_team_names[0] if opposing_team_names else None,
            "matchCount": 1,
            "matchLabel": f"{tournament_name} · {match_date or 'Date unavailable'}",
            "isSynthetic": False,
            "maps": maps,
            "mapRoundTotals": map_round_totals,
            "roundsByEconomyTier": rounds_by_economy_tier,
            "counterTeamAgents": counter_team_agents,
        },
        "snipers": snipers,
        "rounds": output_rounds,
        "counterPlan": _counter_plan(maps, output_rounds),
    }
    if _include_team_perspectives:
        profiles: dict[str, dict[str, Any]] = {}
        for other_team in opposing_team_names:
            profiles[other_team] = parse_match(
                input_path,
                other_team,
                abilities_path,
                maps_data,
                _include_team_perspectives=False,
            )
        if profiles:
            profile["meta"]["teamPerspectives"] = profiles
    return profile


def main(argv: Iterable[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", help="GRID .jsonl.zst or plain .jsonl feed")
    parser.add_argument("--team", required=True, help="Team to profile")
    parser.add_argument("--output", required=True, help="Output Parallax JSON path")
    parser.add_argument("--abilities", help="Optional GRID ability supplement JSONL feed")
    args = parser.parse_args(argv)

    profile = parse_match(args.input, args.team, args.abilities)
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("w", encoding="utf-8") as destination:
        json.dump(profile, destination, indent=2, ensure_ascii=False)
        destination.write("\n")
    hero_drops = sum(row["heroDrop"] is not None for row in profile["rounds"])
    weapon_counts = {
        weapon: sum(row.get("sniperWeapon") == weapon for row in profile["rounds"])
        for weapon in CANONICAL_SNIPER_WEAPONS
    }
    print(
        f"Maps parsed: {', '.join(profile['meta']['maps'])}; "
        f"Sniper rounds: {len(profile['rounds'])} "
        f"(Op:{weapon_counts['operator']} Out:{weapon_counts['outlaw']} "
        f"Mar:{weapon_counts['marshal']} TdF:{weapon_counts['tour_de_force']}); "
        f"Hero-Drops detected: {hero_drops}."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())