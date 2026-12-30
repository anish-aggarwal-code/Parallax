# Parallax — Technical & Functional Specification (`PROJECT_SPEC.md`)

## 1. Overview
**Parallax** is a 100% client-side VALORANT Operator Tendency & Sniper Profiler web application. Users import a single match profile JSON file (up to 25 MB, processed locally in the browser with no login or backend upload) to analyze Operator holds, opening duels, teammate hero-drop economy patterns, and Anti-Op counter-plans.

## 2. Tech Stack & Architecture Rules
- **Frontend (`web/`):** React + Vite + Tailwind CSS v4 (`@tailwindcss/vite`).
- **Export Library:** `html-to-image` (or Canvas API) for PNG brief rasterization.
- **Parser (`parser/`):** Python 3 script (`parse_grid.py`) that converts raw GRID `.jsonl` event logs into `match_profile.json`.
- **Separation of Concerns:** Keep all file parsing, schema validation, filtering, and KPI math inside `web/src/data/dataAdapter.js` and `web/src/state/reportFilters.js`, completely decoupled from presentation components.
- **Safe Math:** Guard every division and percentage calculation against zero (return `null` or `"—"`, never `NaN` or `Infinity`).

## 3. Locked Data Contract (`match_profile.json`)
All validation, state filters, KPIs, and exports must read strictly from this schema:

- **`meta`** *(object)*:
  - `opponentTeam` (string)
  - `matchLabel` (string)
  - `isSynthetic` (boolean)
  - `maps` (string array)
  - `mapRoundTotals` (object keyed by map, each `{ attack, defense }` value is the number of rounds played on that map and side)
  - `roundsByEconomyTier` *(optional object for legacy files; emitted by `parse_grid.py`)*: keyed by `[map][side]` (`attack` | `defense`), each value `{ eco, force, bonus, full_buy }` counting total played rounds per economy tier
  - `teamName`, `opposingTeam`, and `matchCount` *(optional)*: selected-team identity, opposing team identity, and number of matches represented.
  - `teamPerspectives` *(optional)*: keyed by team name and containing local parsed match profiles for the other teams in an imported GRID series; aggregate exports must never copy these event-level rounds or coordinates.
- **`snipers`** *(array)*:
  - `{ playerId, name, agent, opRounds, buyRatePct, openingWinPct, avgKillsPerOpRound, opDeathRoundLossPct }`
