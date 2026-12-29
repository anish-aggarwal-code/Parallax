/**
 * Curated Flush Choke-Point Registry for Pearl and Ascent.
 * Every anchor lies cleanly inside navigable interior doorway corridors (`0–100` normalized space)
 * verified against `MAP_FLOOR_GEOMETRY`, never inside walls or random lane midpoints.
 */

import {
  MAP_FLOOR_GEOMETRY,
  isPointInSafeFloor,
} from '../data/mapFloorGeometry.js'

const MIN_ORIGIN_DISTANCE_SVG = 24 // 2.4 normalized map units: prevents smokes spawning on sniper's feet
const MAX_SEGMENT_DISTANCE_SVG = 42 // 4.2 normalized map units: choke must genuinely intercept the sightline

export const CURATED_CHOKE_ANCHORS = {
  Pearl: [
    {
      id: 'pearl_a_main_entrance',
      name: 'A Main Entrance',
      x: 81.4,
      y: 40.5,
      validUtility: ['smoke', 'flash', 'molly'],
      lanes: ['a main', 'a site', 'a link'],
    },
    {
      id: 'pearl_a_art_archway',
      name: 'A Art Archway',
      x: 73.35,
      y: 54.5,
      validUtility: ['smoke', 'flash', 'molly'],
      lanes: ['a art', 'a link', 'a restaurant'],
    },
    {
      id: 'pearl_a_secret_dugout',
      name: 'A Secret / Dugout',
      x: 87.5,
      y: 29.0,
      validUtility: ['smoke', 'flash', 'molly'],
      lanes: ['a secret', 'a dugout', 'a site'],
    },
    {
      id: 'pearl_mid_doors',
      name: 'Mid Doors',
      x: 52.7,
      y: 56.25,
      validUtility: ['smoke', 'flash', 'molly'],
      lanes: ['mid doors', 'mid top'],
    },
    {
      id: 'pearl_mid_plaza_connector',
      name: 'Mid Plaza Connector',
      x: 48.0,
      y: 62.95,
      validUtility: ['smoke', 'flash', 'molly'],
      lanes: ['mid plaza', 'mid connector', 'mid doors'],
    },
    {
      id: 'pearl_b_main_choke',
      name: 'B Main Choke',
      x: 12.25,
      y: 60.0,
      validUtility: ['smoke', 'flash', 'molly'],
      lanes: ['b main', 'b ramp'],
    },
    {
      id: 'pearl_b_link_archway',
      name: 'B Link Archway',
      x: 34.5,
      y: 50.8,
      validUtility: ['smoke', 'flash', 'molly'],
      lanes: ['b link', 'b site', 'mid'],
    },
    {
      id: 'pearl_b_screen_flush',
      name: 'B Screen Flush',
      x: 10.2,
      y: 48.8,
      validUtility: ['smoke', 'flash', 'molly'],
      lanes: ['b screen', 'b main', 'b site'],
    },
  ],
  Ascent: [
    {
      id: 'ascent_a_main_arch',
      name: 'A Main Arch',
      x: 48.1,
      y: 17.5,
      validUtility: ['smoke', 'flash', 'molly'],
      lanes: ['a main', 'a wine', 'a site'],
    },
    {
      id: 'ascent_a_tree_door',
      name: 'A Tree Door',
      x: 39.8,
      y: 28.0,
      validUtility: ['smoke', 'flash', 'molly'],
      lanes: ['a tree', 'a garden', 'a main'],
    },
    {
      id: 'ascent_a_heaven',
      name: 'A Heaven',
      x: 24.35,
      y: 29.1,
      validUtility: ['smoke', 'flash', 'molly'],
      lanes: ['a heaven', 'a window', 'a rafters'],
    },
    {
      id: 'ascent_mid_top_catwalk',
      name: 'Mid Top / Catwalk',
      x: 51.8,
      y: 44.0,
      validUtility: ['smoke', 'flash', 'molly'],
      lanes: ['mid catwalk', 'mid top', 'mid courtyard'],
    },
    {
      id: 'ascent_mid_market_door',
      name: 'Mid Market Door',
      x: 34.2,
      y: 49.6,
      validUtility: ['smoke', 'flash', 'molly'],
      lanes: ['mid market', 'mid bottom'],
    },
    {
      id: 'ascent_b_main_choke',
      name: 'B Main Choke',
      x: 37.5,
      y: 65.4,
      validUtility: ['smoke', 'flash', 'molly'],
      lanes: ['b main', 'b lobby', 'b site'],
    },
    {
      id: 'ascent_b_lane_entrance',
      name: 'B Lane Entrance',
      x: 26.5,
      y: 79.5,
      validUtility: ['smoke', 'flash', 'molly'],
      lanes: ['b boat house', 'b site', 'b lane'],
    },
  ],
}

