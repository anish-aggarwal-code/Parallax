import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from parser.export_aggregate_case_study import (
    _format_primary_hold_text,
    _same_site_hold_zones,
    _site_for_callout,
    format_counter_action,
)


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
    path = ROOT / "web" / "src" / "data" / "mibrAggregateCaseStudy.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    assert data.get("opponentName") == "Cloud9"
    for text in _string_values(data):
        _assert_copy_is_clean(text)
