import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

import {
  getSampleMatchPayload,
  normalizeMatchProfile,
  parseAndValidateMatchText,
  resolveRoundPositionProvenance,
} from '../data/dataAdapter.js'
import {
  buildPositionProvenance,
  getMacroTendencySummary,
  getPage3Kpis,
  getPositionProvenanceSummary,
} from './matchAnalytics.js'
import { buildFullSeriesMarkdown, buildMarkdownBrief } from './exportBrief.js'
import { classifyAngleAggression } from './angleClassifier.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..', '..', '..')

test('event-only rounds never fabricate setupPos and mark first_contact + holdDurationMeasured=false', () => {
  const normalized = normalizeMatchProfile({
    meta: { opponentTeam: 'EventOnly', maps: ['Pearl'] },
    snipers: [{ playerId: 'p1', name: 'Ace', agent: 'Jett' }],
    rounds: [
      {
        roundNumber: 1,
        sniperId: 'p1',
        map: 'Pearl',
        side: 'defense',
        phase: 'opening',
        economy: 'full-buy',
        targetArea: 'B Main',
        position: { x: 11.2, y: 60.5 },
        sightlineEnd: { x: 9.04, y: 42.77 },
        outcome: 'kill',
        timeSec: 8,
        killsInRound: 1,
        opponentWonRound: false,
        counterPlay: {
          callout: 'Smoke B Main',
          utilityType: 'smoke',
          utilityTimeSec: 5,
          utilityPos: { x: 10.1, y: 51.2 },
          repeekPos: { x: 9.04, y: 42.77 },
        },
        // Intentionally test dishonest incoming flag without setupPos
        positionBasis: 'setup_and_contact',
        setupPos: null,
      },
    ],
    counterPlan: {},
  })

  const r = normalized.rounds[0]
  assert.equal(r.setupPos, null)
  assert.deepEqual(r.contactPos, { x: 11.2, y: 60.5 })
  assert.equal(r.positionBasis, 'first_contact')
  assert.equal(r.holdDurationMeasured, false)
  assert.equal(r.angleClassification.angleConfidence, 'medium')
  assert.match(r.angleClassification.angleReason, /inferred from first-contact position/)
})

test('genuine pre-contact setup snapshots stay distinct from contactPos and yield high confidence', () => {
  const round = {
    map: 'Pearl',
    side: 'defense',
    phase: 'opening',
    targetArea: 'B Main / B Screen',
    outcome: 'kill',
    timeSec: 9,
    position: { x: 11.2, y: 60.5 },
    contactPos: { x: 11.2, y: 60.5 },
    setupPos: { x: 12.11, y: 56.64 },
    positionBasis: 'setup_and_contact',
    positionEventType: 'player-damaged-player',
    holdDurationMeasured: false,
    sightlineEnd: { x: 9.04, y: 42.77 },
  }

  const prov = resolveRoundPositionProvenance(round)
  assert.deepEqual(prov.setupPos, { x: 12.11, y: 56.64 })
  assert.deepEqual(prov.contactPos, { x: 11.2, y: 60.5 })
  assert.notDeepEqual(prov.setupPos, prov.contactPos)
  assert.equal(prov.positionBasis, 'setup_and_contact')

  const cls = classifyAngleAggression(round)
  assert.equal(cls.angleType, 'aggressive')
  assert.equal(cls.confidence, 'high')
  assert.doesNotMatch(cls.reason, /inferred from first-contact position/)
})

test('positionProvenance.mode resolves cleanly to first_contact_only, mixed, and setup_verified', () => {
  const setupRound = {
    map: 'Pearl',
    side: 'defense',
    position: { x: 11.2, y: 60.5 },
    contactPos: { x: 11.2, y: 60.5 },
    setupPos: { x: 12.1, y: 56.6 },
    positionBasis: 'setup_and_contact',
    holdDurationMeasured: false,
  }
  const contactRound = {
    map: 'Pearl',
    side: 'defense',
    position: { x: 39.2, y: 69.5 },
    contactPos: { x: 39.2, y: 69.5 },
    setupPos: null,
    positionBasis: 'first_contact',
    holdDurationMeasured: false,
  }

  const onlyFirst = buildPositionProvenance([contactRound])
  assert.equal(onlyFirst.mode, 'first_contact_only')
  assert.equal(onlyFirst.setupVerifiedCount, 0)
  assert.equal(onlyFirst.firstContactOnlyCount, 1)
  assert.equal(onlyFirst.holdDurationMeasured, false)
  assert.match(onlyFirst.summaryText, /first-contact events/)

  const mixed = buildPositionProvenance([setupRound, contactRound])
  assert.equal(mixed.mode, 'mixed')
  assert.equal(mixed.setupVerifiedCount, 1)
  assert.equal(mixed.firstContactOnlyCount, 1)
  assert.equal(mixed.holdDurationMeasured, false)

  const verified = buildPositionProvenance([setupRound])
  assert.equal(verified.mode, 'setup_verified')
  assert.equal(verified.setupVerifiedCount, 1)
  assert.equal(verified.firstContactOnlyCount, 0)
  assert.equal(verified.holdDurationMeasured, false)

  // Sample Match should be mixed; MIBR should be first_contact_only; Cloud9 should be setup_verified
  const sample = getSampleMatchPayload().data
  const sampleProv = getPositionProvenanceSummary(sample, { map: 'ALL', side: 'ALL' })
  assert.equal(sampleProv.mode, 'mixed')
  assert.equal(sampleProv.holdDurationMeasured, false)
  assert.equal(sampleProv.setupVerifiedCount + sampleProv.firstContactOnlyCount, sample.rounds.length)
  assert.equal(
    getMacroTendencySummary(sample, { map: 'Pearl', side: 'attack' }).positionProvenance.mode,
    'mixed',
  )

  const mibrText = fs.readFileSync(resolve(ROOT, 'parser', 'output', 'mibr_2775970.json'), 'utf8')
  const mibrData = parseAndValidateMatchText(mibrText, 'mibr_2775970.json').payload.data
  const mibrProv = getPositionProvenanceSummary(mibrData, { map: 'ALL', side: 'ALL' })
  assert.equal(mibrProv.mode, 'first_contact_only')
  assert.equal(mibrProv.setupVerifiedCount, 0)
  assert.equal(mibrProv.firstContactOnlyCount, mibrData.rounds.length)
  assert.equal(mibrProv.holdDurationMeasured, false)

  // Markdown & Full Series exports include Methodology provenance line
  const lotusRounds = mibrData.rounds.filter((r) => r.map === 'Lotus' && r.side === 'defense')
  const mibrMd = buildMarkdownBrief({
    matchData: mibrData,
    filters: { map: 'Lotus', side: 'defense' },
    kpis: getPage3Kpis(mibrData, { map: 'Lotus', side: 'defense' }),
    filteredRounds: lotusRounds,
  })
  assert.match(mibrMd, /> \*\*Methodology:\*\* Positions reflect first-contact events/)
  assert.match(mibrMd, /Verified `Post-Plant` tags require an observed spike-plant event/)

  const sampleFullMd = buildFullSeriesMarkdown(sample)
  assert.match(sampleFullMd, /> \*\*Methodology:\*\* \d+ of \d+ rounds include pre-contact setup/)
})
