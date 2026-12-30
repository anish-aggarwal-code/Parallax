/**
 * Unified 3-Tier Composition-Aware Counter-Play Priority Engine:
 *  Tier 1: Hero-Drop Macro Exploit (`macro_exploit`)
 *  Tier 2: Verified Choke + Comp-Executable Utility (`verified_choke`)
 *  Tier 3: Directional Disruption Cue (`directional_cue`) — zero fabricated smokes
 */

import { resolveExecutableCounter } from './agentUtilityMap.js'
import { findVerifiedChokeAnchor } from './chokeAnchors.js'
import {
  assessStatisticalConfidence,
  countSupportingMatches,
  frameHeroDrop,
  frameSelfHeroDrop,
  toConfidenceFields,
} from './statisticalConfidence.js'

const HERO_DROP_ELIGIBLE_WEAPONS = new Set(['operator', 'outlaw'])

function norm(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function formatClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:08'
  const whole = Math.round(sec)
  const mins = Math.floor(whole / 60)
  const rem = whole % 60
  return `${mins}:${String(rem).padStart(2, '0')}`
}

function getWeaponToken(round) {
  const raw = String(round?.sniperWeapon || 'operator')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
  return raw || 'operator'
}

function getWeaponDisplay(token) {
  if (token === 'outlaw') return 'Outlaw'
  if (token === 'marshal') return 'Marshal'
  if (token === 'tour_de_force') return 'Tour de Force'
  return 'Operator'
}

export function isHeroDropRound(round) {
  const weapon = getWeaponToken(round)
  if (!HERO_DROP_ELIGIBLE_WEAPONS.has(weapon)) return false
  if (round?.heroDrop && typeof round.heroDrop === 'object') return true
  if (round?.heroDrop === true) return true
  const econ = norm(round?.economy)
  return econ === 'hero-drop' || econ === 'hero drop'
}

export function assessHeroDropConfidence(round, matchData = null) {
  const allRounds = Array.isArray(matchData?.rounds) ? matchData.rounds : [round]
  const supportingRounds = allRounds.filter(isHeroDropRound)
  const observedRounds = supportingRounds.length > 0 ? supportingRounds : [round]
  const count = observedRounds.length
  const total = count
  const matchCount = countSupportingMatches(observedRounds, matchData?.meta?.matchCount || 1)
  const confidence = assessStatisticalConfidence({ count, total, matchCount })

  return {
    ...toConfidenceFields(confidence),
    confidenceSample: { count, total, matchCount },
  }
}

function getCounterAgentsForRound(round, matchData = null, overrideAgents = null) {
  if (Array.isArray(overrideAgents) && overrideAgents.length > 0) {
    return overrideAgents
  }
  if (Array.isArray(round?.counterTeamAgents) && round.counterTeamAgents.length > 0) {
    return round.counterTeamAgents
  }
  const byMap = matchData?.meta?.counterTeamAgents
  if (!byMap || typeof byMap !== 'object' || Array.isArray(byMap)) return []
  const mapName = round?.map
  if (!mapName) return []
  if (Array.isArray(byMap[mapName])) return byMap[mapName]
  const entry = Object.entries(byMap).find(([k]) => norm(k) === norm(mapName))
  return entry && Array.isArray(entry[1]) ? entry[1] : []
}

function getPrimaryHoldLabel(round) {
  const raw = typeof round?.targetArea === 'string' ? round.targetArea.trim() : ''
  if (!raw) return 'hold angle'
  return raw.split('/')[0].trim() || raw
}

function resolveSniperDisplayName(round, sniperMap = {}) {
  const sniper = sniperMap?.[round?.sniperId]
  if (sniper?.name) return sniper.name
  return 'the sniper'
}

export function formatCounterAction({
  status,
  agent,
  ability,
  roleNeeded,
  anchorName,
} = {}) {
  const anchor = String(anchorName || '').trim().replace(/\s+choke$/i, '')
  const choke = anchor ? `the ${anchor} choke` : 'this angle'
  if ((status === 'executable' || status === 'adapted') && agent && ability) {
    return `${agent} ${ability} at ${anchor ? `${anchor} choke` : 'the angle'}`
  }
  if (status === 'role_requirement') {
    const role = String(roleNeeded || 'utility disruption')
      .replace(/^(?:requires|needs|missing)\s+/i, '')
      .trim()
    return `bring a ${role} for ${choke} (not in match comp)`
  }
  return 'clear with flash/recon and swing in pairs'
}

