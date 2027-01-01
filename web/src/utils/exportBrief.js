import { SNIPER_WEAPON_LABELS, getCounterTeamAgents } from '../data/dataAdapter.js'
import valorantAgents from '../data/valorantAgents.json' with { type: 'json' }
import valorantWeapons from '../data/valorantWeapons.json' with { type: 'json' }
import {
  buildAggregateBoardView,
  formatAggregateBreadth,
  isAggregateCaseStudyData,
} from './aggregateCaseStudyAdapter.js'
import { generateTakeaways } from './generateTakeaways.js'
import {
  buildPositionProvenance,
  countUniqueRounds,
  formatHoldPercentage,
  formatKpiSamples,
  formatSample,
  getAngleSummary,
  getContactProfile,
  getCounterPlayGroups,
  getEconomyTierBreakdown,
  getEscapeBreakdown,
  getHoldAreas,
  getMacroTendencySummary,
  getMatchCount,
  getOpeningDuelSummary,
  getOperatorSplit,
  getPage3Kpis,
  getRoundEconomyTier,
  getRoundSniperWeapon,
  getSniperWeaponBreakdown,
  getTimingSummary,
  isScoutedTeamLoss,
  pluralize,
  sortRounds,
} from './matchAnalytics.js'

const UI_FONT_FAMILY = 'Inter, system-ui, -apple-system, sans-serif'

const ECONOMY_TIER_LABELS = {
  eco: 'Eco',
  force: 'Force',
  bonus: 'Bonus',
  full_buy: 'Full Buy',
}

const ECONOMY_DISPLAY_ORDER = ['full_buy', 'force', 'bonus', 'eco']

const ECONOMY_NOUNS = {
  full_buy: ['full buy', 'full buys'],
  force: ['force round', 'force rounds'],
  bonus: ['bonus round', 'bonus rounds'],
  eco: ['eco round', 'eco rounds'],
}

const WEAPON_COLORS = {
  operator: '#5EEAD4',
  outlaw: '#38BDF8',
  marshal: '#A78BFA',
  tour_de_force: '#EAB308',
}

const WEAPON_SHORT_LABELS = {
  operator: 'Op',
  outlaw: 'Outlaw',
  marshal: 'Marshal',
  tour_de_force: 'Ult',
}

const ANGLE_COLORS = {
  aggressive: '#F87171',
  passive: '#38BDF8',
  off_angle: '#F59E0B',
}

function sanitizeSlug(value, fallback = 'all') {
  if (typeof value !== 'string' || !value.trim()) return fallback
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || fallback
}

function normalized(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function isWildcard(value) {
  const token = normalized(value)
  return !token || token === 'all' || token === 'both'
}

export function formatWeaponFilterLabel(weaponFilter) {
  if (isWildcard(weaponFilter)) return 'All Snipers'
  const canonical = normalized(weaponFilter)
  const label = SNIPER_WEAPON_LABELS[canonical]
  return label ? `${label} Only` : `${weaponFilter} Only`
}

export function formatEconomyTierFilterLabel(economyTier) {
  if (isWildcard(economyTier)) return 'All Tiers'
  const canonical = normalized(economyTier).replace(/[\s-]+/g, '_')
  return ECONOMY_TIER_LABELS[canonical] || economyTier
}

export function getExportRoundNoun(rounds, weaponFilter = 'ALL') {
  const isShared = countUniqueRounds(rounds) !== rounds.length
  const suffix = isShared ? 'hold' : 'round'
  if (isWildcard(weaponFilter)) return `sniper ${suffix}`
  const canonical = normalized(weaponFilter)
  if (canonical === 'operator') return `Op ${suffix}`
  return `${SNIPER_WEAPON_LABELS[canonical] || 'sniper'} ${suffix}`
}

function formatClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const whole = Math.round(sec)
  const mins = Math.floor(whole / 60)
  const rem = whole % 60
  return `${mins}:${String(rem).padStart(2, '0')}`
}

function formatPhaseLabel(phase) {
  const p = normalized(phase)
  if (p === 'opening' || p === 'early') return 'Opening'
  if (p === 'mid' || p === 'mid-round') return 'Mid'
  if (p === 'late_preplant' || p === 'late-preplant' || p === 'late') return 'Late Pre-Plant'
  if (p === 'post_plant' || p === 'post-plant') return 'Post-Plant'
  return phase || 'All Phases'
}

function formatOutcomeLabel(outcome) {
  const o = normalized(outcome)
  if (o === 'kill') return 'Win'
  if (o === 'death') return 'Death'
  if (o === 'trade') return 'Trade'
  if (o === 'no_contact' || o === 'no contact') return 'No Contact'
  return outcome || '—'
}

function resolveDisplayKpis(kpis, rounds, weaponFilter = 'ALL', scoutMode = 'opponent') {
  const opNoun = getExportRoundNoun(rounds, weaponFilter)
  const samples = formatKpiSamples(kpis, opNoun)
  const isOperatorOnly = normalized(weaponFilter) === 'operator'
  return {
    buyRate: kpis.totalSideRounds > 0 ? `${kpis.buyRatePct}%` : '—',
    buyRateSub: samples.buyRate,
    duelWin: kpis.duelsFought > 0 ? `${kpis.duelWinPct}%` : '—',
    duelWinSub: samples.duelWin,
    avgKills: kpis.totalOpRounds > 0 ? `${kpis.avgKills}` : '—',
    avgKillsSub: samples.avgKills,
    opDeathLoss: kpis.opDeaths > 0 ? `${kpis.opDeathLossPct}%` : '—',
    opDeathLossSub: samples.opDeathLoss,
    deathLossTitle:
      scoutMode === 'self'
        ? 'Death Dependency'
        : isOperatorOnly
          ? 'Op-Death Loss'
          : 'Sniper-Death Loss',
    lossHigh: kpis.opDeaths > 0 && kpis.opDeathLossPct >= 50,
    opNoun,
  }
}

function formatRoundRefs(rounds) {
  return rounds.length > 0 ? rounds.map((round) => `R${round.roundNumber}`).join(', ') : 'none'
}

function formatHeroDropSentence(round) {
  const drop = round?.heroDrop
  if (!drop) return ''
  const dropped = drop.droppedWeapon || 'Operator'
  const kept = drop.keptWeapon || 'Sidearm'
  const anchor = drop.dropperArea ? ` · Anchors ${drop.dropperArea}` : ''
  return `${drop.dropperName || 'Unknown player'} (${drop.dropperAgent || 'Unknown agent'}) — Dropped ${dropped}, Kept ${kept}${anchor}`
}

function formatContactProfileLine(rounds, weaponFilter = 'ALL') {
  const opNoun = getExportRoundNoun(rounds, weaponFilter)
  const { avgSec, profile, sampleSize } = getContactProfile(rounds)
  if (avgSec === null) return `— (0 ${pluralize(0, opNoun)})`
  return `${avgSec}s · ${profile} (avg of ${sampleSize} ${pluralize(sampleSize, opNoun)})`
}

function getPhaseBucket(phase) {
  const p = normalized(phase)
  if (p === 'opening' || p === 'early') return 'Opening'
  if (p === 'mid' || p === 'mid-round') return 'Mid'
  if (p === 'late_preplant' || p === 'late-preplant' || p === 'late') return 'Late Pre-Plant'
  if (p === 'post_plant' || p === 'post-plant') return 'Post-Plant'
  return 'Other'
}

const PHASE_ORDER = ['Opening', 'Mid', 'Late Pre-Plant', 'Post-Plant', 'Other']

function getHoldTendencies(rounds) {
  return getHoldAreas(rounds)
    .slice(0, 4)
    .map((hold) => {
      const phases = new Map()
      for (const round of hold.rounds) {
        const phaseName = getPhaseBucket(round?.phase)
        phases.set(phaseName, (phases.get(phaseName) || 0) + 1)
      }
      return {
        ...hold,
        phases: [...phases.entries()].sort(
          ([left], [right]) => PHASE_ORDER.indexOf(left) - PHASE_ORDER.indexOf(right),
        ),
      }
    })
}

function formatHoldSample(hold, rounds, weaponFilter = 'ALL') {
  return `held in ${formatSample(hold.count, rounds.length, getExportRoundNoun(rounds, weaponFilter))}`
}

function buildArsenalSummary(matchData, rounds) {
  return getSniperWeaponBreakdown({ ...matchData, rounds }, { map: 'ALL', side: 'ALL' })
}

function buildEconomyTierSummary(matchData, rounds, mapFilter = 'ALL', sideFilter = 'ALL') {
  const breakdown = getEconomyTierBreakdown(
    { ...matchData, rounds },
    { map: mapFilter, side: sideFilter, weaponFilter: 'ALL', economyTier: 'ALL' },
  )
  const byId = new Map(breakdown.map((row) => [row.economyTier, row]))
  return ECONOMY_DISPLAY_ORDER.map((id) => byId.get(id)).filter(Boolean)
}

function dominantTierSniperLabel(weaponCounts) {
  if (!weaponCounts || typeof weaponCounts !== 'object') return 'None'
  const active = ['operator', 'tour_de_force', 'outlaw', 'marshal']
    .map((id) => ({ id, count: weaponCounts[id] || 0 }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count)
  if (active.length === 0) return 'None'
  return active
    .slice(0, 2)
    .map((entry) => SNIPER_WEAPON_LABELS[entry.id] || entry.id)
    .join(' / ')
}

function formatEscapeSummaryLine(rounds) {
  const { totalWithEscape, items } = getEscapeBreakdown(rounds)
  if (totalWithEscape === 0 || items.length === 0) return null
  return items.map((item) => `${item.label} ${item.count}`).join(' · ')
}

function buildAngleMarkdownLines(angleBreakdown, totalRounds, opNoun) {
  if (totalRounds === 0) {
    return ['No sniper rounds recorded for Angle Aggression in this filter.']
  }
  const rows = [
    '| Angle Type | Frequency | Rounds | Duel Win |',
    '| --- | --- | --- | --- |',
  ]
  angleBreakdown.forEach((item) => {
    const freqText = `${item.pct}%`
    const roundsSample = formatSample(item.count, totalRounds, opNoun)
    const refs = item.rounds.length > 0 ? ` (${formatRoundRefs(item.rounds)})` : ''
    const duelText =
      item.duelTotal > 0
        ? `${item.duelWinPct}% (${formatSample(item.duelWins, item.duelTotal, 'duel')})`
        : '—'
    rows.push(
      `| ${item.label} | ${freqText} | ${escapeMdCell(`${roundsSample}${refs}`)} | ${escapeMdCell(duelText)} |`,
    )
  })
  return rows
}

const TIMING_EXPORT_LABELS = {
  early_0_20: '0–20s (Early)',
  mid_20_40: '20–40s (Mid)',
  late_40_plus: '40s+ Pre-Plant',
  post_plant: 'Post-Plant (Spike down)',
}

const TIMING_PNG_COLORS = {
  early_0_20: '#5EEAD4',
  mid_20_40: '#38BDF8',
  late_40_plus: '#94A3B8',
  post_plant: '#FBBF24',
}

function buildTimingMarkdownLines(timingSummary, opNoun) {
  const timed = timingSummary?.knownTimingRounds || 0
  if (timed === 0) {
    return ['No timed sniper contacts recorded for this filter.']
  }
  const rows = [
    '| Window | Frequency | Top Hold | Duel Win | Rounds |',
    '| --- | --- | --- | --- | --- |',
  ]
  timingSummary.timingBreakdown.forEach((bucket) => {
    const label = TIMING_EXPORT_LABELS[bucket.id] || bucket.label
    const freqText = `${bucket.pct}% (${formatSample(bucket.count, timed, opNoun)})`
    const holdText = bucket.dominantArea || '—'
    const duelText =
      bucket.duelTotal > 0
        ? `${bucket.duelWinPct}% (${formatSample(bucket.duelWins, bucket.duelTotal, 'duel')})`
        : '—'
    const roundsText = bucket.rounds.length > 0 ? formatRoundRefs(bucket.rounds) : '—'
    rows.push(
      `| ${escapeMdCell(label)} | ${escapeMdCell(freqText)} | ${escapeMdCell(holdText)} | ${escapeMdCell(duelText)} | ${escapeMdCell(roundsText)} |`,
    )
  })
  return rows
}

/** Opening duels, weak anchors and per-player counts, each with the rounds behind them. */
function getInsightLines(matchData, rounds, weaponFilter = 'ALL') {
  const scoped = { ...matchData, rounds }
  const openingDuels = getOpeningDuelSummary(scoped)
  const { weakAnchorAreas, heroDropTotal } = getMacroTendencySummary(scoped)
  const escapeLine = formatEscapeSummaryLine(rounds)
  const opNoun = getExportRoundNoun(rounds, weaponFilter)
  const shareLabel = normalized(weaponFilter) === 'operator' ? 'Operator' : 'Sniper'

  return [
    `Opening duels: won ${formatSample(openingDuels.wins, openingDuels.total, 'opening duel')}${
      openingDuels.total > 0 ? ` · ${formatRoundRefs(openingDuels.rounds)}` : ''
    }`,
    ...(escapeLine ? [`Post-shot escape: ${escapeLine}`] : []),
    ...weakAnchorAreas.map(
      (anchor) =>
        `Weak anchor ${anchor.area}: ${formatSample(anchor.count, heroDropTotal, 'Hero-Drop')} · ${formatRoundRefs(anchor.rounds)}`,
    ),
    ...getOperatorSplit(scoped).map(
      (operator) =>
        `${shareLabel} ${operator.name}: ${formatSample(operator.count, operator.total, opNoun)} · ${formatRoundRefs(operator.rounds)}`,
    ),
  ]
}

function getFilteredHeroDrops(rounds, fallbackRounds = []) {
  const source = Array.isArray(rounds) ? rounds : fallbackRounds
  return source
    .filter((round) => round?.heroDrop && typeof round.heroDrop === 'object')
    .sort((left, right) => (left.roundNumber || 0) - (right.roundNumber || 0))
}

function formatCounterPlayExecution(cp) {
  if (!cp || typeof cp !== 'object') return 'Utility deny'
  const isMacro =
    normalized(cp.strategyType) === 'exploit_weak_anchor' ||
    cp.priority === 'macro_exploit'
  if (isMacro) return '[Macro Exploit]'

  const agent = cp.recommendedAgent
  const ability = cp.recommendedAbility
  const status = cp.abilityResolution?.status || cp.abilityStatus
  const roleNeeded = cp.abilityResolution?.roleNeeded || cp.roleNeeded
  const tool = agent && ability ? `${agent} · ${ability}` : null

  if (cp.placementBasis === 'verified_choke') {
    if (tool) {
      return status === 'adapted'
        ? `${tool} (Verified choke · Adapted)`
        : `${tool} (Verified choke)`
    }
    return `${roleNeeded || 'Role required'} (Verified choke)`
  }

  if (tool) {
    return `${tool} (Directional cue)`
  }
  return `${roleNeeded || 'Role required'} (Directional cue)`
}

function getCounterPlayPriorityRank(round) {
  const cp = round?.counterPlay
  const strat = normalized(cp?.strategyType)
  if (cp?.priority === 'macro_exploit' || strat === 'exploit_weak_anchor') return 0
  if (cp?.placementBasis === 'verified_choke') return 1
  return 2
}

function sortCounterPlayGroups(groups) {
  return [...groups].sort((left, right) => {
    const leftRank = getCounterPlayPriorityRank(left.rounds?.[0])
    const rightRank = getCounterPlayPriorityRank(right.rounds?.[0])
    if (leftRank !== rightRank) return leftRank - rightRank
    return (
      right.rounds.length - left.rounds.length ||
      left.callout.localeCompare(right.callout)
    )
  })
}

function resolveCounterCompText(matchData, mapFilter) {
  if (mapFilter && !isWildcard(mapFilter)) {
    const roster = getCounterTeamAgents(matchData, mapFilter)
    return roster.length > 0 ? roster.join(', ') : null
  }
  const raw = matchData?.meta?.counterTeamAgents
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const parts = Object.entries(raw)
    .filter(([, agents]) => Array.isArray(agents) && agents.length > 0)
    .map(([mapName, agents]) => `${mapName}: ${agents.join(', ')}`)
  return parts.length > 0 ? parts.join(' · ') : null
}

function formatPhaseSplit(phases, total) {
  return phases.map(([phase, count]) => `${phase} ${formatSample(count, total, 'round')}`).join(' · ')
}

function formatCalloutSample(group, rounds, weaponFilter = 'ALL') {
  return `${formatSample(group.rounds.length, rounds.length, getExportRoundNoun(rounds, weaponFilter))} · ${formatRoundRefs(group.rounds)}`
}

function escapeMdCell(value) {
  return String(value ?? '—').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

function buildKpiTable(display, rounds) {
  const scoped = sortRounds(rounds)
  const all = formatRoundRefs(scoped)
  const duels = formatRoundRefs(
    scoped.filter((round) => ['kill', 'death', 'trade'].includes(normalized(round.outcome))),
  )
  const deathRounds = scoped.filter((round) => ['death', 'trade'].includes(normalized(round.outcome)))
  const deaths =
    deathRounds
      .map((round) => `R${round.roundNumber} (${isScoutedTeamLoss(round) ? 'lost' : 'won'})`)
      .join(', ') || 'none'
  return [
    '| Metric | Value | Sample | Source rounds |',
    '| --- | --- | --- | --- |',
    `| Buy Rate | ${display.buyRate} | ${display.buyRateSub} | ${all} |`,
    `| Duel Win | ${display.duelWin} | ${display.duelWinSub} | ${duels} |`,
    `| Avg Kills | ${display.avgKills} | ${display.avgKillsSub} | ${all} |`,
    `| ${display.deathLossTitle} | ${display.opDeathLoss} | ${display.opDeathLossSub} | ${deaths} |`,
  ]
}

function buildArsenalMarkdownLines(arsenalRows, totalRounds, opNoun) {
  if (totalRounds === 0) return ['- No sniper rounds matched the active filter.']
  return arsenalRows
    .filter((row) => row.count > 0)
    .map((row) => {
      const impact =
        row.duelsFought > 0
          ? `${row.duelWinPct}% duel win · ${row.totalKills} ${pluralize(row.totalKills, 'kill')}`
          : `${row.totalKills} ${pluralize(row.totalKills, 'kill')} · no duel`
      return `- **${row.label}:** ${row.sharePct}% (${formatSample(row.count, totalRounds, opNoun)}) · ${impact}`
    })
}

function buildEconomyMarkdownLines(econRows, opNoun) {
  return econRows.map((tier) => {
    const [singularNoun, pluralNoun] = ECONOMY_NOUNS[tier.economyTier] || ['round', 'rounds']
    const tierNoun = tier.totalSideRounds === 1 ? singularNoun : pluralNoun
    const dominant = dominantTierSniperLabel(tier.weaponCounts)
    if (tier.totalSideRounds > 0) {
      return `- **${tier.label}:** ${tier.buyRatePct}% (${tier.uniqueRounds} of ${tier.totalSideRounds} ${tierNoun})${
        tier.count > 0 ? ` — ${dominant}` : ''
      }`
    }
    if (tier.count > 0) {
      return `- **${tier.label}:** — (${tier.uniqueRounds} ${pluralize(tier.uniqueRounds, opNoun)}; tier totals unavailable) — ${dominant}`
    }
    return `- **${tier.label}:** — (0 rounds)`
  })
}

function buildHoldLines(holds, rounds, weaponFilter = 'ALL') {
  return holds.map(
    (hold) =>
      `- **${hold.area}:** ${hold.pct}% — ${formatHoldSample(hold, rounds, weaponFilter)} · ${formatRoundRefs(hold.rounds)} · Phase split: ${formatPhaseSplit(hold.phases, hold.count)}`,
  )
}

function buildRoundCounterPlayTable(rounds, sniperMap = {}) {
  const sorted = sortRounds(rounds)
  if (sorted.length === 0) return ['No rounds match the active filters.']
  return [
    '| Round | Sniper | Weapon | Tier | Hold Site | Time | Outcome | Execution | Counter-Play |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...sorted.map((round) => {
      const sniperMeta = sniperMap[round.sniperId]
      const sniperText = sniperMeta
        ? `${sniperMeta.name} (${sniperMeta.agent})`
        : round.sniperId || 'Unknown'
      const weaponText = SNIPER_WEAPON_LABELS[getRoundSniperWeapon(round)] || 'Operator'
      const tierText = ECONOMY_TIER_LABELS[getRoundEconomyTier(round)] || 'Full Buy'
      const siteText = round.targetArea || '—'
      const timeText = formatClock(round.timeSec)
      const outcomeText = `${formatOutcomeLabel(round.outcome)} (${
        isScoutedTeamLoss(round) ? 'Team lost' : 'Team won'
      })`
      const execText = formatCounterPlayExecution(round.counterPlay)
      const calloutText = round.counterPlay?.callout || '—'
      return `| R${round.roundNumber} | ${escapeMdCell(sniperText)} | ${escapeMdCell(
        weaponText,
      )} | ${escapeMdCell(tierText)} | ${escapeMdCell(siteText)} | ${timeText} | ${escapeMdCell(
        outcomeText,
      )} | ${escapeMdCell(execText)} | ${escapeMdCell(calloutText)} |`
    }),
  ]
}

