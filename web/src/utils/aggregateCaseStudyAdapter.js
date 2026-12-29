/**
 * Pure adapter transforming strictly aggregate GRID VCT case study JSON
 * (no raw event stream or coordinates) into Parallax Board & Export view models.
 */

export function isAggregateCaseStudyData(data) {
  return Boolean(
    data &&
      typeof data === 'object' &&
      (data.dataMode === 'aggregate_vct_case_study' || data.meta?.isAggregateCaseStudy),
  )
}

export function resolveAggregateDefaultSide(caseStudyData) {
  const sides = caseStudyData?.sides
  if (!sides || typeof sides !== 'object') return 'defense'
  const defTotal = sides.Defense?.sampleSummary?.totalSniperRounds || 0
  const atkTotal = sides.Attack?.sampleSummary?.totalSniperRounds || 0
  if (defTotal > 0) return 'defense'
  if (atkTotal > 0) return 'attack'
  return 'defense'
}

export function getAggregateSideStats(caseStudyData, side = 'defense') {
  const sides = caseStudyData?.sides || {}
  const norm = String(side || '').trim().toLowerCase()
  if (norm === 'attack' && sides.Attack) return sides.Attack
  if (norm === 'defense' && sides.Defense) return sides.Defense
  return sides.Defense || sides.Attack || null
}

function buildWeaponCountsMap(dominantWeapons = []) {
  const counts = {
    operator: 0,
    outlaw: 0,
    marshal: 0,
    tour_de_force: 0,
  }
  for (const item of dominantWeapons) {
    if (item?.weapon && item.weapon in counts) {
      counts[item.weapon] = item.count || 0
    }
  }
  return counts
}

function parseTakeawaySampleSize(takeaway, sideStats) {
  const match = String(takeaway?.evidenceLabel || '').match(/\bof\s+(\d+)\b/i)
  if (match) return Number(match[1])
  if (takeaway?.id === 'weak-anchor') {
    return sideStats?.heroDropSummary?.totalHeroDrops || 0
  }
  if (takeaway?.id === 'opening-duels') {
    return sideStats?.openingDuelsSummary?.total || 0
  }
  if (takeaway?.id === 'timing-split') {
    return sideStats?.timingBreakdown?.knownTimingRounds || 0
  }
  if (takeaway?.id === 'win-condition') {
    return sideStats?.kpis?.sniperDeathLoss?.deaths || 0
  }
  return sideStats?.sampleSummary?.totalSniperRounds || 0
}

