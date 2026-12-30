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
