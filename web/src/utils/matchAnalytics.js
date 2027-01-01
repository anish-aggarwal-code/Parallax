import { ANGLE_LABELS, ANGLE_TYPES, classifyAngleAggression } from './angleClassifier.js'
import { summarizeCounterPlayBreakdown } from './counterPlayEngine.js'
import {
  getCounterTeamAgents,
  resolveRoundPositionProvenance,
  resolveRoundTimingAndPhase,
} from '../data/dataAdapter.js'

const ALL_FILTERS = { map: 'ALL', side: 'ALL', weaponFilter: 'ALL', economyTier: 'ALL' }
const DUEL_OUTCOMES = ['kill', 'death', 'trade']
const OP_DEATH_OUTCOMES = ['death', 'trade']
const CANONICAL_WEAPONS = ['operator', 'outlaw', 'marshal', 'tour_de_force']
const WEAPON_LABELS = {
  operator: 'Operator',
  outlaw: 'Outlaw',
  marshal: 'Marshal',
  tour_de_force: 'Tour de Force',
}
const CANONICAL_ECONOMY_TIERS = ['eco', 'force', 'bonus', 'full_buy']
const ECONOMY_TIER_LABELS = {
  eco: 'Eco',
  force: 'Force',
  bonus: 'Bonus',
  full_buy: 'Full Buy',
}

// Denominators below this are flagged so coaches can weigh the evidence
export const SMALL_SAMPLE_SIZE = 4