export function buildBriefFilename(matchData, filters, ext) {
  const isSelfScout = normalized(matchData?.meta?.scoutMode) === 'self'
  const team = sanitizeSlug(
    isSelfScout ? matchData?.meta?.teamName || matchData?.meta?.opponentTeam : matchData?.meta?.opponentTeam,
    isSelfScout ? 'team' : 'opponent',
  )
  const mapSlug = sanitizeSlug(filters?.map, 'all-maps')
  const sideSlug = sanitizeSlug(filters?.side, 'all-sides')
  const weaponSlug = !isWildcard(filters?.weaponFilter)
    ? `-${sanitizeSlug(filters.weaponFilter)}`
    : ''
  return `parallax-brief-${team}-${mapSlug}-${sideSlug}${weaponSlug}.${ext}`
}

export function buildFullSeriesFilename(matchData) {
  const isSelfScout = normalized(matchData?.meta?.scoutMode) === 'self'
  const team = sanitizeSlug(
    isSelfScout ? matchData?.meta?.teamName || matchData?.meta?.opponentTeam : matchData?.meta?.opponentTeam,
    isSelfScout ? 'team' : 'opponent',
  )
  return `parallax-brief-${team}-full-series.md`
}

function buildAggregateSideMarkdown(view, { scoutMode = 'opponent' } = {}) {
  const isSelfScout = scoutMode === 'self'
  const opNoun = 'sniper round'
  const opPluralLabel = pluralize(view.kpis.totalOpRounds, opNoun)
  const sideTotal = view.sideStats.sampleSummary?.totalSideRounds || 0
  const display = {
    buyRate: sideTotal > 0 ? `${view.kpis.buyRatePct}%` : '—',
    buyRateSub:
      sideTotal > 0 ? formatSample(view.kpis.opBuyRounds, sideTotal, 'round') : 'unavailable',
    duelWin: view.kpis.duelsFought > 0 ? `${view.kpis.duelWinPct}%` : '—',
    duelWinSub: formatSample(view.kpis.duelWins, view.kpis.duelsFought, 'duel'),
    avgKills: view.kpis.totalOpRounds > 0 ? `${view.kpis.avgKills}` : '—',
    avgKillsSub: `${view.kpis.totalKills} ${pluralize(view.kpis.totalKills, 'kill')} in ${view.kpis.totalOpRounds} ${pluralize(view.kpis.totalOpRounds, 'sniper round')}`,
    opDeathLoss: view.kpis.opDeaths > 0 ? `${view.kpis.opDeathLossPct}%` : '—',
    opDeathLossSub: formatSample(view.kpis.opDeathLosses, view.kpis.opDeaths, 'death'),
  }
  const hd = view.heroDropSummary || {}
  const hdSites = hd.weakAnchorSites || []
  const hdPats = hd.downgradePatterns || []
  const contactLine =
    view.timingSummary.avgContactTimeSec !== null
      ? `${view.timingSummary.avgContactTimeSec}s · ${view.timingSummary.aggressionProfile} (${view.timingSummary.knownTimingRounds} timed ${pluralize(view.timingSummary.knownTimingRounds, 'round')})`
      : '— (0 timed rounds)'
  const compText =
    view.counterTeamAgents?.length > 0
      ? view.counterTeamAgents.join(', ')
      : 'Not available in pre-parsed case study JSON'
  const watchlistTakeaways = view.takeaways.filter((item) => item.isWatchlist)
  const primaryTakeaways = view.takeaways.filter((item) => !item.isWatchlist)

  return [
    `## ${view.mapName} — ${view.sideLabel}`,
    '',
    `- **Countering Comp:** ${compText}`,
    `- **Matching Sniper Rounds:** ${view.kpis.totalOpRounds} ${pluralize(view.kpis.totalOpRounds, 'sniper round')} (${sideTotal} ${view.sideLabel.toLowerCase()} rounds played)`,
    '',
    '### Executive KPIs',
    '',
    '| Metric | Value | Sample |',
    '| --- | --- | --- |',
    `| Buy Rate | ${display.buyRate} | ${display.buyRateSub} |`,
    `| Duel Win | ${display.duelWin} | ${display.duelWinSub} |`,
    `| Avg Kills | ${display.avgKills} | ${display.avgKillsSub} |`,
    `| ${isSelfScout ? 'Death Dependency' : 'Sniper-Death Loss'} | ${display.opDeathLoss} | ${display.opDeathLossSub} |`,
    '',
    `### ${isSelfScout ? 'Self-Scout Action Plan' : 'Coaching Takeaways'}`,
    '',
    ...(primaryTakeaways.length > 0
      ? primaryTakeaways.map((t) => {
          const ci = t.ci95 ? ` · 95% CI ${t.ci95.lowerPct}–${t.ci95.upperPct}%` : ''
          return `- **${t.category} (${t.evidenceLabel}${isSelfScout ? ci : ''}):** ${t.text}`
        })
      : ['- No sniper rounds recorded on this side.']),
    ...(watchlistTakeaways.length > 0
      ? [
          '',
          '### Watchlist — Observed Once (Investigate Further)',
          '',
          ...watchlistTakeaways.map((t) => {
            const ci = t.ci95 ? ` · 95% CI ${t.ci95.lowerPct}–${t.ci95.upperPct}%` : ''
            return `- **${t.category} (${t.evidenceLabel}${isSelfScout ? ci : ''}):** ${t.text}`
          }),
        ]
      : []),
    '',
    '### Sniper Arsenal Breakdown',
    '',
    ...(view.kpis.totalOpRounds > 0
      ? view.weaponBreakdown
          .filter((w) => w.count > 0)
          .map(
            (w) =>
              `- **${w.label}:** ${w.sharePct}% (${w.count} of ${view.kpis.totalOpRounds} ${opPluralLabel}) · ${w.duelWinPct}% duel win · ${w.totalKills} ${pluralize(w.totalKills, 'kill')}`,
          )
      : ['- No sniper rounds recorded on this side.']),
    '',
    '### Economy-Tier Buy Rates',
    '',
    ...view.economyBreakdown.map((tier) => {
      const dom = dominantTierSniperLabel(tier.weaponCounts)
      return tier.totalTierRoundsKnown && tier.totalSideRounds > 0
        ? `- **${tier.label}:** ${tier.buyRatePct}% (${tier.uniqueRounds} of ${tier.totalSideRounds} rounds)${tier.count > 0 ? ` — ${dom}` : ''}`
        : tier.count > 0
          ? `- **${tier.label}:** — (${tier.uniqueRounds} ${pluralize(tier.uniqueRounds, 'sniper round')}; tier totals unavailable) — ${dom}`
          : `- **${tier.label}:** — (0 rounds)`
    }),
    '',
    '### Angle Aggression',
    '',
    ...(view.kpis.totalOpRounds > 0
      ? [
          '| Angle Type | Frequency | Rounds | Duel Win |',
          '| --- | --- | --- | --- |',
          ...view.angleSummary.angleBreakdown.map(
            (a) =>
              `| ${a.label} | ${a.pct}% | ${a.count} of ${view.kpis.totalOpRounds} | ${a.duelTotal > 0 ? `${a.duelWinPct}% (${a.duelWins} of ${a.duelTotal})` : '—'} |`,
          ),
        ]
      : ['No angle aggression rounds recorded on this side.']),
    '',
    '### Contact Timing (0–20s vs 20–40s)',
    '',
    ...(view.timingSummary.knownTimingRounds > 0
      ? [
          '| Window | Frequency | Top Hold | Duel Win |',
          '| --- | --- | --- | --- |',
          ...view.timingSummary.timingBreakdown.map(
            (w) => {
              const topHoldLabel = w.dominantArea
                ? (w.dominantMap ? `${w.dominantArea} (${w.dominantMap})` : w.dominantArea)
                : '—'
              return `| ${w.label} | ${w.pct}% (${w.count} of ${view.timingSummary.knownTimingRounds}) | ${topHoldLabel} | ${w.duelTotal > 0 ? `${w.duelWinPct}% (${w.duelWins} of ${w.duelTotal})` : '—'} |`
            },
          ),
        ]
      : ['No timed sniper contacts recorded on this side.']),
    '',
    `### Top Hold Positions (from ${view.kpis.totalOpRounds} ${pluralize(view.kpis.totalOpRounds, 'sniper round')})`,
    '',
    `- **Average contact:** ${contactLine}`,
    ...(view.holdAreas.length > 0
      ? view.holdAreas.map(
          (h) => {
            const areaLabel = h.map ? `${h.area} (${h.map})` : h.area
            return `- **${areaLabel}:** ${formatHoldPercentage(h.pct, h.count)} (${h.count} of ${view.kpis.totalOpRounds} ${opPluralLabel})`
          },
        )
      : ['- No sniper hold zones recorded on this side.']),
    '',
    `### ${isSelfScout ? 'Exposed Anchor Risk' : 'Hero-Drop Vulnerability'} (${hd.totalHeroDrops || 0} of ${view.kpis.totalOpRounds})`,
    '',
    ...(hd.totalHeroDrops > 0
      ? [
          `- **Weak Anchor:** ${hdSites.map((s) => `${s.map ? `${s.area} (${s.map})` : s.area} (${s.count})`).join(', ')}`,
          ...(hdPats.length > 0
            ? hdPats.map(
                (p) =>
                  `- **Downgrade Pattern:** ${p.dropperAgent} · Dropped ${p.droppedWeapon} → Kept ${p.keptWeapon} (${p.count}x)`,
              )
            : []),
        ]
      : ['No Hero-Drop weapon handoffs recorded on this side.']),
    '',
    `### ${isSelfScout ? 'Opponent Counter-Risk' : 'Counter-Play Calls'} (${view.topCounterPlayCalls.length})`,
    '',
    ...(view.topCounterPlayCalls.length > 0
      ? view.topCounterPlayCalls.map(
          (cp) =>
            `- **${formatCounterPlayExecution(cp)} · ${cp.count} of ${view.kpis.totalOpRounds} ${opPluralLabel}:** ${cp.callout}`,
        )
      : ['No counter-play calls recorded on this side.']),
    '',
  ]
}

