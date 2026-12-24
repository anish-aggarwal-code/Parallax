const ALL_FILTERS = { map: 'ALL', side: 'ALL' }

function normalized(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function matchesFilter(value, filterValue) {
  const filter = normalized(filterValue)
  return !filter || filter === 'all' || filter === 'both' || normalized(value) === filter
}

function getFilteredRounds(matchData, filters = ALL_FILTERS) {
  const rounds = Array.isArray(matchData?.rounds) ? matchData.rounds : []
  const { map = 'ALL', side = 'ALL' } = filters || ALL_FILTERS
  return rounds.filter((round) => matchesFilter(round?.map, map) && matchesFilter(round?.side, side))
}

function isOpeningPhase(round) {
  return ['opening', 'early'].includes(normalized(round?.phase))
}

function hasHeroDrop(round) {
  return (
    round?.heroDrop === true ||
    (round?.heroDrop !== null && typeof round?.heroDrop === 'object') ||
    ['hero-drop', 'hero drop'].includes(normalized(round?.economy))
  )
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
          summary.avgFirstContactSec <= 15 ? 'early-peek' : 'delayed-contact'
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
  const mapRoundTotals = matchData?.meta?.mapRoundTotals
  if (!mapRoundTotals || typeof mapRoundTotals !== 'object' || Array.isArray(mapRoundTotals)) return 0

  const { map = 'ALL', side = 'ALL' } = filters || ALL_FILTERS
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

export function getPage3Kpis(matchData, filters = ALL_FILTERS) {
  const rounds = getFilteredRounds(matchData, filters)
  const duelWins = countOutcome(rounds, 'kill')
  const opDeathRounds = rounds.filter((round) =>
    ['death', 'trade'].includes(normalized(round?.outcome)),
  )
  const duelsFought = rounds.filter((round) =>
    ['kill', 'death', 'trade'].includes(normalized(round?.outcome)),
  ).length
  const totalKills = rounds.reduce((total, round) => {
    return total + (Number.isInteger(round?.killsInRound) ? round.killsInRound : 0)
  }, 0)
  const opDeathLosses = opDeathRounds.filter((round) => round?.opponentWonRound === false).length
  const totalSideRounds = getMapRoundDenominator(matchData, filters)

  return {
    buyRatePct: totalSideRounds === 0 ? 0 : Math.round((rounds.length / totalSideRounds) * 100),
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
  const rounds = getFilteredRounds(matchData, filters)
  if (rounds.length === 0) {
    return {
      topAngles: [],
      avgContactTimeSec: null,
      aggressionProfile: null,
      weakAnchorAreas: [],
    }
  }

  const angleCounts = new Map()
  const anchorCounts = new Map()
  for (const round of rounds) {
    const area = round?.targetArea
    if (typeof area === 'string' && area.trim()) {
      const currentCount = angleCounts.get(area) || 0
      angleCounts.set(area, currentCount + 1)
    }

    const anchorArea = round?.heroDrop?.dropperArea
    if (typeof anchorArea === 'string' && anchorArea.trim()) {
      const currentCount = anchorCounts.get(anchorArea) || 0
      anchorCounts.set(anchorArea, currentCount + 1)
    }
  }

  const avgTime = average(rounds.map((round) => round?.timeSec))
  const avgContactTimeSec = avgTime === null ? null : Math.round(avgTime)
  const aggressionProfile =
    avgContactTimeSec === null
      ? null
      : avgContactTimeSec <= 14
        ? 'Early Peeker'
        : avgContactTimeSec <= 35
          ? 'Mid-Round Hold'
          : 'Late / Retake'

  return {
    topAngles: [...angleCounts.entries()]
      .map(([area, count]) => ({ area, count, pct: Math.round((count / rounds.length) * 100) }))
      .sort((left, right) => right.count - left.count)
      .slice(0, 3),
    avgContactTimeSec,
    aggressionProfile,
    weakAnchorAreas: [...anchorCounts.entries()]
      .map(([area, count]) => ({ area, count }))
      .sort((left, right) => right.count - left.count),
  }
}

export function getHeroDropRounds(matchData, filters = ALL_FILTERS) {
  return getFilteredRounds(matchData, filters)
    .filter((round) => round?.heroDrop !== null && round?.heroDrop !== undefined)
    .sort((left, right) => left.roundNumber - right.roundNumber)
}

export function getRoundTimelineEvents(round) {
  const contactTime = Number.isFinite(round?.timeSec) ? round.timeSec : 12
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

  events.push({
    type: 'contact',
    timeSec: contactTime,
    outcome: round?.outcome,
    position: round?.position,
  })
  events.sort((left, right) => left.timeSec - right.timeSec)

  return {
    durationSec: Math.max(20, Math.ceil((round?.timeSec || 12) + 6)),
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