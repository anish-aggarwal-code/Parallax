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
import {
  assessStatisticalConfidence,
  countSupportingMatches,
  frameHeroDrop,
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
} = {}) {
  const sourceMatch = matchData && typeof matchData === 'object' ? matchData : { meta: {}, snipers: [], rounds: [] }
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
    const matchCount = countSupportingMatches(topAnchorRounds, scopedData?.meta?.matchCount || 1)
    const confidence = assessStatisticalConfidence({
      count: topAnchorRounds.length,
      total: resolvedHeroDrops.length,
      matchCount,
    })
    const confidenceCopy = frameHeroDrop(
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
      ...toConfidenceFields(confidence),
      confidenceSample: {
        count: topAnchorRounds.length,
        total: resolvedHeroDrops.length,
        matchCount,
      },
    })
  }

  // 2. PRIMARY HOLD — top lane(s), curated choke + comp-executable utility, contact pace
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
    const sampleStr = formatSample(heldCount, totalRounds, resolvedOpNoun)

    let parts
    if (utilCall?.kind === 'choke_tool') {
      parts = [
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
      parts = [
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
      parts = [
        'Clear ',
        { text: primaryAreaText, strong: true },
        `${pacePhrase} with directional `,
        { text: `${utilCall.agent} ${utilCall.ability}`, strong: true },
        ' + paired swing (no flush choke) — contested in ',
        { text: sampleStr, strong: true },
        '.',
      ]
    } else {
      parts = [
        'Contest ',
        { text: primaryAreaText, strong: true },
        `${pacePhrase} with directional disruption + paired swing (no flush choke) — contested in `,
        { text: sampleStr, strong: true },
        '.',
      ]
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
    })
  }

  // 1b. TIMING SPLIT — 0–20s vs 20–40s tendency comparison & late pre-plant vs post-plant split
  const timingStats = getTimingSummary(scopedData, scopedFilters)
  if (timingStats.knownTimingRounds > 0) {
    const { early, mid, latePrePlant, postPlant } = timingStats.windowComparison
    const totalTimed = timingStats.knownTimingRounds
    const earlyZone = early.dominantArea
    const midZone = mid.dominantArea

    let timingBuilt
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
        'Front-loaded ',
        { text: '0–20s', strong: true },
        ' pressure — ',
        { text: `${early.pct}% (${formatSample(early.count, totalTimed, resolvedOpNoun)})`, strong: true },
        ' happen in 0–20s',
        earlyZone ? ' around ' : '',
        earlyZone ? { text: earlyZone, strong: true } : null,
        ...midComparison,
        '; invest opening utility immediately at barrier drop.',
      ])
    } else if (mid.count > early.count && mid.count > 0) {
      timingBuilt = buildSegments([
        'Delayed ',
        { text: '20–40s', strong: true },
        ' tendency — ',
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
        'Balanced ',
        { text: '0–20s vs 20–40s', strong: true },
        ' tempo — ',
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
        'Late-round contact profile — ',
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

    const openingParts = highConversion
      ? [
          'Avoid dry 1v1 peeks — their snipers won ',
          { text: `${duelSample} (${winPct}%)`, strong: true },
          '; force utility or double-swing trades.',
        ]
      : [
          'Pressure early sniper angles — their snipers only converted ',
          { text: `${duelSample} (${winPct}%)`, strong: true },
          '.',
        ]

    if (hasClearMobility) {
      openingParts.push(
        ' Respect post-shot mobility — ',
        { text: mobilityWho, strong: true },
        ' escaped via ',
        { text: mobilityVerb, strong: true },
        ' in ',
        { text: `${mobilitySample} exits`, strong: true },
        '; pair flash with an immediate trade swing rather than dry baiting.',
      )
    }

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
    })
  } else if (hasClearMobility) {
    const mobEvidence = formatSample(
      escapeStats.mobilityCount,
      escapeStats.totalWithEscape,
      'escaped duel',
    )
    const s = buildSegments([
      'Respect post-shot mobility — ',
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
    const econSample = formatSample(
      lowEconRounds.length,
      denominator,
      lowTotalPlayed > 0 ? 'non-Full-Buy round' : resolvedOpNoun,
    )
    const tierClause = `${formatList(lowTierNames)} rounds`

    const s = buildSegments([
      'Expect ',
      { text: formatList(threatWeapons), strong: true },
      ' pressure on ',
      { text: tierClause, strong: true },
      ` (`,
      { text: econSample, strong: true },
      '), not just Full Buys.',
    ])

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
    })
  } else if (activeEconRows.length > 0) {
    const topTier = activeEconRows.slice().sort((a, b) => b.count - a.count)[0]
    const tierName = ECONOMY_TIER_LABELS[topTier.economyTier] || topTier.label || topTier.economyTier
    const tierWeapons = resolvedWeaponBreakdown
      .filter((w) => (w?.count || 0) > 0)
      .map((w) => w.label || SNIPER_WEAPON_LABELS[w.weapon] || w.weapon)
    const weaponLabelPhrase = tierWeapons.length > 0 ? `the ${formatList(tierWeapons)}` : 'the sniper'
    const hasSideTierTotal = (topTier.totalSideRounds || 0) > 0
    const denominator = hasSideTierTotal ? topTier.totalSideRounds : totalRounds
    const econSample = hasSideTierTotal
      ? `${formatSample(topTier.count, topTier.totalSideRounds, `${tierName} round`)} (${topTier.buyRatePct}%)`
      : formatSample(topTier.count, totalRounds, resolvedOpNoun)

    const s = hasSideTierTotal
      ? buildSegments([
          'Highest sniper trigger is on ',
          { text: tierName, strong: true },
          ' rounds (',
          { text: econSample, strong: true },
          `) — break their economy to deny ${weaponLabelPhrase}.`,
        ])
      : buildSegments([
          'Sniper buys stay locked to ',
          { text: `${tierName}s`, strong: true },
          ' (',
          { text: econSample, strong: true },
          `, ${resolvedKpis.buyRatePct}% half buy rate) — breaking economy denies ${weaponLabelPhrase}.`,
        ])

    takeaways.push({
      id: 'economy-trigger',
      category: 'ECONOMY TRIGGER',
      accentColor: '#38BDF8',
      sampleSize: denominator,
      isLowSample: denominator < SMALL_SAMPLE_SIZE,
      evidenceLabel: hasSideTierTotal
        ? formatSample(topTier.count, topTier.totalSideRounds, `${tierName} round`)
        : econSample,
      segments: s.segments,
      text: s.text,
      rounds: dedupeSortedRounds(topTier.rounds || []),
    })
  }

  // 5. WIN CONDITION (sniper-death loss >= 65%) OR SNIPER SPLIT (2+ snipers)
  const opDeathRounds = dedupeSortedRounds(kpiEvidence.opDeathLoss || [])
  const opDeaths = resolvedKpis?.opDeaths ?? opDeathRounds.length
  const opDeathLosses = resolvedKpis?.opDeathLosses ?? 0
  const opDeathLossPct = resolvedKpis?.opDeathLossPct ?? 0

  if (opDeaths >= 1 && opDeathLossPct >= 65) {
    const deathSample = formatSample(opDeathLosses, opDeaths, 'round')
    const s = buildSegments([
      'Eliminating the sniper breaks their round — they lost ',
      { text: `${deathSample} (${opDeathLossPct}%)`, strong: true },
      ' when their sniper died.',
    ])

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
    })
  } else if (resolvedSplit.length >= 2) {
    const p1 = resolvedSplit[0]
    const p2 = resolvedSplit[1]
    const p1Pct = Math.round((p1.count / Math.max(1, p1.total)) * 100)
    const p2Pct = Math.round((p2.count / Math.max(1, p2.total)) * 100)
    const splitSample = `${resolvedSplit.length} snipers · ${totalRounds} ${pluralize(totalRounds, 'rd')}`

    const s = buildSegments([
      'Dual-sniper setup — prep for both ',
      { text: `${p1.name} (${p1Pct}%)`, strong: true },
      ' and ',
      { text: `${p2.name} (${p2Pct}%)`, strong: true },
      ' rather than tracking one player.',
    ])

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
  let angleBuilt

  if (aggAngle.pct >= 50) {
    const sample = formatSample(aggAngle.count, totalRounds, resolvedOpNoun)
    angleAccent = '#F87171'
    angleEvidence = sample
    angleRounds = aggAngle.rounds
    angleBuilt = buildSegments([
      'Aggressive forward profile — ',
      { text: `${aggAngle.pct}% (${sample})`, strong: true },
      ' are early forward peeks; open rounds with flash/smoke on main chokes to punish early lines instead of slow-defaulting.',
    ])
  } else if (pasAngle.pct >= 50) {
    const sample = formatSample(pasAngle.count, totalRounds, resolvedOpNoun)
    angleAccent = '#38BDF8'
    angleEvidence = sample
    angleRounds = pasAngle.rounds
    angleBuilt = buildSegments([
      'Passive pixel-hold profile — ',
      { text: `${pasAngle.pct}% (${sample})`, strong: true },
      ' are deep site or late holds; save recon drone, dart, or flash for late site hits rather than burning utility early.',
    ])
  } else if (offAngle.pct >= 25) {
    const sample = formatSample(offAngle.count, totalRounds, resolvedOpNoun)
    angleAccent = '#F59E0B'
    angleEvidence = sample
    angleRounds = offAngle.rounds
    angleBuilt = buildSegments([
      'Frequent off-angle trapper — ',
      { text: `${offAngle.pct}% (${sample})`, strong: true },
      ' are exposed cross-angles; clear non-default pockets with utility and swing in pairs to force trades.',
    ])
  } else {
    angleBuilt = buildSegments([
      'Mixed angle profile (',
      {
        text: `${aggAngle.pct}% Aggressive · ${pasAngle.pct}% Passive · ${offAngle.pct}% Off-angle`,
        strong: true,
      },
      ') — vary default timing so they cannot script early peeks or late pixel holds.',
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
    .map((takeaway) => {
      if (takeaway.confidenceTier) return takeaway
      const supportingRounds = Array.isArray(takeaway.rounds) ? takeaway.rounds : []
      const matchCount = countSupportingMatches(
        supportingRounds,
        scopedData?.meta?.matchCount || 1,
      )
      const confidence = assessStatisticalConfidence({
        count: supportingRounds.length,
        total: totalRounds,
        matchCount,
      })
      return {
        ...takeaway,
        ...toConfidenceFields(confidence),
        confidenceSample: {
          count: supportingRounds.length,
          total: totalRounds,
          matchCount,
        },
      }
    })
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
} = {}) {
  if (!Array.isArray(takeaways) || takeaways.length === 0) return ''

  const seriesPart = matchCount > 1 ? `${matchCount}-Match Series` : null
  const scopeHeader = [
    opponentName,
    seriesPart,
    [selectedMap, sideLabel].filter(Boolean).join(' '),
  ]
    .filter(Boolean)
    .join(' · ')
  const lines = [
    `**${scopeHeader || 'Parallax'} · Coaching Takeaways** (${totalRounds} ${pluralize(
      totalRounds,
      opNoun,
    )})`,
  ]

  takeaways.forEach((item) => {
    const proof =
      Array.isArray(item.rounds) && item.rounds.length > 0
        ? ` (${item.rounds.map((r) => `R${r.roundNumber}`).join(' · ')})`
        : ''
    lines.push(`- **${item.category} (${item.evidenceLabel}):** ${item.text}${proof}`)
  })

  return lines.join('\n')
}
