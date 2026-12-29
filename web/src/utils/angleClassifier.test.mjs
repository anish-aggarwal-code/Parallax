import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

import { classifyAngleAggression } from './angleClassifier.js'
import { getAngleSummary, getMacroTendencySummary } from './matchAnalytics.js'
import { getSampleMatchPayload, parseAndValidateMatchText } from '../data/dataAdapter.js'
import { aggregateSeriesMatches } from './seriesAggregator.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..', '..', '..')

test('classifies early forward B Main contest as aggressive', () => {
  const result = classifyAngleAggression({
    map: 'Pearl',
    side: 'defense',
    phase: 'opening',
    targetArea: 'B Main / B Screen',
    outcome: 'kill',
    timeSec: 9,
    position: { x: 11.2, y: 60.5 },
    sightlineEnd: { x: 9.04, y: 42.77 },
    escapeProfile: { type: 'dash', label: 'Tailwind Dash' },
  })

  assert.equal(result.angleType, 'aggressive')
  assert.equal(result.label, 'Aggressive')
  assert.equal(result.confidence, 'high')
  assert.equal(result.signals.zoneDepth, 'forward')
  assert.equal(result.signals.timingBucket, 'early')
  assert.equal(result.signals.isOffAxisOrExposed, false)
  assert.match(result.reason, /0:09/)
  assert.match(result.reason, /B Main/)
})

test('classifies late and post-plant B Screen and A Heaven pixel holds as passive', () => {
  const postPlantScreen = classifyAngleAggression({
    map: 'Pearl',
    side: 'attack',
    phase: 'post-plant',
    targetArea: 'B Screen / B Main Post-Plant',
    outcome: 'kill',
    timeSec: 74,
    position: { x: 9.04, y: 42.77 },
    sightlineEnd: { x: 11.2, y: 60.5 },
    escapeProfile: { type: 'held_angle', label: 'Held Angle' },
  })
  assert.equal(postPlantScreen.angleType, 'passive')
  assert.equal(postPlantScreen.label, 'Passive')
  assert.equal(postPlantScreen.confidence, 'high')
  assert.equal(postPlantScreen.signals.zoneDepth, 'deep')
  assert.equal(postPlantScreen.signals.timingBucket, 'late')

  const midHeaven = classifyAngleAggression({
    map: 'Ascent',
    side: 'defense',
    phase: 'mid',
    spikePlanted: false,
    targetArea: 'A Heaven',
    outcome: 'no_contact',
    timeSec: 32,
    position: { x: 82, y: 20 },
    sightlineEnd: { x: 75, y: 34 },
  })
  assert.equal(midHeaven.angleType, 'passive')
  assert.equal(midHeaven.label, 'Passive')
  assert.equal(midHeaven.signals.zoneDepth, 'deep')
  assert.equal(midHeaven.signals.timingBucket, 'mid')

  const lateHeaven = classifyAngleAggression({
    map: 'Ascent',
    side: 'defense',
    phase: 'late_preplant',
    spikePlanted: false,
    targetArea: 'A Heaven',
    outcome: 'no_contact',
    timeSec: 44,
    position: { x: 82, y: 20 },
    sightlineEnd: { x: 75, y: 34 },
  })
  assert.equal(lateHeaven.angleType, 'passive')
  assert.equal(lateHeaven.label, 'Passive')
  assert.equal(lateHeaven.signals.zoneDepth, 'deep')
  assert.equal(lateHeaven.signals.timingBucket, 'late')
  assert.match(lateHeaven.reason, /Late pre-plant/)
  assert.doesNotMatch(lateHeaven.reason, /Post-plant/)
})

test('classifies open Mid Plaza / B Link non-default cross-angles with mobility as off_angle', () => {
  const midPlazaDash = classifyAngleAggression({
    map: 'CustomTestMap',
    side: 'attack',
    phase: 'opening',
    targetArea: 'Mid Plaza / Mid Doors',
    outcome: 'kill',
    timeSec: 11,
    position: { x: 41.2, y: 63.3 },
    sightlineEnd: { x: 54.8, y: 62.6 },
    escapeProfile: { type: 'dash', label: 'Tailwind Dash' },
  })
  assert.equal(midPlazaDash.angleType, 'off_angle')
  assert.equal(midPlazaDash.label, 'Off-angle')
  assert.equal(midPlazaDash.confidence, 'high')
  assert.equal(midPlazaDash.signals.isOffAxisOrExposed, true)
  assert.match(midPlazaDash.reason, /Tailwind Dash/)

  const bLinkTp = classifyAngleAggression({
    map: 'Pearl',
    side: 'attack',
    phase: 'mid',
    targetArea: 'B Link / B Site',
    outcome: 'kill',
    timeSec: 16,
    position: { x: 43.8, y: 50.8 },
    sightlineEnd: { x: 26.5, y: 50.8 },
    escapeProfile: { type: 'teleport', label: 'Rendezvous TP' },
  })
  assert.equal(bLinkTp.angleType, 'off_angle')
  assert.equal(bLinkTp.label, 'Off-angle')
  assert.equal(bLinkTp.confidence, 'high')
  assert.equal(bLinkTp.signals.isOffAxisOrExposed, true)
})

