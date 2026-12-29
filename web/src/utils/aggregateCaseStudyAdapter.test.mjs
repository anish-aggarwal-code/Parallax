import test from 'node:test'
import assert from 'node:assert/strict'

import { getMibrAggregatePayload } from '../data/dataAdapter.js'
import {
  buildAggregateBoardView,
  isAggregateCaseStudyData,
  resolveAggregateDefaultSide,
} from './aggregateCaseStudyAdapter.js'
import {
  buildBriefFilename,
  buildFullSeriesFilename,
  buildFullSeriesMarkdown,
  buildMarkdownBrief,
} from './exportBrief.js'

test('MIBR aggregate payload loads with zero raw GRID round telemetry and accurate Pearl Attack/Defense splits', () => {
  const payload = getMibrAggregatePayload()
  assert.equal(payload.isAggregateCaseStudy, true)
  assert.equal(isAggregateCaseStudyData(payload.data), true)
  assert.equal(payload.data.rounds, undefined)
  assert.equal(payload.data.meta.isSynthetic, false)
  assert.equal(resolveAggregateDefaultSide(payload.data), 'defense')

  const defView = buildAggregateBoardView(payload.data, 'defense')
  assert.equal(defView.teamName, 'MIBR')
  assert.equal(defView.opponentName, 'Cloud9')
  assert.equal(defView.mapName, 'Pearl')
  assert.equal(defView.sideLabel, 'Defense')
  assert.equal(defView.kpis.buyRatePct, 20)
  assert.equal(defView.kpis.opBuyRounds, 2)
  assert.equal(defView.kpis.totalSideRounds, 10)
  assert.equal(defView.kpis.opDeathLossPct, 100)
  assert.equal(defView.kpis.opDeathLosses, 2)
  assert.equal(defView.kpis.opDeaths, 2)
  assert.equal(defView.heroDropSummary.totalHeroDrops, 1)
  assert.equal(defView.takeaways[0].id, 'weak-anchor')
  assert.deepEqual(
    defView.holdAreas.map((h) => ({ area: h.area, count: h.count, pct: h.pct })),
    [
      { area: 'A Site', count: 1, pct: 50 },
      { area: 'B Screen', count: 1, pct: 50 },
    ],
  )

  const atkView = buildAggregateBoardView(payload.data, 'attack')
  assert.equal(atkView.sideLabel, 'Attack')
  assert.equal(atkView.kpis.totalOpRounds, 0)
  assert.equal(atkView.kpis.totalSideRounds, 12)
  assert.equal(atkView.kpis.buyRatePct, 0)
  assert.equal(atkView.takeaways.length, 0)
})

test('Aggregate Markdown exports preserve KPIs, Weak Anchor, and omit raw round links', () => {
  const payload = getMibrAggregatePayload()
  const defView = buildAggregateBoardView(payload.data, 'defense')
  const md = buildMarkdownBrief({
    matchData: payload.data,
    filters: { map: 'Pearl', side: 'defense', weaponFilter: 'ALL', economyTier: 'ALL' },
    kpis: defView.kpis,
    filteredRounds: [],
  })

  assert.match(md, /\[VCT AGGREGATE CASE STUDY\]/)
  assert.match(
    md,
    /\*\*Source:\*\* VCT GRID Aggregate Case Study \(zero raw telemetry redistributed\)/,
  )
  assert.match(md, /Match data provided by GRID · Not endorsed by Riot Games\./)
  assert.match(md, /Sniper-Death Loss \| 100% \| 2 of 2 deaths/)
  assert.match(md, /\[Macro Exploit\]/)
  assert.match(md, /Requires Controller dome smoke \(Verified choke\)/)
  assert.equal(/\| R15 \|/.test(md), false)

  const atkView = buildAggregateBoardView(payload.data, 'attack')
  const atkMd = buildMarkdownBrief({
    matchData: payload.data,
    filters: { map: 'Pearl', side: 'attack', weaponFilter: 'ALL', economyTier: 'ALL' },
    kpis: atkView.kpis,
    filteredRounds: [],
  })
  assert.match(
    atkMd,
    /\*\*Source:\*\* VCT GRID Aggregate Case Study \(zero raw telemetry redistributed\)/,
  )
  assert.match(atkMd, /\| Buy Rate \| 0% \| 0 of 12 rounds \|/)
  assert.match(atkMd, /\| Duel Win \| — \| 0 of 0 duels \|/)
  assert.match(atkMd, /\| Avg Kills \| — \| 0 kills in 0 sniper rounds \|/)
  assert.match(atkMd, /\| Sniper-Death Loss \| — \| 0 of 0 deaths \|/)
  assert.equal(/\bNaN\b|\bundefined\b/.test(atkMd), false)

  const fullMd = buildFullSeriesMarkdown(payload.data)
  assert.match(
    fullMd,
    /\*\*Source:\*\* VCT GRID Aggregate Case Study \(zero raw telemetry redistributed\)/,
  )
  assert.match(fullMd, /## Pearl — Defense/)
  assert.match(fullMd, /## Pearl — Attack/)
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
