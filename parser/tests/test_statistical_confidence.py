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
    assert takeaway["text"] == "Observed once — investigate A Main on Hero-Drop rounds (1 of 1)"
    assert "Highest-confidence" not in takeaway["text"]
    assert takeaway["ci95"] == takeaway["confidence"]["ci95"]
    assert all("confidence" in row for row in defense["angleBreakdown"])
    assert all("confidence" in row for row in defense["timingBreakdown"]["windows"])
    assert all("confidence" in row for row in defense["economyTierBuyRates"])
    assert all("confidence" in row for row in defense["topCounterPlayCalls"])
    assert all("confidence" in kpi for kpi in defense["kpis"].values() if kpi is not defense["kpis"]["avgKills"])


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