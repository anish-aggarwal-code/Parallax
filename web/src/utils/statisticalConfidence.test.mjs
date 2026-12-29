import test from 'node:test'
import assert from 'node:assert/strict'

import { assessStatisticalConfidence, wilsonInterval } from './statisticalConfidence.js'
import { resolveRoundCounterPlay } from './counterPlayEngine.js'
import { generateTakeaways } from './generateTakeaways.js'

const OVERCLAIM = /highest|high-confidence|established|reliable/i

function makeRound(roundNumber, overrides = {}) {
  return {
    roundNumber,
    sniperId: 'p1',
    sniperWeapon: 'operator',
    map: 'Pearl',
    side: 'attack',
    economy: 'full_buy',
    targetArea: 'B Main',
    timeSec: 10,
    outcome: 'no_contact',
    heroDrop: null,
    ...overrides,
  }
}

const HERO_DROP = {
  dropperName: 'Mako',
  droppedWeapon: 'Operator',
  keptWeapon: 'Sheriff',
  dropperArea: 'A Site',
}

function makeMatch(rounds, matchCount = 1) {
  return {
    meta: { matchCount, maps: ['Pearl'] },
    snipers: [{ playerId: 'p1', name: 'Kiro' }],
    rounds,
  }
}

function takeawaysFor(match) {
  return generateTakeaways({ matchData: match, filteredRounds: match.rounds })
}

test('1 of 1 Hero-Drop is observed once, with no overclaiming copy', () => {
  const match = makeMatch([makeRound(4, { heroDrop: HERO_DROP })])
  const takeaway = takeawaysFor(match).find((t) => t.id === 'weak-anchor')

  assert.equal(takeaway.confidenceTier, 'observed_once')
  assert.equal(takeaway.confidence.score, 22)
  assert.equal(takeaway.isWatchlist, true)
  assert.match(
    takeaway.text,
    /^Potential weak-site punish — observed once \(1 of 1\); verify in VOD before committing the call\./,
  )
  assert.doesNotMatch(takeaway.text, OVERCLAIM)

  const counterPlay = resolveRoundCounterPlay(match.rounds[0], { matchData: match })
  assert.equal(counterPlay.priority, 'macro_exploit')
  assert.equal(counterPlay.confidenceTier, 'observed_once')
  assert.doesNotMatch(counterPlay.confidenceCopy, OVERCLAIM)
})

test('2 of 2 in one match is emerging', () => {
  const match = makeMatch([4, 7].map((n) => makeRound(n, { heroDrop: HERO_DROP })))
  const takeaway = takeawaysFor(match).find((t) => t.id === 'weak-anchor')

  assert.equal(takeaway.confidenceTier, 'emerging')
  assert.equal(takeaway.confidence.isSingleMatch, true)
  assert.match(
    takeaway.text,
    /^Emerging Hero-Drop pattern \(2 of 2 · single match\) — worth preparing an exploit call\./,
  )
})

test('4 of 5 is emerging within one match and established across two', () => {
  const single = assessStatisticalConfidence({ count: 4, total: 5, matchCount: 1 })
  assert.equal(single.tier, 'emerging')
  assert.equal(single.score, 68)

  const series = assessStatisticalConfidence({ count: 4, total: 5, matchCount: 2 })
  assert.equal(series.tier, 'established')
  assert.equal(series.score, 90)
  assert.equal(series.isSingleMatch, false)
  assert.equal(series.isLowSample, false)
  assert.equal(series.guidance, 'Repeated across 4 of 5 rounds spanning 2 matches.')
})

test('Hero-Drops seen in only one match of a series are not established', () => {
  const rounds = [4, 7, 9, 11].map((n) =>
    makeRound(n, { heroDrop: HERO_DROP, matchId: 'match-a' }),
  )
  const oneMatch = takeawaysFor(makeMatch(rounds, 2)).find((t) => t.id === 'weak-anchor')
  assert.equal(oneMatch.confidenceTier, 'emerging')

  const spread = rounds.map((round, i) => ({ ...round, matchId: i < 2 ? 'match-a' : 'match-b' }))
  const twoMatches = takeawaysFor(makeMatch(spread, 2)).find((t) => t.id === 'weak-anchor')
  assert.equal(twoMatches.confidenceTier, 'established')
  assert.match(
    twoMatches.text,
    /^Established Hero-Drop vulnerability — repeated across matches\./,
  )
})

test('zero observations are insufficient', () => {
  for (const total of [1, 5]) {
    const result = assessStatisticalConfidence({ count: 0, total })
    assert.equal(result.tier, 'insufficient')
    assert.equal(result.score, 0)
    assert.equal(result.isLowSample, true)
    assert.equal(result.guidance, `Not observed in this sample (0 of ${total}).`)
  }
})

test('5 of 7 emerging ranks above a 1 of 1 Hero-Drop', () => {
  const rounds = Array.from({ length: 7 }, (_, i) =>
    makeRound(i + 3, {
      targetArea: i < 5 ? 'B Main' : 'Mid',
      heroDrop: i === 0 ? HERO_DROP : null,
    }),
  )
  const takeaways = takeawaysFor(makeMatch(rounds))
  const hold = takeaways.findIndex((t) => t.id === 'primary-hold')
  const drop = takeaways.findIndex((t) => t.id === 'weak-anchor')

  assert.equal(takeaways[hold].confidenceTier, 'emerging')
  assert.equal(takeaways[drop].confidenceTier, 'observed_once')
  assert.ok(hold < drop)

  const firstWatchlist = takeaways.findIndex((t) => t.isWatchlist)
  assert.ok(takeaways.slice(firstWatchlist).every((t) => t.isWatchlist))
  takeaways.forEach((t) => assert.deepEqual(t.ci95, t.confidence.ci95))
})

test('wilsonInterval bounds', () => {
  const cases = [
    [0, 0, 0, 0],
    [1, 1, 0.2065, 1],
    [1, 8, 0.0224, 0.4709],
    [5, 6, 0.4365, 0.9699],
  ]
  for (const [k, n, lower, upper] of cases) {
    const interval = wilsonInterval(k, n)
    assert.ok(Math.abs(interval.lower - lower) < 0.0001, `${k}/${n} lower ${interval.lower}`)
    assert.ok(Math.abs(interval.upper - upper) < 0.0001, `${k}/${n} upper ${interval.upper}`)
  }
})
