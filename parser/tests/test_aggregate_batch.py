import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from parser.export_aggregate_case_study import (
    _load_series_csv_entries,
    export_aggregate_case_study,
    main,
)


def _match_profile(match_id: str, opponent: str, sniper_id: str) -> dict:
    rounds = []
    for round_number in range(1, 4):
        row = {
            "roundNumber": round_number,
            "map": "Pearl",
            "side": "defense",
            "sniperId": sniper_id,
            "sniperWeapon": "operator",
            "economyTier": "full_buy",
            "targetArea": "B Screen",
            "position": {"x": 12.0, "y": 48.0},
            "sightlineEnd": {"x": 18.0, "y": 53.0},
            "timeSec": 12,
            "outcome": "death",
            "killsInRound": 0,
            "opponentWonRound": True,
        }
        if round_number < 3:
            row["heroDrop"] = {
                "dropperName": "Anchor",
                "dropperAgent": "Omen",
                "droppedWeapon": "Operator",
                "keptWeapon": "Sheriff",
                "dropperArea": "A Site",
                "dropperPosition": {"x": 80.0, "y": 40.0},
            }
        rounds.append(row)
    return {
        "meta": {
            "matchId": match_id,
            "teamName": "MIBR",
            "opponentTeam": "MIBR",
            "opposingTeam": opponent,
            "maps": ["Pearl"],
            "mapRoundTotals": {"Pearl": {"attack": 0, "defense": 3}},
            "roundsByEconomyTier": {"Pearl": {"attack": {}, "defense": {"full_buy": 3}}},
            "counterTeamAgents": {"Pearl": ["Omen"]},
        },
        "snipers": [{"playerId": sniper_id, "name": "Player", "agent": "Jett"}],
        "rounds": rounds,
    }


def test_batch_aggregation_deduplicates_and_emits_only_aggregate_data(tmp_path):
    first = tmp_path / "match_a.json"
    duplicate = tmp_path / "match_a_copy.json"
    second = tmp_path / "match_b.json"
    first_data = _match_profile("match-a", "Cloud9", "p1")
    first.write_text(json.dumps(first_data), encoding="utf-8")
    duplicate.write_text(json.dumps(first_data), encoding="utf-8")
    second.write_text(json.dumps(_match_profile("match-b", "NRG", "p1")), encoding="utf-8")

    result = export_aggregate_case_study([first, duplicate, second], team_query="MIBR")
    defense = result["sides"]["Defense"]
    hero_drops = defense["heroDropSummary"]

    assert result["matchCount"] == 2
    assert result["opponents"] == ["Cloud9", "NRG"]
    assert result["opponentName"] == "Cloud9 + 1 VCT opponent"
    assert result["mapsIncluded"] == ["Pearl"]
    assert defense["sampleSummary"]["totalSniperRounds"] == 6
    assert hero_drops["totalHeroDrops"] == 4
    assert hero_drops["totalSniperRounds"] == 6
    assert hero_drops["confidence"]["tier"] == "established"
    assert result["mapAggregates"]["Pearl"]["sides"]["Defense"]["heroDropSummary"]["confidence"]["tier"] == "established"
    assert result["mapAggregates"]["All Maps"]["sides"]["Defense"]["heroDropSummary"]["confidence"]["tier"] == "established"

    forbidden_keys = {
        "rounds", "events", "eventLog", "playerEvents", "position", "sightlineEnd",
        "dropperPosition", "utilityPos", "repeekPos", "coordinates", "x", "y",
    }

    def collect_keys(value):
        if isinstance(value, dict):
            for key, nested in value.items():
                yield str(key)
                yield from collect_keys(nested)
        elif isinstance(value, list):
            for nested in value:
                yield from collect_keys(nested)

    assert not (forbidden_keys & set(collect_keys(result)))
    assert "rounds" not in result


