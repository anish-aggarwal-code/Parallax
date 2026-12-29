import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Layers,
  Maximize2,
  Minimize2,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import valorantAgents from '../data/valorantAgents.json'
import {
  SNIPER_WEAPON_LABELS,
  resolveRoundPositionProvenance,
} from '../data/dataAdapter'
import {
  MAP_FLOOR_GEOMETRY,
  clampToPlayableFloor,
  isPointInSafeFloor,
} from '../data/mapFloorGeometry'
import {
  getRoundKey,
  getRoundSniperWeapon,
} from '../utils/matchAnalytics'
import { classifyAngleAggression } from '../utils/angleClassifier'

const DEPTH_LAYERS = [1, 2, 3, 4, 5, 6, 7, 8]
const MIN_ZOOM = 1
const MAX_ZOOM = 2.5
const ZOOM_STEP = 0.25
const ISO_Z_RAD = (-45 * Math.PI) / 180
const ISO_X_RAD = (54 * Math.PI) / 180
const RADAR_MAP_FILES = {
  haven: '/maps/haven.png',
  bind: '/maps/bind.png',
  split: '/maps/split.png',
  lotus: '/maps/lotus.png',
  sunset: '/maps/sunset.png',
  abyss: '/maps/abyss.png',
  icebox: '/maps/icebox.png',
  fracture: '/maps/fracture.png',
  breeze: '/maps/breeze.png',
  corrode: '/maps/corrode.png',
}

function normalizeMapCoord(point, mapMeta) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null
  const { x, y } = point
  if ((Math.abs(x) > 100 || Math.abs(y) > 100) && mapMeta?.transform) {
    const t = mapMeta.transform
    if (
      Number.isFinite(t.xMultiplier) &&
      Number.isFinite(t.yMultiplier) &&
      Number.isFinite(t.xScalarToAdd) &&
      Number.isFinite(t.yScalarToAdd)
    ) {
      return {
        x: Number(((y * t.xMultiplier + t.xScalarToAdd) * 100).toFixed(2)),
        y: Number(((x * t.yMultiplier + t.yScalarToAdd) * 100).toFixed(2)),
      }
    }
  }
  return point
}

/**
 * Projects a 2D map-floor coordinate into the CSS 3D isometric screen plane
 * matching `slabTransform` (`rotateX(54deg) rotateZ(-45deg)` when `is3D` is true).
 */
function projectIso(x, y, is3D = true) {
  if (!is3D) return { x, y }
  const cosZ = Math.cos(ISO_Z_RAD)
  const sinZ = Math.sin(ISO_Z_RAD)
  const cosX = Math.cos(ISO_X_RAD)
  return {
    x: x * cosZ - y * sinZ,
    y: (x * sinZ + y * cosZ) * cosX,
  }
}

/**
 * Derives the floor-plane `matrix(a, b, c, d, 0, 0)` basis vectors from `projectIso`
 * around `(0, 0)` so text stays flat in the isometric floor plane and reads left-to-right.
 */
function getFloorLabelMatrix(is3D = true) {
  if (!is3D) return 'matrix(1, 0, 0, 1, 0, 0)'
  const p0 = projectIso(0, 0, true)
  const px = projectIso(1, 0, true)
  const py = projectIso(0, 1, true)
  const det = px.x * py.y - py.x * px.y || 1
  const cosX = Math.cos(ISO_X_RAD)

  let ux = (py.y - p0.y) / det
  let uy = -(px.y - p0.y) / det
  const uLen = Math.hypot(ux, uy) || 1
  ux /= uLen
  uy /= uLen

  let vx = (-py.x * cosX) / det
  let vy = (px.x * cosX) / det
  const vLen = Math.hypot(vx, vy) || 1
  vx /= vLen
  vy /= vLen

  if (ux < 0) {
    ux = -ux
    uy = -uy
    vx = -vx
    vy = -vy
  }

  return `matrix(${ux.toFixed(6)}, ${uy.toFixed(6)}, ${vx.toFixed(6)}, ${vy.toFixed(6)}, 0, 0)`
}

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const whole = Math.floor(sec)
  const mins = Math.floor(whole / 60)
  const rem = whole % 60
  return `${mins}:${String(rem).padStart(2, '0')}`
}

function normalizeUtilityType(utilityType) {
  const type = typeof utilityType === 'string' ? utilityType.trim().toLowerCase() : 'smoke'
  if (type === 'flash' || type === 'recon' || type === 'molly' || type === 'smoke') {
    return type
  }
  return 'smoke'
}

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
      const [ax, ay] = pts[i]
      const [bx, by] = pts[(i + 1) % pts.length]
      if (ax !== bx || ay !== by) {
        segments.push([ax, ay, bx, by])
      }
    }
  }
  return segments
}

function intersectRaySegments(ox, oy, dx, dy, segments, maxDist, minT = 2.5) {
  let closestT = maxDist
  for (let i = 0; i < segments.length; i += 1) {
    const [x1, y1, x2, y2] = segments[i]
    const sx = x2 - x1
    const sy = y2 - y1
    const denom = dx * sy - dy * sx
    if (Math.abs(denom) < 1e-8) continue
    const qpx = x1 - ox
    const qpy = y1 - oy
    const t = (qpx * sy - qpy * sx) / denom
    if (t <= minT || t >= closestT) continue
    const u = (qpx * dy - qpy * dx) / denom
    if (u >= -1e-4 && u <= 1.0001) {
      closestT = t
    }
  }
  return closestT
}

function raycastWallStop(origin, target, segments) {
  if (
    !origin ||
    !target ||
    !Number.isFinite(origin.x) ||
    !Number.isFinite(origin.y) ||
    !Number.isFinite(target.x) ||
    !Number.isFinite(target.y)
  ) {
    return target
  }
  if (!segments || segments.length === 0) return target
  const ox = origin.x * 10
  const oy = origin.y * 10
  const tx = target.x * 10
  const ty = target.y * 10
  const dx = tx - ox
  const dy = ty - oy
  const len = Math.hypot(dx, dy)
  if (len < 2) return target
  const ux = dx / len
  const uy = dy / len
  const hitDist = intersectRaySegments(ox, oy, ux, uy, segments, len, 2.5)
  if (hitDist >= len - 0.5) return target
  const stopDist = Math.max(2.5, hitDist - 1.0)
  return {
    x: Number(((ox + ux * stopDist) / 10).toFixed(2)),
    y: Number(((oy + uy * stopDist) / 10).toFixed(2)),
  }
}

function computeWallClippedVisibilityPolygon(
  x1,
  y1,
  x2,
  y2,
  fullAngleDeg = 11,
  segments = [],
  numRays = 32,
) {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len < 2) return null
  const baseAngle = Math.atan2(dy, dx)
  const halfRad = ((fullAngleDeg / 2) * Math.PI) / 180
  const pts = [`${x1.toFixed(1)},${y1.toFixed(1)}`]
  for (let i = 0; i <= numRays; i += 1) {
    const relAngle = -halfRad + (2 * halfRad * i) / numRays
    const rayAngle = baseAngle + relAngle
    const rx = Math.cos(rayAngle)
    const ry = Math.sin(rayAngle)
    const maxRayDist = len / Math.cos(relAngle)
    const stopDist =
      segments && segments.length > 0
        ? intersectRaySegments(x1, y1, rx, ry, segments, maxRayDist, 2.5)
        : maxRayDist
    const clampedDist = Math.max(2.0, stopDist < maxRayDist ? stopDist - 0.5 : stopDist)
    const px = x1 + rx * clampedDist
    const py = y1 + ry * clampedDist
    pts.push(`${px.toFixed(1)},${py.toFixed(1)}`)
  }
  return {
    points: pts.join(' '),
  }
}

function clampZoomValue(z) {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(z.toFixed(2))))
}

function clampPanOffset(pan, zoom) {
  if (zoom <= 1) return { x: 0, y: 0 }
  const maxOffset = 230 * (zoom - 1)
  return {
    x: Math.max(-maxOffset, Math.min(maxOffset, pan.x)),
    y: Math.max(-maxOffset, Math.min(maxOffset, pan.y)),
  }
}

function computeDirectionalCuePos(mapName, origin, target, wallSegments) {
  if (
    !origin ||
    !target ||
    !Number.isFinite(origin.x) ||
    !Number.isFinite(origin.y) ||
    !Number.isFinite(target.x) ||
    !Number.isFinite(target.y)
  ) {
    return null
  }
  const dx = target.x - origin.x
  const dy = target.y - origin.y
  const dist = Math.hypot(dx, dy)
  if (dist < 0.8) return null

  const ux = dx / dist
  const uy = dy / dist
  const desired = Math.min(Math.max(dist * 0.52, 3.6), Math.max(dist - 1.5, dist * 0.72))
  const pt = {
    x: Number((origin.x + ux * desired).toFixed(2)),
    y: Number((origin.y + uy * desired).toFixed(2)),
  }
  const wallChecked = raycastWallStop(origin, pt, wallSegments)
  const cand =
    Math.hypot(wallChecked.x - origin.x, wallChecked.y - origin.y) >= 2.4
      ? wallChecked
      : pt
  return isPointInSafeFloor(mapName, cand.x, cand.y)
    ? cand
    : clampToPlayableFloor(mapName, cand, origin)
}

function projectPointOntoSegmentSvg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1
  const dy = y2 - y1
  const lenSq = dx * dx + dy * dy
  if (lenSq < 1e-4) return { x: px, y: py }
  const rawT = ((px - x1) * dx + (py - y1) * dy) / lenSq
  const t = Math.max(0.18, Math.min(0.95, rawT))
  return {
    x: x1 + dx * t,
    y: y1 + dy * t,
  }
}

function formatShortChokeLabel(anchorName) {
  if (typeof anchorName !== 'string' || !anchorName.trim()) return 'choke'
  return anchorName
    .trim()
    .replace(/\s+flush$/i, '')
    .replace(/\s+choke$/i, '')
    .trim()
}

function buildUtilityTooltipText(counterPlay) {
  if (!counterPlay || typeof counterPlay !== 'object') return 'Counter utility'
  const basis = counterPlay.placementBasis || 'directional_cue'
  const agent = counterPlay.recommendedAgent
  const ability = counterPlay.recommendedAbility
  const status = counterPlay.abilityResolution?.status
  const roleNeeded = counterPlay.abilityResolution?.roleNeeded || counterPlay.abilityResolution?.note
  const toolText = agent && ability ? `${agent} · ${ability}` : null

  if (basis === 'verified_choke') {
    const chokeText = `Verified ${formatShortChokeLabel(counterPlay.anchorName)} choke`
    if (status === 'adapted' && toolText) {
      return `${toolText} · ${chokeText} (adapted)`
    }
    if (toolText) {
      return `${toolText} · ${chokeText}`
    }
    return `${roleNeeded || 'Role required'} · ${chokeText}`
  }

  if (toolText) {
    return `${toolText} · Directional lane cue (no flush choke)`
  }
  return `${roleNeeded || 'Utility clear'} · Directional lane cue (no flush choke)`
}

