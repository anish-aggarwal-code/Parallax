/**
 * Pure adapter transforming strictly aggregate GRID VCT case study JSON
 * (no raw event stream or coordinates) into Parallax Board & Export view models.
 */

import { wilsonInterval } from './statisticalConfidence.js'

function parseTakeawayConfidenceMeta(item, sideStats, fallbackMatchCount) {
  const shortMatch = String(item?.confidence?.shortLabel || '').match(/(\d+)\s+of\s+(\d+)/i)
  const evMatch = String(item?.evidenceLabel || '').match(/(\d+)\s+of\s+(\d+)/i)
  const spanMatch = String(item?.confidence?.shortLabel || item?.confidence?.guidance || '').match(
    /(\d+)\s+match(?:es)?/i,
  )

  const count = shortMatch
    ? Number(shortMatch[1])
    : evMatch
      ? Number(evMatch[1])
      : 0
  const total = shortMatch
    ? Number(shortMatch[2])
    : evMatch
      ? Number(evMatch[2])
      : parseTakeawaySampleSize(item, sideStats)
  const matchCount = spanMatch ? Number(spanMatch[1]) : fallbackMatchCount
  const sample = { count, total, matchCount }

  const rawConfidence = item?.confidence || null
  if (!rawConfidence) {
    return { confidence: null, ci95: item?.ci95 || null, confidenceSample: sample }
  }
  let ci95 = rawConfidence.ci95 || item?.ci95 || null
  if (!ci95 && total > 0) {
    const bounds = wilsonInterval(count, total)
    ci95 = {
      lowerPct: Math.round(bounds.lower * 100),
      upperPct: Math.round(bounds.upper * 100),
    }
  }
  return {
    confidence: ci95 && rawConfidence.ci95 !== ci95 ? { ...rawConfidence, ci95 } : rawConfidence,
    ci95,
    confidenceSample: sample,
  }
}

export function formatAggregateBreadth(matchCount, seriesCount = null, explicitBreadth = null) {
  if (typeof explicitBreadth === 'string' && explicitBreadth.trim()) {
    return explicitBreadth.trim()
  }
  const m = Number.isInteger(matchCount) && matchCount > 0 ? matchCount : 1
  const s = Number.isInteger(seriesCount) && seriesCount > 0 ? seriesCount : null
  if (m === 1) return 'Single-match aggregate (n = 1 match)'
  if (s && s > 1 && s !== m) return `Multi-match aggregate (${m} matches · ${s} series)`
  return `Multi-match aggregate (n = ${m} matches)`
}

export function getAggregatePayloadSummary(payloadOrData) {
  const data = payloadOrData?.data || payloadOrData
  if (!isAggregateCaseStudyData(data)) return null
  const primary = data?.mapAggregates?.['All Maps'] || data
  const def = primary?.sides?.Defense?.sampleSummary?.totalSniperRounds || 0
  const atk = primary?.sides?.Attack?.sampleSummary?.totalSniperRounds || 0
  const matchCount = Number.isInteger(data?.matchCount) && data.matchCount > 0
    ? data.matchCount
    : Number.isInteger(data?.meta?.matchCount) && data.meta.matchCount > 0
      ? data.meta.matchCount
      : 1
  const seriesCount = Number.isInteger(data?.seriesCount) && data.seriesCount > 0
    ? data.seriesCount
    : Number.isInteger(data?.meta?.seriesCount) && data.meta.seriesCount > 0
      ? data.meta.seriesCount
      : matchCount
  const mapCount = Array.isArray(data?.mapsIncluded) && data.mapsIncluded.length > 0
    ? data.mapsIncluded.length
    : Array.isArray(data?.meta?.maps) && data.meta.maps.length > 0
      ? data.meta.maps.length
      : 1
  const opponentsCount = Array.isArray(data?.opponents) ? data.opponents.length : 0
  return {
    teamName: data?.teamName || data?.meta?.teamName || 'Team',
    matchCount,
    seriesCount,
    totalSniperRounds: atk + def,
    attackSniperRounds: atk,
    defenseSniperRounds: def,
    mapCount,
    opponentsCount,
    aggregateBreadth: formatAggregateBreadth(matchCount, seriesCount, data?.aggregateBreadth),
  }
}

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

