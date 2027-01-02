# Parallax — AI-Powered Workflow Story

How **Parallax** (a VALORANT Operator Tendency & Sniper Profiler built on real VCT Americas GRID telemetry) was architected, debugged, and shipped using **JetBrains WebStorm**, **PyCharm**, and **Junie**.

---

## 1. Workflow Strategy: Tool Split, Context Contracts & Model Sizing

Instead of prompting a single agent across a monolithic codebase, we enforced three rules from Day 1:

1. **Contract-First Context (`PROJECT_SPEC.md`):** Before writing parser or UI logic, we locked `PROJECT_SPEC.md` with zero UI rules—strictly the `match_profile.json` schema, `0–100` normalized map coordinate bounds, round phase windows, and validation rules. Both WebStorm and PyCharm Junie sessions received this exact spec so frontend and backend stayed compatible without touching each other's folders.
2. **IDE Role Separation:**
   - **WebStorm + Junie** owned `web/` (React, Three.js / 2.5D shaders, isometric minimap overlays, schema validation, and exports).
   - **PyCharm + Junie** owned `parser/` (streaming `.jsonl.zst` GRID parser, coordinate projection, Hero-Drop economy math, and `pytest` unit tests on Python 3.15).
3. **Intentional Model Tiering:** Used heavier reasoning models for greenfield architecture (streaming parser design, complex economy inference) and switched down to **Junie Lite** for scoped fixes (agent casing, weapon icon wiring, `.gitignore`, copy tweaks) while verifying every change through JetBrains **`Review Code`** diffs and automated builds/tests. Both the Junie / JetBrains AI agent sessions and the side-by-side **`Review Code`** diffs across WebStorm and PyCharm Professional ran inside the **JetBrains Air** IDE plugin (reflected in `.idea/workspace.xml` and screenshots `01`, `07`–`09`, `12`, and `14`–`15`).

---

## 2. Phase 1 — Page 1 Visual Pivot (Dec 23)

Before wiring match data, we iterated on the Pearl-themed hero centerpiece:

- **Attempt 1 (Failed):** Procedural Three.js geometry produced blocky, low-fidelity houses under the dome.
- **Attempt 2 (Rejected):** AI Image-to-3D `.glb` generation melted miniature architectural details, and ripping in-game map assets was ruled out for IP compliance and browser load times.
- **Final Solution:** Pivoted to a 2.5D depth-map parallax shader (`pearl-city.png` + `pearl-depth.png`) with selective HDR bloom and a stereographic hex geodesic glass dome.

| Attempt 1: Procedural Three.js (Failed) | Attempt 2: Melted `.glb` Model (Rejected) | Final: 2.5D Depth-Map Parallax Shader |
| :---: | :---: | :---: |
| ![Procedural 3D failure](evidence/workflow/02-20261223-220214.jpg) | ![Melted 3D model](evidence/workflow/03-20261223-220359.jpg) | ![Final Page 1 landing](evidence/workflow/04-20261223-220503.jpg) |

---

## 3. Phase 2 — WebStorm + Junie Tactical Board (Dec 24)

In **WebStorm**, Junie helped audit React components, wire the `dataAdapter` against `PROJECT_SPEC.md`, and refine the Page 3 isometric Tactical Board—including Attack/Defense toggles, contact/re-peek pins, counter-utility overlays, and the Pearl visual theme.

![Polished Page 3 Tactical Board in WebStorm build](evidence/workflow/13-20261224-161823.jpg)

---

## 4. Phase 3 — PyCharm + Junie GRID Parser & Real-Data Debugging (Dec 25)

This is where reviewing agent output against **real VCT Americas telemetry** (19 Cloud9 series `.jsonl.zst` files) caught four real bugs that synthetic tests alone would have missed:

### Bug 1: `HeroDrops: 0` Across All 19 Real VCT Series
- **What happened:** The initial parser looked for Operator transfers in `player-dropped-item` and `player-pickedUp-item` events and returned `0` Hero-Drops across every match.
- **Root-cause diagnosis:** Inspecting raw GRID streams revealed two facts: (a) drop/pickup events in VALORANT GRID feeds only log the **Spike** (130 pickups / 71 drops in series `2775970`, zero weapons), and (b) freezetime `actor.state` holds round combat stats rather than economy—real `money`, `loadoutValue`, and `inventory` snapshots live inside `seriesState.games[].teams[].players[]`.
- **Fix given to Junie:** Replaced event-based lookup with freezetime economy delta math: `spent = money_start - money_end` and `net_in = (loadout_end - loadout_start) - spent`, matching snipers gaining an Operator (`net_in >= 2500` or `money_start < 4700`) to teammates with matching negative outflow (`net_in <= -2500`).

