import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from parser.export_aggregate_case_study import export_aggregate_case_study
from parser.statistical_confidence import assess_statistical_confidence, wilson_interval


def test_hero_drop_seen_once_is_watchlist_not_highest_confidence(tmp_path):
    match_path = tmp_path / "one_hero_drop.json"
    match_path.write_text(
        json.dumps(
            {
                "meta": {
                    "opponentTeam": "MIBR",
                    "vsTeam": "Cloud9",
                    "maps": ["Pearl"],
                    "mapRoundTotals": {"Pearl": {"attack": 0, "defense": 1}},
                },
                "snipers": [{"playerId": "s1", "name": "Player", "agent": "Jett"}],
                "rounds": [
                    {
                        "map": "Pearl",
                        "roundNumber": 1,
                        "side": "defense",
                        "sniperId": "s1",
                        "sniperWeapon": "Operator",
                        "economyTier": "full_buy",
                        "targetArea": "B Main",
                        "timeSec": 8,
                        "outcome": "no_contact",
                        "heroDrop": {
                            "dropperName": "Teammate",
                            "dropperAgent": "Jett",
                            "droppedWeapon": "Operator",
                            "keptWeapon": "Sheriff",
                            "dropperArea": "A Main",
                        },
                    }
                ],
            }
        ),
        encoding="utf-8",
    )

    result = export_aggregate_case_study(match_path)
    defense = result["sides"]["Defense"]
    hero_drop = defense["heroDropSummary"]
    takeaway = next(row for row in defense["coachingTakeaways"] if row["id"] == "weak-anchor")

    assert result["matchCount"] == 1
    assert hero_drop["confidence"]["tier"] == "observed_once"
    assert takeaway["confidenceTier"] == "observed_once"
    assert takeaway["isWatchlist"] is True
    assert takeaway["text"].startswith("Observed once — investigate further in VOD")
    assert "A Main" in takeaway["text"]
    assert "1 of 1" in takeaway["text"]
    assert "Highest-confidence" not in takeaway["text"]
    assert takeaway["ci95"] == takeaway["confidence"]["ci95"]
    assert all("confidence" in row for row in defense["angleBreakdown"])
    assert all("confidence" in row for row in defense["timingBreakdown"]["windows"])
    assert all("confidence" in row for row in defense["economyTierBuyRates"])
    assert all("confidence" in row for row in defense["topCounterPlayCalls"])
    assert all("confidence" in kpi for kpi in defense["kpis"].values() if kpi is not defense["kpis"]["avgKills"])


def test_exporter_selects_self_perspective_and_emits_aggregate_only(tmp_path):
    match_path = tmp_path / "synthetic_two_team_profile.json"
    cloud9_profile = {
        "meta": {
            "teamName": "Cloud9",
            "opponentTeam": "Cloud9",
            "opposingTeam": "MIBR",
            "maps": ["Pearl"],
            "mapRoundTotals": {"Pearl": {"attack": 1, "defense": 0}},
            "counterTeamAgents": {"Pearl": ["Astra"]},
        },
        "snipers": [{"playerId": "c9-1", "name": "Player C", "agent": "Jett"}],
        "rounds": [
            {
                "roundNumber": 1,
                "map": "Pearl",
                "side": "attack",
                "sniperId": "c9-1",
                "sniperWeapon": "operator",
                "economy": "hero-drop",
                "economyTier": "full_buy",
                "targetArea": "B Main",
                "position": {"x": 11.2, "y": 60.5},
                "sightlineEnd": {"x": 9.04, "y": 42.77},
                "timeSec": 8,
                "outcome": "death",
                "killsInRound": 0,
                "opponentWonRound": True,
                "heroDrop": {
                    "dropperName": "Anchor C",
                    "dropperAgent": "Astra",
                    "dropperArea": "A Site",
                    "dropperPosition": {"x": 80.0, "y": 40.0},
                    "droppedWeapon": "Operator",
                    "keptWeapon": "Sheriff",
                },
                "counterPlay": {"strategyType": "exploit_weak_anchor", "utilityType": "smoke"},
            }
        ],
        "counterPlan": {},
    }
    match_path.write_text(
        json.dumps(
            {
                "meta": {
                    "teamName": "MIBR",
                    "opponentTeam": "MIBR",
                    "opposingTeam": "Cloud9",
                    "maps": ["Pearl"],
                    "mapRoundTotals": {"Pearl": {"attack": 1, "defense": 0}},
                    "teamPerspectives": {"Cloud9": cloud9_profile},
                },
                "snipers": [],
                "rounds": [],
                "counterPlan": {},
            }
        ),
        encoding="utf-8",
    )

    result = export_aggregate_case_study(
        match_path,
        team_query="Cloud9",
        opponent_name="MIBR",
        scout_mode="self",
    )
    attack = result["sides"]["Attack"]
    weak_anchor = next(item for item in attack["coachingTakeaways"] if item["id"] == "weak-anchor")
    assert result["scoutMode"] == "self"
    assert result["teamName"] == "Cloud9"
    assert result["opponentName"] == "MIBR"
    assert attack["sampleSummary"]["totalSniperRounds"] == 1
    assert weak_anchor["confidenceTier"] == "observed_once"
    assert weak_anchor["isWatchlist"] is True
    assert weak_anchor["text"].startswith("Observed once — investigate further in VOD")
    assert "Anchor exposure" in weak_anchor["text"]
    assert "Highest-confidence" not in weak_anchor["text"]

    def keys_and_values(value):
        if isinstance(value, dict):
            for key, nested in value.items():
                yield str(key)
                yield from keys_and_values(nested)
        elif isinstance(value, list):
            for nested in value:
                yield from keys_and_values(nested)

    flattened_keys = set(keys_and_values(result))
    assert not {"position", "sightlineEnd", "dropperPosition", "events"} & flattened_keys


@pytest.mark.parametrize(
    ("count", "total", "match_count", "tier", "single_match"),
    [
        (1, 1, 1, "observed_once", True),
        (2, 2, 1, "emerging", True),
        (4, 5, 1, "emerging", True),
        (4, 5, 2, "established", False),
    ],
)
def test_confidence_tiers(count, total, match_count, tier, single_match):
    confidence = assess_statistical_confidence(count, total, match_count)

    assert confidence["tier"] == tier
    assert confidence["isSingleMatch"] is single_match
    assert 0 <= confidence["score"] <= 100
    assert 0 <= confidence["ci95"]["lowerPct"] <= confidence["ci95"]["upperPct"] <= 100


@pytest.mark.parametrize(("count", "total"), [(0, 1), (0, 5)])
def test_zero_observations_are_insufficient(count, total):
    confidence = assess_statistical_confidence(count, total)

    assert confidence["tier"] == "insufficient"
    assert confidence["score"] == 0
    assert confidence["isLowSample"] is True
    assert confidence["guidance"] == f"Not observed in this sample ({count} of {total})."


@pytest.mark.parametrize(
    ("successes", "trials", "expected_lower", "expected_upper"),
    [
        (0, 0, 0.0, 0.0),
        (1, 1, 0.2065, 1.0),
        (1, 8, 0.0224, 0.4709),
        (5, 6, 0.4365, 0.9699),
    ],
)
def test_wilson_interval_bounds(successes, trials, expected_lower, expected_upper):
    interval = wilson_interval(successes, trials)

    assert interval["lower"] == pytest.approx(expected_lower, abs=0.0001)
    assert interval["upper"] == pytest.approx(expected_upper, abs=0.0001)
    assert 0 <= interval["lower"] <= interval["upper"] <= 1