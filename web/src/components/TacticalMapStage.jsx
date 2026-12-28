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
  MAP_FLOOR_GEOMETRY,
  clampToPlayableFloor,
  isPointInSafeFloor,
} from '../data/mapFloorGeometry'

const DEPTH_LAYERS = [1, 2, 3, 4, 5, 6, 7, 8]
const MIN_ZOOM = 1
const MAX_ZOOM = 2.5
const ZOOM_STEP = 0.25

const LABEL_NUDGE_OFFSETS = [
  [0, -3.4],
  [0, 3.4],
  [-3.8, 0],
  [3.8, 0],
  [-3.2, -3.0],
  [3.2, -3.0],
  [-3.2, 3.0],
  [3.2, 3.0],
]

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const whole = Math.floor(sec)
  const mins = Math.floor(whole / 60)
  const rem = whole % 60
  return `${mins}:${String(rem).padStart(2, '0')}`
}

function getRoundKey(round) {
  if (!round) return ''
  return `${round.map}-${round.side}-${round.roundNumber}-${round.sniperId}`
}

function normalizeUtilityType(utilityType) {
  const type = typeof utilityType === 'string' ? utilityType.trim().toLowerCase() : 'smoke'
  if (type === 'flash' || type === 'recon' || type === 'molly' || type === 'smoke') {
    return type
  }
  return 'smoke'
}