export function buildFullSeriesMarkdown(matchData) {
  const scoutMode = normalized(matchData?.meta?.scoutMode) === 'self' ? 'self' : 'opponent'
  const isSelfScout = scoutMode === 'self'
  if (isAggregateCaseStudyData(matchData)) {
    const mapNames = Array.isArray(matchData?.mapsIncluded) && matchData.mapsIncluded.length > 0
      ? matchData.mapsIncluded
      : [matchData?.mapName || 'Pearl']
    const mapViews = mapNames.map((mapName) => ({
      attack: buildAggregateBoardView(matchData, 'attack', mapName),
      defense: buildAggregateBoardView(matchData, 'defense', mapName),
    }))
    const team = matchData?.teamName || matchData?.meta?.opponentTeam || 'MIBR'
    const vs = matchData?.opponentName ? ` (vs ${matchData.opponentName})` : ''
    const totalMapRounds = mapViews.reduce(
      (total, views) => total + (views.attack?.kpis?.totalOpRounds || 0) + (views.defense?.kpis?.totalOpRounds || 0),
      0,
    )
    const matchCount = Number.isInteger(matchData?.matchCount) && matchData.matchCount > 0
      ? matchData.matchCount
      : Number.isInteger(matchData?.meta?.matchCount) && matchData.meta.matchCount > 0
        ? matchData.meta.matchCount
        : 1
    const seriesCount = Number.isInteger(matchData?.seriesCount) && matchData.seriesCount > 0
      ? matchData.seriesCount
      : Number.isInteger(matchData?.meta?.seriesCount) && matchData.meta.seriesCount > 0
        ? matchData.meta.seriesCount
        : null
    const aggregateBreadth = formatAggregateBreadth(
      matchCount,
      seriesCount,
      matchData?.aggregateBreadth,
    )

    return [
      isSelfScout
        ? `# Self-Scout Report — ${team}`
        : `# PARALLAX — VCT AGGREGATE CASE STUDY (${team}${vs})`,
      '',
      `- **Source:** VCT GRID Aggregate Case Study (zero raw telemetry redistributed)`,
      `- **Tournament:** ${matchData?.tournament || 'VCT Americas (GRID Match)'}`,
      `- **Match breadth:** ${aggregateBreadth}`,
      `- **Maps:** ${mapNames.join(', ')} (Attack & Defense aggregates)`,
      `- **Total Map Sniper Rounds:** ${totalMapRounds}`,
      `- **Data Mode:** Aggregate Case Study (GRID-compliant; raw event feeds & round logs excluded)`,
      '',
      `> **Methodology:** ${matchData?.positionProvenanceSummary?.summaryText || 'Aggregate first-contact VCT scouting summary.'}`,
      '',
      ...mapViews.flatMap((views) => [
        ...(views.defense ? buildAggregateSideMarkdown(views.defense, { scoutMode }) : []),
        ...(views.attack ? buildAggregateSideMarkdown(views.attack, { scoutMode }) : []),
      ]),
      '---',
      '*Generated locally by Parallax · Match data provided by GRID · Not endorsed by Riot Games.*',
    ].join('\n')
  }

  const allRounds = Array.isArray(matchData?.rounds) ? matchData.rounds : []
  const metaMaps = Array.isArray(matchData?.meta?.maps) ? matchData.meta.maps : []
  const mapNames = []
  const seenMaps = new Set()

  ;[...metaMaps, ...allRounds.map((round) => round?.map)].forEach((name) => {
    if (typeof name !== 'string' || !name.trim()) return
    const key = normalized(name)
    if (seenMaps.has(key)) return
    seenMaps.add(key)
    mapNames.push(name.trim())
  })

  const sniperMap = Object.fromEntries(
    (Array.isArray(matchData?.snipers) ? matchData.snipers : [])
      .filter((sniper) => sniper?.playerId)
      .map((sniper) => [sniper.playerId, sniper]),
  )

  const matchCount = getMatchCount(matchData)
  const isSynthetic = Boolean(matchData?.meta?.isSynthetic)
  const sourceLabel = isSynthetic ? 'Sample Match' : 'GRID VCT Data'

  const sections = []
  const populatedMaps = new Set()
  let totalSeriesRounds = 0

  for (const mapName of mapNames) {
    for (const side of ['attack', 'defense']) {
      const sectionRounds = allRounds
        .filter(
          (round) => normalized(round?.map) === normalized(mapName) && normalized(round?.side) === side,
        )
        .sort((left, right) => (left.roundNumber || 0) - (right.roundNumber || 0))
      if (sectionRounds.length === 0) continue

      populatedMaps.add(mapName)
      totalSeriesRounds += sectionRounds.length

      const sideLabel = side === 'attack' ? 'Attack' : 'Defense'
      const sectionKpis = getPage3Kpis(matchData, { map: mapName, side })
      const display = resolveDisplayKpis(sectionKpis, sectionRounds, 'ALL', scoutMode)
      const arsenalRows = buildArsenalSummary(matchData, sectionRounds)
      const econRows = buildEconomyTierSummary(matchData, sectionRounds, mapName, side)
      const timingSummary = getTimingSummary({ ...matchData, rounds: sectionRounds })
      const holdTendencies = getHoldTendencies(sectionRounds)
      const drops = getFilteredHeroDrops(sectionRounds)
      const counterPlayPlan = sortCounterPlayGroups(getCounterPlayGroups(sectionRounds))
      const mapCounterComp = getCounterTeamAgents(matchData, mapName)
      const opNoun = display.opNoun

      sections.push(
        `## ${mapName} — ${sideLabel}`,
        '',
        `- **Weapon Filter:** All Snipers`,
        `- **Matching Sniper Rounds:** ${sectionRounds.length} ${pluralize(sectionRounds.length, opNoun)}`,
        ...(mapCounterComp.length > 0
          ? [`- **Countering Comp:** ${mapCounterComp.join(', ')}`]
          : []),
        '',
        '### Executive KPIs',
        '',
        ...buildKpiTable(display, sectionRounds),
        '',
        '### Sniper Arsenal Breakdown',
        '',
        ...buildArsenalMarkdownLines(arsenalRows, sectionRounds.length, opNoun),
        '',
        '### Economy-Tier Buy Rates',
        '',
        ...buildEconomyMarkdownLines(econRows, opNoun),
        '',
        '### Contact Timing (0–20s vs 20–40s)',
        '',
        ...buildTimingMarkdownLines(timingSummary, opNoun),
        '',
        `### Top Hold Positions (from ${sectionRounds.length} ${pluralize(sectionRounds.length, opNoun)})`,
        '',
        `- **Average contact:** ${formatContactProfileLine(sectionRounds, 'ALL')}`,
        ...buildHoldLines(holdTendencies, sectionRounds, 'ALL'),
        ...getInsightLines(matchData, sectionRounds, 'ALL').map((line) => `- ${line}`),
      )

      sections.push(
        '',
        `### ${isSelfScout ? 'Exposed Anchor Risk' : 'Hero-Drop Vulnerability'} (${formatSample(drops.length, sectionRounds.length, opNoun)})`,
        '',
      )
      if (drops.length === 0) {
        sections.push('No Hero-Drop events recorded on this side.', '')
      } else {
        drops.forEach((round) => {
          sections.push(`- R${round.roundNumber} · ${formatHeroDropSentence(round)}`)
        })
        sections.push('')
      }

      sections.push(
        `### ${isSelfScout ? 'Opponent Counter-Risk' : 'Counter-Play Gameplan'} (${counterPlayPlan.length} unique callouts)`,
        '',
      )
      if (counterPlayPlan.length === 0) {
        sections.push('No counter-play callouts recorded on this side.', '')
      } else {
        counterPlayPlan.forEach((item) => {
          const execLabel = formatCounterPlayExecution(item.rounds?.[0]?.counterPlay)
          sections.push(
            `- **${execLabel} · ${formatCalloutSample(item, sectionRounds, 'ALL')}:** ${item.callout}`,
          )
        })
        sections.push('')
      }

      sections.push(
        `### ${isSelfScout ? 'Round-by-Round Opponent Counter-Risk' : 'Round-by-Round Counter-Play'}`,
        '',
        ...buildRoundCounterPlayTable(sectionRounds, sniperMap),
        '',
      )
    }
  }

  const allProvenance = buildPositionProvenance(allRounds)
  const isSyntheticSelfDemo = Boolean(matchData?.meta?.isSyntheticSelfDemo)
  const teamName = matchData?.meta?.teamName || matchData?.meta?.opponentTeam || 'Unknown Team'
  const lines = [
    isSyntheticSelfDemo
      ? `# [SYNTHETIC SELF-SCOUT DEMO] Self-Scout Report — ${teamName}`
      : isSelfScout
        ? `# Self-Scout Report — ${teamName}`
        : '# PARALLAX — FULL SERIES COACH BRIEF',
  ]
  if (isSyntheticSelfDemo) {
    lines.push(
      '> **[SYNTHETIC DEMO · SELF-SCOUT]** Synthetic 2-match demonstration of the Cloud9 self-scouting workflow — not real VCT match telemetry.',
    )
  } else if (isSynthetic) {
    lines.push('> **[SAMPLE MATCH]** Generated from synthetic match telemetry.')
  }
  lines.push(
    '',
    `- **${isSelfScout ? 'Team' : 'Opponent'}:** ${teamName}`,
    ...(isSelfScout && matchData?.meta?.opposingTeam
      ? [`- **Opponent:** ${matchData.meta.opposingTeam}`]
      : []),
    `- **Data Source:** ${
      isSyntheticSelfDemo ? 'Synthetic Demo · Self-Scout' : sourceLabel
    }${matchData?.meta?.matchLabel ? ` · ${matchData.meta.matchLabel}` : ''}`,
    `- **Scope:** ${matchCount > 1 ? `${matchCount}-Match Series` : 'Full Series'} · All Snipers`,
    `- **Maps Covered:** ${populatedMaps.size > 0 ? [...populatedMaps].join(', ') : 'None'}`,
    `- **Total Sniper Rounds:** ${totalSeriesRounds}`,
    '',
    `> **Methodology:** ${allProvenance.summaryText} Verified \`Post-Plant\` tags require an observed spike-plant event prior to combat contact.`,
    '',
  )

  if (sections.length === 0) {
    lines.push('No sniper rounds recorded in this series.', '')
  } else {
    lines.push(...sections)
  }

  lines.push(
    '---',
    '*Generated locally by Parallax · Match data provided by GRID · Not endorsed by Riot Games.*',
  )
  return lines.join('\n')
}