export function buildAggregateBoardView(caseStudyData, side = 'defense', requestedMap = null) {
  const mapAggregates = caseStudyData?.mapAggregates
  const mapEntries = mapAggregates && typeof mapAggregates === 'object' ? Object.entries(mapAggregates) : []
  const selectedEntry = requestedMap
    ? mapEntries.find(([name]) => name.toLowerCase() === String(requestedMap).toLowerCase())
    : null
  const activeCaseStudy = selectedEntry
    ? { ...caseStudyData, ...selectedEntry[1], mapName: selectedEntry[0] }
    : caseStudyData
  const sideStats = getAggregateSideStats(activeCaseStudy, side)
  const mapName = activeCaseStudy?.mapName || activeCaseStudy?.meta?.maps?.[0] || 'Pearl'
  const teamName = activeCaseStudy?.teamName || activeCaseStudy?.meta?.opponentTeam || 'MIBR'
  const opponentName = activeCaseStudy?.opponentName || activeCaseStudy?.meta?.vsTeam || null
  const tournament =
    activeCaseStudy?.tournament ||
    activeCaseStudy?.meta?.matchLabel ||
    'VCT Americas (GRID Match)'
  const counterTeamAgents = Array.isArray(activeCaseStudy?.counterTeamAgents)
    ? activeCaseStudy.counterTeamAgents
    : []
  const matchCount = Number.isInteger(activeCaseStudy?.matchCount) && activeCaseStudy.matchCount > 0
    ? activeCaseStudy.matchCount
    : Number.isInteger(activeCaseStudy?.meta?.matchCount) && activeCaseStudy.meta.matchCount > 0
      ? activeCaseStudy.meta.matchCount
      : 1
  const seriesCount = Number.isInteger(activeCaseStudy?.seriesCount) && activeCaseStudy.seriesCount > 0
    ? activeCaseStudy.seriesCount
    : Number.isInteger(caseStudyData?.seriesCount) && caseStudyData.seriesCount > 0
      ? caseStudyData.seriesCount
      : Number.isInteger(activeCaseStudy?.meta?.seriesCount) && activeCaseStudy.meta.seriesCount > 0
        ? activeCaseStudy.meta.seriesCount
        : null
  const sliceBreadth = selectedEntry
    ? selectedEntry[1]?.aggregateBreadth
    : caseStudyData?.aggregateBreadth
  const aggregateBreadth = formatAggregateBreadth(
    matchCount,
    seriesCount,
    sliceBreadth,
  )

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
    ...(item.map ? { map: item.map } : {}),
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
    dominantMap: w.topZoneMap || null,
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
      ...(site.map ? { map: site.map } : {}),
      count: site.count,
      rounds: [],
      patternSummary:
        site.patternSummary ||
        (primaryPat
          ? `${primaryPat.dropperAgent} · Dropped ${primaryPat.droppedWeapon} → Kept ${primaryPat.keptWeapon}`
          : ''),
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
    positionProvenance: sideStats.positionProvenanceSummary || activeCaseStudy.positionProvenanceSummary,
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

  const takeaways = (sideStats.coachingTakeaways || []).map((item) => {
    const resolvedMeta = parseTakeawayConfidenceMeta(item, sideStats, matchCount)
    return {
      id: item.id,
      category: item.category,
      accentColor: item.accentColor || '#5EEAD4',
      sampleSize: parseTakeawaySampleSize(item, sideStats),
      evidenceLabel: item.evidenceLabel || '',
      segments: [{ text: item.text || '', strong: false }],
      text: item.text || '',
      rounds: [],
      confidence: resolvedMeta.confidence,
      confidenceSample: resolvedMeta.confidenceSample,
      confidenceTier: item.confidenceTier || resolvedMeta.confidence?.tier || null,
      confidenceLabel: item.confidenceLabel || resolvedMeta.confidence?.label || null,
      confidenceGuidance: item.confidenceGuidance || resolvedMeta.confidence?.guidance || null,
      ci95: resolvedMeta.ci95,
      isWatchlist: Boolean(item.isWatchlist),
    }
  })

  return {
    teamName,
    opponentName,
    matchCount,
    seriesCount,
    aggregateBreadth,
    scoutMode: caseStudyData?.scoutMode === 'self' ? 'self' : 'opponent',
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
      sideStats.positionProvenanceSummary || activeCaseStudy.positionProvenanceSummary,
  }
}