/** Layer 4/5 coplanar utility icon centered strictly at (0, 0) on floor / choke coordinate (zero 3D Z drift). */
function UtilityFloorGraphic({
  utilityType,
  placementBasis = 'verified_choke',
  angleDeg = 0,
  cx,
  cy,
  is3D,
  visible,
  iconScale = 1,
}) {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !visible) return null

  if (placementBasis === 'directional_cue') {
    const cueColor =
      utilityType === 'recon'
        ? '#38BDF8'
        : utilityType === 'molly'
          ? '#FB923C'
          : '#FBBF24'
    const cueFill =
      utilityType === 'recon'
        ? 'rgba(56, 189, 248, 0.08)'
        : utilityType === 'molly'
          ? 'rgba(251, 146, 60, 0.08)'
          : 'rgba(251, 191, 36, 0.08)'
    return (
      <g transform={`translate(${cx}, ${cy}) scale(${iconScale}) rotate(${angleDeg})`}>
        <circle
          cx="0"
          cy="0"
          r="9"
          fill={cueFill}
          stroke={cueColor}
          strokeOpacity="0.62"
          strokeWidth="1.05"
          strokeDasharray="2.5 2"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d="M-3.8,-4.6 L1.2,0 L-3.8,4.6 M1.0,-3.8 L5.2,0 L1.0,3.8"
          fill="none"
          stroke={cueColor}
          strokeOpacity="0.94"
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </g>
    )
  }

  const transform = `translate(${cx}, ${cy}) scale(${iconScale}) rotate(${is3D ? 45 : 0}) scale(${
    is3D ? '1.0, 1.62' : '1.0, 1.0'
  })`

  if (utilityType === 'flash') {
    return (
      <g transform={transform}>
        <circle
          cx="0"
          cy="0"
          r="9.8"
          fill="rgba(251, 191, 36, 0.14)"
          stroke="#FBBF24"
          strokeOpacity="0.86"
          strokeWidth="1.15"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d="M0,-6.8 L1.4,-2.1 L5.4,-4.2 L2.7,-0.8 L6.8,0 L2.7,0.8 L5.4,4.2 L1.4,2.1 L0,6.8 L-1.4,2.1 L-5.4,4.2 L-2.7,0.8 L-6.8,0 L-2.7,-0.8 L-5.4,-4.2 L-1.4,-2.1 Z"
          fill="rgba(254, 243, 199, 0.9)"
          stroke="#FBBF24"
          strokeWidth="0.6"
          strokeLinejoin="round"
        />
      </g>
    )
  }

  if (utilityType === 'recon') {
    return (
      <g transform={transform}>
        <circle
          cx="0"
          cy="0"
          r="10.5"
          fill="rgba(56, 189, 248, 0.12)"
          stroke="#38BDF8"
          strokeOpacity="0.84"
          strokeWidth="1.15"
          vectorEffect="non-scaling-stroke"
        />
        <circle
          cx="0"
          cy="0"
          r="5.6"
          fill="none"
          stroke="#38BDF8"
          strokeOpacity="0.72"
          strokeWidth="1.05"
          vectorEffect="non-scaling-stroke"
        />
        <circle cx="0" cy="0" r="2.1" fill="#BAE6FD" />
      </g>
    )
  }

  if (utilityType === 'molly') {
    return (
      <g transform={transform}>
        <circle
          cx="0"
          cy="0"
          r="15"
          fill="rgba(251, 146, 60, 0.13)"
          stroke="rgba(251, 146, 60, 0.68)"
          strokeWidth="1"
          strokeDasharray="3 2"
          vectorEffect="non-scaling-stroke"
        />
        <circle
          cx="0"
          cy="0"
          r="9.2"
          fill="rgba(251, 146, 60, 0.18)"
          stroke="#FB923C"
          strokeOpacity="0.88"
          strokeWidth="1.15"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d="M0.3,-6.2 C1.1,-3.1 4.2,-1.5 4.2,2.1 C4.2,4.7 2.5,6.2 0,6.2 C-2.6,6.2 -4.2,4.7 -4.2,2.2 C-4.2,0.1 -3.0,-1.5 -1.6,-2.6 C-1.6,-1.1 -1.0,-0.4 -0.3,-0.4 C-0.7,-2.2 -0.4,-4.2 0.3,-6.2 Z"
          fill="rgba(251, 146, 60, 0.9)"
          stroke="#F87171"
          strokeWidth="0.55"
          strokeLinejoin="round"
        />
      </g>
    )
  }

  // Compact translucent Smoke Cloud geometrically centered at (0, 0) (~40% smaller footprint, lets beam & walls show through)
  return (
    <g transform={transform}>
      <path
        d="M-8.8,9.2 C-12.6,9.2 -15.0,6.5 -15.0,3.1 C-15.0,0.2 -12.9,-2.1 -10.1,-2.6 C-9.0,-6.6 -5.3,-9.2 -1.0,-9.2 C2.6,-9.2 5.7,-7.3 7.1,-4.4 C7.9,-4.7 8.8,-4.8 9.7,-4.8 C13.2,-4.8 15.6,-2.1 15.6,1.4 C15.6,5.5 12.6,9.2 8.6,9.2 Z"
        fill="rgba(56, 189, 248, 0.14)"
        stroke="rgba(125, 211, 252, 0.80)"
        strokeWidth="1.2"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d="M-6.2,0.8 C-4.9,-1.2 -2.3,-1.4 -0.8,0.1 C0.3,1.2 0.1,2.8 -1.2,3.6 M2.9,4.4 C4.6,4.4 6.0,3.2 6.3,1.6"
        fill="none"
        stroke="rgba(186, 230, 253, 0.65)"
        strokeWidth="0.95"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </g>
  )
}

/** Auto-sized rounded pill on the Weak Anchor stem so long strings like EXPLOIT · GHOST never overflow. */
function WeaponStemPill({ label, fontSize = 7, isExploit = false }) {
  const textRef = useRef(null)
  const fallbackWidth = Math.ceil(label.length * fontSize * 0.78 + 20)
  const [measured, setMeasured] = useState({ label: '', width: 0 })

  useLayoutEffect(() => {
    const el = textRef.current
    if (!el || typeof el.getBBox !== 'function') return
    try {
      const boxWidth = el.getBBox().width
      if (Number.isFinite(boxWidth) && boxWidth > 0) {
        setMeasured({ label, width: Math.ceil(boxWidth + 20) })
      }
    } catch {
      // Keep fallback formula if SVG element is not rendered
    }
  }, [label, fontSize])

  const pillWidth =
    measured.label === label
      ? Math.max(measured.width, Math.ceil(label.length * fontSize * 0.78 + 20))
      : fallbackWidth
  const pillHeight = 14

  return (
    <g transform="translate(16, 34)">
      <rect
        x={-pillWidth / 2}
        y={-pillHeight / 2}
        width={pillWidth}
        height={pillHeight}
        rx={pillHeight / 2}
        fill="#071320"
        fillOpacity={isExploit ? 0.94 : 0.92}
        stroke="#FBBF24"
        strokeOpacity={isExploit ? 0.78 : 0.55}
        strokeWidth={isExploit ? 1 : 0.9}
      />
      <text
        ref={textRef}
        x="0"
        y="0"
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={fontSize}
        fontWeight={isExploit ? '700' : '600'}
        letterSpacing={isExploit ? '0.4' : '0.2'}
        fill="#FDE68A"
      >
        {label}
      </text>
    </g>
  )
}