const WALL_SEGMENTS_CACHE = new Map()

function parseFloorWallSegments(clipPathD) {
  if (typeof clipPathD !== 'string' || !clipPathD) return []
  const segments = []
  const subpaths = clipPathD.split(/[Zz]/).map((s) => s.trim()).filter(Boolean)
  for (const subpath of subpaths) {
    const pts = subpath
      .replace(/^[Mm]\s*/, '')
      .split(/\s*[Ll]\s*/)
      .map((pair) => {
        const [xStr, yStr] = pair.trim().split(',')
        return [Number(xStr), Number(yStr)]
      })
      .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
    for (let i = 0; i < pts.length; i += 1) {
      const [x1, y1] = pts[i]
      const [x2, y2] = pts[(i + 1) % pts.length]
      if (x1 !== x2 || y1 !== y2) {
        segments.push({ x1, y1, x2, y2 })
      }
    }
  }
  return segments
}

function getWallSegmentsForMap(mapKey) {
  if (WALL_SEGMENTS_CACHE.has(mapKey)) return WALL_SEGMENTS_CACHE.get(mapKey)
  const geom = MAP_FLOOR_GEOMETRY[mapKey]
  const segs = geom?.clipPathD ? parseFloorWallSegments(geom.clipPathD) : []
  WALL_SEGMENTS_CACHE.set(mapKey, segs)
  return segs
}

function raycastToFirstWallSvg(ox, oy, ex, ey, segments) {
  const dx = ex - ox
  const dy = ey - oy
  const len = Math.hypot(dx, dy)
  if (!segments || segments.length === 0 || len < 1) {
    return { x: ex, y: ey, len }
  }
  const ux = dx / len
  const uy = dy / len
  let minDist = len
  for (let i = 0; i < segments.length; i += 1) {
    const s = segments[i]
    const sx = s.x2 - s.x1
    const sy = s.y2 - s.y1
    const denom = ux * sy - uy * sx
    if (Math.abs(denom) < 1e-6) continue
    const qpx = s.x1 - ox
    const qpy = s.y1 - oy
    const t = (qpx * sy - qpy * sx) / denom
    const u = (qpx * uy - qpy * ux) / denom
    if (t > 2.5 && t < minDist && u >= 0 && u <= 1) {
      minDist = t
    }
  }
  const stopDist = minDist < len - 0.5 ? Math.max(2.5, minDist - 0.5) : len
  return {
    x: ox + ux * stopDist,
    y: oy + uy * stopDist,
    len: stopDist,
  }
}

function distancePointToSegmentSvg(px, py, x1, y1, x2, y2) {
  const vx = x2 - x1
  const vy = y2 - y1
  const lenSq = vx * vx + vy * vy
  if (lenSq < 1e-6) {
    return { dist: Math.hypot(px - x1, py - y1), t: 0 }
  }
  const rawT = ((px - x1) * vx + (py - y1) * vy) / lenSq
  const t = Math.max(0, Math.min(1, rawT))
  const cx = x1 + vx * t
  const cy = y1 + vy * t
  return {
    dist: Math.hypot(px - cx, py - cy),
    t,
    rawT,
  }
}

