import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

import { resolveExecutableCounter } from './agentUtilityMap.js'
import { CURATED_CHOKE_ANCHORS, findVerifiedChokeAnchor } from './chokeAnchors.js'
import { resolveRoundCounterPlay, summarizeCounterPlayBreakdown } from './counterPlayEngine.js'
import { generateTakeaways } from './generateTakeaways.js'
import { buildMarkdownBrief } from './exportBrief.js'
import { getPage3Kpis } from './matchAnalytics.js'
import { getSampleMatchPayload, parseAndValidateMatchText } from '../data/dataAdapter.js'
import { isPointInSafeFloor } from '../data/mapFloorGeometry.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..', '..', '..')

test('Hero-Drop rounds always prioritize macro_exploit over choke or utility guesswork', () => {
  const heroRound = {
    roundNumber: 4,
    sniperId: 'p1',
    sniperWeapon: 'operator',
    map: 'Pearl',
    side: 'defense',
    economy: 'hero-drop',
    targetArea: 'B Main / B Screen',
    position: { x: 11.2, y: 60.5 },
    sightlineEnd: { x: 9.04, y: 42.77 },
    timeSec: 9,
    heroDrop: {
      dropperName: 'Mako',
      dropperAgent: 'Astra',
      droppedWeapon: 'Operator',
      keptWeapon: 'Sheriff',
      dropperArea: 'A Site',
      dropperPosition: { x: 91.49, y: 40.01 },
    },
    counterPlay: {
      callout: "Avoid Kiro's B Main Operator angle; fast-hit A Site against Mako's Sheriff anchor.",
      strategyType: 'exploit_weak_anchor',
      utilityType: 'smoke',
      utilityTimeSec: 6,
      utilityPos: { x: 11.2, y: 60.5 },
      repeekPos: { x: 9.04, y: 42.77 },
    },
  }

  const cp = resolveRoundCounterPlay(heroRound, {
    counterTeamAgents: ['Astra', 'Sova', 'Killjoy', 'KAY/O', 'Neon'],
    sniperMap: { p1: { name: 'Kiro', agent: 'Jett' } },
  })
  assert.equal(cp.priority, 'macro_exploit')
  assert.equal(cp.placementBasis, 'macro_exploit')
  assert.equal(cp.strategyType, 'exploit_weak_anchor')
  assert.equal(cp.confidence, 'high')
  assert.match(cp.callout, /A Site/)
})

test('curated Pearl and Ascent choke anchors lie strictly in playable floor and beat geometric midpoints', () => {
  for (const [mapName, anchors] of Object.entries(CURATED_CHOKE_ANCHORS)) {
    anchors.forEach((a) => {
      assert.equal(
        isPointInSafeFloor(mapName, a.x, a.y),
        true,
        `${mapName} choke ${a.name} (${a.x}, ${a.y}) must sit inside safe playable floor`,
      )
    })
  }

  // Pearl Attack B Screen (9.04, 42.77) -> B Main (11.2, 60.5): snaps strictly to B Screen Flush (10.2, 48.8), not naive t=0.6 midpoint
  const choke = findVerifiedChokeAnchor(
    'Pearl',
    { x: 9.04, y: 42.77 },
    { x: 11.2, y: 60.5 },
    'B Screen / B Main',
    'smoke',
  )
  assert.equal(choke.placementBasis, 'verified_choke')
  assert.equal(choke.anchorName, 'B Screen Flush')
  assert.equal(choke.x, 10.2)
  assert.equal(choke.y, 48.8)

  // Choke closer than 2.4 map units (24 SVG units) to sniper feet must NOT spawn right on top of sniper
  const tooClose = findVerifiedChokeAnchor(
    'Pearl',
    { x: 10.2, y: 48.8 },
    { x: 11.2, y: 60.5 },
    'B Screen / B Main',
    'smoke',
  )
  assert.notEqual(tooClose.anchorName, 'B Screen Flush')
})

test('comp-aware resolver adapts or surfaces role_requirement instead of hallucinating missing mollies', () => {
  // No flush molly in comp -> must NOT return unflagged molly
  const noMollyComp = ['Omen', 'Jett', 'Sova', 'Skye', 'Cypher']
  const mollyRes = resolveExecutableCounter('molly', noMollyComp)
  assert.equal(mollyRes.status, 'adapted')
  assert.notEqual(mollyRes.recommendedType, 'molly')
  assert.equal(mollyRes.agent, 'Sova')
  assert.equal(mollyRes.ability, 'Owl Drone')
  assert.match(mollyRes.note, /Adapted to Sova \(Owl Drone\)/)

  // Comp with true molly agent -> executable
  const killjoyComp = ['Astra', 'Sova', 'Killjoy', 'KAY/O', 'Neon']
  const kjRes = resolveExecutableCounter('molly', killjoyComp)
  assert.equal(kjRes.status, 'executable')
  assert.equal(kjRes.agent, 'Killjoy')
  assert.equal(kjRes.ability, 'Nanoswarm')

  // Comp with zero smoke / zero flash / zero recon -> role_requirement
  const dryComp = ['Jett', 'Chamber', 'Sage', 'Deadlock', 'Iso']
  const dryRes = resolveExecutableCounter('smoke', dryComp)
  assert.equal(dryRes.status, 'role_requirement')
  assert.equal(dryRes.agent, null)
  assert.match(dryRes.note, /Requires Controller dome smoke/)
})

