import json
import math
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from parser.parse_grid import (
    _build_round_row,
    _counter_play,
    _detect_hero_drops,
    _kept_weapon,
    _phase_for_time,
    _sniper_metadata,
    is_weak_anchor,
    open_jsonl,
    project_position,
    read_map_data,
)
PARSER = ROOT / "parser" / "parse_grid.py"
GRID_FEED = ROOT / "parser" / "fixtures" / "events_2775953_grid.jsonl.zst"
ABILITIES = ROOT / "parser" / "fixtures" / "2775953_abilities.jsonl.zst"
SAMPLE = ROOT / "web" / "src" / "data" / "sampleMatch.json"
SPEC = ROOT / "PROJECT_SPEC.md"


def _expected_map_totals(team_name):
    games = {}
    with open_jsonl(GRID_FEED) as source:
        for line in source:
            envelope = json.loads(line)
            for event in envelope.get("events", []):
                event_type = event.get("type")
                actor = event.get("actor") or {}
                target = event.get("target") or {}
                if event_type == "series-started-game":
                    game_id = str(target.get("id"))
                    state = target.get("state") or {}
                    games.setdefault(
                        game_id,
                        {"map": (state.get("map") or {}).get("name"), "rounds": {}},
                    )
                elif event_type == "series-!started-game":
                    games.pop(str(target.get("id")), None)
                elif event_type == "game-started-round":
                    game_id = str(actor.get("id"))
                    state = actor.get("state") or {}
                    game = games.setdefault(
                        game_id,
                        {"map": (state.get("map") or {}).get("name"), "rounds": {}},
                    )
                    sides = {
                        str(team.get("name", "")).casefold(): team.get("side")
                        for team in state.get("teams", [])
                    }
                    game["map"] = (state.get("map") or {}).get("name") or game["map"]
                    game["rounds"][target.get("id")] = sides.get(team_name.casefold())

    totals = defaultdict(lambda: {"attack": 0, "defense": 0})
    for game in games.values():
        if not game["map"]:
            continue
        for side in game["rounds"].values():
            if side == "attacker":
                totals[game["map"].title()]["attack"] += 1
            elif side == "defender":
                totals[game["map"].title()]["defense"] += 1
    return dict(totals)


def _expected_operator_rounds(team_name):
    current_game = None
    current_round = {}
    maps = {}
    found = set()
    with open_jsonl(GRID_FEED) as source:
        for line in source:
            envelope = json.loads(line)
            for event in envelope.get("events", []):
                event_type = event.get("type")
                actor = event.get("actor") or {}
                target = event.get("target") or {}
                state = event.get("seriesState") or {}
                if event_type == "series-started-game":
                    current_game = str(target.get("id"))
                    target_state = target.get("state") or {}
                    maps[current_game] = (target_state.get("map") or {}).get("name")
                elif event_type == "series-!started-game":
                    game_id = str(target.get("id"))
                    maps.pop(game_id, None)
                    current_round.pop(game_id, None)
                    if current_game == game_id:
                        current_game = None
                elif event_type == "game-started-round":
                    current_game = str(actor.get("id"))
                    current_round[current_game] = target.get("id")
                    game_state = actor.get("state") or {}
                    maps[current_game] = (game_state.get("map") or {}).get("name")
                elif event_type == "round-ended-freezetime" and current_game:
                    game = next(
                        (
                            candidate
                            for candidate in state.get("games", [])
                            if str(candidate.get("id")) == current_game
                        ),
                        None,
                    )
                    if not game:
                        continue
                    for team in game.get("teams", []):
                        if str(team.get("name", "")).casefold() != team_name.casefold():
                            continue
                        for player in team.get("players", []):
                            items = (player.get("inventory") or {}).get("items", [])
                            if any(
                                str(item.get("name", item.get("id", ""))).casefold()
                                == "operator"
                                for item in items
                            ):
                                found.add(
                                    (
                                        str((game.get("map") or {}).get("name", "")).title(),
                                        current_round.get(current_game),
                                        str(player.get("id")),
                                    )
                                )
    return found


