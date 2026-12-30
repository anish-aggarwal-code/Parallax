import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { assessStatisticalConfidence, wilsonInterval } from './statisticalConfidence.js'
import { resolveRoundCounterPlay } from './counterPlayEngine.js'
import { generateTakeaways } from './generateTakeaways.js'
import { buildFullSeriesMarkdown, buildMarkdownBrief } from './exportBrief.js'
import { getPage3Kpis } from './matchAnalytics.js'
import { getMibrAggregatePayload, getSampleMatchPayload } from '../data/dataAdapter.js'

const OVERCLAIM = /highest|high-confidence|established|reliable/i
const NON_ESTABLISHED_BANNED = [
  /breaks their round/i,
  /denies the operator/i,
  /denies their/i,
  /shuts down/i,
  /forces them off/i,
  /highest-confidence/i,
  /\b(guarantees|proves|always|reliably|definitely|causes)\b/i,
]

function assertCalibratedCopy(text, tier, label = 'copy') {
  assert.doesNotMatch(text, /\b(guarantees|proves|always|reliably|definitely|causes)\b/i, label)
  if (tier !== 'established') {
    for (const pattern of NON_ESTABLISHED_BANNED) {
      assert.doesNotMatch(text, pattern, `${label} [${tier}]: ${text}`)
    }
  }
}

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

test('2 of 2 sniper-death loss and Full-Buy Operator trigger stay emerging and strictly non-causal', () => {
  const twoLossRounds = [
    makeRound(15, {
      side: 'defense',
      targetArea: 'B Screen',
      outcome: 'death',
      opponentWonRound: true,
      heroDrop: { ...HERO_DROP, dropperArea: 'B Site', keptWeapon: 'Stinger' },
    }),
    makeRound(19, {
      side: 'defense',
      targetArea: 'A Site',
      outcome: 'trade',
      opponentWonRound: true,
    }),
  ]
  const match = {
    meta: {
      matchCount: 1,
      maps: ['Pearl'],
      mapRoundTotals: { Pearl: { attack: 12, defense: 10 } },
    },
    snipers: [{ playerId: 'p1', name: 'aspas', agent: 'Jett' }],
    rounds: twoLossRounds,
  }

  for (const scoutMode of ['opponent', 'self']) {
    const takeaways = generateTakeaways({
      matchData: match,
      filters: { map: 'Pearl', side: 'defense', weaponFilter: 'ALL', economyTier: 'ALL' },
      filteredRounds: twoLossRounds,
      scoutMode,
    })

    const winCond = takeaways.find((t) => t.id === 'win-condition')
    assert.equal(winCond.confidenceTier, 'emerging')
    assert.equal(winCond.confidence.isLowSample, true)
    assert.equal(winCond.confidence.isSingleMatch, true)
    assertCalibratedCopy(winCond.text, winCond.confidenceTier, `win-condition ${scoutMode}`)
    if (scoutMode === 'opponent') {
      assert.match(winCond.text, /^Early correlation — they lost 2 of 2 rounds \(100%\)/)
      assert.match(winCond.text, /too few rounds to confirm causation/)
    } else {
      assert.match(winCond.text, /^Early flag — your team dropped 2 of 2 rounds \(100%\)/)
    }

    const econ = takeaways.find((t) => t.id === 'economy-trigger')
    assert.equal(econ.confidenceTier, 'emerging')
    assertCalibratedCopy(econ.text, econ.confidenceTier, `economy-trigger ${scoutMode}`)
    if (scoutMode === 'opponent') {
      assert.match(econ.text, /leaned on Full Buys/)
      assert.match(econ.text, /monitor across more rounds/)
    } else {
      assert.match(econ.text, /concentrated on Full Buys/)
      assert.match(econ.text, /track across more matches/)
    }

    for (const item of takeaways) {
      assertCalibratedCopy(item.text, item.confidenceTier, `${item.id} ${scoutMode}`)
    }
  }
})