def test_discover_cli_scans_directory_and_reports_ranked_match_totals(tmp_path, monkeypatch, capsys):
    (tmp_path / "one.json").write_text(json.dumps(_match_profile("one", "Cloud9", "p1")), encoding="utf-8")
    (tmp_path / "nested").mkdir()
    (tmp_path / "nested" / "two.json").write_text(
        json.dumps(_match_profile("two", "NRG", "p2")), encoding="utf-8"
    )
    monkeypatch.setattr(
        sys,
        "argv",
        ["export_aggregate_case_study.py", "--discover", "--input-dir", str(tmp_path)],
    )

    assert main() == 0
    output = capsys.readouterr().out
    assert "Team | Map" in output
    assert "MIBR | Pearl | 2" in output
    assert "Defense Sniper Rds" in output
    assert "Cloud9, NRG" in output


def test_map_slices_use_map_specific_match_breadth(tmp_path):
    pearl = tmp_path / "pearl.json"
    haven = tmp_path / "haven.json"
    pearl.write_text(json.dumps(_match_profile("pearl", "Cloud9", "p1")), encoding="utf-8")
    haven_profile = _match_profile("haven", "NRG", "p2")
    haven_profile["meta"]["maps"] = ["Haven"]
    haven_profile["meta"]["mapRoundTotals"] = {"Haven": {"attack": 0, "defense": 3}}
    haven_profile["meta"]["roundsByEconomyTier"] = {
        "Haven": {"attack": {}, "defense": {"full_buy": 3}}
    }
    haven_profile["meta"]["counterTeamAgents"] = {"Haven": ["Omen"]}
    for row in haven_profile["rounds"]:
        row["map"] = "Haven"
    haven.write_text(json.dumps(haven_profile), encoding="utf-8")

    result = export_aggregate_case_study([pearl, haven], team_query="MIBR")

    assert result["matchCount"] == 2
    assert result["mapAggregates"]["Pearl"]["matchCount"] == 1
    assert result["mapAggregates"]["Haven"]["matchCount"] == 1
    assert result["mapAggregates"]["All Maps"]["matchCount"] == 2
    assert result["mapAggregates"]["Pearl"]["sides"]["Defense"]["heroDropSummary"]["confidence"]["tier"] == "emerging"
    assert result["mapAggregates"]["All Maps"]["sides"]["Defense"]["heroDropSummary"]["confidence"]["tier"] == "established"


def test_batch_inputs_skip_profiles_for_the_other_scouted_team(tmp_path):
    mibr_path = tmp_path / "mibr.json"
    cloud9_path = tmp_path / "cloud9.json"
    mibr_path.write_text(json.dumps(_match_profile("mibr", "Cloud9", "m1")), encoding="utf-8")
    cloud9 = _match_profile("cloud9", "MIBR", "c1")
    cloud9["meta"]["teamName"] = "Cloud9"
    cloud9["meta"]["opponentTeam"] = "Cloud9"
    cloud9_path.write_text(json.dumps(cloud9), encoding="utf-8")

    result = export_aggregate_case_study(
        [mibr_path, cloud9_path], team_query="Cloud9", opponent_name="MIBR", scout_mode="self"
    )

    assert result["teamName"] == "Cloud9"
    assert result["opponentName"] == "MIBR"
    assert result["scoutMode"] == "self"
    assert result["matchCount"] == 1