test('unmapped corridors and fallback maps return directional_cue without fabricating fake smokes', () => {
  // Open Pearl Mid Plaza -> Mid Shops lane (no doorway choke on lower mid)
  const openMidRound = {
    roundNumber: 8,
    sniperId: 'p1',
    sniperWeapon: 'operator',
    map: 'Pearl',
    side: 'defense',
    economy: 'full-buy',
    targetArea: 'Mid Plaza / Mid Shops',
    position: { x: 39.2, y: 69.5 },
    sightlineEnd: { x: 37.2, y: 82.8 },
    timeSec: 41,
    counterPlay: { utilityType: 'smoke', utilityTimeSec: 31 },
  }
  const midCp = resolveRoundCounterPlay(openMidRound, {
    counterTeamAgents: ['Astra', 'Sova', 'Killjoy', 'KAY/O', 'Neon'],
    sniperMap: { p1: { name: 'Kiro', agent: 'Jett' } },
  })
  assert.equal(midCp.priority, 'directional_cue')
  assert.equal(midCp.placementBasis, 'directional_cue')
  assert.equal(midCp.utilityPos, null)
  assert.equal(midCp.recommendedAgent, 'Sova')
  assert.equal(midCp.recommendedAbility, 'Owl Drone')
  assert.match(midCp.callout, /No flush choke/)

  // Fallback VCT map (Lotus) -> never fabricates Pearl/Ascent choke coordinates
  const lotusCp = resolveRoundCounterPlay(
    {
      roundNumber: 4,
      sniperId: '14',
      map: 'Lotus',
      side: 'defense',
      targetArea: 'C Main',
      position: { x: 27.54, y: 54.81 },
      sightlineEnd: { x: 51.75, y: 60.68 },
      timeSec: 66,
      counterPlay: { utilityType: 'smoke', utilityTimeSec: 8 },
    },
    { counterTeamAgents: ['Omen', 'Fade', 'Raze', 'Killjoy', 'Viper'] },
  )
  assert.equal(lotusCp.priority, 'directional_cue')
  assert.equal(lotusCp.placementBasis, 'directional_cue')
  assert.equal(lotusCp.utilityPos, null)
  assert.equal(lotusCp.recommendedAgent, 'Fade')
  assert.equal(lotusCp.recommendedAbility, 'Prowler')
})

test('Team Vesper sampleMatch and real GRID datasets populate valid 3-tier counterPlay summaries', () => {
  const sample = getSampleMatchPayload().data
  assert.ok(Array.isArray(sample.meta.counterTeamAgents.Pearl))
  assert.equal(sample.meta.counterTeamAgents.Pearl.length, 5)
  assert.ok(Array.isArray(sample.meta.counterTeamAgents.Ascent))
  assert.equal(sample.meta.counterTeamAgents.Ascent.length, 5)

  const summary = summarizeCounterPlayBreakdown(sample.rounds)
  assert.ok(summary.macroExploitCount > 0)
  assert.ok(summary.verifiedChokeCount > 0)
  assert.ok(summary.directionalCueCount > 0)

  const mibrText = fs.readFileSync(resolve(ROOT, 'parser', 'output', 'mibr_2775970.json'), 'utf8')
  const mibrData = parseAndValidateMatchText(mibrText, 'mibr_2775970.json').payload.data
  assert.equal(mibrData.rounds.length, 11)
  mibrData.rounds.forEach((r) => {
    assert.ok(['macro_exploit', 'verified_choke', 'directional_cue'].includes(r.counterPlay.priority))
  })
})

test('Layer 2 takeaways and Markdown brief cite weak-anchor priority, verified choke tools, and countering comp', () => {
  const sample = getSampleMatchPayload().data
  const pearlAtk = sample.rounds.filter((r) => r.map === 'Pearl' && r.side === 'attack')

  const takeaways = generateTakeaways({
    matchData: sample,
    filters: { map: 'Pearl', side: 'attack', weaponFilter: 'ALL', economyTier: 'ALL' },
    filteredRounds: pearlAtk,
    opNoun: 'sniper round',
  })

  // Weak-anchor macro exploit must rank #1 when Hero-Drops exist
  assert.equal(takeaways[0]?.id, 'weak-anchor')
  const primaryHold = takeaways.find((t) => t.id === 'primary-hold')
  assert.ok(primaryHold)
  assert.match(primaryHold.text, /Astra Nebula/)
  assert.match(primaryHold.text, /B Screen choke/)

  const md = buildMarkdownBrief({
    matchData: sample,
    filters: { map: 'Pearl', side: 'attack', weaponFilter: 'ALL', economyTier: 'ALL' },
    kpis: getPage3Kpis(sample, { map: 'Pearl', side: 'attack' }),
    filteredRounds: pearlAtk,
    sniperMap: Object.fromEntries(sample.snipers.map((s) => [s.playerId, s])),
  })
  assert.match(md, /Countering Comp:.*Astra, Sova, Killjoy, KAY\/O, Neon/)
  assert.match(md, /\[Macro Exploit\]/)
  assert.match(md, /Astra · Nebula \(Verified choke\)/)
  assert.match(md, /Killjoy · Nanoswarm \(Directional cue\)/)
})
