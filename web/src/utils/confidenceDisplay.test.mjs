import test from 'node:test'
import assert from 'node:assert/strict'

import {
  getCloud9SelfScoutPayload,
  getMibrAggregatePayload,
  getSampleMatchPayload,
  getSyntheticSelfScoutDemoPayload,
} from '../data/dataAdapter.js'
import { buildAggregateBoardView } from './aggregateCaseStudyAdapter.js'
import {
  assessSample,
  buildConfidenceTooltipDetails,
  formatConfidenceLabel,
  formatConfidenceTooltip,
  formatCounterPlayConfidenceLine,
  getConfidenceTone,
} from './confidenceDisplay.js'
import { assessHeroDropConfidence } from './counterPlayEngine.js'
import { buildFullSeriesMarkdown, buildMarkdownBrief } from './exportBrief.js'
import { generateTakeaways } from './generateTakeaways.js'

const OVERCLAIM = /highest[- ]confidence|high-confidence/i

test('labels, dots and tooltips follow the confidence tier', () => {
  const once = assessSample({ count: 1, total: 1 })
  assert.equal(formatConfidenceLabel(once), 'Observed once')
  assert.equal(getConfidenceTone(once).hollow, true)
  assert.match(formatConfidenceTooltip(once), /^Observed once \(1 of 1\) — .* · 95% CI: 21%–100%$/)

  const small = assessSample({ count: 2, total: 2 })
  assert.equal(formatConfidenceLabel(small), 'Emerging · 1 match')
  assert.equal(getConfidenceTone(small).color, '#FBBF24')
  assert.equal(getConfidenceTone(assessSample({ count: 4, total: 5 })).color, '#38BDF8')

  const series = assessSample({ count: 4, total: 5, matchData: { meta: { matchCount: 2 } } })
  assert.equal(formatConfidenceLabel(series), 'Established')
})

test('Team Vesper Pearl Attack Hero-Drops read as emerging within one match', () => {
  const { data } = getSampleMatchPayload()
  const rounds = data.rounds.filter((r) => r.map === 'Pearl' && r.side === 'attack')
  const drop = rounds.find((r) => r.heroDrop)
  const assessment = assessHeroDropConfidence(drop, { ...data, rounds })

  assert.equal(
    formatCounterPlayConfidenceLine(assessment),
    'Emerging tendency (2 of 2 · 1 match) · verify in VOD',
  )
})