def test_series_csv_filters_exact_team_separating_cloud9_gc_and_resolves_paths(tmp_path):
    val_dir = tmp_path / "val"
    sup_dir = tmp_path / "val-ability-supplements"
    val_dir.mkdir()
    sup_dir.mkdir()
    c9_feed = val_dir / "events_101_grid.jsonl"
    gc_feed = val_dir / "events_102_grid.jsonl"
    mibr_feed = val_dir / "events_103_grid.jsonl"
    c9_sup = sup_dir / "101.jsonl"
    for p in (c9_feed, gc_feed, mibr_feed, c9_sup):
        p.write_text("", encoding="utf-8")

    csv_path = val_dir / "series.csv"
    csv_path.write_text(
        "\n".join(
            [
                "series_id,event,stage,scheduled_start,teams,file,ability_supplement",
                "101,VCT Americas - Kickoff 2025,Group,,NRG vs Cloud9,val/events_101_grid.jsonl,val-ability-supplements/101.jsonl",
                "102,VCT Game Changers 2025,Main,,Cloud9 GC vs Shopify Rebellion,val/events_102_grid.jsonl,",
                "103,VCT Americas - Stage 1 2025,Group,,MIBR vs 100 Thieves,val/events_103_grid.jsonl,",
            ]
        ),
        encoding="utf-8",
    )

    c9_entries = _load_series_csv_entries(csv_path, "Cloud9")
    assert [e["series_id"] for e in c9_entries] == ["101"]
    assert c9_entries[0]["path"] == c9_feed.resolve()
    assert c9_entries[0]["abilities_path"] == c9_sup.resolve()

    mibr_entries = _load_series_csv_entries(csv_path, "MIBR")
    assert [e["series_id"] for e in mibr_entries] == ["103"]
    assert mibr_entries[0]["abilities_path"] is None


def test_bo3_series_deduplicates_by_series_id_and_map_number_and_splits_games(tmp_path):
    feed = tmp_path / "events_9999001_grid.jsonl"
    duplicate = tmp_path / "events_9999001_copy.jsonl"
    g1_teams = [
        {
            "id": "t1",
            "name": "MIBR (1)",
            "side": "defender",
            "players": [
                {
                    "id": "p1",
                    "name": "aspas",
                    "character": {"name": "jett"},
                    "inventory": {"items": [{"name": "Operator"}]},
                    "position": {"x": 5000, "y": 5000},
                }
            ],
        },
        {
            "id": "t2",
            "name": "NRG",
            "side": "attacker",
            "players": [
                {
                    "id": "p2",
                    "name": "s0m",
                    "character": {"name": "omen"},
                    "inventory": {"items": [{"name": "Vandal"}]},
                    "position": {"x": 1000, "y": 1000},
                }
            ],
        },
    ]
    g2_teams = [
        {
            "id": "t1",
            "name": "MIBR (1)",
            "side": "defender",
            "players": [
                {
                    "id": "p1",
                    "name": "aspas",
                    "character": {"name": "chamber"},
                    "inventory": {"items": [{"name": "Outlaw"}]},
                    "position": {"x": 4500, "y": 4500},
                }
            ],
        },
        {
            "id": "t2",
            "name": "NRG",
            "side": "attacker",
            "players": [
                {
                    "id": "p2",
                    "name": "s0m",
                    "character": {"name": "omen"},
                    "inventory": {"items": [{"name": "Vandal"}]},
                    "position": {"x": 1500, "y": 1500},
                }
            ],
        },
    ]
    envelopes = [
        {
            "seriesId": "9999001",
            "occurredAt": "2025-04-01T18:00:00Z",
            "events": [
                {
                    "type": "tournament-started-series",
                    "actor": {"state": {"name": "VCT Americas - Stage 1 2025"}},
                },
                {
                    "type": "series-started-game",
                    "target": {
                        "id": "game-1",
                        "state": {
                            "map": {"name": "pearl"},
                            "teams": [{"id": "t1", "name": "MIBR (1)"}, {"id": "t2", "name": "NRG"}],
                        },
                    },
                },
                {
                    "type": "game-started-round",
                    "actor": {"id": "game-1", "state": {"map": {"name": "pearl"}, "teams": g1_teams}},
                    "seriesState": {
                        "id": "9999001",
                        "games": [{"id": "game-1", "map": {"name": "pearl"}, "teams": g1_teams}],
                    },
                    "target": {"id": "round-1"},
                },
                {
                    "type": "round-ended-freezetime",
                    "seriesState": {
                        "id": "9999001",
                        "games": [{"id": "game-1", "map": {"name": "pearl"}, "teams": g1_teams}],
                    },
                },
                {"type": "team-won-round", "actor": {"id": "t2"}, "target": {"id": "round-1"}},
                {"type": "game-ended-round", "target": {"id": "round-1"}},
                {
                    "type": "series-started-game",
                    "target": {
                        "id": "game-2",
                        "state": {
                            "map": {"name": "ascent"},
                            "teams": [{"id": "t1", "name": "MIBR (1)"}, {"id": "t2", "name": "NRG"}],
                        },
                    },
                },
                {
                    "type": "game-started-round",
                    "actor": {"id": "game-2", "state": {"map": {"name": "ascent"}, "teams": g2_teams}},
                    "seriesState": {
                        "id": "9999001",
                        "games": [{"id": "game-2", "map": {"name": "ascent"}, "teams": g2_teams}],
                    },
                    "target": {"id": "round-1"},
                },
                {
                    "type": "round-ended-freezetime",
                    "seriesState": {
                        "id": "9999001",
                        "games": [{"id": "game-2", "map": {"name": "ascent"}, "teams": g2_teams}],
                    },
                },
                {"type": "team-won-round", "actor": {"id": "t1"}, "target": {"id": "round-1"}},
            ],
        }
    ]
    raw_lines = "\n".join(json.dumps(env) for env in envelopes) + "\n"
    feed.write_text(raw_lines, encoding="utf-8")
    duplicate.write_text(raw_lines, encoding="utf-8")

    result = export_aggregate_case_study([feed, duplicate], team_query="MIBR")

    assert result["teamName"] == "MIBR"
    assert result["seriesCount"] == 1
    assert result["matchCount"] == 2
    assert result["mapName"] == "All Maps"
    assert sorted(result["mapsIncluded"]) == ["Ascent", "Pearl"]
    assert result["sides"]["Defense"]["sampleSummary"]["totalSniperRounds"] == 2
    assert "rounds" not in result


