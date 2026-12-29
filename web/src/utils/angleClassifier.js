import valorantMaps from '../data/valorantMaps.json' with { type: 'json' }
import { MAP_FLOOR_GEOMETRY } from '../data/mapFloorGeometry.js'

export const ANGLE_TYPES = ['aggressive', 'passive', 'off_angle']

export const ANGLE_LABELS = {
  aggressive: 'Aggressive',
  passive: 'Passive',
  off_angle: 'Off-angle',
}

const DEFAULT_OFF_ANGLE_CLEARANCE = 5.8
const DUEL_OUTCOMES = new Set(['kill', 'death', 'trade'])

const DEEP_ZONE_RE =
  /\b(post[\s-]?plant|back\s*site|screen|heaven|rafter|ct|spawn|market|tree|secret|boat\s*house|boat|dugout|retake|tower|hell|nest|waterfall|site)\b/i
const ATTACK_NEUTRAL_RE = /\b(lobby|bottom|spawn)\b/i
const FORWARD_ZONE_RE =
  /\b(main|lobby|link|courtyard|doors|top|art|catwalk|plaza|alley|rubble|mound|arcade|wine|cubby|dish|showers|bath|garage|window|short|mid)\b/i
const POCKET_ZONE_RE =
  /\b(mid\s*plaza|plaza|b\s*link|a\s*link|link|a\s*art|art|mid\s*courtyard|courtyard|mid\s*bottom|mid\s*doors|arcade|pillars|connector)\b/i
const CATWALK_POCKET_RE = /\b(catwalk|cubby|short)\b/i
const SITE_BOX_RE = /\b(back\s*site|site|screen|heaven|ct|spawn|tree|market|waterfall|boat)\b/i
const POST_PLANT_RE = /\b(post[\s-]?plant|retake)\b/i

const mapLookup = new Map(
  Object.entries(valorantMaps).map(([name, meta]) => [name.trim().toLowerCase(), meta]),
)
const wallSegmentCache = new Map()

function norm(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function formatClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return null
  const whole = Math.round(sec)
  const mins = Math.floor(whole / 60)
  const rem = whole % 60
  return `${mins}:${String(rem).padStart(2, '0')}`
}

function parseWallSegmentsFromPath(clipPathD) {
  if (typeof clipPathD !== 'string' || !clipPathD) return []
  const segments = []
  const subpaths = clipPathD.split(/[Zz]/).map((s) => s.trim()).filter(Boolean)
  for (const subpath of subpaths) {
    const pts = subpath
      .replace(/^[Mm]\s*/, '')
      .split(/\s*[Ll]\s*/)
      .map((pair) => {
        const [xStr, yStr] = pair.trim().split(',')
        return [Number(xStr) / 10, Number(yStr) / 10]
      })
      .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
    for (let i = 0; i < pts.length; i += 1) {
      const [ax, ay] = pts[i]
      const [bx, by] = pts[(i + 1) % pts.length]
      if (ax !== bx || ay !== by) {
        segments.push([ax, ay, bx, by])
      }
    }
  }
  return segments
}

function getMapWallSegments(mapName, context = {}) {
  if (Array.isArray(context?.wallSegments)) return context.wallSegments
  const key = norm(mapName)
  if (!key) return []
  if (wallSegmentCache.has(key)) return wallSegmentCache.get(key)
  const clipPathD = MAP_FLOOR_GEOMETRY?.[key]?.clipPathD
  const parsed = parseWallSegmentsFromPath(clipPathD)
  wallSegmentCache.set(key, parsed)
  return parsed
}

function getMinWallClearance(pos, wallSegments) {
  if (
    !pos ||
    !Number.isFinite(pos.x) ||
    !Number.isFinite(pos.y) ||
    !Array.isArray(wallSegments) ||
    wallSegments.length === 0
  ) {
    return null
  }
  let best = Infinity
  for (let i = 0; i < wallSegments.length; i += 1) {
    const [x1, y1, x2, y2] = wallSegments[i]
    const dx = x2 - x1
    const dy = y2 - y1
    const lenSq = dx * dx + dy * dy
    const t =
      lenSq > 1e-8
        ? Math.max(0, Math.min(1, ((pos.x - x1) * dx + (pos.y - y1) * dy) / lenSq))
        : 0
    const dist = Math.hypot(pos.x - (x1 + t * dx), pos.y - (y1 + t * dy))
    if (dist < best) best = dist
  }
  return Number.isFinite(best) ? Number(best.toFixed(2)) : null
}

