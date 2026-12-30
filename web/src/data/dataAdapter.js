import { clampToPlayableFloor, isPointInSafeFloor } from './mapFloorGeometry.js'
import cloud9SelfScoutAggregate from './cloud9SelfScoutAggregate.json' with { type: 'json' }
import mibrAggregateCaseStudy from './mibrAggregateCaseStudy.json' with { type: 'json' }
import sampleMatch from './sampleMatch.json' with { type: 'json' }
import syntheticSelfScoutDemo from './syntheticSelfScoutDemo.json' with { type: 'json' }
import { buildRoundAngleClassification } from '../utils/angleClassifier.js'
import { canonicalizeAgentName } from '../utils/agentUtilityMap.js'
import { resolveRoundCounterPlay } from '../utils/counterPlayEngine.js'

export const MAX_FILE_BYTES = 25 * 1024 * 1024
const LAST_MATCH_STORAGE_KEY = 'parallax_last_imported_match_v1'
const REQUIRED_ROOT_KEYS = ['meta', 'snipers', 'rounds', 'counterPlan']

export const CANONICAL_SNIPER_WEAPONS = ['operator', 'outlaw', 'marshal', 'tour_de_force']
export const SNIPER_WEAPON_PRIORITY = {
  operator: 4,
  tour_de_force: 3,
  outlaw: 2,
  marshal: 1,
}
export const SNIPER_WEAPON_LABELS = {
  operator: 'Operator',
  outlaw: 'Outlaw',
  marshal: 'Marshal',
  tour_de_force: 'Tour de Force',
}
export const CANONICAL_ECONOMY_TIERS = ['eco', 'force', 'bonus', 'full_buy']
export const CANONICAL_TIMING_WINDOWS = ['0_20', '20_40', '40_plus']
export const CANONICAL_PHASES = ['opening', 'mid', 'late_preplant', 'post_plant']
export const CANONICAL_POSITION_BASES = [
  'setup_and_contact',
  'ability_and_contact',
  'first_contact',
]
export const TIMING_WINDOW_LABELS = {
  '0_20': '0–20s',
  '20_40': '20–40s',
  '40_plus': '40s+',
}
export const PHASE_LABELS = {
  opening: 'Opening (0–20s)',
  mid: 'Mid-Round (20–40s)',
  late_preplant: 'Late Pre-Plant (40s+)',
  post_plant: 'Post-Plant',
}
export const CANONICAL_ESCAPE_TYPES = [
  'dash',
  'teleport',
  'reposition',
  'held_angle',
  'traded_death',
]
export const ESCAPE_TYPE_LABELS = {
  dash: 'Tailwind Dash',
  teleport: 'Rendezvous TP',
  reposition: 'Dry Fall-Back',
  held_angle: 'Held Angle',
  traded_death: 'Traded / Eliminated',
}

function parseSniperWeaponToken(raw) {
  if (raw === undefined || raw === null) return null
  const text = String(raw).trim()
  if (!text) return null
  const cleaned = text
    .toLowerCase()
    .replace(/^(damagedealtsource|weapon|ability)[-_: ]+/g, '')
  const token = cleaned.replace(/[\s_-]+/g, ' ').trim()
  if (!token || token.includes('headhunter') || token.includes('head hunter')) {
    return null
  }
  const words = token.split(' ')
  if (token === 'operator' || words.includes('operator')) return 'operator'
  if (token === 'outlaw' || words.includes('outlaw')) return 'outlaw'
  if (token === 'marshal' || words.includes('marshal')) return 'marshal'
  const compact = token.replace(/\s+/g, '')
  if (
    token === 'tour de force' ||
    token.includes('tour de force') ||
    compact.includes('tourdeforce')
  ) {
    return 'tour_de_force'
  }
  return null
}

/**
 * Normalize a sniper weapon identifier to one of the 4 canonical values.
 * Defaults missing/legacy values to "operator" and never classifies "headhunter".
 */
export function normalizeSniperWeapon(raw, fallback = 'operator') {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return fallback
  }
  return parseSniperWeaponToken(raw) || fallback
}

function parseEconomyTierToken(raw) {
  if (raw === undefined || raw === null) return null
  const text = String(raw).trim()
  if (!text) return null
  const token = text.toLowerCase().replace(/[\s-]+/g, '_')
  const aliases = {
    eco: 'eco',
    save: 'eco',
    pistol: 'eco',
    force: 'force',
    force_buy: 'force',
    half_buy: 'force',
    bonus: 'bonus',
    full_buy: 'full_buy',
    full: 'full_buy',
    buy: 'full_buy',
  }
  return aliases[token] || null
}

/**
 * Normalize an economy tier identifier to eco | force | bonus | full_buy.
 */
export function normalizeEconomyTier(raw, fallback = 'full_buy') {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return fallback
  }
  return parseEconomyTierToken(raw) || fallback
}

