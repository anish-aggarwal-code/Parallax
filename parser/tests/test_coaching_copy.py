import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from parser.export_aggregate_case_study import (
    _frame_self_hero_drop,
    _format_primary_hold_text,
    _same_site_hold_zones,
    _site_for_callout,
    export_aggregate_case_study,
    format_counter_action,
)
from parser.statistical_confidence import assess_statistical_confidence


NON_ESTABLISHED_BANNED = [
    re.compile(r"breaks their round", re.I),
    re.compile(r"denies the operator", re.I),
    re.compile(r"denies their", re.I),
    re.compile(r"shuts down", re.I),
    re.compile(r"forces them off", re.I),
    re.compile(r"highest-confidence", re.I),
    re.compile(r"\b(guarantees|proves|always|reliably|definitely|causes)\b", re.I),
]
CAUSAL_ABSOLUTES = re.compile(r"\b(guarantees|proves|always|reliably|definitely|causes)\b", re.I)


def _assert_calibrated_copy(text: str, tier: str, label: str = "copy") -> None:
    assert not CAUSAL_ABSOLUTES.search(text), f"{label} ({tier}): {text}"
    if tier != "established":
        for pat in NON_ESTABLISHED_BANNED:
            assert not pat.search(text), f"{label} ({tier}) matched {pat.pattern!r}: {text}"


BAD_PREFIX = re.compile(r"\b(Prepare|Use|Default|Flush|Drop|Throw)\s+(Requires|Needs|Missing)\b", re.I)
BAD_SPACING = re.compile(r"\bchoke\s+choke\b|\s{2,}", re.I)
ANCHOR = re.compile(
    r"\b(A|B|Mid)\s+(?:Main|Screen|Site|Link|Lobby|Entrance|Ramp|Tree|Heaven|Market|Doors|Plaza)"
    r"(?:\s+[A-Za-z/]+){0,2}\s+choke\b",
    re.I,
)
ZONE = re.compile(r"\b(A|B)\s+(?:Site|Screen|Main|Link|Lobby|Entrance|Ramp|Tree|Heaven|Market)\b", re.I)


def _assert_copy_is_clean(text: str) -> None:
    assert not BAD_PREFIX.search(text), text
    assert not BAD_SPACING.search(text), text
    for anchor_match in ANCHOR.finditer(text):
        after_anchor = text[anchor_match.end() :]
        against_match = re.search(r"\bagainst\s+", after_anchor, re.I)
        if not against_match:
            continue
        clause = re.split(r"[.;]|,\s+and\b", after_anchor[against_match.end() :], maxsplit=1, flags=re.I)[0]
        anchor_site = _site_for_callout(anchor_match.group(0))
        assert all(
            match.group(1).upper() == anchor_site
            for match in ZONE.finditer(clause)
        ), text


