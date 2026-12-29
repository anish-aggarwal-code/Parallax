import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

import {
  computeTimingWindow,
  getSampleMatchPayload,
  parseAndValidateMatchText,
  resolveRoundTimingAndPhase,
} from '../data/dataAdapter.js'
import {
  getMacroTendencySummary,
  getPage3Kpis,
  getRoundTimelineEvents,
  getTimingSummary,
} from './matchAnalytics.js'
import { generateTakeaways } from './generateTakeaways.js'
import { buildFullSeriesMarkdown, buildMarkdownBrief } from './exportBrief.js'
import { classifyAngleAggression } from './angleClassifier.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..', '..', '..')

test('computes pure round-clock timingWindow boundaries across 0–20s, 20–40s, and 40s+', () => {
  assert.equal(computeTimingWindow(18), '0_20')
  assert.equal(computeTimingWindow(20), '0_20')
  assert.equal(computeTimingWindow(21), '20_40')
  assert.equal(computeTimingWindow(40), '20_40')
  assert.equal(computeTimingWindow(41), '40_plus')
  assert.equal(computeTimingWindow(-1), null)
  assert.equal(computeTimingWindow(null), null)
  assert.equal(computeTimingWindow(Number.NaN), null)
})

test('never marks unplanted late rounds as Post-Plant and gates post_plant on spike plant', () => {
  const unplantedMid = resolveRoundTimingAndPhase({
    timeSec: 38,
    spikePlanted: false,
    plantTimeSec: null,
  })
  assert.equal(unplantedMid.timingWindow, '20_40')
  assert.equal(unplantedMid.phase, 'mid')
  assert.equal(unplantedMid.spikePlanted, false)

  const unplantedLate = resolveRoundTimingAndPhase({
    timeSec: 52,
    spikePlanted: false,
    plantTimeSec: null,
  })
  assert.equal(unplantedLate.timingWindow, '40_plus')
  assert.equal(unplantedLate.phase, 'late_preplant')
  assert.equal(unplantedLate.spikePlanted, false)

  const realPostPlant = resolveRoundTimingAndPhase({
    timeSec: 38,
    spikePlanted: true,
    plantTimeSec: 32,
  })
  assert.equal(realPostPlant.timingWindow, '20_40')
  assert.equal(realPostPlant.phase, 'post_plant')
  assert.equal(realPostPlant.spikePlanted, true)
  assert.equal(realPostPlant.plantTimeSec, 32)

  // Contact occurred BEFORE spike plant even though plant happened later in the round
  const contactBeforeLatePlant = resolveRoundTimingAndPhase({
    timeSec: 51,
    spikePlanted: true,
    plantTimeSec: 51.78,
  })
  assert.equal(contactBeforeLatePlant.timingWindow, '40_plus')
  assert.equal(contactBeforeLatePlant.phase, 'late_preplant')

  // Legacy pre-parsed round tagged "post-plant" solely from old >35s bug without plant proof
  const legacyUnverified = resolveRoundTimingAndPhase({
    timeSec: 66,
    phase: 'post-plant',
  })
  assert.equal(legacyUnverified.spikePlanted, false)
  assert.equal(legacyUnverified.timingWindow, '40_plus')
  assert.equal(legacyUnverified.phase, 'late_preplant')

  // Unplanted late hold must classify as Passive without Post-plant wording
  const cls = classifyAngleAggression({
    map: 'Pearl',
    side: 'defense',
    phase: 'late_preplant',
    spikePlanted: false,
    targetArea: 'B Main / B Screen',
    timeSec: 52,
    outcome: 'no_contact',
    position: { x: 11.2, y: 60.5 },
    sightlineEnd: { x: 9.04, y: 42.77 },
  })
  assert.equal(cls.angleType, 'passive')
  assert.equal(cls.signals.timingBucket, 'late')
  assert.match(cls.reason, /Late pre-plant/)
  assert.doesNotMatch(cls.reason, /Post-plant/)
})

test('getTimingSummary and getMacroTendencySummary compute canonical window comparisons without NaN', () => {
  const empty = getTimingSummary({ rounds: [] })
  assert.equal(empty.totalRounds, 0)
  assert.equal(empty.knownTimingRounds, 0)
  empty.timingBreakdown.forEach((b) => {
    assert.equal(b.count, 0)
    assert.equal(b.pct, 0)
    assert.equal(b.duelWinPct, 0)
    assert.equal(Number.isNaN(b.pct), false)
  })

  const sample = getSampleMatchPayload().data
  const pearlAtk = getTimingSummary(sample, { map: 'Pearl', side: 'attack' })
  assert.equal(pearlAtk.knownTimingRounds, 9)
  assert.equal(
    pearlAtk.timingBreakdown.reduce((acc, row) => acc + row.pct, 0),
    100,
  )
  assert.equal(pearlAtk.windowComparison.early.count, 5)
  assert.equal(pearlAtk.windowComparison.mid.count, 1)
  assert.equal(pearlAtk.windowComparison.latePrePlant.count, 1)
  assert.equal(pearlAtk.windowComparison.postPlant.count, 2)
  assert.equal(pearlAtk.windowComparison.early.dominantArea, 'B Screen / B Main')
  assert.equal(pearlAtk.windowComparison.mid.dominantArea, 'B Link / B Site')

  const macro = getMacroTendencySummary(sample, { map: 'Pearl', side: 'attack' })
  assert.equal(macro.timingBreakdown.length, 4)
  assert.equal(macro.windowComparison.postPlant.count, 2)
})