/**
 * Infer a round's canonical economyTier when explicit metadata is absent (legacy JSONs).
 */
export function inferEconomyTier(round) {
  const explicit = parseEconomyTierToken(round?.economyTier)
  if (explicit) return explicit
  const weapon = normalizeSniperWeapon(round?.sniperWeapon, 'operator')
  if (weapon === 'outlaw') return 'force'
  if (weapon === 'marshal') {
    const rn = Number(round?.roundNumber)
    return rn === 1 || rn === 13 ? 'eco' : 'force'
  }
  return 'full_buy'
}

/**
 * Compute pure round-clock timing window bucket ("0_20" | "20_40" | "40_plus").
 */
export function computeTimingWindow(contactTimeSec) {
  if (
    typeof contactTimeSec !== 'number' ||
    !Number.isFinite(contactTimeSec) ||
    contactTimeSec < 0
  ) {
    return null
  }
  if (contactTimeSec <= 20) return '0_20'
  if (contactTimeSec <= 40) return '20_40'
  return '40_plus'
}

/**
 * Resolve event-gated tactical phase and decoupled clock timing window.
 * Never infers "post_plant" solely from elapsed time > 35s.
 */
export function resolveRoundTimingAndPhase(round) {
  const contactTime =
    typeof round?.timeSec === 'number' && Number.isFinite(round.timeSec) && round.timeSec >= 0
      ? round.timeSec
      : null
  const hasExplicitSpikeBool = typeof round?.spikePlanted === 'boolean'
  const rawPlantTime =
    typeof round?.plantTimeSec === 'number' &&
    Number.isFinite(round.plantTimeSec) &&
    round.plantTimeSec >= 0
      ? round.plantTimeSec
      : null
  const plantTimeSec = hasExplicitSpikeBool && !round.spikePlanted ? null : rawPlantTime
  const spikePlanted = hasExplicitSpikeBool
    ? round.spikePlanted
    : plantTimeSec !== null || round?.isPostPlant === true

  const timingWindow = computeTimingWindow(contactTime)

  const hasTimestampedPostPlant =
    spikePlanted === true &&
    plantTimeSec !== null &&
    contactTime !== null &&
    contactTime >= plantTimeSec
  const hasLegacyExplicitPostPlant =
    round?.isPostPlant === true && (!hasExplicitSpikeBool || round.spikePlanted === true)

  let phase
  if (hasTimestampedPostPlant || hasLegacyExplicitPostPlant) {
    phase = 'post_plant'
  } else if (contactTime !== null) {
    if (contactTime <= 20) phase = 'opening'
    else if (contactTime <= 40) phase = 'mid'
    else phase = 'late_preplant'
  } else {
    const raw = String(round?.phase || '').trim().toLowerCase()
    if (raw === 'post_plant' || raw === 'post-plant') {
      phase = spikePlanted || round?.isPostPlant === true ? 'post_plant' : 'late_preplant'
    } else if (raw === 'late_preplant' || raw === 'late-preplant' || raw === 'late') {
      phase = 'late_preplant'
    } else if (raw === 'mid' || raw === 'mid-round') {
      phase = 'mid'
    } else {
      phase = 'opening'
    }
  }

  return {
    spikePlanted,
    plantTimeSec,
    timingWindow,
    phase,
  }
}

/**
 * Resolve honest setup vs first-contact position provenance for a sniper round.
 * Never fabricates setupPos from contactPos when pre-contact telemetry is absent.
 */
export function resolveRoundPositionProvenance(round) {
  const contactPos = isCoordInBounds(round?.contactPos)
    ? { x: round.contactPos.x, y: round.contactPos.y }
    : isCoordInBounds(round?.position)
      ? { x: round.position.x, y: round.position.y }
      : null
  const hasSetupPos = isCoordInBounds(round?.setupPos)
  const setupPos = hasSetupPos ? { x: round.setupPos.x, y: round.setupPos.y } : null

  const rawBasis = String(round?.positionBasis || '').trim().toLowerCase()
  let positionBasis = 'first_contact'
  if (hasSetupPos) {
    positionBasis = rawBasis === 'ability_and_contact' ? 'ability_and_contact' : 'setup_and_contact'
  }

  const rawEventType =
    typeof round?.positionEventType === 'string' && round.positionEventType.trim()
      ? round.positionEventType.trim()
      : null
  const outcome = String(round?.outcome || '').trim().toLowerCase()
  const positionEventType =
    rawEventType ||
    (outcome === 'no_contact' || outcome === 'no contact'
      ? 'round_snapshot'
      : 'first_contact_event')

  const holdDurationMeasured = round?.holdDurationMeasured === true

  return {
    contactPos,
    setupPos,
    positionBasis,
    positionEventType,
    holdDurationMeasured,
  }
}