def test_all_maps_separates_identical_callout_names_by_map(tmp_path):
    first = tmp_path / "pearl_m.json"
    second = tmp_path / "ascent_m.json"
    p_profile = _match_profile("p1", "Cloud9", "s1")
    p_profile["rounds"][0]["targetArea"] = "A Site"
    p_profile["rounds"][0]["heroDrop"]["dropperArea"] = "B Site"
    a_profile = _match_profile("a1", "NRG", "s1")
    a_profile["meta"]["maps"] = ["Ascent"]
    a_profile["meta"]["mapRoundTotals"] = {"Ascent": {"attack": 0, "defense": 3}}
    a_profile["meta"]["roundsByEconomyTier"] = {"Ascent": {"attack": {}, "defense": {"full_buy": 3}}}
    a_profile["meta"]["counterTeamAgents"] = {"Ascent": ["Omen"]}
    for r in a_profile["rounds"]:
        r["map"] = "Ascent"
        r["targetArea"] = "A Site"
        if "heroDrop" in r:
            r["heroDrop"]["dropperArea"] = "B Site"
    first.write_text(json.dumps(p_profile), encoding="utf-8")
    second.write_text(json.dumps(a_profile), encoding="utf-8")

    result = export_aggregate_case_study([first, second], team_query="MIBR")
    all_def = result["sides"]["Defense"]
    a_site_rows = [row for row in all_def["holdZoneDistribution"] if row["area"] == "A Site"]
    assert len(a_site_rows) == 2
    assert {row["map"] for row in a_site_rows} == {"Pearl", "Ascent"}

    early = all_def["timingBreakdown"]["windows"][0]
    assert early.get("topZoneMap") in {"Pearl", "Ascent"}

    weak_b_sites = [s for s in all_def["heroDropSummary"]["weakAnchorSites"] if s["area"] == "B Site"]
    assert len(weak_b_sites) == 2
    assert {s["map"] for s in weak_b_sites} == {"Pearl", "Ascent"}

    ascent_only = result["mapAggregates"]["Ascent"]["sides"]["Defense"]
    assert all("map" not in row for row in ascent_only["holdZoneDistribution"])
    assert "topZoneMap" not in ascent_only["timingBreakdown"]["windows"][0]