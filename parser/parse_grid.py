#!/usr/bin/env python3
"""Stream a GRID VALORANT series feed into a Parallax match profile."""

from __future__ import annotations

import argparse
import json
import math
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any, Iterable

from compression import zstd


PROJECT_ROOT = Path(__file__).resolve().parent.parent
MAP_DATA_PATH = PROJECT_ROOT / "web" / "src" / "data" / "valorantMaps.json"
WEAPON_TIERS = (
    ("Operator", "Odin", "Vandal", "Phantom", "Guardian", "Bulldog", "Outlaw"),
    ("Judge", "Spectre", "Ares", "Marshal", "Stinger", "Bucky"),
    ("Sheriff", "Ghost", "Frenzy", "Shorty"),
    ("Classic",),
)
VALID_KEPT_WEAPONS = tuple(weapon for tier in WEAPON_TIERS[1:] for weapon in tier)
OPERATOR_NAMES = {"operator"}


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


def _has_operator(player: dict[str, Any]) -> bool:
    return any(name.casefold() in OPERATOR_NAMES for name in _inventory_names(player))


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


def _weapon_from_event(event: dict[str, Any], player_id: str) -> str | None:
    actor = event.get("actor") or {}
    state = actor.get("state") or {}
    for field in ("weapon", "weaponName", "weapon_name"):
        if state.get(field):
            return _as_name(state[field])
    delta = event.get("seriesStateDelta") or {}
    for game in delta.get("games", []) if isinstance(delta, dict) else []:
        for team in game.get("teams", []):
            for source in team.get("damageDealtSources", []):
                name = _as_name(source.get("source"))
                if name:
                    return name
            for player in team.get("players", []):
                if str(player.get("id")) == player_id:
                    for weapon in (player.get("weaponKills") or {}):
                        if weapon:
                            return str(weapon)
    return None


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
        snapshot[player_id] = {
            "team_id": player.get("team_id"),
            "team_name": player.get("team_name"),
            "name": player.get("name"),
            "agent": player.get("agent"),
            "money": player.get("money"),
            "loadout_value": player.get("loadout_value"),
            "inventory_items": _inventory_names(player),
            "has_operator": _has_operator(player),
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
    hero_drops = {}
    for sniper_id, sniper_end in end_snapshot.items():
        sniper_start = start_snapshot.get(sniper_id)
        if (
            sniper_start is None
            or not sniper_end.get("has_operator")
            or sniper_start.get("has_operator")
        ):
            continue
        receiver_net_in = _net_in(sniper_start, sniper_end)
        starting_money = sniper_start.get("money")
        if not (
            (receiver_net_in is not None and receiver_net_in >= 2500)
            or (
                isinstance(starting_money, (int, float))
                and not isinstance(starting_money, bool)
                and starting_money < 4700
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
            lost_operator = (
                dropper_start.get("has_operator") and not dropper_end.get("has_operator")
            )
            if not (
                (dropper_net_in is not None and dropper_net_in <= -2500)
                or lost_operator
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
        if kept_weapon not in VALID_KEPT_WEAPONS:
            continue
        hero_drops[sniper_id] = {
            "dropper_id": dropper_id,
            "dropper_team_id": dropper_end.get("team_id"),
            "dropper_name": dropper_end.get("name"),
            "dropper_agent": dropper_end.get("agent"),
            "kept_weapon": kept_weapon,
        }
    return hero_drops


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
        "contacts": {},
        "first_contact_positions": {},
        "kills": [],
        "hero_drops": {},
        "economy_start": {},
        "economy_end": {},
        "plant_time_sec": None,
        "postfreeze_positions": {},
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
        _update_round_from_game(round_data, _game_from_state(state, game_id))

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

    if event_type == "round-ended-freezetime":
        round_data["economy_end"] = _economy_snapshot(round_data)
        round_data["hero_drops"] = _detect_hero_drops(
            round_data["economy_start"], round_data["economy_end"]
        )
        round_data["live"] = True
        round_data["freezetime_end_at"] = at
        round_data["clock_start"] = round_data.get("clock")
        for player_id, player in round_data["players"].items():
            if _has_operator(player):
                round_data["op_holders"].add(player_id)
                round_data["op_users"].add(player_id)
            if player.get("position"):
                round_data["postfreeze_positions"][player_id] = player["position"]

    if not round_data["live"]:
        return

    actor_id = str(actor.get("id")) if actor.get("id") is not None else None
    target_id = str(target.get("id")) if target.get("id") is not None else None
    if event_type == "player-completed-plantBomb":
        round_data["plant_time_sec"] = _time_seconds(
            round_data, round_data.get("clock"), at
        )

    if event_type == "player-killed-player":
        round_data["kills"].append(
            {
                "killer_id": actor_id,
                "victim_id": target_id,
                "time_sec": _time_seconds(round_data, round_data.get("clock"), at),
            }
        )

    if event_type in ("player-damaged-player", "player-killed-player"):
        if actor_id and _weapon_from_event(event, actor_id):
            if _weapon_from_event(event, actor_id).casefold() in OPERATOR_NAMES:
                round_data["op_users"].add(actor_id)
                round_data["op_holders"].add(actor_id)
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
) -> dict[str, Any]:
    if hero_drop and is_weak_anchor(hero_drop["dropperArea"], target_area):
        return {
            "callout": (
                f"Pressure {hero_drop['dropperArea']} while "
                f"{hero_drop['dropperName']}'s {hero_drop['keptWeapon']} is separated "
                f"from the Operator at {target_area}."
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
            f"{side_description} Operator angle."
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


def _phase_for_time(time_sec: float, plant_time_sec: float | None = None) -> str:
    if plant_time_sec is not None and time_sec >= plant_time_sec:
        return "post-plant"
    if time_sec <= 14:
        return "opening"
    if time_sec <= 35:
        return "mid"
    return "post-plant"


def _build_round_row(
    round_data: dict[str, Any],
    sniper_id: str,
    selected_team_id: str,
    maps_data: dict[str, Any],
) -> dict[str, Any]:
    sniper = round_data["players"][sniper_id]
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
    if (
        hero_drop_data
        and hero_drop_data.get("dropper_team_id") == selected_team_id
        and hero_drop_data.get("dropper_id") != sniper_id
    ):
        dropper_id = hero_drop_data["dropper_id"]
        dropper_raw_position = (
            round_data["first_contact_positions"].get(dropper_id)
            or round_data["postfreeze_positions"].get(dropper_id)
        )
        kept_weapon = hero_drop_data.get("kept_weapon")
        if dropper_raw_position and kept_weapon in VALID_KEPT_WEAPONS:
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
                "droppedWeapon": "Operator",
                "keptWeapon": kept_weapon,
                "dropperArea": dropper_area,
                "dropperPosition": dropper_position,
            }
    if hero_drop:
        economy = "hero-drop"
    else:
        economy = "full-buy"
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
    )
    phase = _phase_for_time(time_sec, round_data.get("plant_time_sec"))
    kills = sum(kill["killer_id"] == sniper_id for kill in round_data["kills"])
    return {
        "roundNumber": round_data["round_number"],
        "sniperId": sniper_id,
        "map": _map_key(round_data["map"], maps_data),
        "side": side,
        "phase": phase,
        "economy": economy,
        "targetArea": target_area,
        "position": position,
        "sightlineEnd": sightline_end,
        "outcome": outcome,
        "timeSec": round(time_sec, 2),
        "killsInRound": min(5, int(kills)),
        "opponentWonRound": opponent_won,
        "counterPlay": counter_play,
        "note": (
            f"{sniper.get('name') or 'The Operator holder'} held {target_area} "
            f"on {str(sniper.get('side') or 'defender').casefold()} side."
        ),
        "heroDrop": hero_drop,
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


def parse_match(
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
    team_ids: dict[str, str] = {}
    selected_team_id: str | None = None
    selected_team_name = team_name

    with open_jsonl(input_path) as source:
        for line in source:
            if not line.strip():
                continue
            envelope = json.loads(line)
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

    for team_key, team_id in team_ids.items():
        if team_key == team_name.casefold():
            selected_team_id = team_id
    if selected_team_id is None:
        raise ValueError(f"Team {team_name!r} was not found in the GRID series")
    # Prefer the broadcast casing for the team selected by --team.
    for game in games.values():
        for round_data in game["rounds"].values():
            for team in round_data["teams"].values():
                if team["id"] == selected_team_id and team.get("name"):
                    selected_team_name = team["name"]
                    break

    maps = []
    match_rounds: list[tuple[dict[str, Any], str]] = []
    map_round_totals: dict[str, dict[str, int]] = {}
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
        if map_name not in maps:
            maps.append(map_name)
            map_round_totals[map_name] = {"attack": 0, "defense": 0}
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
            side = (selected_team or {}).get("side")
            if side in ("attacker", "defender"):
                side_key = "attack" if side == "attacker" else "defense"
                map_round_totals[map_name][side_key] += 1
            match_rounds.append((round_data, map_name))

    if not maps:
        raise ValueError("No valid map rounds were found in this GRID feed")

    output_rounds = []
    for round_data, _ in match_rounds:
        if not round_data.get("map"):
            continue
        for player_id in sorted(round_data["op_users"]):
            player = round_data["players"].get(player_id)
            if not player or player.get("team_id") != selected_team_id:
                continue
            if not player.get("side"):
                continue
            output_rounds.append(
                _build_round_row(round_data, player_id, selected_team_id, maps_data)
            )

    if not output_rounds:
        raise ValueError(f"No post-freezetime Operator rounds found for {team_name!r}")

    sniper_rounds: dict[str, list[dict[str, Any]]] = defaultdict(list)
    sniper_metadata: dict[str, dict[str, str]] = {}
    for round_data, _ in match_rounds:
        for player_id in round_data["op_users"]:
            player = round_data["players"].get(player_id)
            if player and player.get("team_id") == selected_team_id:
                sniper_metadata[player_id] = _sniper_metadata(player_id, player)
    for row in output_rounds:
        sniper_rounds[row["sniperId"]].append(row)
    total_team_rounds = sum(map_round_totals[name][side] for name in maps for side in ("attack", "defense"))
    snipers = []
    for player_id, rows in sorted(sniper_rounds.items()):
        deaths = [row for row in rows if row["outcome"] == "death"]
        snipers.append(
            {
                "playerId": player_id,
                "name": sniper_metadata[player_id]["name"],
                "agent": sniper_metadata[player_id]["agent"],
                "opRounds": len(rows),
                "buyRatePct": round(len(rows) * 100 / total_team_rounds, 1)
                if total_team_rounds
                else 0,
                "openingWinPct": round(
                    sum(row["outcome"] in ("kill", "trade") for row in rows)
                    * 100
                    / len(rows),
                    1,
                ),
                "avgKillsPerOpRound": round(
                    sum(row["killsInRound"] for row in rows) / len(rows), 2
                ),
                "opDeathRoundLossPct": round(
                    sum(row["opponentWonRound"] for row in deaths) * 100 / len(deaths), 1
                )
                if deaths
                else 0,
            }
        )

    return {
        "meta": {
            "opponentTeam": selected_team_name,
            "matchLabel": f"{tournament_name} · {match_date or 'Date unavailable'}",
            "isSynthetic": False,
            "maps": maps,
            "mapRoundTotals": map_round_totals,
        },
        "snipers": snipers,
        "rounds": output_rounds,
        "counterPlan": _counter_plan(maps, output_rounds),
    }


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
    print(
        f"Maps parsed: {', '.join(profile['meta']['maps'])}; "
        f"Operator rounds: {len(profile['rounds'])}; "
        f"Hero-Drops detected: {hero_drops}."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())