function normalizeRoundsByEconomyTier(rawMapTiers) {
  if (!isPlainObject(rawMapTiers)) return undefined
  const out = {}
  for (const [mapName, sides] of Object.entries(rawMapTiers)) {
    if (!isPlainObject(sides)) continue
    out[mapName] = {}
    for (const sideKey of ['attack', 'defense']) {
      const sideCounts = isPlainObject(sides[sideKey]) ? sides[sideKey] : {}
      const normalizedSide = {}
      for (const tier of CANONICAL_ECONOMY_TIERS) {
        const val = Number(sideCounts[tier])
        normalizedSide[tier] = Number.isFinite(val) && val >= 0 ? Math.trunc(val) : 0
      }
      out[mapName][sideKey] = normalizedSide
    }
  }
  return out
}

function parseEscapeTypeToken(raw) {
  if (raw === undefined || raw === null) return null
  const token = String(raw).trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (CANONICAL_ESCAPE_TYPES.includes(token)) return token
  if (token.includes('dash') || token.includes('tailwind')) return 'dash'
  if (token.includes('teleport') || token.includes('rendezvous') || token === 'tp') {
    return 'teleport'
  }
  if (token.includes('reposition') || token.includes('fall') || token.includes('retreat')) {
    return 'reposition'
  }
  if (token.includes('held') || token.includes('repeek') || token.includes('re_peek')) {
    return 'held_angle'
  }
  if (token.includes('traded') || token.includes('death') || token.includes('eliminated')) {
    return 'traded_death'
  }
  return null
}

function deriveSafeEscapeEndPos(round, stepUnits = 6.8) {
  const mapName = round?.map
  const origin = round?.position
  const sight = round?.sightlineEnd
  if (!isCoordInBounds(origin)) return null

  const safeOrigin = clampToPlayableFloor(mapName, origin)
  const ox = safeOrigin.x
  const oy = safeOrigin.y
  let vx = 0
  let vy = 0

  if (isCoordInBounds(sight)) {
    const dx = sight.x - ox
    const dy = sight.y - oy
    const len = Math.hypot(dx, dy)
    if (len > 0.5) {
      // Escape vector moves backward away from the peek sightline into cover
      vx = -dx / len
      vy = -dy / len
    }
  }

  if (vx === 0 && vy === 0) {
    vx = 1
    vy = 0
  }

  const nx = -vy
  const ny = vx
  const probeAngles = [
    [vx, vy],
    [vx * 0.86 + nx * 0.5, vy * 0.86 + ny * 0.5],
    [vx * 0.86 - nx * 0.5, vy * 0.86 - ny * 0.5],
    [vx * 0.5 + nx * 0.86, vy * 0.5 + ny * 0.86],
    [vx * 0.5 - nx * 0.86, vy * 0.5 - ny * 0.86],
  ]

  for (const scale of [1, 0.72, 0.48]) {
    for (const [ax, ay] of probeAngles) {
      const cx = Number((ox + ax * stepUnits * scale).toFixed(2))
      const cy = Number((oy + ay * stepUnits * scale).toFixed(2))
      if (cx >= 0 && cx <= 100 && cy >= 0 && cy <= 100 && isPointInSafeFloor(mapName, cx, cy)) {
        return { x: cx, y: cy }
      }
    }
  }

  const fallback = clampToPlayableFloor(
    mapName,
    { x: ox + vx * (stepUnits * 0.5), y: oy + vy * (stepUnits * 0.5) },
    safeOrigin,
  )
  return Math.hypot(fallback.x - ox, fallback.y - oy) >= 1.2 ? fallback : null
}

/**
 * Derive or normalize post-shot escape telemetry (dash | teleport | reposition | held_angle | traded_death).
 */