function normalized(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function matchesFilter(value, filterValue) {
  const filter = normalized(filterValue)
  return !filter || filter === 'all' || filter === 'both' || normalized(value) === filter
}

function parseWeaponToken(raw) {
  if (raw === undefined || raw === null) return null
  const token = String(raw)
    .trim()
    .toLowerCase()
    .replace(/^(damagedealtsource|weapon|ability)[-_: ]+/g, '')
    .replace(/[\s_-]+/g, ' ')
    .trim()
  if (!token || token.includes('headhunter') || token.includes('head hunter')) return null
  const words = token.split(' ')
  if (token === 'operator' || words.includes('operator')) return 'operator'
  if (token === 'outlaw' || words.includes('outlaw')) return 'outlaw'
  if (token === 'marshal' || words.includes('marshal')) return 'marshal'
  const compact = token.replace(/\s+/g, '')
  if (token === 'tour de force' || token.includes('tour de force') || compact.includes('tourdeforce')) {
    return 'tour_de_force'
  }
  return null
}

function parseEconomyTierToken(raw) {
  if (raw === undefined || raw === null) return null
  const token = String(raw).trim().toLowerCase().replace(/[\s-]+/g, '_')
  const aliases = {
    eco: 'eco',
    save: 'eco',
    pistol: 'eco',
    force: 'force',
    force_buy: 'force',
    half_buy: 'force',
    bonus: 'bonus',
    full_buy: 'full_buy',
    full: 'full_buy',
    buy: 'full_buy',
  }
  return aliases[token] || null
}

export function getRoundSniperWeapon(round) {
  return parseWeaponToken(round?.sniperWeapon) || 'operator'
}

export function getRoundEconomyTier(round) {
  const explicit = parseEconomyTierToken(round?.economyTier)
  if (explicit) return explicit
  const weapon = getRoundSniperWeapon(round)
  if (weapon === 'outlaw') return 'force'
  if (weapon === 'marshal') {
    const rn = Number(round?.roundNumber)
    return rn === 1 || rn === 13 ? 'eco' : 'force'
  }
  return 'full_buy'
}

function isWildcardFilter(value) {
  const token = normalized(value)
  return !token || token === 'all' || token === 'both'
}

function getFilteredRounds(matchData, filters = ALL_FILTERS) {
  const rounds = Array.isArray(matchData?.rounds) ? matchData.rounds : []
  const {
    map = 'ALL',
    side = 'ALL',
    weaponFilter = 'ALL',
    economyTier = 'ALL',
  } = filters || ALL_FILTERS
  const canonicalWeaponFilter = isWildcardFilter(weaponFilter)
    ? null
    : parseWeaponToken(weaponFilter) || '__invalid__'
  const canonicalTierFilter = isWildcardFilter(economyTier)
    ? null
    : parseEconomyTierToken(economyTier) || '__invalid__'

  return rounds.filter((round) => {
    if (!matchesFilter(round?.map, map) || !matchesFilter(round?.side, side)) {
      return false
    }
    if (canonicalWeaponFilter && getRoundSniperWeapon(round) !== canonicalWeaponFilter) {
      return false
    }
    if (canonicalTierFilter && getRoundEconomyTier(round) !== canonicalTierFilter) {
      return false
    }
    return true
  })
}

function isOpeningPhase(round) {
  return ['opening', 'early'].includes(normalized(round?.phase))
}

function hasHeroDrop(round) {
  const weapon = getRoundSniperWeapon(round)
  if (weapon === 'marshal' || weapon === 'tour_de_force') return false
  if (round?.heroDrop && typeof round.heroDrop === 'object') {
    const dropped = parseWeaponToken(round.heroDrop.droppedWeapon)
    if (dropped && dropped !== 'operator' && dropped !== 'outlaw') return false
    return true
  }
  return round?.heroDrop === true || ['hero-drop', 'hero drop'].includes(normalized(round?.economy))
}

function hasContact(round) {
  return normalized(round?.outcome) !== 'no contact'
}

function countOutcome(rounds, outcome) {
  const expected = normalized(outcome)
  return rounds.filter((round) => normalized(round?.outcome) === expected).length
}

function getDuelRate(rounds) {
  const kills = countOutcome(rounds, 'kill')
  const deaths = countOutcome(rounds, 'death')
  const trades = countOutcome(rounds, 'trade')
  const attempts = kills + deaths + trades
  return attempts === 0 ? null : ((kills + trades * 0.5) / attempts) * 100
}

function toPercentage(numerator, denominator) {
  return denominator === 0 ? null : (numerator / denominator) * 100
}

function average(values) {
  const validValues = values.filter(Number.isFinite)
  if (validValues.length === 0) return null
  return validValues.reduce((total, value) => total + value, 0) / validValues.length
}

function rounded(value, places = 1) {
  return value === null ? null : Number(value.toFixed(places))
}

function getTopThreat(rounds, key) {
  const groups = new Map()
  for (const round of rounds) {
    const value = round?.[key]
    if (typeof value !== 'string' || !value.trim()) continue
    const groupKey = normalized(value)
    const group = groups.get(groupKey) || { value, kills: 0, rounds: 0 }
    group.rounds += 1
    if (normalized(round?.outcome) === 'kill') group.kills += 1
    groups.set(groupKey, group)
  }

  const best = [...groups.values()].sort(
    (left, right) => right.kills - left.kills || right.rounds - left.rounds,
  )[0]
  return best?.value ?? null
}

function getSideCounts(rounds) {
  const counts = { attack: 0, defense: 0 }
  for (const round of rounds) {
    const side = normalized(round?.side)
    if (side === 'attack') counts.attack += 1
    if (side === 'defense') counts.defense += 1
  }
  return counts
}

export function getMatchSummary(matchData, filters = ALL_FILTERS) {
  const rounds = getFilteredRounds(matchData, filters)
  const openingRounds = rounds.filter(isOpeningPhase)
  const openingContactTimes = openingRounds
    .filter(hasContact)
    .map((round) => round?.timeSec)
    .filter(Number.isFinite)
  const sideCounts = getSideCounts(rounds)

  return {
    totalOpRounds: rounds.length,
    openingDuelWinRate: rounded(getDuelRate(openingRounds)),
    avgFirstContactSec: rounded(average(openingContactTimes)),
    heroDropCount: rounds.filter(hasHeroDrop).length,
    defenseSharePct: rounded(toPercentage(sideCounts.defense, rounds.length)),
    attackSharePct: rounded(toPercentage(sideCounts.attack, rounds.length)),
    topThreatMap: getTopThreat(rounds, 'map'),
    topThreatSide: getTopThreat(rounds, 'side'),
    positionProvenance: buildPositionProvenance(rounds),
  }
}

export function getSniperProfiles(matchData, filters = ALL_FILTERS) {
  const snipers = Array.isArray(matchData?.snipers) ? matchData.snipers : []
  const allRounds = Array.isArray(matchData?.rounds) ? matchData.rounds : []
  const selectedRounds = getFilteredRounds(matchData, filters)
  const primarySniperId = snipers.reduce((primaryId, sniper) => {
    if (primaryId === null) return sniper?.playerId ?? null
    const currentCount = allRounds.filter((round) => round?.sniperId === sniper?.playerId).length
    const primaryCount = allRounds.filter((round) => round?.sniperId === primaryId).length
    return currentCount > primaryCount ? sniper?.playerId : primaryId
  }, null)

  return snipers.map((sniper) => {
    const rounds = selectedRounds.filter((round) => round?.sniperId === sniper?.playerId)
    const openingRounds = rounds.filter(isOpeningPhase)
    const contactRounds = rounds.filter(hasContact)
    const kills = countOutcome(rounds, 'kill')
    const deaths = countOutcome(rounds, 'death')
    const winRate = getDuelRate(rounds)
    const openingWinRate = getDuelRate(openingRounds)
    const phaseCounts = new Map()

    for (const round of rounds) {
      if (typeof round?.phase !== 'string' || !round.phase.trim()) continue
      const phaseKey = normalized(round.phase)
      const current = phaseCounts.get(phaseKey)
      if (current) current.count += 1
      else phaseCounts.set(phaseKey, { value: round.phase, count: 1 })
    }

    const favoritePhase = [...phaseCounts.values()].sort((left, right) => right.count - left.count)[0]
    const winRateForScore = winRate ?? 0
    const openingRateForScore = openingWinRate ?? winRateForScore

    return {
      ...sniper,
      opRounds: rounds.length,
      kills,
      deaths,
      winRate: rounded(winRate),
      attackRounds: rounds.filter((round) => normalized(round?.side) === 'attack').length,
      defenseRounds: rounds.filter((round) => normalized(round?.side) === 'defense').length,
      avgContactSec: rounded(average(contactRounds.map((round) => round?.timeSec).filter(Number.isFinite))),
      heroDropRounds: rounds.filter(hasHeroDrop).length,
      favoritePhase: favoritePhase?.value ?? null,
      threatScore:
        rounds.length === 0
          ? 0
          : Math.max(0, Math.min(100, Math.round(winRateForScore * 0.7 + openingRateForScore * 0.3))),
      isPrimary: sniper?.playerId === primarySniperId,
    }
  })
}

export function getMapBreakdown(matchData) {
  const rounds = Array.isArray(matchData?.rounds) ? matchData.rounds : []
  const metaMaps = Array.isArray(matchData?.meta?.maps) ? matchData.meta.maps : []
  const maps = [...new Set([...metaMaps, ...rounds.map((round) => round?.map)].filter(
    (map) => typeof map === 'string' && map.trim(),
  ))]

  return maps.map((map) => {
    const mapRounds = rounds.filter((round) => normalized(round?.map) === normalized(map))
    const openingRounds = mapRounds.filter(isOpeningPhase)
    const sides = getSideCounts(mapRounds)

    return {
      map,
      totalOpRounds: mapRounds.length,
      defenseRounds: sides.defense,
      attackRounds: sides.attack,
      earlyPeekPct: rounded(toPercentage(openingRounds.length, mapRounds.length)),
      heroDropCount: mapRounds.filter(hasHeroDrop).length,
      winRate: rounded(getDuelRate(mapRounds)),
    }
  })
}

export function getCoachTakeaways(matchData, filters = ALL_FILTERS) {
  const rounds = getFilteredRounds(matchData, filters)
  const summary = getMatchSummary(matchData, filters)
  const sideCounts = getSideCounts(rounds)
  const sideTotal = sideCounts.attack + sideCounts.defense
  let sideCallout = 'No Attack/Defense Operator rounds match the current filters.'

  if (sideTotal > 0 && sideCounts.attack === sideCounts.defense) {
    sideCallout = `The Op side split is even: ${sideCounts.attack} Attack and ${sideCounts.defense} Defense rounds.`
  } else if (sideTotal > 0) {
    const dominantSide = sideCounts.attack > sideCounts.defense ? 'Attack' : 'Defense'
    const count = sideCounts.attack > sideCounts.defense ? sideCounts.attack : sideCounts.defense
    sideCallout = `${dominantSide} is the more frequent Op side (${count}/${sideTotal} rounds, ${rounded(
      toPercentage(count, sideTotal),
    )}%).`
  }

  const contactCallout =
    summary.avgFirstContactSec === null
      ? 'No opening first-contact timings are available for this filter.'
      : `Opening Op contact averages ${summary.avgFirstContactSec}s into the round, indicating an ${
          summary.avgFirstContactSec <= 20
            ? 'early-peek'
            : summary.avgFirstContactSec <= 40
              ? 'mid-round'
              : 'delayed-contact'
        } habit.`

  const heroDropCallout =
    rounds.length === 0
      ? 'No Hero-Drop Operator rounds match the current filters.'
      : summary.heroDropCount === 0
        ? 'No Hero-Drop Operator rounds were recorded in this filter.'
        : `${summary.heroDropCount}/${rounds.length} filtered Op rounds (${rounded(
            toPercentage(summary.heroDropCount, rounds.length),
          )}%) featured a Hero-Drop Operator; scout the fallback buy before contesting the angle.`

  return [sideCallout, contactCallout, heroDropCallout]
}

function getMapRoundDenominator(matchData, filters = ALL_FILTERS) {
  const { map = 'ALL', side = 'ALL', economyTier = 'ALL' } = filters || ALL_FILTERS
  const tierFilter = isWildcardFilter(economyTier) ? null : parseEconomyTierToken(economyTier)

  if (!isWildcardFilter(economyTier) && !tierFilter) return 0

  if (tierFilter) {
    const tierTotals = matchData?.meta?.roundsByEconomyTier
    if (!tierTotals || typeof tierTotals !== 'object' || Array.isArray(tierTotals)) return 0

    return Object.entries(tierTotals).reduce((total, [mapName, sideTotals]) => {
      if (!matchesFilter(mapName, map) || !sideTotals || typeof sideTotals !== 'object') return total

      return (
        total +
        ['attack', 'defense'].reduce((sideTotal, sideName) => {
          if (!matchesFilter(sideName, side)) return sideTotal
          const bucket = sideTotals[sideName]
          if (!bucket || typeof bucket !== 'object') return sideTotal
          const roundsPlayed = bucket[tierFilter]
          return sideTotal + (Number.isInteger(roundsPlayed) && roundsPlayed > 0 ? roundsPlayed : 0)
        }, 0)
      )
    }, 0)
  }

  const mapRoundTotals = matchData?.meta?.mapRoundTotals
  if (!mapRoundTotals || typeof mapRoundTotals !== 'object' || Array.isArray(mapRoundTotals)) return 0

  return Object.entries(mapRoundTotals).reduce((total, [mapName, sideTotals]) => {
    if (!matchesFilter(mapName, map) || !sideTotals || typeof sideTotals !== 'object') return total

    return (
      total +
      ['attack', 'defense'].reduce((sideTotal, sideName) => {
        if (!matchesFilter(sideName, side)) return sideTotal
        const roundsPlayed = sideTotals[sideName]
        return sideTotal + (Number.isInteger(roundsPlayed) && roundsPlayed > 0 ? roundsPlayed : 0)
      }, 0)
    )
  }, 0)
}

function isDuel(round) {
  return DUEL_OUTCOMES.includes(normalized(round?.outcome))
}

function isOpDeath(round) {
  return OP_DEATH_OUTCOMES.includes(normalized(round?.outcome))
}

// Canonical parser rule: the scouted team's opponent won, so the scouted team lost
export function isScoutedTeamLoss(round) {
  return round?.opponentWonRound === true
}

function hasDropper(round) {
  return hasHeroDrop(round) && round?.heroDrop !== null && typeof round?.heroDrop === 'object'
}

export function getRoundKey(round) {
  if (!round) return ''
  const matchPrefix = round.matchId ? `${round.matchId}-` : ''
  return `${matchPrefix}${round.map}-${round.side}-${round.roundNumber}-${round.sniperId}`
}

export function sortRounds(rounds) {
  return [...rounds].sort(
    (left, right) =>
      (left.roundNumber || 0) - (right.roundNumber || 0) ||
      String(left.matchId || '').localeCompare(String(right.matchId || '')) ||
      String(left.sniperId).localeCompare(String(right.sniperId)),
  )
}

// Two snipers (or two matches on the same map in a series) can produce distinct rounds
export function countUniqueRounds(rounds) {
  return new Set(
    rounds.map((round) => {
      const matchPrefix = round?.matchId ? `${normalized(round.matchId)}-` : ''
      return `${matchPrefix}${normalized(round?.map)}-${normalized(round?.side)}-${round?.roundNumber}`
    }),
  ).size
}

export function getOpRoundNoun(rounds) {
  return countUniqueRounds(rounds) === rounds.length ? 'Op round' : 'Op hold'
}

export function pluralize(count, noun) {
  const base = String(noun || '').trim()
  if (!base) return ''
  const singular = base.endsWith('s') && !base.endsWith('ss') ? base.slice(0, -1) : base
  return count === 1 ? singular : `${singular}s`
}

export function formatHoldPercentage(pct, count = 0) {
  if (count > 0 && Number(pct) < 1) return '<1%'
  return `${pct}%`
}

export function getVisibleHoldAreas(holdAreas, showAll = false, limit = 6) {
  const sorted = Array.isArray(holdAreas)
    ? [...holdAreas].sort(
        (a, b) =>
          (b?.count || 0) - (a?.count || 0) ||
          String(a?.area || '').localeCompare(String(b?.area || '')) ||
          String(a?.map || '').localeCompare(String(b?.map || '')),
      )
    : []
  return {
    sorted,
    hasMore: sorted.length > limit,
    visible: showAll || sorted.length <= limit ? sorted : sorted.slice(0, limit),
  }
}

export function formatSample(count, total, noun) {
  return `${count} of ${total} ${pluralize(total, noun)}`
}

export function formatKpiSamples(kpis, opNoun = 'Op round') {
  return {
    buyRate:
      kpis.totalSideRounds > 0
        ? formatSample(kpis.opBuyRounds, kpis.totalSideRounds, 'round')
        : 'round total unavailable',
    duelWin: formatSample(kpis.duelWins, kpis.duelsFought, 'duel'),
    avgKills: `${kpis.totalKills} ${pluralize(kpis.totalKills, 'kill')} in ${kpis.totalOpRounds} ${pluralize(kpis.totalOpRounds, opNoun)}`,
    opDeathLoss: formatSample(kpis.opDeathLosses, kpis.opDeaths, 'death'),
  }
}

/** Records behind each Page 3 KPI, so every number can be traced to its rounds. */
export function getKpiEvidence(matchData, filters = ALL_FILTERS) {
  const rounds = sortRounds(getFilteredRounds(matchData, filters))
  return {
    buyRate: rounds,
    duelWin: rounds.filter(isDuel),
    avgKills: rounds,
    opDeathLoss: rounds.filter(isOpDeath),
  }
}

export function getOpeningDuelSummary(matchData, filters = ALL_FILTERS) {
  const rounds = sortRounds(getFilteredRounds(matchData, filters).filter(isOpeningPhase).filter(isDuel))
  const wins = countOutcome(rounds, 'kill')
  return {
    rounds,
    wins,
    total: rounds.length,
    pct: rounds.length === 0 ? null : Math.round((wins / rounds.length) * 100),
  }
}

export function getOperatorSplit(matchData, filters = ALL_FILTERS) {
  const rounds = sortRounds(getFilteredRounds(matchData, filters))
  const snipers = Array.isArray(matchData?.snipers) ? matchData.snipers : []
  return snipers
    .map((sniper) => {
      const own = rounds.filter((round) => round?.sniperId === sniper?.playerId)
      return {
        sniperId: sniper?.playerId,
        name: sniper?.name || sniper?.playerId,
        count: own.length,
        total: rounds.length,
        rounds: own,
      }
    })
    .filter((entry) => entry.count > 0)
    .sort((left, right) => right.count - left.count)
}

export function getHoldAreas(rounds, { groupByMap = false } = {}) {
  const groups = new Map()
  for (const round of sortRounds(rounds)) {
    const area = round?.targetArea
    if (typeof area !== 'string' || !area.trim()) continue
    const cleanArea = area.trim()
    const cleanMap = groupByMap && typeof round?.map === 'string' && round.map.trim()
      ? round.map.trim()
      : null
    const key = cleanMap ? `${cleanMap}::${cleanArea}` : cleanArea
    const entry = groups.get(key) || { area: cleanArea, map: cleanMap, rounds: [] }
    entry.rounds.push(round)
    groups.set(key, entry)
  }

  return [...groups.values()]
    .map(({ area, map, rounds: areaRounds }) => ({
      area,
      ...(map ? { map } : {}),
      count: areaRounds.length,
      pct: Math.round((areaRounds.length / rounds.length) * 100),
      rounds: areaRounds,
    }))
    .sort(
      (left, right) =>
        right.count - left.count ||
        left.area.localeCompare(right.area) ||
        String(left.map || '').localeCompare(String(right.map || '')),
    )
}

export function getContactProfile(rounds) {
  const times = rounds.map((round) => round?.timeSec).filter(Number.isFinite)
  const avgTime = average(times)
  const avgSec = avgTime === null ? null : Math.round(avgTime)
  return {
    avgSec,
    sampleSize: times.length,
    profile:
      avgSec === null
        ? null
        : avgSec <= 20
          ? 'Early Peeker'
          : avgSec <= 40
            ? 'Mid-Round Hold'
            : 'Late Pre-Plant',
  }
}

export function getCounterPlayGroups(rounds) {
  const groups = new Map()
  for (const round of sortRounds(rounds)) {
    const counterPlay = round?.counterPlay
    const callout = typeof counterPlay?.callout === 'string' ? counterPlay.callout.trim() : ''
    if (!callout) continue

    const strategyType = normalized(counterPlay.strategyType) || 'utility_deny'
    const key = `${strategyType}:${callout.toLowerCase().replace(/\s+/g, ' ')}`
    const group = groups.get(key) || { key, callout, strategyType, rounds: [] }
    group.rounds.push(round)
    groups.set(key, group)
  }

  return [...groups.values()].sort(
    (left, right) => right.rounds.length - left.rounds.length || left.callout.localeCompare(right.callout),
  )
}

/** Match-level counts for the import pipeline, all expressed in distinct rounds. */
export function getRoundCoverage(matchData) {
  const rounds = Array.isArray(matchData?.rounds) ? matchData.rounds : []
  return {
    playedRounds: getMapRoundDenominator(matchData),
    opRounds: countUniqueRounds(rounds),
    heroDropRounds: countUniqueRounds(rounds.filter(hasHeroDrop)),
  }
}

export function getPage3Kpis(matchData, filters = ALL_FILTERS) {
  const rounds = getFilteredRounds(matchData, filters)
  const duelWins = countOutcome(rounds, 'kill')
  const opDeathRounds = rounds.filter(isOpDeath)
  const duelsFought = rounds.filter(isDuel).length
  const opBuyRounds = countUniqueRounds(rounds)
  const totalKills = rounds.reduce((total, round) => {
    return total + (Number.isInteger(round?.killsInRound) ? round.killsInRound : 0)
  }, 0)
  const opDeathLosses = opDeathRounds.filter(isScoutedTeamLoss).length
  const totalSideRounds = getMapRoundDenominator(matchData, filters)

  return {
    buyRatePct: totalSideRounds === 0 ? 0 : Math.round((opBuyRounds / totalSideRounds) * 100),
    opBuyRounds,
    duelWinPct: duelsFought === 0 ? 0 : Math.round((duelWins / duelsFought) * 100),
    avgKills: rounds.length === 0 ? 0 : Number((totalKills / rounds.length).toFixed(2)),
    opDeathLossPct:
      opDeathRounds.length === 0 ? 0 : Math.round((opDeathLosses / opDeathRounds.length) * 100),
    totalOpRounds: rounds.length,
    duelsFought,
    totalSideRounds,
    duelWins,
    totalKills,
    opDeaths: opDeathRounds.length,
    opDeathLosses,
  }
}

export function getMacroTendencySummary(matchData, filters = ALL_FILTERS) {
  const groupByMap = isWildcardFilter(filters?.map)
  const rounds = getFilteredRounds(matchData, filters)
  const areas = getHoldAreas(rounds, { groupByMap })
  const contact = getContactProfile(rounds)
  const dropRounds = sortRounds(rounds.filter(hasDropper))
  const anchors = new Map()
  for (const round of dropRounds) {
    const anchorArea = round.heroDrop.dropperArea
    if (typeof anchorArea !== 'string' || !anchorArea.trim()) continue
    const cleanArea = anchorArea.trim()
    const cleanMap = groupByMap && typeof round?.map === 'string' && round.map.trim()
      ? round.map.trim()
      : null
    const key = cleanMap ? `${cleanMap}::${cleanArea}` : cleanArea
    const entry = anchors.get(key) || { area: cleanArea, map: cleanMap, rounds: [] }
    entry.rounds.push(round)
    anchors.set(key, entry)
  }
  const timingSummary = buildTimingSummary(rounds, { groupByMap })
  const positionProvenance = buildPositionProvenance(rounds)
  const counterPlaySummary = summarizeCounterPlayBreakdown(rounds)
  const counterTeamAgents =
    filters?.map && !isWildcardFilter(filters.map)
      ? getCounterTeamAgents(matchData, filters.map)
      : matchData?.meta?.counterTeamAgents || {}

  return {
    totalRounds: rounds.length,
    topAngles: areas.slice(0, 3),
    otherAreaCount: Math.max(0, areas.length - 3),
    avgContactTimeSec: contact.avgSec,
    contactSampleSize: contact.sampleSize,
    aggressionProfile: contact.profile,
    heroDropTotal: dropRounds.length,
    weakAnchorAreas: [...anchors.values()]
      .map(({ area, map, rounds: areaRounds }) => ({
        area,
        ...(map ? { map } : {}),
        count: areaRounds.length,
        rounds: areaRounds,
      }))
      .sort(
        (left, right) =>
          right.count - left.count ||
          left.area.localeCompare(right.area) ||
          String(left.map || '').localeCompare(String(right.map || '')),
      ),
    angleBreakdown: buildAngleBreakdown(rounds),
    knownTimingRounds: timingSummary.knownTimingRounds,
    timingBreakdown: timingSummary.timingBreakdown,
    windowComparison: timingSummary.windowComparison,
    positionProvenance,
    counterPlaySummary,
    counterTeamAgents,
  }
}

export function getCounterPlaySummary(matchData, filters = ALL_FILTERS) {
  return summarizeCounterPlayBreakdown(getFilteredRounds(matchData, filters))
}

export function buildPositionProvenance(rounds) {
  const ordered = sortRounds(Array.isArray(rounds) ? rounds : [])
  const totalRounds = ordered.length
  let setupVerifiedCount = 0
  let barrierSetupCount = 0
  let abilityAndContactCount = 0
  let firstContactOnlyCount = 0
  let measuredCount = 0
  const setupVerifiedRounds = []
  const firstContactOnlyRounds = []

  for (const round of ordered) {
    const prov = resolveRoundPositionProvenance(round)
    if (prov.holdDurationMeasured === true) {
      measuredCount += 1
    }
    if (
      prov.setupPos !== null &&
      (prov.positionBasis === 'setup_and_contact' ||
        prov.positionBasis === 'ability_and_contact')
    ) {
      setupVerifiedCount += 1
      setupVerifiedRounds.push(round)
      if (prov.positionBasis === 'ability_and_contact') {
        abilityAndContactCount += 1
      } else {
        barrierSetupCount += 1
      }
    } else {
      firstContactOnlyCount += 1
      firstContactOnlyRounds.push(round)
    }
  }

  const holdDurationMeasured = totalRounds > 0 && measuredCount === totalRounds
  let mode
  let summaryText

  if (totalRounds === 0) {
    mode = 'first_contact_only'
    summaryText = 'No sniper rounds match the current filter.'
  } else if (setupVerifiedCount === 0) {
    mode = 'first_contact_only'
    summaryText =
      'Positions reflect first-contact events (initial setup & hold duration not logged in event-only GRID feeds).'
  } else if (setupVerifiedCount === totalRounds) {
    mode = 'setup_verified'
    summaryText = holdDurationMeasured
      ? `Verified pre-contact setup and combat coordinates recorded across all ${totalRounds} rounds.`
      : `Barrier-drop setup and first-contact coordinates recorded across all ${totalRounds} rounds (continuous static hold duration not directly timed).`
  } else {
    mode = 'mixed'
    summaryText = `${setupVerifiedCount} of ${totalRounds} rounds include pre-contact setup coordinates; ${firstContactOnlyCount} rely solely on first-contact combat events (static hold duration not directly measured).`
  }

  return {
    mode,
    setupVerifiedCount,
    barrierSetupCount,
    abilityAndContactCount,
    firstContactOnlyCount,
    totalRounds,
    holdDurationMeasured,
    summaryText,
    setupVerifiedRounds,
    firstContactOnlyRounds,
  }
}

export function getPositionProvenanceSummary(matchData, filters = ALL_FILTERS) {
  return buildPositionProvenance(getFilteredRounds(matchData, filters))
}

const TIMING_BUCKETS = [
  {
    id: 'early_0_20',
    key: 'early_0_20',
    windowKey: '0_20',
    label: 'Opening (0–20s)',
    shortLabel: '0–20s',
  },
  {
    id: 'mid_20_40',
    key: 'mid_20_40',
    windowKey: '20_40',
    label: 'Mid-Round (20–40s)',
    shortLabel: '20–40s',
  },
  {
    id: 'late_40_plus',
    key: 'late_40_plus',
    windowKey: '40_plus',
    label: 'Late Pre-Plant (40s+)',
    shortLabel: '40s+',
  },
  {
    id: 'post_plant',
    key: 'post_plant',
    windowKey: 'post_plant',
    label: 'Post-Plant',
    shortLabel: 'Post-Plant',
  },
]

function allocateRoundedPercentages(counts, total) {
  if (!total || total <= 0) return counts.map(() => 0)
  const raw = counts.map((count) => (count * 100) / total)
  const floored = raw.map((val) => Math.floor(val))
  const remainder = 100 - floored.reduce((sum, val) => sum + val, 0)
  if (remainder > 0) {
    const order = raw
      .map((val, idx) => ({ idx, rem: val - floored[idx], count: counts[idx] }))
      .sort((a, b) => b.rem - a.rem || b.count - a.count || a.idx - b.idx)
    for (let i = 0; i < remainder; i += 1) {
      floored[order[i].idx] += 1
    }
  }
  return floored
}

function buildTimingSummary(rounds, options = {}) {
  const ordered = sortRounds(Array.isArray(rounds) ? rounds : [])
  const grouped = Object.fromEntries(TIMING_BUCKETS.map((bucket) => [bucket.id, []]))
  let knownTimingRounds = 0

  for (const round of ordered) {
    const { phase, timingWindow } = resolveRoundTimingAndPhase(round)
    if (phase === 'post_plant') {
      grouped.post_plant.push(round)
      knownTimingRounds += 1
    } else if (timingWindow === '0_20') {
      grouped.early_0_20.push(round)
      knownTimingRounds += 1
    } else if (timingWindow === '20_40') {
      grouped.mid_20_40.push(round)
      knownTimingRounds += 1
    } else if (timingWindow === '40_plus') {
      grouped.late_40_plus.push(round)
      knownTimingRounds += 1
    }
  }

  const pcts = allocateRoundedPercentages(
    TIMING_BUCKETS.map((bucket) => grouped[bucket.id].length),
    knownTimingRounds,
  )

  const timingBreakdown = TIMING_BUCKETS.map((bucket, idx) => {
    const bucketRounds = grouped[bucket.id]
    const duelRounds = bucketRounds.filter(isDuel)
    const duelWins = countOutcome(bucketRounds, 'kill')
    const duelTotal = duelRounds.length
    const duelWinPct = duelTotal === 0 ? 0 : Math.round((duelWins / duelTotal) * 100)
    const holdAreas = getHoldAreas(bucketRounds, { groupByMap: Boolean(options?.groupByMap) })
    return {
      ...bucket,
      count: bucketRounds.length,
      pct: pcts[idx],
      duelWins,
      duelsFought: duelTotal,
      duelTotal,
      duelWinPct,
      dominantArea: holdAreas[0]?.area || null,
      dominantMap: holdAreas[0]?.map || null,
      holdAreas: holdAreas.slice(0, 2),
      rounds: bucketRounds,
    }
  })

  return {
    totalRounds: ordered.length,
    knownTimingRounds,
    timingBreakdown,
    windowComparison: {
      early: timingBreakdown[0],
      mid: timingBreakdown[1],
      latePrePlant: timingBreakdown[2],
      postPlant: timingBreakdown[3],
    },
  }
}

export function getTimingSummary(matchData, filters = ALL_FILTERS) {
  const groupByMap = isWildcardFilter(filters?.map)
  const rounds = getFilteredRounds(matchData, filters)
  const contact = getContactProfile(rounds)
  return {
    avgContactTimeSec: contact.avgSec,
    contactSampleSize: contact.sampleSize,
    aggressionProfile: contact.profile,
    ...buildTimingSummary(rounds, { groupByMap }),
  }
}

function buildAngleBreakdown(sortedRounds) {
  const rounds = Array.isArray(sortedRounds) ? sortedRounds : []
  const totalRounds = rounds.length
  const buckets = Object.fromEntries(ANGLE_TYPES.map((type) => [type, []]))

  for (const round of rounds) {
    const rawType = normalized(round?.angleClassification?.angleType)
    const type = ANGLE_TYPES.includes(rawType)
      ? rawType
      : classifyAngleAggression(round).angleType
    buckets[type].push(round)
  }

  const counts = ANGLE_TYPES.map((type) => buckets[type].length)
  const rawPcts = counts.map((count) => (totalRounds > 0 ? (count * 100) / totalRounds : 0))
  const flooredPcts = rawPcts.map((val) => Math.floor(val))
  const remainder = totalRounds > 0 ? 100 - flooredPcts.reduce((sum, val) => sum + val, 0) : 0
  if (remainder > 0) {
    const order = rawPcts
      .map((val, idx) => ({ idx, rem: val - flooredPcts[idx], count: counts[idx] }))
      .sort((a, b) => b.rem - a.rem || b.count - a.count || a.idx - b.idx)
    for (let i = 0; i < remainder; i += 1) {
      flooredPcts[order[i].idx] += 1
    }
  }

  return ANGLE_TYPES.map((type, idx) => {
    const groupRounds = buckets[type]
    const duelRounds = groupRounds.filter(isDuel)
    const duelWins = countOutcome(groupRounds, 'kill')
    const duelTotal = duelRounds.length
    const duelWinPct = duelTotal === 0 ? 0 : Math.round((duelWins / duelTotal) * 100)
    return {
      type,
      label: ANGLE_LABELS[type],
      count: groupRounds.length,
      pct: totalRounds === 0 ? 0 : flooredPcts[idx],
      duelWins,
      duelTotal,
      duelWinPct,
      rounds: groupRounds,
    }
  })
}

export function getAngleSummary(matchData, filters = ALL_FILTERS) {
  const rounds = sortRounds(getFilteredRounds(matchData, filters))
  return {
    totalRounds: rounds.length,
    angleBreakdown: buildAngleBreakdown(rounds),
  }
}

export function getHeroDropRounds(matchData, filters = ALL_FILTERS) {
  return getFilteredRounds(matchData, filters)
    .filter((round) => hasDropper(round))
    .sort((left, right) => left.roundNumber - right.roundNumber)
}

function summarizeRoundSubset(rounds, totalSideRounds = 0, shareDenominator = rounds.length) {
  const ordered = sortRounds(rounds)
  const uniqueBuyRounds = countUniqueRounds(ordered)
  const duelWins = countOutcome(ordered, 'kill')
  const duelsFought = ordered.filter(isDuel).length
  const opDeathRounds = ordered.filter(isOpDeath)
  const opDeathLosses = opDeathRounds.filter(isScoutedTeamLoss).length
  const totalKills = ordered.reduce((total, round) => {
    return total + (Number.isInteger(round?.killsInRound) ? round.killsInRound : 0)
  }, 0)

  return {
    count: ordered.length,
    uniqueRounds: uniqueBuyRounds,
    sharePct: shareDenominator === 0 ? 0 : Math.round((ordered.length / shareDenominator) * 100),
    buyRatePct: totalSideRounds === 0 ? 0 : Math.round((uniqueBuyRounds / totalSideRounds) * 100),
    totalSideRounds,
    duelWins,
    duelsFought,
    duelWinPct: duelsFought === 0 ? 0 : Math.round((duelWins / duelsFought) * 100),
    totalKills,
    avgKills: ordered.length === 0 ? 0 : Number((totalKills / ordered.length).toFixed(2)),
    opDeaths: opDeathRounds.length,
    opDeathLosses,
    opDeathLossPct:
      opDeathRounds.length === 0 ? 0 : Math.round((opDeathLosses / opDeathRounds.length) * 100),
    heroDropCount: ordered.filter(hasHeroDrop).length,
    rounds: ordered,
  }
}

export function getSniperWeaponBreakdown(matchData, filters = ALL_FILTERS) {
  const rounds = getFilteredRounds(matchData, filters)
  const totalSideRounds = getMapRoundDenominator(matchData, filters)
  return CANONICAL_WEAPONS.map((weapon) => {
    const weaponRounds = rounds.filter((round) => getRoundSniperWeapon(round) === weapon)
    return {
      weapon,
      label: WEAPON_LABELS[weapon],
      ...summarizeRoundSubset(weaponRounds, totalSideRounds, rounds.length),
    }
  })
}

export function getEconomyTierBreakdown(matchData, filters = ALL_FILTERS) {
  const rounds = getFilteredRounds(matchData, filters)
  return CANONICAL_ECONOMY_TIERS.map((tier) => {
    const tierRounds = rounds.filter((round) => getRoundEconomyTier(round) === tier)
    const totalTierRounds = getMapRoundDenominator(matchData, {
      ...(filters || ALL_FILTERS),
      economyTier: tier,
    })
    const weaponCounts = Object.fromEntries(
      CANONICAL_WEAPONS.map((weapon) => [
        weapon,
        tierRounds.filter((round) => getRoundSniperWeapon(round) === weapon).length,
      ]),
    )
    return {
      economyTier: tier,
      label: ECONOMY_TIER_LABELS[tier],
      weaponCounts,
      ...summarizeRoundSubset(tierRounds, totalTierRounds, rounds.length),
    }
  })
}

export function getRoundTimelineEvents(round) {
  const contactTime = Number.isFinite(round?.timeSec) ? round.timeSec : 12
  const { spikePlanted, plantTimeSec } = resolveRoundTimingAndPhase(round)
  const events = [{ type: 'setup', timeSec: 0, position: round?.position }]

  if (Number.isFinite(round?.counterPlay?.utilityTimeSec)) {
    events.push({
      type: 'utility',
      timeSec: round.counterPlay.utilityTimeSec,
      callout: round.counterPlay.callout,
      utilityType: round.counterPlay.utilityType,
      utilityPos: round.counterPlay.utilityPos,
      repeekPos: round.counterPlay.repeekPos,
    })
  }

  if (spikePlanted === true && Number.isFinite(plantTimeSec) && plantTimeSec > 0) {
    events.push({
      type: 'spike_plant',
      timeSec: plantTimeSec,
      label: 'Spike Planted',
    })
  }

  events.push({
    type: 'contact',
    timeSec: contactTime,
    outcome: round?.outcome,
    position: round?.position,
  })

  const escapeProfile = round?.escapeProfile
  const escapeTime = Number.isFinite(escapeProfile?.timeSec) ? escapeProfile.timeSec : null
  if (escapeProfile && escapeTime !== null) {
    const escapeType = normalized(escapeProfile.type)
    const hasValidEnd =
      escapeProfile.endPos &&
      Number.isFinite(escapeProfile.endPos.x) &&
      Number.isFinite(escapeProfile.endPos.y)
    if (escapeType === 'traded_death') {
      events.push({
        type: 'elimination',
        timeSec: escapeTime,
        label: 'Sniper Eliminated',
        escapeType,
      })
    } else if (hasValidEnd) {
      events.push({
        type: 'escape',
        timeSec: escapeTime,
        label: escapeProfile.label || 'Repositioned',
        escapeType,
        endPos: escapeProfile.endPos,
      })
    }
  }

  events.sort((left, right) => left.timeSec - right.timeSec)
  const maxEventTime = events.reduce((max, ev) => Math.max(max, ev.timeSec || 0), contactTime)

  return {
    durationSec: Math.max(20, Math.ceil(Math.max(contactTime + 6, maxEventTime + 5))),
    events,
  }
}

export function getActiveCounterPlay(matchData, filters = ALL_FILTERS, selectedRound = null) {
  if (selectedRound?.counterPlay) return selectedRound.counterPlay

  const counterPlan = matchData?.counterPlan
  if (!counterPlan || typeof counterPlan !== 'object' || Array.isArray(counterPlan)) return null

  const { map = 'ALL', side = 'ALL' } = filters || ALL_FILTERS
  const matchingPlans = Object.fromEntries(
    Object.entries(counterPlan).filter(([key]) => {
      const separatorIndex = key.lastIndexOf('_')
      if (separatorIndex < 0) return false
      return (
        matchesFilter(key.slice(0, separatorIndex), map) &&
        matchesFilter(key.slice(separatorIndex + 1), side)
      )
    }),
  )

  return Object.keys(matchingPlans).length > 0 ? matchingPlans : counterPlan
}

const ESCAPE_ORDER = ['dash', 'teleport', 'reposition', 'traded_death', 'held_angle']
const ESCAPE_DISPLAY_LABELS = {
  dash: 'Tailwind Dash',
  teleport: 'Rendezvous TP',
  reposition: 'Dry Fall-Back',
  traded_death: 'Traded',
  held_angle: 'Held Angle',
}

export function getMatchCount(matchData) {
  if (Number.isInteger(matchData?.meta?.matchCount) && matchData.meta.matchCount > 0) {
    return matchData.meta.matchCount
  }
  if (Array.isArray(matchData?.meta?.matches) && matchData.meta.matches.length > 0) {
    return matchData.meta.matches.length
  }
  return 1
}

export function getEscapeBreakdown(rounds) {
  const ordered = sortRounds(Array.isArray(rounds) ? rounds : [])
  const groups = new Map()
  let totalWithEscape = 0
  let mobilityCount = 0
  const mobilityRounds = []
  const mobilityTypes = new Set()

  for (const round of ordered) {
    const profile = round?.escapeProfile
    if (!profile || typeof profile !== 'object') continue
    const type = normalized(profile.type) || 'held_angle'
    const label =
      type === 'traded_death'
        ? ESCAPE_DISPLAY_LABELS.traded_death
        : (typeof profile.label === 'string' && profile.label.trim()) ||
          ESCAPE_DISPLAY_LABELS[type] ||
          type
    const isMobility = type === 'dash' || type === 'teleport'

    totalWithEscape += 1
    if (isMobility) {
      mobilityCount += 1
      mobilityRounds.push(round)
      mobilityTypes.add(type)
    }

    const entry = groups.get(type) || { id: type, label, isMobility, rounds: [] }
    entry.rounds.push(round)
    groups.set(type, entry)
  }

  const rankIndex = (id) => {
    const idx = ESCAPE_ORDER.indexOf(id)
    return idx === -1 ? ESCAPE_ORDER.length : idx
  }

  const items = [...groups.values()]
    .map((entry) => ({
      id: entry.id,
      label: entry.label,
      count: entry.rounds.length,
      pct: totalWithEscape === 0 ? 0 : Math.round((entry.rounds.length / totalWithEscape) * 100),
      isMobility: entry.isMobility,
      rounds: entry.rounds,
    }))
    .sort((left, right) => right.count - left.count || rankIndex(left.id) - rankIndex(right.id))

  return {
    totalWithEscape,
    mobilityCount,
    mobilityRatePct: totalWithEscape === 0 ? 0 : Math.round((mobilityCount / totalWithEscape) * 100),
    mobilityRounds,
    mobilityTypes: [...mobilityTypes],
    items,
  }
}