def _string_values(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for nested in value.values():
            yield from _string_values(nested)
    elif isinstance(value, list):
        for nested in value:
            yield from _string_values(nested)


def test_counter_action_formats_executable_adapted_role_and_directional_statuses():
    assert format_counter_action(
        "executable", "Astra", "Nebula", anchor_name="A Main Entrance"
    ) == "Use Astra Nebula at A Main Entrance choke"
    assert format_counter_action("adapted", "Sova", "Owl Drone") == "Use Sova Owl Drone"
    assert format_counter_action(
        "role_requirement",
        role_needed="Requires Controller dome smoke",
        anchor_name="A Main Entrance",
    ) == "Bring a Controller dome smoke for the A Main Entrance choke (not in match comp)"
    assert format_counter_action("directional_cue") == "Clear with flash/recon and swing in pairs"


def test_role_requirement_split_site_regression_keeps_a_anchor_and_b_zone_separate():
    assert _site_for_callout("A Main Entrance choke") == "A"
    assert _site_for_callout("B Screen") == "B"
    assert _site_for_callout("Mid Plaza Connector") == "Mid"
    assert _same_site_hold_zones("A Main Entrance", ["A Site", "B Screen"]) == ["A Site"]

    text = _format_primary_hold_text(
        ["A Site", "B Screen"],
        {
            "placementBasis": "verified_choke",
            "anchorName": "A Main Entrance",
            "abilityStatus": "role_requirement",
            "roleNeeded": "Requires Controller dome smoke",
        },
        " mid-round (avg 0:28)",
        "2 of 2 rounds",
    )
    assert text == (
        "Mid-round holds split across A Site & B Screen — Bring a Controller dome smoke for the "
        "A Main Entrance choke (not in match comp) against A Site holds, and prep separate "
        "B-side utility for B Screen."
    )
    _assert_copy_is_clean(text)

    no_dominant_anchor = _format_primary_hold_text(
        ["A Site", "B Screen"], None, " mid-round", "2 of 2 rounds"
    )
    assert "vary defaults rather than committing one choke smoke" in no_dominant_anchor
    _assert_copy_is_clean(no_dominant_anchor)


def test_regenerated_mibr_aggregate_copy_has_clean_grammar_and_site_binding():
    for rel in ("mibrAggregateCaseStudy.json", "cloud9SelfScoutAggregate.json"):
        path = ROOT / "web" / "src" / "data" / rel
        data = json.loads(path.read_text(encoding="utf-8"))
        assert data.get("mapName") == "All Maps"
        assert data.get("matchCount", 0) > 1
        assert data.get("seriesCount", 0) > 1
        for text in _string_values(data):
            _assert_copy_is_clean(text)

    mibr = json.loads((ROOT / "web" / "src" / "data" / "mibrAggregateCaseStudy.json").read_text(encoding="utf-8"))
    assert "Cloud9" in (mibr.get("opponents") or [])


def test_self_scout_copy_is_internal_and_single_hero_drop_stays_observed_once():
    confidence = assess_statistical_confidence(1, 1, match_count=1)
    text = _frame_self_hero_drop(confidence, 1, 1, 1, "A Site", ["Sheriff"])
    assert text.startswith("Observed once — investigate further in VOD")
    assert "Anchor exposure" in text
    assert "your team" not in text.lower()
    assert "Highest-confidence" not in text
    _assert_copy_is_clean(text)

    self_primary = _format_primary_hold_text(
        ["A Site", "B Screen"], None, " mid-round (avg 0:28)", "2 of 2 rounds", "self"
    )
    assert "Predictability risk" in self_primary
    assert "opponents cannot pre-aim" in self_primary
    assert "exploit their" not in self_primary.lower()
    _assert_copy_is_clean(self_primary)


def test_two_of_two_death_loss_and_full_buy_trigger_avoid_causal_overclaims(tmp_path):
    profile = {
        "meta": {
            "teamName": "MIBR",
            "opponentTeam": "MIBR",
            "opposingTeam": "Cloud9",
            "maps": ["Pearl"],
            "mapRoundTotals": {"Pearl": {"attack": 12, "defense": 10}},
        },
        "snipers": [{"playerId": "s1", "name": "aspas", "agent": "Jett"}],
        "rounds": [
            {
                "roundNumber": 15,
                "map": "Pearl",
                "side": "defense",
                "sniperId": "s1",
                "sniperWeapon": "Operator",
                "economyTier": "full_buy",
                "targetArea": "B Screen",
                "position": {"x": 12.0, "y": 48.0},
                "sightlineEnd": {"x": 18.0, "y": 53.0},
                "timeSec": 12,
                "outcome": "death",
                "opponentWonRound": True,
                "heroDrop": {
                    "dropperName": "artzin",
                    "dropperAgent": "KAY/O",
                    "droppedWeapon": "Operator",
                    "keptWeapon": "Stinger",
                    "dropperArea": "B Site",
                },
            },
            {
                "roundNumber": 19,
                "map": "Pearl",
                "side": "defense",
                "sniperId": "s1",
                "sniperWeapon": "Operator",
                "economyTier": "full_buy",
                "targetArea": "A Site",
                "position": {"x": 85.0, "y": 35.0},
                "sightlineEnd": {"x": 81.4, "y": 40.5},
                "timeSec": 35,
                "outcome": "trade",
                "opponentWonRound": True,
            },
        ],
    }
    match_path = tmp_path / "two_of_two.json"
    match_path.write_text(json.dumps(profile), encoding="utf-8")

    for scout_mode in ("opponent", "self"):
        exported = export_aggregate_case_study(match_path, team_query="MIBR", map_name="Pearl", scout_mode=scout_mode)
        defense = exported["sides"]["Defense"]
        by_id = {t["id"]: t for t in defense["coachingTakeaways"]}

        win_cond = by_id["win-condition"]
        assert win_cond["confidenceTier"] == "emerging"
        _assert_calibrated_copy(win_cond["text"], win_cond["confidenceTier"], f"win-cond {scout_mode}")
        if scout_mode == "opponent":
            assert win_cond["text"].startswith("Early correlation — they lost 2 of 2 rounds (100%)")
            assert "too few rounds to confirm causation" in win_cond["text"]
        else:
            assert win_cond["text"].startswith("Early flag — your team dropped 2 of 2 rounds (100%)")

        econ = by_id["economy-trigger"]
        assert econ["confidenceTier"] == "emerging"
        _assert_calibrated_copy(econ["text"], econ["confidenceTier"], f"econ {scout_mode}")
        assert "denies the Operator" not in econ["text"]

        for t in defense["coachingTakeaways"]:
            _assert_calibrated_copy(t["text"], t["confidenceTier"], f"{t['id']} {scout_mode}")
        for cp in defense["topCounterPlayCalls"]:
            _assert_calibrated_copy(cp["callout"], cp["confidenceTier"], f"callout {scout_mode}")


def test_established_multimatch_win_condition_and_economy_trigger_language(tmp_path):
    files = []
    specs = [
        ("m1.json", [(4, True, "death"), (6, True, "death")]),
        ("m2.json", [(8, True, "trade"), (10, False, "death")]),
        ("m3.json", [(5, True, "death"), (9, True, "trade")]),
    ]
    for fname, entries in specs:
        p = tmp_path / fname
        p.write_text(
            json.dumps(
                {
                    "meta": {
                        "matchId": fname,
                        "teamName": "TeamTest",
                        "opponentTeam": "TeamTest",
                        "opposingTeam": "Rival",
                        "maps": ["Pearl"],
                        "mapRoundTotals": {"Pearl": {"attack": 12, "defense": 6}},
                    },
                    "snipers": [{"playerId": "s1", "name": "Kiro", "agent": "Jett"}],
                    "rounds": [
                        {
                            "roundNumber": rn,
                            "map": "Pearl",
                            "side": "attack",
                            "sniperId": "s1",
                            "sniperWeapon": "Operator",
                            "economyTier": "full_buy",
                            "targetArea": "B Screen",
                            "timeSec": 12,
                            "outcome": out,
                            "opponentWonRound": lost,
                        }
                        for rn, lost, out in entries
                    ],
                }
            ),
            encoding="utf-8",
        )
        files.append(p)

    exported = export_aggregate_case_study(files, team_query="TeamTest", map_name="Pearl", scout_mode="opponent")
    by_id = {t["id"]: t for t in exported["sides"]["Attack"]["coachingTakeaways"]}

    win_cond = by_id["win-condition"]
    assert win_cond["confidenceTier"] == "established"
    assert win_cond["text"].startswith("Strong recurring vulnerability — they lost 5 of 6 rounds (83%) across 3 matches")
    _assert_calibrated_copy(win_cond["text"], win_cond["confidenceTier"], "established win-condition")

    econ = by_id["economy-trigger"]
    assert econ["confidenceTier"] == "established"
    assert econ["text"].startswith("Consistent Full Buy trigger — ")
    assert "across 3 matches" in econ["text"]
    _assert_calibrated_copy(econ["text"], econ["confidenceTier"], "established economy-trigger")


def test_bundled_aggregate_jsons_pass_anti_overclaim_sweep():
    for rel in ("mibrAggregateCaseStudy.json", "cloud9SelfScoutAggregate.json"):
        path = ROOT / "web" / "src" / "data" / rel
        if not path.exists():
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        for side_name in ("Attack", "Defense"):
            side = data.get("sides", {}).get(side_name, {})
            for item in side.get("coachingTakeaways", []):
                _assert_calibrated_copy(item["text"], item["confidenceTier"], f"{rel} {side_name} {item['id']}")
            for cp in side.get("topCounterPlayCalls", []):
                _assert_calibrated_copy(cp["callout"], cp["confidenceTier"], f"{rel} {side_name} callout")