export function inferEscapeProfile(round, sniperAgentMap = {}) {
  const contactTime = Number.isFinite(round?.timeSec) ? round.timeSec : null
  const rawProfile = round?.escapeProfile

  if (isPlainObject(rawProfile)) {
    const parsedType = parseEscapeTypeToken(rawProfile.type) || 'held_angle'
    const label =
      typeof rawProfile.label === 'string' && rawProfile.label.trim()
        ? rawProfile.label.trim()
        : ESCAPE_TYPE_LABELS[parsedType]
    const timeSec =
      Number.isFinite(rawProfile.timeSec) && rawProfile.timeSec >= 0
        ? Number(rawProfile.timeSec.toFixed(1))
        : contactTime !== null
          ? Number((contactTime + (parsedType === 'traded_death' ? 1.5 : 1.8)).toFixed(1))
          : null

    let endPos = null
    if (parsedType !== 'traded_death' && parsedType !== 'held_angle') {
      if (isCoordInBounds(rawProfile.endPos)) {
        endPos = clampToPlayableFloor(round?.map, rawProfile.endPos, round?.position)
      } else if (!('endPos' in rawProfile && rawProfile.endPos === null)) {
        endPos = deriveSafeEscapeEndPos(round)
      }
    }
    return { type: parsedType, label, timeSec, endPos }
  }

  const outcome = String(round?.outcome || '').trim().toLowerCase()
  const agent = String(sniperAgentMap?.[round?.sniperId] || '').trim().toLowerCase()
  const note = String(round?.note || '').trim().toLowerCase()
  const escapeHint = String(round?.escapeUsed || round?.abilityUsed || '').trim().toLowerCase()
  const explicitShiftPos = isCoordInBounds(round?.postShotPosition)
    ? clampToPlayableFloor(round?.map, round.postShotPosition, round?.position)
    : null

  const diedWithinWindow =
    outcome === 'death' ||
    outcome === 'trade' ||
    (Number.isFinite(round?.diedWithinSec) && round.diedWithinSec <= 3)

  if (diedWithinWindow) {
    return {
      type: 'traded_death',
      label: ESCAPE_TYPE_LABELS.traded_death,
      timeSec: contactTime !== null ? Number((contactTime + 1.5).toFixed(1)) : null,
      endPos: null,
    }
  }

  const isDash =
    escapeHint.includes('tailwind') ||
    escapeHint.includes('dash') ||
    (agent === 'jett' &&
      (outcome === 'kill' || note.includes('dash') || note.includes('tailwind') || Boolean(explicitShiftPos)))

  if (isDash) {
    return {
      type: 'dash',
      label: ESCAPE_TYPE_LABELS.dash,
      timeSec: contactTime !== null ? Number((contactTime + 1.8).toFixed(1)) : null,
      endPos: explicitShiftPos || deriveSafeEscapeEndPos(round, 7.0),
    }
  }

  const isTeleport =
    escapeHint.includes('rendezvous') ||
    escapeHint.includes('tp') ||
    (agent === 'chamber' &&
      (outcome === 'kill' || note.includes('rendezvous') || note.includes('tp') || Boolean(explicitShiftPos)))

  if (isTeleport) {
    return {
      type: 'teleport',
      label: ESCAPE_TYPE_LABELS.teleport,
      timeSec: contactTime !== null ? Number((contactTime + 1.6).toFixed(1)) : null,
      endPos: explicitShiftPos || deriveSafeEscapeEndPos(round, 7.2),
    }
  }

  const shiftedSignificantly =
    explicitShiftPos &&
    isCoordInBounds(round?.position) &&
    Math.hypot(explicitShiftPos.x - round.position.x, explicitShiftPos.y - round.position.y) >= 3.0

  if (
    shiftedSignificantly ||
    (outcome === 'kill' &&
      (note.includes('fall back') ||
        note.includes('fell back') ||
        note.includes('reposition') ||
        note.includes('retreat') ||
        round?.repositioned === true))
  ) {
    return {
      type: 'reposition',
      label: ESCAPE_TYPE_LABELS.reposition,
      timeSec: contactTime !== null ? Number((contactTime + 2.2).toFixed(1)) : null,
      endPos: explicitShiftPos || deriveSafeEscapeEndPos(round, 5.5),
    }
  }

  return {
    type: 'held_angle',
    label:
      note.includes('re-peek') || note.includes('repeek')
        ? 'Re-Peeked Angle'
        : ESCAPE_TYPE_LABELS.held_angle,
    timeSec: contactTime !== null ? Number((contactTime + 2.0).toFixed(1)) : null,
    endPos: null,
  }
}

/**
 * Normalize a validated match_profile object so legacy and new multi-sniper datasets
 * expose consistent round.sniperWeapon, round.economyTier, and round.escapeProfile fields.
 */
function normalizeCounterTeamAgentsMap(raw) {
  if (!isPlainObject(raw)) return null
  const normalized = {}
  for (const [mapKey, agents] of Object.entries(raw)) {
    const cleanMap = typeof mapKey === 'string' ? mapKey.trim() : ''
    if (!cleanMap || !Array.isArray(agents)) continue
    const deduped = []
    const seen = new Set()
    for (const rawAgent of agents) {
      const canonical = canonicalizeAgentName(rawAgent)
      if (canonical && !seen.has(canonical)) {
        seen.add(canonical)
        deduped.push(canonical)
      }
    }
    if (deduped.length > 0) {
      normalized[cleanMap] = deduped
    }
  }
  return Object.keys(normalized).length > 0 ? normalized : {}
}

/**
 * Retrieve the opposing (countering) team's agent roster for a given map.
 */
