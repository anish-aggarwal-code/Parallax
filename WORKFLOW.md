# Parallax — AI-Powered Workflow Story

## 1. Context-First Architecture (Dec 23)
Before writing analytics logic, we separated visual prototyping from the data contract by locking `PROJECT_SPEC.md` (zero UI rules—pure JSON schema, 0–100 coordinate bounds, and validation rules).

### Key Technical Pivot on Page 1
- **Attempt 1 (Failed):** Procedural Three.js geometry produced blocky, low-fidelity houses (`evidence/page-1/01-procedural-fail.png`).
- **Attempt 2 (Rejected):** Single-image and multi-view AI Image-to-3D `.glb` generators melted miniature architectural details, and ripping in-game map files was ruled out for IP compliance and browser performance (`evidence/page-1/02-melted-glb-fail.png`).
- **Final Solution:** Pivoted to a 2.5D depth-map parallax shader (`pearl-city.png` + `pearl-depth.png`) with selective HDR `UnrealBloomPass` and a stereographic hex geodesic glass dome (`evidence/page-1/04-landing-final.png`).

## 2. JetBrains IDE, Air & Junie Engineering Log
*(Capture screenshots of prompts, context files, diffs reviewed, and fixes rejected/improved in each session below)*

### Session A — WebStorm + Junie / Air (Frontend Review & Data Adapter)
- **Task:** Audit React components, build `dataAdapter.js`, wire minimap filters & exports.
- **Context given:** `PROJECT_SPEC.md`, `sampleMatch.json`.
- **What worked / what I reviewed & changed:** *(TBD)*
- **Evidence:** `evidence/webstorm/`

### Session B — PyCharm + Junie / Air (GRID `.jsonl` Parser & Tests)
- **Task:** Build `parser/parse_grid.py`, Hero-Drop detection, and pytest suite.
- **Context given:** `PROJECT_SPEC.md`, GRID sample logs.
- **What worked / what I reviewed & changed:** *(TBD)*
- **Evidence:** `evidence/pycharm/`