# Parallax — Post-Parser Polish Backlog

1. **Page 1 — Realistic Glass Dome (`LandingPage.jsx`)**
   - Upgrade the Three.js Pearl dome shader/material (physical Fresnel reflections, crisp curved glass edge thickness, specular highlights, and subtle refraction) so it reads unmistakably as real curved glass rather than a translucent overlay.

2. **Page 3 — Exact Site Label Placement (`valorantMaps.json` / `sync_valorant_assets.mjs`)**
   - Fix `A Site`, `B Site`, `C Site`, and `Mid` label positions so `B Site` sits squarely on the actual B bombsite (filter strictly to `regionName === "Site"` per `superRegionName` instead of averaging surrounding callouts like B Main / B Link, and verify X/Y orientation on every map).

3. **Page 3 — Sticky `All Holds` Mode (`TacticalBoardPage.jsx` / `TacticalMapStage.jsx`)**
   - Stop auto-switching from `All Holds` back to `Round Replay` when changing rounds (via `< R# >`, Hero-Drop portraits, or clicking map nodes). Keep the board locked in `All Holds`—simply emphasizing the active round's cone/anchor—until the coach explicitly clicks `Round Replay`.