export function buildMarkdownBrief(params) {
  const {
    matchData,
    filters,
    kpis,
    filteredRounds,
    heroDropRounds: providedHeroDropRounds = [],
    sniperMap = {},
  } = params
  const scoutMode = normalized(params?.scoutMode || matchData?.meta?.scoutMode) === 'self'
    ? 'self'
    : 'opponent'
  const isSelfScout = scoutMode === 'self'
  const teamName = matchData?.meta?.teamName || matchData?.teamName || matchData?.meta?.opponentTeam || 'Unknown Team'

  if (isAggregateCaseStudyData(matchData)) {
    const requestedSide =
      filters?.side && !isWildcard(filters.side) ? filters.side : 'defense'
    const requestedMap = filters?.map && !isWildcard(filters.map) ? filters.map : null
    const view = buildAggregateBoardView(matchData, requestedSide, requestedMap)
    if (!view) return ''
    const vsSuffix = view.opponentName ? ` (vs ${view.opponentName})` : ''
    return [
      isSelfScout
        ? `# Self-Scout Report — ${teamName}`
        : `# ${view.teamName}${vsSuffix} — ${view.mapName} · ${view.sideLabel}`,
      '> **[VCT AGGREGATE CASE STUDY]** Strictly aggregate stats from VCT Americas GRID telemetry (raw event streams excluded per GRID data license).',
      '',
      `- **Source:** VCT GRID Aggregate Case Study (zero raw telemetry redistributed)`,
      `- **Match breadth:** ${view.aggregateBreadth}`,
      `- **Tournament:** ${view.tournament}`,
      `- **Provenance:** ${view.positionProvenance?.summaryText || ''}`,
      '',
      ...buildAggregateSideMarkdown(view, { scoutMode }),
      '---',
      '*Generated locally by Parallax · Match data provided by GRID · Not endorsed by Riot Games.*',
    ].join('\n')
  }

  const rounds = Array.isArray(filteredRounds) ? filteredRounds : []
  const drops = Array.isArray(filteredRounds)
    ? getFilteredHeroDrops(rounds)
    : getFilteredHeroDrops(null, providedHeroDropRounds)
  const weaponFilter = filters?.weaponFilter || 'ALL'
  const economyTierFilter = filters?.economyTier || 'ALL'
  const holdTendencies = getHoldTendencies(rounds)
  const counterPlayPlan = sortCounterPlayGroups(getCounterPlayGroups(rounds))
  const counterCompText = resolveCounterCompText(matchData, filters?.map)
  const opNoun = getExportRoundNoun(rounds, weaponFilter)
  const opponent = isSelfScout ? teamName : matchData?.meta?.opponentTeam || 'Unknown Opponent'
  const matchCount = getMatchCount(matchData)
  const isSynthetic = Boolean(matchData?.meta?.isSynthetic)
  const mapLabel = !isWildcard(filters?.map) ? filters.map : 'All Maps'
  const sideLabel =
    filters?.side && !isWildcard(filters.side)
      ? `${filters.side.charAt(0).toUpperCase()}${filters.side.slice(1)}`
      : 'Both Sides'
  const weaponFilterLabel = formatWeaponFilterLabel(weaponFilter)
  const economyTierLabel = formatEconomyTierFilterLabel(economyTierFilter)
  const phaseLabel = !isWildcard(filters?.phase) ? formatPhaseLabel(filters.phase) : 'All Phases'
  const buyTypeLabel = !isWildcard(filters?.economy)
    ? normalized(filters.economy) === 'hero-drop'
      ? 'Hero-Drop'
      : 'Standard Buy'
    : 'All Buy Types'
  const sniperLabel =
    filters?.sniperId && !isWildcard(filters.sniperId)
      ? sniperMap[filters.sniperId]?.name || filters.sniperId
      : 'All Players'

  const display = resolveDisplayKpis(kpis, rounds, weaponFilter, scoutMode)
  const sourceLabel = isSynthetic ? 'Sample Match' : 'GRID VCT Data'
  const arsenalRows = buildArsenalSummary(matchData, rounds)
  const econRows = buildEconomyTierSummary(
    matchData,
    rounds,
    filters?.map || 'ALL',
    filters?.side || 'ALL',
  )
  const { angleBreakdown } = getAngleSummary({ ...matchData, rounds })
  const timingSummary = getTimingSummary({ ...matchData, rounds })
  const provenance = buildPositionProvenance(rounds)

  const takeaways = generateTakeaways({
    matchData,
    filters,
    filteredRounds: rounds,
    kpis,
    opNoun,
    scoutMode,
  })
  const primaryTakeaways = takeaways.filter((item) => !item.isWatchlist)
  const watchlistTakeaways = takeaways.filter((item) => item.isWatchlist)
  const escapeSummaryLine = formatEscapeSummaryLine(rounds)
  const seriesHeadingTag = matchCount > 1 ? ` · ${matchCount}-Match Series` : ''
  const isSyntheticSelfDemo = Boolean(matchData?.meta?.isSyntheticSelfDemo)

  const lines = [
    isSyntheticSelfDemo
      ? `# [SYNTHETIC SELF-SCOUT DEMO] ${teamName}${seriesHeadingTag} — ${mapLabel} · ${sideLabel}`
      : isSelfScout
        ? `# Self-Scout Report — ${teamName}`
        : `# ${opponent}${seriesHeadingTag} — ${mapLabel} · ${sideLabel}`,
  ]
  if (isSyntheticSelfDemo) {
    lines.push(
      '> **[SYNTHETIC DEMO · SELF-SCOUT]** Synthetic 2-match demonstration of the Cloud9 self-scouting workflow — not real VCT match telemetry.',
    )
  } else if (isSynthetic) {
    lines.push('> **[SAMPLE MATCH]** Generated from synthetic match telemetry.')
  }
  lines.push(
    '',
    '## Scope',
    `- **Data Source:** ${
      isSyntheticSelfDemo ? 'Synthetic Demo · Self-Scout' : sourceLabel
    }${matchData?.meta?.matchLabel ? ` · ${matchData.meta.matchLabel}` : ''}${matchCount > 1 ? ` (${matchCount}-Match Series)` : ''}`,
    `- **Map / Side:** ${mapLabel} · ${sideLabel}`,
    `- **Countering Comp:** ${counterCompText || 'Not available in imported JSON'}`,
    `- **Weapon Filter:** ${weaponFilterLabel}`,
    `- **Economy Tier:** ${economyTierLabel}`,
    `- **Active Filters:** ${sniperLabel} · ${phaseLabel} · ${buyTypeLabel}`,
    `- **Matching Rounds:** ${rounds.length} ${pluralize(rounds.length, opNoun)}`,
    '',
    `> **Methodology:** ${provenance.summaryText} Verified \`Post-Plant\` tags require an observed spike-plant event prior to combat contact.`,
    '',
    '## Executive KPIs',
    '',
    ...buildKpiTable(display, rounds),
    '',
    `## ${isSelfScout ? 'Self-Scout Action Plan' : 'Key Takeaways'}`,
    '',
    ...(primaryTakeaways.length > 0
      ? primaryTakeaways.map((item) => {
          const refs = item.rounds?.length > 0 ? ` (${formatRoundRefs(item.rounds)})` : ''
          const ci = item.ci95 ? ` · 95% CI ${item.ci95.lowerPct}–${item.ci95.upperPct}%` : ''
          return `- **${item.category} (${item.evidenceLabel}${isSelfScout ? ci : ''}):** ${item.text}${refs}`
        })
      : rounds.length === 0
        ? ['- No sniper rounds match the current filters.']
        : ['- No established or emerging patterns yet — see watchlist notes below.']),
    ...(watchlistTakeaways.length > 0
      ? [
          '',
          isSelfScout
            ? '### Observed once — investigate further'
            : '### Watchlist — Observed Once (Investigate Further)',
          '',
          ...watchlistTakeaways.map((item) => {
            const refs = item.rounds?.length > 0 ? ` (${formatRoundRefs(item.rounds)})` : ''
            const ci = item.ci95 ? ` · 95% CI ${item.ci95.lowerPct}–${item.ci95.upperPct}%` : ''
            return `- **${item.category} (${item.evidenceLabel}${isSelfScout ? ci : ''}):** ${item.text}${refs}`
          }),
        ]
      : []),
    '',
    '## Sniper Arsenal Breakdown',
    '',
    ...buildArsenalMarkdownLines(arsenalRows, rounds.length, opNoun),
    '',
    '## Economy-Tier Buy Rates',
    '',
    ...buildEconomyMarkdownLines(econRows, opNoun),
    '',
    '### Angle Aggression',
    '',
    ...buildAngleMarkdownLines(angleBreakdown, rounds.length, opNoun),
    '',
    '### Contact Timing (0–20s vs 20–40s)',
    '',
    ...buildTimingMarkdownLines(timingSummary, opNoun),
    '',
    `## Top Hold Positions (from ${rounds.length} ${pluralize(rounds.length, opNoun)})`,
    '',
    `- **Average contact:** ${formatContactProfileLine(rounds, weaponFilter)}`,
    ...(escapeSummaryLine ? [`- **Post-shot escape:** ${escapeSummaryLine}`] : []),
  )

  if (holdTendencies.length === 0) {
    lines.push('- No sniper hold positions match the current filters.')
  } else {
    lines.push(...buildHoldLines(holdTendencies, rounds, weaponFilter))
    lines.push(...getInsightLines(matchData, rounds, weaponFilter).map((line) => `- ${line}`))
  }
  lines.push(
    '',
    `## ${isSelfScout ? 'Exposed Anchor Risk' : 'Hero-Drop Vulnerability & Weak Anchor Callout'} (${formatSample(drops.length, rounds.length, opNoun)})`,
    '',
  )

  if (drops.length === 0) {
    lines.push('No Hero-Drop events match the current filters.', '')
  } else {
    drops.forEach((round) => {
      lines.push(`- **R${round.roundNumber}:** ${formatHeroDropSentence(round)}`)
    })
    lines.push('')
  }

  lines.push(
    `## ${isSelfScout ? 'Opponent Counter-Risk' : 'Counter-Play Gameplan'} (${counterPlayPlan.length} unique callouts)`,
    '',
  )
  if (counterPlayPlan.length === 0) {
    lines.push('No counter-play callouts match the current filters.', '')
  } else {
    counterPlayPlan.forEach((item) => {
      const execLabel = formatCounterPlayExecution(item.rounds?.[0]?.counterPlay)
      lines.push(
        `- **${execLabel} · ${formatCalloutSample(item, rounds, weaponFilter)}:** ${item.callout}`,
      )
    })
    lines.push('')
  }

  lines.push('## Round-by-Round Counter-Play', '', ...buildRoundCounterPlayTable(rounds, sniperMap), '')

  lines.push(
    '---',
    '*Generated locally by Parallax · Match data provided by GRID · Not endorsed by Riot Games.*',
  )
  return lines.join('\n')
}

export async function copyMarkdownBrief(params) {
  const md = buildMarkdownBrief(params)
  if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
    throw new Error('Clipboard API is unavailable in this browser.')
  }
  await navigator.clipboard.writeText(md)
  return md
}

export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.setTimeout(() => URL.revokeObjectURL(url), 100)
}

export function downloadMarkdownBrief(params) {
  const md = buildMarkdownBrief(params)
  const filename = buildBriefFilename(params.matchData, params.filters, 'md')
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
  triggerBlobDownload(blob, filename)
  return filename
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function wrapCanvasLines(ctx, text, maxWidth) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean)
  if (words.length === 0) return ['—']

  const lines = []
  let line = ''
  for (const word of words) {
    if (ctx.measureText(word).width > maxWidth) {
      if (line) lines.push(line)
      line = ''
      let fragment = ''
      for (const character of word) {
        if (fragment && ctx.measureText(`${fragment}${character}`).width > maxWidth) {
          lines.push(fragment)
          fragment = character
        } else {
          fragment += character
        }
      }
      line = fragment
      continue
    }

    const candidate = line ? `${line} ${word}` : word
    if (line && ctx.measureText(candidate).width > maxWidth) {
      lines.push(line)
      line = word
    } else {
      line = candidate
    }
  }
  if (line) lines.push(line)
  return lines.length > 0 ? lines : ['—']
}

function assetSlug(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

function loadLocalImage(url) {
  if (!url || typeof Image === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = url
  })
}

function drawBrandWave(ctx, x, y, scale = 0.92) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  ctx.lineWidth = 2
  ctx.lineCap = 'round'

  ctx.strokeStyle = '#FFFFFF'
  ctx.beginPath()
  ctx.moveTo(1.5, 4.5)
  ctx.bezierCurveTo(4.5, 1.5, 7.5, 1.5, 10.5, 4.5)
  ctx.bezierCurveTo(13.5, 7.5, 16.5, 7.5, 19.5, 4.5)
  ctx.bezierCurveTo(20.6, 3.4, 21.6, 2.8, 22.5, 2.6)
  ctx.stroke()

  ctx.strokeStyle = '#6BF0CC'
  ctx.beginPath()
  ctx.moveTo(1.5, 10.5)
  ctx.bezierCurveTo(4.5, 7.5, 7.5, 7.5, 10.5, 10.5)
  ctx.bezierCurveTo(13.5, 13.5, 16.5, 13.5, 19.5, 10.5)
  ctx.bezierCurveTo(20.6, 9.4, 21.6, 8.8, 22.5, 8.6)
  ctx.stroke()
  ctx.restore()
}

function drawHairline(ctx, x1, y1, x2, y2, color = 'rgba(255, 255, 255, 0.08)') {
  ctx.strokeStyle = color
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2, y2)
  ctx.stroke()
}

function drawCircularPortrait(ctx, image, x, y, size, agent) {
  ctx.save()
  ctx.beginPath()
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2)
  ctx.clip()
  ctx.fillStyle = '#0F253A'
  ctx.fillRect(x, y, size, size)
  if (image) {
    const zoom = 1.12
    const srcSize = Math.min(image.width, image.height) / zoom
    const sx = (image.width - srcSize) / 2
    const sy = Math.max(0, Math.min(image.height - srcSize, image.height * 0.04))
    ctx.drawImage(image, sx, sy, srcSize, srcSize, x, y, size, size)
  } else {
    const initials =
      String(agent || '?')
        .replace(/[^a-z]/gi, '')
        .slice(0, 2)
        .toUpperCase() || '?'
    ctx.fillStyle = '#D3E4F8'
    ctx.font = `700 12px ${UI_FONT_FAMILY}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(initials, x + size / 2, y + size / 2)
    ctx.textAlign = 'start'
    ctx.textBaseline = 'alphabetic'
  }
  ctx.restore()

  ctx.beginPath()
  ctx.arc(x + size / 2, y + size / 2, size / 2 - 0.5, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)'
  ctx.lineWidth = 1.4
  ctx.stroke()
}

function drawWeaponAsset(ctx, image, boxX, boxY, boxW, boxH, fallback, { flipX = true } = {}) {
  if (image && image.width > 0 && image.height > 0) {
    const scale = Math.min(boxW / image.width, boxH / image.height)
    const drawW = image.width * scale
    const drawH = image.height * scale
    const drawX = boxX + (boxW - drawW) / 2
    const drawY = boxY + (boxH - drawH) / 2

    ctx.save()
    ctx.globalAlpha = 0.94
    if (flipX) {
      ctx.translate(drawX + drawW / 2, drawY + drawH / 2)
      ctx.scale(-1, 1)
      ctx.drawImage(image, -drawW / 2, -drawH / 2, drawW, drawH)
    } else {
      ctx.drawImage(image, drawX, drawY, drawW, drawH)
    }
    ctx.restore()
  } else {
    ctx.fillStyle = '#9FB2C5'
    ctx.font = `600 9px ${UI_FONT_FAMILY}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(
      String(fallback || '?').slice(0, 8).toUpperCase(),
      boxX + boxW / 2,
      boxY + boxH / 2,
    )
    ctx.textAlign = 'start'
    ctx.textBaseline = 'alphabetic'
  }
}

function drawWrappedText(ctx, lines, x, y, lineHeight, color, font) {
  ctx.fillStyle = color
  ctx.font = font
  lines.forEach((line, index) => ctx.fillText(line, x, y + index * lineHeight))
  return y + lines.length * lineHeight
}

function isLargerWeapon(name) {
  return [
    'operator',
    'marshal',
    'outlaw',
    'spectre',
    'stinger',
    'bucky',
    'judge',
    'ares',
  ].includes(normalized(name))
}

function getClippedSingleLine(ctx, text, maxWidth) {
  const str = String(text || '')
  if (ctx.measureText(str).width <= maxWidth) return str
  let trimmed = str
  while (trimmed.length > 0 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1)
  }
  return trimmed.length > 0 ? `${trimmed}…` : '—'
}

