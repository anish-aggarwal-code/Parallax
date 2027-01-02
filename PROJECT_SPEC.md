# Parallax — Technical & Functional Specification (`PROJECT_SPEC.md`)

## 1. Overview
**Parallax** is a 100% client-side VALORANT Sniper Tendency & Scouting Profiler web application. Users can inspect built-in multi-match VCT aggregate case studies (**MIBR** opponent scout and **Cloud9** self-scout), explore interactive synthetic round-by-round sandboxes (**Team Vesper** opponent replay and the **2-Match Synthetic Self-Scout Demo**), or import single-match / multi-match series JSON files (`<= 25 MB`, processed locally in the browser with no login or backend upload) to analyze sniper holds across **Operator**, **Outlaw**, **Marshal**, and **Tour de Force**.

## 2. Tech Stack & Architecture Rules
- **Frontend (`web/`):** React 19 + Vite + Tailwind CSS v4 (`@tailwindcss/vite`).
- **Export Renderer:** HTML5 2D Canvas API (`web/src/utils/exportBrief.js`) for `2400px` HiDPI PNG scouting cards alongside Notion/Discord-ready Markdown export.
- **Parser (`parser/`):** Python 3 scripts (`parse_grid.py` and `export_aggregate_case_study.py`) that stream raw GRID `.jsonl.zst` / `.jsonl` event logs into `match_profile.json` or aggregate-only case study JSONs (`mibrAggregateCaseStudy.json`, `cloud9SelfScoutAggregate.json`).
- **Separation of Concerns:** Keep file validation, normalization, series merging, filtering, angle classification, confidence scoring, counter-play resolution, and KPI math inside `web/src/data/dataAdapter.js`, `web/src/state/reportFilters.js`, and `web/src/utils/`, completely decoupled from presentation components.
- **Safe Math:** Guard every division and percentage calculation against zero (return `null` or `"—"`, never `NaN` or `Infinity`).

## 3. Locked Data Contract (`match_profile.json`)
All validation, state filters, KPIs, and exports must read strictly from this schema:

- **`meta`** *(object)*:
  - `opponentTeam` (string)
  - `matchLabel` (string)
  - `isSynthetic` (boolean)
  - `maps` (string array)
  - `mapRoundTotals` (object keyed by map, each `{ attack, defense }` value is the number of rounds played on that map and side)
  - `roundsByEconomyTier` *(optional object; emitted by `parse_grid.py`)*: keyed by `[map][side]` (`attack` | `defense`), each value `{ eco, force, bonus, full_buy }` counting total played rounds per economy tier
  - `counterTeamAgents` *(optional object; emitted by `parse_grid.py`)*: keyed by map, array of opposing agent names for composition-aware counter-play
  - `teamName`, `opposingTeam`, `matchCount`, `seriesCount`, `seriesId`, `mapNumber`, `gameId`, `matchId`, and `scoutMode` *(optional)*: team identity, opposing team identity, series/match grouping metadata, and perspective (`"opponent" | "self"`)
  - `teamPerspectives` *(optional)*: keyed by team name and containing local parsed match profiles for the other teams in an imported GRID series; aggregate exports must never copy these event-level rounds or coordinates.
- **`snipers`** *(array)*:
  - `{ playerId, name, agent, opRounds, buyRatePct, openingWinPct, avgKillsPerOpRound, opDeathRoundLossPct }`
