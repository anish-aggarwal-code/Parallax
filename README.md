# Parallax — VALORANT Operator Tendency & Sniper Profiler

**Live Demo:** [https://parallax-zeta-hazel.vercel.app](https://parallax-zeta-hazel.vercel.app)  
**JetBrains AI Workflow:** [`WORKFLOW.md`](./WORKFLOW.md) · **Data Contract:** [`PROJECT_SPEC.md`](./PROJECT_SPEC.md) · **GRID Parser Docs:** [`parser/README.md`](./parser/README.md)

Parallax provides built-in multi-match VCT aggregate scouting reports (`MIBR` and `Cloud9` self-scout) alongside interactive round-by-round synthetic replay, with optional local analysis of authorized **VCT GRID `.jsonl.zst` telemetry**. It maps sniper holds across **Operator, Outlaw, Marshal & Tour de Force**, economy tiers, contact timings, weak-anchor **Hero-Drops**, and counter-utility plans in the browser with zero backend uploads.

![Parallax Tactical Board showing Pearl Attack R18 isometric map, sniper sightline cone, Mako Astra Hero-Drop callout, and Counter-play KPIs](evidence/workflow/tactical-board-preview.jpg)

---

## Key Features

- **Streaming GRID Telemetry Parser & Aggregate Exporter (`parser/`):** [`parse_grid.py`](./parser/parse_grid.py) streams compressed `.jsonl.zst` VCT event feeds in Python with O(1) memory, while [`export_aggregate_case_study.py`](./parser/export_aggregate_case_study.py) aggregates multi-series datasets via `--series-csv` with `(seriesId, mapNumber)` deduplication—classifying all 4 sniper weapons, economy tiers (`Full Buy`, `Force`, `Bonus`, `Eco`), angle aggression (`Aggressive`, `Passive`, `Off-angle`), escape vectors, setup-vs-contact provenance, and spike-plant-gated timing phases against `PROJECT_SPEC.md`.
- **Hero-Drop Weak-Anchor Detection & 95% Wilson CI Tooltips:** Infers Operator/Outlaw handoffs from freezetime economy deltas and separates multi-match `Established` tendencies from single-round `Observed once` watchlist items—complete with dark-navy hover/focus tooltips exposing exact **95% Wilson CI** bounds and sample counts.
- **Interactive Isometric Tactical Board & Scouting Breakdown (`web/`):** 2.5D depth-map Pearl landing shader, interactive isometric Pearl/Ascent minimaps (plus universal 2D VCT radar fallback), Attack/Defense & Opponent/Self-Scout tabs, wall-clipped sightline cones, choke-anchored comp-aware counter-utility, per-map `(map, callout)` separation on `All Maps`, Top-6 **Hold positions** with expandable list and `<1%` handling, overlap-free **Contact timing**, and full-width 2-column **Weak anchor** callouts.
- **Coach Brief Exports:** One-click **Discord & Notion-ready Markdown** (`Current View` or `Full Series` dossier) and **2x HiDPI PNG Scouting Cards** with live preview, agent portraits, and game-accurate weapon silhouettes.

---

## Judge Quick Start: Start With What Works Out of the Box

1. **Built-in VCT Case Study (`MIBR · 55-Match VCT Series` across 10 maps):** Open the [live app](https://parallax-zeta-hazel.vercel.app) (or run `cd web && npm run dev`) and choose **MIBR · 55-Match VCT Series (345 sniper rounds)**. It opens directly on **All Maps** (22 series, 55 matches, 12 VCT opponents) with map-tagged callouts (`Split`, `Icebox`, `Pearl`, etc.) and a map selector across all 10 played maps (`Split`, `Icebox`, `Pearl`, `Abyss`, `Haven`, `Bind`, `Lotus`, `Ascent`, `Sunset`, `Corrode`)—displaying KPIs, sniper arsenal and economy tiers, `0–20s` vs `20–40s` timing, angle aggression, calibrated confidence badges with **95% Wilson CI** tooltips, coaching takeaways, and Markdown/PNG export. No file upload is needed.
2. **Real VCT Self-Scout (`Cloud9 · 45-Match Self-Scout`) & Synthetic Replay Demo:** Choose **Cloud9 · 45-Match Self-Scout →** on the landing screen for real multi-match Cloud9 VCT self-scouting across 19 series, 45 matches, 10 maps, and 188 sniper rounds (`All Maps` default + per-map selector), OR switch to **Self-Scout Demo · 2-Match Series** in the top navbar switcher (`Nova`, `Vale`, `Taro`) to explore interactive round-by-round isometric self-scout replay. Both surface `Opponent counter-risk`, `Death Dependency`, `Exposed Anchor Risk`, and the `Self-scout action plan`.
3. **Interactive Opponent Sandbox (`Team Vesper`):** Choose **Try interactive sample** for a synthetic opponent scouting match with round-by-round isometric replay across Pearl and Ascent, including Hero-Drops, wall-clipped sightlines, choke-anchored comp-aware counter-utility, escape vectors, and replay milestones.
4. **Bring Your Own Local GRID Match (`Import match`):** Judges with their own authorized hackathon GRID data can import a parsed single match or multi-match series JSON (to scout any opponent or self-scout real Cloud9 matches locally); files stay on-device. Raw GRID match fixtures are intentionally not bundled in this repository. To parse a feed from your separate local data directory, set `STL_DATA_DIR` and pass the feed path as the parser's positional argument:

   ```bash
   export STL_DATA_DIR="/path/to/stl-hackathon-2026-grid-starter"
   parser/.venv/bin/python parser/parse_grid.py \
     "$STL_DATA_DIR/val/events_SERIESID_grid.jsonl.zst" \
     --team "Team Name" \
     --output "/path/to/match-profile.json"
   ```

   Replace `SERIESID`, the team name, and paths with values from your local dataset. For the aggregate exporter, pass a local input explicitly with `--input "/path/to/match-profile.json"` rather than relying on any bundled match file.

---

## Local Quick Start

### Frontend (`web/`)
~~~bash
cd web
npm install
npm run dev
~~~

### GRID Parser & Unit Tests (`parser/`)
~~~bash
# Run pytest suite
parser/.venv/bin/pytest -v parser/tests/

# Parse any GRID .jsonl.zst match file
parser/.venv/bin/python parser/parse_grid.py <path-to-events.jsonl.zst> --team "MIBR (1)" --output parser/output/match.json
~~~

---

## JetBrains & AI Workflow Evidence

Built across **JetBrains WebStorm** (`web/`), **PyCharm** (`parser/`), and **Junie**, with `.idea/` metadata committed and all 18 chronological build/debugging screenshots documented in [`WORKFLOW.md`](./WORKFLOW.md).

## License

Licensed under the terms in [`LICENSE.md`](./LICENSE.md). Unofficial fan/hackathon project; not endorsed by Riot Games.

## Data & Licensing Note

Raw GRID event feeds and per-event fixtures are excluded from this repository. Both built-in VCT aggregates (`web/src/data/mibrAggregateCaseStudy.json` spanning 55 matches / 22 series and `web/src/data/cloud9SelfScoutAggregate.json` spanning 45 matches / 19 series) contain strictly aggregate summary statistics only (zero raw event logs or coordinates); the app displays the attribution **“Match data provided by GRID · Not endorsed by Riot Games”**. A live **2-Match Synthetic Self-Scout Demo** (`web/src/data/syntheticSelfScoutDemo.json`) and **Team Vesper** synthetic sample remain bundled for interactive round-by-round isometric replay.

[`scripts/check-no-grid-data.mjs`](./scripts/check-no-grid-data.mjs) is a repository hygiene check, not legal proof of licensing compliance. Final compliance depends on the governing GRID hackathon license terms.
