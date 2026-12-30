import { SNIPER_WEAPON_LABELS } from '../data/dataAdapter.js'
import {
  SMALL_SAMPLE_SIZE,
  countUniqueRounds,
  formatSample,
  getAngleSummary,
  getEconomyTierBreakdown,
  getEscapeBreakdown,
  getHeroDropRounds,
  getHoldAreas,
  getKpiEvidence,
  getMacroTendencySummary,
  getOpeningDuelSummary,
  getOperatorSplit,
  getPage3Kpis,
  getRoundKey,
  getRoundSniperWeapon,
  getSniperWeaponBreakdown,
  getTimingSummary,
  pluralize,
  sortRounds,
} from './matchAnalytics.js'
import { formatCounterAction } from './counterPlayEngine.js'
import {
  assessStatisticalConfidence,
  countSupportingMatches,
  frameHeroDrop,
  frameSelfHeroDrop,
  toConfidenceFields,
} from './statisticalConfidence.js'

const ECONOMY_TIER_LABELS = {
  eco: 'Eco',
  force: 'Force',
  bonus: 'Bonus',
  full_buy: 'Full Buy',
}

function normalized(value) {
  return String(value ?? '').trim().toLowerCase()
}

function formatClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return null
  const whole = Math.round(sec)
  const mins = Math.floor(whole / 60)
  const rem = whole % 60
  return `${mins}:${String(rem).padStart(2, '0')}`
}

function dedupeSortedRounds(rounds) {
  const seen = new Set()
  const unique = []
  for (const round of sortRounds(rounds)) {
    const key = getRoundKey(round)
    if (!key || seen.has(key)) continue
    seen.add(key)
    unique.push(round)
  }
  return unique
}

function formatList(items) {
  const clean = items.filter(Boolean)
  if (clean.length === 0) return ''
  if (clean.length === 1) return clean[0]
  if (clean.length === 2) return `${clean[0]} & ${clean[1]}`
  return `${clean.slice(0, -1).join(', ')}, & ${clean[clean.length - 1]}`
}

function formatShortChokeName(anchorName) {
  if (typeof anchorName !== 'string' || !anchorName.trim()) return 'choke'
  const core = anchorName
    .trim()
    .replace(/\s+flush$/i, '')
    .replace(/\s+choke$/i, '')
    .trim()
  return `${core} choke`
}

function resolvePrimaryUtilityCall(primaryRounds, fallbackRounds) {
  const rankStatus = (s) => (s === 'executable' ? 3 : s === 'adapted' ? 2 : 1)

  const pickChoke = (subset) => {
    const counts = new Map()
    for (const round of subset) {
      const cp = round?.counterPlay
      if (!cp || cp.placementBasis !== 'verified_choke' || !cp.anchorName) continue
      const status = cp.abilityResolution?.status || 'executable'
      const agent = cp.recommendedAgent || ''
      const ability = cp.recommendedAbility || ''
      const roleNeeded = cp.abilityResolution?.roleNeeded || 'Controller utility'
      const key = `${agent}|${ability}|${cp.anchorName}|${status}|${roleNeeded}`
      const cur = counts.get(key) || {
        count: 0,
        status,
        agent,
        ability,
        anchorName: cp.anchorName,
        roleNeeded,
      }
      cur.count += 1
      counts.set(key, cur)
    }
    const sorted = [...counts.values()].sort(
      (a, b) =>
        rankStatus(b.status) - rankStatus(a.status) ||
        b.count - a.count ||
        a.anchorName.localeCompare(b.anchorName),
    )
    const best = sorted[0]
    if (!best) return null
    const chokeLabel = formatShortChokeName(best.anchorName)
    if (best.agent && best.ability) {
      return {
        kind: 'choke_tool',
        agent: best.agent,
        ability: best.ability,
        chokeLabel,
      }
    }
    return {
      kind: 'choke_role',
      roleNeeded: best.roleNeeded,
      chokeLabel,
    }
  }

  const pickDirectional = (subset) => {
    const counts = new Map()
    for (const round of subset) {
      const cp = round?.counterPlay
      if (!cp || cp.placementBasis !== 'directional_cue') continue
      const agent = cp.recommendedAgent || ''
      const ability = cp.recommendedAbility || ''
      const roleNeeded = cp.abilityResolution?.roleNeeded || 'utility disruption'
      const key = `${agent}|${ability}|${roleNeeded}`
      const cur = counts.get(key) || { count: 0, agent, ability, roleNeeded }
      cur.count += 1
      counts.set(key, cur)
    }
    const best = [...counts.values()].sort((a, b) => b.count - a.count)[0]
    if (!best) return null
    return {
      kind: best.agent && best.ability ? 'directional_tool' : 'directional_role',
      agent: best.agent,
      ability: best.ability,
      roleNeeded: best.roleNeeded,
    }
  }

  // Prefer verified choke inside primary lane, else primary lane directional cue, else fallback match rounds
  return (
    pickChoke(primaryRounds) ||
    pickDirectional(primaryRounds) ||
    pickChoke(fallbackRounds) ||
    null
  )
}

function buildSegments(parts) {
  const segments = []
  for (const part of parts) {
    if (!part) continue
    const next = typeof part === 'string' ? { text: part, strong: false } : part
    if (!next.text) continue
    const prev = segments[segments.length - 1]
    if (prev && Boolean(prev.strong) === Boolean(next.strong)) {
      prev.text += next.text
    } else {
      segments.push({ text: next.text, strong: Boolean(next.strong) })
    }
  }
  const text = segments.map((s) => s.text).join('')
  return { segments, text }
}

function buildConfidenceForMetric(count, total, supportingRounds, fallbackMatchCount, kind = 'rate') {
  const matchCount = countSupportingMatches(supportingRounds, fallbackMatchCount)
  const confidence = assessStatisticalConfidence({
    count,
    total,
    matchCount,
    kind,
  })
  return {
    confidence,
    matchCount,
    fields: {
      ...toConfidenceFields(confidence),
      confidenceSample: { count, total, matchCount },
    },
  }
}

function buildMobilitySuffix({
  hasClearMobility,
  escapeStats,
  mobilityWho,
  mobilityVerb,
  mobilitySample,
  fallbackMatchCount,
}) {
  if (!hasClearMobility) return []
  const { confidence } = buildConfidenceForMetric(
    escapeStats.mobilityCount,
    escapeStats.totalWithEscape,
    escapeStats.mobilityRounds || [],
    fallbackMatchCount,
    'rate',
  )
  if (confidence.tier === 'observed_once') {
    return [
      ' Observed 1 post-shot exit (',
      { text: `${mobilityWho} · ${mobilityVerb}`, strong: true },
      ' in ',
      { text: `${mobilitySample} exits`, strong: true },
      '); check VOD before pre-aiming a re-peek.',
    ]
  }
  if (confidence.tier === 'emerging') {
    return [
      ' Early post-shot mobility pattern — ',
      { text: mobilityWho, strong: true },
      ' escaped via ',
      { text: mobilityVerb, strong: true },
      ' in ',
      { text: `${mobilitySample} exits`, strong: true },
      ' in this limited sample; pair flash with a fast trade swing.',
    ]
  }
  return [
    ' Consistent post-shot mobility across matches — ',
    { text: mobilityWho, strong: true },
    ' escaped via ',
    { text: mobilityVerb, strong: true },
    ' in ',
    { text: `${mobilitySample} exits`, strong: true },
    '; pair flash with an immediate trade swing rather than dry baiting.',
  ]
}

/**
 * Generates 3 to 5 prioritized, deterministic coaching takeaways from the
 * currently filtered sniper rounds and analytics.
 */