export function getCounterTeamAgents(matchData, mapName) {
  if (!matchData) return []
  const targetMap = typeof mapName === 'string' ? mapName.trim().toLowerCase() : ''
  const rawMap = matchData?.meta?.counterTeamAgents

  if (isPlainObject(rawMap)) {
    if (targetMap && targetMap !== 'all') {
      const matchedKey = Object.keys(rawMap).find(
        (key) => key.trim().toLowerCase() === targetMap,
      )
      if (matchedKey && Array.isArray(rawMap[matchedKey])) {
        return rawMap[matchedKey].map(canonicalizeAgentName).filter(Boolean)
      }
    } else if (!targetMap) {
      const firstKey = Object.keys(rawMap)[0]
      if (firstKey && Array.isArray(rawMap[firstKey])) {
        return rawMap[firstKey].map(canonicalizeAgentName).filter(Boolean)
      }
    }
  }

  if (Array.isArray(matchData?.rounds) && targetMap && targetMap !== 'all') {
    for (const round of matchData.rounds) {
      if (
        typeof round?.map === 'string' &&
        round.map.trim().toLowerCase() === targetMap &&
        Array.isArray(round?.counterTeamAgents) &&
        round.counterTeamAgents.length > 0
      ) {
        return round.counterTeamAgents.map(canonicalizeAgentName).filter(Boolean)
      }
    }
  }

  return []
}

export function normalizeMatchProfile(data) {
  if (!isPlainObject(data)) return data
  const normalizedMeta = isPlainObject(data.meta) ? { ...data.meta } : data.meta
  if (normalizedMeta && 'roundsByEconomyTier' in normalizedMeta) {
    const tiers = normalizeRoundsByEconomyTier(normalizedMeta.roundsByEconomyTier)
    if (tiers) {
      normalizedMeta.roundsByEconomyTier = tiers
    } else {
      delete normalizedMeta.roundsByEconomyTier
    }
  }
  if (normalizedMeta && 'counterTeamAgents' in normalizedMeta) {
    const normalizedCounters = normalizeCounterTeamAgentsMap(normalizedMeta.counterTeamAgents)
    if (normalizedCounters) {
      normalizedMeta.counterTeamAgents = normalizedCounters
    } else {
      delete normalizedMeta.counterTeamAgents
    }
  }
  if (normalizedMeta && isPlainObject(normalizedMeta.teamPerspectives)) {
    normalizedMeta.teamPerspectives = Object.fromEntries(
      Object.entries(normalizedMeta.teamPerspectives)
        .filter(([, profile]) => isPlainObject(profile))
        .map(([teamName, profile]) => [teamName, normalizeMatchProfile(profile)]),
    )
  }
  const sniperAgentMap = {}
  const sniperMetaMap = {}
  if (Array.isArray(data.snipers)) {
    data.snipers.forEach((sniper) => {
      if (sniper?.playerId) {
        sniperAgentMap[sniper.playerId] = sniper.agent || ''
        sniperMetaMap[sniper.playerId] = sniper
      }
    })
  }

  const normalizedRounds = Array.isArray(data.rounds)
    ? data.rounds.map((round) => {
        if (!isPlainObject(round)) return round
        const sniperWeapon = normalizeSniperWeapon(round.sniperWeapon, 'operator')
        const economyTier = inferEconomyTier({ ...round, sniperWeapon })
        const escapeProfile = inferEscapeProfile(round, sniperAgentMap)
        const { spikePlanted, plantTimeSec, timingWindow, phase } =
          resolveRoundTimingAndPhase(round)
        const {
          contactPos,
          setupPos,
          positionBasis,
          positionEventType,
          holdDurationMeasured,
        } = resolveRoundPositionProvenance(round)
        const angleClassification = buildRoundAngleClassification({
          ...round,
          phase,
          spikePlanted,
          plantTimeSec,
          timingWindow,
          contactPos,
          setupPos,
          positionBasis,
          positionEventType,
          holdDurationMeasured,
          sniperWeapon,
          economyTier,
          escapeProfile,
        })
        const enrichedRound = {
          ...round,
          phase,
          spikePlanted,
          plantTimeSec,
          timingWindow,
          contactPos,
          setupPos,
          positionBasis,
          positionEventType,
          holdDurationMeasured,
          sniperWeapon,
          economyTier,
          escapeProfile,
          angleClassification,
        }
        const mapCounterAgents =
          Array.isArray(round.counterTeamAgents) && round.counterTeamAgents.length > 0
            ? round.counterTeamAgents.map(canonicalizeAgentName).filter(Boolean)
            : getCounterTeamAgents({ meta: normalizedMeta }, enrichedRound.map)
        const counterPlay = resolveRoundCounterPlay(enrichedRound, {
          matchData: { meta: normalizedMeta },
          sniperMap: sniperMetaMap,
          counterTeamAgents: mapCounterAgents,
          scoutMode: normalizedMeta?.scoutMode || 'opponent',
        })
        return {
          ...enrichedRound,
          counterPlay,
        }
      })
    : data.rounds

  return {
    ...data,
    meta: normalizedMeta,
    rounds: normalizedRounds,
  }
}

/**
 * Guard division against zero or non-finite denominators.
 */
export function safeDivide(numerator, denominator) {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
    return null
  }
  return numerator / denominator
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isCoordInBounds(point) {
  if (!isPlainObject(point)) return false
  return (
    typeof point.x === 'number' &&
    typeof point.y === 'number' &&
    Number.isFinite(point.x) &&
    Number.isFinite(point.y) &&
    point.x >= 0 &&
    point.x <= 100 &&
    point.y >= 0 &&
    point.y <= 100
  )
}

