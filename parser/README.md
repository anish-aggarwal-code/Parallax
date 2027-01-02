# Parallax — GRID Telemetry Parser & Aggregate Case Study Exporter

This directory converts local **VCT GRID `.jsonl.zst` / `.jsonl` event streams** (and optional VALORANT ability supplements) into Parallax scouting profiles (`PROJECT_SPEC.md`) or strictly aggregate-only VCT case study JSON bundles.

> **GRID Data License Rule:** Never copy or commit raw `.jsonl.zst`, `.jsonl`, `series.csv`, `meta/` tables, or per-round GRID JSON outputs (`parser/output/*.json`, `data-local/`, `*mibr_*.json`) into this repository. Keep the GRID starter repo outside Parallax (via `STL_DATA_DIR`, e.g. `../stl-hackathon-2026-grid-starter`) and verify before commits with `node scripts/check-no-grid-data.mjs`.

## Modules

- [`parse_grid.py`](./parse_grid.py) — Single-series streaming parser in Python 3 (`compression.zstd` on Python 3.14+). Projects coordinates via `web/src/data/valorantMaps.json` onto normalized `0–100` bounds, classifies sniper weapons (`operator`, `outlaw`, `marshal`, `tour_de_force`) and economy tiers (`eco`, `force`, `bonus`, `full_buy`), detects freezetime Hero-Drop transfers, gates `post_plant` on real spike-plant events (`0–20s`, `20–40s`, `40s+`), tracks `setupPos` vs `contactPos` (`positionBasis`), derives post-shot `escapeProfile` vectors, extracts `counterTeamAgents`, and embeds `teamPerspectives` for both sides of a series.
- [`export_aggregate_case_study.py`](./export_aggregate_case_study.py) — Batch aggregator producing strictly license-safe summary JSONs (`dataMode: "aggregate_vct_case_study"`) with **zero raw event logs, per-round lists, or player coordinates**. Supports `--series-csv` filtering and `(seriesId, mapNumber)` deduplication, `--discover` dataset inventory, per-map slices plus `All Maps` rollups, `opponent` and `self` scouting perspectives, curated choke alignment, and 95% Wilson CI confidence tiers.
- [`angle_classifier.py`](./angle_classifier.py) — Deterministic `aggressive`, `passive`, and `off_angle` hold classifier (mirrored with `web/src/utils/angleClassifier.js`) using `web/src/data/mapFloorGeometry.js` wall segments and callout zones.
- [`statistical_confidence.py`](./statistical_confidence.py) — Deterministic sample confidence scorer and 95% Wilson interval utility (`insufficient`, `observed_once`, `emerging`, `established`; mirrored with `web/src/utils/statisticalConfidence.js`).

## Usage

### 1. Parse a Single GRID Series Into a Local Match Profile

```bash
export STL_DATA_DIR="/path/to/stl-hackathon-2026-grid-starter"
parser/.venv/bin/python parser/parse_grid.py \
  "$STL_DATA_DIR/val/events_SERIESID_grid.jsonl.zst" \
  --team "MIBR" \
  --output "/path/to/match-profile.json"
```

Optional flag: `--abilities "$STL_DATA_DIR/val-ability-supplements/SERIESID.jsonl.zst"` joins aim/cast positions from the VALORANT ability supplement.

### 2. Discover Teams or Export an Aggregate Case Study JSON

```bash
# Inspect ranked sniper samples in your local dataset
parser/.venv/bin/python parser/export_aggregate_case_study.py \
  --series-csv "$STL_DATA_DIR/val/series.csv" \
  --team "MIBR" \
  --discover

# Export multi-match aggregate JSON (zero raw rounds/coordinates)
parser/.venv/bin/python parser/export_aggregate_case_study.py \
  --series-csv "$STL_DATA_DIR/val/series.csv" \
  --team "MIBR" \
  --mode opponent \
  --output "web/src/data/mibrAggregateCaseStudy.json"
```

Other flags: `--input`, `--input-dir`, `--map`, `--tournament`, `--opponent`, and `--mode self` (self-scouting perspective).

## Tests & License Check

```bash
parser/.venv/bin/pytest -v parser/tests/
node scripts/check-no-grid-data.mjs
```

Note: `test_full_cloud9_grid_parse_matches_locked_schema` in `parser/tests/test_parse_grid.py` requires a local gitignored `parser/fixtures/events_2775953_grid.jsonl.zst` and `2775953_abilities.jsonl.zst` when present; unit tests for schema math, timing windows, angle classification, confidence scoring, coaching copy, and batch aggregation run standalone without raw `.zst` fixtures.