- **`rounds`** *(array)*:
  - `roundNumber` (number)
  - `sniperId` (string)
  - `sniperWeapon` (`"operator" | "outlaw" | "marshal" | "tour_de_force"`, defaulting gracefully to `"operator"` if absent in legacy files; priority `operator > tour_de_force > outlaw > marshal`)
  - `map` (string)
  - `side` (`"attack" | "defense"`)
  - `phase` (`"opening" | "mid" | "late_preplant" | "post_plant"`; normalized cleanly from legacy `"post-plant"` when present; `post_plant` is gated strictly on `spikePlanted && timeSec >= plantTimeSec`)
  - `timingWindow` (`"0_20" | "20_40" | "40_plus"` based on `timeSec`)
  - `spikePlanted` *(boolean, optional)* and `plantTimeSec` *(number | null, optional)*
  - `economy` (`"full-buy" | "hero-drop"`)
  - `economyTier` (`"eco" | "force" | "bonus" | "full_buy"`, inferred when omitted by legacy files)
  - `targetArea` (string)
  - `position` (`{ x, y }` numbers strictly within `0–100`)
  - `contactPos` *(optional `{ x, y }` in `0–100`)*, `setupPos` *(optional `{ x, y }` | `null` in `0–100`)*, `positionBasis` (`"setup_and_contact" | "ability_and_contact" | "first_contact"`), `positionEventType` *(optional string)*, and `holdDurationMeasured` *(boolean)*
  - `sightlineEnd` (`{ x, y }` numbers strictly within `0–100`)
  - `outcome` (`"kill" | "death" | "trade" | "no_contact"`)
  - `timeSec` (number)
  - `killsInRound` (integer from `0` to `5`)
  - `opponentWonRound` (boolean; `true` means the scouted team's opponent won, so the scouted team lost the round, matching `parser/parse_grid.py`)
  - `counterPlay`: `{ callout, strategyType, utilityType, utilityTimeSec, utilityPos, repeekPos, placementBasis? }`, where `strategyType` is `"utility_deny" | "exploit_weak_anchor"`, `utilityType` is `"smoke" | "flash" | "recon" | "molly"`, `utilityTimeSec` is a number, and both positions use `{ x, y }` coordinates strictly within `0–100` (further refined client-side via `web/src/utils/counterPlayEngine.js` and curated `chokeAnchors.js`)
  - `escapeProfile` *(optional object)*: `{ type: "dash" | "teleport" | "reposition" | "held_angle" | "traded_death", label, timeSec, endPos }`
  - `angleClassification` *(optional object)*: `{ angleType: "aggressive" | "passive" | "off_angle", label, confidence, reason, signals }`
  - `note` (string)
  - `heroDrop`: `{ dropperName, dropperAgent, dropperArea, dropperPosition, droppedWeapon: "Operator" | "Outlaw", keptWeapon: "Judge" | "Spectre" | "Ares" | "Marshal" | "Stinger" | "Bucky" | "Sheriff" | "Ghost" | "Frenzy" | "Shorty" | "Classic" }` on `hero-drop` rounds, or `null` on `full-buy` rounds (Outlaw drops require kept light/starter sidearm `Classic` | `Shorty` | `Ghost` | `Frenzy`; `marshal` and `tour_de_force` never count as Hero-Drop); `dropperArea` names the dropper's real map site/zone and `dropperPosition` is its matching callout coordinate (`{ x, y }`, strictly within `0–100`)
- **`counterPlan`** *(object)*:
  - Keyed by `[map]_[side]` (e.g., `Pearl_defense`), containing:
    - `highRiskAngles`: `[{ area, frequencyPct, severity }]`
    - `utilityCounters`: `[{ type, target, timing }]`
    - `ecoPunish`: `string[]`

### Aggregate Case Study Bundles (`aggregate_vct_case_study`)
Bundled real-VCT summaries (`web/src/data/mibrAggregateCaseStudy.json`, `web/src/data/cloud9SelfScoutAggregate.json`) use `dataMode: "aggregate_vct_case_study"`, storing strictly aggregate KPIs, sniper weapon/economy/timing/angle/hold distributions, `(map, callout)` hold counts, 95% Wilson confidence tiers (`insufficient` | `observed_once` | `emerging` | `established`), Hero-Drop summaries, and curated counter-play rollups across individual maps and an `All Maps` view—with **zero raw GRID event streams, round logs, or player coordinates**.

## 4. Core Functional Requirements

### File Import & Validation
- Accept one or multiple `.json` files (multi-match series merge via `web/src/utils/seriesAggregator.js`) via file picker or drag-and-drop, strictly `<= 25 MB` per file.
- Reject empty files, malformed JSON, raw `.jsonl` logs (with a clear message directing users to `parser/parse_grid.py`), missing root keys (`meta`, `snipers`, `rounds`, `counterPlan`), out-of-bounds coordinates (`< 0` or `> 100`), or datasets with `0` sniper rounds.
- Support built-in aggregate datasets (**MIBR** opponent scout, **Cloud9** self-scout), interactive synthetic sandboxes (**Team Vesper** opponent replay, **2-Match Synthetic Self-Scout Demo**), and downloading `sampleMatch.json`.
- Cache the last valid imported match in browser storage for quick reload.

### Client-Side Indexing Pipeline
- Index imported rounds by `map`, `side`, `sniperId`, `sniperWeapon`, `economyTier`, `angleType`, `phase`, and `economy` without blocking the main thread.
- Aggregate teammate Hero-Drop counts and fallback weapons by `dropperName` and `(map, dropperArea)`.
- Support cancelling in-progress indexing cleanly without lingering timers or unintended navigation.

### Unified Filtering, Perspectives & Derived Telemetry
- Maintain centralized filter state across `sniperId`, `map` (including `All Maps` in aggregate mode), `side` (`attack` | `defense` | `both`), `sniperWeapon`, `economyTier`, `angleType`, `scoutMode` (`opponent` | `self`), and map layers (`All Holds` | `Round Replay`, `2D` | `3D Isometric`).
- Recompute all derived outputs dynamically without mutating source data:
  1. Sniper Buy Rate (`%`), Opening Duel Win Rate (`%`), Average Kills per Sniper Round, Sniper-Death Round Loss Rate (`%` using `opponentWonRound === true`)
  2. Sniper Arsenal & Economy-Tier Matrix (`Full Buy`, `Force`, `Bonus`, `Eco`)
  3. Contact Timing (`0–20s` vs `20–40s` vs `40s+` and event-verified `Post-Plant`) + `(map, callout)` Hold Position Distribution (Top 6 default with expandable full list and `<1%` display)
  4. Angle Aggression (`Aggressive`, `Passive`, `Off-angle`) & Post-Shot Escape Breakdown
  5. Teammate Hero-Drop aggregation (`dropperName`, `dropperAgent`, drop count, fallback weapons, matching rounds)
  6. 95% Wilson CI confidence badges (`Established`, `Emerging`, `Observed once`, `Insufficient`) separating repeated multi-match tendencies from single-round watchlist items
  7. Position telemetry provenance (`setup_and_contact` / `ability_and_contact` vs `first_contact`) surfaced transparently without clutter

### Round Selection & Navigation
- Track `selectedRoundId` independently so inspecting a round never resets active filters or `All Holds` mode.
- Support sequential `Previous` / `Next` traversal strictly within the currently filtered `rounds` array and timeline replay milestones (`utility`, `plant`, `contact`, `escape`).
- Omit Hero-Drop fields cleanly on `full-buy` rounds where `heroDrop` is `null`.

### Brief Export (`.md` & `.png`)
- Generate both Markdown (`Current View` or `Full Series` dossier) and `2400px` HiDPI PNG cards strictly from the active dataset/filter slice and perspective (`Opponent Scout` vs `Self-Scout`).
- **Markdown (`.md`):** Support clipboard copy (`navigator.clipboard.writeText`) and UTF-8 download with sanitized filenames (`parallax-brief-*.md`) and `URL.revokeObjectURL()` cleanup.
- **PNG (`.png`):** Render via HTML5 2D Canvas API with `100%` dynamic metrics, confidence ratings, weapon silhouettes, agent portraits, and PNG download (`URL.revokeObjectURL()` cleanup).
- Handle `0`-match filter states explicitly in exports without `NaN` or blank fields.

## 5. Compliance & Content Guardrails
- Keep synthetic sample team and player identities (`Team Vesper`, `Kiro`, `Soren`, `Mako`, `Vex`, `Nova`, `Vale`, `Taro`) synthetic.
- Real VCT bundles (`mibrAggregateCaseStudy.json`, `cloud9SelfScoutAggregate.json`) must contain strictly aggregate summary statistics only (zero raw GRID events, round logs, or coordinates), enforced via `scripts/check-no-grid-data.mjs`.
- Official VALORANT minimaps, agent portraits, and weapon icons are synced locally (`web/public/assets/`, `web/public/maps/`, `web/public/weapons/`) for this unofficial fan project and served locally at runtime under Riot's Legal Jibber Jabber policy alongside GRID attribution (*“Match data provided by GRID · Not endorsed by Riot Games”*).