export function generateTakeaways({
  matchData,
  filters = { map: 'ALL', side: 'ALL', weaponFilter: 'ALL', economyTier: 'ALL' },
  filteredRounds,
  summary,
  kpis,
  openingDuels,
  operatorSplit,
  weaponBreakdown,
  economyBreakdown,
  heroDropRounds,
  opNoun,
  scoutMode = 'opponent',
} = {}) {
  const sourceMatch = matchData && typeof matchData === 'object' ? matchData : { meta: {}, snipers: [], rounds: [] }
  const isSelfScout = String(scoutMode).trim().toLowerCase() === 'self'
  const rounds = dedupeSortedRounds(
    Array.isArray(filteredRounds) ? filteredRounds : sourceMatch.rounds || [],
  )
  if (rounds.length === 0) return []

  const scopedData = { ...sourceMatch, rounds }
  const weaponFilter = filters?.weaponFilter || 'ALL'
  const scopedFilters = {
    map: filters?.map || 'ALL',
    side: filters?.side || 'ALL',
    weaponFilter,
    economyTier: filters?.economyTier || 'ALL',
  }

  const resolvedKpis = kpis || getPage3Kpis(scopedData, scopedFilters)
  const resolvedSummary = summary || getMacroTendencySummary(scopedData, scopedFilters)
  const resolvedOpeningDuels = openingDuels || getOpeningDuelSummary(scopedData, scopedFilters)
  const resolvedSplit = operatorSplit || getOperatorSplit(scopedData, scopedFilters)
  const resolvedWeaponBreakdown =
    weaponBreakdown ||
    getSniperWeaponBreakdown(scopedData, {
      ...scopedFilters,
      weaponFilter: 'ALL',
    })
  const resolvedEconomyBreakdown =
    economyBreakdown ||
    getEconomyTierBreakdown(scopedData, {
      ...scopedFilters,
      economyTier: 'ALL',
    })
  const resolvedHeroDrops = dedupeSortedRounds(
    Array.isArray(heroDropRounds) ? heroDropRounds : getHeroDropRounds(scopedData, scopedFilters),
  )
  const resolvedOpNoun =
    opNoun ||
    (() => {
      const nounBase = normalized(weaponFilter) === 'operator' ? 'Op' : 'sniper'
      return countUniqueRounds(rounds) === rounds.length ? `${nounBase} round` : `${nounBase} hold`
    })()
  const kpiEvidence = getKpiEvidence(scopedData, scopedFilters)

  const takeaways = []
  const totalRounds = rounds.length
  const fallbackMatchCount = scopedData?.meta?.matchCount || 1

  // 1. WEAK ANCHOR — calibrated to the observed sample before ranking.
  if (resolvedHeroDrops.length > 0) {
    const byArea = new Map()
    for (const round of resolvedHeroDrops) {
      const area = String(round?.heroDrop?.dropperArea || '').trim() || 'their weak site'
      byArea.set(area, [...(byArea.get(area) || []), round])
    }
    const sortedAreas = [...byArea.entries()].sort(
      (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
    )
    const topAnchorRounds = sortedAreas[0][1]

    const dropSample = formatSample(topAnchorRounds.length, resolvedHeroDrops.length, 'Hero-Drop')
    const { confidence, matchCount, fields } = buildConfidenceForMetric(
      topAnchorRounds.length,
      resolvedHeroDrops.length,
      topAnchorRounds,
      fallbackMatchCount,
      'pattern',
    )
    const confidenceCopy = isSelfScout
      ? frameSelfHeroDrop(
          confidence,
          topAnchorRounds.length,
          resolvedHeroDrops.length,
          matchCount,
          sortedAreas[0][0],
        )
      : frameHeroDrop(
          confidence,
          topAnchorRounds.length,
          resolvedHeroDrops.length,
          matchCount,
        )
    const s = buildSegments([confidenceCopy])

    takeaways.push({
      id: 'weak-anchor',
      category: 'WEAK ANCHOR',
      accentColor: '#EAB308',
      sampleSize: resolvedHeroDrops.length,
      isLowSample: resolvedHeroDrops.length < SMALL_SAMPLE_SIZE,
      evidenceLabel: dropSample,
      segments: s.segments,
      text: s.text,
      rounds: topAnchorRounds,
      ...fields,
    })
  }

  // 2. PRIMARY HOLD — top lane(s), curated choke + comp-executable utility, calibrated by lane sample
  const holdAreas = getHoldAreas(rounds)
  if (holdAreas.length > 0) {
    const topCount = holdAreas[0].count
    const tiedHolds = holdAreas.filter((h) => h.count === topCount)
    const primaryHolds = tiedHolds.length > 1 ? tiedHolds.slice(0, 2) : [holdAreas[0]]
    const primaryRounds = dedupeSortedRounds(primaryHolds.flatMap((h) => h.rounds))
    const primaryAreaText =
      primaryHolds.length === 1
        ? primaryHolds[0].area
        : `${primaryHolds[0].area} & ${primaryHolds[1].area}`

    const utilCall = resolvePrimaryUtilityCall(primaryRounds, rounds)
    const primaryTimes = primaryRounds.map((r) => r?.timeSec).filter(Number.isFinite)
    const avgSecRaw =
      primaryTimes.length > 0
        ? primaryTimes.reduce((sum, val) => sum + val, 0) / primaryTimes.length
        : resolvedSummary?.avgContactTimeSec
    const avgSec = Number.isFinite(avgSecRaw) ? Math.round(avgSecRaw) : null
    const clock = formatClock(avgSec)
    const paceLabel =
      avgSec === null
        ? null
        : avgSec <= 20
          ? 'early'
          : avgSec <= 40
            ? 'mid-round'
            : 'late'
    const pacePhrase = paceLabel && clock ? ` ${paceLabel} (avg ${clock})` : clock ? ` (avg ${clock})` : ''

    const heldCount = primaryHolds.length === 1 ? holdAreas[0].count : primaryRounds.length
    const heldPct = Math.round((heldCount / Math.max(1, totalRounds)) * 100)
    const sampleStr = formatSample(heldCount, totalRounds, resolvedOpNoun)
    const topLaneRounds = dedupeSortedRounds(holdAreas[0].rounds || [])
    const { confidence, matchCount, fields } = buildConfidenceForMetric(
      topCount,
      totalRounds,
      topLaneRounds,
      fallbackMatchCount,
      'rate',
    )

    let parts
    if (isSelfScout) {
      const timingWindow = avgSec === null
        ? 'across the round'
        : avgSec <= 20
          ? 'in 0–20s'
          : avgSec <= 40
            ? 'in 20–40s'
            : 'in 40s+'
      const action = utilCall?.kind === 'choke_tool'
        ? ` Opponents can answer with ${formatCounterAction({
            status: 'executable',
            agent: utilCall.agent,
            ability: utilCall.ability,
            anchorName: utilCall.chokeLabel,
          })}.`
        : utilCall?.kind === 'choke_role'
          ? ` Opponents lacking a dome smoker would need to ${formatCounterAction({
              status: 'role_requirement',
              roleNeeded: utilCall.roleNeeded,
              anchorName: utilCall.chokeLabel,
            })}.`
          : ''
      if (confidence.tier === 'observed_once' || confidence.tier === 'insufficient') {
        parts = [
          'Observed once per lane (',
          { text: `${topCount} of ${totalRounds}`, strong: true },
          ' at ',
          { text: holdAreas[0].area, strong: true },
          ') — treat as a single-round VOD check rather than assuming a predictable default.',
          action,
        ]
      } else if (confidence.tier === 'emerging') {
        parts = [
          'Early hold pattern in this limited sample — ',
          { text: `${heldPct}% (${heldCount} of ${totalRounds})`, strong: true },
          ` of your sniper contacts hit ${timingWindow} around `,
          { text: primaryAreaText, strong: true },
          '; vary timing and defaults so opponents cannot pre-aim or pre-smoke one choke.',
          action,
        ]
      } else {
        parts = [
          `Predictability risk across ${matchCount} matches — `,
          { text: `${heldPct}% (${heldCount} of ${totalRounds})`, strong: true },
          ` of your sniper contacts occur ${timingWindow} around `,
          { text: primaryAreaText, strong: true },
          '; rotate defaults so opponents cannot pre-aim or pre-smoke one choke.',
          action,
        ]
      }
    } else {
      let baseParts
      if (utilCall?.kind === 'choke_tool') {
        baseParts = [
          'Default ',
          { text: `${utilCall.agent} ${utilCall.ability}`, strong: true },
          ' to ',
          { text: utilCall.chokeLabel, strong: true },
          `${pacePhrase} — `,
          { text: primaryAreaText, strong: true },
          ' contested in ',
          { text: sampleStr, strong: true },
          '.',
        ]
      } else if (utilCall?.kind === 'choke_role') {
        baseParts = [
          'Prepare ',
          { text: utilCall.roleNeeded, strong: true },
          ' at ',
          { text: utilCall.chokeLabel, strong: true },
          ' against ',
          { text: primaryAreaText, strong: true },
          `${pacePhrase} — contested in `,
          { text: sampleStr, strong: true },
          '.',
        ]
      } else if (utilCall?.kind === 'directional_tool') {
        baseParts = [
          'Clear ',
          { text: primaryAreaText, strong: true },
          `${pacePhrase} with directional `,
          { text: `${utilCall.agent} ${utilCall.ability}`, strong: true },
          ' + paired swing (no flush choke) — contested in ',
          { text: sampleStr, strong: true },
          '.',
        ]
      } else {
        baseParts = [
          'Contest ',
          { text: primaryAreaText, strong: true },
          `${pacePhrase} with directional disruption + paired swing (no flush choke) — contested in `,
          { text: sampleStr, strong: true },
          '.',
        ]
      }

      if (confidence.tier === 'observed_once' || confidence.tier === 'insufficient') {
        parts = [
          `Observed once per lane (${topCount} of ${totalRounds} at `,
          { text: holdAreas[0].area, strong: true },
          '): ',
          ...baseParts,
          ' Verify in VOD before committing anti-strat defaults.',
        ]
      } else if (confidence.tier === 'emerging') {
        parts = [
          'Limited-sample hold note: ',
          ...baseParts,
          ` Confirm across additional ${totalRounds < 4 ? 'rounds' : 'matches'} before over-committing utility.`,
        ]
      } else {
        parts = [
          `Established hold pattern across ${matchCount} matches: `,
          ...baseParts,
        ]
      }
    }

    const s = buildSegments(parts)

    takeaways.push({
      id: 'primary-hold',
      category: 'PRIMARY HOLD',
      accentColor: '#5EEAD4',
      sampleSize: totalRounds,
      isLowSample: totalRounds < SMALL_SAMPLE_SIZE,
      evidenceLabel: sampleStr,
      segments: s.segments,
      text: s.text,
      rounds: primaryRounds,
      ...fields,
    })
  }

  // 1b. TIMING SPLIT — 0–20s vs 20–40s tendency comparison & late pre-plant vs post-plant split
  const timingStats = getTimingSummary(scopedData, scopedFilters)
  if (timingStats.knownTimingRounds > 0) {
    const { early, mid, latePrePlant, postPlant } = timingStats.windowComparison
    const totalTimed = timingStats.knownTimingRounds
    const earlyZone = early.dominantArea
    const midZone = mid.dominantArea
    const allBuckets = [early, mid, latePrePlant, postPlant]
    const dominantBucket = allBuckets.reduce(
      (best, item) => (item.count > best.count ? item : best),
      early,
    )
    const { confidence, matchCount, fields } = buildConfidenceForMetric(
      dominantBucket.count,
      totalTimed,
      dedupeSortedRounds(dominantBucket.rounds || []),
      fallbackMatchCount,
      'rate',
    )

    let timingBuilt
    if (confidence.tier === 'observed_once' || confidence.tier === 'insufficient') {
      const nonZero = allBuckets.filter((b) => b.count > 0)
      if (nonZero.length <= 1) {
        const only = nonZero[0] || dominantBucket
        const labelText = only.shortLabel || only.label || 'this window'
        const zoneParen = only.dominantArea ? ` (${only.dominantArea})` : ''
        timingBuilt = isSelfScout
          ? buildSegments([
              'Observed once — single timed contact occurred in ',
              { text: `${labelText}${zoneParen}`, strong: true },
              ` (${only.count} of ${totalTimed}); inspect in VOD before changing your team's round pacing.`,
            ])
          : buildSegments([
              'Observed once — single timed contact occurred in ',
              { text: `${labelText}${zoneParen}`, strong: true },
              ` (${only.count} of ${totalTimed}); check VODs before building utility around round clock.`,
            ])
      } else {
        const splitSummary = nonZero
          .map((b) => `${b.count} of ${totalTimed} in ${b.shortLabel || b.label}${b.dominantArea ? ` (${b.dominantArea})` : ''}`)
          .join(' · ')
        timingBuilt = isSelfScout
          ? buildSegments([
              'Single contacts split across windows (',
              { text: splitSummary, strong: true },
              ') — limited to 1 round per timing window; check VODs before treating this as a fixed pacing tell.',
            ])
          : buildSegments([
              'Single contacts split across windows (',
              { text: splitSummary, strong: true },
              ') — limited to 1 round per timing window; check VODs before assuming a repeatable contact clock.',
            ])
      }
    } else if (isSelfScout) {
      const windowLabel = dominantBucket.shortLabel || dominantBucket.label || 'the round'
      const zoneText = dominantBucket.dominantArea || 'multiple holds'
      timingBuilt =
        confidence.tier === 'established'
          ? buildSegments([
              `Predictability risk across ${matchCount} matches — `,
              { text: `${dominantBucket.pct}% (${dominantBucket.count} of ${totalTimed})`, strong: true },
              ` of your sniper contacts occur in ${windowLabel} around `,
              { text: zoneText, strong: true },
              '; vary timing and default setups so opponents cannot pre-aim or pre-smoke one choke.',
            ])
          : buildSegments([
              'Emerging timing cluster in this limited sample — ',
              { text: `${dominantBucket.pct}% (${dominantBucket.count} of ${totalTimed})`, strong: true },
              ` of your sniper contacts hit in ${windowLabel} around `,
              { text: zoneText, strong: true },
              '; monitor over more rounds and vary default setups so opponents cannot anticipate round timing.',
            ])
    } else if (confidence.tier === 'emerging') {
      if (early.count > mid.count && early.count > 0) {
        const midComparison =
          mid.count > 0
            ? [
                ` vs ${mid.pct}% (${formatSample(mid.count, totalTimed, resolvedOpNoun)}) in `,
                { text: '20–40s', strong: true },
                midZone && earlyZone && midZone !== earlyZone
                  ? ` (pivoting toward ${midZone})`
                  : midZone
                    ? ` (${midZone})`
                    : '',
              ]
            : [' with ', { text: '0 in 20–40s', strong: true }]
        timingBuilt = buildSegments([
          'Early ',
          { text: '0–20s', strong: true },
          ' skew in this limited sample — ',
          { text: `${early.pct}% (${formatSample(early.count, totalTimed, resolvedOpNoun)})`, strong: true },
          ' occurred in 0–20s',
          earlyZone ? ' around ' : '',
          earlyZone ? { text: earlyZone, strong: true } : null,
          ...midComparison,
          '; test barrier-drop utility and track across more matches.',
        ])
      } else if (mid.count > early.count && mid.count > 0) {
        timingBuilt = buildSegments([
          'Delayed ',
          { text: '20–40s', strong: true },
          ' contacts in this limited sample — ',
          { text: `${mid.pct}% (${formatSample(mid.count, totalTimed, resolvedOpNoun)})`, strong: true },
          ' occurred in 20–40s',
          midZone ? ' around ' : '',
          midZone ? { text: midZone, strong: true } : null,
          ` vs ${early.pct}% (${formatSample(early.count, totalTimed, resolvedOpNoun)}) in 0–20s; monitor across more rounds whether saving recon past 0:20 holds.`,
        ])
      } else if (early.count > 0 && early.count === mid.count) {
        timingBuilt = buildSegments([
          'Split ',
          { text: '0–20s and 20–40s', strong: true },
          ' contacts in this limited sample — ',
          { text: `${early.pct}% (${early.count} of ${totalTimed})`, strong: true },
          ' in 0–20s',
          earlyZone ? ` (${earlyZone})` : '',
          ' and ',
          { text: `${mid.pct}% (${mid.count} of ${totalTimed})`, strong: true },
          ' in 20–40s',
          midZone ? ` (${midZone})` : '',
          '; verify across more matches whether both timing windows repeat.',
        ])
      } else {
        const lateParts = []
        if (latePrePlant.count > 0) {
          lateParts.push(`${latePrePlant.pct}% (${latePrePlant.count} of ${totalTimed}) in 40s+ Pre-Plant`)
        }
        if (postPlant.count > 0) {
          lateParts.push(`${postPlant.pct}% (${postPlant.count} of ${totalTimed}) Post-Plant`)
        }
        timingBuilt = buildSegments([
          'Late-round contacts in this limited sample — ',
          { text: lateParts.join(' · ') || `${totalTimed} late contacts`, strong: true },
          ' with ',
          { text: '0 contacts in 0–20s or 20–40s', strong: true },
          '; monitor whether late-round pacing repeats across more rounds.',
        ])
      }
    } else if (early.count > mid.count && early.count > 0) {
      const midComparison =
        mid.count > 0
          ? [
              ` vs ${mid.pct}% (${formatSample(mid.count, totalTimed, resolvedOpNoun)}) in `,
              { text: '20–40s', strong: true },
              midZone && earlyZone && midZone !== earlyZone
                ? ` (pivoting toward ${midZone})`
                : midZone
                  ? ` (${midZone})`
                  : '',
            ]
          : [
              ' with ',
              { text: `0 in 20–40s`, strong: true },
              latePrePlant.count > 0 && postPlant.count > 0
                ? ` (${latePrePlant.count} at 40s+ Pre-Plant, ${postPlant.count} Post-Plant)`
                : latePrePlant.count > 0
                  ? ` (${latePrePlant.count} at 40s+ Pre-Plant)`
                  : postPlant.count > 0
                    ? ` (${postPlant.count} Post-Plant)`
                    : '',
            ]
      timingBuilt = buildSegments([
        `Established 0–20s tendency across ${matchCount} matches — `,
        { text: `${early.pct}% (${formatSample(early.count, totalTimed, resolvedOpNoun)})`, strong: true },
        ' happen in 0–20s',
        earlyZone ? ' around ' : '',
        earlyZone ? { text: earlyZone, strong: true } : null,
        ...midComparison,
        '; invest opening utility immediately at barrier drop.',
      ])
    } else if (mid.count > early.count && mid.count > 0) {
      timingBuilt = buildSegments([
        `Established 20–40s tendency across ${matchCount} matches — `,
        { text: `${mid.pct}% (${formatSample(mid.count, totalTimed, resolvedOpNoun)})`, strong: true },
        ' occur in 20–40s',
        midZone ? ' around ' : '',
        midZone ? { text: midZone, strong: true } : null,
        ` vs ${early.pct}% (${formatSample(early.count, totalTimed, resolvedOpNoun)}) in 0–20s`,
        earlyZone && midZone && earlyZone !== midZone ? ` (${earlyZone} early)` : '',
        '; hold secondary recon and flash past 0:20 instead of burning utility at barrier drop.',
      ])
    } else if (early.count > 0 && early.count === mid.count) {
      timingBuilt = buildSegments([
        `Established 0–20s & 20–40s split across ${matchCount} matches — `,
        { text: `${early.pct}% (${early.count} of ${totalTimed})`, strong: true },
        ' hit in 0–20s',
        earlyZone ? ` (${earlyZone})` : '',
        ' and ',
        { text: `${mid.pct}% (${mid.count} of ${totalTimed})`, strong: true },
        ' in 20–40s',
        midZone ? ` (${midZone})` : '',
        '; layer barrier-drop smoke with a 0:20+ mid-round re-clear.',
      ])
    } else {
      const lateParts = []
      if (latePrePlant.count > 0) {
        lateParts.push(`${latePrePlant.pct}% (${latePrePlant.count} of ${totalTimed}) in 40s+ Pre-Plant`)
      }
      if (postPlant.count > 0) {
        lateParts.push(`${postPlant.pct}% (${postPlant.count} of ${totalTimed}) Post-Plant`)
      }
      timingBuilt = buildSegments([
        `Established late-round contact profile across ${matchCount} matches — `,
        { text: lateParts.join(' · ') || `${totalTimed} late contacts`, strong: true },
        ' with ',
        { text: '0 contacts in 0–20s or 20–40s', strong: true },
        '; keep late-round utility available for site hits and retake stalls.',
      ])
    }

    const timingProofRounds =
      early.count > 0 || mid.count > 0
        ? dedupeSortedRounds([...early.rounds, ...mid.rounds])
        : dedupeSortedRounds([...latePrePlant.rounds, ...postPlant.rounds])

    takeaways.push({
      id: 'timing-split',
      category: 'TIMING SPLIT',
      accentColor: '#38BDF8',
      sampleSize: totalTimed,
      isLowSample: totalTimed < SMALL_SAMPLE_SIZE,
      evidenceLabel: `0–20s: ${early.count} vs 20–40s: ${mid.count}`,
      segments: timingBuilt.segments,
      text: timingBuilt.text,
      rounds: timingProofRounds,
      ...fields,
    })
  }

  // 3. OPENING DUELS + POST-SHOT ESCAPE MOBILITY RULE
  const escapeStats = getEscapeBreakdown(rounds)
  const hasClearMobility =
    escapeStats.totalWithEscape > 0 &&
    escapeStats.mobilityCount > 0 &&
    escapeStats.mobilityRatePct >= 50
  const sniperNameMap = new Map(
    (Array.isArray(sourceMatch.snipers) ? sourceMatch.snipers : [])
      .filter((s) => s?.playerId)
      .map((s) => [s.playerId, s.name || s.playerId]),
  )
  const mobilitySniperNames = [
    ...new Set(
      escapeStats.mobilityRounds
        .map((r) => sniperNameMap.get(r?.sniperId) || r?.sniperId)
        .filter(Boolean),
    ),
  ]
  const mobilityWho = mobilitySniperNames.length > 0 ? mobilitySniperNames.join('/') : 'their sniper'
  const hasDashMob = escapeStats.mobilityTypes.includes('dash')
  const hasTpMob = escapeStats.mobilityTypes.includes('teleport')
  const mobilityVerb =
    hasDashMob && hasTpMob
      ? 'Dash/TP'
      : hasDashMob
        ? 'Tailwind Dash'
        : 'Rendezvous TP'
  const mobilitySample = `${escapeStats.mobilityCount} of ${escapeStats.totalWithEscape}`

  if (resolvedOpeningDuels && resolvedOpeningDuels.total > 0) {
    const { wins, total } = resolvedOpeningDuels
    const winPct = Math.round((wins / total) * 100)
    const duelSample = formatSample(wins, total, 'opening duel')
    const highConversion = winPct >= 60
    const winningDuelRounds = dedupeSortedRounds(
      (resolvedOpeningDuels.rounds || []).filter((r) => normalized(r?.outcome) === 'kill'),
    )
    const { confidence, matchCount, fields } = buildConfidenceForMetric(
      wins,
      total,
      winningDuelRounds.length > 0 ? winningDuelRounds : resolvedOpeningDuels.rounds || [],
      fallbackMatchCount,
      'rate',
    )

    let openingParts
    if (confidence.tier === 'insufficient') {
      openingParts = isSelfScout
        ? [
            'No opening-duel wins recorded in this small sample (',
            { text: duelSample, strong: true },
            ') — review those rounds in VOD before adjusting your team’s opening spacing.',
          ]
        : [
            'No opening-duel wins observed in this small sample (',
            { text: duelSample, strong: true },
            `) — avoid assuming opening-duel weakness from ${total} ${pluralize(total, 'duel')}.`,
          ]
    } else if (confidence.tier === 'observed_once') {
      openingParts = isSelfScout
        ? [
            'Observed once — your snipers won ',
            { text: `${duelSample} (${winPct}%)`, strong: true },
            '; inspect that round in VOD before changing opening duel spacing.',
          ]
        : [
            'Observed once — their sniper won ',
            { text: `${duelSample} (${winPct}%)`, strong: true },
            '; inspect in VOD before adjusting dry-peek discipline.',
          ]
    } else if (confidence.tier === 'emerging') {
      openingParts = isSelfScout
        ? highConversion
          ? [
              'Early opening strength — your snipers won ',
              { text: `${duelSample} (${winPct}%)`, strong: true },
              ' in this limited sample; keep trade support nearby as opponents adjust.',
            ]
          : [
              'Mixed early duel conversion (',
              { text: `${duelSample}, ${winPct}%`, strong: true },
              ') in this limited sample — monitor across more rounds and test support flashes on barrier peeks.',
            ]
        : highConversion
          ? [
              'Early conversion edge in this limited sample — their snipers won ',
              { text: `${duelSample} (${winPct}%)`, strong: true },
              '; test utility or double-swing trades and confirm across more matches.',
            ]
          : [
              'Mixed early conversion (',
              { text: `${duelSample}, ${winPct}%`, strong: true },
              ') in this limited sample — monitor across more rounds before taking dry opening peeks.',
            ]
    } else {
      openingParts = isSelfScout
        ? highConversion
          ? [
              `Consistent opening strength across ${matchCount} matches — your snipers won `,
              { text: `${duelSample} (${winPct}%)`, strong: true },
              '; avoid isolating them without trade support once opponents invest anti-Op utility.',
            ]
          : [
              `Recurring opening duel vulnerability across ${matchCount} matches — your snipers converted `,
              { text: `${duelSample} (${winPct}%)`, strong: true },
              '; add support flashes or vary off dry barrier peeks.',
            ]
        : highConversion
          ? [
              `Strong opening conversion across ${matchCount} matches — their snipers won `,
              { text: `${duelSample} (${winPct}%)`, strong: true },
              '; minimize dry 1v1 peeks and force utility or double-swing trades.',
            ]
          : [
              `Low opening conversion across ${matchCount} matches — their snipers won `,
              { text: `${duelSample} (${winPct}%)`, strong: true },
              '; early pressure with utility or pair swings is viable.',
            ]
    }

    openingParts.push(
      ...buildMobilitySuffix({
        hasClearMobility,
        escapeStats,
        mobilityWho,
        mobilityVerb,
        mobilitySample,
        fallbackMatchCount,
      }),
    )

    const s = buildSegments(openingParts)

    takeaways.push({
      id: 'opening-duels',
      category: 'OPENING DUELS',
      accentColor: '#5EEAD4',
      sampleSize: total,
      isLowSample: total < SMALL_SAMPLE_SIZE,
      evidenceLabel: `${duelSample} won`,
      segments: s.segments,
      text: s.text,
      rounds: dedupeSortedRounds([
        ...(resolvedOpeningDuels.rounds || []),
        ...(hasClearMobility ? escapeStats.mobilityRounds : []),
      ]),
      ...fields,
    })
  } else if (hasClearMobility) {
    const mobEvidence = formatSample(
      escapeStats.mobilityCount,
      escapeStats.totalWithEscape,
      'escaped duel',
    )
    const { confidence, matchCount, fields } = buildConfidenceForMetric(
      escapeStats.mobilityCount,
      escapeStats.totalWithEscape,
      escapeStats.mobilityRounds || [],
      fallbackMatchCount,
      'rate',
    )
    const s =
      confidence.tier === 'observed_once'
        ? buildSegments([
            'Observed once — ',
            { text: mobilityWho, strong: true },
            ' escaped via ',
            { text: mobilityVerb, strong: true },
            ' in ',
            { text: `${mobilitySample} exit`, strong: true },
            '; check VOD before treating post-shot mobility as a habit.',
          ])
        : confidence.tier === 'emerging'
          ? buildSegments([
              'Early post-shot mobility pattern in this limited sample — ',
              { text: mobilityWho, strong: true },
              ' escaped via ',
              { text: mobilityVerb, strong: true },
              ' in ',
              { text: `${mobilitySample} exits`, strong: true },
              '; monitor over more rounds and pair flash with a fast trade swing.',
            ])
          : buildSegments([
              `Consistent post-shot mobility across ${matchCount} matches — `,
              { text: mobilityWho, strong: true },
              ' escaped via ',
              { text: mobilityVerb, strong: true },
              ' in ',
              { text: `${mobilitySample} exits`, strong: true },
              '; pair flash with an immediate trade swing rather than dry baiting.',
            ])

    takeaways.push({
      id: 'post-shot-escape',
      category: 'POST-SHOT ESCAPE',
      accentColor: '#A78BFA',
      sampleSize: escapeStats.totalWithEscape,
      isLowSample: escapeStats.totalWithEscape < SMALL_SAMPLE_SIZE,
      evidenceLabel: mobEvidence,
      segments: s.segments,
      text: s.text,
      rounds: dedupeSortedRounds(escapeStats.mobilityRounds),
      ...fields,
    })
  }

  // 4. ECONOMY TRIGGER — cheapest/broadest economy-tier sniper signal
  const activeEconRows = resolvedEconomyBreakdown.filter((row) => (row?.count || 0) > 0)
  const lowEconRows = activeEconRows.filter((row) => row.economyTier !== 'full_buy')
  if (lowEconRows.length > 0) {
    const lowEconRounds = dedupeSortedRounds(lowEconRows.flatMap((r) => r.rounds || []))
    const lowTierNames = lowEconRows.map(
      (r) => ECONOMY_TIER_LABELS[r.economyTier] || r.label || r.economyTier,
    )
    const lowTotalPlayed = lowEconRows.reduce((sum, r) => sum + (r.totalSideRounds || 0), 0)

    const lowNonOpWeapons = []
    const allLowWeapons = []
    for (const w of ['outlaw', 'tour_de_force', 'marshal', 'operator']) {
      if (lowEconRounds.some((r) => getRoundSniperWeapon(r) === w)) {
        const label = SNIPER_WEAPON_LABELS[w] || w
        allLowWeapons.push(label)
        if (w !== 'operator') lowNonOpWeapons.push(label)
      }
    }

    const threatWeapons = lowNonOpWeapons.length > 0 ? lowNonOpWeapons : allLowWeapons
    const denominator = lowTotalPlayed > 0 ? lowTotalPlayed : totalRounds
    const econCount = lowTotalPlayed > 0 ? countUniqueRounds(lowEconRounds) : lowEconRounds.length
    const econSample = formatSample(
      econCount,
      denominator,
      lowTotalPlayed > 0 ? 'non-Full-Buy round' : resolvedOpNoun,
    )
    const tierClause = `${formatList(lowTierNames)} rounds`
    const { confidence, matchCount, fields } = buildConfidenceForMetric(
      econCount,
      denominator,
      lowEconRounds,
      fallbackMatchCount,
      'rate',
    )

    let s
    if (confidence.tier === 'observed_once' || confidence.tier === 'insufficient') {
      s = isSelfScout
        ? buildSegments([
            'Observed once (',
            { text: econSample, strong: true },
            ') — ',
            { text: formatList(threatWeapons), strong: true },
            ` appeared on ${tierClause}; review in VOD before assuming a predictable force tendency.`,
          ])
        : buildSegments([
            'Observed once (',
            { text: econSample, strong: true },
            ') — ',
            { text: formatList(threatWeapons), strong: true },
            ` appeared on ${tierClause}; investigate in VOD before planning around a force buy.`,
          ])
    } else if (confidence.tier === 'emerging') {
      s = isSelfScout
        ? buildSegments([
            'Emerging low-buy flag in this limited sample (',
            { text: econSample, strong: true },
            ') — your team fielded ',
            { text: formatList(threatWeapons), strong: true },
            ` on ${tierClause}; monitor across more matches so opponents cannot anticipate force buys.`,
          ])
        : buildSegments([
            'Observed ',
            { text: formatList(threatWeapons), strong: true },
            ' pressure on ',
            { text: tierClause, strong: true },
            ' (',
            { text: econSample, strong: true },
            ') in this limited sample — monitor across more rounds before expecting it outside Full Buys.',
          ])
    } else {
      s = isSelfScout
        ? buildSegments([
            `Consistent low-buy pattern across ${matchCount} matches — `,
            { text: formatList(threatWeapons), strong: true },
            ` appeared in ${tierClause} (`,
            { text: econSample, strong: true },
            '); vary force-buy weapon choices so opponents cannot anticipate the setup.',
          ])
        : buildSegments([
            `Consistent non-Full-Buy threat across ${matchCount} matches — expect `,
            { text: formatList(threatWeapons), strong: true },
            ' pressure on ',
            { text: tierClause, strong: true },
            ' (',
            { text: econSample, strong: true },
            '), not solely on Full Buys.',
          ])
    }

    takeaways.push({
      id: 'economy-trigger',
      category: 'ECONOMY TRIGGER',
      accentColor: '#38BDF8',
      sampleSize: denominator,
      isLowSample: denominator < SMALL_SAMPLE_SIZE,
      evidenceLabel: econSample,
      segments: s.segments,
      text: s.text,
      rounds: lowEconRounds,
      ...fields,
    })
  } else if (activeEconRows.length > 0) {
    const topTier = activeEconRows.slice().sort((a, b) => b.count - a.count)[0]
    const tierName = ECONOMY_TIER_LABELS[topTier.economyTier] || topTier.label || topTier.economyTier
    const tierPlural = tierName === 'Bonus' ? 'Bonus rounds' : `${tierName}s`
    const tierWeapons = resolvedWeaponBreakdown
      .filter((w) => (w?.count || 0) > 0)
      .map((w) => w.label || SNIPER_WEAPON_LABELS[w.weapon] || w.weapon)
    const weaponLabelPhrase = tierWeapons.length > 0 ? formatList(tierWeapons) : 'sniper'
    const hasSideTierTotal = (topTier.totalSideRounds || 0) > 0
    const tierRounds = dedupeSortedRounds(topTier.rounds || [])
    const econCount = hasSideTierTotal ? countUniqueRounds(tierRounds) : topTier.count
    const denominator = hasSideTierTotal ? topTier.totalSideRounds : totalRounds
    const shortEconSample = hasSideTierTotal
      ? formatSample(econCount, topTier.totalSideRounds, `${tierName} round`)
      : formatSample(econCount, totalRounds, resolvedOpNoun)
    const econSample = hasSideTierTotal ? `${shortEconSample} (${topTier.buyRatePct}%)` : shortEconSample
    const { confidence, matchCount, fields } = buildConfidenceForMetric(
      econCount,
      denominator,
      tierRounds,
      fallbackMatchCount,
      'rate',
    )

    let s
    if (confidence.tier === 'observed_once' || confidence.tier === 'insufficient') {
      s = isSelfScout
        ? buildSegments([
            `Observed once — your single sniper buy in this sample fell on a `,
            { text: tierName, strong: true },
            ' (',
            { text: shortEconSample, strong: true },
            '); keep tracking buy triggers as sample size grows.',
          ])
        : buildSegments([
            `Observed once — the single sniper round in this sample came on a `,
            { text: tierName, strong: true },
            ' (',
            { text: shortEconSample, strong: true },
            '); too few rounds to link sniper buys to economy state.',
          ])
    } else if (confidence.tier === 'emerging') {
      s = isSelfScout
        ? buildSegments([
            'Your observed sniper buys concentrated on ',
            { text: tierPlural, strong: true },
            ' (',
            { text: shortEconSample, strong: true },
            ') in this limited sample — track across more matches whether opponents can read your buy timing.',
          ])
        : buildSegments([
            'Observed sniper buys in this sample leaned on ',
            { text: tierPlural, strong: true },
            ' (',
            { text: shortEconSample, strong: true },
            `) — limited evidence so far; monitor across more rounds whether eco pressure actually limits their ${weaponLabelPhrase} access.`,
          ])
    } else {
      s = isSelfScout
        ? buildSegments([
            `Consistent ${tierName} tendency across ${matchCount} matches — `,
            { text: econSample, strong: true },
            ` of sniper buys came on ${tierPlural}; stagger investment timing so opponents cannot script your ${weaponLabelPhrase} rounds.`,
          ])
        : buildSegments([
            `Consistent ${tierName} trigger — `,
            { text: econSample, strong: true },
            ` across ${matchCount} matches came on ${tierPlural}; contesting their economy is a repeatable way to reduce ${weaponLabelPhrase} rounds.`,
          ])
    }

    takeaways.push({
      id: 'economy-trigger',
      category: 'ECONOMY TRIGGER',
      accentColor: '#38BDF8',
      sampleSize: denominator,
      isLowSample: denominator < SMALL_SAMPLE_SIZE,
      evidenceLabel: shortEconSample,
      segments: s.segments,
      text: s.text,
      rounds: tierRounds,
      ...fields,
    })
  }

  // 5. WIN CONDITION (sniper-death loss >= 65%) OR SNIPER SPLIT (2+ snipers)
  const opDeathRounds = dedupeSortedRounds(kpiEvidence.opDeathLoss || [])
  const opDeaths = resolvedKpis?.opDeaths ?? opDeathRounds.length
  const opDeathLosses = resolvedKpis?.opDeathLosses ?? 0
  const opDeathLossPct = resolvedKpis?.opDeathLossPct ?? 0

  if (opDeaths >= 1 && opDeathLossPct >= 65) {
    const deathSample = formatSample(opDeathLosses, opDeaths, 'round')
    const lossRounds = opDeathRounds.filter((r) => Boolean(r?.opponentWonRound))
    const { confidence, matchCount, fields } = buildConfidenceForMetric(
      opDeathLosses,
      opDeaths,
      lossRounds.length > 0 ? lossRounds : opDeathRounds,
      fallbackMatchCount,
      'rate',
    )

    let s
    if (confidence.tier === 'insufficient') {
      s = buildSegments([
        'Not observed in this sample (',
        { text: deathSample, strong: true },
        ') — too few sniper deaths to evaluate round outcome correlation.',
      ])
    } else if (confidence.tier === 'observed_once') {
      s = isSelfScout
        ? buildSegments([
            'Observed once — your team dropped ',
            { text: `${deathSample} (${opDeathLossPct}%)`, strong: true },
            ' after losing your sniper; review in VOD before treating it as a systemic issue.',
          ])
        : buildSegments([
            'Observed once — they lost ',
            { text: `${deathSample} (${opDeathLossPct}%)`, strong: true },
            ' after losing their sniper; inspect in VOD before treating sniper picks as a round win condition.',
          ])
    } else if (confidence.tier === 'emerging') {
      s = isSelfScout
        ? buildSegments([
            'Early flag — your team dropped ',
            { text: `${deathSample} (${opDeathLossPct}%)`, strong: true },
            ' after losing your sniper in this limited sample; review those rounds in VOD before treating it as a systemic flaw.',
          ])
        : buildSegments([
            'Early correlation — they lost ',
            { text: `${deathSample} (${opDeathLossPct}%)`, strong: true },
            ' when their sniper died in this limited sample; too few rounds to confirm causation, but worth pressuring early trades.',
          ])
    } else {
      s = isSelfScout
        ? buildSegments([
            `Recurring round dependency — your team dropped `,
            { text: `${deathSample} (${opDeathLossPct}%)`, strong: true },
            ` across ${matchCount} matches after losing your sniper; drill 4v5 mid-round resets and non-sniper trade protocols.`,
          ])
        : buildSegments([
            'Strong recurring vulnerability — they lost ',
            { text: `${deathSample} (${opDeathLossPct}%)`, strong: true },
            ` across ${matchCount} matches when their sniper fell; isolating or trading the sniper is a high-leverage win condition.`,
          ])
    }

    takeaways.push({
      id: 'win-condition',
      category: 'WIN CONDITION',
      accentColor: '#F87171',
      sampleSize: opDeaths,
      isLowSample: opDeaths < SMALL_SAMPLE_SIZE,
      evidenceLabel: formatSample(opDeathLosses, opDeaths, 'sniper death'),
      segments: s.segments,
      text: s.text,
      rounds: opDeathRounds,
      ...fields,
    })
  } else if (resolvedSplit.length >= 2) {
    const p1 = resolvedSplit[0]
    const p2 = resolvedSplit[1]
    const p1Pct = Math.round((p1.count / Math.max(1, p1.total)) * 100)
    const p2Pct = Math.round((p2.count / Math.max(1, p2.total)) * 100)
    const splitSample = `${resolvedSplit.length} snipers · ${totalRounds} ${pluralize(totalRounds, 'rd')}`
    const { confidence, matchCount, fields } = buildConfidenceForMetric(
      p1.count,
      totalRounds,
      dedupeSortedRounds(p1.rounds || []),
      fallbackMatchCount,
      'rate',
    )

    let s
    if (confidence.tier === 'observed_once' || confidence.tier === 'insufficient') {
      s = buildSegments([
        'Observed once per player — ',
        { text: `${p1.name} (${p1Pct}%)`, strong: true },
        ' and ',
        { text: `${p2.name} (${p2Pct}%)`, strong: true },
        ` each took 1 sniper look across ${totalRounds} ${pluralize(totalRounds, 'rd')}; too early to infer a dual-sniper default.`,
      ])
    } else if (confidence.tier === 'emerging') {
      s = isSelfScout
        ? buildSegments([
            'Early multi-sniper split in this limited sample across ',
            { text: `${p1.name} (${p1Pct}%)`, strong: true },
            ' and ',
            { text: `${p2.name} (${p2Pct}%)`, strong: true },
            '; coordinate shared defaults as sample grows.',
          ])
        : buildSegments([
            'Split sniper looks in this limited sample — ',
            { text: `${p1.name} (${p1Pct}%)`, strong: true },
            ' and ',
            { text: `${p2.name} (${p2Pct}%)`, strong: true },
            ' both fielded snipers; track both players across additional rounds.',
          ])
    } else {
      s = isSelfScout
        ? buildSegments([
            `Established dual-sniper split across ${matchCount} matches — `,
            { text: `${p1.name} (${p1Pct}%)`, strong: true },
            ' and ',
            { text: `${p2.name} (${p2Pct}%)`, strong: true },
            '; keep defaults flexible so opponents cannot key on one player.',
          ])
        : buildSegments([
            `Established dual-sniper setup across ${matchCount} matches — prep for both `,
            { text: `${p1.name} (${p1Pct}%)`, strong: true },
            ' and ',
            { text: `${p2.name} (${p2Pct}%)`, strong: true },
            ' rather than tracking one player.',
          ])
    }

    takeaways.push({
      id: 'sniper-split',
      category: 'SNIPER SPLIT',
      accentColor: '#38BDF8',
      sampleSize: totalRounds,
      isLowSample: totalRounds < SMALL_SAMPLE_SIZE,
      evidenceLabel: splitSample,
      segments: s.segments,
      text: s.text,
      rounds: dedupeSortedRounds([...(p1.rounds || []), ...(p2.rounds || [])]),
      ...fields,
    })
  }

  // 6. ANGLE TENDENCY — Aggressive / Passive / Off-angle / Mixed prescription
  const { angleBreakdown } = getAngleSummary(scopedData, scopedFilters)
  const byAngle = Object.fromEntries(angleBreakdown.map((item) => [item.type, item]))
  const aggAngle = byAngle.aggressive || { count: 0, pct: 0, rounds: [] }
  const pasAngle = byAngle.passive || { count: 0, pct: 0, rounds: [] }
  const offAngle = byAngle.off_angle || { count: 0, pct: 0, rounds: [] }

  let angleAccent = '#F59E0B'
  let angleEvidence = `${totalRounds} ${pluralize(totalRounds, resolvedOpNoun)}`
  let angleRounds = rounds
  let angleKey = 'mixed'
  let angleCount = Math.max(aggAngle.count, pasAngle.count, offAngle.count)

  if (aggAngle.pct >= 50) {
    angleKey = 'aggressive'
    angleCount = aggAngle.count
    angleAccent = '#F87171'
    angleEvidence = formatSample(aggAngle.count, totalRounds, resolvedOpNoun)
    angleRounds = aggAngle.rounds
  } else if (pasAngle.pct >= 50) {
    angleKey = 'passive'
    angleCount = pasAngle.count
    angleAccent = '#38BDF8'
    angleEvidence = formatSample(pasAngle.count, totalRounds, resolvedOpNoun)
    angleRounds = pasAngle.rounds
  } else if (offAngle.pct >= 25) {
    angleKey = 'off_angle'
    angleCount = offAngle.count
    angleAccent = '#F59E0B'
    angleEvidence = formatSample(offAngle.count, totalRounds, resolvedOpNoun)
    angleRounds = offAngle.rounds
  }

  const { confidence: angleConf, matchCount: angleMatches, fields: angleFields } =
    buildConfidenceForMetric(
      angleCount,
      totalRounds,
      dedupeSortedRounds(angleRounds),
      fallbackMatchCount,
      'rate',
    )
  const mixSummary = `${aggAngle.pct}% Aggressive · ${pasAngle.pct}% Passive · ${offAngle.pct}% Off-angle`

  let angleBuilt
  if (angleConf.tier === 'observed_once' || angleConf.tier === 'insufficient') {
    const labelMap = {
      aggressive: 'an early forward look',
      passive: 'a deep or late hold',
      off_angle: 'an exposed off-angle',
      mixed: 'varied angle depths',
    }
    angleBuilt = isSelfScout
      ? buildSegments([
          'Observed once — angle sample (',
          { text: mixSummary, strong: true },
          ') has at most 1 round per look; check VODs before treating this as a habit.',
        ])
      : buildSegments([
          'Single-round angle note — ',
          { text: `${angleEvidence}`, strong: true },
          ` appeared as ${labelMap[angleKey]} (${mixSummary}); check VODs before locking utility timing.`,
        ])
  } else if (angleConf.tier === 'emerging') {
    if (angleKey === 'aggressive') {
      angleBuilt = isSelfScout
        ? buildSegments([
            'Early forward-peek skew in this limited sample (',
            { text: `${aggAngle.pct}% · ${angleEvidence}`, strong: true },
            ') — monitor over more rounds and consider mixing passive holds if opponents pre-flash chokes.',
          ])
        : buildSegments([
            'Early forward-peek skew in this limited sample — ',
            { text: `${aggAngle.pct}% (${angleEvidence})`, strong: true },
            ' came from early forward peeks; test opening flash or smoke on main chokes while monitoring whether the aggression repeats.',
          ])
    } else if (angleKey === 'passive') {
      angleBuilt = isSelfScout
        ? buildSegments([
            'Observed holds leaned deep or late in this limited sample (',
            { text: `${pasAngle.pct}% · ${angleEvidence}`, strong: true },
            ') — track across more rounds so opponents cannot hold all recon utility exclusively for late hits.',
          ])
        : buildSegments([
            'Deep or late holds skewed high in this limited sample — ',
            { text: `${pasAngle.pct}% (${angleEvidence})`, strong: true },
            ' avoided early forward contests; worth keeping recon or flash for late site hits, though more rounds are needed to call it a fixed style.',
          ])
    } else if (angleKey === 'off_angle') {
      angleBuilt = isSelfScout
        ? buildSegments([
            'Off-angle looks appeared in ',
            { text: `${offAngle.pct}% (${angleEvidence})`, strong: true },
            ' of this limited sample; vary setups between rounds so opponents cannot pre-clear the same pocket.',
          ])
        : buildSegments([
            'Off-angle setups appeared in ',
            { text: `${offAngle.pct}% (${angleEvidence})`, strong: true },
            ' of this limited sample — clear non-default pockets in pairs while monitoring if this repeats across matches.',
          ])
    } else {
      angleBuilt = buildSegments([
        'Mixed angles in this limited sample (',
        { text: mixSummary, strong: true },
        isSelfScout
          ? ') — monitor across more matches whether opponents begin reading any specific depth.'
          : ') — keep testing layered utility until a clearer tendency emerges over more rounds.',
      ])
    }
  } else if (angleKey === 'aggressive') {
    angleBuilt = isSelfScout
      ? buildSegments([
          `Established forward-peek habit across ${angleMatches} matches — `,
          { text: `${aggAngle.pct}% (${angleEvidence})`, strong: true },
          ' are early forward looks; mix in deeper holds so opponents cannot script barrier-drop utility.',
        ])
      : buildSegments([
          `Established aggressive profile across ${angleMatches} matches — `,
          { text: `${aggAngle.pct}% (${angleEvidence})`, strong: true },
          ' come from early forward peeks; open rounds with flash or smoke on main chokes rather than slow-defaulting.',
        ])
  } else if (angleKey === 'passive') {
    angleBuilt = isSelfScout
      ? buildSegments([
          `Established deep-hold habit across ${angleMatches} matches — `,
          { text: `${pasAngle.pct}% (${angleEvidence})`, strong: true },
          ' play deep site or late holds; mix in occasional early peeks so opponents cannot save all recon for late hits.',
        ])
      : buildSegments([
          `Established passive hold profile across ${angleMatches} matches — `,
          { text: `${pasAngle.pct}% (${angleEvidence})`, strong: true },
          ' play deep site or late holds; preserve recon drone, dart, or flash for late site hits rather than spending utility early.',
        ])
  } else if (angleKey === 'off_angle') {
    angleBuilt = isSelfScout
      ? buildSegments([
          `Established off-angle pattern across ${angleMatches} matches — `,
          { text: `${offAngle.pct}% (${angleEvidence})`, strong: true },
          ' use cross-angles; rotate pockets across rounds to prevent pre-clearing.',
        ])
      : buildSegments([
          `Established off-angle tendency across ${angleMatches} matches — `,
          { text: `${offAngle.pct}% (${angleEvidence})`, strong: true },
          ' are exposed cross-angles; clear non-default pockets with utility and swing in pairs.',
        ])
  } else {
    angleBuilt = buildSegments([
      `Balanced angle mix across ${angleMatches} matches (`,
      { text: mixSummary, strong: true },
      isSelfScout
        ? ') — varied depths make timing harder for opponents to script.'
        : ') — vary default utility timing across rounds since no single depth dominates.',
    ])
  }

  takeaways.push({
    id: 'angle-tendency',
    category: 'ANGLE TENDENCY',
    accentColor: angleAccent,
    sampleSize: totalRounds,
    isLowSample: totalRounds < SMALL_SAMPLE_SIZE,
    evidenceLabel: angleEvidence,
    segments: angleBuilt.segments,
    text: angleBuilt.text,
    rounds: dedupeSortedRounds(angleRounds),
    ...angleFields,
  })

  const impactById = {
    'weak-anchor': 1.8,
    'primary-hold': 1.25,
  }
  const confidenceRank = {
    established: 3,
    emerging: 2,
    observed_once: 1,
    insufficient: 0,
  }

  return takeaways
    .sort((a, b) => {
      const tierDifference =
        (confidenceRank[b.confidenceTier] || 0) - (confidenceRank[a.confidenceTier] || 0)
      if (tierDifference !== 0) return tierDifference
      const evidenceImpact =
        b.confidence.score * (impactById[b.id] || 1) -
        a.confidence.score * (impactById[a.id] || 1)
      if (evidenceImpact !== 0) return evidenceImpact
      return (impactById[b.id] || 1) - (impactById[a.id] || 1)
    })
}

/**
 * Formats Coaching Takeaways as clean Discord/Notion bulleted Markdown.
 */
export function formatTakeawaysMarkdown({
  takeaways = [],
  opponentName = '',
  matchCount = 1,
  selectedMap = '',
  sideLabel = '',
  totalRounds = 0,
  opNoun = 'sniper round',
  scoutMode = 'opponent',
} = {}) {
  if (!Array.isArray(takeaways) || takeaways.length === 0) return ''
  const isSelfScout = String(scoutMode).trim().toLowerCase() === 'self'

  const seriesPart = matchCount > 1 ? `${matchCount}-Match Series` : null
  const scopeHeader = [
    opponentName,
    seriesPart,
    [selectedMap, sideLabel].filter(Boolean).join(' '),
  ]
    .filter(Boolean)
    .join(' · ')
  const primaryTakeaways = takeaways.filter((item) => !item.isWatchlist)
  const watchlistTakeaways = takeaways.filter((item) => item.isWatchlist)
  const title = isSelfScout
    ? `**Self-Scout Report — ${opponentName || 'Your Team'}**`
    : `**${scopeHeader || 'Parallax'} · Coaching Takeaways** (${totalRounds} ${pluralize(
        totalRounds,
        opNoun,
      )})`
  const lines = [title, '', `### ${isSelfScout ? 'Self-Scout Action Plan' : 'Coaching Takeaways'}`]

  primaryTakeaways.forEach((item) => {
    const proof =
      Array.isArray(item.rounds) && item.rounds.length > 0
        ? ` (${item.rounds.map((r) => `R${r.roundNumber}`).join(' · ')})`
        : ''
    const ci = item.ci95 ? ` · 95% CI ${item.ci95.lowerPct}–${item.ci95.upperPct}%` : ''
    lines.push(`- **${item.category} (${item.evidenceLabel}${isSelfScout ? ci : ''}):** ${item.text}${proof}`)
  })

  if (isSelfScout && watchlistTakeaways.length > 0) {
    lines.push('', '### Observed once — investigate further')
    watchlistTakeaways.forEach((item) => {
      const proof =
        Array.isArray(item.rounds) && item.rounds.length > 0
          ? ` (${item.rounds.map((r) => `R${r.roundNumber}`).join(' · ')})`
          : ''
      const ci = item.ci95 ? ` · 95% CI ${item.ci95.lowerPct}–${item.ci95.upperPct}%` : ''
      lines.push(`- **${item.category} (${item.evidenceLabel}${ci}):** ${item.text}${proof}`)
    })
  } else if (!isSelfScout) {
    watchlistTakeaways.forEach((item) => {
      const proof =
        Array.isArray(item.rounds) && item.rounds.length > 0
          ? ` (${item.rounds.map((r) => `R${r.roundNumber}`).join(' · ')})`
          : ''
      lines.push(`- **${item.category} (${item.evidenceLabel}):** ${item.text}${proof}`)
    })
  }

  return lines.join('\n')
}