function buildChokeCallout({
  resolution,
  anchorName,
  utilityTimeSec,
  sniperName,
  targetArea,
  weaponDisplay,
  scoutMode,
}) {
  const clock = formatClock(utilityTimeSec)
  if (scoutMode === 'self') {
    if (resolution.status === 'role_requirement') {
      return `Opponents lacking a dome smoker would need to ${formatCounterAction({
        status: resolution.status,
        roleNeeded: resolution.roleNeeded,
        anchorName,
      })}.`
    }
    const action = formatCounterAction({
      status: resolution.status,
      agent: resolution.agent,
      ability: resolution.ability,
      anchorName,
    })
    return resolution.status === 'executable' || resolution.status === 'adapted'
      ? `Opponents can answer with ${action}.`
      : `How opponents punish this: ${action} at ${clock}.`
  }
  const verbByType = {
    smoke: 'Flush',
    flash: 'Pop',
    recon: 'Lead with',
    molly: 'Drop',
  }
  if (resolution.status === 'executable') {
    const verb = verbByType[resolution.recommendedType] || 'Deploy'
    const roleClause =
      resolution.recommendedType === 'smoke'
        ? `to cut off ${sniperName}'s ${weaponDisplay} line`
        : `to clear ${sniperName} off ${targetArea}`
    return `${verb} ${resolution.agent} ${resolution.ability} on ${anchorName} at ${clock} ${roleClause}.`
  }
  if (resolution.status === 'adapted') {
    const verb = verbByType[resolution.recommendedType] || 'Use'
    return `${verb} ${resolution.agent} ${resolution.ability} on ${anchorName} at ${clock} (${resolution.note}).`
  }
  return `${resolution.note} on ${anchorName} at ${clock} to contest ${sniperName}'s ${targetArea} line.`
}

function buildDirectionalCallout({
  resolution,
  primaryZone,
  utilityTimeSec,
  scoutMode,
}) {
  const clock = formatClock(utilityTimeSec)
  if (scoutMode === 'self') {
    if (resolution.status === 'executable' || resolution.status === 'adapted') {
      return `Opponents can answer with ${resolution.agent} ${resolution.ability} on ${primaryZone} and swing in pairs at ${clock}.`
    }
    return `How opponents punish this: ${formatCounterAction({ status: resolution.status })} on ${primaryZone}.`
  }
  if (resolution.status === 'executable' || resolution.status === 'adapted') {
    const extra = resolution.status === 'adapted' ? ` (${resolution.note})` : ''
    return `No flush choke on ${primaryZone} — clear with ${resolution.agent} ${resolution.ability} at ${clock} and swing in pairs.${extra}`
  }
  return `No flush choke on ${primaryZone} — ${resolution.note}; clear together and double-swing at ${clock}.`
}

/**
 * Resolve structured Counter-Play guidance for a single sniper round using the
 * strict 3-tier tactical hierarchy (Hero-Drop Exploit > Verified Choke > Directional Cue).
 */
