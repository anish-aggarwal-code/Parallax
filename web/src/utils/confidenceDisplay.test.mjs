import test from 'node:test'
import assert from 'node:assert/strict'

import { getMibrAggregatePayload, getSampleMatchPayload } from '../data/dataAdapter.js'
import {
  assessSample,
  formatConfidenceLabel,
  formatConfidenceTooltip,
  formatCounterPlayConfidenceLine,
  getConfidenceTone,
} from './confidenceDisplay.js'
import { assessHeroDropConfidence } from './counterPlayEngine.js'
import { buildFullSeriesMarkdown, buildMarkdownBrief } from './exportBrief.js'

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

test('MIBR brief keeps the 1 of 1 Hero-Drop on the watchlist', () => {
  const { data } = getMibrAggregatePayload()
  const weakAnchor = data.sides.Defense.coachingTakeaways.find((item) => item.id === 'weak-anchor')
  assert.equal(weakAnchor.confidenceTier, 'observed_once')
  assert.equal(weakAnchor.isWatchlist, true)
  assert.deepEqual(weakAnchor.ci95, { lowerPct: 21, upperPct: 100 })

  for (const markdown of [
    buildMarkdownBrief({ matchData: data, filters: { side: 'defense' } }),
    buildFullSeriesMarkdown(data),
  ]) {
    const [primary, watchlist] = markdown.split(
      '### Watchlist — Observed Once (Investigate Further)',
    )
    assert.match(primary, /### Coaching Takeaways/)
    assert.doesNotMatch(primary, /WEAK ANCHOR/)
    assert.match(watchlist, /WEAK ANCHOR \(1 of 1 Hero-Drop\)/)
    assert.match(watchlist, /Observed once — investigate B Site on Hero-Drop rounds \(1 of 1\)/)
    assert.match(markdown, /\| Metric \| Value \| Sample \|/)
    assert.doesNotMatch(markdown, OVERCLAIM)
    assert.doesNotMatch(markdown, /roundss/)
  }
})