### Bug 2: False-Positive "Weak Anchors" Holding Rifles + Shorty
- **What happened:** Scanning all 19 series initially flagged 14 weak-anchor Hero-Drops, including `v1c → OXY` on Pearl as `kept: Shorty`.
- **Root-cause diagnosis:** Checking full inventories showed `['Melee', 'Shorty', 'Phantom']`—grabbing the first non-Classic item missed the primary rifle.
- **Fix given to Junie:** Added a 4-tier primary weapon priority ranker (Tier 1 Rifles/Heavy > Tier 2 SMGs/Shotguns/Marshal > Tier 3 Sidearms > Tier 4 Classic) and rejected Tier-1-rich drops. This narrowed 34 total Operator handoffs down to **3 genuine pro weak-anchor Hero-Drops**, including **MIBR vs Cloud9 (`2775970`) Pearl R15 (`artzin → aspas`, `keptWeapon: Stinger`)** and **`2748754` Abyss R6 (`mitch → OXY`, `keptWeapon: Sheriff`)**.

| Reviewing Junie's Hero-Drop Diff in PyCharm (`Review Code`) | Verified `parse_grid.py` + `pytest -v` (All Green on `.venv 3.15.1`) |
| :---: | :---: |
| ![PyCharm Review Code diff for Hero-Drop detection](evidence/workflow/15-20261225-124825.jpg) | ![PyCharm editor and pytest all passing](evidence/workflow/16-20261225-124922.jpg) |

### Bug 3 & Bug 4: Live End-to-End UI Catches (`Kay/O` Portrait & `Stinger` Silhouette)
Importing a local-only parsed copy of `mibr_2775970.json` into Page 2/3 immediately surfaced two visual integration mismatches. That file has since been removed from the repository; it was local debugging input, not a bundled judge fixture:
1. **Agent casing mismatch (`Kay/O` → `KAY/O`):** `parse_grid.py` title-cased GRID's agent string to `"Kay/O"`, missing `"KAY/O"` in `web/src/data/valorantAgents.json` and falling back to an `"AR"` initials circle. Fixed via a targeted **Junie Lite** canonicalization update in PyCharm plus a new `pytest` assertion.
2. **Missing Tier-2 weapon silhouettes:** `Kept Stinger` fell back to a Sheriff pistol icon because `web/public/assets/weapons/` only contained 9 initial weapons. Downloaded `stinger.png`, `bucky.png`, `judge.png`, and `ares.png` from `valorant-api.com`, then used **Junie Lite** in **WebStorm** to register them in `valorantWeapons.json` and update `isLargerSecondary` scaling in `TacticalBoardPage.jsx`.

### Final Verified Result — Real VCT Americas Telemetry in Parallax
Historical local-data verification: **MIBR vs Cloud9 (`2775970`) — Pearl, Defense, Round 15** showed `artzin` (KAY/O) anchoring B Site with a **Stinger** after dropping an Operator to `aspas`, rendered with an accurate agent portrait, SMG silhouette, minimap coordinates, and counter-play callout. The match data is local-only and is not bundled in this repository:

![Final Parallax Tactical Board showing real MIBR Pearl R15 Hero-Drop](evidence/workflow/18-20261225-131359.jpg)

---

## 5. Complete Chronological Evidence Log

<details>
<summary>Expand all remaining build screenshots (Dec 23 – Dec 25)</summary>

| # | Timestamp | Stage | Screenshot |
| :-: | :--- | :--- | :--- |
| 01 | Dec 23 · 19:16 | Initial WebStorm workspace & `PROJECT_SPEC.md` setup | ![Step 01](evidence/workflow/01-20261223-191647.jpg) |
| 05 | Dec 23 · 22:05 | Page 2 match import & validation flow | ![Step 05](evidence/workflow/05-20261223-220525.jpg) |
| 06 | Dec 24 · 11:19 | WebStorm + Junie frontend session (start) | ![Step 06](evidence/workflow/06-20261224-111946.jpg) |
| 07 | Dec 24 · 11:34 | WebStorm + Junie component implementation & review | ![Step 07](evidence/workflow/07-20261224-113426.jpg) |
| 08 | Dec 24 · 11:41 | WebStorm + Junie iterative UI updates | ![Step 08](evidence/workflow/08-20261224-114156.jpg) |
| 09 | Dec 24 · 13:47 | WebStorm + Junie tactical board wiring | ![Step 09](evidence/workflow/09-20261224-134715.jpg) |
| 10 | Dec 24 · 14:34 | Early Tactical Board live preview (view 1) | ![Step 10](evidence/workflow/10-20261224-143418.jpg) |
| 11 | Dec 24 · 14:34 | Early Tactical Board live preview (view 2) | ![Step 11](evidence/workflow/11-20261224-143437.jpg) |
| 12 | Dec 24 · 14:49 | WebStorm + Junie layout & overlay polish | ![Step 12](evidence/workflow/12-20261224-144944.jpg) |
| 14 | Dec 25 · 10:42 | PyCharm + Junie initial streaming GRID parser build | ![Step 14](evidence/workflow/14-20261225-104251.jpg) |
| 17 | Dec 25 · 13:02 | Real Pearl R15 import after KAY/O fix (before Stinger silhouette fix) | ![Step 17](evidence/workflow/17-20261225-130235.jpg) |

</details>