function resolveMapMeta(mapName, context = {}) {
  if (context?.mapMeta && typeof context.mapMeta === 'object') return context.mapMeta
  if (context?.mapsData && typeof context.mapsData === 'object') {
    const exact = context.mapsData[mapName]
    if (exact) return exact
    const key = norm(mapName)
    for (const [name, meta] of Object.entries(context.mapsData)) {
      if (norm(name) === key) return meta
    }
  }
  return mapLookup.get(norm(mapName)) || null
}

function computeOwnDepthRatio(pos, side, mapMeta) {
  if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !mapMeta) return null
  const spawns = Array.isArray(mapMeta.spawnLabels) ? mapMeta.spawnLabels : []
  let atk = spawns.find((s) => norm(s?.side) === 'attack')
  let def = spawns.find((s) => norm(s?.side) === 'defense')

  if ((!atk || !def) && Array.isArray(mapMeta.callouts)) {
    const atkCall = mapMeta.callouts.find((c) => norm(c?.superRegionName) === 'attacker side')
    const defCall = mapMeta.callouts.find((c) => norm(c?.superRegionName) === 'defender side')
    if (atkCall) atk = atk || atkCall
    if (defCall) def = def || defCall
  }
  if (!atk || !def || !Number.isFinite(atk.x) || !Number.isFinite(def.x)) return null

  const dAtk = Math.hypot(pos.x - atk.x, pos.y - atk.y)
  const dDef = Math.hypot(pos.x - def.x, pos.y - def.y)
  const denom = dAtk + dDef
  if (denom <= 1e-6) return null
  const dOwn = side === 'attack' ? dAtk : dDef
  return dOwn / denom
}

function detectMobilityEscape(round) {
  const escType = norm(round?.escapeProfile?.type)
  if (escType === 'dash') return 'Tailwind Dash'
  if (escType === 'teleport') return 'Rendezvous TP'
  const hint = norm(`${round?.escapeUsed || ''} ${round?.abilityUsed || ''} ${round?.note || ''}`)
  if (hint.includes('tailwind') || hint.includes('dash')) return 'Tailwind Dash'
  if (hint.includes('rendezvous') || hint.includes(' tp')) return 'Rendezvous TP'
  return null
}

/**
 * Deterministic classifier for VALORANT sniper holds:
 * returns 'aggressive', 'passive', or 'off_angle' along with confidence, signals, and rationale.
 */
