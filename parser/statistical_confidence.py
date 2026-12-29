"""Deterministic confidence scoring for aggregate scouting patterns."""

from __future__ import annotations

import math
from typing import Any


def wilson_interval(k: int, n: int, z: float = 1.96) -> dict[str, float]:
    """Return a clamped Wilson score interval for a binomial proportion."""
    if n <= 0:
        return {"lower": 0.0, "upper": 0.0}

    trials = int(n)
    successes = min(max(int(k), 0), trials)
    z_squared = float(z) ** 2
    proportion = successes / trials
    denominator = 1 + z_squared / trials
    center = (proportion + z_squared / (2 * trials)) / denominator
    margin = (
        float(z)
        * math.sqrt(
            proportion * (1 - proportion) / trials
            + z_squared / (4 * trials * trials)
        )
        / denominator
    )
    return {
        "lower": min(1.0, max(0.0, center - margin)),
        "upper": min(1.0, max(0.0, center + margin)),
    }


def assess_statistical_confidence(
    count: int,
    total: int,
    match_count: int = 1,
    kind: str = "pattern",
) -> dict[str, Any]:
    """Classify an observed rate or pattern using fixed sample thresholds."""
    interval = wilson_interval(count, total)
    ci95 = {
        "lowerPct": math.floor(interval["lower"] * 100 + 0.5),
        "upperPct": math.floor(interval["upper"] * 100 + 0.5),
    }
    single_match = match_count < 2

    if total <= 0 or count <= 0:
        tier = "insufficient"
        label = "Insufficient data"
        guidance = f"Not observed in this sample ({count} of {total})."
        score = 0
        is_low_sample = True
        short_label = f"Insufficient · {count} of {total}"
    elif count == 1:
        tier = "observed_once"
        label = "Observed once"
        guidance = "Observed once — investigate further in VOD before building a gameplan around it."
        score = 22
        is_low_sample = True
        short_label = f"Observed once · {count} of {total}"
    else:
        proportion = count / total
        is_established = (
            count >= 3
            and total >= 4
            and not single_match
            and (kind != "rate" or proportion >= 0.55 or interval["lower"] >= 0.35)
        )

        if is_established:
            tier = "established"
            label = "Established tendency"
            guidance = f"Repeated across {count} of {total} rounds spanning {match_count} matches."
            score = 95 if total >= 8 else 90
            is_low_sample = False
            short_label = f"Established · {count} of {total} ({match_count} matches)"
        else:
            tier = "emerging"
            label = "Emerging tendency"
            if total < 4:
                guidance = f"Limited supporting evidence ({count} of {total}) — flag as a contingency, verify in VOD."
            elif single_match:
                guidance = (
                    f"Repeated within 1 match ({count} of {total}) — verify across additional matches "
                    "before treating as a team habit."
                )
            else:
                guidance = f"Emerging tendency — mixed conversion ({count} of {total}); monitor with caution."
            score = 50 if total < 4 else 68
            is_low_sample = total < 4
            match_word = "match" if match_count == 1 else "matches"
            short_label = f"Emerging · {count} of {total} ({match_count} {match_word})"

    return {
        "tier": tier,
        "label": label,
        "guidance": guidance,
        "shortLabel": short_label,
        "score": score,
        "ci95": ci95,
        "isLowSample": is_low_sample,
        "isSingleMatch": single_match,
    }