def _run_cli(tmp_path):
    output = tmp_path / "cloud9_2775953.json"
    completed = subprocess.run(
        [
            str(ROOT / "parser" / ".venv" / "bin" / "python"),
            str(PARSER),
            str(GRID_FEED),
            "--team",
            "Cloud9",
            "--output",
            str(output),
            "--abilities",
            str(ABILITIES),
        ],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    )
    return json.loads(output.read_text(encoding="utf-8")), completed.stdout


def test_coordinate_projection_uses_axis_swap_and_clamps():
    maps = read_map_data()
    assert project_position({"x": 0, "y": 0}, "Ascent", maps) == {
        "x": 81.39,
        "y": 57.32,
    }
    projected = project_position({"x": -1_000_000, "y": 1_000_000}, "Ascent", maps)
    assert 0 <= projected["x"] <= 100
    assert 0 <= projected["y"] <= 100


def test_agent_names_are_canonicalized_in_sniper_and_hero_drop_fields():
    maps = read_map_data()
    for grid_agent in ("kayo", "kay/o", "Kay/O"):
        assert _sniper_metadata("sniper", {"agent": grid_agent})["agent"] == "KAY/O"

        round_data = {
            "map": "Pearl",
            "round_number": "R1",
            "players": {
                "sniper": {
                    "id": "sniper",
                    "name": "Player",
                    "team_id": "blue",
                    "side": "defender",
                }
            },
            "contacts": {},
            "postfreeze_positions": {"sniper": {"x": 0, "y": 0}},
            "first_contact_positions": {"dropper": {"x": 0, "y": 0}},
            "hero_drops": {
                "sniper": {
                    "dropper_team_id": "blue",
                    "dropper_id": "dropper",
                    "dropper_name": "Mako",
                    "dropper_agent": grid_agent,
                    "kept_weapon": "Sheriff",
                }
            },
            "kills": [],
            "winner_team_id": None,
        }
        row = _build_round_row(round_data, "sniper", "blue", maps)
        assert row["heroDrop"]["dropperAgent"] == "KAY/O"

    for agent in ("Jett", "Omen", "Tejo", "Waylay", "Vyse", "Veto", "Miks", "Hush"):
        assert _sniper_metadata("sniper", {"agent": agent.lower()})["agent"] == agent


def _handoff_snapshots(kept_weapon):
    start = {
        "sniper": {
            "team_id": "blue",
            "money": 3000,
            "loadout_value": 800,
            "inventory_items": ["Classic"],
            "has_operator": False,
        },
        "dropper": {
            "team_id": "blue",
            "name": "Mako",
            "agent": "astra",
            "money": 3000,
            "loadout_value": 10000,
            "inventory_items": ["Operator", "Vandal"],
            "has_operator": True,
        },
    }
    end = {
        "sniper": {
            "team_id": "blue",
            "money": 3000,
            "loadout_value": 5500,
            "inventory_items": ["Classic", "Operator"],
            "has_operator": True,
        },
        "dropper": {
            "team_id": "blue",
            "name": "Mako",
            "agent": "astra",
            "money": 3000,
            "loadout_value": 5300,
            "inventory_items": ["Melee", kept_weapon],
            "has_operator": False,
        },
    }
    return start, end


def test_economy_snapshots_detect_weak_anchor_sheriff_and_stinger_handoffs():
    for kept_weapon in ("Sheriff", "Stinger"):
        start, end = _handoff_snapshots(kept_weapon)
        detected = _detect_hero_drops(start, end)

        assert detected["sniper"]["dropper_name"] == "Mako"
        assert detected["sniper"]["kept_weapon"] == kept_weapon

        counter_play = _counter_play(
            "Pearl",
            "defense",
            "B Main",
            {"x": 13.42, "y": 60.01},
            {"x": 9.04, "y": 42.77},
            {
                "dropperName": "Mako",
                "dropperArea": "A Site",
                "keptWeapon": detected["sniper"]["kept_weapon"],
            },
            read_map_data(),
            9,
        )
        assert counter_play["strategyType"] == "exploit_weak_anchor"
        assert kept_weapon in counter_play["callout"]


