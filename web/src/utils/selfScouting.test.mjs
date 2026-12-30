import test from 'node:test'
import assert from 'node:assert/strict'

import {
  getSampleMatchPayload,
  getSyntheticSelfScoutDemoPayload,
  normalizeMatchProfile,
} from '../data/dataAdapter.js'
import { isPointInSafeFloor } from '../data/mapFloorGeometry.js'
import { generateTakeaways } from './generateTakeaways.js'
import { resolveRoundCounterPlay } from './counterPlayEngine.js'
import { buildScoutingSlice, resolveScoutingPerspective } from './scoutPerspective.js'

const REAL_C9_HANDLES = /\b(OXY|v1c|mitch|moose|runi|Xeppaa|leaf|vanity|Zellsis|jakee|neT|penny)\b/i
const NON_ESTABLISHED_BANNED = [
  /breaks their round/i,
  /denies the operator/i,
  /denies their/i,
  /shuts down/i,
  /forces them off/i,
  /highest-confidence/i,
  /\b(guarantees|proves|always|reliably|definitely|causes)\b/i,
]
const BAD_GRAMMAR = /\b(Prepare|Use|Default|Flush|Drop|Throw)\s+(Requires|Needs|Missing)\b|\bchoke\s+choke\b|\s{2,}/i

test('switches between retained team profiles without changing the imported match', () => {
  const mibrRound = { roundNumber: 1, map: 'Pearl', side: 'defense', sniperId: 'mibr-1' }
  const cloud9Round = { roundNumber: 1, map: 'Pearl', side: 'attack', sniperId: 'c9-1' }
  const profile = {
    meta: {
      teamName: 'MIBR',
      opponentTeam: 'MIBR',
      opposingTeam: 'Cloud9',
      teamPerspectives: {
        Cloud9: {
          meta: {
            teamName: 'Cloud9',
            mapRoundTotals: { Pearl: { attack: 12, defense: 12 } },
          },
          snipers: [{ playerId: 'c9-1', name: 'C9 Player', agent: 'Jett' }],
          rounds: [cloud9Round],
          counterPlan: {},
        },
      },
    },
    snipers: [{ playerId: 'mibr-1', name: 'MIBR Player', agent: 'Jett' }],
    rounds: [mibrRound],
    counterPlan: {},
  }

  const normalizedProfile = normalizeMatchProfile(profile)
  assert.equal(normalizedProfile.meta.teamPerspectives.Cloud9.rounds[0].map, 'Pearl')
  assert.equal(resolveScoutingPerspective(normalizedProfile, { scoutMode: 'self' }).meta.teamName, 'MIBR')
  assert.equal(resolveScoutingPerspective(normalizedProfile, { scoutMode: 'opponent' }).meta.teamName, 'Cloud9')
  const cloud9Slice = buildScoutingSlice(normalizedProfile, {
    scoutMode: 'opponent',
    map: 'Pearl',
    side: 'attack',
  })
  assert.equal(cloud9Slice.rounds[0].sniperId, 'c9-1')
  assert.equal(cloud9Slice.totalSideRounds, 12)
})

test('empty flipped-team side is a finite insufficient slice with an honest message', () => {
  const slice = buildScoutingSlice(
    { meta: { teamName: 'Team Alpha', opponentTeam: 'Team Alpha' }, rounds: [], snipers: [] },
    { scoutMode: 'opponent', teamName: 'Team Beta', map: 'Pearl', side: 'attack' },
  )
  assert.equal(slice.totalRounds, 0)
  assert.equal(slice.confidence.tier, 'insufficient')
  assert.equal(slice.message, 'No sniper rounds recorded for this team on this side.')
  assert.equal(JSON.stringify(slice).includes('NaN'), false)
})

test('self-scout takeaways use internal audit framing and avoid opponent-exploit copy', () => {
  const matchData = getSampleMatchPayload().data
  const takeaways = generateTakeaways({
    matchData,
    filters: { map: 'Pearl', side: 'defense', weaponFilter: 'ALL', economyTier: 'ALL' },
    filteredRounds: matchData.rounds.filter((round) => round.map === 'Pearl' && round.side === 'defense'),
    scoutMode: 'self',
  })
  const copy = takeaways.map((item) => item.text).join('\n')
  assert.match(copy, /your team|your sniper/i)
  assert.match(copy, /predictability|exposure|opponents can/i)
  assert.doesNotMatch(copy, /exploit their/i)
})

test('self-scout retains observed-once Hero-Drop confidence and clean counter-call grammar', () => {
  const heroRound = {
    roundNumber: 1,
    sniperId: 'sniper-1',
    sniperWeapon: 'operator',
    map: 'Pearl',
    side: 'defense',
    targetArea: 'B Screen / B Main',
    position: { x: 11.2, y: 60.5 },
    sightlineEnd: { x: 9.04, y: 42.77 },
    timeSec: 8,
    heroDrop: { dropperName: 'Anchor', dropperArea: 'A Site', keptWeapon: 'Sheriff' },
    counterPlay: { strategyType: 'exploit_weak_anchor', utilityType: 'smoke' },
  }
  const selfDrop = resolveRoundCounterPlay(heroRound, { scoutMode: 'self' })
  assert.equal(selfDrop.statisticalConfidence.tier, 'observed_once')
  assert.match(selfDrop.confidenceCopy, /Observed once/)
  assert.doesNotMatch(selfDrop.confidenceCopy, /Highest-confidence/i)
  assert.match(selfDrop.callout, /Exposure risk.*opponents can/i)

  const utilityRound = {
    ...heroRound,
    heroDrop: null,
    counterPlay: { utilityType: 'smoke', utilityTimeSec: 6 },
  }
  const selfCall = resolveRoundCounterPlay(utilityRound, {
    scoutMode: 'self',
    counterTeamAgents: ['Astra'],
  })
  const opponentCall = resolveRoundCounterPlay(utilityRound, {
    scoutMode: 'opponent',
    counterTeamAgents: ['Astra'],
  })
  assert.match(selfCall.callout, /Opponents can answer with Astra Nebula at B Screen Flush choke/)
  assert.doesNotMatch(selfCall.callout, /choke\s+choke|Prepare Requires/i)
  assert.match(opponentCall.callout, /Flush Astra Nebula/)
  assert.doesNotMatch(opponentCall.callout, /choke\s+choke|Prepare Requires/i)
})

