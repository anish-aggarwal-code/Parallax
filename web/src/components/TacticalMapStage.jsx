import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Cloud,
  Flame,
  Layers,
  Maximize2,
  Minimize2,
  Radar,
  RotateCcw,
  Zap,
} from 'lucide-react'
import valorantAgents from '../data/valorantAgents.json'

const DEPTH_LAYERS = [1, 2, 3, 4, 5, 6, 7, 8]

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
    ux,
    uy,
    nx,
    ny,
    len,
  }
}

function getUtilityMeta(utilityType) {
  if (utilityType === 'flash') {
    return {
      color: '#FBBF24',
      borderClass: 'border-[#FBBF24]/80',
      Icon: Zap,
    }
  }
  if (utilityType === 'recon') {
    return {
      color: '#38BDF8',
      borderClass: 'border-[#38BDF8]/80',
      Icon: Radar,
    }
  }
  if (utilityType === 'molly') {
    return {
      color: '#FB923C',
      borderClass: 'border-[#FB923C]/80',
      Icon: Flame,
    }
  }
  return {
    color: '#6BF0CC',
    borderClass: 'border-[#6BF0CC]/75',
    Icon: Cloud,
  }
}

function renderUtilitySvg(utilityType, cx, cy, showUtility) {
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null
  const opacity = showUtility ? 1 : 0

  if (utilityType === 'flash') {
    // Minimalist corridor-sized flash ring (r=20 in 0-1000 space = 2.0%)
    return (
      <g style={{ opacity, transition: 'opacity 220ms ease-out' }}>
        <circle
          cx={cx}
          cy={cy}
          r="20"
          fill="rgba(251, 191, 36, 0.12)"
          stroke="#FBBF24"
          strokeOpacity="0.8"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
      </g>
    )
  }

  if (utilityType === 'recon') {
    // Thin 1px cyan sonar ring (r=24 in 0-1000 space) with faint inner ring (r=12)
    return (
      <g style={{ opacity, transition: 'opacity 220ms ease-out' }}>
        <circle
          cx={cx}
          cy={cy}
          r="24"
          fill="rgba(56, 189, 248, 0.08)"
          stroke="#38BDF8"
          strokeOpacity="0.85"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
        <circle
          cx={cx}
          cy={cy}
          r="12"
          fill="none"
          stroke="#38BDF8"
          strokeOpacity="0.45"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
      </g>
    )
  }

  if (utilityType === 'molly') {
    // Thin 1px dashed warm-orange ring (r=24 in 0-1000 space, low-opacity fill 0.15)
    return (
      <g style={{ opacity, transition: 'opacity 220ms ease-out' }}>
        <circle
          cx={cx}
          cy={cy}
          r="24"
          fill="rgba(251, 146, 60, 0.15)"
          stroke="#FB923C"
          strokeOpacity="0.88"
          strokeWidth="1"
          strokeDasharray="3 2.5"
          vectorEffect="non-scaling-stroke"
        />
      </g>
    )
  }

  // Smoke: realistic choke-sized circle (r=30 in 0-1000 space = 3.0%), crisp 1px mint-teal ring + soft fill
  return (
    <g style={{ opacity, transition: 'opacity 220ms ease-out' }}>
      <circle cx={cx} cy={cy} r="30" fill="url(#parallax-smoke-fill)" />
      <circle
        cx={cx}
        cy={cy}
        r="30"
        fill="none"
        stroke="#6BF0CC"
        strokeOpacity="0.75"
        strokeWidth="1"
        vectorEffect="non-scaling-stroke"
      />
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
  is3D = true,
  onToggle3D,
  onResetView,
  onSelectRound,
  onResetFilters,
  hasZeroMatches = false,
}) {
  const stageRef = useRef(null)
  const [pinHovered, setPinHovered] = useState(false)
  const [repeekHovered, setRepeekHovered] = useState(false)
  const [hoveredRoundKey, setHoveredRoundKey] = useState(null)
  const [hoveredClusterKey, setHoveredClusterKey] = useState(null)
  const [isFullscreen, setIsFullscreen] = useState(false)

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(document.fullscreenElement === stageRef.current)
    }
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [])

  const selectedKey = getRoundKey(selectedRound)

  // Always-on macro tendency layer: all non-selected rounds with valid positions
  const nonSelectedRounds = useMemo(() => {
    return filteredRounds.filter((round) => {
      if (getRoundKey(round) === selectedKey) return false
      return (
        Number.isFinite(round?.position?.x) &&
        Number.isFinite(round?.position?.y)
      )
    })
  }, [filteredRounds, selectedKey])

  // Group non-selected rounds by exact rounded (x,y) coordinates so clicking stacked holds cycles smoothly
  const inactiveClusters = useMemo(() => {
    const groups = new Map()
    nonSelectedRounds.forEach((round) => {
      const key = `${round.position.x.toFixed(2)}_${round.position.y.toFixed(2)}`
      const list = groups.get(key) || []
      list.push(round)
      groups.set(key, list)
    })
    return [...groups.entries()].map(([key, rounds]) => ({
      key,
      x: rounds[0].position.x,
      y: rounds[0].position.y,
      rounds,
    }))
  }, [nonSelectedRounds])

  const hoveredRound = useMemo(() => {
    if (!hoveredRoundKey) return null
    return nonSelectedRounds.find((r) => getRoundKey(r) === hoveredRoundKey) || null
  }, [nonSelectedRounds, hoveredRoundKey])

  const hoveredRoundCountAtPos = useMemo(() => {
    if (!hoveredRound) return 0
    const hk = `${hoveredRound.position.x.toFixed(2)}_${hoveredRound.position.y.toFixed(2)}`
    return inactiveClusters.find((c) => c.key === hk)?.rounds.length || 1
  }, [hoveredRound, inactiveClusters])

  const selectedSniper = selectedRound ? sniperMap[selectedRound.sniperId] : null
  const agentPortrait =
    selectedSniper && valorantAgents[selectedSniper.agent]
      ? valorantAgents[selectedSniper.agent]
      : null

  const counterPlay = selectedRound?.counterPlay || null
  const utilityType = normalizeUtilityType(counterPlay?.utilityType)
  const utilityMeta = getUtilityMeta(utilityType)
  const UtilityIcon = utilityMeta.Icon
  const showUtility =
    Boolean(counterPlay?.utilityPos) &&
    Number.isFinite(utilityTimeSec) &&
    timelineTime >= utilityTimeSec

  const hasSmokeCutoff =
    utilityType === 'smoke' &&
    showUtility &&
    Boolean(counterPlay?.utilityPos) &&
    Boolean(selectedRound?.position) &&
    Boolean(selectedRound?.sightlineEnd)

  const repeekActiveStart = Math.max(0, (Number.isFinite(contactTimeSec) ? contactTimeSec : 12) - 2)
  const isRepeekActive = Boolean(counterPlay?.repeekPos) && timelineTime >= repeekActiveStart

  const hasSightline = useMemo(() => {
    const p = selectedRound?.position
    const s = selectedRound?.sightlineEnd
    if (!p || !s) return false
    return Math.hypot(s.x - p.x, s.y - p.y) > 0.5
  }, [selectedRound])

  const handleFullscreenOrReset = async () => {
    if (typeof onResetView === 'function' && !is3D) {
      onResetView()
    }
    const el = stageRef.current
    if (!el) return
    try {
      if (document.fullscreenElement === el) {
        await document.exitFullscreen()
        setIsFullscreen(false)
      } else if (typeof el.requestFullscreen === 'function') {
        await el.requestFullscreen()
        setIsFullscreen(true)
      } else if (typeof onResetView === 'function') {
        onResetView()
      }
    } catch {
      if (typeof onResetView === 'function') onResetView()
    }
  }

  const slabTransform = is3D
    ? 'rotateX(54deg) rotateZ(-45deg) scale(1)'
    : 'rotateX(0deg) rotateZ(0deg) scale(0.82)'

  const billboardTransform = is3D
    ? 'rotateZ(45deg) rotateX(-54deg)'
    : 'rotateZ(0deg) rotateX(0deg)'

  const siteLabels = Array.isArray(mapMeta?.siteLabels) ? mapMeta.siteLabels : []
  const mapImage = mapMeta?.image || '/assets/maps/pearl.png'

  // Slight screen-space offset so site labels never collide with the active sniper pin or crosshair
  const getSiteLabelOffset = (site) => {
    let dx = 0
    let dy = is3D ? -14 : -10
    const pin = selectedRound?.position
    const repeek = counterPlay?.repeekPos

    if (pin && Number.isFinite(pin.x) && Number.isFinite(pin.y)) {
      const distPin = Math.hypot(site.x - pin.x, site.y - pin.y)
      if (distPin < 15) {
        dx += site.x >= pin.x ? 22 : -22
        dy -= 12
      }
    }

    if (repeek && Number.isFinite(repeek.x) && Number.isFinite(repeek.y)) {
      const distRepeek = Math.hypot(site.x - repeek.x, site.y - repeek.y)
      if (distRepeek < 7) {
        dy -= is3D ? 16 : 14
      }
    }

    return { dx, dy }
  }

  return (
    <div
      ref={stageRef}
      className="relative w-full min-h-[420px] sm:min-h-[480px] lg:min-h-[540px] flex items-center justify-center select-none overflow-visible"
      style={{ perspective: '1200px' }}
    >
      {/* Subtle underwater floor glow beneath the 3D slab */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute w-[80%] h-[48%] rounded-full blur-3xl transition-opacity duration-500"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(20, 128, 178, 0.26) 0%, rgba(2, 16, 34, 0) 72%)',
          transform: is3D ? 'translateY(38px)' : 'translateY(0)',
          opacity: is3D ? 0.92 : 0.45,
        }}
      />

      {/* CSS 3D Isometric / 2D Flat Map Slab (~35% larger for commanding Pearl & Ascent framing) */}
      <div
        className="relative w-[min(360px,82vw)] sm:w-[min(500px,62vh)] lg:w-[min(580px,72vh,46vw)] aspect-square"
        style={{
          transformStyle: 'preserve-3d',
          transform: slabTransform,
          transition: 'transform 500ms ease',
        }}
      >
        {/* Ambient Ground Drop Shadow */}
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

        {/* 8 Extruded 3D Slab Depth Layers */}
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

        {/* Primary Top Minimap Surface Layer (clean blueprint contrast so overlays pop) */}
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

        {/* High-Resolution Coplanar Floor Telemetry SVG (0-1000 space, geometricPrecision, zero arrowheads) */}
        <svg
          viewBox="0 0 1000 1000"
          shapeRendering="geometricPrecision"
          className="pointer-events-none absolute inset-0 w-full h-full overflow-visible"
          style={{ transform: 'translateZ(1.5px)' }}
          aria-hidden="true"
        >
          <defs>
            <radialGradient id="parallax-smoke-fill" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#6BF0CC" stopOpacity="0.22" />
              <stop offset="70%" stopColor="#6BF0CC" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#6BF0CC" stopOpacity="0.08" />
            </radialGradient>

            {/* Per-round 11° cone gradients fading strictly from sniper origin (1 -> 0.06, multiplied by g opacity 0.34 / 0.70) */}
            {nonSelectedRounds.map((round, idx) => {
              const pos = round.position
              const end = round.sightlineEnd
              if (!end || !Number.isFinite(end.x) || !Number.isFinite(end.y)) return null
              const isKill = String(round.outcome || '').toLowerCase() === 'kill'
              const color = isKill ? '#FF6B6B' : '#38BDF8'
              return (
                <linearGradient
                  key={`grad-${getRoundKey(round)}`}
                  id={`parallax-cone-grad-${idx}`}
                  gradientUnits="userSpaceOnUse"
                  x1={pos.x * 10}
                  y1={pos.y * 10}
                  x2={end.x * 10}
                  y2={end.y * 10}
                >
                  <stop offset="0%" stopColor={color} stopOpacity="1" />
                  <stop offset="100%" stopColor={color} stopOpacity="0.06" />
                </linearGradient>
              )
            })}

            {/* Active 8° Scope Cone & Tapered Laser Core gradients */}
            {hasSightline && selectedRound?.position && selectedRound?.sightlineEnd && (() => {
              const sx1 = selectedRound.position.x * 10
              const sy1 = selectedRound.position.y * 10
              const tx = hasSmokeCutoff
                ? counterPlay.utilityPos.x * 10
                : selectedRound.sightlineEnd.x * 10
              const ty = hasSmokeCutoff
                ? counterPlay.utilityPos.y * 10
                : selectedRound.sightlineEnd.y * 10
              return (
                <>
                  <linearGradient
                    id="parallax-active-cone-grad"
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
                    id="parallax-active-laser-grad"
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

          {/* All Side Holds Tendency Layer: tapered 11° FOV wedges + hairline 0.8 center axes */}
          {nonSelectedRounds.map((round, idx) => {
            const key = getRoundKey(round)
            const pos = round.position
            const end = round.sightlineEnd
            if (!end || !Number.isFinite(end.x) || !Number.isFinite(end.y)) return null

            const x1 = pos.x * 10
            const y1 = pos.y * 10
            const x2 = end.x * 10
            const y2 = end.y * 10
            const cone = computeVisionCone(x1, y1, x2, y2, 11)
            if (!cone) return null

            const isKill = String(round.outcome || '').toLowerCase() === 'kill'
            const color = isKill ? '#FF6B6B' : '#38BDF8'
            const clusterKey = `${pos.x.toFixed(2)}_${pos.y.toFixed(2)}`
            const isHovered = hoveredRoundKey === key || hoveredClusterKey === clusterKey

            return (
              <g key={key}>
                {/* 11° FOV wedge (0.34 -> 0.02 at rest; brightens to 0.70 on hover) */}
                <polygon
                  points={cone.points}
                  fill={`url(#parallax-cone-grad-${idx})`}
                  className="pointer-events-auto cursor-pointer"
                  style={{
                    opacity: isHovered ? 0.7 : 0.34,
                    transition: 'opacity 160ms ease-out',
                  }}
                  onClick={() => onSelectRound?.(round)}
                  onMouseEnter={() => {
                    setHoveredRoundKey(key)
                    setHoveredClusterKey(null)
                  }}
                  onMouseLeave={() => {
                    setHoveredRoundKey((prev) => (prev === key ? null : prev))
                  }}
                />
                {/* Hairline center sight axis */}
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
                    opacity: isHovered ? 0.85 : 0.45,
                    transition: 'opacity 160ms ease-out',
                  }}
                />
                {/* Extra invisible hit line so even very thin short wedges select effortlessly */}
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
                  onClick={() => onSelectRound?.(round)}
                  onMouseEnter={() => {
                    setHoveredRoundKey(key)
                    setHoveredClusterKey(null)
                  }}
                  onMouseLeave={() => {
                    setHoveredRoundKey((prev) => (prev === key ? null : prev))
                  }}
                />
              </g>
            )
          })}

          {/* Broadcast-Grade Active Round 8° Scope Cone + Tapered Laser Core (clean mint stop-tick on smoke) */}
          {hasSightline && selectedRound?.position && selectedRound?.sightlineEnd && (() => {
            const x1 = selectedRound.position.x * 10
            const y1 = selectedRound.position.y * 10
            const endX = selectedRound.sightlineEnd.x * 10
            const endY = selectedRound.sightlineEnd.y * 10

            if (hasSmokeCutoff) {
              const sx = counterPlay.utilityPos.x * 10
              const sy = counterPlay.utilityPos.y * 10
              const activeCone = computeVisionCone(x1, y1, sx, sy, 8)
              const hasSeg2 = Math.hypot(endX - sx, endY - sy) > 2

              return (
                <>
                  {/* Whisper-faint post-smoke ghost line (0.14 opacity) */}
                  {hasSeg2 && (
                    <line
                      x1={sx}
                      y1={sy}
                      x2={endX}
                      y2={endY}
                      stroke="#FF6B6B"
                      strokeWidth="1"
                      strokeDasharray="3 3"
                      strokeLinecap="round"
                      opacity="0.14"
                      vectorEffect="non-scaling-stroke"
                    />
                  )}

                  {/* Active 8° scope cone & laser terminated cleanly at smoke */}
                  {activeCone && (
                    <>
                      <polygon
                        points={activeCone.points}
                        fill="url(#parallax-active-cone-grad)"
                      />
                      <line
                        x1={x1}
                        y1={y1}
                        x2={sx}
                        y2={sy}
                        stroke="url(#parallax-active-laser-grad)"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                        vectorEffect="non-scaling-stroke"
                      />
                      {/* Crisp perpendicular mint stop-tick at smoke cut-off */}
                      <line
                        x1={sx - activeCone.nx * 22}
                        y1={sy - activeCone.ny * 22}
                        x2={sx + activeCone.nx * 22}
                        y2={sy + activeCone.ny * 22}
                        stroke="#6BF0CC"
                        strokeWidth="1.75"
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
                  fill="url(#parallax-active-cone-grad)"
                />
                <line
                  x1={x1}
                  y1={y1}
                  x2={endX}
                  y2={endY}
                  stroke="url(#parallax-active-laser-grad)"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              </>
            )
          })()}

          {/* Choke-sized utility region drawn strictly inside 0-1000 SVG space */}
          {counterPlay?.utilityPos &&
            renderUtilitySvg(
              utilityType,
              counterPlay.utilityPos.x * 10,
              counterPlay.utilityPos.y * 10,
              showUtility,
            )}
        </svg>

        {/* 3D Counter-Utility Presentation: volumetric smoke dome or elevated 18px icon badge on 12px stem */}
        {counterPlay?.utilityPos && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute z-20 w-0 h-0"
            style={{
              left: `${counterPlay.utilityPos.x}%`,
              top: `${counterPlay.utilityPos.y}%`,
              transform: 'translateZ(1.5px)',
              transformStyle: 'preserve-3d',
            }}
          >
            {utilityType === 'smoke' ? (
              <div
                className="absolute left-0 bottom-0 w-7 h-7 rounded-full"
                style={{
                  transform: `translate(-50%, ${is3D ? '0%' : '50%'}) ${billboardTransform}`,
                  transformOrigin: is3D ? 'center bottom' : 'center center',
                  background:
                    'radial-gradient(circle at 35% 30%, rgba(167, 243, 208, 0.55), rgba(45, 212, 191, 0.28) 55%, rgba(15, 118, 110, 0.14) 100%)',
                  border: '1.25px solid rgba(107, 240, 204, 0.8)',
                  boxShadow:
                    'inset 0 2px 6px rgba(167, 243, 208, 0.35), inset 0 -3px 8px rgba(15, 118, 110, 0.28), 0 4px 12px rgba(2, 10, 20, 0.42)',
                  opacity: showUtility ? 1 : 0,
                  transition: 'opacity 240ms ease-out, transform 500ms ease',
                }}
              />
            ) : (
              <div
                className="absolute left-0 bottom-0 flex flex-col items-center"
                style={{
                  transform: `translate(-50%, ${is3D ? '0%' : '50%'}) ${billboardTransform}`,
                  transformOrigin: is3D ? 'center bottom' : 'center center',
                  opacity: showUtility ? 1 : 0,
                  transition: 'opacity 220ms ease-out, transform 500ms ease',
                }}
              >
                <div
                  className={`w-[18px] h-[18px] rounded-full bg-[#06182c]/90 backdrop-blur-sm border ${utilityMeta.borderClass} flex items-center justify-center shadow-[0_2px_6px_rgba(2,10,20,0.75)]`}
                >
                  <UtilityIcon
                    className="w-2.5 h-2.5"
                    style={{ color: utilityMeta.color }}
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                </div>
                <span
                  aria-hidden="true"
                  className={`w-px transition-all duration-500 ${is3D ? 'h-3' : 'h-0 opacity-0'}`}
                  style={{
                    background: `linear-gradient(to bottom, ${utilityMeta.color}CC, ${utilityMeta.color}33)`,
                  }}
                />
              </div>
            )}
          </div>
        )}

        {/* Contact / Re-peek Reticle: 3px floor anchor dot + upright billboarded 16px hairline crosshair + hover tooltip */}
        {counterPlay?.repeekPos && (() => {
          const contactLabelSec = Number.isFinite(selectedRound?.timeSec)
            ? selectedRound.timeSec
            : contactTimeSec
          return (
            <div
              className="absolute z-20 w-0 h-0"
              style={{
                left: `${counterPlay.repeekPos.x}%`,
                top: `${counterPlay.repeekPos.y}%`,
                transform: 'translateZ(1.5px)',
                transformStyle: 'preserve-3d',
              }}
            >
              {/* Exact 3px floor anchor dot */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute left-0 top-0 w-[3px] h-[3px] rounded-full bg-[#FF6B6B]"
                style={{
                  transform: 'translate(-50%, -50%)',
                  opacity: isRepeekActive ? 1 : 0.45,
                  transition: 'opacity 220ms ease-out',
                }}
              />

              {/* Crisp upright billboarded 16x16 hairline crosshair + hover target */}
              <div
                onMouseEnter={() => setRepeekHovered(true)}
                onMouseLeave={() => setRepeekHovered(false)}
                aria-label={`Contact / Re-peek at ${contactLabelSec} seconds`}
                className="pointer-events-auto absolute left-0 top-0 w-5 h-5 flex items-center justify-center cursor-default"
                style={{
                  transform: `translate(-50%, -50%) ${billboardTransform}`,
                  transition: 'transform 500ms ease',
                }}
              >
                <svg
                  viewBox="0 0 16 16"
                  className="w-4 h-4 overflow-visible"
                  style={{
                    opacity: repeekHovered || isRepeekActive ? 1 : 0.4,
                    transition: 'opacity 220ms ease-out',
                  }}
                >
                  <circle
                    cx="8"
                    cy="8"
                    r="4.2"
                    fill="none"
                    stroke="#FF6B6B"
                    strokeWidth="1.25"
                  />
                  <line x1="8" y1="0.75" x2="8" y2="3.5" stroke="#FF6B6B" strokeWidth="1.25" strokeLinecap="round" />
                  <line x1="8" y1="12.5" x2="8" y2="15.25" stroke="#FF6B6B" strokeWidth="1.25" strokeLinecap="round" />
                  <line x1="0.75" y1="8" x2="3.5" y2="8" stroke="#FF6B6B" strokeWidth="1.25" strokeLinecap="round" />
                  <line x1="12.5" y1="8" x2="15.25" y2="8" stroke="#FF6B6B" strokeWidth="1.25" strokeLinecap="round" />
                </svg>

                {repeekHovered && (
                  <div
                    role="tooltip"
                    className="pointer-events-none absolute bottom-6 left-1/2 -translate-x-1/2 px-2 py-1 rounded bg-[#081A2D]/95 border border-[#FF6B6B]/35 text-[11px] font-mono text-white whitespace-nowrap shadow-xl tabular-nums z-40"
                  >
                    Contact / Re-peek · {contactLabelSec}s
                  </div>
                )}
              </div>
            </div>
          )
        })()}

        {/* High-Contrast 6px Ground Nodes (#06101B 1.5px stroke) for All Non-Selected Filtered Operator Rounds */}
        {inactiveClusters.map((cluster) => {
          const nextRound = cluster.rounds[0]
          const nextKey = getRoundKey(nextRound)
          const hasKill = cluster.rounds.some(
            (r) => String(r.outcome || '').toLowerCase() === 'kill',
          )
          const dotColor = hasKill ? '#FF6B6B' : '#38BDF8'
          const isHovered =
            hoveredClusterKey === cluster.key ||
            cluster.rounds.some((r) => getRoundKey(r) === hoveredRoundKey)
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
              className="absolute z-20 w-4 h-4 rounded-full flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-[#6BF0CC]"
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
              {cluster.rounds.length > 1 && (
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

        {/* Shared Upright Tooltip for Hovered Ghost Marker or Peek Ray */}
        {hoveredRound && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute z-40 w-0 h-0"
            style={{
              left: `${hoveredRound.position.x}%`,
              top: `${hoveredRound.position.y}%`,
              transform: 'translateZ(2px)',
              transformStyle: 'preserve-3d',
            }}
          >
            <div
              className="absolute left-0 bottom-3 px-2 py-1 rounded bg-[#081A2D]/95 border border-[#8AB8F1]/30 text-[11px] font-mono text-white whitespace-nowrap shadow-xl"
              style={{
                transform: `translate(-50%, 0) ${billboardTransform}`,
                transformOrigin: 'center bottom',
                transition: 'transform 500ms ease',
              }}
            >
              R{hoveredRound.roundNumber} · {sniperMap[hoveredRound.sniperId]?.name || hoveredRound.sniperId} ·{' '}
              {hoveredRound.targetArea || 'Hold'} · {hoveredRound.outcome}
              {hoveredRoundCountAtPos > 1 ? ` (+${hoveredRoundCountAtPos - 1})` : ''}
            </div>
          </div>
        )}

        {/* Upright Billboarded Site Callout Badges (frosted-navy pills so labels never clash with map walls) */}
        {siteLabels.map((site) => {
          const { dx, dy } = getSiteLabelOffset(site)
          return (
            <div
              key={site.label}
              aria-hidden="true"
              className="pointer-events-none absolute z-20 bg-[#071320]/80 backdrop-blur-sm border border-white/15 px-1.5 py-0.5 rounded text-[10px] font-semibold tracking-wider uppercase text-slate-200 shadow-sm whitespace-nowrap leading-none"
              style={{
                left: `${site.x}%`,
                top: `${site.y}%`,
                transform: `translate(-50%, -50%) translateZ(10px) ${billboardTransform} translate(${dx}px, ${dy}px)`,
                transition: 'transform 500ms ease',
              }}
            >
              {site.label}
            </div>
          )
        })}

        {/* Active Selected Round Precision Ground Anchor + Hairline Tether + 28px Portrait Pin */}
        {selectedRound?.position && (
          <div
            className="absolute z-30 w-0 h-0"
            style={{
              left: `${selectedRound.position.x}%`,
              top: `${selectedRound.position.y}%`,
              transform: 'translateZ(1.5px)',
              transformStyle: 'preserve-3d',
            }}
            onMouseEnter={() => setPinHovered(true)}
            onMouseLeave={() => setPinHovered(false)}
          >
            {/* Exact 8px outer halo ring (1px stroke) centered strictly on (x, y) */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-0 top-0 w-2 h-2 rounded-full border border-[#6BF0CC]/70"
              style={{ transform: 'translate(-50%, -50%)' }}
            />

            {/* Exact 4px pinpoint ground anchor dot (#6BF0CC) centered strictly on (x, y) */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-0 top-0 w-1 h-1 rounded-full bg-[#6BF0CC]"
              style={{ transform: 'translate(-50%, -50%)' }}
            />

            {/* Counter-Rotated Upright Hairline Tether + Compact 28x28 Circular Agent Portrait */}
            <div
              className="pointer-events-auto absolute left-0 bottom-0 flex flex-col items-center"
              style={{
                transform: `translate(-50%, 0) ${billboardTransform}`,
                transformOrigin: 'center bottom',
                transition: 'transform 500ms ease',
              }}
            >
              {/* Hover Tooltip */}
              {pinHovered && (
                <div
                  role="tooltip"
                  className="mb-1.5 px-2.5 py-1.5 rounded-lg bg-[#07182B]/95 border border-[#8AB8F1]/30 shadow-2xl text-left whitespace-nowrap"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                    <span>{selectedSniper?.name || selectedRound.sniperId}</span>
                    <span className="font-normal text-[#8AB8F1]">
                      {selectedSniper?.agent || 'Operator'}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-[#9FB2C5] tabular-nums">
                    R{selectedRound.roundNumber} · {selectedRound.outcome} ·{' '}
                    {formatTime(selectedRound.timeSec)}
                  </div>
                </div>
              )}

              {/* Compact 28x28 Circular Portrait with 1.5px Ring */}
              <div
                className={`w-7 h-7 rounded-full overflow-hidden bg-[#0B1F33] border-[1.5px] shadow-[0_4px_10px_rgba(2,10,20,0.78)] ${
                  selectedRound.outcome === 'kill' ? 'border-[#6BF0CC]' : 'border-[#FF6B6B]'
                }`}
              >
                {agentPortrait ? (
                  <img
                    src={agentPortrait}
                    alt={`${selectedSniper?.name || 'Sniper'} (${selectedSniper?.agent || ''})`}
                    className="w-full h-full object-cover object-top scale-110"
                    draggable={false}
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-[10px] font-bold text-white">
                    {(selectedSniper?.name || 'OP').slice(0, 2).toUpperCase()}
                  </div>
                )}
              </div>

              {/* Hairline 1px Vertical Tether Rising from Exact Pinpoint */}
              <span
                aria-hidden="true"
                className={`w-px bg-gradient-to-b from-[#FF6B6B]/85 to-[#6BF0CC]/90 transition-all duration-500 ${
                  is3D ? 'h-8' : 'h-2.5'
                }`}
              />
            </div>
          </div>
        )}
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
              className="px-4 py-1.5 rounded-lg bg-[#6BF0CC] hover:bg-[#82F5D6] text-[#051B28] text-xs font-bold transition-colors cursor-pointer"
            >
              Reset Filters
            </button>
          </div>
        </div>
      )}

      {/* Bottom-Left Stage Controls + Minimal Horizontal Micro-Legend */}
      <div className="absolute bottom-2 left-2 right-2 z-30 flex flex-wrap items-center gap-2 pointer-events-none">
        <div className="flex items-center gap-2 pointer-events-auto">
          <button
            type="button"
            onClick={onToggle3D}
            aria-pressed={!is3D}
            title={is3D ? 'Switch to 2D top-down view' : 'Switch to 3D isometric view'}
            aria-label={is3D ? 'Switch to 2D top-down view' : 'Switch to 3D isometric view'}
            className={`w-9 h-9 rounded-lg border inline-flex items-center justify-center transition-colors cursor-pointer ${
              is3D
                ? 'bg-[#091C2E]/85 border-cyan-500/20 text-[#D3E4F8] hover:text-[#6BF0CC] hover:border-[#6BF0CC]/45'
                : 'bg-[#103656]/90 border-[#6BF0CC]/55 text-[#6BF0CC]'
            }`}
          >
            <Layers className="w-4 h-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={handleFullscreenOrReset}
            title={isFullscreen ? 'Exit fullscreen' : 'Toggle fullscreen / reset 3D view'}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Toggle fullscreen or reset view'}
            className="w-9 h-9 rounded-lg bg-[#091C2E]/85 border border-cyan-500/20 text-[#D3E4F8] hover:text-[#6BF0CC] hover:border-[#6BF0CC]/45 inline-flex items-center justify-center transition-colors cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize2 className="w-4 h-4" aria-hidden="true" />
            ) : !is3D ? (
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Maximize2 className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Single Minimal Micro-Legend Pill */}
        <div
          aria-label="Map overlay legend"
          className="pointer-events-auto inline-flex flex-wrap items-center gap-x-3.5 gap-y-1 px-3 py-1.5 rounded-lg bg-[#06182c]/82 backdrop-blur-md border border-cyan-500/15 text-[11px] text-[#9FB2C5] leading-none"
        >
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <svg viewBox="0 0 18 10" className="w-4 h-2.5 shrink-0" aria-hidden="true">
              <defs>
                <linearGradient id="legend-active-cone" x1="0%" y1="50%" x2="100%" y2="50%">
                  <stop offset="0%" stopColor="#FF6B6B" stopOpacity="0.6" />
                  <stop offset="100%" stopColor="#FF6B6B" stopOpacity="0.06" />
                </linearGradient>
              </defs>
              <polygon points="1,5 17,1.4 17,8.6" fill="url(#legend-active-cone)" />
              <line x1="1" y1="5" x2="16.5" y2="5" stroke="#FF6B6B" strokeWidth="1.25" strokeLinecap="round" />
            </svg>
            <span>Active Op cone</span>
          </span>

          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <svg viewBox="0 0 18 10" className="w-4 h-2.5 shrink-0" aria-hidden="true">
              <defs>
                <linearGradient id="legend-hold-cone" x1="0%" y1="50%" x2="100%" y2="50%">
                  <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.55" />
                  <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.05" />
                </linearGradient>
              </defs>
              <polygon points="3.5,5 17,1 17,9" fill="url(#legend-hold-cone)" />
              <circle cx="3.5" cy="5" r="2.4" fill="#FF6B6B" stroke="#06101B" strokeWidth="1" />
            </svg>
            <span>All side holds</span>
          </span>

          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <UtilityIcon
              className="w-3 h-3 shrink-0"
              style={{ color: utilityMeta.color }}
              strokeWidth={1.9}
              aria-hidden="true"
            />
            <span>Counter utility</span>
          </span>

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
        </div>
      </div>
    </div>
  )
}