test('uses explicit wallSegments clearance for open floor off-angle detection', () => {
  const wallRoom = [
    [10, 10, 90, 10],
    [90, 10, 90, 90],
    [90, 90, 10, 90],
    [10, 90, 10, 10],
  ]
  const exposed = classifyAngleAggression(
    {
      map: 'Custom',
      side: 'defense',
      phase: 'opening',
      targetArea: 'Center Lane',
      outcome: 'kill',
      timeSec: 12,
      position: { x: 50, y: 50 },
      sightlineEnd: { x: 70, y: 62 },
    },
    { wallSegments: wallRoom, offAngleThreshold: 5.8 },
  )
  assert.equal(exposed.angleType, 'off_angle')
  assert.equal(exposed.signals.isOffAxisOrExposed, true)
})

test('getAngleSummary rounds percentages cleanly to 100% and guards 0 rounds without NaN', () => {
  const empty = getAngleSummary({ rounds: [] })
  assert.equal(empty.totalRounds, 0)
  assert.equal(empty.angleBreakdown.length, 3)
  empty.angleBreakdown.forEach((entry) => {
    assert.equal(entry.count, 0)
    assert.equal(entry.pct, 0)
    assert.equal(entry.duelWinPct, 0)
    assert.equal(Number.isNaN(entry.pct), false)
    assert.deepEqual(entry.rounds, [])
  })

  const evenThree = getAngleSummary({
    rounds: [
      { map: 'Pearl', side: 'defense', roundNumber: 1, sniperId: 'p1', outcome: 'kill', timeSec: 8, targetArea: 'B Main' },
      { map: 'Pearl', side: 'defense', roundNumber: 2, sniperId: 'p1', outcome: 'death', timeSec: 40, targetArea: 'B Screen' },
      { map: 'Pearl', side: 'defense', roundNumber: 3, sniperId: 'p1', outcome: 'kill', timeSec: 15, targetArea: 'B Link', escapeProfile: { type: 'dash', label: 'Tailwind Dash' } },
    ],
  })
  assert.equal(evenThree.totalRounds, 3)
  const pctSum = evenThree.angleBreakdown.reduce((acc, item) => acc + item.pct, 0)
  assert.equal(pctSum, 100)
})

test('attaches angleClassification across sample match, multi-match series, and real GRID MIBR JSON', () => {
  const samplePayload = getSampleMatchPayload()
  const sampleRounds = samplePayload.data.rounds
  assert.ok(sampleRounds.length >= 25)
  sampleRounds.forEach((r) => {
    assert.ok(['aggressive', 'passive', 'off_angle'].includes(r.angleClassification?.angleType))
    assert.ok(['Aggressive', 'Passive', 'Off-angle'].includes(r.angleClassification?.angleLabel))
    assert.ok(['high', 'medium'].includes(r.angleClassification?.angleConfidence))
    assert.ok(typeof r.angleClassification?.angleReason === 'string' && r.angleClassification.angleReason.length > 0)
  })

  // Confirm all 3 classes appear naturally on Pearl & Ascent
  const pearlSummary = getAngleSummary(samplePayload.data, { map: 'Pearl', side: 'ALL' })
  pearlSummary.angleBreakdown.forEach((row) => {
    assert.ok(row.count > 0, `Expected > 0 rounds for ${row.type} on Pearl`)
  })
  assert.equal(
    pearlSummary.angleBreakdown.reduce((s, r) => s + r.pct, 0),
    100,
  )
  const ascentSummary = getAngleSummary(samplePayload.data, { map: 'Ascent', side: 'ALL' })
  ascentSummary.angleBreakdown.forEach((row) => {
    assert.ok(row.count > 0, `Expected > 0 rounds for ${row.type} on Ascent`)
  })
  assert.equal(
    ascentSummary.angleBreakdown.reduce((s, r) => s + r.pct, 0),
    100,
  )

  const macroPearl = getMacroTendencySummary(samplePayload.data, { map: 'Pearl', side: 'defense' })
  assert.equal(macroPearl.angleBreakdown.reduce((s, r) => s + r.pct, 0), 100)

  // Real GRID MIBR file
  const mibrText = fs.readFileSync(resolve(ROOT, 'parser', 'output', 'mibr_2775970.json'), 'utf8')
  const parsed = parseAndValidateMatchText(mibrText, 'mibr_2775970.json')
  assert.equal(parsed.ok, true)
  const mibrData = parsed.payload.data
  mibrData.rounds.forEach((r) => {
    assert.ok(['aggressive', 'passive', 'off_angle'].includes(r.angleClassification?.angleType))
  })
  const mibrPearl = getAngleSummary(mibrData, { map: 'Pearl', side: 'ALL' })
  assert.equal(mibrPearl.totalRounds, 2)
  assert.equal(mibrPearl.angleBreakdown.reduce((s, r) => s + r.pct, 0), 100)

  // Series merge path preserves & recomputes angleClassification
  const merged = aggregateSeriesMatches([samplePayload, parsed.payload])
  assert.equal(merged.matchCount, 2)
  merged.payload.data.rounds.forEach((r) => {
    assert.ok(['aggressive', 'passive', 'off_angle'].includes(r.angleClassification?.angleType))
  })
})