function normalizeMapAnchorSet(mapName) {
  if (typeof mapName !== 'string') return { key: '', anchors: [] }
  const key = mapName.trim().toLowerCase()
  if (key === 'pearl') return { key: 'pearl', anchors: CURATED_CHOKE_ANCHORS.Pearl }
  if (key === 'ascent') return { key: 'ascent', anchors: CURATED_CHOKE_ANCHORS.Ascent }
  return { key, anchors: [] }
}

/**
 * Find a verified flush doorway choke intercepting the unobstructed sightline on Pearl/Ascent.
 * Rejects anchors closer than 24 SVG units (2.4 map units) to the sniper's feet or behind their back.
 * Never fabricates synthetic midpoint coordinates when no curated choke fits.
 */
export function findVerifiedChokeAnchor(
  mapName,
  sightlineStart,
  sightlineEnd,
  holdZone = '',
  utilityType = 'smoke',
) {
  const { key: mapKey, anchors } = normalizeMapAnchorSet(mapName)
  if (
    anchors.length === 0 ||
    !sightlineStart ||
    !sightlineEnd ||
    !Number.isFinite(sightlineStart.x) ||
    !Number.isFinite(sightlineStart.y) ||
    !Number.isFinite(sightlineEnd.x) ||
    !Number.isFinite(sightlineEnd.y)
  ) {
    return {
      placementBasis: 'directional_cue',
      anchorId: null,
      anchorName: null,
      x: null,
      y: null,
      validUtility: [],
    }
  }

  const reqUtil = String(utilityType || 'smoke').trim().toLowerCase()
  const normZone = String(holdZone || '').trim().toLowerCase()

  const sx = sightlineStart.x * 10
  const sy = sightlineStart.y * 10
  const ex = sightlineEnd.x * 10
  const ey = sightlineEnd.y * 10
  const segments = getWallSegmentsForMap(mapKey)
  const clipped = raycastToFirstWallSvg(sx, sy, ex, ey, segments)

  const candidates = []
  for (const anchor of anchors) {
    // Allow recon clears through curated flash/smoke doorways when requested
    const utilAllowed =
      anchor.validUtility.includes(reqUtil) ||
      (reqUtil === 'recon' && anchor.validUtility.includes('flash'))
    if (!utilAllowed) continue

    if (!isPointInSafeFloor(mapName, anchor.x, anchor.y)) continue

    const ax = anchor.x * 10
    const ay = anchor.y * 10
    const distFromOrigin = Math.hypot(ax - sx, ay - sy)
    if (distFromOrigin < MIN_ORIGIN_DISTANCE_SVG) continue

    const { dist: segDist, t, rawT } = distancePointToSegmentSvg(
      ax,
      ay,
      sx,
      sy,
      clipped.x,
      clipped.y,
    )
    // Reject anchors behind the sniper's back or well off the unobstructed sightline corridor
    if (rawT < 0.05 || rawT > 1.15) continue
    if (segDist > MAX_SEGMENT_DISTANCE_SVG) continue

    const matchesLane =
      Boolean(normZone) &&
      anchor.lanes.some((lane) => normZone.includes(lane))
    const laneBonus = matchesLane ? -12 : 0
    // Prefer chokes cleanly interrupting the doorway along the beam (t ~ 0.35–0.75)
    const positionScore = Math.abs(t - 0.5) * 10
    const totalScore = segDist + laneBonus + positionScore

    candidates.push({
      anchor,
      segDist,
      distFromOrigin,
      totalScore,
    })
  }

  if (candidates.length === 0) {
    return {
      placementBasis: 'directional_cue',
      anchorId: null,
      anchorName: null,
      x: null,
      y: null,
      validUtility: [],
    }
  }

  candidates.sort((a, b) => a.totalScore - b.totalScore || a.segDist - b.segDist)
  const best = candidates[0].anchor

  return {
    placementBasis: 'verified_choke',
    anchorId: best.id,
    anchorName: best.name,
    x: best.x,
    y: best.y,
    validUtility: best.validUtility,
  }
}