async function renderAggregatePngBriefBlob(matchData, filters) {
  const requestedSide =
    filters?.side && !isWildcard(filters.side) ? filters.side : 'defense'
  const requestedMap = filters?.map && !isWildcard(filters.map) ? filters.map : null
  const view = buildAggregateBoardView(matchData, requestedSide, requestedMap)
  if (!view) throw new Error('Unable to build aggregate brief view.')
  const roundsCount = view?.kpis?.totalOpRounds || 0
  const sideTotal = view?.sideStats?.sampleSummary?.totalSideRounds || 0
  const opNoun = 'sniper round'
  const opPluralLabel = pluralize(roundsCount, opNoun)
  const opCountUpper = opPluralLabel.toUpperCase()
  const syntheticDropRounds = []
  if (view?.heroDropSummary?.totalHeroDrops > 0) {
    const pat = view.heroDropSummary.downgradePatterns?.[0] || {}
    const site = view.heroDropSummary.weakAnchorSites?.[0] || {}
    syntheticDropRounds.push({
      roundNumber: 'Agg',
      heroDrop: {
        dropperName: `${view.heroDropSummary.totalHeroDrops}x`,
        dropperAgent: pat.dropperAgent || 'KAY/O',
        droppedWeapon: pat.droppedWeapon || 'Operator',
        keptWeapon: pat.keptWeapon || 'Stinger',
        dropperArea: site.area || 'Weak Site',
      },
    })
  }
  const pseudoRounds = []
  for (let i = 0; i < roundsCount; i += 1) {
    pseudoRounds.push({ roundNumber: i + 1 })
  }
  const W = 1600
  const minH = 900
  const scale = 2
  const padding = 64
  const contentWidth = W - padding * 2
  const columnGap = 56
  const columnWidth = (contentWidth - columnGap) / 2
  const leftX = padding
  const rightX = leftX + columnWidth + columnGap

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready
  }

  const dropAssets = await Promise.all(
    syntheticDropRounds.map(async (item) => {
      const d = item.heroDrop
      const [portrait, droppedImage, keptImage] = await Promise.all([
        loadLocalImage(valorantAgents[d.dropperAgent] || `/assets/agents/${assetSlug(d.dropperAgent)}.png`),
        loadLocalImage(valorantWeapons[d.droppedWeapon] || `/assets/weapons/${assetSlug(d.droppedWeapon)}.png`),
        loadLocalImage(valorantWeapons[d.keptWeapon] || `/assets/weapons/${assetSlug(d.keptWeapon)}.png`),
      ])
      return { portrait, droppedImage, keptImage }
    }),
  )

  const canvas = document.createElement('canvas')
  canvas.width = W * scale
  canvas.height = minH * scale
  let ctx = canvas.getContext('2d')

  const headlineFont = `800 38px ${UI_FONT_FAMILY}`
  const scopeFont = `500 13.5px ${UI_FONT_FAMILY}`
  const holdLabelFont = `700 15px ${UI_FONT_FAMILY}`
  const holdMetaFont = `500 13px ${UI_FONT_FAMILY}`
  const calloutFont = `500 14px ${UI_FONT_FAMILY}`
  const calloutMetaFont = `600 11px ${UI_FONT_FAMILY}`

  const vsText = view?.opponentName ? ` (vs ${view.opponentName})` : ''
  const headline = `${view?.teamName || 'MIBR'}${vsText} · ${view?.mapName || 'Pearl'} · ${view?.sideLabel || 'Defense'}`
  const compText =
    view?.counterTeamAgents?.length > 0
      ? ` · Countering Comp: ${view.counterTeamAgents.join(', ')}`
      : ''
  const scopeText = `Scope: ${view?.aggregateBreadth || 'Single-match aggregate (n = 1 match)'} · ${view?.tournament || 'VCT Americas (GRID Match)'} · VCT GRID Aggregate Case Study · All Snipers · ${roundsCount} ${pluralize(
    roundsCount,
    opNoun,
  )} (${sideTotal} played)${compText}`

  ctx.font = headlineFont
  const headlineLines = wrapCanvasLines(ctx, headline, contentWidth)
  ctx.font = scopeFont
  const scopeLines = wrapCanvasLines(ctx, scopeText, contentWidth)

  const holdBarOffsetY = 8
  const holdBarHeight = 6
  const holdBarToPhaseGap = 24
  const holdPhaseLineHeight = 18
  const holdRowBottomPad = 16

  const holdRows = (view?.holdAreas || []).map((hold) => {
    const areaDisplay = hold.map ? `${hold.area} · ${hold.map}` : hold.area
    ctx.font = holdLabelFont
    const areaLines = wrapCanvasLines(ctx, areaDisplay, columnWidth - 84)
    ctx.font = holdMetaFont
    const metaText = `${hold.count} of ${roundsCount} ${opPluralLabel} · Aggregate first-contact zone`
    const phaseLines = wrapCanvasLines(ctx, metaText, columnWidth)
    const areaHeight = areaLines.length * 20
    return {
      ...hold,
      areaLines,
      phaseLines,
      areaHeight,
      height:
        areaHeight +
        holdBarOffsetY +
        holdBarHeight +
        holdBarToPhaseGap +
        phaseLines.length * holdPhaseLineHeight +
        holdRowBottomPad,
    }
  })

  const rawInsights = [
    `Opening duels: won ${view?.openingDuels?.wins || 0} of ${view?.openingDuels?.total || 0} opening duels`,
    ...(view?.heroDropSummary?.totalHeroDrops > 0
      ? [`Hero-Drop: ${view.heroDropSummary.summaryText}`]
      : []),
    ...(view?.operatorSplit || []).map(
      (s) => `Sniper ${s.name} (${s.agent}): ${s.count} of ${s.total} ${pluralize(s.total, 'round')}`,
    ),
  ]
  ctx.font = holdMetaFont
  const insightLines =
    holdRows.length === 0 ? [] : rawInsights.flatMap((line) => wrapCanvasLines(ctx, line, columnWidth))
  const insightHeight = insightLines.length * holdPhaseLineHeight + 16
  const holdBodyHeight =
    holdRows.length === 0 ? 56 : holdRows.reduce((t, r) => t + r.height, 0) + insightHeight

  const calloutRows = (view?.topCounterPlayCalls || []).map((cp, idx) => {
    const priorityRank = cp.priority === 'macro_exploit' ? 0 : cp.priority === 'verified_choke' ? 1 : 2
    const isSpotlight = idx === 0 && priorityRank <= 1
    const execTag = formatCounterPlayExecution(cp).toUpperCase()
    const meta = `${execTag} · ${formatSample(cp.count, roundsCount, opNoun).toUpperCase()}`
    ctx.font = calloutMetaFont
    const metaLines = wrapCanvasLines(ctx, meta, columnWidth - 28)
    ctx.font = calloutFont
    const textLines = wrapCanvasLines(ctx, cp.callout, columnWidth - 28)
    return {
      ...cp,
      priorityRank,
      isSpotlight,
      metaLines,
      textLines,
      height: metaLines.length * 16 + textLines.length * 20 + (isSpotlight ? 24 : 18),
    }
  })

  const dropRowHeight = 64
  const heroBlockHeight = syntheticDropRounds.length > 0 ? syntheticDropRounds.length * dropRowHeight : 40
  const calloutBlockHeight =
    calloutRows.length > 0 ? calloutRows.reduce((t, r) => t + r.height, 0) : 40
  const bodyHeight = Math.max(76 + holdBodyHeight + 20, 86 + heroBlockHeight + calloutBlockHeight + 24)

  const headerRuleY = 84
  const headlineTop = 104
  const scopeTop = headlineTop + headlineLines.length * 44 + 8
  const kpiTop = scopeTop + scopeLines.length * 20 + 22
  const kpiHeight = 114
  const arsenalTop = kpiTop + kpiHeight + 26
  const arsenalHeight = 96
  const angleBandTop = arsenalTop + arsenalHeight + 16
  const angleBandHeight = 46
  const timingBandTop = angleBandTop + angleBandHeight
  const timingBandHeight = 44
  const bodyTop = timingBandTop + timingBandHeight + 24
  const footerY = bodyTop + bodyHeight + 38
  const logicalHeight = Math.max(minH, footerY + 42)

  canvas.width = W * scale
  canvas.height = logicalHeight * scale
  ctx = canvas.getContext('2d')
  ctx.scale(scale, scale)

  const bg = ctx.createLinearGradient(0, 0, W, logicalHeight)
  bg.addColorStop(0, '#04101E')
  bg.addColorStop(0.6, '#061526')
  bg.addColorStop(1, '#081A2E')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, logicalHeight)

  const edgeRail = ctx.createLinearGradient(0, 0, 0, logicalHeight)
  edgeRail.addColorStop(0, '#6BF0CC')
  edgeRail.addColorStop(0.45, '#1F4C86')
  edgeRail.addColorStop(1, '#0B2444')
  ctx.fillStyle = edgeRail
  ctx.fillRect(0, 0, 5, logicalHeight)

  ctx.fillStyle = '#FFFFFF'
  ctx.font = `700 22px ${UI_FONT_FAMILY}`
  ctx.fillText('parallax', padding, 54)
  drawBrandWave(ctx, padding + ctx.measureText('parallax').width + 8, 41, 0.94)

  const sourceBadge = 'VCT AGGREGATE'
  ctx.font = `600 11px ${UI_FONT_FAMILY}`
  const sourceW = ctx.measureText(sourceBadge).width + 24
  const sourceX = W - padding - sourceW
  drawRoundedRect(ctx, sourceX, 34, sourceW, 26, 5)
  ctx.fillStyle = 'rgba(0, 107, 88, 0.28)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(107, 240, 204, 0.5)'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = '#6BF0CC'
  ctx.fillText(sourceBadge, sourceX + 12, 51)

  drawHairline(ctx, padding, headerRuleY, W - padding, headerRuleY)
  ctx.fillStyle = '#FFFFFF'
  ctx.font = headlineFont
  headlineLines.forEach((line, idx) => ctx.fillText(line, padding, headlineTop + (idx + 1) * 44 - 6))
  ctx.fillStyle = '#9FB2C5'
  ctx.font = scopeFont
  scopeLines.forEach((line, idx) => ctx.fillText(line, padding, scopeTop + (idx + 1) * 20 - 4))

  const kpis = view?.kpis || {}
  const kpiItems = [
    {
      label: 'BUY RATE',
      value: sideTotal > 0 ? `${kpis.buyRatePct}%` : '—',
      sub: `${kpis.opBuyRounds || 0} of ${sideTotal} rounds`,
      color: '#FFFFFF',
    },
    {
      label: 'DUEL WIN',
      value: kpis.duelsFought > 0 ? `${kpis.duelWinPct}%` : '—',
      sub: `${kpis.duelWins || 0} of ${kpis.duelsFought || 0} duels`,
      color: '#5EEAD4',
    },
    {
      label: 'AVG KILLS',
      value: roundsCount > 0 ? `${kpis.avgKills}` : '—',
      sub: `${kpis.totalKills || 0} kills in ${roundsCount} ${opPluralLabel}`,
      color: '#FFFFFF',
    },
    {
      label: 'SNIPER-DEATH LOSS',
      value: kpis.opDeaths > 0 ? `${kpis.opDeathLossPct}%` : '—',
      sub: `${kpis.opDeathLosses || 0} of ${kpis.opDeaths || 0} deaths`,
      color: kpis.opDeaths > 0 && kpis.opDeathLossPct >= 50 ? '#F87171' : '#FFFFFF',
    },
  ]

  drawHairline(ctx, padding, kpiTop, W - padding, kpiTop)
  drawHairline(ctx, padding, kpiTop + kpiHeight, W - padding, kpiTop + kpiHeight)
  const kpiWidth = contentWidth / 4
  kpiItems.forEach((item, index) => {
    const x = padding + index * kpiWidth
    const insetX = index === 0 ? 0 : 24
    const maxCellW = kpiWidth - insetX - 16
    if (index > 0) drawHairline(ctx, x, kpiTop + 14, x, kpiTop + kpiHeight - 14)
    ctx.fillStyle = '#9FB2C5'
    ctx.font = `600 11.5px ${UI_FONT_FAMILY}`
    ctx.fillText(getClippedSingleLine(ctx, item.label, maxCellW), x + insetX, kpiTop + 28)
    ctx.fillStyle = item.color
    ctx.font = `700 40px ${UI_FONT_FAMILY}`
    ctx.fillText(getClippedSingleLine(ctx, item.value, maxCellW), x + insetX, kpiTop + 74)
    ctx.fillStyle = 'rgba(159, 178, 197, 0.88)'
    ctx.font = `500 12px ${UI_FONT_FAMILY}`
    ctx.fillText(getClippedSingleLine(ctx, item.sub, maxCellW), x + insetX, kpiTop + 98)
  })

  drawHairline(ctx, W / 2, arsenalTop, W / 2, arsenalTop + arsenalHeight - 14)
  drawHairline(ctx, padding, arsenalTop + arsenalHeight, W - padding, arsenalTop + arsenalHeight)
  ctx.fillStyle = '#5EEAD4'
  ctx.font = `600 11px ${UI_FONT_FAMILY}`
  ctx.fillText('SNIPER ARSENAL MIX', leftX, arsenalTop + 14)
  drawRoundedRect(ctx, leftX, arsenalTop + 28, columnWidth, 10, 5)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)'
  ctx.fill()
  if (roundsCount > 0) {
    let sx = leftX
    const segs = (view?.weaponBreakdown || []).filter((w) => w.count > 0)
    ctx.save()
    drawRoundedRect(ctx, leftX, arsenalTop + 28, columnWidth, 10, 5)
    ctx.clip()
    segs.forEach((seg, idx) => {
      const w = (seg.count / roundsCount) * columnWidth
      ctx.fillStyle = WEAPON_COLORS[seg.weapon] || '#5EEAD4'
      ctx.fillRect(sx, arsenalTop + 28, w - (idx < segs.length - 1 ? 2 : 0), 10)
      sx += w
    })
    ctx.restore()
  }
  const arsenalCellW = columnWidth / 4
  ;(view?.weaponBreakdown || []).forEach((row, idx) => {
    const cx = leftX + idx * arsenalCellW
    const cy = arsenalTop + 58
    ctx.fillStyle = WEAPON_COLORS[row.weapon] || '#5EEAD4'
    ctx.beginPath()
    ctx.arc(cx + 5, cy - 4, 4, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = row.count > 0 ? '#E7F2FF' : '#6E849C'
    ctx.font = `600 12.5px ${UI_FONT_FAMILY}`
    ctx.fillText(
      getClippedSingleLine(
        ctx,
        `${WEAPON_SHORT_LABELS[row.weapon] || row.label} ${row.count} (${roundsCount > 0 ? `${row.sharePct}%` : '0%'})`,
        arsenalCellW - 18,
      ),
      cx + 14,
      cy,
    )
    ctx.fillStyle = '#8EA4BE'
    ctx.font = `400 11px ${UI_FONT_FAMILY}`
    ctx.fillText(row.count > 0 ? `${row.duelWinPct}% win` : '0 rds', cx + 14, cy + 17)
  })

  ctx.fillStyle = '#38BDF8'
  ctx.font = `600 11px ${UI_FONT_FAMILY}`
  ctx.fillText('BUY RATE BY ECONOMY TIER', rightX, arsenalTop + 14)
  const tierCellGap = 14
  const tierCellW = (columnWidth - tierCellGap * 3) / 4
  ;(view?.economyBreakdown || []).forEach((tier, idx) => {
    const tx = rightX + idx * (tierCellW + tierCellGap)
    const ty = arsenalTop + 34
    const hasKnown = tier.totalTierRoundsKnown && tier.totalSideRounds > 0
    ctx.fillStyle = '#D3E4F8'
    ctx.font = `600 12px ${UI_FONT_FAMILY}`
    ctx.fillText(tier.label, tx, ty)
    ctx.fillStyle = hasKnown && tier.buyRatePct > 0 ? '#5EEAD4' : '#8EA4BE'
    ctx.font = `700 12.5px ${UI_FONT_FAMILY}`
    ctx.textAlign = 'right'
    ctx.fillText(hasKnown ? `${tier.buyRatePct}%` : '—', tx + tierCellW, ty)
    ctx.textAlign = 'start'
    drawRoundedRect(ctx, tx, ty + 8, tierCellW, 5, 2.5)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.07)'
    ctx.fill()
    const fillRatio = hasKnown ? Math.max(0, Math.min(1, tier.buyRatePct / 100)) : 0
    if (fillRatio > 0) {
      drawRoundedRect(ctx, tx, ty + 8, Math.max(6, tierCellW * fillRatio), 5, 2.5)
      ctx.fillStyle = '#5EEAD4'
      ctx.fill()
    }
    ctx.fillStyle = '#8EA4BE'
    ctx.font = `400 11px ${UI_FONT_FAMILY}`
    ctx.fillText(
      tier.count > 0 ? `${tier.uniqueRounds} ${pluralize(tier.uniqueRounds, 'rd')}` : '0 rounds',
      tx,
      ty + 30,
    )
  })

  drawHairline(ctx, padding, angleBandTop + angleBandHeight, W - padding, angleBandTop + angleBandHeight)
  ctx.fillStyle = '#9FB2C5'
  ctx.font = `600 11px ${UI_FONT_FAMILY}`
  ctx.fillText('ANGLE AGGRESSION', leftX, angleBandTop + 25)
  const angleBarX = leftX + 166
  drawRoundedRect(ctx, angleBarX, angleBandTop + 17, 540, 9, 4.5)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)'
  ctx.fill()
  if (roundsCount > 0) {
    let sx = angleBarX
    const activeA = (view?.angleSummary?.angleBreakdown || []).filter((a) => a.count > 0)
    ctx.save()
    drawRoundedRect(ctx, angleBarX, angleBandTop + 17, 540, 9, 4.5)
    ctx.clip()
    activeA.forEach((seg, idx) => {
      const w = (seg.count / roundsCount) * 540
      ctx.fillStyle = ANGLE_COLORS[seg.type] || '#38BDF8'
      ctx.fillRect(sx, angleBandTop + 17, w - (idx < activeA.length - 1 ? 2 : 0), 9)
      sx += w
    })
    ctx.restore()
  }
  let rx = angleBarX + 540 + 28
  ;(view?.angleSummary?.angleBreakdown || []).forEach((item, idx) => {
    const ty = angleBandTop + 25
    if (idx > 0) {
      ctx.fillStyle = '#475569'
      ctx.font = `500 12.5px ${UI_FONT_FAMILY}`
      ctx.fillText('·', rx - 16, ty)
    }
    ctx.fillStyle = ANGLE_COLORS[item.type] || '#38BDF8'
    ctx.beginPath()
    ctx.arc(rx + 4, ty - 4, 3.8, 0, Math.PI * 2)
    ctx.fill()
    const str = `${item.label} ${item.pct}%`
    ctx.fillStyle = item.count > 0 ? '#E7F2FF' : '#8EA4BE'
    ctx.font = `600 12.5px ${UI_FONT_FAMILY}`
    ctx.fillText(str, rx + 13, ty)
    rx += ctx.measureText(str).width + 38
  })

  drawHairline(ctx, padding, timingBandTop + timingBandHeight, W - padding, timingBandTop + timingBandHeight)
  ctx.fillStyle = '#9FB2C5'
  ctx.font = `600 11px ${UI_FONT_FAMILY}`
  ctx.fillText('TIMING (0–20s vs 20–40s)', leftX, timingBandTop + 26)
  const timingBarX = leftX + 206
  drawRoundedRect(ctx, timingBarX, timingBandTop + 18, 410, 9, 4.5)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)'
  ctx.fill()
  const timedTotal = view?.timingSummary?.knownTimingRounds || 0
  if (timedTotal > 0) {
    let sx = timingBarX
    const activeT = (view?.timingSummary?.timingBreakdown || []).filter((w) => w.count > 0)
    ctx.save()
    drawRoundedRect(ctx, timingBarX, timingBandTop + 18, 410, 9, 4.5)
    ctx.clip()
    activeT.forEach((seg, idx) => {
      const w = (seg.count / timedTotal) * 410
      ctx.fillStyle = TIMING_PNG_COLORS[seg.id] || '#38BDF8'
      ctx.fillRect(sx, timingBandTop + 18, w - (idx < activeT.length - 1 ? 2 : 0), 9)
      sx += w
    })
    ctx.restore()
  }
  let trx = timingBarX + 410 + 24
  const timingShort = { early_0_20: '0–20s', mid_20_40: '20–40s', late_40_plus: '40s+ Pre', post_plant: 'Post-Plant' }
  ;(view?.timingSummary?.timingBreakdown || []).forEach((w, idx) => {
    const ty = timingBandTop + 26
    if (idx > 0) {
      ctx.fillStyle = '#475569'
      ctx.font = `500 12px ${UI_FONT_FAMILY}`
      ctx.fillText('·', trx - 14, ty)
    }
    ctx.fillStyle = TIMING_PNG_COLORS[w.id] || '#38BDF8'
    ctx.beginPath()
    ctx.arc(trx + 4, ty - 4, 3.6, 0, Math.PI * 2)
    ctx.fill()
    const suffix = w.id === 'early_0_20' || w.id === 'mid_20_40' ? ` (${w.count}/${timedTotal})` : ''
    const str = `${timingShort[w.id] || w.shortLabel} ${w.pct}%${suffix}`
    ctx.fillStyle = w.count > 0 ? '#E7F2FF' : '#8EA4BE'
    ctx.font = `600 12px ${UI_FONT_FAMILY}`
    ctx.fillText(str, trx + 12, ty)
    trx += ctx.measureText(str).width + 32
  })

  drawHairline(ctx, W / 2, bodyTop, W / 2, bodyTop + bodyHeight)
  ctx.fillStyle = '#6BF0CC'
  ctx.font = `600 11.5px ${UI_FONT_FAMILY}`
  ctx.fillText(`TOP HOLD ZONES · ${roundsCount} ${opCountUpper}`, leftX, bodyTop + 14)
  const contactAvg = view?.timingSummary?.avgContactTimeSec
  ctx.fillStyle = '#FBBF24'
  ctx.font = `600 12.5px ${UI_FONT_FAMILY}`
  ctx.fillText(
    contactAvg !== null ? `AVG CONTACT · ${contactAvg}s · ${view.timingSummary.aggressionProfile}` : 'AVG CONTACT · —',
    leftX,
    bodyTop + 42,
  )

  let holdY = bodyTop + 68
  if (holdRows.length === 0) {
    ctx.fillStyle = '#9FB2C5'
    ctx.font = `500 14px ${UI_FONT_FAMILY}`
    ctx.fillText('No sniper holds recorded on this side.', leftX, holdY + 18)
  } else {
    holdRows.forEach((row, index) => {
      drawWrappedText(ctx, row.areaLines, leftX, holdY + 16, 20, '#E7F2FF', holdLabelFont)
      ctx.fillStyle = '#6BF0CC'
      ctx.font = `700 14px ${UI_FONT_FAMILY}`
      ctx.textAlign = 'right'
      ctx.fillText(formatHoldPercentage(row.pct, row.count), leftX + columnWidth, holdY + 16)
      ctx.textAlign = 'start'
      const barYPos = holdY + row.areaHeight + holdBarOffsetY
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)'
      ctx.fillRect(leftX, barYPos, columnWidth, holdBarHeight)
      ctx.fillStyle = '#6BF0CC'
      ctx.fillRect(leftX, barYPos, (columnWidth * row.pct) / 100, holdBarHeight)
      drawWrappedText(ctx, row.phaseLines, leftX, barYPos + holdBarHeight + holdBarToPhaseGap, holdPhaseLineHeight, '#9FB2C5', holdMetaFont)
      holdY += row.height
      if (index < holdRows.length - 1) drawHairline(ctx, leftX, holdY - 10, leftX + columnWidth, holdY - 10)
    })
    drawHairline(ctx, leftX, holdY - 6, leftX + columnWidth, holdY - 6)
    drawWrappedText(ctx, insightLines, leftX, holdY + 16, holdPhaseLineHeight, '#E7F2FF', holdMetaFont)
  }

  ctx.fillStyle = '#FBBF24'
  ctx.font = `600 11.5px ${UI_FONT_FAMILY}`
  ctx.fillText(
    `HERO-DROPS · ${view?.heroDropSummary?.totalHeroDrops || 0} OF ${roundsCount} ${opCountUpper}`,
    rightX,
    bodyTop + 14,
  )
  let heroY = bodyTop + 36
  if (syntheticDropRounds.length === 0) {
    ctx.fillStyle = '#9FB2C5'
    ctx.font = `500 13.5px ${UI_FONT_FAMILY}`
    ctx.fillText('No Hero-Drop events recorded on this side.', rightX, heroY + 18)
    heroY += 40
  } else {
    syntheticDropRounds.forEach((item, index) => {
      const d = item.heroDrop
      const visual = dropAssets[index]
      const rowY = heroY + index * dropRowHeight
      drawCircularPortrait(ctx, visual.portrait, rightX, rowY + 6, 40, d.dropperAgent)
      const droppedBoxW = 74
      const keptBoxW = isLargerWeapon(d.keptWeapon) ? 62 : 44
      const swapW = droppedBoxW + 24 + keptBoxW
      const textMaxW = columnWidth - 54 - swapW - 14
      ctx.fillStyle = '#E7F2FF'
      ctx.font = `600 14px ${UI_FONT_FAMILY}`
      ctx.fillText(getClippedSingleLine(ctx, `Aggregate Hero-Drop · ${d.dropperAgent}`, textMaxW), rightX + 54, rowY + 23)
      ctx.fillStyle = '#9FB2C5'
      ctx.font = `400 12px ${UI_FONT_FAMILY}`
      ctx.fillText(getClippedSingleLine(ctx, `Anchors ${d.dropperArea}`, textMaxW), rightX + 54, rowY + 42)
      const dx = rightX + columnWidth - swapW
      const kx = dx + droppedBoxW + 24
      drawWeaponAsset(ctx, visual.droppedImage, dx, rowY + 10, droppedBoxW, 24, d.droppedWeapon, { flipX: true })
      ctx.fillStyle = '#6C849C'
      ctx.font = `600 12px ${UI_FONT_FAMILY}`
      ctx.textAlign = 'center'
      ctx.fillText('→', dx + droppedBoxW + 12, rowY + 26)
      drawWeaponAsset(ctx, visual.keptImage, kx, rowY + 10, keptBoxW, 24, d.keptWeapon, { flipX: true })
      ctx.fillStyle = '#7D94AB'
      ctx.font = `500 9px ${UI_FONT_FAMILY}`
      ctx.fillText(d.droppedWeapon.toUpperCase(), dx + droppedBoxW / 2, rowY + 48)
      ctx.fillText(d.keptWeapon.toUpperCase(), kx + keptBoxW / 2, rowY + 48)
      ctx.textAlign = 'start'
    })
    heroY += syntheticDropRounds.length * dropRowHeight
  }

  const calloutHeaderY = heroY + 16
  drawHairline(ctx, rightX, calloutHeaderY - 10, rightX + columnWidth, calloutHeaderY - 10)
  ctx.fillStyle = '#6BF0CC'
  ctx.font = `600 11.5px ${UI_FONT_FAMILY}`
  ctx.fillText(`COUNTER-PLAY GAMEPLAN · ${calloutRows.length} UNIQUE`, rightX, calloutHeaderY + 10)
  let calloutY = calloutHeaderY + 28
  if (calloutRows.length === 0) {
    ctx.fillStyle = '#9FB2C5'
    ctx.font = `500 13.5px ${UI_FONT_FAMILY}`
    ctx.fillText('No counter-play callouts recorded on this side.', rightX + 14, calloutY + 16)
  } else {
    calloutRows.forEach((item) => {
      const isMacro = item.priorityRank === 0
      const isChoke = item.priorityRank === 1
      const col = isMacro ? '#FBBF24' : isChoke ? '#5EEAD4' : '#38BDF8'
      const boxH = item.height - 10
      if (item.isSpotlight) {
        drawRoundedRect(ctx, rightX, calloutY - 2, columnWidth, boxH, 6)
        ctx.fillStyle = isMacro ? 'rgba(251, 191, 36, 0.08)' : 'rgba(94, 234, 212, 0.07)'
        ctx.fill()
      }
      const padTop = item.isSpotlight ? 4 : 0
      ctx.fillStyle = col
      ctx.fillRect(rightX, calloutY + 2 + padTop, 3, boxH - (item.isSpotlight ? 12 : 4))
      const metaEnd = drawWrappedText(ctx, item.metaLines, rightX + 14, calloutY + 12 + padTop, 16, col, calloutMetaFont)
      drawWrappedText(ctx, item.textLines, rightX + 14, metaEnd + 4, 20, '#E7F2FF', calloutFont)
      calloutY += item.height
    })
  }

  drawHairline(ctx, padding, footerY - 20, W - padding, footerY - 20)
  ctx.fillStyle = '#6C849C'
  ctx.font = `400 11.5px ${UI_FONT_FAMILY}`
  ctx.fillText(
    getClippedSingleLine(
      ctx,
      'Aggregate VCT telemetry (zero raw GRID logs redistributed) · Amber = <4 sampled rounds · Match data provided by GRID · Not endorsed by Riot Games.',
      contentWidth,
    ),
    padding,
    footerY,
  )

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) reject(new Error('Unable to rasterize PNG brief.'))
      else resolve(blob)
    }, 'image/png')
  })
}