function looksLikeJsonl(text) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (lines.length < 2) return false
  let validLines = 0
  for (let i = 0; i < Math.min(lines.length, 5); i += 1) {
    try {
      const parsed = JSON.parse(lines[i])
      if (isPlainObject(parsed)) validLines += 1
    } catch {
      return false
    }
  }
  return validLines >= 2
}

/**
 * Validate a parsed match_profile JSON object against the locked data contract.
 */
export function validateMatchProfile(data) {
  if (!isPlainObject(data)) {
    return {
      ok: false,
      title: 'Invalid match schema',
      detail: 'Root JSON payload must be an object containing meta, snipers, rounds, and counterPlan.',
    }
  }

  const missingKeys = REQUIRED_ROOT_KEYS.filter((key) => !(key in data))
  if (missingKeys.length > 0) {
    return {
      ok: false,
      title: 'Missing required schema keys',
      detail: `Missing root key(s): ${missingKeys.join(', ')}. See Supported files for the expected match_profile schema.`,
    }
  }

  if (!isPlainObject(data.meta) || !Array.isArray(data.meta.maps) || data.meta.maps.length === 0) {
    return {
      ok: false,
      title: 'Invalid meta section',
      detail: 'meta must be an object with a non-empty maps array.',
    }
  }

  if (
    data.meta.roundsByEconomyTier !== undefined &&
    !isPlainObject(data.meta.roundsByEconomyTier)
  ) {
    return {
      ok: false,
      title: 'Invalid meta section',
      detail: 'meta.roundsByEconomyTier must be an object keyed by map name when provided.',
    }
  }

  if (
    data.meta.counterTeamAgents !== undefined &&
    !isPlainObject(data.meta.counterTeamAgents)
  ) {
    return {
      ok: false,
      title: 'Invalid meta section',
      detail: 'meta.counterTeamAgents must be an object keyed by map name when provided.',
    }
  }

  if (!Array.isArray(data.snipers)) {
    return {
      ok: false,
      title: 'Invalid snipers list',
      detail: 'snipers must be an array of sniper player profiles.',
    }
  }

  if (!Array.isArray(data.rounds) || data.rounds.length === 0) {
    return {
      ok: false,
      title: 'No sniper rounds found',
      detail: 'The rounds array is empty. Datasets must contain at least 1 sniper round record.',
    }
  }

  for (let i = 0; i < data.rounds.length; i += 1) {
    const round = data.rounds[i]
    if (!isPlainObject(round)) {
      return {
        ok: false,
        title: 'Invalid round record',
        detail: `Round entry at index ${i} must be an object.`,
      }
    }
    if (
      round.sniperWeapon !== undefined &&
      round.sniperWeapon !== null &&
      String(round.sniperWeapon).trim() !== '' &&
      !parseSniperWeaponToken(round.sniperWeapon)
    ) {
      return {
        ok: false,
        title: 'Invalid sniperWeapon field',
        detail: `Round ${round.roundNumber ?? i + 1} has unsupported sniperWeapon "${round.sniperWeapon}". Expected operator, outlaw, marshal, or tour_de_force.`,
      }
    }
    if (
      round.economyTier !== undefined &&
      round.economyTier !== null &&
      String(round.economyTier).trim() !== '' &&
      !parseEconomyTierToken(round.economyTier)
    ) {
      return {
        ok: false,
        title: 'Invalid economyTier field',
        detail: `Round ${round.roundNumber ?? i + 1} has unsupported economyTier "${round.economyTier}". Expected eco, force, bonus, or full_buy.`,
      }
    }
    if (!isCoordInBounds(round.position) || !isCoordInBounds(round.sightlineEnd)) {
      return {
        ok: false,
        title: 'Out-of-bounds map coordinates',
        detail: `Round ${round.roundNumber ?? i + 1} has position or sightlineEnd coordinates outside 0–100 bounds.`,
      }
    }
    if (round.escapeProfile !== undefined && round.escapeProfile !== null) {
      if (!isPlainObject(round.escapeProfile)) {
        return {
          ok: false,
          title: 'Invalid escapeProfile field',
          detail: `Round ${round.roundNumber ?? i + 1} escapeProfile must be an object when provided.`,
        }
      }
      if (
        round.escapeProfile.endPos !== undefined &&
        round.escapeProfile.endPos !== null &&
        !isCoordInBounds(round.escapeProfile.endPos)
      ) {
        return {
          ok: false,
          title: 'Out-of-bounds escapeProfile coordinates',
          detail: `Round ${round.roundNumber ?? i + 1} has escapeProfile.endPos outside 0–100 bounds.`,
        }
      }
    }
    if (
      round.angleClassification !== undefined &&
      round.angleClassification !== null &&
      !isPlainObject(round.angleClassification)
    ) {
      return {
        ok: false,
        title: 'Invalid angleClassification field',
        detail: `Round ${round.roundNumber ?? i + 1} angleClassification must be an object when provided.`,
      }
    }
  }

  if (!isPlainObject(data.counterPlan)) {
    return {
      ok: false,
      title: 'Invalid counterPlan section',
      detail: 'counterPlan must be an object keyed by [map]_[side] (e.g., Pearl_defense).',
    }
  }

  return { ok: true, data: normalizeMatchProfile(data) }
}