test('normalizes real MIBR GRID JSON without false Post-Plant labels and keeps Op-Death Loss 2/2', () => {
  const rawMibr = fs.readFileSync(resolve(ROOT, 'parser', 'output', 'mibr_2775970.json'), 'utf8')
  const parsed = parseAndValidateMatchText(rawMibr, 'mibr_2775970.json')
  assert.equal(parsed.ok, true)
  const mibr = parsed.payload.data

  // Old >35s Lotus rounds (R4=66s, R6=59s, R10=60s) had no spike plant evidence -> late_preplant (40_plus)
  const lotus = mibr.rounds.filter((r) => r.map === 'Lotus')
  assert.equal(lotus.length, 7)
  assert.ok(lotus.every((r) => r.spikePlanted === false))
  assert.ok(
    lotus
      .filter((r) => r.timeSec > 40)
      .every((r) => r.phase === 'late_preplant' && r.timingWindow === '40_plus'),
  )
  assert.ok(
    lotus
      .filter((r) => r.timeSec > 20 && r.timeSec <= 40)
      .every((r) => r.phase === 'mid' && r.timingWindow === '20_40'),
  )
  assert.ok(
    lotus
      .filter((r) => r.timeSec <= 20)
      .every((r) => r.phase === 'opening' && r.timingWindow === '0_20'),
  )

  const pearlDefKpis = getPage3Kpis(mibr, { map: 'Pearl', side: 'defense' })
  assert.equal(pearlDefKpis.opDeaths, 2)
  assert.equal(pearlDefKpis.opDeathLosses, 2)
  assert.equal(pearlDefKpis.opDeathLossPct, 100)

  const lotusMd = buildMarkdownBrief({
    matchData: mibr,
    filters: { map: 'Lotus', side: 'defense' },
    kpis: getPage3Kpis(mibr, { map: 'Lotus', side: 'defense' }),
    filteredRounds: lotus,
  })
  assert.match(lotusMd, /### Contact Timing \(0–20s vs 20–40s\)/)
  assert.match(lotusMd, /\| 40s\+ Pre-Plant \| 43% \(3 of 7/)
  assert.match(lotusMd, /\| Post-Plant \(Spike down\) \| 0% \(0 of 7/)
})

test('emits spike_plant milestone only on planted rounds, timing takeaway, and export Markdown table', () => {
  const sample = getSampleMatchPayload().data
  const r18 = sample.rounds.find(
    (r) => r.map === 'Pearl' && r.side === 'attack' && r.roundNumber === 18,
  )
  const r18Timeline = getRoundTimelineEvents(r18)
  const plantEvent = r18Timeline.events.find((ev) => ev.type === 'spike_plant')
  assert.ok(plantEvent)
  assert.equal(plantEvent.timeSec, 52)
  assert.equal(plantEvent.label, 'Spike Planted')

  const r8 = sample.rounds.find(
    (r) => r.map === 'Pearl' && r.side === 'defense' && r.roundNumber === 8,
  )
  const r8Timeline = getRoundTimelineEvents(r8)
  assert.equal(r8Timeline.events.some((ev) => ev.type === 'spike_plant'), false)

  const pearlAtkRounds = sample.rounds.filter((r) => r.map === 'Pearl' && r.side === 'attack')
  const takeaways = generateTakeaways({
    matchData: sample,
    filters: { map: 'Pearl', side: 'attack', weaponFilter: 'ALL', economyTier: 'ALL' },
    filteredRounds: pearlAtkRounds,
    opNoun: 'sniper round',
  })
  const timingTakeaway = takeaways.find((t) => t.id === 'timing-split')
  assert.ok(timingTakeaway)
  assert.match(timingTakeaway.text, /0–20s/)
  assert.match(timingTakeaway.text, /20–40s/)

  const md = buildMarkdownBrief({
    matchData: sample,
    filters: { map: 'Pearl', side: 'attack' },
    kpis: getPage3Kpis(sample, { map: 'Pearl', side: 'attack' }),
    filteredRounds: pearlAtkRounds,
  })
  assert.match(md, /### Contact Timing \(0–20s vs 20–40s\)/)
  assert.match(md, /\| Window \| Frequency \| Top Hold \| Duel Win \| Rounds \|/)
  assert.match(md, /\| 0–20s \(Early\) \|/)
  assert.match(md, /\| 20–40s \(Mid\) \|/)
  assert.match(md, /\| 40s\+ Pre-Plant \|/)
  assert.match(md, /\| Post-Plant \(Spike down\) \|/)

  const fullMd = buildFullSeriesMarkdown(sample)
  assert.match(fullMd, /### Contact Timing \(0–20s vs 20–40s\)/)
})