test('MIBR multi-match brief separates established patterns from observed-once Hero-Drops on the watchlist', () => {
  const { data } = getMibrAggregatePayload()
  const defAngle = data.sides.Defense.coachingTakeaways.find((item) => item.id === 'angle-tendency')
  assert.equal(defAngle.confidenceTier, 'established')
  assert.equal(defAngle.isWatchlist, false)

  // Separating weak-anchor sites by (map, site) keeps each 1-of-8 observation honestly on the watchlist
  const defWeakAnchor = data.sides.Defense.coachingTakeaways.find((item) => item.id === 'weak-anchor')
  assert.equal(defWeakAnchor.confidenceTier, 'observed_once')
  assert.equal(defWeakAnchor.isWatchlist, true)

  const atkWeakAnchor = data.sides.Attack.coachingTakeaways.find((item) => item.id === 'weak-anchor')
  assert.equal(atkWeakAnchor.confidenceTier, 'observed_once')
  assert.equal(atkWeakAnchor.isWatchlist, true)
  assert.deepEqual(atkWeakAnchor.ci95, { lowerPct: 21, upperPct: 100 })

  const atkMd = buildMarkdownBrief({ matchData: data, filters: { map: 'All Maps', side: 'attack' } })
  const [atkPrimary, atkWatchlist] = atkMd.split('### Watchlist — Observed Once (Investigate Further)')
  assert.match(atkPrimary, /### Coaching Takeaways/)
  assert.doesNotMatch(atkPrimary, /WEAK ANCHOR/)
  assert.match(atkWatchlist, /WEAK ANCHOR \(1 of 1 Hero-Drop\)/)
  assert.match(atkWatchlist, /Observed once — investigate further in VOD/)

  for (const markdown of [
    buildMarkdownBrief({ matchData: data, filters: { map: 'All Maps', side: 'defense' } }),
    atkMd,
    buildFullSeriesMarkdown(data),
  ]) {
    assert.match(markdown, /\| Metric \| Value \| Sample \|/)
    assert.doesNotMatch(markdown, OVERCLAIM)
    assert.doesNotMatch(markdown, /roundss/)
  }
})

test('confidence tooltip details expose Wilson CI, sample count, and tier guidance for Opponent and Self-Scout badges', () => {
  const mibrDef = buildAggregateBoardView(getMibrAggregatePayload().data, 'defense', 'All Maps')
  const mibrAngle = mibrDef.takeaways.find((t) => t.id === 'angle-tendency')
  assert.ok(mibrAngle)
  const mibrAngleTooltip = buildConfidenceTooltipDetails(mibrAngle.confidence, {
    evidenceLabel: mibrAngle.evidenceLabel,
    sample: mibrAngle.confidenceSample,
  })
  assert.equal(mibrAngleTooltip.ciText, '95% Wilson CI: 75%–84%')
  assert.equal(mibrAngleTooltip.sampleText, 'Sample: 222 of 277 sniper holds')
  assert.match(mibrAngleTooltip.tierExplanation, /^Multi-match recurring tendency \(55 matches\)$/)

  const mibrAtk = buildAggregateBoardView(getMibrAggregatePayload().data, 'attack', 'All Maps')
  const mibrWinCond = mibrAtk.takeaways.find((t) => t.id === 'win-condition')
  assert.ok(mibrWinCond)
  const mibrWinTooltip = buildConfidenceTooltipDetails(mibrWinCond.confidence, {
    evidenceLabel: mibrWinCond.evidenceLabel,
    sample: mibrWinCond.confidenceSample,
  })
  assert.equal(mibrWinTooltip.ciText, '95% Wilson CI: 51%–82%')
  assert.equal(mibrWinTooltip.sampleText, 'Sample: 22 of 32 sniper deaths')
  assert.match(mibrWinTooltip.tierExplanation, /^Multi-match recurring tendency \(55 matches\)$/)

  const mibrObservedOnce = mibrAtk.takeaways.find((t) => t.id === 'weak-anchor')
  const onceTooltip = buildConfidenceTooltipDetails(mibrObservedOnce.confidence, {
    evidenceLabel: mibrObservedOnce.evidenceLabel,
    sample: mibrObservedOnce.confidenceSample,
  })
  assert.equal(onceTooltip.ciText, '95% Wilson CI: 21%–100%')
  assert.equal(onceTooltip.sampleText, 'Sample: 1 of 1 Hero-Drop')
  assert.equal(onceTooltip.tierExplanation, 'Single-round sample — verify in VOD')

  const cloud9Def = buildAggregateBoardView(getCloud9SelfScoutPayload().data, 'defense', 'All Maps')
  const c9Open = cloud9Def.takeaways.find((t) => t.id === 'opening-duels')
  const c9Tooltip = buildConfidenceTooltipDetails(c9Open.confidence, {
    evidenceLabel: c9Open.evidenceLabel,
    sample: c9Open.confidenceSample,
  })
  assert.equal(c9Tooltip.ciText, '95% Wilson CI: 49%–79%')
  assert.equal(c9Tooltip.sampleText, 'Sample: 23 of 35 opening duels')
  assert.match(c9Tooltip.tierExplanation, /^Multi-match recurring tendency \(45 matches\)$/)

  const syntheticSelf = getSyntheticSelfScoutDemoPayload().data
  const selfTakeaways = generateTakeaways({
    matchData: syntheticSelf,
    scoutMode: 'self',
    filters: { map: 'Pearl', side: 'defense', weaponFilter: 'ALL', economyTier: 'ALL' },
  })
  for (const item of selfTakeaways) {
    const details = buildConfidenceTooltipDetails(item.confidence, {
      evidenceLabel: item.evidenceLabel,
      sample: item.confidenceSample,
    })
    assert.match(details.ciText, /^95% Wilson CI: \d+%–\d+%$/)
    assert.match(details.sampleText, /^Sample: \d+ of \d+ /)
    assert.ok(details.tierExplanation.length > 0)
  }
})
