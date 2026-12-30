import json
import math
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from parser.parse_grid import (
    CANONICAL_ECONOMY_TIERS,
    CANONICAL_SNIPER_WEAPONS,
    _build_round_row,
    _counter_play,
    _detect_hero_drops,
    _kept_weapon,
    _phase_for_time,
    _sniper_metadata,
    _timing_window_for_time,
    classify_economy_tier,
    compute_position_provenance,
    infer_economy_tier,
    is_weak_anchor,
    normalize_sniper_weapon,
    open_jsonl,
    parse_match,
    pick_primary_sniper_weapon,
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
                                in {"operator", "outlaw", "marshal"}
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
    assert _timing_window_for_time(18) == "0_20"
    assert _timing_window_for_time(20) == "0_20"
    assert _timing_window_for_time(21) == "20_40"
    assert _timing_window_for_time(40) == "20_40"
    assert _timing_window_for_time(41) == "40_plus"
    assert _timing_window_for_time(-1) is None

    assert _phase_for_time(20) == "opening"
    assert _phase_for_time(20.01) == "mid"
    assert _phase_for_time(40) == "mid"
    assert _phase_for_time(40.01) == "late_preplant"
    assert _phase_for_time(38, plant_time_sec=None, spike_planted=False) == "mid"
    assert _phase_for_time(52, plant_time_sec=None, spike_planted=False) == "late_preplant"
    assert _phase_for_time(38, plant_time_sec=32, spike_planted=True) == "post_plant"
    assert _phase_for_time(51, plant_time_sec=51.78, spike_planted=True) == "late_preplant"
    assert _phase_for_time(20, plant_time_sec=18) == "post_plant"


def test_full_cloud9_grid_parse_matches_locked_schema(tmp_path):
    profile, stdout = _run_cli(tmp_path)
    sample = json.loads(SAMPLE.read_text(encoding="utf-8"))
    spec_text = SPEC.read_text(encoding="utf-8")

    assert set(profile) == set(sample) == {"meta", "snipers", "rounds", "counterPlan"}
    assert set(sample["meta"]).issubset(set(profile["meta"]))
    assert set(profile["meta"]) == {
        "opponentTeam",
        "teamName",
        "opposingTeam",
        "matchCount",
        "teamPerspectives",
        "matchLabel",
        "isSynthetic",
        "maps",
        "mapRoundTotals",
        "roundsByEconomyTier",
        "counterTeamAgents",
    }
    assert profile["meta"]["teamName"] == "Cloud9"
    assert profile["meta"]["opposingTeam"]
    assert profile["meta"]["matchCount"] == 1
    assert profile["meta"]["teamPerspectives"]
    assert set(profile["meta"]["counterTeamAgents"]) == set(profile["meta"]["maps"])
    assert set(profile["meta"]["counterTeamAgents"]["Pearl"]) == {
        "Astra",
        "Killjoy",
        "Neon",
        "Sova",
        "Yoru",
    }
    assert set(profile["meta"]["counterTeamAgents"]["Lotus"]) == {
        "Breach",
        "Neon",
        "Omen",
        "Tejo",
        "Vyse",
    }
    assert set(profile["meta"]["counterTeamAgents"]["Fracture"]) == {
        "Breach",
        "Brimstone",
        "Cypher",
        "Raze",
        "Tejo",
    }
    assert "mapRoundTotals" in spec_text and "heroDrop" in spec_text
    assert "roundsByEconomyTier" in spec_text and "sniperWeapon" in spec_text
    assert profile["meta"]["opponentTeam"] == "Cloud9"
    assert profile["meta"]["isSynthetic"] is False
    assert profile["meta"]["maps"] == ["Lotus", "Fracture", "Pearl"]
    assert set(profile["meta"]["mapRoundTotals"]) == set(profile["meta"]["maps"])
    assert profile["meta"]["mapRoundTotals"] == _expected_map_totals("Cloud9")
    for map_name, side_totals in profile["meta"]["mapRoundTotals"].items():
        tier_sides = profile["meta"]["roundsByEconomyTier"][map_name]
        for side_key in ("attack", "defense"):
            assert set(tier_sides[side_key]) == set(CANONICAL_ECONOMY_TIERS)
            assert sum(tier_sides[side_key].values()) == side_totals[side_key]

    expected_post_freeze = _expected_operator_rounds("Cloud9")
    assert len(profile["rounds"]) >= len(expected_post_freeze) >= 5
    assert "Maps parsed: Lotus, Fracture, Pearl" in stdout
    assert f"Sniper rounds: {len(profile['rounds'])}" in stdout
    assert profile["rounds"]

    sample_round = sample["rounds"][0]
    for round_data in profile["rounds"]:
        assert set(sample_round).issubset(set(round_data))
        assert round_data["map"] in profile["meta"]["maps"]
        assert round_data["roundNumber"] >= 1
        assert round_data["side"] in {"attack", "defense"}
        assert round_data["phase"] in {"opening", "mid", "late_preplant", "post_plant"}
        assert round_data["timingWindow"] in {"0_20", "20_40", "40_plus"}
        assert isinstance(round_data["spikePlanted"], bool)
        assert round_data["economy"] in {"full-buy", "hero-drop"}
        assert round_data["sniperWeapon"] in CANONICAL_SNIPER_WEAPONS
        assert round_data["economyTier"] in CANONICAL_ECONOMY_TIERS
        assert round_data["outcome"] in {"kill", "death", "trade", "no_contact"}
        assert isinstance(round_data["killsInRound"], int)
        assert 0 <= round_data["killsInRound"] <= 5
        assert isinstance(round_data["opponentWonRound"], bool)
        assert round_data["positionBasis"] in {
            "setup_and_contact",
            "ability_and_contact",
            "first_contact",
        }
        assert set(round_data["contactPos"]) == {"x", "y"}
        assert round_data["holdDurationMeasured"] is False
        assert isinstance(round_data["positionEventType"], str) and round_data["positionEventType"]
        if round_data["positionBasis"] == "first_contact":
            assert round_data["setupPos"] is None
        else:
            assert set(round_data["setupPos"]) == {"x", "y"}
        assert round_data["timeSec"] >= 0
        if round_data["timeSec"] == 51:
            assert round_data["timingWindow"] == "40_plus"
            if not (
                round_data["spikePlanted"]
                and round_data["plantTimeSec"] is not None
                and round_data["timeSec"] >= round_data["plantTimeSec"]
            ):
                assert round_data["phase"] == "late_preplant"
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
            assert hero_drop["droppedWeapon"] in {"Operator", "Outlaw"}
            assert round_data["sniperWeapon"] in {"operator", "outlaw"}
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


def test_canonical_sniper_normalization_and_priority():
    assert normalize_sniper_weapon("Operator") == "operator"
    assert normalize_sniper_weapon("outlaw") == "outlaw"
    assert normalize_sniper_weapon("damageDealtSource-Marshal") == "marshal"
    assert normalize_sniper_weapon("Tour de Force") == "tour_de_force"
    assert normalize_sniper_weapon("tour-de-force") == "tour_de_force"
    assert normalize_sniper_weapon("Headhunter") is None
    assert normalize_sniper_weapon("Chamber Head Hunter") is None
    assert normalize_sniper_weapon("Vandal") is None

    assert pick_primary_sniper_weapon(["marshal", "outlaw"]) == "outlaw"
    assert pick_primary_sniper_weapon(["outlaw", "tour_de_force"]) == "tour_de_force"
    assert pick_primary_sniper_weapon(["tour_de_force", "operator"]) == "operator"
    assert pick_primary_sniper_weapon(["headhunter", "marshal"]) == "marshal"


def test_economy_tier_classification_and_inference():
    assert classify_economy_tier(team_avg_loadout=950, round_number=1) == "eco"
    assert classify_economy_tier(team_avg_loadout=2800, round_number=2) == "force"
    assert classify_economy_tier(team_avg_loadout=4400, round_number=5) == "full_buy"
    assert (
        classify_economy_tier(
            team_avg_loadout=4200, round_number=3, won_prior_two_in_half=True
        )
        == "bonus"
    )
    assert (
        classify_economy_tier(
            team_avg_loadout=4200, round_number=15, won_prior_two_in_half=True
        )
        == "bonus"
    )
    assert (
        classify_economy_tier(
            team_avg_loadout=4200, round_number=4, won_prior_two_in_half=True
        )
        == "full_buy"
    )
    assert classify_economy_tier(explicit_tag="Bonus", team_avg_loadout=4500) == "bonus"

    assert infer_economy_tier(sniper_weapon="outlaw") == "force"
    assert infer_economy_tier(sniper_weapon="marshal", round_number=1) == "eco"
    assert infer_economy_tier(
        sniper_weapon="marshal", inventory_names=["Marshal", "LightShield"]
    ) == "force"
    assert infer_economy_tier(
        sniper_weapon="tour_de_force", inventory_names=["Tour de Force", "Vandal"]
    ) == "full_buy"
    assert infer_economy_tier(sniper_weapon="operator") == "full_buy"


def test_outlaw_hero_drop_light_sidearm_only_and_no_marshal_tdf_drops():
    for kept in ("Classic", "Ghost", "Frenzy", "Shorty"):
        start = {
            "sniper": {
                "team_id": "blue",
                "money": 1200,
                "loadout_value": 800,
                "inventory_items": ["Classic"],
                "has_operator": False,
                "has_outlaw": False,
            },
            "dropper": {
                "team_id": "blue",
                "name": "Mako",
                "agent": "astra",
                "money": 2900,
                "loadout_value": 2400,
                "inventory_items": ["Outlaw"],
                "has_operator": False,
                "has_outlaw": True,
            },
        }
        end = {
            "sniper": {
                "team_id": "blue",
                "money": 1200,
                "loadout_value": 3200,
                "inventory_items": ["Classic", "Outlaw"],
                "has_operator": False,
                "has_outlaw": True,
            },
            "dropper": {
                "team_id": "blue",
                "name": "Mako",
                "agent": "astra",
                "money": 2900,
                "loadout_value": 400,
                "inventory_items": ["Melee", kept],
                "has_operator": False,
                "has_outlaw": False,
            },
        }
        detected = _detect_hero_drops(start, end)
        assert detected["sniper"]["dropped_weapon"] == "Outlaw"
        assert detected["sniper"]["kept_weapon"] == kept

    for non_light in ("Sheriff", "Stinger", "Spectre"):
        start = {
            "sniper": {
                "team_id": "blue",
                "money": 1200,
                "loadout_value": 800,
                "inventory_items": ["Classic"],
                "has_operator": False,
                "has_outlaw": False,
            },
            "dropper": {
                "team_id": "blue",
                "name": "Mako",
                "agent": "astra",
                "money": 3200,
                "loadout_value": 3200,
                "inventory_items": ["Outlaw", non_light],
                "has_operator": False,
                "has_outlaw": True,
            },
        }
        end = {
            "sniper": {
                "team_id": "blue",
                "money": 1200,
                "loadout_value": 3200,
                "inventory_items": ["Classic", "Outlaw"],
                "has_operator": False,
                "has_outlaw": True,
            },
            "dropper": {
                "team_id": "blue",
                "name": "Mako",
                "agent": "astra",
                "money": 3200,
                "loadout_value": 800,
                "inventory_items": ["Melee", non_light],
                "has_operator": False,
                "has_outlaw": False,
            },
        }
        assert _detect_hero_drops(start, end) == {}

    maps = read_map_data()
    for sniper_weapon in ("marshal", "tour_de_force"):
        round_data = {
            "map": "Pearl",
            "round_number": 5,
            "sniper_weapons_by_player": {"sniper": {sniper_weapon}},
            "players": {
                "sniper": {
                    "id": "sniper",
                    "name": "Soren",
                    "team_id": "blue",
                    "side": "defender",
                    "loadout_value": 1500,
                    "inventory_items": ["Classic"],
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
                    "dropper_agent": "astra",
                    "dropped_weapon": "Outlaw",
                    "kept_weapon": "Classic",
                }
            },
            "kills": [],
            "winner_team_id": None,
        }
        row = _build_round_row(round_data, "sniper", "blue", maps)
        assert row["sniperWeapon"] == sniper_weapon
        assert row["heroDrop"] is None
        assert row["economy"] == "full-buy"


def test_synthetic_jsonl_covers_tour_de_force_headhunter_marshal_and_bonus(tmp_path):
    feed = tmp_path / "synthetic_multi_sniper.jsonl"

    def make_player(pid, name, team_id, agent, pos, money, loadout, items):
        return {
            "id": pid,
            "name": name,
            "teamId": team_id,
            "character": {"name": agent},
            "position": pos,
            "money": money,
            "loadoutValue": loadout,
            "inventory": {"items": [{"name": item} for item in items]},
        }

    def make_game_state(round_num, blue_players, red_players, clock_sec):
        return {
            "id": "g1",
            "map": {"name": "Pearl"},
            "clock": {"currentSeconds": clock_sec, "ticksBackwards": True},
            "teams": [
                {"id": "blue", "name": "Alpha", "side": "defender", "players": blue_players},
                {"id": "red", "name": "Beta", "side": "attacker", "players": red_players},
            ],
        }

    envelopes = []
    # Series start
    envelopes.append({
        "occurredAt": "2026-03-01T10:00:00Z",
        "events": [{
            "id": "e0",
            "type": "series-started-game",
            "target": {"id": "g1", "state": {"map": {"name": "Pearl"}, "teams": [
                {"id": "blue", "name": "Alpha", "side": "defender"},
                {"id": "red", "name": "Beta", "side": "attacker"},
            ]}},
            "seriesState": {"games": [{"id": "g1", "map": {"name": "Pearl"}, "teams": []}]},
        }],
    })

    def add_round(num, t_base, b1_items, b2_items, b1_loadout, b2_loadout, winner, live_events):
        start_g = make_game_state(
            num,
            [
                make_player("p1", "Soren", "blue", "Chamber", {"x": 0, "y": 0}, 800, b1_loadout[0], b1_items[0]),
                make_player("p2", "Mako", "blue", "Astra", {"x": 2000, "y": 2000}, 2800, b2_loadout[0], b2_items[0]),
            ],
            [make_player("r1", "Opp", "red", "Jett", {"x": 1000, "y": 1000}, 1000, 1000, ["Classic"])],
            30,
        )
        end_g = make_game_state(
            num,
            [
                make_player("p1", "Soren", "blue", "Chamber", {"x": 0, "y": 0}, 800, b1_loadout[1], b1_items[1]),
                make_player("p2", "Mako", "blue", "Astra", {"x": 2000, "y": 2000}, 2800, b2_loadout[1], b2_items[1]),
            ],
            [make_player("r1", "Opp", "red", "Jett", {"x": 1000, "y": 1000}, 1000, 1000, ["Classic"])],
            100,
        )
        envelopes.append({
            "occurredAt": f"2026-03-01T10:{t_base:02d}:00Z",
            "events": [
                {"id": f"r{num}_s", "type": "game-started-round", "actor": {"id": "g1", "state": start_g}, "target": {"id": f"round-{num}"}, "seriesState": {"games": [start_g]}},
                {"id": f"r{num}_fs", "type": "round-started-freezetime", "seriesState": {"games": [start_g]}},
                {"id": f"r{num}_fe", "type": "round-ended-freezetime", "seriesState": {"games": [end_g]}},
            ],
        })
        for idx, ev in enumerate(live_events):
            ev_copy = dict(ev)
            ev_copy.setdefault("id", f"r{num}_l{idx}")
            ev_copy.setdefault("seriesState", {"games": [end_g]})
            envelopes.append({
                "occurredAt": f"2026-03-01T10:{t_base:02d}:{10 + idx:02d}Z",
                "events": [ev_copy],
            })
        envelopes.append({
            "occurredAt": f"2026-03-01T10:{t_base:02d}:50Z",
            "events": [
                {"id": f"r{num}_w", "type": "team-won-round", "actor": {"id": winner}, "seriesState": {"games": [end_g]}},
                {"id": f"r{num}_e", "type": "game-ended-round", "seriesState": {"games": [end_g]}},
            ],
        })

    # R1: Eco win with Chamber Headhunter ONLY (must NOT appear in sniper rounds)
    add_round(
        1, 1,
        (["Classic"], ["Classic"]),
        (["Classic"], ["Classic"]),
        (700, 700),
        (700, 700),
        "blue",
        [
            {"type": "player-used-ability", "actor": {"id": "p1", "type": "player", "state": {"ability": {"name": "Headhunter"}}}},
            {"type": "player-killed-player", "actor": {"id": "p1", "type": "player", "state": {"weaponName": "Headhunter"}}, "target": {"id": "r1", "type": "player"}},
        ],
    )
    # R2: Force win with Outlaw Hero-Drop (Mako drops Outlaw, keeps Ghost)
    add_round(
        2, 2,
        (["Classic"], ["Classic", "Outlaw"]),
        (["Outlaw", "Ghost"], ["Ghost"]),
        (600, 3000),
        (3900, 1500),
        "blue",
        [
            {"type": "player-killed-player", "actor": {"id": "p1", "type": "player", "state": {"weaponName": "Outlaw"}}, "target": {"id": "r1", "type": "player"}},
        ],
    )
    # R3: Bonus carryover after R1 & R2 wins + Chamber casts Tour de Force ult
    add_round(
        3, 3,
        (["Vandal"], ["Vandal"]),
        (["Vandal"], ["Vandal"]),
        (4100, 4100),
        (4100, 4100),
        "red",
        [
            {"type": "player-used-ability", "actor": {"id": "p1", "type": "player", "state": {"ability": {"name": "Tour de Force"}, "slot": "ULTIMATE"}}},
            {"type": "player-killed-player", "actor": {"id": "p1", "type": "player", "state": {"weaponName": "Tour de Force"}}, "target": {"id": "r1", "type": "player"}},
        ],
    )
    # R4: Mid-round Marshal pickup (team loadout < 2000 -> eco; marshal never hero-drop)
    add_round(
        4, 4,
        (["Classic"], ["Classic"]),
        (["Classic"], ["Classic"]),
        (900, 900),
        (900, 900),
        "red",
        [
            {"type": "player-pickedUp-item", "actor": {"id": "p1", "type": "player"}, "target": {"id": "item1", "state": {"name": "Marshal"}}},
        ],
    )

    feed.write_text("\n".join(json.dumps(env) for env in envelopes) + "\n", encoding="utf-8")
    profile = parse_match(feed, "Alpha")

    assert [r["roundNumber"] for r in profile["rounds"]] == [2, 3, 4]
    by_num = {r["roundNumber"]: r for r in profile["rounds"]}
    assert by_num[2]["sniperWeapon"] == "outlaw"
    assert by_num[2]["economyTier"] == "force"
    assert by_num[2]["heroDrop"]["droppedWeapon"] == "Outlaw"
    assert by_num[2]["heroDrop"]["keptWeapon"] == "Ghost"

    assert by_num[3]["sniperWeapon"] == "tour_de_force"
    assert by_num[3]["economyTier"] == "bonus"
    assert by_num[3]["heroDrop"] is None

    assert by_num[4]["sniperWeapon"] == "marshal"
    assert by_num[4]["economyTier"] == "eco"
    assert by_num[4]["heroDrop"] is None

    assert profile["meta"]["roundsByEconomyTier"]["Pearl"]["defense"] == {
        "eco": 2,
        "force": 1,
        "bonus": 1,
        "full_buy": 0,
    }


def test_angle_classifier_and_parse_grid_parity():
    from parser.angle_classifier import (
        build_round_angle_classification,
        classify_angle_aggression,
    )

    maps = read_map_data()

    agg = classify_angle_aggression(
        {
            "map": "Pearl",
            "side": "defense",
            "phase": "opening",
            "targetArea": "B Main / B Screen",
            "outcome": "kill",
            "timeSec": 9,
            "position": {"x": 11.2, "y": 60.5},
            "sightlineEnd": {"x": 9.04, "y": 42.77},
            "escapeProfile": {"type": "dash", "label": "Tailwind Dash"},
        },
        {"mapsData": maps},
    )
    assert agg["angleType"] == "aggressive"
    assert agg["label"] == "Aggressive"
    assert agg["confidence"] == "high"
    assert agg["signals"] == {
        "zoneDepth": "forward",
        "timingBucket": "early",
        "isOffAxisOrExposed": False,
    }

    pas = classify_angle_aggression(
        {
            "map": "Pearl",
            "side": "attack",
            "phase": "post-plant",
            "targetArea": "B Screen / B Main Post-Plant",
            "outcome": "kill",
            "timeSec": 74,
            "position": {"x": 9.04, "y": 42.77},
            "sightlineEnd": {"x": 11.2, "y": 60.5},
            "escapeProfile": {"type": "held_angle", "label": "Held Angle"},
        },
        {"mapsData": maps},
    )
    assert pas["angleType"] == "passive"
    assert pas["confidence"] == "high"

    off = classify_angle_aggression(
        {
            "map": "Pearl",
            "side": "attack",
            "phase": "mid",
            "targetArea": "B Link / B Site",
            "outcome": "kill",
            "timeSec": 16,
            "position": {"x": 43.8, "y": 50.8},
            "sightlineEnd": {"x": 26.5, "y": 50.8},
            "escapeProfile": {"type": "teleport", "label": "Rendezvous TP"},
        },
        {"mapsData": maps},
    )
    assert off["angleType"] == "off_angle"
    assert off["label"] == "Off-angle"
    assert off["confidence"] == "high"
    assert off["signals"]["isOffAxisOrExposed"] is True

    mibr = json.loads(
        (ROOT / "parser" / "output" / "mibr_2775970.json").read_text(encoding="utf-8")
    )
    for round_item in mibr["rounds"]:
        attached = build_round_angle_classification(round_item, {"mapsData": maps})
        assert attached["angleType"] in ("aggressive", "passive", "off_angle")
        assert attached["angleLabel"] in ("Aggressive", "Passive", "Off-angle")
        assert attached["angleConfidence"] in ("high", "medium")
        assert isinstance(attached["angleReason"], str) and attached["angleReason"]

    round_row = _build_round_row(
        {
            "round_number": 5,
            "map": "Pearl",
            "side": "defender",
            "winner_team_id": "blue",
            "players": {
                "sniper": {
                    "side": "defender",
                    "name": "Kiro",
                    "agent": "jett",
                    "loadout_value": 5500,
                    "inventory_items": ["Operator"],
                }
            },
            "sniper_weapons_by_player": {"sniper": {"operator"}},
            "contacts": {"sniper": {"time_sec": 9.0, "opponent_id": None}},
            "postfreeze_positions": {"sniper": {"x": -4500, "y": 4000}},
            "first_contact_positions": {},
            "hero_drops": {},
            "kills": [{"killer_id": "sniper", "victim_id": "opp1", "time_sec": 9.0}],
        },
        "sniper",
        "blue",
        maps,
    )
    assert "angleClassification" in round_row
    assert round_row["angleClassification"]["angleType"] in (
        "aggressive",
        "passive",
        "off_angle",
    )
    assert round_row["angleClassification"]["angleReason"]

    late_unplanted = classify_angle_aggression(
        {
            "map": "Pearl",
            "side": "defense",
            "phase": "late_preplant",
            "spikePlanted": False,
            "plantTimeSec": None,
            "targetArea": "B Main / B Screen",
            "outcome": "no_contact",
            "timeSec": 52,
            "position": {"x": 11.2, "y": 60.5},
            "sightlineEnd": {"x": 9.04, "y": 42.77},
        },
        {"mapsData": maps},
    )
    assert late_unplanted["angleType"] == "passive"
    assert late_unplanted["signals"]["timingBucket"] == "late"
    assert "Late pre-plant" in late_unplanted["reason"]
    assert "Post-plant" not in late_unplanted["reason"]


def test_event_gated_phase_and_spike_plant_extraction(tmp_path):
    def make_player(pid, name, team_id, agent, pos, items):
        return {
            "id": pid,
            "name": name,
            "teamId": team_id,
            "character": {"name": agent},
            "position": pos,
            "money": 300,
            "loadoutValue": 5700 if "Operator" in items else 4000,
            "inventory": {"items": [{"name": item} for item in items]},
        }

    def make_game_state(blue_items, clock_sec):
        return {
            "id": "g1",
            "map": {"name": "Pearl"},
            "clock": {"currentSeconds": clock_sec, "ticksBackwards": True},
            "teams": [
                {
                    "id": "blue",
                    "name": "Alpha",
                    "side": "defender",
                    "players": [
                        make_player("p1", "Ace", "blue", "Jett", {"x": -4500, "y": 4000}, blue_items)
                    ],
                },
                {
                    "id": "red",
                    "name": "Beta",
                    "side": "attacker",
                    "players": [
                        make_player("e1", "Enemy1", "red", "Sova", {"x": -5200, "y": 3800}, ["Vandal"])
                    ],
                },
            ],
        }

    envelopes = [
        {
            "occurredAt": "2026-03-01T10:00:00Z",
            "events": [{
                "id": "e0",
                "type": "series-started-game",
                "target": {"id": "g1", "state": {"map": {"name": "Pearl"}, "teams": [
                    {"id": "blue", "name": "Alpha", "side": "defender"},
                    {"id": "red", "name": "Beta", "side": "attacker"},
                ]}},
                "seriesState": {"games": [{"id": "g1", "map": {"name": "Pearl"}, "teams": []}]},
            }],
        }
    ]

    def add_timed_round(num, base_min, events_spec):
        g_start = make_game_state(["Operator"], 30)
        g_end = make_game_state(["Operator"], 100)
        envelopes.append({
            "occurredAt": f"2026-03-01T10:{base_min:02d}:00Z",
            "events": [
                {"id": f"r{num}_s", "type": "game-started-round", "actor": {"id": "g1", "state": g_start}, "target": {"id": f"round-{num}"}, "seriesState": {"games": [g_start]}},
                {"id": f"r{num}_fs", "type": "round-started-freezetime", "seriesState": {"games": [g_start]}},
                {"id": f"r{num}_fe", "type": "round-ended-freezetime", "seriesState": {"games": [g_end]}},
            ],
        })
        for idx, (offset_sec, ev_type, extra) in enumerate(events_spec):
            g_live = make_game_state(["Operator"], max(0, 100 - offset_sec))
            hh = 10 + (base_min * 60 + offset_sec) // 3600
            mm = ((base_min * 60 + offset_sec) % 3600) // 60
            ss = offset_sec % 60
            ev = {
                "id": f"r{num}_l{idx}",
                "type": ev_type,
                "seriesState": {"games": [g_live]},
                **extra,
            }
            envelopes.append({
                "occurredAt": f"2026-03-01T{hh:02d}:{mm:02d}:{ss:02d}Z",
                "events": [ev],
            })
        end_offset = 65
        hh = 10 + (base_min * 60 + end_offset) // 3600
        mm = ((base_min * 60 + end_offset) % 3600) // 60
        ss = end_offset % 60
        envelopes.append({
            "occurredAt": f"2026-03-01T{hh:02d}:{mm:02d}:{ss:02d}Z",
            "events": [
                {"id": f"r{num}_w", "type": "team-won-round", "actor": {"id": "blue"}, "seriesState": {"games": [g_end]}},
                {"id": f"r{num}_e", "type": "game-ended-round", "seriesState": {"games": [g_end]}},
            ],
        })

    # R1: 38s kill, NO spike plant -> timingWindow=20_40, phase=mid
    add_timed_round(1, 1, [
        (38, "player-killed-player", {"actor": {"id": "p1", "type": "player"}, "target": {"id": "e1", "type": "player"}}),
    ])
    # R2: 52s kill, NO spike plant -> timingWindow=40_plus, phase=late_preplant
    add_timed_round(2, 3, [
        (52, "player-killed-player", {"actor": {"id": "p1", "type": "player"}, "target": {"id": "e1", "type": "player"}}),
    ])
    # R3: plant at 32s, kill at 38s -> spikePlanted=True, plantTimeSec=32.0, phase=post_plant, timingWindow=20_40
    add_timed_round(3, 5, [
        (32, "player-completed-plantBomb", {}),
        (38, "player-killed-player", {"actor": {"id": "p1", "type": "player"}, "target": {"id": "e1", "type": "player"}}),
    ])
    # R4: team-completed-plantBomb at 45s, kill BEFORE plant at 42s -> spikePlanted=True, plantTimeSec=45.0, phase=late_preplant
    add_timed_round(4, 7, [
        (42, "player-killed-player", {"actor": {"id": "p1", "type": "player"}, "target": {"id": "e1", "type": "player"}}),
        (45, "team-completed-plantBomb", {}),
    ])

    feed = tmp_path / "phase_regression.jsonl"
    feed.write_text(
        "\n".join(json.dumps(env) for env in envelopes) + "\n",
        encoding="utf-8",
    )
    profile = parse_match(feed, "Alpha")
    by_round = {r["roundNumber"]: r for r in profile["rounds"]}

    assert by_round[1]["timeSec"] == 38.0
    assert by_round[1]["spikePlanted"] is False
    assert by_round[1]["plantTimeSec"] is None
    assert by_round[1]["timingWindow"] == "20_40"
    assert by_round[1]["phase"] == "mid"

    assert by_round[2]["timeSec"] == 52.0
    assert by_round[2]["spikePlanted"] is False
    assert by_round[2]["plantTimeSec"] is None
    assert by_round[2]["timingWindow"] == "40_plus"
    assert by_round[2]["phase"] == "late_preplant"

    assert by_round[3]["timeSec"] == 38.0
    assert by_round[3]["spikePlanted"] is True
    assert by_round[3]["plantTimeSec"] == 32.0
    assert by_round[3]["timingWindow"] == "20_40"
    assert by_round[3]["phase"] == "post_plant"

    assert by_round[4]["timeSec"] == 42.0
    assert by_round[4]["spikePlanted"] is True
    assert by_round[4]["plantTimeSec"] == 45.0
    assert by_round[4]["timingWindow"] == "40_plus"
    assert by_round[4]["phase"] == "late_preplant"


def test_position_provenance_distinguishes_setup_ability_and_first_contact(tmp_path):
    from parser.angle_classifier import classify_angle_aggression

    def mk_player(pid, name, team_id, agent, pos, items):
        p = {
            "id": pid,
            "name": name,
            "teamId": team_id,
            "character": {"name": agent},
            "money": 300,
            "loadoutValue": 5700 if "Operator" in items else 4000,
            "inventory": {"items": [{"name": item} for item in items]},
        }
        if pos is not None:
            p["position"] = pos
        return p

    def mk_state(pos_p1, pos_e1):
        return {
            "id": "g1",
            "map": {"name": "Pearl"},
            "clock": {"currentSeconds": 90, "ticksBackwards": True},
            "teams": [
                {
                    "id": "blue",
                    "name": "Alpha",
                    "side": "defender",
                    "players": [mk_player("p1", "Ace", "blue", "Jett", pos_p1, ["Operator"])],
                },
                {
                    "id": "red",
                    "name": "Beta",
                    "side": "attacker",
                    "players": [mk_player("e1", "Enemy1", "red", "Sova", pos_e1, ["Vandal"])],
                },
            ],
        }

    envelopes = [
        {
            "occurredAt": "2026-04-01T10:00:00Z",
            "events": [{
                "id": "e0",
                "type": "series-started-game",
                "target": {"id": "g1", "state": {"map": {"name": "Pearl"}, "teams": [
                    {"id": "blue", "name": "Alpha", "side": "defender"},
                    {"id": "red", "name": "Beta", "side": "attacker"},
                ]}},
                "seriesState": {"games": [{"id": "g1", "map": {"name": "Pearl"}, "teams": []}]},
            }],
        },
        # R1: Event-only — no positions at freezetime; combat only on kill -> first_contact, setupPos=None
        {
            "occurredAt": "2026-04-01T10:01:00Z",
            "events": [
                {"id": "r1_s", "type": "game-started-round", "actor": {"id": "g1", "state": mk_state(None, None)}, "target": {"id": "round-1"}, "seriesState": {"games": [mk_state(None, None)]}},
                {"id": "r1_fs", "type": "round-started-freezetime", "seriesState": {"games": [mk_state(None, None)]}},
                {"id": "r1_fe", "type": "round-ended-freezetime", "seriesState": {"games": [mk_state(None, None)]}},
            ],
        },
        {
            "occurredAt": "2026-04-01T10:01:08Z",
            "events": [{
                "id": "r1_k",
                "type": "player-killed-player",
                "actor": {"id": "p1", "type": "player", "state": {"game": {"position": {"x": -4500, "y": 4000}}}},
                "target": {"id": "e1", "type": "player", "state": {"game": {"position": {"x": -5200, "y": 3800}}}},
                "seriesState": {"games": [mk_state({"x": -4500, "y": 4000}, {"x": -5200, "y": 3800})]},
            }],
        },
        {
            "occurredAt": "2026-04-01T10:01:15Z",
            "events": [
                {"id": "r1_w", "type": "team-won-round", "actor": {"id": "blue"}, "seriesState": {"games": [mk_state({"x": -4500, "y": 4000}, {"x": -5200, "y": 3800})]}},
                {"id": "r1_e", "type": "game-ended-round", "seriesState": {"games": [mk_state({"x": -4500, "y": 4000}, {"x": -5200, "y": 3800})]}},
            ],
        },
        # R2: Barrier-drop setup + combat contact -> setup_and_contact, distinct setupPos vs contactPos
        {
            "occurredAt": "2026-04-01T10:02:00Z",
            "events": [
                {"id": "r2_s", "type": "game-started-round", "actor": {"id": "g1", "state": mk_state({"x": 10500, "y": 1400}, {"x": -5500, "y": -3000})}, "target": {"id": "round-2"}, "seriesState": {"games": [mk_state({"x": 10500, "y": 1400}, {"x": -5500, "y": -3000})]}},
                {"id": "r2_fs", "type": "round-started-freezetime", "seriesState": {"games": [mk_state({"x": 10500, "y": 1400}, {"x": -5500, "y": -3000})]}},
                {"id": "r2_fe", "type": "round-ended-freezetime", "seriesState": {"games": [mk_state({"x": -4000, "y": 4600}, {"x": -5000, "y": -2000})]}},
            ],
        },
        {
            "occurredAt": "2026-04-01T10:02:09Z",
            "events": [{
                "id": "r2_d",
                "type": "player-damaged-player",
                "actor": {"id": "p1", "type": "player", "state": {"game": {"position": {"x": -4500, "y": 4000}}}},
                "target": {"id": "e1", "type": "player", "state": {"game": {"position": {"x": -5200, "y": 3800}}}},
                "seriesState": {"games": [mk_state({"x": -4500, "y": 4000}, {"x": -5200, "y": 3800})]},
            }],
        },
        {
            "occurredAt": "2026-04-01T10:02:15Z",
            "events": [
                {"id": "r2_w", "type": "team-won-round", "actor": {"id": "blue"}, "seriesState": {"games": [mk_state({"x": -4500, "y": 4000}, {"x": -5200, "y": 3800})]}},
                {"id": "r2_e", "type": "game-ended-round", "seriesState": {"games": [mk_state({"x": -4500, "y": 4000}, {"x": -5200, "y": 3800})]}},
            ],
        },
        # R3: No barrier pos at freezetime, pre-contact ability anchor + damage contact -> ability_and_contact
        {
            "occurredAt": "2026-04-01T10:03:00Z",
            "events": [
                {"id": "r3_s", "type": "game-started-round", "actor": {"id": "g1", "state": mk_state(None, None)}, "target": {"id": "round-3"}, "seriesState": {"games": [mk_state(None, None)]}},
                {"id": "r3_fs", "type": "round-started-freezetime", "seriesState": {"games": [mk_state(None, None)]}},
                {"id": "r3_fe", "type": "round-ended-freezetime", "seriesState": {"games": [mk_state(None, None)]}},
            ],
        },
        {
            "occurredAt": "2026-04-01T10:03:04Z",
            "events": [{
                "id": "r3_ab",
                "type": "player-used-ability",
                "actor": {"id": "p1", "type": "player", "state": {"ability": {"name": "cloudburst"}, "game": {"position": {"x": -3900, "y": 4400}}}},
                "target": {"id": "cloudburst"},
                "seriesState": {"games": [mk_state({"x": -3900, "y": 4400}, None)]},
            }],
        },
        {
            "occurredAt": "2026-04-01T10:03:10Z",
            "events": [{
                "id": "r3_d",
                "type": "player-damaged-player",
                "actor": {"id": "p1", "type": "player", "state": {"game": {"position": {"x": -4500, "y": 4000}}}},
                "target": {"id": "e1", "type": "player", "state": {"game": {"position": {"x": -5200, "y": 3800}}}},
                "seriesState": {"games": [mk_state({"x": -4500, "y": 4000}, {"x": -5200, "y": 3800})]},
            }],
        },
        {
            "occurredAt": "2026-04-01T10:03:15Z",
            "events": [
                {"id": "r3_w", "type": "team-won-round", "actor": {"id": "blue"}, "seriesState": {"games": [mk_state({"x": -4500, "y": 4000}, {"x": -5200, "y": 3800})]}},
                {"id": "r3_e", "type": "game-ended-round", "seriesState": {"games": [mk_state({"x": -4500, "y": 4000}, {"x": -5200, "y": 3800})]}},
            ],
        },
    ]

    feed = tmp_path / "provenance.jsonl"
    feed.write_text("\n".join(json.dumps(env) for env in envelopes) + "\n", encoding="utf-8")
    profile = parse_match(feed, "Alpha")
    by_r = {r["roundNumber"]: r for r in profile["rounds"]}

    # R1: Event-only first contact
    assert by_r[1]["setupPos"] is None
    assert by_r[1]["contactPos"] == by_r[1]["position"]
    assert by_r[1]["positionBasis"] == "first_contact"
    assert by_r[1]["positionEventType"] == "player-killed-player"
    assert by_r[1]["holdDurationMeasured"] is False
    assert by_r[1]["angleClassification"]["angleConfidence"] == "medium"
    assert "inferred from first-contact position" in by_r[1]["angleClassification"]["angleReason"]

    # R2: Setup + contact
    assert by_r[2]["setupPos"] is not None
    assert by_r[2]["setupPos"] != by_r[2]["contactPos"]
    assert by_r[2]["positionBasis"] == "setup_and_contact"
    assert by_r[2]["positionEventType"] == "player-damaged-player"
    assert by_r[2]["holdDurationMeasured"] is False
    assert by_r[2]["angleClassification"]["angleConfidence"] == "high"
    assert "inferred from first-contact position" not in by_r[2]["angleClassification"]["angleReason"]

    # R3: Pre-contact ability + contact
    assert by_r[3]["setupPos"] is not None
    assert by_r[3]["setupPos"] != by_r[3]["contactPos"]
    assert by_r[3]["positionBasis"] == "ability_and_contact"
    assert by_r[3]["positionEventType"] == "player-damaged-player"
    assert by_r[3]["holdDurationMeasured"] is False

    # Slice provenance summary modes
    assert compute_position_provenance([by_r[1]])["mode"] == "first_contact_only"
    assert compute_position_provenance([by_r[2]])["mode"] == "setup_verified"
    mixed = compute_position_provenance(profile["rounds"])
    assert mixed["mode"] == "mixed"
    assert mixed["setupVerifiedCount"] == 2
    assert mixed["firstContactOnlyCount"] == 1
    assert mixed["holdDurationMeasured"] is False

    # Direct classifier parity check
    fc_cls = classify_angle_aggression({
        "map": "Pearl",
        "side": "defense",
        "phase": "opening",
        "targetArea": "B Main",
        "outcome": "kill",
        "timeSec": 8,
        "position": {"x": 11.2, "y": 60.5},
        "sightlineEnd": {"x": 9.04, "y": 42.77},
        "positionBasis": "first_contact",
        "setupPos": None,
    })
    assert fc_cls["confidence"] == "medium"
    assert "inferred from first-contact position" in fc_cls["reason"]