def test_rich_drop_uses_highest_tier_weapon_and_is_rejected():
    inventory = ["Melee", "Shorty", "Phantom"]
    assert _kept_weapon({"inventory_items": inventory}) == "Phantom"

    start, end = _handoff_snapshots("Phantom")
    end["dropper"]["inventory_items"] = inventory
    start["backup"] = {
        "team_id": "blue",
        "money": 5000,
        "loadout_value": 8000,
        "inventory_items": ["Vandal"],
        "has_operator": False,
    }
    end["backup"] = {
        "team_id": "blue",
        "money": 5000,
        "loadout_value": 5000,
        "inventory_items": ["Sheriff"],
        "has_operator": False,
    }
    assert _detect_hero_drops(start, end) == {}


def test_hero_drop_weak_anchor_detection_compares_zones():
    assert is_weak_anchor("A Site", "B Main")
    assert is_weak_anchor("Mid Market", "A Main")
    assert not is_weak_anchor("A Site", "A Main")
    assert not is_weak_anchor("B Site", "B Screen")
    counter_play = _counter_play(
        "Pearl",
        "defense",
        "B Main",
        {"x": 13.42, "y": 60.01},
        {"x": 9.04, "y": 42.77},
        {
            "dropperName": "Mako",
            "dropperArea": "A Site",
            "keptWeapon": "Sheriff",
        },
        read_map_data(),
        9,
    )
    assert counter_play["strategyType"] == "exploit_weak_anchor"
    assert "Mako" in counter_play["callout"]
    assert not counter_play["callout"].startswith(("Attackers:", "Defenders:"))


def test_counter_play_callout_matches_grid_side_perspective():
    maps = read_map_data()

    def callout_for(side):
        return _counter_play(
            "Pearl",
            side,
            "A Main",
            {"x": 13.42, "y": 60.01},
            {"x": 9.04, "y": 42.77},
            None,
            maps,
            9,
        )["callout"]

    defense_callout = callout_for("defender")
    attack_callout = callout_for("attacker")

    assert "defensive Operator angle" in defense_callout
    assert "attacking Operator angle" not in defense_callout
    assert "attacking Operator angle" in attack_callout
    assert "defensive Operator angle" not in attack_callout


def test_phase_time_buckets_match_tactical_summary_thresholds():
    assert _phase_for_time(14) == "opening"
    assert _phase_for_time(14.01) == "mid"
    assert _phase_for_time(35) == "mid"
    assert _phase_for_time(35.01) == "post-plant"
    assert _phase_for_time(20, plant_time_sec=18) == "post-plant"


