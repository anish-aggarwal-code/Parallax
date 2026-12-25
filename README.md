# Parallax — VALORANT Operator Tendency & Sniper Profiler

**Live Demo:** _Coming right after Vercel deploy — replace with your `https://....vercel.app` URL_  
**AI Workflow Story (\$1,000 Bonus Track):** [`WORKFLOW.md`](./WORKFLOW.md) · **Data Contract:** [`PROJECT_SPEC.md`](./PROJECT_SPEC.md) · **GRID Parser Docs:** [`parser/README.md`](./parser/README.md)

Parallax transforms raw **VCT Americas GRID `.jsonl.zst` telemetry** into an interactive scouting board and shareable coaching briefs—mapping Operator hold tendencies, contact timings, weak-anchor **Hero-Drops**, and counter-utility plans directly in the browser with zero backend uploads.

![Parallax Tactical Board showing real MIBR vs Cloud9 Pearl Defense R15 Hero-Drop](evidence/workflow/18-20261225-131359.jpg)

---

## Key Features

- **Streaming GRID Telemetry Parser (`parser/`):** Processes compressed `.jsonl.zst` VCT event streams in Python with O(1) memory, projecting in-game coordinates onto normalized `0–100` minimap bounds and validating against `PROJECT_SPEC.md`.
- **Freezetime Economy Hero-Drop Detection:** Infers Operator handoffs from `round-started-freezetime` / `round-ended-freezetime` `money` and `loadoutValue` deltas, ranking remaining inventories by weapon tier to isolate genuine weak-anchor drops (verified across 19 VCT Americas series, including **MIBR vs Cloud9 `2775970` Pearl R15: `artzin` (KAY/O) → `aspas`, kept `Stinger`**).
- **Interactive Isometric Tactical Board (`web/`):** 2.5D depth-map Pearl landing shader, Attack/Defense filtering, sniper/phase/economy filters, round-by-round replay, active Op sightline cones, and counter-utility markers.
- **Coach Brief Exports:** One-click **Discord & Notion-ready Markdown** (`Current View` or `Full Series` dossier) and **2x HiDPI (`2400px`) PNG Scouting Cards** with live preview, agent portraits, and weapon silhouettes.

---

## Try It With Real VCT Data (1-Click Judge Test)

1. Open the live app (or run `cd web && npm run dev`).
2. Click **Import match** in the top navbar and upload [`parser/fixtures/mibr_2775970.json`](./parser/fixtures/mibr_2775970.json).
3. Switch to **Pearl → Defense → R15** to inspect `artzin`'s KAY/O Hero-Drop (`Operator → Stinger` on B Site).
4. Click **Export** to preview both the **Markdown** brief (`Current View` / `Full Series`) and the **2x HiDPI PNG Card**.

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
