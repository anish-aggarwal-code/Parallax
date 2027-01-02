# Parallax — Agent Engineering Guidelines

## Project Overview
Parallax is a client-side VALORANT Sniper Tendency & Scouting Profiler built with React, Vite, and Tailwind CSS v4 (`web/`), paired with a streaming Python VCT GRID telemetry parser and aggregate case study exporter (`parser/`).

## Hard Rules (Never Violate)
1. **Page 1 is FROZEN.** Never modify the Three.js landing canvas, shaders (`web/src/components/LandingPage.jsx`, `web/src/components/pearlDepthScene.js`), or File Guide modal (`web/src/components/FileGuideModal.jsx`) unless explicitly instructed.
2. **Locked Schema Contract:** All parsing, filtering, analytics, and exports must read strictly from `PROJECT_SPEC.md` (`meta`, `snipers`, `rounds`, `counterPlan`, plus aggregate case study bundles, with `0–100` normalized coordinates and `opponentWonRound === true` marking scouted-team round loss). Never invent undocumented fields.
3. **Zero Hardcoded Metrics in UI:** All KPIs, win rates, timing comparisons, angle splits, Wilson CI confidence tiers, and Hero-Drop counts must be computed dynamically in `web/src/utils/` (`matchAnalytics.js`, `aggregateCaseStudyAdapter.js`, `statisticalConfidence.js`, `angleClassifier.js`, `counterPlayEngine.js`).
4. **GRID Data Hygiene:** Never copy, stage, or commit raw `.jsonl.zst`, `.jsonl`, `series.csv`, `meta/` tables, or parsed per-round GRID JSONs into Git. Keep raw data outside the repo (`STL_DATA_DIR`) and run `node scripts/check-no-grid-data.mjs`.
5. **Design System:** Deep underwater midnight navy (`#021022` / `#06182c`), frosted slate cards (`border-cyan-500/15`), mint primary accents (`#6BF0CC`), warm amber warnings (`#FF9B38`), crisp tabular numerals (`tabular-nums`) for all stats, and no unrequested neon glow boxes or bordered pill spam.
6. **Verification:** Always confirm `node scripts/check-no-grid-data.mjs`, `npm test`, `npm run lint`, and `npm run build` pass inside `web/` (plus `pytest` when editing `parser/`) before marking a task complete.