- **`rounds`** *(array)*:
  - `roundNumber` (number)
  - `sniperId` (string)
  - `sniperWeapon` (`"operator" | "outlaw" | "marshal" | "tour_de_force"`, defaulting gracefully to `"operator"` if absent in legacy files; priority `operator > tour_de_force > outlaw > marshal`)
  - `map` (string)
  - `side` (`"attack" | "defense"`)
  - `phase` (`"opening" | "mid" | "post-plant"`)
  - `economy` (`"full-buy" | "hero-drop"`)
  - `economyTier` (`"eco" | "force" | "bonus" | "full_buy"`, inferred when omitted by legacy files)
  - `targetArea` (string)
  - `position` (`{ x, y }` numbers strictly within `0–100`)
  - `sightlineEnd` (`{ x, y }` numbers strictly within `0–100`)
  - `outcome` (`"kill" | "death" | "trade" | "no_contact"`)
  - `timeSec` (number)
  - `killsInRound` (integer from `0` to `5`)
  - `opponentWonRound` (boolean; `true` means the scouted team's opponent won, so `meta.opponentTeam` lost the round, matching `parser/parse_grid.py`)
  - `counterPlay`: `{ callout, strategyType, utilityType, utilityTimeSec, utilityPos, repeekPos }`, where `strategyType` is `"utility_deny" | "exploit_weak_anchor"`, `utilityType` is `"smoke" | "flash" | "recon" | "molly"`, `utilityTimeSec` is a number, and both positions use `{ x, y }` coordinates strictly within `0–100`
  - `note` (string)
  - `heroDrop`: `{ dropperName, dropperAgent, dropperArea, dropperPosition, droppedWeapon: "Operator" | "Outlaw", keptWeapon: "Judge" | "Spectre" | "Ares" | "Marshal" | "Stinger" | "Bucky" | "Sheriff" | "Ghost" | "Frenzy" | "Shorty" | "Classic" }` on `hero-drop` rounds, or `null` on `full-buy` rounds (Outlaw drops require kept light/starter sidearm `Classic` | `Shorty` | `Ghost` | `Frenzy`; `marshal` and `tour_de_force` never count as Hero-Drop); `dropperArea` names the dropper's real map site/zone and `dropperPosition` is its matching callout coordinate (`{ x, y }`, strictly within `0–100`)
- **`counterPlan`** *(object)*:
  - Keyed by `[map]_[side]` (e.g., `Pearl_defense`), containing:
    - `highRiskAngles`: `[{ area, frequencyPct, severity }]`
    - `utilityCounters`: `[{ type, target, timing }]`
    - `ecoPunish`: `string[]`

## 4. Core Functional Requirements

### File Import & Validation
- Accept `.json` files via file picker, drag-and-drop, or pasted JSON text, strictly `<= 25 MB`.
- Reject empty files, malformed JSON, raw `.jsonl` logs (with a clear message directing users to the Python parser), missing root keys (`meta`, `snipers`, `rounds`, `counterPlan`), out-of-bounds coordinates (`< 0` or `> 100`), or datasets with 0 Operator rounds.
- Support loading the built-in `sampleMatch.json` (`meta.isSynthetic = true`) and downloading it as `parallax-sample-match.json`.
- Optionally cache the last valid imported match in local session storage for quick reload.

### Client-Side Indexing Pipeline
- Index imported rounds by `map`, `side`, `sniperId`, `phase`, and `economy` without blocking the main thread.
- Aggregate teammate hero-drop counts and fallback weapons by `dropperName`.
- Pre-validate `counterPlan` keys against `meta.maps`.
- Support cancelling in-progress indexing cleanly without lingering timers or unintended navigation.

### Unified Filtering & Derived Telemetry
- Maintain one centralized filter state: `sniperId`, `map`, `side`, `phase`, `economy`, and active map data layers.
- Recompute all derived outputs strictly from the filtered `rounds` subset without mutating source data:
  1. Operator Buy Rate (`%`)
  2. Opening Duel Win Rate (`%`)
  3. Average Kills per Operator Round
  4. Operator-Death Round Loss Rate (`%`)
  5. Economy (`Full Buy` vs. `Hero-Drop`) and Phase (`Opening`, `Mid-Round`, `Post-Plant`) counts
  6. Teammate Hero-Drop aggregation (`dropperName`, `dropperAgent`, drop count, fallback weapons, matching rounds)
  7. Scoped `counterPlan` lookup for the active `map` and `side` (or both Attack and Defense when `Both` is selected)
  8. Page 3 tactical telemetry: Buy Rate uses `meta.mapRoundTotals`; per-round kills, opponent round results, and anti-Operator utility/re-peek events are derived from the corresponding `rounds` records.
- Provide a single `Reset Filters` action restoring defaults (`All Snipers`, first map in `meta.maps`, `Both`, `All`, `All Buys`).

### Round Selection & Navigation
- Track `selectedRoundId` independently so inspecting a round never resets active filters.
- Support sequential `Previous` / `Next` traversal strictly within the currently filtered `rounds` array.
- Omit hero-drop fields cleanly on `full-buy` rounds where `heroDrop` is `null`.

### Brief Export (`.md` & `.png`)
- Generate both Markdown and PNG exports strictly from the currently active filtered dataset.
- **Markdown (`.md`):** Support clipboard copy (`navigator.clipboard.writeText`) and UTF-8 file download as `parallax-brief-[opponent]-[map]-[side].md` with sanitized filenames and `URL.revokeObjectURL()` cleanup.
- **PNG (`.png`):** Rasterize a dedicated fixed-width summary node and download as `parallax-brief-[opponent]-[map]-[side].png`.
- Handle 0-match filter states explicitly in exports without `NaN` or blank fields.

## 5. Compliance & Content Guardrails
- Keep all player and team names 100% synthetic (`Team Vesper`, `Kiro`, `Soren`, `Mako`, `Vex`); do not use real esports team names or logos.
- Official VALORANT minimaps, agent portraits, and weapon icons may be synced locally from `valorant-api.com` for this unofficial fan project, subject to Riot's Legal Jibber Jabber policy and applicable Riot intellectual-property terms.
- Serve synced game assets from local files so the app does not fetch them at runtime; player and team identities remain synthetic.