def test_full_cloud9_grid_parse_matches_locked_schema(tmp_path):
    profile, stdout = _run_cli(tmp_path)
    sample = json.loads(SAMPLE.read_text(encoding="utf-8"))
    spec_text = SPEC.read_text(encoding="utf-8")

    assert set(profile) == set(sample) == {"meta", "snipers", "rounds", "counterPlan"}
    assert set(profile["meta"]) == set(sample["meta"])
    assert set(profile["meta"]) == {
        "opponentTeam",
        "matchLabel",
        "isSynthetic",
        "maps",
        "mapRoundTotals",
    }
    assert "mapRoundTotals" in spec_text and "heroDrop" in spec_text
    assert profile["meta"]["opponentTeam"] == "Cloud9"
    assert profile["meta"]["isSynthetic"] is False
    assert profile["meta"]["maps"] == ["Lotus", "Fracture", "Pearl"]
    assert set(profile["meta"]["mapRoundTotals"]) == set(profile["meta"]["maps"])
    assert profile["meta"]["mapRoundTotals"] == _expected_map_totals("Cloud9")
    assert len(profile["rounds"]) == len(_expected_operator_rounds("Cloud9")) == 1
    assert "Maps parsed: Lotus, Fracture, Pearl" in stdout
    assert "Operator rounds: 1" in stdout
    assert "Hero-Drops detected: 0" in stdout
    assert profile["rounds"]

    sample_round = sample["rounds"][0]
    for round_data in profile["rounds"]:
        assert set(round_data) == set(sample_round)
        assert round_data["map"] in profile["meta"]["maps"]
        assert round_data["roundNumber"] >= 1
        assert round_data["side"] in {"attack", "defense"}
        assert round_data["phase"] in {"opening", "mid", "post-plant"}
        assert round_data["economy"] in {"full-buy", "hero-drop"}
        assert round_data["outcome"] in {"kill", "death", "trade", "no_contact"}
        assert isinstance(round_data["killsInRound"], int)
        assert 0 <= round_data["killsInRound"] <= 5
        assert isinstance(round_data["opponentWonRound"], bool)
        assert round_data["timeSec"] >= 0
        if round_data["timeSec"] == 51:
            assert round_data["phase"] == "post-plant"
        for point in (round_data["position"], round_data["sightlineEnd"]):
            assert set(point) == {"x", "y"}
            assert all(math.isfinite(value) and 0 <= value <= 100 for value in point.values())

        counter_play = round_data["counterPlay"]
        assert set(counter_play) == set(sample_round["counterPlay"])
        assert counter_play["strategyType"] in {"utility_deny", "exploit_weak_anchor"}
        assert counter_play["utilityType"] in {"smoke", "flash", "recon", "molly"}
        assert counter_play["utilityTimeSec"] >= 0
        for point in (counter_play["utilityPos"], counter_play["repeekPos"]):
            assert all(0 <= value <= 100 for value in point.values())
        if counter_play["strategyType"] == "utility_deny":
            for axis in ("x", "y"):
                expected = round(
                    round_data["position"][axis]
                    + 0.45
                    * (
                        round_data["sightlineEnd"][axis]
                        - round_data["position"][axis]
                    ),
                    2,
                )
                assert counter_play["utilityPos"][axis] == expected

        hero_drop = round_data["heroDrop"]
        if hero_drop is not None:
            assert set(hero_drop) == set(sample_round["heroDrop"])
            assert hero_drop["droppedWeapon"] == "Operator"
            assert hero_drop["keptWeapon"] in {
                "Judge",
                "Spectre",
                "Ares",
                "Marshal",
                "Stinger",
                "Bucky",
                "Sheriff",
                "Ghost",
                "Frenzy",
                "Shorty",
                "Classic",
            }
            for value in hero_drop["dropperPosition"].values():
                assert 0 <= value <= 100

    assert set(profile["counterPlan"]) == {
        f"{map_name}_{side}"
        for map_name in profile["meta"]["maps"]
        for side in ("attack", "defense")
    }
    for plan in profile["counterPlan"].values():
        assert set(plan) == {"highRiskAngles", "utilityCounters", "ecoPunish"}
        assert all(
            set(angle) == {"area", "frequencyPct", "severity"}
            and angle["severity"] in {"high", "medium", "low"}
            for angle in plan["highRiskAngles"]
        )
        assert all(
            set(counter) == {"type", "target", "timing"}
            for counter in plan["utilityCounters"]
        )
        assert all(isinstance(callout, str) for callout in plan["ecoPunish"])
    assert all(
        set(sniper) == set(sample["snipers"][0])
        and sniper["opRounds"] > 0
        and 0 <= sniper["buyRatePct"] <= 100
        for sniper in profile["snipers"]
    )