/**
 * Parse and validate a raw JSON text string (file contents or pasted JSON).
 */
export function parseAndValidateMatchText(rawText, filename = 'Imported Match.json') {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return {
      ok: false,
      title: 'Empty file or input',
      detail: 'No JSON content was found. Select a non-empty match_profile .json file or paste valid JSON.',
    }
  }

  const byteSize = new Blob([rawText]).size
  if (byteSize > MAX_FILE_BYTES) {
    return {
      ok: false,
      title: 'Input exceeds 25 MB limit',
      detail: `Payload size is ${(byteSize / (1024 * 1024)).toFixed(1)} MB. Maximum supported size is 25 MB.`,
    }
  }

  if (/\.jsonl$/i.test(filename) || looksLikeJsonl(rawText)) {
    return {
      ok: false,
      title: 'Raw GRID .jsonl log detected',
      detail:
        'Convert raw .jsonl logs first with the companion Python parser: python parser/parse_grid.py match.jsonl --team "Team Name" --output match_profile.json',
    }
  }

  let parsed
  try {
    parsed = JSON.parse(rawText)
  } catch {
    return {
      ok: false,
      title: 'Invalid JSON syntax',
      detail: 'Could not parse JSON syntax. See Supported files to verify the expected match_profile structure.',
    }
  }

  const validation = validateMatchProfile(parsed)
  if (!validation.ok) return validation

  const normalizedData = validation.data
  return {
    ok: true,
    payload: {
      filename,
      isSample: Boolean(normalizedData.meta?.isSynthetic),
      importedAt: new Date().toISOString(),
      data: normalizedData,
    },
  }
}

/**
 * Read, validate, and normalize a File object from file input or drag-and-drop.
 */
export async function importMatchFile(file) {
  if (!file) {
    return {
      ok: false,
      title: 'No file selected',
      detail: 'Choose a .json match telemetry file up to 25 MB.',
    }
  }

  if (/\.jsonl$/i.test(file.name)) {
    return {
      ok: false,
      title: 'Raw GRID .jsonl log detected',
      detail:
        'Parallax imports processed match_profile .json files. Run `python parser/parse_grid.py match.jsonl --team "Team Name" --output match_profile.json` first.',
    }
  }

  const isJsonName = /\.json$/i.test(file.name)
  const isJsonType = !file.type || file.type === 'application/json' || file.type === 'text/json'
  if (!isJsonName && !isJsonType) {
    return {
      ok: false,
      title: 'Unsupported file format',
      detail: `Selected file "${file.name}" is not a .json match profile.`,
    }
  }

  if (file.size === 0) {
    return {
      ok: false,
      title: 'Empty file',
      detail: `"${file.name}" is 0 bytes. Select a valid match_profile .json file.`,
    }
  }

  if (file.size > MAX_FILE_BYTES) {
    return {
      ok: false,
      title: 'File exceeds 25 MB limit',
      detail: `Selected file is ${(file.size / (1024 * 1024)).toFixed(1)} MB. Maximum supported size is 25 MB.`,
    }
  }

  try {
    const text = await file.text()
    return parseAndValidateMatchText(text, file.name)
  } catch {
    return {
      ok: false,
      title: 'File read error',
      detail: 'Unable to read the selected file from disk.',
    }
  }
}

/**
 * Validate and normalize multiple .json match files cleanly in selection order.
 */
export async function importMatchFiles(files) {
  const list = Array.from(files || []).filter(Boolean)
  if (list.length === 0) {
    return {
      ok: false,
      title: 'No files selected',
      detail: 'Choose one or more parsed GRID .json match files.',
    }
  }

  const payloads = []
  for (const file of list) {
    const result = await importMatchFile(file)
    if (!result.ok) {
      return result
    }
    payloads.push(result.payload)
  }

  return { ok: true, payloads }
}

/**
 * Return the built-in synthetic sample match payload.
 */
export function getSampleMatchPayload() {
  return {
    filename: 'parallax-sample-match.json',
    isSample: true,
    importedAt: new Date().toISOString(),
    data: normalizeMatchProfile(structuredClone(sampleMatch)),
  }
}