test('Synthetic Self-Scout Demo mounts 2-match self-scout telemetry and exercises all confidence tiers cleanly', () => {
  const payload = getSyntheticSelfScoutDemoPayload()
  const { data } = payload
  assert.equal(payload.isUnavailableSelfScout, undefined)
  assert.equal(payload.isSample, true)
  assert.equal(payload.isSyntheticSelfDemo, true)
  assert.equal(data.meta.matchCount, 2)
  assert.equal(data.meta.isSynthetic, true)
  assert.equal(data.meta.scoutMode, 'self')
  assert.equal(data.meta.teamName, 'Self-Scout Demo')
  assert.doesNotMatch(JSON.stringify(data), REAL_C9_HANDLES)
  assert.equal(JSON.stringify(data).includes('NaN'), false)

  // Every coordinate must sit strictly inside safe playable floor
  for (const r of data.rounds) {
    for (const pt of [
      r.position,
      r.contactPos,
      r.setupPos,
      r.sightlineEnd,
      r.heroDrop?.dropperPosition,
      r.escapeProfile?.endPos,
    ]) {
      if (pt) {
        assert.equal(isPointInSafeFloor(r.map, pt.x, pt.y), true, `${r.map} R${r.roundNumber} out of floor`)
      }
    }
    if (r.phase === 'post_plant') {
      assert.equal(r.spikePlanted, true)
      assert.ok(r.timeSec >= r.plantTimeSec)
    }
  }

  // Pearl Attack organically exercises established, emerging, and observed_once tiers
  const pearlAtk = data.rounds.filter((r) => r.map === 'Pearl' && r.side === 'attack')
  const pearlAtkTakeaways = generateTakeaways({
    matchData: data,
    filters: { map: 'Pearl', side: 'attack', weaponFilter: 'ALL', economyTier: 'ALL' },
    filteredRounds: pearlAtk,
    scoutMode: 'self',
  })
  const tiers = new Set(pearlAtkTakeaways.map((item) => item.confidenceTier))
  assert.equal(tiers.has('established'), true)
  assert.equal(tiers.has('emerging'), true)
  assert.equal(tiers.has('observed_once'), true)
  assert.equal(pearlAtkTakeaways.some((item) => item.isWatchlist && item.confidenceTier === 'observed_once'), true)

  // Check grammar & anti-overclaim invariants across all maps and sides
  const anchorRegex = /\b(A|B|Mid)\s+(?:Main|Screen|Site|Link|Lobby|Entrance|Ramp|Tree|Heaven|Market|Doors|Plaza)(?:\s+[A-Za-z/]+){0,2}\s+choke\b/gi
  const zoneRegex = /\b(A|B)\s+(?:Site|Screen|Main|Link|Lobby|Entrance|Ramp|Tree|Heaven|Market)\b/gi
  for (const map of ['Pearl', 'Ascent']) {
    for (const side of ['attack', 'defense']) {
      const sideRounds = data.rounds.filter((r) => r.map === map && r.side === side)
      assert.ok(sideRounds.length > 0)
      const list = generateTakeaways({
        matchData: data,
        filters: { map, side, weaponFilter: 'ALL', economyTier: 'ALL' },
        filteredRounds: sideRounds,
        scoutMode: 'self',
      })
      for (const item of list) {
        assert.doesNotMatch(item.text, BAD_GRAMMAR, `${map} ${side} ${item.id}: ${item.text}`)
        assert.doesNotMatch(item.text, /\b(guarantees|proves|always|reliably|definitely|causes)\b/i)
        if (item.confidenceTier !== 'established') {
          for (const pat of NON_ESTABLISHED_BANNED) {
            assert.doesNotMatch(item.text, pat, `${map} ${side} ${item.id}: ${item.text}`)
          }
        }
        for (const match of item.text.matchAll(anchorRegex)) {
          const anchorSite = /\bmid\b/i.test(match[0]) ? 'Mid' : (match[0].match(/\b([ab])\b/i)?.[1] || '').toUpperCase()
          const after = item.text.slice(match.index + match[0].length)
          const against = after.match(/\bagainst\s+([^.;]+)/i)
          if (against) {
            for (const zoneMatch of against[1].matchAll(zoneRegex)) {
              assert.equal(zoneMatch[1].toUpperCase(), anchorSite, item.text)
            }
          }
        }
      }
      for (const round of sideRounds) {
        const cp = resolveRoundCounterPlay(round, { scoutMode: 'self', matchData: data })
        assert.doesNotMatch(cp.callout, BAD_GRAMMAR, `${map} R${round.roundNumber}: ${cp.callout}`)
        assert.doesNotMatch(cp.callout, /\b(guarantees|proves|always|reliably|definitely|causes)\b/i)
      }
    }
  }
})