function computeVisionCone(x1, y1, x2, y2, fullAngleDeg = 11) {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len < 2) return null
  const ux = dx / len
  const uy = dy / len
  const nx = -uy
  const ny = ux
  const halfRad = ((fullAngleDeg / 2) * Math.PI) / 180
  const halfWidth = Math.tan(halfRad) * len
  const lx = x2 + nx * halfWidth
  const ly = y2 + ny * halfWidth
  const rx = x2 - nx * halfWidth
  const ry = y2 - ny * halfWidth
  return {
    points: `${x1},${y1} ${lx},${ly} ${rx},${ry}`,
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

function resolveNonCollidingLabel(site, obstacles, mapName) {
  const sx = site.x
  const sy = site.y
  const tooClose = (tx, ty) =>
    obstacles.some((o) => Math.hypot((tx - o.x) * 0.72, ty - o.y) < 3.4)

  if (!tooClose(sx, sy)) return site

  let best = site
  let bestMinDist = Math.min(
    ...obstacles.map((o) => Math.hypot((sx - o.x) * 0.72, sy - o.y)),
  )

  for (const [dx, dy] of LABEL_NUDGE_OFFSETS) {
    const cx = sx + dx
    const cy = sy + dy
    if (cx < 4 || cx > 96 || cy < 4 || cy > 96) continue
    if (!isPointInSafeFloor(mapName, cx, cy)) continue
    const minDist = Math.min(
      ...obstacles.map((o) => Math.hypot((cx - o.x) * 0.72, cy - o.y)),
    )
    if (minDist > bestMinDist) {
      bestMinDist = minDist
      best = { ...site, x: Number(cx.toFixed(2)), y: Number(cy.toFixed(2)) }
    }
  }

  return best
}

const UTILITY_SIGHTLINE_T = {
  smoke: 0.36,
  flash: 0.44,
  recon: 0.44,
  molly: 0.16,
}

function computeSightlineUtilityPos(mapName, origin, target, utilityType, fallbackPos) {
  if (
    origin &&
    target &&
    Number.isFinite(origin.x) &&
    Number.isFinite(origin.y) &&
    Number.isFinite(target.x) &&
    Number.isFinite(target.y)
  ) {
    const dist = Math.hypot(target.x - origin.x, target.y - origin.y)
    if (dist > 0.5) {
      const t = UTILITY_SIGHTLINE_T[utilityType] ?? 0.36
      const pt = {
        x: Number((origin.x + (target.x - origin.x) * t).toFixed(2)),
        y: Number((origin.y + (target.y - origin.y) * t).toFixed(2)),
      }
      return isPointInSafeFloor(mapName, pt.x, pt.y)
        ? pt
        : clampToPlayableFloor(mapName, pt, origin)
    }
  }
  return fallbackPos
}

/** Layer 4/5 coplanar utility icon centered strictly at (0, 0) on the red sightline centerline (zero 3D Z drift). */
function UtilityFloorGraphic({ utilityType, cx, cy, is3D, visible, gradId }) {
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !visible) return null

  const transform = `translate(${cx}, ${cy}) rotate(${is3D ? 45 : 0}) scale(${
    is3D ? '1.15, 1.85' : '1.15, 1.15'
  })`

  if (utilityType === 'flash') {
    return (
      <g transform={transform}>
        <circle
          cx="0"
          cy="0"
          r="14"
          fill="rgba(6, 24, 44, 0.9)"
          stroke="#FBBF24"
          strokeOpacity="0.88"
          strokeWidth="1.25"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d="M0,-9.8 L1.9,-2.9 L7.8,-6.1 L3.9,-1.1 L9.8,0 L3.9,1.1 L7.8,6.1 L1.9,2.9 L0,9.8 L-1.9,2.9 L-7.8,6.1 L-3.9,1.1 L-9.8,0 L-3.9,-1.1 L-7.8,-6.1 L-1.9,-2.9 Z"
          fill="#FEF3C7"
          stroke="#FBBF24"
          strokeWidth="0.65"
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
          r="14"
          fill="rgba(6, 24, 44, 0.9)"
          stroke="#38BDF8"
          strokeOpacity="0.88"
          strokeWidth="1.25"
          vectorEffect="non-scaling-stroke"
        />
        <circle
          cx="0"
          cy="0"
          r="7.4"
          fill="none"
          stroke="#38BDF8"
          strokeOpacity="0.72"
          strokeWidth="1.1"
          vectorEffect="non-scaling-stroke"
        />
        <circle cx="0" cy="0" r="2.6" fill="#BAE6FD" />
      </g>
    )
  }

  if (utilityType === 'molly') {
    return (
      <g transform={transform}>
        <circle
          cx="0"
          cy="0"
          r="22"
          fill="rgba(251, 146, 60, 0.14)"
          stroke="rgba(251, 146, 60, 0.65)"
          strokeWidth="1"
          strokeDasharray="3 2"
          vectorEffect="non-scaling-stroke"
        />
        <circle
          cx="0"
          cy="0"
          r="13.5"
          fill="rgba(6, 24, 44, 0.9)"
          stroke="#FB923C"
          strokeOpacity="0.88"
          strokeWidth="1.25"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d="M0.4,-8.4 C1.4,-4.2 5.8,-2.1 5.8,2.8 C5.8,6.4 3.4,8.4 0,8.4 C-3.6,8.4 -5.8,6.4 -5.8,3.0 C-5.8,0.1 -4.1,-2.1 -2.2,-3.6 C-2.2,-1.5 -1.3,-0.6 -0.4,-0.6 C-1.0,-3.0 -0.6,-5.8 0.4,-8.4 Z"
          fill="#FB923C"
          stroke="#F87171"
          strokeWidth="0.6"
          strokeLinejoin="round"
        />
      </g>
    )
  }

  // Tactical multi-puff Smoke Cloud geometrically centered at (0, 0) (interrupts red beam cleanly)
  return (
    <g transform={transform}>
      {/* Subtle dark backdrop vapor so the cloud cleanly breaks the red sightline beam underneath */}
      <path
        d="M-13,13.5 C-18.5,13.5 -22,9.5 -22,4.5 C-22,0.3 -19,-3.1 -14.8,-3.8 C-13.3,-9.7 -7.8,-13.5 -1.5,-13.5 C3.8,-13.5 8.4,-10.7 10.5,-6.5 C11.6,-6.9 12.9,-7.1 14.2,-7.1 C19.4,-7.1 23,-3.1 23,2.1 C23,8.1 18.5,13.5 12.6,13.5 Z"
        fill="rgba(4, 17, 32, 0.72)"
      />
      <path
        d="M-13,13.5 C-18.5,13.5 -22,9.5 -22,4.5 C-22,0.3 -19,-3.1 -14.8,-3.8 C-13.3,-9.7 -7.8,-13.5 -1.5,-13.5 C3.8,-13.5 8.4,-10.7 10.5,-6.5 C11.6,-6.9 12.9,-7.1 14.2,-7.1 C19.4,-7.1 23,-3.1 23,2.1 C23,8.1 18.5,13.5 12.6,13.5 Z"
        fill={`url(#${gradId})`}
        stroke="rgba(125, 211, 252, 0.88)"
        strokeWidth="1.5"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d="M-9.2,1.2 C-7.2,-1.8 -3.4,-2.0 -1.2,0.2 C0.4,1.7 0.2,4.1 -1.8,5.3 M4.2,6.5 C6.7,6.5 8.8,4.7 9.2,2.4"
        fill="none"
        stroke="rgba(186, 230, 253, 0.68)"
        strokeWidth="1.05"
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
  const [repeekHovered, setRepeekHovered] = useState(false)
  const [hoveredRoundKey, setHoveredRoundKey] = useState(null)
  const [hoveredClusterKey, setHoveredClusterKey] = useState(null)
  const [hoveredDropperClusterKey, setHoveredDropperClusterKey] = useState(null)
  const [isFullscreen, setIsFullscreen] = useState(false)

  // In-map zoom (1x -> 2.5x) & pan + interactive counter-utility toggle
  const [zoomState, setZoomState] = useState({ map: mapName, zoom: MIN_ZOOM, pan: { x: 0, y: 0 } })
  const [isPanning, setIsPanning] = useState(false)
  const [showCounterUtility, setShowCounterUtility] = useState(true)

  const mapZoom = zoomState.map === mapName ? zoomState.zoom : MIN_ZOOM
  const mapPan = zoomState.map === mapName ? zoomState.pan : { x: 0, y: 0 }

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(document.fullscreenElement === stageRef.current)
    }
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [])

  const isAllHolds = mapViewMode === 'all'
  const selectedKey = getRoundKey(selectedRound)

  // Clamp coordinates cleanly inside walkable interior lanes and project LoS utility strictly on sightline centerline
  const clampedRounds = useMemo(() => {
    return filteredRounds.map((round) => {
      const pos = clampToPlayableFloor(mapName, round?.position)
      const end = clampToPlayableFloor(mapName, round?.sightlineEnd, pos)
      const rawUtilPos = round?.counterPlay?.utilityPos
        ? clampToPlayableFloor(mapName, round.counterPlay.utilityPos, pos)
        : null
      const repeekPos = round?.counterPlay?.repeekPos
        ? clampToPlayableFloor(mapName, round.counterPlay.repeekPos, pos)
        : null
      const dropperPos = round?.heroDrop?.dropperPosition
        ? clampToPlayableFloor(mapName, round.heroDrop.dropperPosition)
        : null

      const strat = String(round?.counterPlay?.strategyType || '').trim().toLowerCase()
      const utilType = normalizeUtilityType(round?.counterPlay?.utilityType)
      const sightlineTarget = end || repeekPos
      const utilPos =
        strat === 'exploit_weak_anchor'
          ? rawUtilPos
          : computeSightlineUtilityPos(mapName, pos, sightlineTarget, utilType, rawUtilPos)

      return {
        raw: round,
        key: getRoundKey(round),
        pos,
        end,
        utilPos,
        repeekPos,
        dropperPos,
      }
    })
  }, [filteredRounds, mapName])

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
  const utilityType = normalizeUtilityType(counterPlay?.utilityType)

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
    utilityType === 'smoke' &&
    showUtility &&
    Boolean(activeUtilPos) &&
    Boolean(activePos) &&
    Boolean(activeEnd)

  const repeekActiveStart = Math.max(0, (Number.isFinite(contactTimeSec) ? contactTimeSec : 12) - 2)
  const isRepeekActive = Boolean(activeRepeekPos) && timelineTime >= repeekActiveStart

  const hasSightline = useMemo(() => {
    if (!activePos || !activeEnd) return false
    return Math.hypot(activeEnd.x - activePos.x, activeEnd.y - activePos.y) > 0.5
  }, [activePos, activeEnd])

  // Collision-aware floor site labels (layer 3)
  const resolvedSiteLabels = useMemo(() => {
    const rawSites = Array.isArray(mapMeta?.siteLabels) ? mapMeta.siteLabels : []
    if (rawSites.length === 0) return []
    const obstacles = []
    inactiveClusters.forEach((c) => obstacles.push({ x: c.x, y: c.y }))
    allDropperClusters.forEach((c) => obstacles.push({ x: c.x, y: c.y }))
    if (!isAllHolds) {
      if (activePos) obstacles.push(activePos)
      if (showUtility && activeUtilPos) obstacles.push(activeUtilPos)
      if (activeRepeekPos) obstacles.push(activeRepeekPos)
      if (dropperPos) obstacles.push(dropperPos)
    }
    if (obstacles.length === 0) return rawSites
    return rawSites.map((site) => resolveNonCollidingLabel(site, obstacles, mapName))
  }, [
    mapMeta,
    mapName,
    inactiveClusters,
    allDropperClusters,
    isAllHolds,
    activePos,
    showUtility,
    activeUtilPos,
    activeRepeekPos,
    dropperPos,
  ])

  const mapFloorKey = String(mapName || 'pearl').trim().toLowerCase()
  const floorGeometry = MAP_FLOOR_GEOMETRY[mapFloorKey] || MAP_FLOOR_GEOMETRY.pearl
  const floorClipId = `${mapFloorKey}-floor-clip-${uid}`
  const sniperClipId = `sniper-avatar-clip-${uid}`
  const dropperClipId = `dropper-avatar-clip-${uid}`
  const smokeGradId = `smoke-cloud-grad-${uid}`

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

  const slabTransform = is3D
    ? 'rotateX(54deg) rotateZ(-45deg) scale(0.95)'
    : 'rotateX(0deg) rotateZ(0deg) scale(0.92)'

  const billboardTransform = is3D
    ? 'rotateZ(45deg) rotateX(-54deg)'
    : 'rotateZ(0deg) rotateX(0deg)'

  const mapImage = mapMeta?.image || '/assets/maps/pearl.png'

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
          is3D ? 'max-w-[33rem] aspect-[11/9]' : 'max-w-[28rem] aspect-square'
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
              transform: is3D ? 'translateY(34px)' : 'translateY(0)',
              opacity: is3D ? 0.9 : 0.45,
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
            {/* LAYER 1: Ambient Drop Shadow & 8 Extruded 3D Wall Skirt Depth Layers */}
            <img
              src={mapImage}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="pointer-events-none absolute inset-0 w-full h-full object-contain"
              style={{
                transform: is3D ? 'translateZ(-30px)' : 'translateZ(-4px)',
                filter: 'brightness(0) blur(14px)',
                opacity: is3D ? 0.62 : 0.25,
                transition: 'transform 500ms ease, opacity 500ms ease',
              }}
            />
            {DEPTH_LAYERS.map((layer) => {
              const zPx = is3D ? -layer * 2 : 0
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
                    opacity: is3D ? 0.96 : 0,
                    transition: 'transform 500ms ease, opacity 350ms ease',
                  }}
                />
              )
            })}

            {/* LAYER 2: Primary Playable Top Floor Surface & Interior Walls */}
            <img
              src={mapImage}
              alt={`${mapName} tactical map`}
              draggable={false}
              className="pointer-events-none absolute inset-0 w-full h-full object-contain"
              style={{
                transform: 'translateZ(0px)',
                filter: 'brightness(0.64) contrast(1.15) saturate(0.85)',
              }}
            />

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
                <clipPath id={floorClipId}>
                  <path clipRule="evenodd" d={floorGeometry.clipPathD} />
                </clipPath>
                <linearGradient id={smokeGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="rgba(56, 189, 248, 0.30)" />
                  <stop offset="100%" stopColor="rgba(94, 234, 212, 0.26)" />
                </linearGradient>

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
                  const tx = hasSmokeCutoff ? activeUtilPos.x * 10 : activeEnd.x * 10
                  const ty = hasSmokeCutoff ? activeUtilPos.y * 10 : activeEnd.y * 10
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

              {/* LAYER 3: Floor Site Labels aligned strictly with the isometric map floor axes (zero flat counter-rotation) */}
              <g>
                {resolvedSiteLabels.map((site) => (
                  <text
                    key={site.label}
                    x={site.x * 10}
                    y={site.y * 10}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="rgba(226, 232, 240, 0.62)"
                    stroke="rgba(4, 17, 32, 0.92)"
                    strokeWidth="5"
                    paintOrder="stroke fill"
                    fontSize="26"
                    fontWeight="700"
                    letterSpacing="3.8"
                    style={{ userSelect: 'none' }}
                  >
                    {site.label.toUpperCase()}
                  </text>
                ))}
              </g>

              {/* Strictly clipped tactical floor group */}
              <g clipPath={`url(#${floorClipId})`}>
                {/* Background / All-Holds 11° FOV cones & hairline sight axes */}
                {coneEntries.map((entry, idx) => {
                  if (!entry.end || !Number.isFinite(entry.end.x) || !Number.isFinite(entry.end.y)) {
                    return null
                  }
                  const x1 = entry.pos.x * 10
                  const y1 = entry.pos.y * 10
                  const x2 = entry.end.x * 10
                  const y2 = entry.end.y * 10
                  const cone = computeVisionCone(x1, y1, x2, y2, 11)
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

                  if (hasSmokeCutoff) {
                    const sx = activeUtilPos.x * 10
                    const sy = activeUtilPos.y * 10
                    const activeCone = computeVisionCone(x1, y1, sx, sy, 8)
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

                  const activeCone = computeVisionCone(x1, y1, endX, endY, 8)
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

                {/* Hero-drop Weak-Anchor Concentric Floor Ring inside floor clip */}
                {!isAllHolds && hasDropperPin && (
                  <g>
                    <circle
                      cx={dropperPos.x * 10}
                      cy={dropperPos.y * 10}
                      r="20"
                      fill="rgba(251, 191, 36, 0.08)"
                      stroke="#FBBF24"
                      strokeOpacity="0.72"
                      strokeWidth="1.1"
                      strokeDasharray="4 3"
                      vectorEffect="non-scaling-stroke"
                    />
                    <circle
                      cx={dropperPos.x * 10}
                      cy={dropperPos.y * 10}
                      r="3.2"
                      fill="#FBBF24"
                    />
                    {showWeakAnchorPulse && (
                      <circle
                        cx={dropperPos.x * 10}
                        cy={dropperPos.y * 10}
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

                {/* Contact / Re-peek Reticle strictly inside playable floor clip */}
                {!isAllHolds && activeRepeekPos && (
                  <g
                    style={{
                      opacity: repeekHovered || isRepeekActive ? 0.96 : 0.42,
                      transition: 'opacity 220ms ease-out',
                    }}
                  >
                    <circle
                      cx={activeRepeekPos.x * 10}
                      cy={activeRepeekPos.y * 10}
                      r="11"
                      fill="none"
                      stroke="#FF6B6B"
                      strokeWidth="1.25"
                      vectorEffect="non-scaling-stroke"
                    />
                    <circle
                      cx={activeRepeekPos.x * 10}
                      cy={activeRepeekPos.y * 10}
                      r="2.4"
                      fill="#FF6B6B"
                    />
                    <line
                      x1={activeRepeekPos.x * 10}
                      y1={activeRepeekPos.y * 10 - 18}
                      x2={activeRepeekPos.x * 10}
                      y2={activeRepeekPos.y * 10 - 9}
                      stroke="#FF6B6B"
                      strokeWidth="1.25"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    <line
                      x1={activeRepeekPos.x * 10}
                      y1={activeRepeekPos.y * 10 + 9}
                      x2={activeRepeekPos.x * 10}
                      y2={activeRepeekPos.y * 10 + 18}
                      stroke="#FF6B6B"
                      strokeWidth="1.25"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    <line
                      x1={activeRepeekPos.x * 10 - 18}
                      y1={activeRepeekPos.y * 10}
                      x2={activeRepeekPos.x * 10 - 9}
                      y2={activeRepeekPos.y * 10}
                      stroke="#FF6B6B"
                      strokeWidth="1.25"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    <line
                      x1={activeRepeekPos.x * 10 + 9}
                      y1={activeRepeekPos.y * 10}
                      x2={activeRepeekPos.x * 10 + 18}
                      y2={activeRepeekPos.y * 10}
                      stroke="#FF6B6B"
                      strokeWidth="1.25"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                )}

                {/* Concentric Sniper Ground Dot & Outer Rings centered on exact cone vertex (x1, y1) */}
                {!isAllHolds && activePos && (() => {
                  const cx = activePos.x * 10
                  const cy = activePos.y * 10
                  const accent = selectedRound?.outcome === 'kill' ? '#6BF0CC' : '#FF6B6B'
                  return (
                    <g>
                      <circle
                        cx={cx}
                        cy={cy}
                        r="16"
                        fill="none"
                        stroke={accent}
                        strokeOpacity="0.48"
                        strokeWidth="1.15"
                        vectorEffect="non-scaling-stroke"
                      />
                      <circle
                        cx={cx}
                        cy={cy}
                        r="8"
                        fill="rgba(6, 16, 27, 0.72)"
                        stroke={accent}
                        strokeOpacity="0.9"
                        strokeWidth="1.25"
                        vectorEffect="non-scaling-stroke"
                      />
                      <circle cx={cx} cy={cy} r="3.4" fill={accent} />
                    </g>
                  )
                })()}

                {/* Centered Counter-Utility Icon rendered ABOVE the red sightline beam inside floor SVG (zero 3D Z drift) */}
                {showUtility && (
                  <UtilityFloorGraphic
                    utilityType={utilityType}
                    cx={activeUtilPos.x * 10}
                    cy={activeUtilPos.y * 10}
                    is3D={is3D}
                    visible={showUtility}
                    gradId={smokeGradId}
                  />
                )}
              </g>
            </svg>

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
                      transform: `translate(-50%, -50%) ${billboardTransform}`,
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
                      transform: isHovered ? 'scale(1.3)' : 'scale(1)',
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
                        transform: isHovered ? 'scale(1.3)' : 'scale(1)',
                        boxShadow: isHovered ? '0 0 0 2px rgba(251,191,36,0.45)' : 'none',
                      }}
                    />
                    {cluster.entries.length > 1 && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute w-[13px] h-[13px] rounded-full border border-[#FBBF24]/55"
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
                    style={{ transform: 'translateX(-50%)' }}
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
                      style={{ transform: 'translateX(-50%)' }}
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
                          </div>
                          <div className="text-[11px] font-medium text-[#9FB2C5] tabular-nums">
                            R{selectedRound.roundNumber} · {selectedRound.outcome} ·{' '}
                            {formatTime(selectedRound.timeSec)}
                          </div>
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
            {hoveredEntry && (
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
                    className="absolute left-0 bottom-3 px-2 py-1 rounded bg-[#081A2D]/95 border border-[#8AB8F1]/30 text-[11px] font-medium text-white whitespace-nowrap tabular-nums shadow-xl"
                    style={{ transform: 'translateX(-50%)' }}
                  >
                    R{hoveredEntry.raw.roundNumber} ·{' '}
                    {sniperMap[hoveredEntry.raw.sniperId]?.name || hoveredEntry.raw.sniperId} ·{' '}
                    {hoveredEntry.raw.targetArea || 'Hold'} · {hoveredEntry.raw.outcome}
                    {hoveredCountAtPos > 1 ? ` (+${hoveredCountAtPos - 1})` : ''}
                  </div>
                </div>
              </div>
            )}

            {isAllHolds && hoveredDropperCluster && (() => {
              const r = hoveredDropperCluster.entries[0].raw
              const d = r.heroDrop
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
                      style={{ transform: 'translateX(-50%)' }}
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
            onClick={onToggle3D}
            aria-pressed={!is3D}
            title={is3D ? 'Switch to 2D top-down view' : 'Switch to 3D isometric view'}
            aria-label={is3D ? 'Switch to 2D top-down view' : 'Switch to 3D isometric view'}
            className={`w-8 h-8 rounded-lg border inline-flex items-center justify-center transition-colors cursor-pointer ${
              is3D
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

          {(mapZoom > 1 || !is3D) && (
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
            {utilityType === 'flash' ? (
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