export function classifyAngleAggression(round, context = {}) {
  const rawArea = typeof round?.targetArea === 'string' ? round.targetArea.trim() : ''
  const primaryHold = rawArea ? rawArea.split('/')[0].trim() : ''
  const holdZone = primaryHold || rawArea || 'Hold'
  const rawPhase = norm(round?.phase)
  const phase = rawPhase === 'post-plant' ? 'post_plant' : rawPhase
  const side = norm(round?.side) || 'defense'
  const outcome = norm(round?.outcome)
  const timeSec = Number.isFinite(round?.timeSec) ? round.timeSec : null
  const timeTag = formatClock(timeSec)

  const explicitlyNotPlanted = round?.spikePlanted === false || phase === 'late_preplant'
  const hasTimestampedPostPlant =
    round?.spikePlanted === true &&
    Number.isFinite(round?.plantTimeSec) &&
    timeSec !== null &&
    timeSec >= round.plantTimeSec
  const isPostPlantOrRetake =
    phase === 'retake' ||
    (!explicitlyNotPlanted &&
      (phase === 'post_plant' ||
        round?.isPostPlant === true ||
        hasTimestampedPostPlant ||
        ((round?.spikePlanted === true || round?.spikePlanted === undefined) &&
          POST_PLANT_RE.test(rawArea))))

  // Signal B — Contact Timing ('early' <= 20s | 'mid' 21–40s | 'late' > 40s or post_plant)
  let timingBucket = 'mid'
  if (isPostPlantOrRetake || phase === 'late_preplant' || (timeSec !== null && timeSec > 40)) {
    timingBucket = 'late'
  } else if (timeSec !== null && timeSec <= 20) {
    timingBucket = 'early'
  }

  // Signal A — Zone Depth ('forward' | 'neutral' | 'deep')
  const mapMeta = resolveMapMeta(round?.map, context)
  const ownDepthRatio = computeOwnDepthRatio(round?.position, side, mapMeta)

  let zoneDepth = 'neutral'
  if (isPostPlantOrRetake) {
    zoneDepth = 'deep'
  } else if (
    side === 'attack' &&
    timingBucket !== 'late' &&
    ownDepthRatio !== null &&
    ownDepthRatio >= 0.51 &&
    !/\b(spawn|back\s*site)\b/i.test(primaryHold)
  ) {
    zoneDepth = 'forward'
  } else if (DEEP_ZONE_RE.test(primaryHold)) {
    zoneDepth = 'deep'
  } else if (side === 'attack' && ATTACK_NEUTRAL_RE.test(primaryHold)) {
    zoneDepth = ownDepthRatio !== null && ownDepthRatio >= 0.55 ? 'forward' : 'neutral'
  } else if (FORWARD_ZONE_RE.test(primaryHold)) {
    zoneDepth = 'forward'
  } else if (ownDepthRatio !== null) {
    zoneDepth = ownDepthRatio >= 0.55 ? 'forward' : ownDepthRatio <= 0.43 ? 'deep' : 'neutral'
  }

  // Signal C — Off-Angle Detection
  const wallSegments = getMapWallSegments(round?.map, context)
  const wallClearance = getMinWallClearance(round?.position, wallSegments)
  const offAngleThreshold = Number.isFinite(context?.offAngleThreshold)
    ? context.offAngleThreshold
    : DEFAULT_OFF_ANGLE_CLEARANCE

  const mobilityEscape = detectMobilityEscape(round)
  const inMidWindow11to22 = timeSec !== null && timeSec >= 11 && timeSec <= 22
  const isPocketZone = POCKET_ZONE_RE.test(primaryHold)
  const isCatwalkStepOut =
    CATWALK_POCKET_RE.test(primaryHold) &&
    (inMidWindow11to22 || (wallClearance !== null && wallClearance > 2.8))
  const isPocketCandidate = isPocketZone || isCatwalkStepOut

  const geometryOpenOffAngle =
    wallClearance !== null &&
    wallClearance > offAngleThreshold &&
    (Boolean(mobilityEscape) || !SITE_BOX_RE.test(primaryHold))
  const telemetryOffAngle = isPocketCandidate && (Boolean(mobilityEscape) || inMidWindow11to22)

  const isOffAxisOrExposed =
    !isPostPlantOrRetake &&
    timingBucket !== 'late' &&
    (geometryOpenOffAngle || telemetryOffAngle)

  // Final Decision Priority: 1) off_angle, 2) aggressive, 3) passive
  let angleType = 'passive'
  if (isOffAxisOrExposed) {
    angleType = 'off_angle'
  } else if (
    (zoneDepth === 'forward' && timingBucket !== 'late') ||
    (timingBucket === 'early' && zoneDepth === 'neutral' && DUEL_OUTCOMES.has(outcome))
  ) {
    angleType = 'aggressive'
  }

  const rawBasis = norm(round?.positionBasis || context?.positionBasis)
  const hasSetupPos =
    round?.setupPos &&
    typeof round.setupPos.x === 'number' &&
    typeof round.setupPos.y === 'number' &&
    Number.isFinite(round.setupPos.x) &&
    Number.isFinite(round.setupPos.y)
  const positionBasis =
    rawBasis === 'setup_and_contact' ||
    rawBasis === 'ability_and_contact' ||
    rawBasis === 'first_contact'
      ? rawBasis
      : hasSetupPos
        ? 'setup_and_contact'
        : ''
  const isFirstContactOnly = positionBasis === 'first_contact'
  const verifiedPostPlant =
    isPostPlantOrRetake &&
    zoneDepth === 'deep' &&
    round?.spikePlanted === true &&
    timingBucket === 'late'

  let confidence = 'medium'
  if (angleType === 'off_angle') {
    confidence =
      (isPocketCandidate && Boolean(mobilityEscape)) ||
      (geometryOpenOffAngle && Boolean(mobilityEscape)) ||
      (wallClearance !== null && wallClearance > offAngleThreshold + 0.8)
        ? 'high'
        : 'medium'
  } else if (angleType === 'aggressive') {
    confidence = zoneDepth === 'forward' && timingBucket === 'early' ? 'high' : 'medium'
  } else {
    confidence =
      timingBucket === 'late' || (zoneDepth === 'deep' && timingBucket !== 'early')
        ? 'high'
        : 'medium'
  }

  if (isFirstContactOnly) {
    confidence = verifiedPostPlant ? 'high' : 'medium'
  } else if (positionBasis === 'setup_and_contact') {
    confidence = 'high'
  }

  let reason
  if (isFirstContactOnly) {
    if (angleType === 'off_angle') {
      reason = mobilityEscape
        ? `Exposed non-default cross-angle in ${holdZone}${timeTag ? ` (${timeTag})` : ''} with ${mobilityEscape} escape · inferred from first-contact position`
        : `Exposed cross-angle in open floor at ${holdZone}${timeTag ? ` (${timeTag})` : ''} · inferred from first-contact position`
    } else if (angleType === 'aggressive') {
      reason =
        timingBucket === 'early'
          ? `Early forward contact${timeTag ? ` (${timeTag})` : ''} in ${holdZone} · inferred from first-contact position`
          : `Proactive forward contact${timeTag ? ` (${timeTag})` : ''} in ${holdZone} · inferred from first-contact position`
    } else if (isPostPlantOrRetake) {
      reason = `Post-plant contact${timeTag ? ` (${timeTag})` : ''} at ${holdZone} · inferred from first-contact position`
    } else if (timingBucket === 'late' || phase === 'late_preplant') {
      reason = `Late pre-plant contact${timeTag ? ` (${timeTag})` : ''} at ${holdZone} · inferred from first-contact position`
    } else {
      reason = `Anchored contact${timeTag ? ` (${timeTag})` : ''} at ${holdZone} · inferred from first-contact position`
    }
  } else if (angleType === 'off_angle') {
    if (mobilityEscape) {
      reason = `Exposed non-default cross-angle in ${holdZone}${timeTag ? ` (${timeTag})` : ''} with ${mobilityEscape} escape`
    } else {
      reason = `Exposed cross-angle in open floor at ${holdZone}${timeTag ? ` (${timeTag})` : ''}`
    }
  } else if (angleType === 'aggressive') {
    if (timingBucket === 'early') {
      reason = `Early forward push${timeTag ? ` (${timeTag})` : ''} contesting ${holdZone}`
    } else {
      reason = `Proactive forward hold${timeTag ? ` (${timeTag})` : ''} contesting ${holdZone}`
    }
  } else if (isPostPlantOrRetake) {
    reason = `Post-plant pixel hold${timeTag ? ` (${timeTag})` : ''} anchoring ${holdZone}`
  } else if (timingBucket === 'late' || phase === 'late_preplant') {
    reason = `Late pre-plant pixel hold${timeTag ? ` (${timeTag})` : ''} anchoring ${holdZone}`
  } else if (SITE_BOX_RE.test(holdZone)) {
    reason = `Anchored site hold${timeTag ? ` (${timeTag})` : ''} at ${holdZone}`
  } else {
    reason = `Anchored pixel hold${timeTag ? ` (${timeTag})` : ''} at ${holdZone}`
  }

  return {
    angleType,
    label: ANGLE_LABELS[angleType],
    confidence,
    reason,
    signals: {
      zoneDepth,
      timingBucket,
      isOffAxisOrExposed,
    },
  }
}

export function buildRoundAngleClassification(round, context = {}) {
  const result = classifyAngleAggression(round, context)
  return {
    angleType: result.angleType,
    angleLabel: result.label,
    angleReason: result.reason,
    angleConfidence: result.confidence,
    signals: result.signals,
  }
}