export function resolveRoundCounterPlay(round, context = {}) {
  const scoutMode = context?.scoutMode === 'self' ? 'self' : 'opponent'
  const existing = round?.counterPlay && typeof round.counterPlay === 'object'
    ? round.counterPlay
    : {}
  const contactPos = round?.contactPos || round?.position || null
  const sightlineEnd = round?.sightlineEnd || null
  const repeekPos = existing.repeekPos || sightlineEnd || null
  const weaponToken = getWeaponToken(round)
  const weaponDisplay = getWeaponDisplay(weaponToken)
  const sniperName = resolveSniperDisplayName(round, context?.sniperMap)
  const targetArea = round?.targetArea || 'this angle'
  const primaryZone = getPrimaryHoldLabel(round)
  const utilityTimeSec = Number.isFinite(existing.utilityTimeSec)
    ? existing.utilityTimeSec
    : Number.isFinite(round?.timeSec)
      ? Math.max(0, Math.min(round.timeSec, 8))
      : 8

  // Tier 1 — Hero-Drop Macro Exploit (Priority 1)
  const hasWeakAnchorExploit =
    isHeroDropRound(round) &&
    (Boolean(round?.heroDrop?.dropperArea) ||
      norm(existing.strategyType) === 'exploit_weak_anchor')

  if (hasWeakAnchorExploit) {
    const drop = round.heroDrop || {}
    const dropperName = drop.dropperName || 'their dropper'
    const keptWeapon = drop.keptWeapon || 'a sidearm'
    const dropperArea = drop.dropperArea || 'the weak site'
    const callout = scoutMode === 'self'
      ? `Exposure risk — opponents can pressure ${dropperArea}, where the anchor kept ${keptWeapon}.`
      : typeof existing.callout === 'string' && existing.callout.trim()
        ? existing.callout.trim()
        : `Avoid ${sniperName}'s ${targetArea} ${weaponDisplay}; pressure ${dropperArea} against ${dropperName}'s ${keptWeapon}.`
    const confidenceAssessment = assessHeroDropConfidence(round, context?.matchData)
    const { count, total, matchCount } = confidenceAssessment.confidenceSample

    return {
      ...existing,
      ...confidenceAssessment,
      callout,
      strategyType: 'exploit_weak_anchor',
      priority: 'macro_exploit',
      placementBasis: 'macro_exploit',
      confidence: 'high',
      statisticalConfidence: confidenceAssessment.confidence,
      confidenceCopy: scoutMode === 'self'
        ? frameSelfHeroDrop(
            confidenceAssessment.confidence,
            count,
            total,
            matchCount,
            dropperArea,
          )
        : frameHeroDrop(
            confidenceAssessment.confidence,
            count,
            total,
            matchCount,
          ),
      anchorId: null,
      anchorName: null,
      recommendedAgent: null,
      recommendedAbility: null,
      abilityResolution: null,
      utilityType: existing.utilityType || 'smoke',
      utilityTimeSec,
      utilityPos: existing.utilityPos || contactPos,
      repeekPos,
    }
  }

  const preferredRaw = norm(existing.utilityType) || 'smoke'
  const preferredUtility =
    preferredRaw === 'smoke' ||
    preferredRaw === 'flash' ||
    preferredRaw === 'recon' ||
    preferredRaw === 'molly'
      ? preferredRaw
      : 'smoke'
  const counterTeamAgents = getCounterAgentsForRound(
    round,
    context?.matchData,
    context?.counterTeamAgents,
  )

  // Tier 2 — Verified Curated Choke + Comp-Executable Utility
  const choke = findVerifiedChokeAnchor(
    round?.map,
    contactPos,
    sightlineEnd,
    targetArea,
    preferredUtility,
  )

  if (choke.placementBasis === 'verified_choke') {
    const resolution = resolveExecutableCounter(preferredUtility, counterTeamAgents)
    const resolvedUtilType =
      resolution.recommendedType === 'trade_swing'
        ? preferredUtility
        : resolution.recommendedType

    return {
      ...existing,
      callout: buildChokeCallout({
        resolution,
        anchorName: choke.anchorName,
        utilityTimeSec,
        sniperName,
        targetArea: primaryZone,
        weaponDisplay,
        scoutMode,
      }),
      strategyType: 'utility_deny',
      priority: 'verified_choke',
      placementBasis: 'verified_choke',
      confidence: resolution.status === 'executable' ? 'high' : 'medium',
      anchorId: choke.anchorId,
      anchorName: choke.anchorName,
      recommendedAgent: resolution.agent,
      recommendedAbility: resolution.ability,
      abilityResolution: resolution,
      utilityType: resolvedUtilType,
      utilityTimeSec,
      utilityPos: { x: choke.x, y: choke.y },
      repeekPos,
    }
  }

  // Tier 3 — Directional Disruption Cue (no fake geometric midpoint smoke)
  const disruptionPreferred =
    preferredUtility === 'smoke' ? 'recon' : preferredUtility
  const resolution = resolveExecutableCounter(disruptionPreferred, counterTeamAgents)
  const resolvedUtilType =
    resolution.recommendedType === 'trade_swing' || resolution.recommendedType === 'smoke'
      ? 'flash'
      : resolution.recommendedType

  return {
    ...existing,
    callout: buildDirectionalCallout({
      resolution,
      primaryZone,
      utilityTimeSec,
      scoutMode,
    }),
    strategyType: 'utility_deny',
    priority: 'directional_cue',
    placementBasis: 'directional_cue',
    confidence: 'medium',
    anchorId: null,
    anchorName: null,
    recommendedAgent: resolution.agent,
    recommendedAbility: resolution.ability,
    abilityResolution: resolution,
    utilityType: resolvedUtilType,
    utilityTimeSec,
    utilityPos: null,
    repeekPos,
  }
}

export function summarizeCounterPlayBreakdown(rounds) {
  const list = Array.isArray(rounds) ? rounds : []
  const counts = {
    total: list.length,
    macroExploitCount: 0,
    verifiedChokeCount: 0,
    directionalCueCount: 0,
    executableCount: 0,
    adaptedCount: 0,
    roleRequirementCount: 0,
  }

  for (const round of list) {
    const cp = round?.counterPlay
    if (!cp || typeof cp !== 'object') continue
    if (cp.priority === 'macro_exploit') counts.macroExploitCount += 1
    else if (cp.priority === 'verified_choke') counts.verifiedChokeCount += 1
    else if (cp.priority === 'directional_cue') counts.directionalCueCount += 1

    const st = cp.abilityResolution?.status
    if (st === 'executable') counts.executableCount += 1
    else if (st === 'adapted') counts.adaptedCount += 1
    else if (st === 'role_requirement') counts.roleRequirementCount += 1
  }

  return counts
}
