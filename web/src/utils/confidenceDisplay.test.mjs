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

test('MIBR multi-match brief separates established patterns from observed-once Hero-Drops on the watchlist', () => {
  const { data } = getMibrAggregatePayload()
  const defWeakAnchor = data.sides.Defense.coachingTakeaways.find((item) => item.id === 'weak-anchor')
  assert.equal(defWeakAnchor.confidenceTier, 'established')
  assert.equal(defWeakAnchor.isWatchlist, false)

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