export default function TacticalMapStage({
  mapName,
  mapMeta,
  filteredRounds = [],
  selectedRound = null,
  sniperMap = {},
  timelineTime = 0,
  utilityTimeSec = null,
  contactTimeSec = 12,
  mapViewMode = 'replay',
  onChangeMapViewMode,
  is3D = true,
  onToggle3D,
  onResetView,
  onSelectRound,
  onResetFilters,
  hasZeroMatches = false,
  showViewToggle = true,
}) {
  const uid = useId().replace(/:/g, '')
  const stageRef = useRef(null)
  const panStateRef = useRef({ active: false, startX: 0, startY: 0, originX: 0, originY: 0 })

  const [pinHovered, setPinHovered] = useState(false)
  const [dropperHovered, setDropperHovered] = useState(false)
  const [utilityHovered, setUtilityHovered] = useState(false)
  const [repeekHovered, setRepeekHovered] = useState(false)
  const [escapeHovered, setEscapeHovered] = useState(false)
  const [hoveredRoundKey, setHoveredRoundKey] = useState(null)
  const [hoveredClusterKey, setHoveredClusterKey] = useState(null)
  const [hoveredDropperClusterKey, setHoveredDropperClusterKey] = useState(null)
  const [isFullscreen, setIsFullscreen] = useState(false)

  // In-map zoom (1x -> 2.5x) & pan + interactive counter-utility & escape path toggles
  const [zoomState, setZoomState] = useState({ map: mapName, zoom: MIN_ZOOM, pan: { x: 0, y: 0 } })
  const [isPanning, setIsPanning] = useState(false)
  const [showCounterUtility, setShowCounterUtility] = useState(true)
  const [showEscapePath, setShowEscapePath] = useState(true)

  const mapZoom = zoomState.map === mapName ? zoomState.zoom : MIN_ZOOM
  const mapPan = zoomState.map === mapName ? zoomState.pan : { x: 0, y: 0 }
  const iconScale = Number((1 / Math.pow(mapZoom, 0.55)).toFixed(4))

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(document.fullscreenElement === stageRef.current)
    }
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [])

  const isAllHolds = mapViewMode === 'all'
  const selectedKey = getRoundKey(selectedRound)

  const mapFloorKey = String(mapName || 'pearl').trim().toLowerCase()
  const isFlagshipIsometric = mapFloorKey === 'pearl' || mapFloorKey === 'ascent'
  const effectiveIs3D = isFlagshipIsometric ? is3D : false
  const floorGeometry = MAP_FLOOR_GEOMETRY[mapFloorKey] || null
  const floorClipId = `${mapFloorKey}-floor-clip-${uid}`
  const sniperClipId = `sniper-avatar-clip-${uid}`
  const dropperClipId = `dropper-avatar-clip-${uid}`

  const floorWallSegments = useMemo(
    () => (floorGeometry ? parseFloorWallSegments(floorGeometry.clipPathD) : []),
    [floorGeometry],
  )

  // Clamp coordinates inside walkable interior lanes, terminate rays at solid wall hits, and position utility cleanly along unobstructed sightline
  const clampedRounds = useMemo(() => {
    return filteredRounds.map((round) => {
      const provenance = resolveRoundPositionProvenance(round)
      const contactSource = provenance.contactPos || normalizeMapCoord(round?.position, mapMeta)
      const pos = clampToPlayableFloor(mapName, contactSource)
      const setupPos = provenance.setupPos
        ? clampToPlayableFloor(
            mapName,
            normalizeMapCoord(provenance.setupPos, mapMeta),
            pos,
          )
        : null
      const safeEnd = clampToPlayableFloor(
        mapName,
        normalizeMapCoord(round?.sightlineEnd, mapMeta),
        pos,
      )
      const end = raycastWallStop(pos, safeEnd, floorWallSegments)
      const rawUtilPos = round?.counterPlay?.utilityPos
        ? clampToPlayableFloor(
            mapName,
            normalizeMapCoord(round.counterPlay.utilityPos, mapMeta),
            pos,
          )
        : null
      const safeRepeek = round?.counterPlay?.repeekPos
        ? clampToPlayableFloor(
            mapName,
            normalizeMapCoord(round.counterPlay.repeekPos, mapMeta),
            pos,
          )
        : null
      const repeekPos = safeRepeek ? raycastWallStop(pos, safeRepeek, floorWallSegments) : null
      const dropperPos = round?.heroDrop?.dropperPosition
        ? clampToPlayableFloor(
            mapName,
            normalizeMapCoord(round.heroDrop.dropperPosition, mapMeta),
          )
        : null
      const rawEscapeEnd = round?.escapeProfile?.endPos
        ? clampToPlayableFloor(
            mapName,
            normalizeMapCoord(round.escapeProfile.endPos, mapMeta),
            pos,
          )
        : null
      const escapeEnd = rawEscapeEnd
        ? raycastWallStop(pos, rawEscapeEnd, floorWallSegments)
        : null

      const cp = round?.counterPlay || null
      const strat = String(cp?.strategyType || '').trim().toLowerCase()
      const placementBasis =
        cp?.placementBasis ||
        (strat === 'exploit_weak_anchor' ? 'macro_exploit' : rawUtilPos ? 'verified_choke' : 'directional_cue')
      const resolvedUtilRaw =
        cp?.abilityResolution?.recommendedType &&
        cp.abilityResolution.recommendedType !== 'trade_swing'
          ? cp.abilityResolution.recommendedType
          : cp?.utilityType
      const utilType = normalizeUtilityType(resolvedUtilRaw)
      const sightlineTarget = end || repeekPos
      const utilPos =
        placementBasis === 'macro_exploit' || strat === 'exploit_weak_anchor'
          ? rawUtilPos
          : placementBasis === 'verified_choke' && rawUtilPos
            ? rawUtilPos
            : computeDirectionalCuePos(mapName, pos, sightlineTarget, floorWallSegments)
      const utilAngleDeg =
        pos && sightlineTarget
          ? Number(
              (
                (Math.atan2(sightlineTarget.y - pos.y, sightlineTarget.x - pos.x) * 180) /
                Math.PI
              ).toFixed(1),
            )
          : 0

      return {
        raw: round,
        key: getRoundKey(round),
        pos,
        setupPos,
        positionBasis: provenance.positionBasis,
        positionEventType: provenance.positionEventType,
        holdDurationMeasured: provenance.holdDurationMeasured,
        end,
        utilPos,
        placementBasis,
        utilType,
        utilAngleDeg,
        repeekPos,
        dropperPos,
        escapeEnd,
      }
    })
  }, [filteredRounds, mapName, mapMeta, floorWallSegments])

  const selectedEntry = useMemo(
    () => clampedRounds.find((entry) => entry.key === selectedKey) || null,
    [clampedRounds, selectedKey],
  )

  const coneEntries = useMemo(() => {
    return clampedRounds.filter(
      (entry) =>
        Number.isFinite(entry.pos?.x) &&
        Number.isFinite(entry.pos?.y) &&
        (isAllHolds || entry.key !== selectedKey),
    )
  }, [clampedRounds, isAllHolds, selectedKey])

  const inactiveClusters = useMemo(() => {
    const groups = new Map()
    coneEntries.forEach((entry) => {
      const key = `${entry.pos.x.toFixed(2)}_${entry.pos.y.toFixed(2)}`
      const list = groups.get(key) || []
      list.push(entry)
      groups.set(key, list)
    })
    return [...groups.entries()].map(([key, entries]) => ({
      key,
      x: entries[0].pos.x,
      y: entries[0].pos.y,
      entries,
    }))
  }, [coneEntries])

  const allDropperClusters = useMemo(() => {
    const groups = new Map()
    clampedRounds.forEach((entry) => {
      const dp = entry.dropperPos
      if (!Number.isFinite(dp?.x) || !Number.isFinite(dp?.y)) return
      const key = `${dp.x.toFixed(2)}_${dp.y.toFixed(2)}`
      const list = groups.get(key) || []
      list.push(entry)
      groups.set(key, list)
    })
    return [...groups.entries()].map(([key, entries]) => ({
      key,
      x: entries[0].dropperPos.x,
      y: entries[0].dropperPos.y,
      entries,
    }))
  }, [clampedRounds])

  const hoveredEntry = useMemo(
    () => (hoveredRoundKey ? coneEntries.find((e) => e.key === hoveredRoundKey) || null : null),
    [coneEntries, hoveredRoundKey],
  )

  const hoveredCountAtPos = useMemo(() => {
    if (!hoveredEntry) return 0
    const hk = `${hoveredEntry.pos.x.toFixed(2)}_${hoveredEntry.pos.y.toFixed(2)}`
    return inactiveClusters.find((c) => c.key === hk)?.entries.length || 1
  }, [hoveredEntry, inactiveClusters])

  const hoveredDropperCluster = useMemo(
    () =>
      hoveredDropperClusterKey
        ? allDropperClusters.find((c) => c.key === hoveredDropperClusterKey) || null
        : null,
    [allDropperClusters, hoveredDropperClusterKey],
  )

  const selectedSniper = selectedRound ? sniperMap[selectedRound.sniperId] : null
  const agentPortrait =
    selectedSniper && valorantAgents[selectedSniper.agent]
      ? valorantAgents[selectedSniper.agent]
      : null

  const counterPlay = selectedRound?.counterPlay || null
  const isExploitWeakAnchor =
    String(counterPlay?.strategyType || '').trim().toLowerCase() === 'exploit_weak_anchor'
  const activePlacementBasis =
    selectedEntry?.placementBasis ||
    counterPlay?.placementBasis ||
    (isExploitWeakAnchor ? 'macro_exploit' : 'directional_cue')
  const utilityType = selectedEntry?.utilType || normalizeUtilityType(counterPlay?.utilityType)
  const utilityAngleDeg = selectedEntry?.utilAngleDeg || 0
  const utilityTooltipText = buildUtilityTooltipText(counterPlay)

  const activePos = selectedEntry?.pos || null
  const activeEnd = selectedEntry?.end || null
  const activeUtilPos = selectedEntry?.utilPos || null
  const activeRepeekPos = selectedEntry?.repeekPos || null
  const activeDropper = selectedRound?.heroDrop || null
  const dropperPos = selectedEntry?.dropperPos || null
  const hasDropperPin =
    Boolean(dropperPos) && Number.isFinite(dropperPos.x) && Number.isFinite(dropperPos.y)
  const dropperPortrait =
    activeDropper?.dropperAgent && valorantAgents[activeDropper.dropperAgent]
      ? valorantAgents[activeDropper.dropperAgent]
      : null
  const hasHeroDropsInView = allDropperClusters.length > 0

  const isCounterUtilityVisible = !isAllHolds && showCounterUtility
  const timelineReady = !Number.isFinite(utilityTimeSec) || timelineTime >= utilityTimeSec

  const showUtility =
    isCounterUtilityVisible &&
    !isExploitWeakAnchor &&
    Boolean(activeUtilPos) &&
    timelineReady
  const showWeakAnchorPulse =
    isCounterUtilityVisible &&
    isExploitWeakAnchor &&
    timelineReady

  const hasSmokeCutoff =
    isCounterUtilityVisible &&
    !isExploitWeakAnchor &&
    activePlacementBasis === 'verified_choke' &&
    utilityType === 'smoke' &&
    showUtility &&
    Boolean(activeUtilPos) &&
    Boolean(activePos) &&
    Boolean(activeEnd)

  const activeSmokeIntercept = hasSmokeCutoff
    ? projectPointOntoSegmentSvg(
        activeUtilPos.x * 10,
        activeUtilPos.y * 10,
        activePos.x * 10,
        activePos.y * 10,
        activeEnd.x * 10,
        activeEnd.y * 10,
      )
    : null

  const repeekActiveStart = Math.max(0, (Number.isFinite(contactTimeSec) ? contactTimeSec : 12) - 2)
  const isRepeekActive = Boolean(activeRepeekPos) && timelineTime >= repeekActiveStart

  const activeEscapeEnd = selectedEntry?.escapeEnd || null
  const activeSetupPos = selectedEntry?.setupPos || null
  const activePositionBasis = selectedEntry?.positionBasis || 'first_contact'
  const activeEscapeProfile = selectedRound?.escapeProfile || null
  const escapeType = String(activeEscapeProfile?.type || '').trim().toLowerCase()
  const escapeTimeSec = Number.isFinite(activeEscapeProfile?.timeSec)
    ? activeEscapeProfile.timeSec
    : (Number.isFinite(contactTimeSec) ? contactTimeSec : 12) + 1.5
  const escapeLabel = activeEscapeProfile?.label || 'Repositioned'
  const isEscapeActive = Boolean(activeEscapeEnd) && timelineTime >= escapeTimeSec
  const escapeColor = escapeType === 'reposition' ? '#7DD3FC' : '#A78BFA'

  const hasSightline = useMemo(() => {
    if (!activePos || !activeEnd) return false
    return Math.hypot(activeEnd.x - activePos.x, activeEnd.y - activePos.y) > 0.5
  }, [activePos, activeEnd])

  // Mathematical floor-centroid site labels & spawn bay labels (anchored cleanly with zero drift)
  const isCustomUnknownMap = !mapMeta && !RADAR_MAP_FILES[mapFloorKey] && !isFlagshipIsometric
  const resolvedSiteLabels = useMemo(() => {
    if (Array.isArray(mapMeta?.siteLabels)) return mapMeta.siteLabels
    if (isCustomUnknownMap) {
      return [
        { label: 'A Site', x: 28, y: 26 },
        { label: 'B Site', x: 72, y: 26 },
        { label: 'Mid', x: 50, y: 50 },
      ]
    }
    return []
  }, [mapMeta, isCustomUnknownMap])
  const resolvedSpawnLabels = useMemo(() => {
    if (Array.isArray(mapMeta?.spawnLabels)) return mapMeta.spawnLabels
    if (isCustomUnknownMap) {
      return [
        { id: 'atk-spawn', side: 'attack', shortLabel: 'ATK SPAWN', x: 50, y: 86 },
        { id: 'def-spawn', side: 'defense', shortLabel: 'DEF SPAWN', x: 50, y: 14 },
      ]
    }
    return []
  }, [mapMeta, isCustomUnknownMap])
  const floorLabelMatrix = useMemo(() => getFloorLabelMatrix(effectiveIs3D), [effectiveIs3D])

  const handleSetZoom = (nextZoom) => {
    const clamped = clampZoomValue(nextZoom)
    setZoomState((prev) => ({
      map: mapName,
      zoom: clamped,
      pan: clampPanOffset(prev.map === mapName ? prev.pan : { x: 0, y: 0 }, clamped),
    }))
  }

  const handleResetAllView = () => {
    setZoomState({ map: mapName, zoom: MIN_ZOOM, pan: { x: 0, y: 0 } })
    onResetView?.()
  }

  const handleFullscreen = async () => {
    const el = stageRef.current
    if (!el) return
    try {
      if (document.fullscreenElement === el) {
        await document.exitFullscreen()
        setIsFullscreen(false)
      } else if (typeof el.requestFullscreen === 'function') {
        await el.requestFullscreen()
        setIsFullscreen(true)
      }
    } catch {
      // Ignore fullscreen denial
    }
  }

  const handleWheelZoom = (e) => {
    // Only capture ctrl/meta pinch-zoom so normal mouse wheel scrolls smoothly to Screen 2
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    const delta = e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP
    handleSetZoom(mapZoom + delta)
  }

  const handlePanStart = (e) => {
    if (mapZoom <= 1) return
    if (e.target.closest('button')) return
    panStateRef.current = {
      active: true,
      dragged: false,
      startX: e.clientX,
      startY: e.clientY,
      originX: mapPan.x,
      originY: mapPan.y,
    }
  }

  const handlePanMove = (e) => {
    const state = panStateRef.current
    if (!state.active) return
    const dx = e.clientX - state.startX
    const dy = e.clientY - state.startY
    if (!state.dragged && Math.hypot(dx, dy) > 3) {
      state.dragged = true
      setIsPanning(true)
      e.currentTarget.setPointerCapture?.(e.pointerId)
    }
    if (!state.dragged) return
    const nextPan = clampPanOffset(
      { x: state.originX + dx, y: state.originY + dy },
      mapZoom,
    )
    setZoomState({ map: mapName, zoom: mapZoom, pan: nextPan })
  }

  const handlePanEnd = () => {
    if (!panStateRef.current.active) return
    panStateRef.current.active = false
    panStateRef.current.dragged = false
    setIsPanning(false)
  }

  const slabTransform = effectiveIs3D
    ? 'rotateX(54deg) rotateZ(-45deg) scale(0.95)'
    : 'rotateX(0deg) rotateZ(0deg) scale(0.92)'

  const billboardTransform = effectiveIs3D
    ? 'rotateZ(45deg) rotateX(-54deg)'
    : 'rotateZ(0deg) rotateX(0deg)'

  const mapImage =
    (!isFlagshipIsometric && RADAR_MAP_FILES[mapFloorKey]) || mapMeta?.image || null

  return (
    <div ref={stageRef} className="relative z-10 w-full flex-1 flex flex-col justify-between gap-2 select-none">
      {/* Proportional rem-sized Map Viewport: relative z-10 overflow-hidden guarantees 3D corners/SVG never bleed upward over Row 2 */}
      <div
        onWheel={handleWheelZoom}
        onPointerDown={handlePanStart}
        onPointerMove={handlePanMove}
        onPointerUp={handlePanEnd}
        onPointerCancel={handlePanEnd}
        className={`relative z-10 overflow-hidden w-full mx-auto flex items-center justify-center ${
          effectiveIs3D ? 'max-w-[33rem] aspect-[11/9]' : 'max-w-[28rem] aspect-square'
        } ${
          mapZoom > 1
            ? `rounded-xl border border-white/10 bg-[#041120]/40 touch-none ${
                isPanning ? 'cursor-grabbing' : 'cursor-grab'
              }`
            : 'touch-pan-y'
        }`}
        style={{ perspective: '1200px' }}
      >
        {/* Optional legacy top-left toggle when showViewToggle=true */}
        {showViewToggle && (
          <div
            role="tablist"
            aria-label="Map view mode"
            className="absolute top-1 left-1 z-30 inline-flex items-center p-0.5 rounded-lg bg-[#06182c]/85 backdrop-blur-md border border-cyan-500/20 shadow-lg"
          >
            <button
              type="button"
              role="tab"
              aria-selected={isAllHolds}
              onClick={() => onChangeMapViewMode?.('all')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                isAllHolds ? 'bg-[#123352] text-[#6BF0CC] shadow-sm' : 'text-[#9FB2C5] hover:text-white'
              }`}
            >
              All Holds
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={!isAllHolds}
              onClick={() => onChangeMapViewMode?.('replay')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                !isAllHolds ? 'bg-[#123352] text-[#6BF0CC] shadow-sm' : 'text-[#9FB2C5] hover:text-white'
              }`}
            >
              Round Replay
            </button>
          </div>
        )}

        {/* Zoom & Pan Container */}
        <div
          className="relative w-full aspect-square flex items-center justify-center"
          style={{
            transformStyle: 'preserve-3d',
            transform: `translate3d(${mapPan.x}px, ${mapPan.y}px, 0) scale(${mapZoom})`,
            transition: isPanning ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {/* Ambient floor glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute w-[80%] h-[48%] rounded-full blur-3xl transition-opacity duration-500"
            style={{
              background:
                'radial-gradient(ellipse at center, rgba(20, 128, 178, 0.24) 0%, rgba(2, 16, 34, 0) 72%)',
              transform: effectiveIs3D ? 'translateY(34px)' : 'translateY(0)',
              opacity: effectiveIs3D ? 0.9 : 0.45,
            }}
          />

          {/* 3D Isometric / 2D Flat Map Slab */}
          <div
            className="relative w-full aspect-square"
            style={{
              transformStyle: 'preserve-3d',
              transform: slabTransform,
              transition: 'transform 500ms ease',
            }}
          >
            {/* LAYER 1: Ambient Drop Shadow & 8 Extruded 3D Wall Skirt Depth Layers (flagship 3D maps) */}
            {mapImage && (
              <img
                src={mapImage}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="pointer-events-none absolute inset-0 w-full h-full object-contain"
                style={{
                  transform: effectiveIs3D ? 'translateZ(-30px)' : 'translateZ(-4px)',
                  filter: 'brightness(0) blur(14px)',
                  opacity: effectiveIs3D ? 0.62 : 0.25,
                  transition: 'transform 500ms ease, opacity 500ms ease',
                }}
              />
            )}
            {mapImage &&
              isFlagshipIsometric &&
              DEPTH_LAYERS.map((layer) => {
                const zPx = effectiveIs3D ? -layer * 2 : 0
                const bright = Math.max(0.11, 0.28 - layer * 0.02)
                return (
                  <img
                    key={layer}
                    src={mapImage}
                    alt=""
                    aria-hidden="true"
                    draggable={false}
                    className="pointer-events-none absolute inset-0 w-full h-full object-contain"
                    style={{
                      transform: `translateZ(${zPx}px)`,
                      filter: `brightness(${bright}) sepia(0.55) hue-rotate(176deg) saturate(1.85) contrast(1.15)`,
                      opacity: effectiveIs3D ? 0.96 : 0,
                      transition: 'transform 500ms ease, opacity 350ms ease',
                    }}
                  />
                )
              })}

            {/* LAYER 2: Primary Playable Top Floor Surface & Interior Walls */}
            {mapImage && (
              <img
                src={mapImage}
                alt={`${mapName} tactical map`}
                draggable={false}
                className="pointer-events-none absolute inset-0 w-full h-full object-contain"
                style={{
                  transform: 'translateZ(0px)',
                  filter: isFlagshipIsometric
                    ? 'brightness(0.64) contrast(1.15) saturate(0.85)'
                    : 'brightness(0.70) contrast(1.12) saturate(0.28) sepia(0.22) hue-rotate(176deg) drop-shadow(0 0 18px rgba(4, 17, 32, 0.85))',
                }}
              />
            )}

            {/* LAYER 3 & 4: Isometric Floor Site Stencil Labels (inside floor projection group — parallel to corridor walls, zero 0deg flat squash) + Clipped Telemetry */}
            <svg
              viewBox="0 0 1000 1000"
              shapeRendering="geometricPrecision"
              className="pointer-events-none absolute inset-0 w-full h-full overflow-visible"
              style={{ transform: 'translateZ(1px)' }}
              aria-hidden="true"
            >
              <defs>
                {/* Exact playable floor polygon mask excluding outer 3D skirts & surrounding void */}
                {floorGeometry && (
                  <clipPath id={floorClipId}>
                    <path clipRule="evenodd" d={floorGeometry.clipPathD} />
                  </clipPath>
                )}

                {coneEntries.map((entry, idx) => {
                  if (!entry.end || !Number.isFinite(entry.end.x) || !Number.isFinite(entry.end.y)) {
                    return null
                  }
                  const isKill = String(entry.raw.outcome || '').toLowerCase() === 'kill'
                  const color = isKill ? '#FF6B6B' : '#38BDF8'
                  return (
                    <linearGradient
                      key={`grad-${entry.key}`}
                      id={`parallax-cone-grad-${uid}-${idx}`}
                      gradientUnits="userSpaceOnUse"
                      x1={entry.pos.x * 10}
                      y1={entry.pos.y * 10}
                      x2={entry.end.x * 10}
                      y2={entry.end.y * 10}
                    >
                      <stop offset="0%" stopColor={color} stopOpacity="1" />
                      <stop offset="100%" stopColor={color} stopOpacity="0.06" />
                    </linearGradient>
                  )
                })}

                {!isAllHolds && hasSightline && activePos && activeEnd && (() => {
                  const sx1 = activePos.x * 10
                  const sy1 = activePos.y * 10
                  const tx = activeSmokeIntercept ? activeSmokeIntercept.x : activeEnd.x * 10
                  const ty = activeSmokeIntercept ? activeSmokeIntercept.y : activeEnd.y * 10
                  return (
                    <>
                      <linearGradient
                        id={`parallax-active-cone-grad-${uid}`}
                        gradientUnits="userSpaceOnUse"
                        x1={sx1}
                        y1={sy1}
                        x2={tx}
                        y2={ty}
                      >
                        <stop offset="0%" stopColor="#FF6B6B" stopOpacity="0.36" />
                        <stop offset="100%" stopColor="#FF6B6B" stopOpacity="0.04" />
                      </linearGradient>
                      <linearGradient
                        id={`parallax-active-laser-grad-${uid}`}
                        gradientUnits="userSpaceOnUse"
                        x1={sx1}
                        y1={sy1}
                        x2={tx}
                        y2={ty}
                      >
                        <stop offset="0%" stopColor="#FF6B6B" stopOpacity="0.98" />
                        <stop offset="70%" stopColor="#FF6B6B" stopOpacity="0.72" />
                        <stop
                          offset="100%"
                          stopColor="#FF6B6B"
                          stopOpacity={hasSmokeCutoff ? '0.82' : '0.18'}
                        />
                      </linearGradient>
                    </>
                  )
                })()}
              </defs>

              {/* Tactical Grid Surface Fallback for unknown / custom maps */}
              {!mapImage && (
                <g aria-hidden="true">
                  <rect
                    x="50"
                    y="50"
                    width="900"
                    height="900"
                    rx="24"
                    fill="#06162A"
                    fillOpacity="0.72"
                    stroke="rgba(138, 184, 241, 0.22)"
                    strokeWidth="1.5"
                  />
                  {[150, 250, 350, 450, 550, 650, 750, 850].map((coord) => (
                    <g key={coord}>
                      <line
                        x1={coord}
                        y1="50"
                        x2={coord}
                        y2="950"
                        stroke="rgba(138, 184, 241, 0.09)"
                        strokeWidth="1"
                        strokeDasharray="4 6"
                      />
                      <line
                        x1="50"
                        y1={coord}
                        x2="950"
                        y2={coord}
                        stroke="rgba(138, 184, 241, 0.09)"
                        strokeWidth="1"
                        strokeDasharray="4 6"
                      />
                    </g>
                  ))}
                  <line
                    x1="485"
                    y1="500"
                    x2="515"
                    y2="500"
                    stroke="rgba(94, 234, 212, 0.22)"
                    strokeWidth="1.2"
                  />
                  <line
                    x1="500"
                    y1="485"
                    x2="500"
                    y2="515"
                    stroke="rgba(94, 234, 212, 0.22)"
                    strokeWidth="1.2"
                  />
                </g>
              )}

              {/* LAYER 3: Isometric floor stencils anchored cleanly around (0, 0) via translate + basis matrix (above tiles, below sightlines & pins) */}
              <g>
                {resolvedSiteLabels.map((site) => (
                  <g
                    key={site.label}
                    transform={`translate(${site.x * 10}, ${site.y * 10}) ${floorLabelMatrix}`}
                  >
                    <text
                      x="0"
                      y="0"
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="rgba(226, 232, 240, 0.62)"
                      stroke="rgba(4, 15, 29, 0.75)"
                      strokeWidth="2.5"
                      paintOrder="stroke fill"
                      fontSize="19"
                      fontWeight="700"
                      letterSpacing="0.14em"
                      style={{
                        fontFamily: "'Manrope', 'Inter', system-ui, sans-serif",
                        userSelect: 'none',
                      }}
                    >
                      {site.label.toUpperCase()}
                    </text>
                  </g>
                ))}

                {resolvedSpawnLabels.map((spawn) => {
                  const isAttack = spawn.side === 'attack'
                  const fill = isAttack
                    ? 'rgba(248, 113, 113, 0.72)'
                    : 'rgba(94, 234, 212, 0.72)'
                  const hasTwoLines = Boolean(spawn.line1 && spawn.line2 && !spawn.compact)
                  return (
                    <g
                      key={spawn.id}
                      transform={`translate(${spawn.x * 10}, ${spawn.y * 10}) ${floorLabelMatrix}`}
                    >
                      {hasTwoLines ? (
                        <>
                          <text
                            x="0"
                            y="-8.5"
                            textAnchor="middle"
                            dominantBaseline="central"
                            fill={fill}
                            stroke="rgba(4, 15, 29, 0.75)"
                            strokeWidth="2.5"
                            paintOrder="stroke fill"
                            fontSize="15"
                            fontWeight="700"
                            letterSpacing="0.14em"
                            style={{
                              fontFamily: "'Manrope', 'Inter', system-ui, sans-serif",
                              userSelect: 'none',
                            }}
                          >
                            {spawn.line1}
                          </text>
                          <text
                            x="0"
                            y="8.5"
                            textAnchor="middle"
                            dominantBaseline="central"
                            fill={fill}
                            stroke="rgba(4, 15, 29, 0.75)"
                            strokeWidth="2.5"
                            paintOrder="stroke fill"
                            fontSize="15"
                            fontWeight="700"
                            letterSpacing="0.14em"
                            style={{
                              fontFamily: "'Manrope', 'Inter', system-ui, sans-serif",
                              userSelect: 'none',
                            }}
                          >
                            {spawn.line2}
                          </text>
                        </>
                      ) : (
                        <text
                          x="0"
                          y="0"
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill={fill}
                          stroke="rgba(4, 15, 29, 0.75)"
                          strokeWidth="2.5"
                          paintOrder="stroke fill"
                          fontSize="15"
                          fontWeight="700"
                          letterSpacing="0.14em"
                          style={{
                            fontFamily: "'Manrope', 'Inter', system-ui, sans-serif",
                            userSelect: 'none',
                          }}
                        >
                          {spawn.shortLabel}
                        </text>
                      )}
                    </g>
                  )
                })}
              </g>

              {/* Strictly clipped tactical floor group */}
              <g clipPath={floorGeometry ? `url(#${floorClipId})` : undefined}>
                {/* Background / All-Holds 11° FOV cones & hairline sight axes */}
                {coneEntries.map((entry, idx) => {
                  if (!entry.end || !Number.isFinite(entry.end.x) || !Number.isFinite(entry.end.y)) {
                    return null
                  }
                  const x1 = entry.pos.x * 10
                  const y1 = entry.pos.y * 10
                  const x2 = entry.end.x * 10
                  const y2 = entry.end.y * 10
                  const cone = computeWallClippedVisibilityPolygon(
                    x1,
                    y1,
                    x2,
                    y2,
                    11,
                    floorWallSegments,
                    32,
                  )
                  if (!cone) return null

                  const isKill = String(entry.raw.outcome || '').toLowerCase() === 'kill'
                  const color = isKill ? '#FF6B6B' : '#38BDF8'
                  const clusterKey = `${entry.pos.x.toFixed(2)}_${entry.pos.y.toFixed(2)}`
                  const isHovered = hoveredRoundKey === entry.key || hoveredClusterKey === clusterKey
                  const baseConeOpacity = isAllHolds ? 0.55 : 0.28
                  const hoverConeOpacity = isAllHolds ? 0.9 : 0.7
                  const baseAxisOpacity = isAllHolds ? 0.62 : 0.45
                  const hoverAxisOpacity = isAllHolds ? 0.95 : 0.85

                  return (
                    <g key={entry.key}>
                      <polygon
                        points={cone.points}
                        fill={`url(#parallax-cone-grad-${uid}-${idx})`}
                        className="pointer-events-auto cursor-pointer"
                        style={{
                          opacity: isHovered ? hoverConeOpacity : baseConeOpacity,
                          transition: 'opacity 160ms ease-out',
                        }}
                        onClick={() => onSelectRound?.(entry.raw)}
                        onMouseEnter={() => {
                          setHoveredRoundKey(entry.key)
                          setHoveredClusterKey(null)
                        }}
                        onMouseLeave={() => {
                          setHoveredRoundKey((prev) => (prev === entry.key ? null : prev))
                        }}
                      />
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke={color}
                        strokeWidth="0.8"
                        strokeLinecap="round"
                        vectorEffect="non-scaling-stroke"
                        style={{
                          opacity: isHovered ? hoverAxisOpacity : baseAxisOpacity,
                          transition: 'opacity 160ms ease-out',
                        }}
                      />
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke="transparent"
                        strokeWidth="10"
                        strokeLinecap="round"
                        vectorEffect="non-scaling-stroke"
                        className="pointer-events-auto cursor-pointer"
                        onClick={() => onSelectRound?.(entry.raw)}
                        onMouseEnter={() => {
                          setHoveredRoundKey(entry.key)
                          setHoveredClusterKey(null)
                        }}
                        onMouseLeave={() => {
                          setHoveredRoundKey((prev) => (prev === entry.key ? null : prev))
                        }}
                      />
                    </g>
                  )
                })}

                {/* Active Round 8° Scope Cone + Tapered Laser Core (apex strictly at activePos) */}
                {!isAllHolds && hasSightline && activePos && activeEnd && (() => {
                  const x1 = activePos.x * 10
                  const y1 = activePos.y * 10
                  const endX = activeEnd.x * 10
                  const endY = activeEnd.y * 10

                  if (hasSmokeCutoff && activeSmokeIntercept) {
                    const sx = activeSmokeIntercept.x
                    const sy = activeSmokeIntercept.y
                    const activeCone = computeWallClippedVisibilityPolygon(
                      x1,
                      y1,
                      sx,
                      sy,
                      8,
                      floorWallSegments,
                      32,
                    )
                    const hasSeg2 = Math.hypot(endX - sx, endY - sy) > 2

                    return (
                      <>
                        {hasSeg2 && (
                          <line
                            x1={sx}
                            y1={sy}
                            x2={endX}
                            y2={endY}
                            stroke="#FF6B6B"
                            strokeWidth="1"
                            strokeDasharray="4 4"
                            strokeLinecap="round"
                            opacity="0.18"
                            vectorEffect="non-scaling-stroke"
                          />
                        )}
                        {activeCone && (
                          <>
                            <polygon
                              points={activeCone.points}
                              fill={`url(#parallax-active-cone-grad-${uid})`}
                            />
                            <line
                              x1={x1}
                              y1={y1}
                              x2={sx}
                              y2={sy}
                              stroke={`url(#parallax-active-laser-grad-${uid})`}
                              strokeWidth="1.4"
                              strokeLinecap="round"
                              vectorEffect="non-scaling-stroke"
                            />
                          </>
                        )}
                      </>
                    )
                  }

                  const activeCone = computeWallClippedVisibilityPolygon(
                    x1,
                    y1,
                    endX,
                    endY,
                    8,
                    floorWallSegments,
                    32,
                  )
                  if (!activeCone) return null

                  return (
                    <>
                      <polygon
                        points={activeCone.points}
                        fill={`url(#parallax-active-cone-grad-${uid})`}
                      />
                      <line
                        x1={x1}
                        y1={y1}
                        x2={endX}
                        y2={endY}
                        stroke={`url(#parallax-active-laser-grad-${uid})`}
                        strokeWidth="1.4"
                        strokeLinecap="round"
                        vectorEffect="non-scaling-stroke"
                      />
                    </>
                  )
                })()}

                {/* 4. Contact / Re-peek Reticle strictly inside playable floor clip */}
                {!isAllHolds && activeRepeekPos && (
                  <g
                    transform={`translate(${activeRepeekPos.x * 10}, ${activeRepeekPos.y * 10}) scale(${iconScale})`}
                    style={{
                      opacity: repeekHovered || isRepeekActive ? 0.96 : 0.42,
                      transition: 'opacity 220ms ease-out',
                    }}
                  >
                    <circle
                      cx="0"
                      cy="0"
                      r="11"
                      fill="none"
                      stroke="#FF6B6B"
                      strokeWidth="1.25"
                      vectorEffect="non-scaling-stroke"
                    />
                    <circle cx="0" cy="0" r="2.4" fill="#FF6B6B" />
                    <line
                      x1="0"
                      y1="-18"
                      x2="0"
                      y2="-9"
                      stroke="#FF6B6B"
                      strokeWidth="1.25"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    <line
                      x1="0"
                      y1="9"
                      x2="0"
                      y2="18"
                      stroke="#FF6B6B"
                      strokeWidth="1.25"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    <line
                      x1="-18"
                      y1="0"
                      x2="-9"
                      y2="0"
                      stroke="#FF6B6B"
                      strokeWidth="1.25"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    <line
                      x1="9"
                      y1="0"
                      x2="18"
                      y2="0"
                      stroke="#FF6B6B"
                      strokeWidth="1.25"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                )}

                {/* 5. Compact Translucent Counter-Utility Icon (flush curated choke or directional lane cue) */}
                {showUtility && (
                  <UtilityFloorGraphic
                    utilityType={utilityType}
                    placementBasis={activePlacementBasis}
                    angleDeg={utilityAngleDeg}
                    cx={activeUtilPos.x * 10}
                    cy={activeUtilPos.y * 10}
                    is3D={effectiveIs3D}
                    visible={showUtility}
                    iconScale={iconScale}
                  />
                )}

                {/* 5b. Pre-contact Setup -> First-Contact Whisper-Thin Dotted Approach Indicator (strictly inside floor clip) */}
                {!isAllHolds &&
                  activePos &&
                  activeSetupPos &&
                  (activePositionBasis === 'setup_and_contact' ||
                    activePositionBasis === 'ability_and_contact') &&
                  Math.hypot(
                    (activePos.x - activeSetupPos.x) * 10,
                    (activePos.y - activeSetupPos.y) * 10,
                  ) > 12 && (
                    <g className="pointer-events-none">
                      <line
                        x1={activeSetupPos.x * 10}
                        y1={activeSetupPos.y * 10}
                        x2={activePos.x * 10}
                        y2={activePos.y * 10}
                        stroke="#94A3B8"
                        strokeOpacity="0.48"
                        strokeWidth="1.1"
                        strokeDasharray="2 3"
                        strokeLinecap="round"
                        vectorEffect="non-scaling-stroke"
                      />
                      <circle
                        cx={activeSetupPos.x * 10}
                        cy={activeSetupPos.y * 10}
                        r="3.1"
                        fill="rgba(8, 24, 41, 0.88)"
                        stroke="#94A3B8"
                        strokeOpacity="0.72"
                        strokeWidth="1.1"
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  )}

                {/* 5c. Post-Shot Escape / Reposition Dashed Vector & Exit Ring */}
                {!isAllHolds && showEscapePath && activePos && activeEscapeEnd && (
                  <g
                    style={{
                      opacity: escapeHovered || isEscapeActive ? 0.92 : 0.62,
                      transition: 'opacity 200ms ease-out',
                    }}
                  >
                    <line
                      x1={activePos.x * 10}
                      y1={activePos.y * 10}
                      x2={activeEscapeEnd.x * 10}
                      y2={activeEscapeEnd.y * 10}
                      stroke={escapeColor}
                      strokeOpacity="0.75"
                      strokeWidth="1.4"
                      strokeDasharray="4 3"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    <g
                      transform={`translate(${activeEscapeEnd.x * 10}, ${activeEscapeEnd.y * 10}) scale(${iconScale})`}
                    >
                      <circle
                        cx="0"
                        cy="0"
                        r="5.5"
                        fill="rgba(6, 16, 27, 0.88)"
                        stroke={escapeColor}
                        strokeWidth="1.4"
                        vectorEffect="non-scaling-stroke"
                      />
                    </g>
                  </g>
                )}

                {/* 6. Hero-drop Weak-Anchor & Sniper Ground Concentric Rings centered on exact anchor coordinates */}
                {!isAllHolds && hasDropperPin && (
                  <g
                    transform={`translate(${dropperPos.x * 10}, ${dropperPos.y * 10}) scale(${iconScale})`}
                  >
                    <circle
                      cx="0"
                      cy="0"
                      r="20"
                      fill="rgba(251, 191, 36, 0.08)"
                      stroke="#FBBF24"
                      strokeOpacity="0.72"
                      strokeWidth="1.1"
                      strokeDasharray="4 3"
                      vectorEffect="non-scaling-stroke"
                    />
                    <circle cx="0" cy="0" r="3.2" fill="#FBBF24" />
                    {showWeakAnchorPulse && (
                      <circle
                        cx="0"
                        cy="0"
                        r="30"
                        fill="rgba(251, 191, 36, 0.06)"
                        stroke="#FBBF24"
                        strokeOpacity="0.75"
                        strokeWidth="1.2"
                        vectorEffect="non-scaling-stroke"
                        className="animate-pulse"
                      />
                    )}
                  </g>
                )}

                {!isAllHolds && activePos && (() => {
                  const cx = activePos.x * 10
                  const cy = activePos.y * 10
                  const accent = selectedRound?.outcome === 'kill' ? '#6BF0CC' : '#FF6B6B'
                  return (
                    <g transform={`translate(${cx}, ${cy}) scale(${iconScale})`}>
                      <circle
                        cx="0"
                        cy="0"
                        r="16"
                        fill="none"
                        stroke={accent}
                        strokeOpacity="0.48"
                        strokeWidth="1.15"
                        vectorEffect="non-scaling-stroke"
                      />
                      <circle
                        cx="0"
                        cy="0"
                        r="8"
                        fill="rgba(6, 16, 27, 0.72)"
                        stroke={accent}
                        strokeOpacity="0.9"
                        strokeWidth="1.25"
                        vectorEffect="non-scaling-stroke"
                      />
                      <circle cx="0" cy="0" r="3.4" fill={accent} />
                    </g>
                  )
                })()}
              </g>
            </svg>

            {/* Interactive Hover Target for Curated Choke Utility / Directional Lane Cue */}
            {showUtility && activeUtilPos && (() => {
              const utilEdgeTransform =
                activeUtilPos.x < 18
                  ? 'translateX(-10%)'
                  : activeUtilPos.x > 82
                    ? 'translateX(-90%)'
                    : 'translateX(-50%)'
              const borderTint =
                activePlacementBasis === 'verified_choke' && utilityType === 'smoke'
                  ? 'border-[#5EEAD4]/40'
                  : 'border-[#FBBF24]/40'
              return (
                <div
                  className="absolute z-20 w-0 h-0"
                  style={{
                    left: `${activeUtilPos.x}%`,
                    top: `${activeUtilPos.y}%`,
                    transform: 'translateZ(2px)',
                    transformStyle: 'preserve-3d',
                  }}
                >
                  <div
                    onMouseEnter={() => setUtilityHovered(true)}
                    onMouseLeave={() => setUtilityHovered(false)}
                    aria-label={utilityTooltipText}
                    className="pointer-events-auto absolute left-0 top-0 w-7 h-7 cursor-default"
                    style={{
                      transform: `translate(-50%, -50%) ${billboardTransform} scale(${iconScale})`,
                      transition: 'transform 500ms ease',
                    }}
                  >
                    {utilityHovered && (
                      <div
                        role="tooltip"
                        className={`pointer-events-none absolute bottom-8 left-1/2 px-2.5 py-1 rounded bg-[#081A2D]/95 border ${borderTint} text-[11px] font-medium text-white whitespace-nowrap shadow-xl tabular-nums z-40`}
                        style={{ transform: utilEdgeTransform }}
                      >
                        {utilityTooltipText}
                      </div>
                    )}
                  </div>
                </div>
              )
            })()}

            {/* Interactive Hover Target for Floor Contact Reticle (shows tooltip cleanly) */}
            {!isAllHolds && activeRepeekPos && (() => {
              const contactLabelSec = Number.isFinite(selectedRound?.timeSec)
                ? selectedRound.timeSec
                : contactTimeSec
              return (
                <div
                  className="absolute z-10 w-0 h-0"
                  style={{
                    left: `${activeRepeekPos.x}%`,
                    top: `${activeRepeekPos.y}%`,
                    transform: 'translateZ(2px)',
                    transformStyle: 'preserve-3d',
                  }}
                >
                  <div
                    onMouseEnter={() => setRepeekHovered(true)}
                    onMouseLeave={() => setRepeekHovered(false)}
                    aria-label={`Contact / Re-peek at ${contactLabelSec} seconds`}
                    className="pointer-events-auto absolute left-0 top-0 w-6 h-6 cursor-default"
                    style={{
                      transform: `translate(-50%, -50%) ${billboardTransform} scale(${iconScale})`,
                      transition: 'transform 500ms ease',
                    }}
                  >
                    {repeekHovered && (
                      <div
                        role="tooltip"
                        className="pointer-events-none absolute bottom-7 left-1/2 -translate-x-1/2 px-2 py-1 rounded bg-[#081A2D]/95 border border-[#FF6B6B]/35 text-[11px] font-medium text-white whitespace-nowrap shadow-xl tabular-nums z-40"
                      >
                        Contact / Re-peek · {contactLabelSec}s
                      </div>
                    )}
                  </div>
                </div>
              )
            })()}

            {/* Interactive Hover Target for Escape Exit Marker */}
            {!isAllHolds && showEscapePath && activePos && activeEscapeEnd && (() => {
              const escapeEdgeTransform =
                activeEscapeEnd.x < 18
                  ? 'translateX(-12%)'
                  : activeEscapeEnd.x > 82
                    ? 'translateX(-88%)'
                    : 'translateX(-50%)'
              return (
                <div
                  className="absolute z-10 w-0 h-0"
                  style={{
                    left: `${activeEscapeEnd.x}%`,
                    top: `${activeEscapeEnd.y}%`,
                    transform: 'translateZ(2px)',
                    transformStyle: 'preserve-3d',
                  }}
                >
                  <div
                    onMouseEnter={() => setEscapeHovered(true)}
                    onMouseLeave={() => setEscapeHovered(false)}
                    aria-label={`${escapeLabel} at ${formatTime(escapeTimeSec)}`}
                    className="pointer-events-auto absolute left-0 top-0 w-5 h-5 cursor-default"
                    style={{
                      transform: `translate(-50%, -50%) ${billboardTransform} scale(${iconScale})`,
                      transition: 'transform 500ms ease',
                    }}
                  >
                    {escapeHovered && (
                      <div
                        role="tooltip"
                        className="pointer-events-none absolute bottom-6 left-1/2 px-2 py-1 rounded bg-[#081A2D]/95 border border-[#A78BFA]/40 text-[11px] font-medium text-white whitespace-nowrap shadow-xl tabular-nums z-40"
                        style={{ transform: escapeEdgeTransform }}
                      >
                        {escapeLabel} · {formatTime(escapeTimeSec)}
                      </div>
                    )}
                  </div>
                </div>
              )
            })()}

            {/* Non-Selected Filtered Round Ground Nodes */}
            {inactiveClusters.map((cluster) => {
              const first = cluster.entries[0]
              const nextRound = first.raw
              const nextKey = first.key
              const hasKill = cluster.entries.some(
                (e) => String(e.raw.outcome || '').toLowerCase() === 'kill',
              )
              const dotColor = hasKill ? '#FF6B6B' : '#38BDF8'
              const isHovered =
                hoveredClusterKey === cluster.key ||
                cluster.entries.some((e) => e.key === hoveredRoundKey)
              const sniper = sniperMap[nextRound.sniperId]
              const label = `R${nextRound.roundNumber} · ${sniper?.name || 'Op'} · ${
                nextRound.targetArea || 'Hold'
              } · ${nextRound.outcome}`

              return (
                <button
                  key={cluster.key}
                  type="button"
                  onClick={() => onSelectRound?.(nextRound)}
                  onMouseEnter={() => {
                    setHoveredClusterKey(cluster.key)
                    setHoveredRoundKey(nextKey)
                  }}
                  onMouseLeave={() => {
                    setHoveredClusterKey((prev) => (prev === cluster.key ? null : prev))
                    setHoveredRoundKey((prev) => (prev === nextKey ? null : prev))
                  }}
                  aria-label={`Select ${label}`}
                  className="absolute z-10 w-4 h-4 rounded-full flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-[#6BF0CC]"
                  style={{
                    left: `${cluster.x}%`,
                    top: `${cluster.y}%`,
                    transform: 'translate(-50%, -50%) translateZ(1.5px)',
                  }}
                >
                    <span
                      className="box-content block w-[6px] h-[6px] rounded-full border-[1.5px] border-[#06101B] transition-transform duration-150"
                      style={{
                        backgroundColor: dotColor,
                        transform: `scale(${(isHovered ? 1.3 : 1) * iconScale})`,
                        boxShadow: isHovered ? `0 0 0 2px ${dotColor}55` : 'none',
                      }}
                    />
                  {cluster.entries.length > 1 && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute w-[13px] h-[13px] rounded-full border transition-opacity duration-150"
                      style={{
                        borderColor: dotColor,
                        opacity: isHovered ? 0.78 : 0.42,
                        transform: `scale(${iconScale})`,
                      }}
                    />
                  )}
                </button>
              )
            })}

            {/* All Holds Mode: Clickable Amber Weak-Anchor Dots */}
            {isAllHolds &&
              allDropperClusters.map((cluster) => {
                const firstRound = cluster.entries[0].raw
                const drop = firstRound.heroDrop
                const isHovered = hoveredDropperClusterKey === cluster.key
                const label = `Weak Anchor: ${drop.dropperName || 'Dropper'} (${drop.dropperAgent || 'Agent'}) · ${
                  drop.keptWeapon || 'Pistol'
                }${drop.dropperArea ? ` · ${drop.dropperArea}` : ''} (R${firstRound.roundNumber})`
                return (
                  <button
                    key={`drop-${cluster.key}`}
                    type="button"
                    onClick={() => onSelectRound?.(firstRound)}
                    onMouseEnter={() => {
                      setHoveredDropperClusterKey(cluster.key)
                      setHoveredRoundKey(null)
                      setHoveredClusterKey(null)
                    }}
                    onMouseLeave={() => {
                      setHoveredDropperClusterKey((prev) => (prev === cluster.key ? null : prev))
                    }}
                    aria-label={`Select ${label}`}
                    className="absolute z-10 w-4 h-4 rounded-full flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-[#FBBF24]"
                    style={{
                      left: `${cluster.x}%`,
                      top: `${cluster.y}%`,
                      transform: 'translate(-50%, -50%) translateZ(1.5px)',
                    }}
                  >
                    <span
                      className="box-content block w-[6px] h-[6px] rounded-full bg-[#FBBF24] border-[1.5px] border-[#06101B] transition-transform duration-150"
                      style={{
                        transform: `scale(${(isHovered ? 1.3 : 1) * iconScale})`,
                        boxShadow: isHovered ? '0 0 0 2px rgba(251,191,36,0.45)' : 'none',
                      }}
                    />
                    {cluster.entries.length > 1 && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute w-[13px] h-[13px] rounded-full border border-[#FBBF24]/55"
                        style={{ transform: `scale(${iconScale})` }}
                      />
                    )}
                  </button>
                )
              })}

            {/* LAYER 6: Vertical Elevation Stems & Floating Concentric Agent Portrait Pins */}
            {/* 6a: Hero-drop Weak-Anchor Pin anchored strictly at (dropperPos.x, dropperPos.y, Z=1px) */}
            {!isAllHolds && hasDropperPin && (
              <div
                className="absolute z-30 w-0 h-0"
                style={{
                  left: `${dropperPos.x}%`,
                  top: `${dropperPos.y}%`,
                  transform: 'translateZ(1px)',
                  transformStyle: 'preserve-3d',
                }}
                onMouseEnter={() => setDropperHovered(true)}
                onMouseLeave={() => setDropperHovered(false)}
              >
                <div
                  className="w-0 h-0"
                  style={{
                    transformStyle: 'preserve-3d',
                    transform: billboardTransform,
                    transition: 'transform 500ms ease',
                  }}
                >
                  <div
                    className="pointer-events-auto absolute left-0 bottom-0 flex flex-col items-center cursor-default"
                    style={{
                      transform: `translateX(-50%) scale(${iconScale})`,
                      transformOrigin: 'bottom center',
                    }}
                  >
                    {dropperHovered && (
                      <div
                        role="tooltip"
                        className="pointer-events-none mb-1.5 px-2.5 py-1.5 rounded-lg bg-[#07182B]/95 border border-[#FBBF24]/35 shadow-2xl text-[11px] font-medium text-white whitespace-nowrap tabular-nums z-40"
                      >
                        Weak Anchor: {activeDropper.dropperName || 'Dropper'} (
                        {activeDropper.dropperAgent || 'Agent'}) ·{' '}
                        {activeDropper.keptWeapon || 'Pistol'}
                        {activeDropper.dropperArea ? ` · ${activeDropper.dropperArea}` : ''}
                      </div>
                    )}

                    <svg viewBox="0 0 32 48" className="w-8 h-12 overflow-visible drop-shadow-[0_3px_8px_rgba(2,10,20,0.85)]">
                      <defs>
                        <clipPath id={dropperClipId}>
                          <circle cx="16" cy="14" r="10.5" />
                        </clipPath>
                      </defs>
                      {/* Vertical stem ending at exact (16, 48) = ground center (dropperPos.x, dropperPos.y) */}
                      <line
                        x1="16"
                        y1="26"
                        x2="16"
                        y2="48"
                        stroke="#FBBF24"
                        strokeOpacity="0.82"
                        strokeWidth="1.25"
                        strokeLinecap="round"
                      />
                      {/* Concentric outer ring, inner dark ring & clipped portrait around (16, 14) */}
                      <circle cx="16" cy="14" r="12.5" fill="#081829" stroke="#FBBF24" strokeWidth="1.6" />
                      <circle cx="16" cy="14" r="10.5" fill="#0B1F33" />
                      {dropperPortrait ? (
                        <image
                          href={dropperPortrait}
                          x="5.5"
                          y="3.5"
                          width="21"
                          height="21"
                          preserveAspectRatio="xMidYMin slice"
                          clipPath={`url(#${dropperClipId})`}
                        />
                      ) : (
                        <text
                          x="16"
                          y="17"
                          textAnchor="middle"
                          fontSize="9"
                          fontWeight="700"
                          fill="#FDE68A"
                        >
                          {(activeDropper.dropperName || 'HD').slice(0, 2).toUpperCase()}
                        </text>
                      )}
                      {/* Auto-measured rounded weapon / exploit pill on upper stem */}
                      <WeaponStemPill
                        label={
                          showWeakAnchorPulse
                            ? `EXPLOIT · ${(activeDropper.keptWeapon || 'PISTOL').toUpperCase()}`
                            : activeDropper.keptWeapon || 'Pistol'
                        }
                        fontSize={showWeakAnchorPulse ? 7 : 7.5}
                        isExploit={showWeakAnchorPulse}
                      />
                    </svg>
                  </div>
                </div>
              </div>
            )}

            {/* 6b: Active Selected Sniper Pin anchored strictly at (activePos.x, activePos.y, Z=1px) */}
            {!isAllHolds && activePos && (() => {
              const pinColor = selectedRound?.outcome === 'kill' ? '#6BF0CC' : '#FF6B6B'
              const activeWeaponLabel =
                SNIPER_WEAPON_LABELS[getRoundSniperWeapon(selectedRound)] || 'Operator'
              const activeTimeStr = formatTime(selectedRound.timeSec)
              const activeAreaStr = selectedRound.targetArea || 'Hold'
              const activeBasisSummary =
                activePositionBasis === 'setup_and_contact'
                  ? `R${selectedRound.roundNumber} · Setup → Contact (${activeTimeStr}) · ${activeAreaStr} · ${activeWeaponLabel}`
                  : activePositionBasis === 'ability_and_contact'
                    ? `R${selectedRound.roundNumber} · Ability → Contact (${activeTimeStr}) · ${activeAreaStr} · ${activeWeaponLabel}`
                    : `R${selectedRound.roundNumber} · First contact (${activeTimeStr}) · ${activeAreaStr} · ${activeWeaponLabel}`
              return (
                <div
                  className="absolute z-30 w-0 h-0"
                  style={{
                    left: `${activePos.x}%`,
                    top: `${activePos.y}%`,
                    transform: 'translateZ(1px)',
                    transformStyle: 'preserve-3d',
                  }}
                  onMouseEnter={() => setPinHovered(true)}
                  onMouseLeave={() => setPinHovered(false)}
                >
                  <div
                    className="w-0 h-0"
                    style={{
                      transformStyle: 'preserve-3d',
                      transform: billboardTransform,
                      transition: 'transform 500ms ease',
                    }}
                  >
                    <div
                      className="pointer-events-auto absolute left-0 bottom-0 flex flex-col items-center cursor-default"
                      style={{
                        transform: `translateX(-50%) scale(${iconScale})`,
                        transformOrigin: 'bottom center',
                      }}
                    >
                      {pinHovered && (
                        <div
                          role="tooltip"
                          className="mb-1.5 px-2.5 py-1.5 rounded-lg bg-[#07182B]/95 border border-[#8AB8F1]/30 shadow-2xl text-left whitespace-nowrap z-40"
                        >
                          <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                            <span>{selectedSniper?.name || selectedRound.sniperId}</span>
                            <span className="font-normal text-[#8AB8F1]">
                              {selectedSniper?.agent || 'Operator'}
                            </span>
                            <span className="font-normal text-[#6E849C]">· {selectedRound.outcome}</span>
                          </div>
                          <div className="text-[11px] font-medium text-[#CBD5E1] tabular-nums">
                            {activeBasisSummary}
                          </div>
                          {activePositionBasis === 'first_contact' && (
                            <div className="text-[10px] font-normal text-[#8EA4BE] tabular-nums">
                              Event-only coordinate (setup not logged)
                            </div>
                          )}
                        </div>
                      )}

                      {/* Concentric SVG portrait badge + vertical stem ending at exact ground apex (18, 52) */}
                      <svg viewBox="0 0 36 52" className="w-9 h-[52px] overflow-visible drop-shadow-[0_4px_10px_rgba(2,10,20,0.85)]">
                        <defs>
                          <clipPath id={sniperClipId}>
                            <circle cx="18" cy="16" r="12" />
                          </clipPath>
                        </defs>
                        <line
                          x1="18"
                          y1="30"
                          x2="18"
                          y2="52"
                          stroke={pinColor}
                          strokeOpacity="0.88"
                          strokeWidth="1.4"
                          strokeLinecap="round"
                        />
                        {/* Outer colored ring, inner dark ring & clipped portrait strictly concentric at (18, 16) */}
                        <circle cx="18" cy="16" r="14" fill="#081829" stroke={pinColor} strokeWidth="1.75" />
                        <circle cx="18" cy="16" r="12" fill="#0B1F33" />
                        {agentPortrait ? (
                          <image
                            href={agentPortrait}
                            x="6"
                            y="4"
                            width="24"
                            height="24"
                            preserveAspectRatio="xMidYMin slice"
                            clipPath={`url(#${sniperClipId})`}
                          />
                        ) : (
                          <text
                            x="18"
                            y="19.5"
                            textAnchor="middle"
                            fontSize="10"
                            fontWeight="700"
                            fill="#FFFFFF"
                          >
                            {(selectedSniper?.name || 'OP').slice(0, 2).toUpperCase()}
                          </text>
                        )}
                      </svg>
                    </div>
                  </div>
                </div>
              )
            })()}

            {/* Hover Tooltips for Non-Selected Holds & Weak Anchors */}
            {hoveredEntry && (() => {
              const holdTooltipTransform =
                hoveredEntry.pos.x < 18
                  ? 'translateX(-12%)'
                  : hoveredEntry.pos.x > 82
                    ? 'translateX(-88%)'
                    : 'translateX(-50%)'
              const weaponLabel =
                SNIPER_WEAPON_LABELS[getRoundSniperWeapon(hoveredEntry.raw)] || 'Sniper'
              const sniperName =
                sniperMap[hoveredEntry.raw.sniperId]?.name || hoveredEntry.raw.sniperId
              const angleLabel =
                hoveredEntry.raw.angleClassification?.angleLabel ||
                classifyAngleAggression(hoveredEntry.raw).label
              const hoverTime = formatTime(hoveredEntry.raw.timeSec)
              const hoverArea = hoveredEntry.raw.targetArea || 'Hold'
              const hoverBasis = hoveredEntry.positionBasis || 'first_contact'
              const basisHeadline =
                hoverBasis === 'setup_and_contact'
                  ? `R${hoveredEntry.raw.roundNumber} · Setup → Contact (${hoverTime}) · ${hoverArea} · ${weaponLabel}`
                  : hoverBasis === 'ability_and_contact'
                    ? `R${hoveredEntry.raw.roundNumber} · Ability → Contact (${hoverTime}) · ${hoverArea} · ${weaponLabel}`
                    : `R${hoveredEntry.raw.roundNumber} · First contact (${hoverTime}) · ${hoverArea} · ${weaponLabel}`
              return (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute z-40 w-0 h-0"
                  style={{
                    left: `${hoveredEntry.pos.x}%`,
                    top: `${hoveredEntry.pos.y}%`,
                    transform: 'translateZ(2px)',
                    transformStyle: 'preserve-3d',
                  }}
                >
                  <div
                    className="w-0 h-0"
                    style={{
                      transformStyle: 'preserve-3d',
                      transform: billboardTransform,
                      transition: 'transform 500ms ease',
                    }}
                  >
                    <div
                      className="absolute left-0 bottom-3 px-2.5 py-1.5 rounded bg-[#081A2D]/95 border border-[#8AB8F1]/30 text-[11px] font-medium text-white whitespace-nowrap tabular-nums shadow-xl text-left"
                      style={{ transform: holdTooltipTransform }}
                    >
                      <div>
                        {basisHeadline}
                        {hoveredCountAtPos > 1 ? ` (+${hoveredCountAtPos - 1})` : ''}
                      </div>
                      <div className="text-[10px] font-normal text-[#8EA4BE]">
                        {hoverBasis === 'first_contact'
                          ? `Event-only coordinate (setup not logged) · ${angleLabel} · ${sniperName}`
                          : `${angleLabel} · ${sniperName}`}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })()}

            {isAllHolds && hoveredDropperCluster && (() => {
              const r = hoveredDropperCluster.entries[0].raw
              const d = r.heroDrop
              const dropperTooltipTransform =
                hoveredDropperCluster.x < 18
                  ? 'translateX(-12%)'
                  : hoveredDropperCluster.x > 82
                    ? 'translateX(-88%)'
                    : 'translateX(-50%)'
              return (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute z-40 w-0 h-0"
                  style={{
                    left: `${hoveredDropperCluster.x}%`,
                    top: `${hoveredDropperCluster.y}%`,
                    transform: 'translateZ(2px)',
                    transformStyle: 'preserve-3d',
                  }}
                >
                  <div
                    className="w-0 h-0"
                    style={{
                      transformStyle: 'preserve-3d',
                      transform: billboardTransform,
                      transition: 'transform 500ms ease',
                    }}
                  >
                    <div
                      className="absolute left-0 bottom-3 px-2 py-1 rounded bg-[#081A2D]/95 border border-[#FBBF24]/35 text-[11px] font-medium text-white whitespace-nowrap tabular-nums shadow-xl"
                      style={{ transform: dropperTooltipTransform }}
                    >
                      Weak Anchor: {d.dropperName || 'Dropper'} ({d.dropperAgent || 'Agent'}) ·{' '}
                      {d.keptWeapon || 'Pistol'}
                      {d.dropperArea ? ` · ${d.dropperArea}` : ''} (R{r.roundNumber})
                      {hoveredDropperCluster.entries.length > 1
                        ? ` (+${hoveredDropperCluster.entries.length - 1})`
                        : ''}
                    </div>
                  </div>
                </div>
              )
            })()}
          </div>
        </div>

        {/* Zero-match overlay keeping the map visible underneath */}
        {hasZeroMatches && (
          <div className="absolute inset-0 z-30 flex items-center justify-center pointer-events-none">
            <div className="pointer-events-auto rounded-xl bg-[#06182c]/88 backdrop-blur-md border border-cyan-500/20 px-6 py-4 flex flex-col items-center text-center gap-2.5 shadow-2xl">
              <p className="text-sm font-semibold text-white">
                No Operator rounds match these filters
              </p>
              <button
                type="button"
                onClick={onResetFilters}
                className="px-4 py-1.5 rounded-lg bg-[#5EEAD4]/15 hover:bg-[#5EEAD4]/25 border border-[#5EEAD4]/45 text-[#5EEAD4] text-xs font-semibold transition-colors cursor-pointer"
              >
                Reset Filters
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Stage Controls (2D/3D, Fullscreen, In-Map Zoom) + Minimal Micro-Legend */}
      <div className="shrink-0 relative z-30 flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!isFlagshipIsometric}
            onClick={onToggle3D}
            aria-pressed={!effectiveIs3D}
            title={
              !isFlagshipIsometric
                ? '3D isometric view is exclusive to Pearl & Ascent'
                : effectiveIs3D
                  ? 'Switch to 2D top-down view'
                  : 'Switch to 3D isometric view'
            }
            aria-label={
              !isFlagshipIsometric
                ? '2D radar top-down view'
                : effectiveIs3D
                  ? 'Switch to 2D top-down view'
                  : 'Switch to 3D isometric view'
            }
            className={`w-8 h-8 rounded-lg border inline-flex items-center justify-center transition-colors disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer ${
              !isFlagshipIsometric
                ? 'bg-[#091C2E]/70 border-cyan-500/15 text-[#7F97B0]'
                : effectiveIs3D
                  ? 'bg-[#091C2E]/85 border-cyan-500/20 text-[#D3E4F8] hover:text-[#6BF0CC] hover:border-[#6BF0CC]/45'
                  : 'bg-[#103656]/90 border-[#6BF0CC]/55 text-[#6BF0CC]'
            }`}
          >
            <Layers className="w-4 h-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={handleFullscreen}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen map stage'}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen map stage'}
            className="w-8 h-8 rounded-lg bg-[#091C2E]/85 border border-cyan-500/20 text-[#D3E4F8] hover:text-[#6BF0CC] hover:border-[#6BF0CC]/45 inline-flex items-center justify-center transition-colors cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize2 className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Maximize2 className="w-4 h-4" aria-hidden="true" />
            )}
          </button>

          {/* Compact In-Map Zoom Controls */}
          <div
            role="group"
            aria-label="Map zoom controls"
            className="inline-flex items-center h-8 rounded-lg bg-[#091C2E]/85 border border-cyan-500/20 overflow-hidden"
          >
            <button
              type="button"
              disabled={mapZoom <= MIN_ZOOM}
              onClick={() => handleSetZoom(mapZoom - ZOOM_STEP)}
              title="Zoom out"
              aria-label="Zoom out map"
              className="w-7 h-full inline-flex items-center justify-center text-[#D3E4F8] hover:text-[#5EEAD4] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
            >
              <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <span className="px-1.5 text-[11px] font-medium text-[#9FB2C5] tabular-nums select-none">
              {Math.round(mapZoom * 100)}%
            </span>
            <button
              type="button"
              disabled={mapZoom >= MAX_ZOOM}
              onClick={() => handleSetZoom(mapZoom + ZOOM_STEP)}
              title="Zoom in"
              aria-label="Zoom in map"
              className="w-7 h-full inline-flex items-center justify-center text-[#D3E4F8] hover:text-[#5EEAD4] disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default"
            >
              <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {(mapZoom > 1 || (isFlagshipIsometric && !is3D)) && (
            <button
              type="button"
              onClick={handleResetAllView}
              title="Reset map zoom and angle"
              aria-label="Reset map zoom and angle"
              className="h-8 px-2 rounded-lg bg-[#091C2E]/85 border border-cyan-500/20 text-[11px] font-medium text-[#D3E4F8] hover:text-[#5EEAD4] hover:border-[#5EEAD4]/45 inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              <span>Reset</span>
            </button>
          )}
        </div>

        {/* Minimal Horizontal Micro-Legend (matching tactical cloud & utility symbols) */}
        <div
          aria-label="Map overlay legend"
          className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5 rounded-lg bg-[#06182c]/82 backdrop-blur-md border border-cyan-500/15 text-[11px] text-[#9FB2C5] leading-none"
        >
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <svg viewBox="0 0 18 10" className="w-4 h-2.5 shrink-0" aria-hidden="true">
              <defs>
                <linearGradient id={`legend-active-${uid}`} x1="0%" y1="50%" x2="100%" y2="50%">
                  <stop offset="0%" stopColor="#FF6B6B" stopOpacity="0.6" />
                  <stop offset="100%" stopColor="#FF6B6B" stopOpacity="0.06" />
                </linearGradient>
              </defs>
              <polygon points="1,5 17,1.4 17,8.6" fill={`url(#legend-active-${uid})`} />
              <line x1="1" y1="5" x2="16.5" y2="5" stroke="#FF6B6B" strokeWidth="1.25" strokeLinecap="round" />
            </svg>
            <span>Active Op cone</span>
          </span>

          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <svg viewBox="0 0 18 10" className="w-4 h-2.5 shrink-0" aria-hidden="true">
              <defs>
                <linearGradient id={`legend-hold-${uid}`} x1="0%" y1="50%" x2="100%" y2="50%">
                  <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.55" />
                  <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.05" />
                </linearGradient>
              </defs>
              <polygon points="3.5,5 17,1 17,9" fill={`url(#legend-hold-${uid})`} />
              <circle cx="3.5" cy="5" r="2.4" fill="#FF6B6B" stroke="#06101B" strokeWidth="1" />
            </svg>
            <span>All side holds</span>
          </span>

          <button
            type="button"
            onClick={() => setShowCounterUtility((prev) => !prev)}
            aria-pressed={showCounterUtility}
            title={
              isAllHolds
                ? 'Counter utility overlay is shown in Round Replay mode (click to pre-toggle)'
                : showCounterUtility
                  ? 'Hide counter utility overlay on map'
                  : 'Show counter utility overlay on map'
            }
            className={`inline-flex items-center gap-1.5 whitespace-nowrap px-1.5 py-0.5 rounded transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#5EEAD4] ${
              isAllHolds
                ? 'opacity-45 text-slate-400 hover:opacity-75'
                : showCounterUtility
                  ? 'bg-white/[0.08] text-slate-100'
                  : 'opacity-45 text-slate-500 line-through hover:opacity-80'
            }`}
          >
            {activePlacementBasis === 'directional_cue' && !isExploitWeakAnchor ? (
              <svg viewBox="0 0 14 14" className="w-3.5 h-3.5 shrink-0" aria-hidden="true">
                <circle
                  cx="7"
                  cy="7"
                  r="5.2"
                  fill="rgba(251,191,36,0.1)"
                  stroke="#FBBF24"
                  strokeWidth="1"
                  strokeDasharray="2 1.5"
                />
                <path
                  d="M4.3,4.3 L7.2,7 L4.3,9.7 M7.3,4.8 L9.8,7 L7.3,9.2"
                  fill="none"
                  stroke="#FBBF24"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            ) : utilityType === 'flash' ? (
              <svg viewBox="0 0 14 14" className="w-3.5 h-3.5 shrink-0" aria-hidden="true">
                <circle cx="7" cy="7" r="5.5" fill="rgba(251,191,36,0.18)" stroke="#FBBF24" strokeWidth="1" />
                <path
                  d="M7 2.8 L7.9 5.5 L10.6 4.4 L8.8 6.4 L11.4 7 L8.8 7.6 L10.6 9.6 L7.9 8.5 L7 11.2 L6.1 8.5 L3.4 9.6 L5.2 7.6 L2.6 7 L5.2 6.4 L3.4 4.4 L6.1 5.5 Z"
                  fill="#FEF3C7"
                  stroke="#FBBF24"
                  strokeWidth="0.45"
                />
              </svg>
            ) : utilityType === 'recon' ? (
              <svg viewBox="0 0 14 14" className="w-3.5 h-3.5 shrink-0" aria-hidden="true">
                <circle cx="7" cy="7" r="5.5" fill="rgba(56,189,248,0.15)" stroke="#38BDF8" strokeWidth="1" />
                <circle cx="7" cy="7" r="1.5" fill="#7DD3FC" />
              </svg>
            ) : utilityType === 'molly' ? (
              <svg viewBox="0 0 14 14" className="w-3.5 h-3.5 shrink-0" aria-hidden="true">
                <circle cx="7" cy="7" r="5.5" fill="rgba(251,146,60,0.18)" stroke="#FB923C" strokeWidth="1" />
                <path
                  d="M7.2 3.2 C7.5 4.8 9.2 5.6 9.2 7.6 C9.2 9 8.2 10.2 7 10.2 C5.6 10.2 4.8 9.1 4.8 7.8 C4.8 6.6 5.4 5.7 6.1 5.1 C6.1 5.9 6.5 6.3 6.9 6.3 C6.6 5.3 6.8 4.2 7.2 3.2 Z"
                  fill="#FB923C"
                />
              </svg>
            ) : (
              <svg viewBox="0 0 18 13" className="w-4 h-3 shrink-0" aria-hidden="true">
                <path
                  d="M4.2 10.8 C2.3 10.8 1 9.4 1 7.6 C1 6.1 2.1 4.9 3.6 4.7 C4.1 2.6 6 1.2 8.2 1.2 C10.1 1.2 11.8 2.2 12.5 3.7 C12.9 3.5 13.4 3.5 13.8 3.5 C15.7 3.5 17 4.9 17 6.8 C17 8.9 15.4 10.8 13.3 10.8 Z"
                  fill="rgba(56, 189, 248, 0.28)"
                  stroke="rgba(125, 211, 252, 0.85)"
                  strokeWidth="1.15"
                />
              </svg>
            )}
            <span>Counter utility</span>
          </button>

          {!isAllHolds && Boolean(activeEscapeEnd) && (
            <button
              type="button"
              onClick={() => setShowEscapePath((prev) => !prev)}
              aria-pressed={showEscapePath}
              title={
                showEscapePath
                  ? 'Hide post-shot escape vector on map'
                  : 'Show post-shot escape vector on map'
              }
              className={`inline-flex items-center gap-1.5 whitespace-nowrap px-1.5 py-0.5 rounded transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#A78BFA] ${
                showEscapePath
                  ? 'bg-white/[0.08] text-slate-100'
                  : 'opacity-45 text-slate-500 line-through hover:opacity-80'
              }`}
            >
              <svg viewBox="0 0 18 10" className="w-4 h-2.5 shrink-0" aria-hidden="true">
                <line
                  x1="1"
                  y1="5"
                  x2="13"
                  y2="5"
                  stroke={escapeColor}
                  strokeWidth="1.4"
                  strokeDasharray="3 2"
                  strokeLinecap="round"
                />
                <circle
                  cx="14.5"
                  cy="5"
                  r="2.4"
                  fill="#06101B"
                  stroke={escapeColor}
                  strokeWidth="1.2"
                />
              </svg>
              <span>Escape path</span>
            </button>
          )}

          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <svg viewBox="0 0 12 12" className="w-3 h-3 shrink-0" aria-hidden="true">
              <circle cx="6" cy="6" r="3" fill="none" stroke="#FF6B6B" strokeWidth="1.1" />
              <line x1="6" y1="0.8" x2="6" y2="2.6" stroke="#FF6B6B" strokeWidth="1.1" strokeLinecap="round" />
              <line x1="6" y1="9.4" x2="6" y2="11.2" stroke="#FF6B6B" strokeWidth="1.1" strokeLinecap="round" />
              <line x1="0.8" y1="6" x2="2.6" y2="6" stroke="#FF6B6B" strokeWidth="1.1" strokeLinecap="round" />
              <line x1="9.4" y1="6" x2="11.2" y2="6" stroke="#FF6B6B" strokeWidth="1.1" strokeLinecap="round" />
            </svg>
            <span>Contact / re-peek</span>
          </span>

          {hasHeroDropsInView && (
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span
                aria-hidden="true"
                className="w-2 h-2 rounded-full bg-[#FBBF24] border border-[#06101B] shrink-0"
              />
              <span>Weak anchor</span>
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
