import test from 'node:test'
import assert from 'node:assert/strict'

import { getCloud9SelfScoutPayload, getMibrAggregatePayload } from '../data/dataAdapter.js'
import {
  buildAggregateBoardView,
  formatAggregateBreadth,
  isAggregateCaseStudyData,
  resolveAggregateDefaultSide,
} from './aggregateCaseStudyAdapter.js'
import {
  formatHoldPercentage,
  formatKpiSamples,
  formatSample,
  getHoldAreas,
  getMacroTendencySummary,
  getTimingSummary,
  getVisibleHoldAreas,
  pluralize,
} from './matchAnalytics.js'
import {
  buildBriefFilename,
  buildFullSeriesFilename,
  buildFullSeriesMarkdown,
  buildMarkdownBrief,
} from './exportBrief.js'

test('MIBR and Cloud9 real multi-match aggregates load on All Maps with zero raw telemetry', () => {
  const payload = getMibrAggregatePayload()
  assert.equal(payload.isAggregateCaseStudy, true)
  assert.equal(isAggregateCaseStudyData(payload.data), true)
  assert.equal(payload.data.rounds, undefined)
  assert.equal(payload.data.meta.isSynthetic, false)
  assert.equal(resolveAggregateDefaultSide(payload.data), 'defense')
  assert.equal(payload.data.mapName, 'All Maps')
  assert.ok(payload.data.matchCount > 1)
  assert.ok(payload.data.seriesCount > 1)
  assert.ok(payload.data.mapsIncluded.length >= 2)
  assert.ok(payload.data.opponents.includes('Cloud9'))

  const defView = buildAggregateBoardView(payload.data, 'defense')
  assert.equal(defView.teamName, 'MIBR')
  assert.equal(defView.mapName, 'All Maps')
  assert.equal(defView.matchCount, payload.data.matchCount)
  assert.equal(defView.seriesCount, payload.data.seriesCount)
  assert.match(defView.aggregateBreadth, /Multi-match aggregate \(\d+ matches · \d+ series\)/)
  assert.equal(defView.sideLabel, 'Defense')
  assert.ok(defView.kpis.totalOpRounds > 50)
  assert.ok(defView.takeaways.some((item) => item.confidenceTier === 'established'))
  assert.ok(defView.heroDropSummary.totalHeroDrops >= 2)
  assert.ok(defView.holdAreas.length > 0)

  const pearlDefView = buildAggregateBoardView(payload.data, 'defense', 'Pearl')
  assert.equal(pearlDefView.mapName, 'Pearl')
  assert.ok(pearlDefView.matchCount >= 2)
  assert.ok(pearlDefView.kpis.totalOpRounds >= 10)
  assert.ok(pearlDefView.heroDropSummary.totalHeroDrops >= 1)

  const atkView = buildAggregateBoardView(payload.data, 'attack')
  assert.equal(atkView.sideLabel, 'Attack')
  assert.ok(atkView.kpis.totalOpRounds > 10)
  assert.ok(atkView.takeaways.length > 0)

  const cloud9 = getCloud9SelfScoutPayload()
  assert.ok(cloud9, 'Expected generated Cloud9 real VCT self-scout aggregate')
  assert.equal(cloud9.data.teamName, 'Cloud9')
  assert.equal(cloud9.data.scoutMode, 'self')
  assert.ok(cloud9.data.mapsIncluded.length >= 2)
  const c9View = buildAggregateBoardView(cloud9.data, 'defense')
  assert.equal(c9View.mapName, 'All Maps')
  assert.ok(c9View.matchCount > 10)
  assert.ok(c9View.takeaways.some((item) => item.confidenceTier === 'established'))
})

test('aggregate board view switches map slices and renders dynamic multi-match breadth', () => {
  const payload = getMibrAggregatePayload()
  const mapSlice = {
    mapName: 'Ascent',
    counterTeamAgents: ['Omen'],
    sides: structuredClone(payload.data.sides),
  }
  const multiMapData = {
    ...payload.data,
    matchCount: 4,
    seriesCount: 4,
    mapName: 'All Maps',
    mapsIncluded: ['Pearl', 'Ascent'],
    mapAggregates: {
      Pearl: { ...mapSlice, mapName: 'Pearl', matchCount: 2 },
      Ascent: { ...mapSlice, matchCount: 4 },
      'All Maps': { ...mapSlice, mapName: 'All Maps', matchCount: 4 },
    },
  }

  const view = buildAggregateBoardView(multiMapData, 'defense', 'Ascent')

  assert.equal(view.mapName, 'Ascent')
  assert.equal(view.matchCount, 4)
  assert.equal(view.aggregateBreadth, 'Multi-match aggregate (n = 4 matches)')
  assert.equal(formatAggregateBreadth(55, 22), 'Multi-match aggregate (55 matches · 22 series)')
})