function buildAggregateCounterAgentsMap(cloned) {
  const mapAgents = {}
  const entries = Object.entries(cloned?.mapAggregates || {})
  for (const [name, slice] of entries) {
    if (Array.isArray(slice?.counterTeamAgents) && slice.counterTeamAgents.length > 0) {
      mapAgents[name] = slice.counterTeamAgents
    }
  }
  if (
    Object.keys(mapAgents).length === 0 &&
    Array.isArray(cloned?.counterTeamAgents) &&
    cloned.counterTeamAgents.length > 0
  ) {
    mapAgents[cloned.mapName || 'Pearl'] = cloned.counterTeamAgents
  }
  return mapAgents
}

/**
 * Return the built-in strictly aggregate real VCT MIBR case study payload (zero raw GRID telemetry).
 */
export function getMibrAggregatePayload() {
  const cloned = structuredClone(mibrAggregateCaseStudy)
  return {
    filename: 'mibrAggregateCaseStudy.json',
    isSample: true,
    isAggregateCaseStudy: true,
    importedAt: new Date().toISOString(),
    data: {
      ...cloned,
      meta: {
        opponentTeam: cloned.teamName || 'MIBR',
        vsTeam: cloned.opponentName || null,
        matchLabel: cloned.tournament || 'VCT Americas (GRID Match)',
        isSynthetic: false,
        isAggregateCaseStudy: true,
        maps: Array.isArray(cloned.mapsIncluded) && cloned.mapsIncluded.length > 0
          ? cloned.mapsIncluded
          : [cloned.mapName || 'Pearl'],
        matchCount: cloned.matchCount || 1,
        seriesCount: cloned.seriesCount || null,
        counterTeamAgents: buildAggregateCounterAgentsMap(cloned),
      },
    },
  }
}

/**
 * Return the bundled aggregate-only Cloud9 VCT self-scout payload when it contains sniper rounds.
 */
export function getCloud9SelfScoutPayload() {
  const aggregate = cloud9SelfScoutAggregate?.default || cloud9SelfScoutAggregate
  if (!aggregate || aggregate.dataMode !== 'aggregate_vct_case_study') return null
  const allMaps = aggregate.mapAggregates || {}
  const hasRounds = Object.values(allMaps).some((slice) =>
    ['Attack', 'Defense'].some((side) => (slice?.sides?.[side]?.sampleSummary?.totalSniperRounds || 0) > 0),
  )
  if (!hasRounds) return null
  const cloned = structuredClone(aggregate)
  return {
    filename: 'cloud9SelfScoutAggregate.json',
    isSample: true,
    isAggregateCaseStudy: true,
    importedAt: new Date().toISOString(),
    data: {
      ...cloned,
      meta: {
        teamName: cloned.teamName || 'Cloud9',
        opponentTeam: cloned.teamName || 'Cloud9',
        vsTeam: cloned.opponentName || 'MIBR',
        matchLabel: cloned.tournament || 'VCT Americas (GRID Match)',
        isSynthetic: false,
        isAggregateCaseStudy: true,
        scoutMode: 'self',
        maps: Array.isArray(cloned.mapsIncluded) && cloned.mapsIncluded.length > 0
          ? cloned.mapsIncluded
          : [cloned.mapName || 'Pearl'],
        matchCount: cloned.matchCount || 1,
        seriesCount: cloned.seriesCount || null,
        counterTeamAgents: buildAggregateCounterAgentsMap(cloned),
      },
    },
  }
}

/**
 * Return the built-in 2-match synthetic self-scout demo payload.
 */
export function getSyntheticSelfScoutDemoPayload() {
  return {
    filename: 'parallax-self-scout-demo.json',
    isSample: true,
    isSyntheticSelfDemo: true,
    importedAt: new Date().toISOString(),
    data: normalizeMatchProfile(structuredClone(syntheticSelfScoutDemo)),
  }
}

/**
 * Trigger a UTF-8 JSON download for the built-in sample match.
 */
export function downloadSampleMatchJson(filename = 'sample_match_profile.json') {
  const safeFilename =
    typeof filename === 'string' && filename.trim() ? filename : 'sample_match_profile.json'
  const jsonString = JSON.stringify(sampleMatch, null, 2)
  const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = safeFilename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

/**
 * Persist the last valid imported match payload in browser storage for quick reload.
 */
export function saveLastImportedMatch(payload) {
  if (!payload || !payload.data) return
  try {
    const serialized = JSON.stringify(payload)
    localStorage.setItem(LAST_MATCH_STORAGE_KEY, serialized)
    sessionStorage.setItem(LAST_MATCH_STORAGE_KEY, serialized)
  } catch {
    // Ignore quota or privacy storage restrictions
  }
}

/**
 * Retrieve and re-validate the last imported match payload from browser storage.
 */
export function loadLastImportedMatch() {
  try {
    const raw =
      localStorage.getItem(LAST_MATCH_STORAGE_KEY) ||
      sessionStorage.getItem(LAST_MATCH_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || !parsed.data) return null
    const check = validateMatchProfile(parsed.data)
    if (!check.ok) return null
    return { ...parsed, data: check.data }
  } catch {
    return null
  }
}