export async function renderPngBriefBlob(params) {
  const {
    matchData,
    filters,
    kpis,
    filteredRounds,
    heroDropRounds: providedHeroDropRounds = [],
  } = params
  const scoutMode = normalized(params?.scoutMode || matchData?.meta?.scoutMode) === 'self'
    ? 'self'
    : 'opponent'
  const isSelfScout = scoutMode === 'self'

  if (isAggregateCaseStudyData(matchData)) {
    return renderAggregatePngBriefBlob(matchData, filters)
  }

  const rounds = Array.isArray(filteredRounds) ? filteredRounds : []
  const drops = Array.isArray(filteredRounds)
    ? getFilteredHeroDrops(rounds)
    : getFilteredHeroDrops(null, providedHeroDropRounds)
  const weaponFilter = filters?.weaponFilter || 'ALL'
  const economyTierFilter = filters?.economyTier || 'ALL'
  const holdTendencies = getHoldTendencies(rounds)
  const counterPlayPlan = sortCounterPlayGroups(getCounterPlayGroups(rounds))
  const counterCompText = resolveCounterCompText(matchData, filters?.map)
  const opNoun = getExportRoundNoun(rounds, weaponFilter)
  const opCountLabel = `${rounds.length} ${pluralize(rounds.length, opNoun).toUpperCase()}`
  const sniperMap =
    params.sniperMap ||
    Object.fromEntries(
      (Array.isArray(matchData?.snipers) ? matchData.snipers : [])
        .filter((sniper) => sniper?.playerId)
        .map((sniper) => [sniper.playerId, sniper]),
    )
  const opponent = isSelfScout
    ? matchData?.meta?.teamName || matchData?.teamName || matchData?.meta?.opponentTeam || 'Unknown Team'
    : matchData?.meta?.opponentTeam || 'Unknown Opponent'
  const matchCount = getMatchCount(matchData)
  const isSynthetic = Boolean(matchData?.meta?.isSynthetic)
  const mapLabel = !isWildcard(filters?.map) ? filters.map : 'All Maps'
  const sideLabel =
    filters?.side && !isWildcard(filters.side)
      ? `${filters.side.charAt(0).toUpperCase()}${filters.side.slice(1)}`
      : 'Both Sides'
  const weaponFilterLabel = formatWeaponFilterLabel(weaponFilter)
  const economyTierLabel = formatEconomyTierFilterLabel(economyTierFilter)
  const sniperLabel =
    filters?.sniperId && !isWildcard(filters.sniperId)
      ? sniperMap[filters.sniperId]?.name || filters.sniperId
      : 'All Players'
  const phaseLabel = !isWildcard(filters?.phase) ? formatPhaseLabel(filters.phase) : 'All Phases'
  const buyTypeLabel = !isWildcard(filters?.economy)
    ? normalized(filters.economy) === 'hero-drop'
      ? 'Hero-Drop'
      : 'Standard Buy'
    : 'All Buy Types'

  const isSyntheticSelfDemo = Boolean(matchData?.meta?.isSyntheticSelfDemo)
  const seriesHeadlineTag = matchCount > 1 ? ` · ${matchCount}-Match Series` : ''
  const headline = isSelfScout
    ? `${opponent}${seriesHeadlineTag} · ${mapLabel} · ${sideLabel}`
    : `${opponent}${seriesHeadlineTag} · ${mapLabel} · ${sideLabel}`
  const compScopeSuffix = counterCompText ? ` · Countering Comp: ${counterCompText}` : ''
  const syntheticPrefix = isSyntheticSelfDemo
    ? 'SYNTHETIC SELF-SCOUT DEMO · Not real VCT telemetry · '
    : ''
  const scopeText = `${syntheticPrefix}Scope: ${weaponFilterLabel} · ${economyTierLabel} · ${sniperLabel} · ${phaseLabel} · ${buyTypeLabel} · ${rounds.length} ${pluralize(
    rounds.length,
    opNoun,
  )}${compScopeSuffix} · Source rounds: ${formatRoundRefs(sortRounds(rounds))}`
  const sourceBadge = isSyntheticSelfDemo
    ? 'SYNTHETIC DEMO · SELF-SCOUT'
    : isSynthetic
      ? 'SAMPLE MATCH'
      : 'GRID VCT DATA'
  const weaponBadge = weaponFilterLabel.toUpperCase()

  const display = resolveDisplayKpis(kpis, rounds, weaponFilter, scoutMode)
  const kpiItems = [
    { label: 'BUY RATE', value: display.buyRate, sub: display.buyRateSub, color: '#FFFFFF' },
    { label: 'DUEL WIN', value: display.duelWin, sub: display.duelWinSub, color: '#5EEAD4' },
    { label: 'AVG KILLS', value: display.avgKills, sub: display.avgKillsSub, color: '#FFFFFF' },
    {
      label: display.deathLossTitle.toUpperCase(),
      value: display.opDeathLoss,
      sub: display.opDeathLossSub,
      color: display.lossHigh ? '#F87171' : '#FFFFFF',
    },
  ]

  const arsenalRows = buildArsenalSummary(matchData, rounds)
  const econRows = buildEconomyTierSummary(
    matchData,
    rounds,
    filters?.map || 'ALL',
    filters?.side || 'ALL',
  )
  const { angleBreakdown } = getAngleSummary({ ...matchData, rounds })
  const timingSummary = getTimingSummary({ ...matchData, rounds })
  const provenance = buildPositionProvenance(rounds)

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready
  }

  const dropAssets = await Promise.all(
    drops.map(async (round) => {
      const drop = round.heroDrop
      const agent = drop.dropperAgent || ''
      const droppedWeapon = drop.droppedWeapon || 'Operator'
      const keptWeapon = drop.keptWeapon || 'Classic'
      const [portrait, droppedImage, keptImage] = await Promise.all([
        loadLocalImage(valorantAgents[agent] || `/assets/agents/${assetSlug(agent)}.png`),
        loadLocalImage(
          valorantWeapons[droppedWeapon] || `/assets/weapons/${assetSlug(droppedWeapon)}.png`,
        ),
        loadLocalImage(valorantWeapons[keptWeapon] || `/assets/weapons/${assetSlug(keptWeapon)}.png`),
      ])
      return { portrait, droppedImage, keptImage }
    }),
  )

  // Clean 1600x900 base canvas at 2x Retina DPI (3200px wide, expands vertically cleanly if needed)
  const W = 1600
  const minH = 900
  const scale = 2
  const padding = 64
  const contentWidth = W - padding * 2
  const columnGap = 56
  const columnWidth = (contentWidth - columnGap) / 2
  const leftX = padding
  const rightX = leftX + columnWidth + columnGap

  const canvas = document.createElement('canvas')
  canvas.width = W * scale
  canvas.height = minH * scale
  let ctx = canvas.getContext('2d')

  const headlineFont = `800 38px ${UI_FONT_FAMILY}`
  const scopeFont = `500 13.5px ${UI_FONT_FAMILY}`
  const holdLabelFont = `700 15px ${UI_FONT_FAMILY}`
  const holdMetaFont = `500 13px ${UI_FONT_FAMILY}`
  const calloutFont = `500 14px ${UI_FONT_FAMILY}`
  const calloutMetaFont = `600 11px ${UI_FONT_FAMILY}`

  ctx.font = headlineFont
  const headlineLines = wrapCanvasLines(ctx, headline, contentWidth)
  ctx.font = scopeFont
  const scopeLines = wrapCanvasLines(ctx, scopeText, contentWidth)

  const holdBarOffsetY = 8
  const holdBarHeight = 6
  const holdBarToPhaseGap = 24
  const holdPhaseLineHeight = 18
  const holdRowBottomPad = 16

  const holdRows = holdTendencies.map((tendency) => {
    ctx.font = holdLabelFont
    const areaLines = wrapCanvasLines(ctx, tendency.area, columnWidth - 84)
    ctx.font = holdMetaFont
    const sampleText = `${formatHoldSample(tendency, rounds, weaponFilter)} · ${formatRoundRefs(tendency.rounds)}`
    const phaseText = `Phase split · ${formatPhaseSplit(tendency.phases, tendency.count)}`
    const phaseLines = [
      ...wrapCanvasLines(ctx, sampleText, columnWidth),
      ...wrapCanvasLines(ctx, phaseText, columnWidth),
    ]
    const areaHeight = areaLines.length * 20
    return {
      ...tendency,
      areaLines,
      phaseLines,
      areaHeight,
      height:
        areaHeight +
        holdBarOffsetY +
        holdBarHeight +
        holdBarToPhaseGap +
        phaseLines.length * holdPhaseLineHeight +
        holdRowBottomPad,
    }
  })

  ctx.font = holdMetaFont
  const insightLines =
    holdRows.length === 0
      ? []
      : getInsightLines(matchData, rounds, weaponFilter).flatMap((line) =>
          wrapCanvasLines(ctx, line, columnWidth),
        )
  const insightHeight = insightLines.length * holdPhaseLineHeight + 16

  const holdBodyHeight =
    holdRows.length === 0
      ? 56
      : holdRows.reduce((total, row) => total + row.height, 0) + insightHeight

  const calloutRows = counterPlayPlan.map((item, idx) => {
    const repCp = item.rounds?.[0]?.counterPlay
    const execTag = formatCounterPlayExecution(repCp).toUpperCase()
    const priorityRank = getCounterPlayPriorityRank(item.rounds?.[0])
    const isSpotlight = idx === 0 && priorityRank <= 1
    const meta = `${execTag} · ${formatSample(
      item.rounds.length,
      rounds.length,
      opNoun,
    ).toUpperCase()} · ${formatRoundRefs(item.rounds)}`
    ctx.font = calloutMetaFont
    const metaLines = wrapCanvasLines(ctx, meta, columnWidth - 28)
    ctx.font = calloutFont
    const textLines = wrapCanvasLines(ctx, item.callout, columnWidth - 28)
    const contentH = metaLines.length * 16 + textLines.length * 20
    return {
      ...item,
      priorityRank,
      isSpotlight,
      metaLines,
      textLines,
      height: contentH + (isSpotlight ? 24 : 18),
    }
  })

  const dropRowHeight = 64
  const heroBlockHeight = drops.length > 0 ? drops.length * dropRowHeight : 40
  const calloutBlockHeight =
    calloutRows.length > 0 ? calloutRows.reduce((total, item) => total + item.height, 0) : 40
  const bodyHeight = Math.max(76 + holdBodyHeight + 20, 86 + heroBlockHeight + calloutBlockHeight + 24)

  const headerRuleY = 84
  const headlineTop = 104
  const scopeTop = headlineTop + headlineLines.length * 44 + 8
  const kpiTop = scopeTop + scopeLines.length * 20 + 22
  const kpiHeight = 114
  const arsenalTop = kpiTop + kpiHeight + 26
  const arsenalHeight = 96
  const angleBandTop = arsenalTop + arsenalHeight + 16
  const angleBandHeight = 46
  const timingBandTop = angleBandTop + angleBandHeight
  const timingBandHeight = 44
  const bodyTop = timingBandTop + timingBandHeight + 24
  const footerY = bodyTop + bodyHeight + 38
  const logicalHeight = Math.max(minH, footerY + 42)

  canvas.width = W * scale
  canvas.height = logicalHeight * scale
  ctx = canvas.getContext('2d')
  ctx.scale(scale, scale)

  // Deep underwater navy backdrop matching Page 3
  const background = ctx.createLinearGradient(0, 0, W, logicalHeight)
  background.addColorStop(0, '#04101E')
  background.addColorStop(0.6, '#061526')
  background.addColorStop(1, '#081A2E')
  ctx.fillStyle = background
  ctx.fillRect(0, 0, W, logicalHeight)

  const oceanGlow = ctx.createRadialGradient(W * 0.9, -40, 20, W * 0.9, -40, 680)
  oceanGlow.addColorStop(0, 'rgba(62, 206, 236, 0.14)')
  oceanGlow.addColorStop(0.55, 'rgba(14, 73, 123, 0.08)')
  oceanGlow.addColorStop(1, 'rgba(4, 16, 30, 0)')
  ctx.fillStyle = oceanGlow
  ctx.fillRect(0, 0, W, logicalHeight)

  // Left accent edge
  const edgeRail = ctx.createLinearGradient(0, 0, 0, logicalHeight)
  edgeRail.addColorStop(0, '#6BF0CC')
  edgeRail.addColorStop(0.45, '#1F4C86')
  edgeRail.addColorStop(1, '#0B2444')
  ctx.fillStyle = edgeRail
  ctx.fillRect(0, 0, 5, logicalHeight)

  // Header brand wordmark + twin wave (clean geometric sans-serif)
  ctx.fillStyle = '#FFFFFF'
  ctx.font = `700 22px ${UI_FONT_FAMILY}`
  const wordmark = 'parallax'
  const wordmarkX = padding
  const wordmarkY = 54
  ctx.fillText(wordmark, wordmarkX, wordmarkY)
  drawBrandWave(ctx, wordmarkX + ctx.measureText(wordmark).width + 8, 41, 0.94)

  // Header right badges: Weapon Filter badge + Source badge
  ctx.font = `600 11px ${UI_FONT_FAMILY}`
  const sourceWidth = ctx.measureText(sourceBadge).width + 24
  const sourceX = W - padding - sourceWidth
  drawRoundedRect(ctx, sourceX, 34, sourceWidth, 26, 5)
  ctx.fillStyle = isSynthetic ? 'rgba(14, 73, 123, 0.48)' : 'rgba(0, 107, 88, 0.25)'
  ctx.fill()
  ctx.strokeStyle = isSynthetic ? 'rgba(160, 202, 255, 0.4)' : 'rgba(107, 240, 204, 0.48)'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = isSynthetic ? '#A0CAFF' : '#6BF0CC'
  ctx.fillText(sourceBadge, sourceX + 12, 51)

  const weaponWidth = ctx.measureText(weaponBadge).width + 24
  const weaponX = sourceX - 12 - weaponWidth
  drawRoundedRect(ctx, weaponX, 34, weaponWidth, 26, 5)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.05)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = '#D3E4F8'
  ctx.fillText(weaponBadge, weaponX + 12, 51)

  drawHairline(ctx, padding, headerRuleY, W - padding, headerRuleY)

  // Headline + Scope subtitle
  ctx.fillStyle = '#FFFFFF'
  ctx.font = headlineFont
  headlineLines.forEach((line, index) =>
    ctx.fillText(line, padding, headlineTop + (index + 1) * 44 - 6),
  )
  if (isSelfScout && !isSyntheticSelfDemo && headlineLines.length === 1) {
    ctx.font = `600 11px ${UI_FONT_FAMILY}`
    const selfScoutLabel = 'SELF-SCOUT'
    const labelX = padding + ctx.measureText(headlineLines[0]).width + 14
    if (labelX + ctx.measureText(selfScoutLabel).width <= W - padding) {
      ctx.fillStyle = '#A7DCCD'
      ctx.fillText(selfScoutLabel, labelX, headlineTop + 27)
    }
  }
  ctx.fillStyle = '#9FB2C5'
  ctx.font = scopeFont
  scopeLines.forEach((line, index) =>
    ctx.fillText(line, padding, scopeTop + (index + 1) * 20 - 4),
  )

  // 4-Column KPI Strip
  drawHairline(ctx, padding, kpiTop, W - padding, kpiTop)
  drawHairline(ctx, padding, kpiTop + kpiHeight, W - padding, kpiTop + kpiHeight)
  const kpiWidth = contentWidth / kpiItems.length
  kpiItems.forEach((item, index) => {
    const x = padding + index * kpiWidth
    const insetX = index === 0 ? 0 : 24
    const maxCellW = kpiWidth - insetX - 16
    if (index > 0) drawHairline(ctx, x, kpiTop + 14, x, kpiTop + kpiHeight - 14)

    ctx.fillStyle = '#9FB2C5'
    ctx.font = `600 11.5px ${UI_FONT_FAMILY}`
    ctx.fillText(getClippedSingleLine(ctx, item.label, maxCellW), x + insetX, kpiTop + 28)

    ctx.fillStyle = item.color
    ctx.font = `700 40px ${UI_FONT_FAMILY}`
    ctx.fillText(getClippedSingleLine(ctx, item.value, maxCellW), x + insetX, kpiTop + 74)

    ctx.fillStyle = 'rgba(159, 178, 197, 0.88)'
    ctx.font = `500 12px ${UI_FONT_FAMILY}`
    ctx.fillText(getClippedSingleLine(ctx, item.sub, maxCellW), x + insetX, kpiTop + 98)
  })

  // Compact Band: Left = Sniper Arsenal Mix bar (Op / Outlaw / Marshal / Ult), Right = Economy Tier Buy Rates
  drawHairline(ctx, W / 2, arsenalTop, W / 2, arsenalTop + arsenalHeight - 14)
  drawHairline(ctx, padding, arsenalTop + arsenalHeight, W - padding, arsenalTop + arsenalHeight)

  ctx.fillStyle = '#5EEAD4'
  ctx.font = `600 11px ${UI_FONT_FAMILY}`
  ctx.fillText('SNIPER ARSENAL MIX', leftX, arsenalTop + 14)

  const barY = arsenalTop + 28
  const barH = 10
  drawRoundedRect(ctx, leftX, barY, columnWidth, barH, 5)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)'
  ctx.fill()

  if (rounds.length > 0) {
    let segX = leftX
    const activeSegs = arsenalRows.filter((row) => row.count > 0)
    ctx.save()
    drawRoundedRect(ctx, leftX, barY, columnWidth, barH, 5)
    ctx.clip()
    activeSegs.forEach((seg, idx) => {
      const w = (seg.count / rounds.length) * columnWidth
      ctx.fillStyle = WEAPON_COLORS[seg.weapon] || '#5EEAD4'
      ctx.fillRect(segX, barY, w - (idx < activeSegs.length - 1 ? 2 : 0), barH)
      segX += w
    })
    ctx.restore()
  }

  const arsenalCellW = columnWidth / 4
  arsenalRows.forEach((row, idx) => {
    const cx = leftX + idx * arsenalCellW
    const cy = arsenalTop + 58
    ctx.fillStyle = WEAPON_COLORS[row.weapon] || '#5EEAD4'
    ctx.beginPath()
    ctx.arc(cx + 5, cy - 4, 4, 0, Math.PI * 2)
    ctx.fill()

    const shortLabel = WEAPON_SHORT_LABELS[row.weapon] || row.label
    ctx.fillStyle = row.count > 0 ? '#E7F2FF' : '#6E849C'
    ctx.font = `600 12.5px ${UI_FONT_FAMILY}`
    const txt = `${shortLabel} ${row.count} (${rounds.length > 0 ? `${row.sharePct}%` : '0%'})`
    ctx.fillText(getClippedSingleLine(ctx, txt, arsenalCellW - 18), cx + 14, cy)

    ctx.fillStyle = '#8EA4BE'
    ctx.font = `400 11px ${UI_FONT_FAMILY}`
    const sub =
      row.count > 0 && row.duelsFought > 0
        ? `${row.duelWinPct}% win`
        : row.count > 0
          ? `${row.totalKills}k`
          : '0 rds'
    ctx.fillText(sub, cx + 14, cy + 17)
  })

  // Right half of compact band: Economy Tier Buy Rates (Full Buy / Force / Bonus / Eco)
  ctx.fillStyle = '#38BDF8'
  ctx.font = `600 11px ${UI_FONT_FAMILY}`
  ctx.fillText('BUY RATE BY ECONOMY TIER', rightX, arsenalTop + 14)

  const tierCellGap = 14
  const tierCellW = (columnWidth - tierCellGap * 3) / 4
  econRows.forEach((tier, idx) => {
    const tx = rightX + idx * (tierCellW + tierCellGap)
    const ty = arsenalTop + 34
    const hasPlayed = tier.totalSideRounds > 0
    const pctText = hasPlayed ? `${tier.buyRatePct}%` : '—'
    const fillRatio = hasPlayed ? Math.max(0, Math.min(1, tier.buyRatePct / 100)) : 0

    ctx.fillStyle = '#D3E4F8'
    ctx.font = `600 12px ${UI_FONT_FAMILY}`
    ctx.fillText(tier.label, tx, ty)

    ctx.fillStyle = hasPlayed && tier.buyRatePct > 0 ? '#5EEAD4' : '#8EA4BE'
    ctx.font = `700 12.5px ${UI_FONT_FAMILY}`
    ctx.textAlign = 'right'
    ctx.fillText(pctText, tx + tierCellW, ty)
    ctx.textAlign = 'start'

    drawRoundedRect(ctx, tx, ty + 8, tierCellW, 5, 2.5)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.07)'
    ctx.fill()
    if (fillRatio > 0) {
      drawRoundedRect(ctx, tx, ty + 8, Math.max(6, tierCellW * fillRatio), 5, 2.5)
      ctx.fillStyle = '#5EEAD4'
      ctx.fill()
    }

    ctx.fillStyle = '#8EA4BE'
    ctx.font = `400 11px ${UI_FONT_FAMILY}`
    const subText = hasPlayed
      ? `${tier.uniqueRounds} of ${tier.totalSideRounds} rds`
      : tier.count > 0
        ? `${tier.uniqueRounds} ${pluralize(tier.uniqueRounds, 'rd')}`
        : '0 rounds'
    ctx.fillText(getClippedSingleLine(ctx, subText, tierCellW), tx, ty + 30)
  })

  // Crisp Compact Band: Angle Aggression Split Bar + Inline Percentage Readout
  drawHairline(ctx, padding, angleBandTop + angleBandHeight, W - padding, angleBandTop + angleBandHeight)

  ctx.fillStyle = '#9FB2C5'
  ctx.font = `600 11px ${UI_FONT_FAMILY}`
  ctx.fillText('ANGLE AGGRESSION', leftX, angleBandTop + 25)

  const angleBarX = leftX + 166
  const angleBarY = angleBandTop + 17
  const angleBarW = 540
  const angleBarH = 9
  drawRoundedRect(ctx, angleBarX, angleBarY, angleBarW, angleBarH, 4.5)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)'
  ctx.fill()

  if (rounds.length > 0) {
    let segX = angleBarX
    const activeAngles = angleBreakdown.filter((item) => item.count > 0)
    ctx.save()
    drawRoundedRect(ctx, angleBarX, angleBarY, angleBarW, angleBarH, 4.5)
    ctx.clip()
    activeAngles.forEach((seg, idx) => {
      const w = (seg.count / rounds.length) * angleBarW
      ctx.fillStyle = ANGLE_COLORS[seg.type] || '#38BDF8'
      ctx.fillRect(segX, angleBarY, w - (idx < activeAngles.length - 1 ? 2 : 0), angleBarH)
      segX += w
    })
    ctx.restore()
  }

  let readoutX = angleBarX + angleBarW + 28
  angleBreakdown.forEach((item, idx) => {
    const color = ANGLE_COLORS[item.type] || '#38BDF8'
    const textY = angleBandTop + 25
    if (idx > 0) {
      ctx.fillStyle = '#475569'
      ctx.font = `500 12.5px ${UI_FONT_FAMILY}`
      ctx.fillText('·', readoutX - 16, textY)
    }
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(readoutX + 4, textY - 4, 3.8, 0, Math.PI * 2)
    ctx.fill()

    const labelStr = `${item.label} ${item.pct}%`
    ctx.fillStyle = item.count > 0 ? '#E7F2FF' : '#8EA4BE'
    ctx.font = `600 12.5px ${UI_FONT_FAMILY}`
    ctx.fillText(labelStr, readoutX + 13, textY)
    readoutX += ctx.measureText(labelStr).width + 38
  })

  // Crisp Compact Band: Contact Timing Split (0–20s vs 20–40s + 40s+ Pre-Plant + Post-Plant)
  drawHairline(ctx, padding, timingBandTop + timingBandHeight, W - padding, timingBandTop + timingBandHeight)

  ctx.fillStyle = '#9FB2C5'
  ctx.font = `600 11px ${UI_FONT_FAMILY}`
  ctx.fillText('TIMING (0–20s vs 20–40s)', leftX, timingBandTop + 26)

  const timingBarX = leftX + 206
  const timingBarY = timingBandTop + 18
  const timingBarW = 410
  const timingBarH = 9
  drawRoundedRect(ctx, timingBarX, timingBarY, timingBarW, timingBarH, 4.5)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)'
  ctx.fill()

  const timedTotal = timingSummary.knownTimingRounds || 0
  if (timedTotal > 0) {
    let segX = timingBarX
    const activeTiming = timingSummary.timingBreakdown.filter((item) => item.count > 0)
    ctx.save()
    drawRoundedRect(ctx, timingBarX, timingBarY, timingBarW, timingBarH, 4.5)
    ctx.clip()
    activeTiming.forEach((seg, idx) => {
      const w = (seg.count / timedTotal) * timingBarW
      ctx.fillStyle = TIMING_PNG_COLORS[seg.id] || '#38BDF8'
      ctx.fillRect(segX, timingBarY, w - (idx < activeTiming.length - 1 ? 2 : 0), timingBarH)
      segX += w
    })
    ctx.restore()
  }

  let timingReadX = timingBarX + timingBarW + 24
  const timingShortLabels = {
    early_0_20: '0–20s',
    mid_20_40: '20–40s',
    late_40_plus: '40s+ Pre',
    post_plant: 'Post-Plant',
  }
  timingSummary.timingBreakdown.forEach((item, idx) => {
    const color = TIMING_PNG_COLORS[item.id] || '#38BDF8'
    const textY = timingBandTop + 26
    if (idx > 0) {
      ctx.fillStyle = '#475569'
      ctx.font = `500 12px ${UI_FONT_FAMILY}`
      ctx.fillText('·', timingReadX - 14, textY)
    }
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(timingReadX + 4, textY - 4, 3.6, 0, Math.PI * 2)
    ctx.fill()

    const countSuffix = item.id === 'early_0_20' || item.id === 'mid_20_40' ? ` (${item.count}/${timedTotal})` : ''
    const labelStr = `${timingShortLabels[item.id] || item.shortLabel} ${item.pct}%${countSuffix}`
    ctx.fillStyle = item.count > 0 ? '#E7F2FF' : '#8EA4BE'
    ctx.font = `600 12px ${UI_FONT_FAMILY}`
    ctx.fillText(labelStr, timingReadX + 12, textY)
    timingReadX += ctx.measureText(labelStr).width + 32
  })

  // 2-Column Editorial Body
  drawHairline(ctx, W / 2, bodyTop, W / 2, bodyTop + bodyHeight)

  // Left Column: Hold Tendencies + avg contact time & phase split
  ctx.fillStyle = '#6BF0CC'
  ctx.font = `600 11.5px ${UI_FONT_FAMILY}`
  ctx.fillText(`TOP HOLD POSITIONS · FROM ${opCountLabel}`, leftX, bodyTop + 14)

  ctx.fillStyle = '#FBBF24'
  ctx.font = `600 12.5px ${UI_FONT_FAMILY}`
  ctx.fillText(
    getClippedSingleLine(
      ctx,
      `AVG CONTACT · ${formatContactProfileLine(rounds, weaponFilter)}`,
      columnWidth,
    ),
    leftX,
    bodyTop + 42,
  )

  let holdY = bodyTop + 68
  if (holdRows.length === 0) {
    drawWrappedText(
      ctx,
      wrapCanvasLines(ctx, 'No sniper hold positions match the current filters.', columnWidth),
      leftX,
      holdY + 18,
      22,
      '#9FB2C5',
      `500 14px ${UI_FONT_FAMILY}`,
    )
  } else {
    holdRows.forEach((row, index) => {
      drawWrappedText(ctx, row.areaLines, leftX, holdY + 16, 20, '#E7F2FF', holdLabelFont)

      ctx.fillStyle = '#6BF0CC'
      ctx.font = `700 14px ${UI_FONT_FAMILY}`
      ctx.textAlign = 'right'
      ctx.fillText(formatHoldPercentage(row.pct, row.count), leftX + columnWidth, holdY + 16)
      ctx.textAlign = 'start'

      const barYPos = holdY + row.areaHeight + holdBarOffsetY
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)'
      ctx.fillRect(leftX, barYPos, columnWidth, holdBarHeight)
      ctx.fillStyle = '#6BF0CC'
      ctx.fillRect(
        leftX,
        barYPos,
        (columnWidth * Math.max(0, Math.min(100, row.pct))) / 100,
        holdBarHeight,
      )

      drawWrappedText(
        ctx,
        row.phaseLines,
        leftX,
        barYPos + holdBarHeight + holdBarToPhaseGap,
        holdPhaseLineHeight,
        '#9FB2C5',
        holdMetaFont,
      )
      holdY += row.height
      if (index < holdRows.length - 1) {
        drawHairline(ctx, leftX, holdY - 10, leftX + columnWidth, holdY - 10)
      }
    })
    drawHairline(ctx, leftX, holdY - 6, leftX + columnWidth, holdY - 6)
    drawWrappedText(
      ctx,
      insightLines,
      leftX,
      holdY + 16,
      holdPhaseLineHeight,
      '#E7F2FF',
      holdMetaFont,
    )
  }

  // Right Column: Hero-Drop Vulnerability + Counter-Play Callouts
  ctx.fillStyle = '#FBBF24'
  ctx.font = `600 11.5px ${UI_FONT_FAMILY}`
  ctx.fillText(
    `HERO-DROPS · ${formatSample(drops.length, rounds.length, opNoun).toUpperCase()}`,
    rightX,
    bodyTop + 14,
  )

  let heroY = bodyTop + 36
  if (drops.length === 0) {
    ctx.fillStyle = '#9FB2C5'
    ctx.font = `500 13.5px ${UI_FONT_FAMILY}`
    ctx.fillText('No Hero-Drop events match the current filters.', rightX, heroY + 18)
    heroY += 40
  } else {
    drops.forEach((round, index) => {
      const drop = round.heroDrop
      const visual = dropAssets[index]
      const rowY = heroY + index * dropRowHeight
      const droppedName = drop.droppedWeapon || 'Operator'
      const keptName = drop.keptWeapon || 'Classic'

      drawCircularPortrait(ctx, visual.portrait, rightX, rowY + 6, 40, drop.dropperAgent)

      const droppedBoxW = 74
      const keptBoxW = isLargerWeapon(keptName) ? 62 : 44
      const arrowGap = 24
      const swapTotalW = droppedBoxW + arrowGap + keptBoxW
      const textMaxW = columnWidth - 54 - swapTotalW - 14

      ctx.fillStyle = '#E7F2FF'
      ctx.font = `600 14px ${UI_FONT_FAMILY}`
      ctx.fillText(
        getClippedSingleLine(
          ctx,
          `R${round.roundNumber} · ${drop.dropperName || 'Unknown'} (${drop.dropperAgent || 'Agent'})`,
          textMaxW,
        ),
        rightX + 54,
        rowY + 23,
      )
      ctx.fillStyle = '#9FB2C5'
      ctx.font = `400 12px ${UI_FONT_FAMILY}`
      ctx.fillText(
        getClippedSingleLine(ctx, `Anchors ${drop.dropperArea || 'area unavailable'}`, textMaxW),
        rightX + 54,
        rowY + 42,
      )

      const droppedX = rightX + columnWidth - swapTotalW
      const keptX = droppedX + droppedBoxW + arrowGap
      const weaponY = rowY + 10
      const weaponH = 24

      drawWeaponAsset(ctx, visual.droppedImage, droppedX, weaponY, droppedBoxW, weaponH, droppedName, {
        flipX: true,
      })

      ctx.fillStyle = '#6C849C'
      ctx.font = `600 12px ${UI_FONT_FAMILY}`
      ctx.textAlign = 'center'
      ctx.fillText('→', droppedX + droppedBoxW + arrowGap / 2, weaponY + weaponH / 2 + 4)

      drawWeaponAsset(ctx, visual.keptImage, keptX, weaponY, keptBoxW, weaponH, keptName, {
        flipX: true,
      })

      ctx.fillStyle = '#7D94AB'
      ctx.font = `500 9px ${UI_FONT_FAMILY}`
      ctx.fillText(droppedName.toUpperCase(), droppedX + droppedBoxW / 2, weaponY + weaponH + 14)
      ctx.fillText(keptName.toUpperCase(), keptX + keptBoxW / 2, weaponY + weaponH + 14)
      ctx.textAlign = 'start'
    })
    heroY += drops.length * dropRowHeight
  }

  const calloutHeaderY = heroY + 16
  drawHairline(ctx, rightX, calloutHeaderY - 10, rightX + columnWidth, calloutHeaderY - 10)
  ctx.fillStyle = '#6BF0CC'
  ctx.font = `600 11.5px ${UI_FONT_FAMILY}`
  ctx.fillText(
    `${isSelfScout ? 'SELF-SCOUT PRIORITIES' : 'COUNTER-PLAY GAMEPLAN'} · ${calloutRows.length} UNIQUE`,
    rightX,
    calloutHeaderY + 10,
  )

  let calloutY = calloutHeaderY + 28
  if (calloutRows.length === 0) {
    drawWrappedText(
      ctx,
      wrapCanvasLines(ctx, 'No counter-play callouts match the current filters.', columnWidth - 18),
      rightX + 14,
      calloutY + 16,
      20,
      '#9FB2C5',
      `500 13.5px ${UI_FONT_FAMILY}`,
    )
  } else {
    calloutRows.forEach((item) => {
      const isMacro = item.priorityRank === 0
      const isVerifiedChoke = item.priorityRank === 1
      const itemColor = isMacro ? '#FBBF24' : isVerifiedChoke ? '#5EEAD4' : '#38BDF8'
      const boxH = item.height - 10
      if (item.isSpotlight) {
        drawRoundedRect(ctx, rightX, calloutY - 2, columnWidth, boxH, 6)
        ctx.fillStyle = isMacro ? 'rgba(251, 191, 36, 0.08)' : 'rgba(94, 234, 212, 0.07)'
        ctx.fill()
      }
      const padTop = item.isSpotlight ? 4 : 0
      ctx.fillStyle = itemColor
      ctx.fillRect(rightX, calloutY + 2 + padTop, 3, boxH - (item.isSpotlight ? 12 : 4))
      const metaEnd = drawWrappedText(
        ctx,
        item.metaLines,
        rightX + 14,
        calloutY + 12 + padTop,
        16,
        itemColor,
        calloutMetaFont,
      )
      drawWrappedText(
        ctx,
        item.textLines,
        rightX + 14,
        metaEnd + 4,
        20,
        '#E7F2FF',
        calloutFont,
      )
      calloutY += item.height
    })
  }

  // Footer
  drawHairline(ctx, padding, footerY - 20, W - padding, footerY - 20)
  ctx.fillStyle = '#6C849C'
  ctx.font = `400 11.5px ${UI_FONT_FAMILY}`
  const pngFooterNote =
    provenance.mode === 'first_contact_only'
      ? 'Coordinates reflect first-contact GRID events (not static setup duration) · Amber = <4 sampled rounds · Match data provided by GRID · Not endorsed by Riot Games.'
      : provenance.mode === 'setup_verified'
        ? 'Barrier-drop setup & first-contact GRID coordinates (hold duration unmeasured) · Amber = <4 sampled rounds · Match data provided by GRID · Not endorsed by Riot Games.'
        : `Combines verified setup & first-contact events (${provenance.setupVerifiedCount}/${provenance.totalRounds} setup-verified) · Amber = <4 sampled rounds · Match data provided by GRID · Not endorsed by Riot Games.`
  ctx.fillText(getClippedSingleLine(ctx, pngFooterNote, contentWidth), padding, footerY)

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Unable to rasterize PNG brief.'))
        return
      }
      resolve(blob)
    }, 'image/png')
  })
}

export async function downloadPngBrief(params) {
  const blob = await renderPngBriefBlob(params)
  const filename = buildBriefFilename(params.matchData, params.filters, 'png')
  triggerBlobDownload(blob, filename)
  return filename
}