export function buildAggregateBoardView(caseStudyData, side = 'defense') {
  const sideStats = getAggregateSideStats(caseStudyData, side)
  const mapName = caseStudyData?.mapName || caseStudyData?.meta?.maps?.[0] || 'Pearl'
  const teamName = caseStudyData?.teamName || caseStudyData?.meta?.opponentTeam || 'MIBR'
  const opponentName = caseStudyData?.opponentName || caseStudyData?.meta?.vsTeam || null
  const tournament =
    caseStudyData?.tournament ||
    caseStudyData?.meta?.matchLabel ||
    'VCT Americas (GRID Match)'
  const counterTeamAgents = Array.isArray(caseStudyData?.counterTeamAgents)
    ? caseStudyData.counterTeamAgents
    : []

  if (!sideStats) {
    return null
  }

  const totalRounds = sideStats.sampleSummary?.totalSniperRounds || 0
  const totalSideRounds = sideStats.sampleSummary?.totalSideRounds || 0
  const rawKpis = sideStats.kpis || {}

  const kpis = {
    buyRatePct: rawKpis.buyRate?.pct ?? 0,
    opBuyRounds: rawKpis.buyRate?.count ?? 0,
    duelWinPct: rawKpis.duelWinRate?.pct ?? 0,
    avgKills: rawKpis.avgKills?.value ?? 0,
    opDeathLossPct: rawKpis.sniperDeathLoss?.pct ?? 0,
    totalOpRounds: totalRounds,
    duelsFought: rawKpis.duelWinRate?.total ?? 0,
    totalSideRounds,
    duelWins: rawKpis.duelWinRate?.wins ?? 0,
    totalKills: rawKpis.avgKills?.totalKills ?? 0,
    opDeaths: rawKpis.sniperDeathLoss?.deaths ?? 0,
    opDeathLosses: rawKpis.sniperDeathLoss?.losses ?? 0,
  }

  const weaponBreakdown = (sideStats.sniperArsenal || []).map((row) => ({
    ...row,
    uniqueRounds: row.count,
    totalSideRounds,
    buyRatePct: totalSideRounds > 0 ? Math.round((row.count / totalSideRounds) * 100) : 0,
    heroDropCount: 0,
    rounds: [],
  }))

  const economyBreakdown = (sideStats.economyTierBuyRates || []).map((row) => ({
    economyTier: row.economyTier,
    label: row.label,
    count: row.count,
    uniqueRounds: row.uniqueRounds,
    totalSideRounds: row.totalTierRounds || 0,
    totalTierRoundsKnown: row.totalTierRounds !== null && row.totalTierRounds !== undefined,
    buyRatePct: row.buyRatePct ?? 0,
    weaponCounts: buildWeaponCountsMap(row.dominantWeapons),
    dominantWeapons: row.dominantWeapons || [],
    rounds: [],
  }))

  const holdAreas = (sideStats.holdZoneDistribution || []).map((item) => ({
    area: item.area,
    count: item.count,
    pct: item.pct,
    rounds: [],
  }))

  const rawTiming = sideStats.timingBreakdown || {}
  const timingBuckets = (rawTiming.windows || []).map((w) => ({
    id: w.id,
    key: w.id,
    label: w.label,
    shortLabel: w.shortLabel,
    count: w.count,
    pct: w.pct,
    duelWins: w.duelWins,
    duelsFought: w.duelTotal,
    duelTotal: w.duelTotal,
    duelWinPct: w.duelWinPct,
    dominantArea: w.topZone || null,
    holdAreas: [],
    rounds: [],
  }))

  const timingSummary = {
    avgContactTimeSec: rawTiming.avgContactTimeSec ?? null,
    contactSampleSize: rawTiming.knownTimingRounds || 0,
    aggressionProfile: rawTiming.aggressionProfile ?? null,
    totalRounds,
    knownTimingRounds: rawTiming.knownTimingRounds || 0,
    timingBreakdown: timingBuckets,
    windowComparison: {
      early: timingBuckets[0] || { count: 0, pct: 0 },
      mid: timingBuckets[1] || { count: 0, pct: 0 },
      latePrePlant: timingBuckets[2] || { count: 0, pct: 0 },
      postPlant: timingBuckets[3] || { count: 0, pct: 0 },
    },
  }

  const angleBreakdown = (sideStats.angleBreakdown || []).map((a) => ({
    ...a,
    rounds: [],
  }))
  const angleSummary = {
    totalRounds,
    angleBreakdown,
  }

  const hd = sideStats.heroDropSummary || {}
  const patterns = hd.downgradePatterns || []
  const weakAnchorAreas = (hd.weakAnchorSites || []).map((site) => {
    const primaryPat = patterns[0]
    return {
      area: site.area,
      count: site.count,
      rounds: [],
      patternSummary: primaryPat
        ? `${primaryPat.dropperAgent} · Dropped ${primaryPat.droppedWeapon} → Kept ${primaryPat.keptWeapon}`
        : '',
    }
  })

  const macroTendency = {
    totalRounds,
    topAngles: holdAreas.slice(0, 3),
    otherAreaCount: Math.max(0, holdAreas.length - 3),
    avgContactTimeSec: timingSummary.avgContactTimeSec,
    contactSampleSize: timingSummary.knownTimingRounds,
    aggressionProfile: timingSummary.aggressionProfile,
    heroDropTotal: hd.totalHeroDrops || 0,
    weakAnchorAreas,
    angleBreakdown,
    knownTimingRounds: timingSummary.knownTimingRounds,
    timingBreakdown: timingBuckets,
    windowComparison: timingSummary.windowComparison,
    positionProvenance: sideStats.positionProvenanceSummary || caseStudyData.positionProvenanceSummary,
    counterTeamAgents,
  }

  const od = sideStats.openingDuelsSummary || {}
  const openingDuels = {
    wins: od.wins || 0,
    lossesOrTraded: od.lossesOrTraded || 0,
    total: od.total || 0,
    pct: od.winPct ?? null,
    rounds: [],
  }

  const operatorSplit = (sideStats.sniperShare || []).map((s) => ({
    sniperId: s.playerId || s.name,
    name: s.name,
    agent: s.agent,
    count: s.count,
    total: s.total,
    sharePct: s.sharePct,
    rounds: [],
  }))

  const takeaways = (sideStats.coachingTakeaways || []).map((item) => ({
    id: item.id,
    category: item.category,
    accentColor: item.accentColor || '#5EEAD4',
    sampleSize: parseTakeawaySampleSize(item, sideStats),
    evidenceLabel: item.evidenceLabel || '',
    segments: [{ text: item.text || '', strong: false }],
    text: item.text || '',
    rounds: [],
    confidence: item.confidence || null,
    confidenceTier: item.confidenceTier || item.confidence?.tier || null,
    confidenceLabel: item.confidenceLabel || item.confidence?.label || null,
    confidenceGuidance: item.confidenceGuidance || item.confidence?.guidance || null,
    ci95: item.ci95 || item.confidence?.ci95 || null,
    isWatchlist: Boolean(item.isWatchlist),
  }))

  return {
    teamName,
    opponentName,
    tournament,
    mapName,
    side: sideStats.side || side,
    sideLabel: sideStats.sideLabel || (String(side).toLowerCase() === 'attack' ? 'Attack' : 'Defense'),
    counterTeamAgents,
    sideStats,
    kpis,
    weaponBreakdown,
    economyBreakdown,
    holdAreas,
    timingSummary,
    angleSummary,
    macroTendency,
    heroDropSummary: hd,
    openingDuels,
    operatorSplit,
    topCounterPlayCalls: sideStats.topCounterPlayCalls || [],
    takeaways,
    positionProvenance:
      sideStats.positionProvenanceSummary || caseStudyData.positionProvenanceSummary,
  }
}
