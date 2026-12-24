# Parallax — Agent Engineering Guidelines

## Project Overview
Parallax is a client-side VALORANT Operator Tendency & Sniper Profiler built with React, Vite, and Tailwind CSS v4 inside `web/`.

## Hard Rules (Never Violate)
1. **Page 1 is FROZEN.** Never modify the Three.js landing canvas, shaders, or File Guide modal unless explicitly instructed.
2. **Locked Schema Contract:** All analytics must read strictly from `PROJECT_SPEC.md` (`meta`, `snipers`, `rounds`, `counterPlan`, 0–100 normalized coordinates). Never invent undocumented fields.
3. **Zero Hardcoded Metrics in UI:** All KPIs, win rates, side splits, timing averages, and Hero-Drop counts must be computed dynamically in `web/src/utils/matchAnalytics.js`.
4. **Design System:** Deep underwater midnight navy (`#021022` / `#06182c`), frosted slate cards (`border-cyan-500/15`), mint primary accents (`#6BF0CC`), warm amber warnings (`#FF9B38`), crisp tabular numerals (`tabular-nums`) for all stats.
5. **Verification:** Always confirm `npm run build` passes inside `web/` before marking a task complete.