test('Aggregate Markdown exports preserve KPIs, Weak Anchor, and omit raw round links', () => {
  const payload = getMibrAggregatePayload()
  const defView = buildAggregateBoardView(payload.data, 'defense')
  const md = buildMarkdownBrief({
    matchData: payload.data,
    filters: { map: 'All Maps', side: 'defense', weaponFilter: 'ALL', economyTier: 'ALL' },
    kpis: defView.kpis,
    filteredRounds: [],
  })

  assert.match(md, /\[VCT AGGREGATE CASE STUDY\]/)
  assert.match(
    md,
    /\*\*Source:\*\* VCT GRID Aggregate Case Study \(zero raw telemetry redistributed\)/,
  )
  assert.match(md, /Match data provided by GRID · Not endorsed by Riot Games\./)
  assert.match(
    md,
    new RegExp(`Sniper-Death Loss \\| ${defView.kpis.opDeathLossPct}% \\| ${defView.kpis.opDeathLosses} of ${defView.kpis.opDeaths} deaths`),
  )
  assert.match(md, /WEAK ANCHOR/)
  assert.match(md, /\[Macro Exploit\]/)
  assert.equal(/\| R15 \|/.test(md), false)
  assert.equal(/\bNaN\b|\bundefined\b/.test(md), false)

  const pearlDefView = buildAggregateBoardView(payload.data, 'defense', 'Pearl')
  const pearlMd = buildMarkdownBrief({
    matchData: payload.data,
    filters: { map: 'Pearl', side: 'defense', weaponFilter: 'ALL', economyTier: 'ALL' },
    kpis: pearlDefView.kpis,
    filteredRounds: [],
  })
  assert.match(pearlMd, /## Pearl — Defense/)
  assert.equal(/\bNaN\b|\bundefined\b/.test(pearlMd), false)

  const fullMd = buildFullSeriesMarkdown(payload.data)
  assert.match(
    fullMd,
    /\*\*Source:\*\* VCT GRID Aggregate Case Study \(zero raw telemetry redistributed\)/,
  )
  assert.match(fullMd, /## Pearl — Defense/)
  assert.match(fullMd, /## Split — Defense/)
  assert.match(fullMd, /Multi-match aggregate \(\d+ matches · \d+ series\)/)
  assert.match(fullMd, /Match data provided by GRID · Not endorsed by Riot Games\./)
  assert.equal(/\bNaN\b|\bundefined\b/.test(fullMd), false)

  assert.equal(buildFullSeriesFilename(payload.data), 'parallax-brief-mibr-full-series.md')
  assert.equal(
    buildBriefFilename(
      payload.data,
      { map: 'Pearl', side: 'defense', weaponFilter: 'ALL' },
      'png',
    ),
    'parallax-brief-mibr-pearl-defense.png',
  )
})

test('pluralization, <1% hold label, and Top-8 location capping work cleanly on multi-match views', () => {
  assert.equal(pluralize(1, 'sniper round'), 'sniper round')
  assert.equal(pluralize(277, 'sniper round'), 'sniper rounds')
  assert.equal(pluralize(277, 'sniper rounds'), 'sniper rounds')
  assert.equal(formatSample(1, 277, 'sniper round'), '1 of 277 sniper rounds')
  assert.equal(formatSample(1, 277, 'sniper rounds'), '1 of 277 sniper rounds')

  const kpiText = formatKpiSamples(
    { opBuyRounds: 270, totalSideRounds: 607, duelWins: 111, duelsFought: 228, totalKills: 255, totalOpRounds: 277, opDeathLosses: 73, opDeaths: 117 },
    'sniper round',
  )
  assert.equal(kpiText.avgKills, '255 kills in 277 sniper rounds')
  assert.equal(/\broundss\b/i.test(JSON.stringify(kpiText)), false)

  assert.equal(formatHoldPercentage(0, 1), '<1%')
  assert.equal(formatHoldPercentage(0.4, 1), '<1%')
  assert.equal(formatHoldPercentage(0, 0), '0%')
  assert.equal(formatHoldPercentage(12, 33), '12%')

  const payload = getMibrAggregatePayload()
  const defView = buildAggregateBoardView(payload.data, 'defense', 'All Maps')
  const collapsed = getVisibleHoldAreas(defView.holdAreas, false, 6)
  assert.equal(collapsed.hasMore, true)
  assert.equal(collapsed.visible.length, 6)
  assert.ok(collapsed.visible[0].count >= collapsed.visible[5].count)
  assert.equal(getVisibleHoldAreas(defView.holdAreas, false).visible.length, 6)

  const expanded = getVisibleHoldAreas(defView.holdAreas, true, 6)
  assert.equal(expanded.visible.length, defView.holdAreas.length)
  assert.ok(expanded.visible.some((h) => h.count > 0 && h.pct === 0 && formatHoldPercentage(h.pct, h.count) === '<1%'))
})

test('All Maps separates identical callouts by (map, area) while single-map omits redundant map labels', () => {
  const mibrAll = buildAggregateBoardView(getMibrAggregatePayload().data, 'defense', 'All Maps')
  const aSitesInAll = mibrAll.holdAreas.filter((h) => h.area === 'A Site')
  assert.ok(aSitesInAll.length >= 2, 'Expected separate A Site entries per map in All Maps view')
  assert.ok(aSitesInAll.every((h) => Boolean(h.map)))
  assert.equal(
    new Set(aSitesInAll.map((h) => h.map)).size,
    aSitesInAll.length,
    'Every map A Site row must appear at most once per map',
  )
  assert.ok(
    mibrAll.timingSummary.timingBreakdown.some((b) => b.dominantArea && b.dominantMap),
    'All Maps timing buckets must carry dominantMap alongside dominantArea',
  )
  assert.ok(
    mibrAll.macroTendency.weakAnchorAreas.every((a) => Boolean(a.map)),
    'All Maps Hero-Drop weak anchor sites must carry their map name',
  )

  const mibrPearl = buildAggregateBoardView(getMibrAggregatePayload().data, 'defense', 'Pearl')
  assert.ok(mibrPearl.holdAreas.every((h) => !h.map))
  assert.ok(mibrPearl.timingSummary.timingBreakdown.every((b) => !b.dominantMap))
  assert.ok(mibrPearl.macroTendency.weakAnchorAreas.every((a) => !a.map))

  const multiMatch = {
    meta: { maps: ['Pearl', 'Ascent'] },
    rounds: [
      {
        roundNumber: 1,
        map: 'Pearl',
        side: 'defense',
        targetArea: 'A Site',
        timeSec: 12,
        outcome: 'kill',
        opponentWonRound: false,
        sniperId: 's1',
        sniperWeapon: 'operator',
        heroDrop: { dropperArea: 'B Site', dropperName: 'Alpha', keptWeapon: 'Sheriff' },
      },
      {
        roundNumber: 2,
        map: 'Ascent',
        side: 'defense',
        targetArea: 'A Site',
        timeSec: 14,
        outcome: 'kill',
        opponentWonRound: false,
        sniperId: 's1',
        sniperWeapon: 'operator',
        heroDrop: { dropperArea: 'B Site', dropperName: 'Beta', keptWeapon: 'Stinger' },
      },
    ],
  }
  const allAreas = getHoldAreas(multiMatch.rounds, { groupByMap: true })
  assert.equal(allAreas.length, 2)
  assert.deepEqual(
    allAreas.map((h) => `${h.map}:${h.area}`),
    ['Ascent:A Site', 'Pearl:A Site'],
  )
  const pearlAreas = getHoldAreas(
    multiMatch.rounds.filter((r) => r.map === 'Pearl'),
    { groupByMap: false },
  )
  assert.equal(pearlAreas.length, 1)
  assert.equal(pearlAreas[0].map, undefined)

  const allMacro = getMacroTendencySummary(multiMatch, { map: 'ALL', side: 'defense' })
  assert.equal(allMacro.weakAnchorAreas.length, 2)
  assert.deepEqual(
    allMacro.weakAnchorAreas.map((a) => `${a.map}:${a.area}`),
    ['Ascent:B Site', 'Pearl:B Site'],
  )
  const allTiming = getTimingSummary(multiMatch, { map: 'ALL', side: 'defense' })
  assert.equal(allTiming.timingBreakdown[0].dominantArea, 'A Site')
  assert.equal(allTiming.timingBreakdown[0].dominantMap, 'Ascent')
})