test('multi-match established vulnerability and Full-Buy trigger keep decisive non-causal copy', () => {
  const rounds = [
    makeRound(4, { matchId: 'm1', targetArea: 'B Screen', outcome: 'death', opponentWonRound: true }),
    makeRound(6, { matchId: 'm1', targetArea: 'B Screen', outcome: 'death', opponentWonRound: true }),
    makeRound(8, { matchId: 'm2', targetArea: 'B Screen', outcome: 'trade', opponentWonRound: true }),
    makeRound(10, { matchId: 'm2', targetArea: 'B Screen', outcome: 'death', opponentWonRound: false }),
    makeRound(5, { matchId: 'm3', targetArea: 'B Screen', outcome: 'death', opponentWonRound: true }),
    makeRound(9, { matchId: 'm3', targetArea: 'B Screen', outcome: 'trade', opponentWonRound: true }),
  ]
  const match = {
    meta: {
      matchCount: 3,
      maps: ['Pearl'],
      mapRoundTotals: { Pearl: { attack: 12, defense: 18 } },
    },
    snipers: [{ playerId: 'p1', name: 'Kiro', agent: 'Jett' }],
    rounds,
  }

  const takeaways = generateTakeaways({
    matchData: match,
    filters: { map: 'Pearl', side: 'attack', weaponFilter: 'ALL', economyTier: 'ALL' },
    filteredRounds: rounds,
    scoutMode: 'opponent',
  })

  const winCond = takeaways.find((t) => t.id === 'win-condition')
  assert.equal(winCond.confidenceTier, 'established')
  assert.match(winCond.text, /^Strong recurring vulnerability — they lost 5 of 6 rounds \(83%\) across 3 matches/)
  assertCalibratedCopy(winCond.text, winCond.confidenceTier, 'established win-condition')

  const econ = takeaways.find((t) => t.id === 'economy-trigger')
  assert.equal(econ.confidenceTier, 'established')
  assert.match(econ.text, /^Consistent Full Buy trigger — .* across 3 matches came on Full Buys/)
  assertCalibratedCopy(econ.text, econ.confidenceTier, 'established economy-trigger')
})

test('all Team Vesper slices, Markdown briefs, and bundled aggregate case studies pass anti-overclaim check', () => {
  const sample = getSampleMatchPayload().data
  for (const scoutMode of ['opponent', 'self']) {
    for (const map of ['Pearl', 'Ascent']) {
      for (const side of ['attack', 'defense']) {
        const rounds = sample.rounds.filter((r) => r.map === map && r.side === side)
        const takeaways = generateTakeaways({
          matchData: sample,
          filters: { map, side, weaponFilter: 'ALL', economyTier: 'ALL' },
          filteredRounds: rounds,
          scoutMode,
        })
        for (const item of takeaways) {
          assertCalibratedCopy(item.text, item.confidenceTier, `Team Vesper ${scoutMode} ${map} ${side} ${item.id}`)
        }
        const md = buildMarkdownBrief({
          matchData: sample,
          filters: { map, side, weaponFilter: 'ALL', economyTier: 'ALL' },
          kpis: getPage3Kpis(sample, { map, side }),
          filteredRounds: rounds,
          scoutMode,
        })
        assertCalibratedCopy(md, 'emerging', `Team Vesper MD ${scoutMode} ${map} ${side}`)
      }
    }
    const fullMd = buildFullSeriesMarkdown({ ...sample, meta: { ...sample.meta, scoutMode } })
    assertCalibratedCopy(fullMd, 'emerging', `Team Vesper full MD ${scoutMode}`)
  }

  const mibr = getMibrAggregatePayload().data
  const dataDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'data')
  const aggregateDatasets = [mibr]
  const cloud9SelfPath = join(dataDir, 'cloud9SelfScoutAggregate.json')
  if (existsSync(cloud9SelfPath)) {
    aggregateDatasets.push(JSON.parse(readFileSync(cloud9SelfPath, 'utf8')))
  }

  for (const dataset of aggregateDatasets) {
    for (const sideName of ['Attack', 'Defense']) {
      const sideBlock = dataset?.sides?.[sideName] || {}
      for (const item of sideBlock.coachingTakeaways || []) {
        assertCalibratedCopy(item.text, item.confidenceTier, `${dataset.teamName} ${sideName} ${item.id}`)
      }
      for (const call of sideBlock.topCounterPlayCalls || []) {
        assertCalibratedCopy(call.callout, call.confidenceTier, `${dataset.teamName} ${sideName} callout`)
      }
      const md = buildMarkdownBrief({
        matchData: dataset,
        filters: { map: dataset.mapName || 'Pearl', side: sideName.toLowerCase(), weaponFilter: 'ALL', economyTier: 'ALL' },
        filteredRounds: [],
      })
      assertCalibratedCopy(md, 'emerging', `${dataset.teamName} MD ${sideName}`)
    }
  }
})
