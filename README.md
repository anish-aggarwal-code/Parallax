# Parallax — VALORANT Operator Tendency & Sniper Profiler

**Live Demo:** [https://parallax-zeta-hazel.vercel.app](https://parallax-zeta-hazel.vercel.app)  
**JetBrains AI Workflow:** [`WORKFLOW.md`](./WORKFLOW.md) · **Data Contract:** [`PROJECT_SPEC.md`](./PROJECT_SPEC.md) · **GRID Parser Docs:** [`parser/README.md`](./parser/README.md)

Parallax provides a built-in aggregate scouting report and synthetic replay, with optional local analysis of authorized **VCT Americas GRID `.jsonl.zst` telemetry**. It maps Operator hold tendencies, contact timings, weak-anchor **Hero-Drops**, and counter-utility plans in the browser with zero backend uploads.

![Parallax Tactical Board showing real MIBR vs Cloud9 Pearl Defense R15 Hero-Drop](evidence/workflow/Pasted 02-01-2027 at 13.38.57.png)

---

## Key Features

- **Streaming GRID Telemetry Parser (`parser/`):** Processes compressed `.jsonl.zst` VCT event streams in Python with O(1) memory, projecting in-game coordinates onto normalized `0–100` minimap bounds and validating against `PROJECT_SPEC.md`.
- **Freezetime Economy Hero-Drop Detection:** Infers Operator handoffs from `round-started-freezetime` / `round-ended-freezetime` `money` and `loadoutValue` deltas, ranking remaining inventories by weapon tier to isolate genuine weak-anchor drops (verified across 19 VCT Americas series, including **MIBR vs Cloud9 `2775970` Pearl R15: `artzin` (KAY/O) → `aspas`, kept `Stinger`**).
- **Interactive Isometric Tactical Board (`web/`):** 2.5D depth-map Pearl landing shader, Attack/Defense filtering, sniper/phase/economy filters, round-by-round replay, active Op sightline cones, and counter-utility markers.
- **Coach Brief Exports:** One-click **Discord & Notion-ready Markdown** (`Current View` or `Full Series` dossier) and **2x HiDPI (`2400px`) PNG Scouting Cards** with live preview, agent portraits, and weapon silhouettes.

---

## Judge Quick Start: Start With What Works Out of the Box

1. **Built-in VCT Case Study (`MIBR · 55-Match VCT Series` across 10 maps):** Open the [live app](https://parallax-zeta-hazel.vercel.app) (or run `cd web && npm run dev`) and choose **MIBR · 55-Match VCT Series (345 sniper rounds)**. It opens directly on **All Maps** (22 series, 55 matches, 12 VCT opponents) with a map selector across all 10 played maps (`Split`, `Icebox`, `Pearl`, `Abyss`, `Haven`, `Bind`, `Lotus`, `Ascent`, `Sunset`, `Corrode`)—displaying KPIs, sniper arsenal and economy tiers, `0–20s` vs `20–40s` timing, angle aggression (`Aggressive / Passive / Off-angle`), genuinely multi-match **Established** confidence tiers (`Repeated across N rounds spanning 55 matches`), coaching takeaways, and Markdown/PNG export. No file upload is needed.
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
