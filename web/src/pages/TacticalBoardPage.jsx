import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Copy,
  Crosshair,
  FileText,
  Flame,
  ImageDown,
  Pause,
  Play,
  Radar,
  Share,
  Shield,
  SkipForward,
  SlidersHorizontal,
  Swords,
  Upload,
  Zap,
} from 'lucide-react'
import FileGuideModal from '../components/FileGuideModal'
import TacticalMapStage from '../components/TacticalMapStage'
import valorantAgents from '../data/valorantAgents.json'
import valorantMaps from '../data/valorantMaps.json'
import valorantWeapons from '../data/valorantWeapons.json'
import {
  copyMarkdownBrief,
  downloadMarkdownBrief,
  downloadPngBrief,
} from '../utils/exportBrief'
import {
  getActiveCounterPlay,
  getHeroDropRounds,
  getMacroTendencySummary,
  getPage3Kpis,
  getRoundTimelineEvents,
} from '../utils/matchAnalytics'

const SPEEDS = [0.5, 1, 2]
const DEFAULT_SPEED_INDEX = 1 // 1x default

function norm(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function getRoundKey(round) {
  if (!round) return ''
  return `${round.map}-${round.side}-${round.roundNumber}-${round.sniperId}`
}

function formatClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const whole = Math.floor(sec)
  const mins = Math.floor(whole / 60)
  const rem = whole % 60
  return `${mins}:${String(rem).padStart(2, '0')}`
}

function formatPhaseLabel(phase) {
  const p = norm(phase)
  if (p === 'opening') return 'Opening'
  if (p === 'mid' || p === 'mid-round') return 'Mid'
  if (p === 'post-plant') return 'Post-Plant'
  return phase || 'All'
}

function resolveInitialSide(matchData, initialMap) {
  const rounds = Array.isArray(matchData?.rounds) ? matchData.rounds : []
  const mapRounds = rounds.filter((r) => norm(r?.map) === norm(initialMap))
  if (mapRounds.some((r) => norm(r?.side) === 'attack')) return 'attack'
  if (mapRounds.some((r) => norm(r?.side) === 'defense')) return 'defense'
  return 'attack'
}

function renderUtilityIcon(utilityType) {
  const t = norm(utilityType)
  if (t === 'flash') {
    return <Zap className="w-5 h-5 text-[#FF9B38] shrink-0 mt-0.5" aria-hidden="true" />
  }
  if (t === 'molly') {
    return <Flame className="w-5 h-5 text-[#FF9B38] shrink-0 mt-0.5" aria-hidden="true" />
  }
  if (t === 'recon') {
    return <Radar className="w-5 h-5 text-[#38BDF8] shrink-0 mt-0.5" aria-hidden="true" />
  }
  return <Cloud className="w-5 h-5 text-[#6BF0CC] shrink-0 mt-0.5" aria-hidden="true" />
}

function resolveCounterPlayDisplay(counterPlay) {
  if (!counterPlay) {
    return {
      utilityType: 'smoke',
      strategyType: 'utility_deny',
      callout: 'No counter-play callout recorded for this filter.',
    }
  }
  if (typeof counterPlay.callout === 'string' && counterPlay.callout.trim()) {
    return {
      utilityType: counterPlay.utilityType || 'smoke',
      strategyType: norm(counterPlay.strategyType) || 'utility_deny',
      callout: counterPlay.callout.trim(),
    }
  }
  if (typeof counterPlay === 'object') {
    const entries = Object.values(counterPlay).filter(
      (entry) => entry && Array.isArray(entry.utilityCounters) && entry.utilityCounters.length > 0,
    )
    if (entries.length > 0) {
      const first = entries[0].utilityCounters[0]
      return {
        utilityType: norm(first.type),
        strategyType: 'utility_deny',
        callout: `${first.type} ${first.target} at ${first.timing}.`,
      }
    }
  }
  return {
    utilityType: 'smoke',
    strategyType: 'utility_deny',
    callout: 'No counter-play callout recorded for this filter.',
  }
}

export default function TacticalBoardPage({ payload, onReturnToImport, onTrySample }) {
  const matchData = payload?.data
  const availableMaps = useMemo(() => {
    const metaMaps = Array.isArray(matchData?.meta?.maps) ? matchData.meta.maps : []
    if (metaMaps.length > 0) return metaMaps
    const roundMaps = (Array.isArray(matchData?.rounds) ? matchData.rounds : [])
      .map((r) => r?.map)
      .filter((m) => typeof m === 'string' && m.trim())
    return [...new Set(roundMaps)]
  }, [matchData])

  const defaultMap = availableMaps[0] || 'Pearl'
  const defaultSide = useMemo(
    () => resolveInitialSide(matchData, defaultMap),
    [matchData, defaultMap],
  )

  const [selectedMap, setSelectedMap] = useState(defaultMap)
  const [selectedSide, setSelectedSide] = useState(defaultSide)
  const [selectedSniperId, setSelectedSniperId] = useState('ALL')
  const [selectedPhase, setSelectedPhase] = useState('ALL')
  const [selectedEconomy, setSelectedEconomy] = useState('ALL')
  const [selectedRoundKey, setSelectedRoundKey] = useState(null)
  const [mapViewMode, setMapViewMode] = useState('replay') // 'all' | 'replay'
  const [is3D, setIs3D] = useState(true)

  const [filtersOpen, setFiltersOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [copiedMd, setCopiedMd] = useState(false)
  const [exportError, setExportError] = useState(null)
  const [exportBusy, setExportBusy] = useState(false)

  // Timeline playback state (keyed by active round so round switches start cleanly at utilityTimeSec)
  const [isPlaying, setIsPlaying] = useState(false)
  const [speedIndex, setSpeedIndex] = useState(DEFAULT_SPEED_INDEX)
  const [timelineState, setTimelineState] = useState({ roundKey: null, time: 0 })

  const filtersRef = useRef(null)
  const exportRef = useRef(null)
  const scrubberRef = useRef(null)
  const draggingRef = useRef(false)
  const copyTimerRef = useRef(null)

  const snipers = useMemo(
    () => (Array.isArray(matchData?.snipers) ? matchData.snipers : []),
    [matchData],
  )

  const sniperMap = useMemo(() => {
    const map = {}
    snipers.forEach((s) => {
      if (s?.playerId) map[s.playerId] = s
    })
    return map
  }, [snipers])

  // Apply Sniper, Phase, and Economy pre-filter before invoking matchAnalytics.js
  // (matchAnalytics.js must remain unmodified and filters internally by map & side)
  const scopedMatchData = useMemo(() => {
    const allRounds = Array.isArray(matchData?.rounds) ? matchData.rounds : []
    const subset = allRounds.filter((round) => {
      if (selectedSniperId !== 'ALL' && round?.sniperId !== selectedSniperId) return false
      if (selectedPhase !== 'ALL' && norm(round?.phase) !== norm(selectedPhase)) return false
      if (selectedEconomy !== 'ALL' && norm(round?.economy) !== norm(selectedEconomy)) return false
      return true
    })
    return { ...matchData, rounds: subset }
  }, [matchData, selectedSniperId, selectedPhase, selectedEconomy])

  const analyticsFilters = useMemo(
    () => ({ map: selectedMap, side: selectedSide }),
    [selectedMap, selectedSide],
  )

  const filteredRounds = useMemo(() => {
    const rounds = Array.isArray(scopedMatchData?.rounds) ? scopedMatchData.rounds : []
    return rounds
      .filter(
        (r) =>
          norm(r?.map) === norm(selectedMap) &&
          (selectedSide === 'ALL' || norm(r?.side) === norm(selectedSide)),
      )
      .sort((a, b) => a.roundNumber - b.roundNumber)
  }, [scopedMatchData, selectedMap, selectedSide])

  const heroDropRounds = useMemo(
    () => getHeroDropRounds(scopedMatchData, analyticsFilters),
    [scopedMatchData, analyticsFilters],
  )

  const kpis = useMemo(
    () => getPage3Kpis(scopedMatchData, analyticsFilters),
    [scopedMatchData, analyticsFilters],
  )

  const macroTendency = useMemo(
    () => getMacroTendencySummary(scopedMatchData, analyticsFilters),
    [scopedMatchData, analyticsFilters],
  )

  // Resolve active selected round cleanly inside filteredRounds
  const selectedRound = useMemo(() => {
    if (filteredRounds.length === 0) return null
    const found = filteredRounds.find((r) => getRoundKey(r) === selectedRoundKey)
    if (found) return found
    return heroDropRounds[0] || filteredRounds[0]
  }, [filteredRounds, heroDropRounds, selectedRoundKey])

  const activeRoundKey = getRoundKey(selectedRound)
  const activeRoundIndex = selectedRound
    ? filteredRounds.findIndex((r) => getRoundKey(r) === activeRoundKey)
    : -1

  const timeline = useMemo(
    () => getRoundTimelineEvents(selectedRound),
    [selectedRound],
  )

  const utilityTimeSec = Number.isFinite(selectedRound?.counterPlay?.utilityTimeSec)
    ? selectedRound.counterPlay.utilityTimeSec
    : null
  const contactTimeSec = Number.isFinite(selectedRound?.timeSec)
    ? selectedRound.timeSec
    : 12

  const defaultStartTime = Number.isFinite(selectedRound?.counterPlay?.utilityTimeSec)
    ? Math.min(timeline.durationSec, Math.max(0, selectedRound.counterPlay.utilityTimeSec))
    : 0
  const currentTime =
    selectedRound && timelineState.roundKey === activeRoundKey
      ? timelineState.time
      : defaultStartTime

  const setCurrentTime = useCallback(
    (nextOrFn) => {
      setTimelineState((prev) => {
        const baseTime = prev.roundKey === activeRoundKey ? prev.time : defaultStartTime
        const rawNext = typeof nextOrFn === 'function' ? nextOrFn(baseTime) : nextOrFn
        const clamped = Math.max(0, Math.min(timeline.durationSec, rawNext))
        return { roundKey: activeRoundKey, time: clamped }
      })
    },
    [activeRoundKey, defaultStartTime, timeline.durationSec],
  )

  // Smooth requestAnimationFrame playback loop
  useEffect(() => {
    if (!isPlaying || !selectedRound) return undefined
    let rafId = 0
    let prevTs = performance.now()
    const speed = SPEEDS[speedIndex]

    const tick = (ts) => {
      const dt = Math.min(0.1, (ts - prevTs) / 1000)
      prevTs = ts
      let reachedEnd = false
      setTimelineState((prev) => {
        const baseTime = prev.roundKey === activeRoundKey ? prev.time : defaultStartTime
        const next = baseTime + dt * speed
        if (next >= timeline.durationSec) {
          reachedEnd = true
          return { roundKey: activeRoundKey, time: timeline.durationSec }
        }
        return { roundKey: activeRoundKey, time: next }
      })
      if (reachedEnd) {
        setIsPlaying(false)
        return
      }
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [isPlaying, speedIndex, selectedRound, activeRoundKey, defaultStartTime, timeline.durationSec])

  // Close popovers on outside click / Escape
  useEffect(() => {
    const onDocClick = (e) => {
      if (filtersOpen && filtersRef.current && !filtersRef.current.contains(e.target)) {
        setFiltersOpen(false)
      }
      if (exportOpen && exportRef.current && !exportRef.current.contains(e.target)) {
        setExportOpen(false)
      }
    }
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setFiltersOpen(false)
        setExportOpen(false)
      }
    }
    document.addEventListener('click', onDocClick)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('click', onDocClick)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [filtersOpen, exportOpen])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  const activeCounterPlay = useMemo(
    () => getActiveCounterPlay(scopedMatchData, analyticsFilters, selectedRound),
    [scopedMatchData, analyticsFilters, selectedRound],
  )
  const counterPlayDisplay = useMemo(
    () => resolveCounterPlayDisplay(activeCounterPlay),
    [activeCounterPlay],
  )

  const mapMeta = valorantMaps[selectedMap] || valorantMaps.Pearl
  const hasZeroMatches = filteredRounds.length === 0

  const kpiBuyRate =
    hasZeroMatches || kpis.totalSideRounds === 0 ? '—' : `${kpis.buyRatePct}%`
  const kpiBuyRateSub =
    kpis.totalSideRounds === 0 ? '—' : `${kpis.totalOpRounds}/${kpis.totalSideRounds} rds`

  const kpiDuelWin = kpis.duelsFought === 0 ? '—' : `${kpis.duelWinPct}%`
  const kpiDuelWinSub =
    kpis.duelsFought === 0 ? '—' : `${kpis.duelWins}/${kpis.duelsFought} duels`

  const kpiAvgKills = kpis.totalOpRounds === 0 ? '—' : `${kpis.avgKills}`
  const kpiAvgKillsSub =
    kpis.totalOpRounds === 0 ? '—' : `${kpis.totalKills}k / ${kpis.totalOpRounds} rds`

  const kpiOpDeathLoss = kpis.opDeaths === 0 ? '—' : `${kpis.opDeathLossPct}%`
  const kpiOpDeathLossSub =
    kpis.opDeaths === 0 ? '—' : `${kpis.opDeathLosses}/${kpis.opDeaths} deaths`
  const opDeathLossHigh = kpis.opDeaths > 0 && kpis.opDeathLossPct >= 50

  const handleSelectRound = useCallback((round, jumpToUtility = true) => {
    if (!round) return
    const key = getRoundKey(round)
    setSelectedRoundKey(key)
    setMapViewMode('replay')
    setIsPlaying(false)
    if (jumpToUtility && Number.isFinite(round?.counterPlay?.utilityTimeSec)) {
      const roundTimeline = getRoundTimelineEvents(round)
      setTimelineState({
        roundKey: key,
        time: Math.min(roundTimeline.durationSec, Math.max(0, round.counterPlay.utilityTimeSec)),
      })
    } else {
      setTimelineState({ roundKey: key, time: 0 })
    }
  }, [])

  const handleMapChange = useCallback(
    (nextMap) => {
      setIsPlaying(false)
      setSelectedMap(nextMap)
      setSelectedSide(resolveInitialSide(matchData, nextMap))
      setSelectedRoundKey(null)
    },
    [matchData],
  )

  const handleResetFilters = useCallback(() => {
    setIsPlaying(false)
    setSelectedMap(defaultMap)
    setSelectedSide(defaultSide)
    setSelectedSniperId('ALL')
    setSelectedPhase('ALL')
    setSelectedEconomy('ALL')
    setSelectedRoundKey(null)
    setFiltersOpen(false)
  }, [defaultMap, defaultSide])

  const handlePrevRound = useCallback(() => {
    if (filteredRounds.length === 0) return
    const prevIdx =
      activeRoundIndex <= 0 ? filteredRounds.length - 1 : activeRoundIndex - 1
    handleSelectRound(filteredRounds[prevIdx], true)
  }, [filteredRounds, activeRoundIndex, handleSelectRound])

  const handleNextRound = useCallback(() => {
    if (filteredRounds.length === 0) return
    const nextIdx =
      activeRoundIndex < 0 || activeRoundIndex >= filteredRounds.length - 1
        ? 0
        : activeRoundIndex + 1
    handleSelectRound(filteredRounds[nextIdx], true)
  }, [filteredRounds, activeRoundIndex, handleSelectRound])

  const handleStepNextEvent = useCallback(() => {
    if (!selectedRound) return
    setIsPlaying(false)
    const markers = timeline.events.map((ev) => ev.timeSec)
    const nextMarker = markers.find((t) => t > currentTime + 0.08)
    if (Number.isFinite(nextMarker)) {
      setCurrentTime(nextMarker)
    } else {
      setCurrentTime(markers[0] ?? 0)
    }
  }, [selectedRound, timeline.events, currentTime, setCurrentTime])

  const updateScrubberFromClientX = useCallback(
    (clientX) => {
      const track = scrubberRef.current
      if (!track || timeline.durationSec <= 0) return
      const rect = track.getBoundingClientRect()
      const pct = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)))
      setCurrentTime(pct * timeline.durationSec)
    },
    [timeline.durationSec, setCurrentTime],
  )

  const exportParams = useMemo(
    () => ({
      matchData,
      filters: {
        map: selectedMap,
        side: selectedSide,
        sniperId: selectedSniperId,
        phase: selectedPhase,
        economy: selectedEconomy,
      },
      kpis,
      macroTendency,
      heroDropRounds,
      activeCounterPlay,
      selectedRound,
      filteredRounds,
      sniperMap,
    }),
    [
      matchData,
      selectedMap,
      selectedSide,
      selectedSniperId,
      selectedPhase,
      selectedEconomy,
      kpis,
      macroTendency,
      heroDropRounds,
      activeCounterPlay,
      selectedRound,
      filteredRounds,
      sniperMap,
    ],
  )

  const handleCopyMd = useCallback(async () => {
    setExportError(null)
    try {
      await copyMarkdownBrief(exportParams)
      setCopiedMd(true)
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopiedMd(false), 2000)
    } catch {
      setExportError('Clipboard access unavailable.')
    }
  }, [exportParams])

  const handleDownloadMd = useCallback(() => {
    setExportError(null)
    downloadMarkdownBrief(exportParams)
    setExportOpen(false)
  }, [exportParams])

  const handleDownloadPng = useCallback(async () => {
    setExportError(null)
    setExportBusy(true)
    try {
      await downloadPngBrief(exportParams)
      setExportOpen(false)
    } catch {
      setExportError('Unable to export PNG brief.')
    } finally {
      setExportBusy(false)
    }
  }, [exportParams])

  const activeFiltersCount =
    (selectedPhase !== 'ALL' ? 1 : 0) +
    (selectedEconomy !== 'ALL' ? 1 : 0) +
    (selectedSide === 'ALL' ? 1 : 0)

  const progressPct =
    timeline.durationSec > 0
      ? Math.max(0, Math.min(100, (currentTime / timeline.durationSec) * 100))
      : 0

  const opponentTeam = matchData?.meta?.opponentTeam || 'Unknown Opponent'
  const isSynthetic = Boolean(matchData?.meta?.isSynthetic)
  const selectedSniper = selectedRound ? sniperMap[selectedRound.sniperId] : null
  const activeSniperFilter = selectedSniperId === 'ALL' ? null : sniperMap[selectedSniperId]
  const activeSniperLabel = activeSniperFilter
    ? `${activeSniperFilter.name} (${activeSniperFilter.agent})`
    : 'All snipers'
  const keptWeaponName = selectedRound?.heroDrop?.keptWeapon || 'Sheriff'
  const keptWeaponIcon = valorantWeapons[keptWeaponName] || valorantWeapons.Sheriff
  const operatorIcon = valorantWeapons.Operator
  const isLargerSecondary = [
    'Operator',
    'Marshal',
    'Outlaw',
    'Spectre',
    'Stinger',
    'Bucky',
    'Judge',
    'Ares',
  ].includes(keptWeaponName)

  return (
    <div className="relative min-h-screen flex bg-[#021022] text-[#D3E4F8] overflow-x-hidden">
      {/* Deep ocean underwater gradient backdrop matching page_3/screen.png */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          background:
            'radial-gradient(ellipse 75% 58% at 90% -4%, rgba(62, 206, 236, 0.24) 0%, rgba(20, 118, 168, 0.28) 28%, rgba(7, 50, 88, 0.72) 60%, #021022 100%), linear-gradient(165deg, #041C30 0%, #021022 58%, #020E1C 100%)',
        }}
      />

      {/* Signature Left Vertical Filigree Border Strip */}
      <aside
        aria-hidden="true"
        className="fixed inset-y-0 left-0 z-20 w-[36px] border-r border-[#1F4C86]/45 bg-[#0A254D]"
        style={{
          backgroundImage: "url('/assets/filigree-border.png')",
          backgroundSize: '100% auto',
          backgroundRepeat: 'repeat-y',
          backgroundPosition: 'top center',
          filter: 'brightness(0.68) contrast(1.18) saturate(1.25)',
        }}
      />

      {/* Main Content Shell */}
      <div className="relative z-10 flex-1 flex flex-col justify-between min-h-screen min-w-0 pl-[36px]">
        {/* Top Header + Filter Bar */}
        <header className="w-full max-w-[1440px] mx-auto px-6 md:px-10 pt-4 flex flex-col gap-2">
          {/* Row 1: Top bar */}
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-5 min-w-0">
              <button
                type="button"
                onClick={onReturnToImport}
                className="inline-flex items-center gap-2 text-white hover:text-[#6BF0CC] transition-colors cursor-pointer shrink-0"
                aria-label="Return to Parallax landing"
              >
                <span className="font-logo text-[24px] md:text-[30px] font-semibold leading-none tracking-[-0.02em]">
                  parallax
                </span>
                <svg
                  width="22"
                  height="13"
                  viewBox="0 0 24 14"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  aria-hidden="true"
                >
                  <path
                    d="M1.5 4.5C4.5 1.5 7.5 1.5 10.5 4.5C13.5 7.5 16.5 7.5 19.5 4.5C20.6 3.4 21.6 2.8 22.5 2.6"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                  <path
                    d="M1.5 10.5C4.5 7.5 7.5 7.5 10.5 10.5C13.5 13.5 16.5 13.5 19.5 10.5C20.6 9.4 21.6 8.8 22.5 8.6"
                    stroke="#6BF0CC"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
              </button>

              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-sm sm:text-base font-bold text-white truncate">
                  {opponentTeam}
                </span>
                {isSynthetic && (
                  <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded bg-[#0E497B]/40 border border-[#96C4FE]/25 font-mono text-[10px] tracking-wider text-[#96C4FE] uppercase whitespace-nowrap">
                    Sample Data
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-4 shrink-0">
              <button
                type="button"
                onClick={onReturnToImport}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs sm:text-sm font-medium text-[#D3E4F8] hover:text-[#6BF0CC] transition-colors cursor-pointer"
              >
                <span className="hidden sm:inline">Import match</span>
                <Upload className="w-4 h-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => setGuideOpen(true)}
                className="inline-flex items-center px-2.5 py-1.5 rounded-md text-xs sm:text-sm font-medium text-[#D3E4F8] hover:text-[#6BF0CC] transition-colors cursor-pointer"
              >
                File guide
              </button>

              <div ref={exportRef} className="relative">
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={exportOpen}
                  onClick={() => setExportOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs sm:text-sm font-medium text-[#D3E4F8] hover:text-[#6BF0CC] transition-colors cursor-pointer"
                >
                  <span>Export</span>
                  <Share className="w-4 h-4" aria-hidden="true" />
                </button>

                {exportOpen && (
                  <div
                    role="menu"
                    aria-label="Export scouting brief"
                    className="absolute right-0 top-full mt-1.5 w-56 rounded-xl bg-[#091E33]/95 backdrop-blur-md border border-cyan-500/20 shadow-2xl p-1.5 z-50 flex flex-col gap-1"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleCopyMd}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left text-xs sm:text-sm font-medium text-[#E7F2FF] hover:bg-[#133252] transition-colors cursor-pointer"
                    >
                      {copiedMd ? (
                        <Check className="w-4 h-4 text-[#6BF0CC] shrink-0" aria-hidden="true" />
                      ) : (
                        <Copy className="w-4 h-4 text-[#6BF0CC] shrink-0" aria-hidden="true" />
                      )}
                      <span>{copiedMd ? 'Copied!' : 'Copy Markdown Brief'}</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleDownloadMd}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left text-xs sm:text-sm font-medium text-[#E7F2FF] hover:bg-[#133252] transition-colors cursor-pointer"
                    >
                      <FileText className="w-4 h-4 text-[#8AB8F1] shrink-0" aria-hidden="true" />
                      <span>Download .md Brief</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      disabled={exportBusy}
                      onClick={handleDownloadPng}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left text-xs sm:text-sm font-medium text-[#E7F2FF] hover:bg-[#133252] disabled:opacity-60 transition-colors cursor-pointer"
                    >
                      <ImageDown className="w-4 h-4 text-[#FF9B38] shrink-0" aria-hidden="true" />
                      <span>{exportBusy ? 'Rendering PNG…' : 'Download .png Brief'}</span>
                    </button>

                    {exportError && (
                      <p className="px-3 py-1 text-[11px] text-[#FFB4AB]">{exportError}</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Row 2: Filter bar + Top-right architectural skyline line-art */}
          <div className="relative flex flex-wrap items-center justify-between gap-4 pt-1">
            <div className="flex flex-wrap items-center gap-5 sm:gap-6">
              {/* Map Dropdown */}
              <div className="relative inline-flex items-center gap-1.5 rounded px-0.5 focus-within:ring-1 focus-within:ring-[#6BF0CC]">
                <span className="font-display text-2xl font-bold text-white whitespace-nowrap pointer-events-none">
                  {selectedMap}
                </span>
                <ChevronDown
                  className="pointer-events-none w-4 h-4 text-[#9FB2C5] shrink-0"
                  aria-hidden="true"
                />
                <select
                  aria-label="Select map"
                  value={selectedMap}
                  onChange={(e) => handleMapChange(e.target.value)}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                >
                  {availableMaps.map((m) => (
                    <option key={m} value={m} className="bg-[#091E33] text-white text-base">
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              {/* Snipers Dropdown */}
              <div className="relative inline-flex items-center gap-1.5 rounded px-1 py-0.5 focus-within:ring-1 focus-within:ring-[#6BF0CC]">
                <span className="text-sm font-medium text-[#D3E4F8] whitespace-nowrap pointer-events-none">
                  {activeSniperLabel}
                </span>
                <ChevronDown
                  className="pointer-events-none w-3.5 h-3.5 text-[#9FB2C5] shrink-0"
                  aria-hidden="true"
                />
                <select
                  aria-label="Select sniper"
                  value={selectedSniperId}
                  onChange={(e) => {
                    setIsPlaying(false)
                    setSelectedSniperId(e.target.value)
                    setSelectedRoundKey(null)
                  }}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                >
                  <option value="ALL" className="bg-[#091E33] text-white">
                    All snipers
                  </option>
                  {snipers.map((s) => (
                    <option key={s.playerId} value={s.playerId} className="bg-[#091E33] text-white">
                      {s.name} ({s.agent})
                    </option>
                  ))}
                </select>
              </div>

              {/* Filters Popover */}
              <div ref={filtersRef} className="relative">
                <button
                  type="button"
                  aria-haspopup="true"
                  aria-expanded={filtersOpen}
                  onClick={() => setFiltersOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded text-sm font-medium text-[#D3E4F8] hover:text-[#6BF0CC] transition-colors cursor-pointer"
                >
                  <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
                  <span>Filters</span>
                  {activeFiltersCount > 0 && (
                    <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-[#6BF0CC] text-[#051B28] text-[10px] font-bold tabular-nums">
                      {activeFiltersCount}
                    </span>
                  )}
                </button>

                {filtersOpen && (
                  <div className="absolute left-0 top-full mt-2 w-64 rounded-xl bg-[#091E33]/95 backdrop-blur-md border border-cyan-500/20 shadow-2xl p-4 z-50 flex flex-col gap-3">
                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-[#9FB2C5]">Side</span>
                      <select
                        value={selectedSide}
                        onChange={(e) => {
                          setIsPlaying(false)
                          setSelectedSide(e.target.value)
                          setSelectedRoundKey(null)
                        }}
                        className="rounded-lg bg-[#041222] border border-cyan-500/20 px-2.5 py-1.5 text-sm text-white focus:border-[#6BF0CC] focus:outline-none"
                      >
                        <option value="ALL">All</option>
                        <option value="attack">Attack</option>
                        <option value="defense">Defense</option>
                      </select>
                    </label>

                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-[#9FB2C5]">Phase</span>
                      <select
                        value={selectedPhase}
                        onChange={(e) => {
                          setIsPlaying(false)
                          setSelectedPhase(e.target.value)
                          setSelectedRoundKey(null)
                        }}
                        className="rounded-lg bg-[#041222] border border-cyan-500/20 px-2.5 py-1.5 text-sm text-white focus:border-[#6BF0CC] focus:outline-none"
                      >
                        <option value="ALL">All</option>
                        <option value="opening">Opening</option>
                        <option value="mid">Mid</option>
                        <option value="post-plant">Post-Plant</option>
                      </select>
                    </label>

                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-[#9FB2C5]">Economy</span>
                      <select
                        value={selectedEconomy}
                        onChange={(e) => {
                          setIsPlaying(false)
                          setSelectedEconomy(e.target.value)
                          setSelectedRoundKey(null)
                        }}
                        className="rounded-lg bg-[#041222] border border-cyan-500/20 px-2.5 py-1.5 text-sm text-white focus:border-[#6BF0CC] focus:outline-none"
                      >
                        <option value="ALL">All</option>
                        <option value="full-buy">Full Buy</option>
                        <option value="hero-drop">Hero-Drop</option>
                      </select>
                    </label>

                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className="mt-1 w-full inline-flex items-center justify-center px-3 py-1.5 rounded-lg bg-[#10263D] hover:bg-[#193654] border border-cyan-500/20 text-xs font-semibold text-white transition-colors cursor-pointer"
                    >
                      Reset Filters
                    </button>
                  </div>
                )}
              </div>

              {/* Attack / Defense Tabs */}
              <div role="tablist" aria-label="Side filter" className="flex items-center gap-5 ml-1">
                <button
                  type="button"
                  role="tab"
                  aria-selected={selectedSide === 'attack'}
                  onClick={() => {
                    setIsPlaying(false)
                    setSelectedSide('attack')
                    setSelectedRoundKey(null)
                  }}
                  className={`relative inline-flex items-center gap-2 py-1.5 text-sm sm:text-base font-bold transition-colors cursor-pointer ${
                    selectedSide === 'attack'
                      ? 'text-white'
                      : 'text-[#8FA5BA] hover:text-[#D3E4F8]'
                  }`}
                >
                  <Swords
                    className={`w-4 h-4 ${
                      selectedSide === 'attack' ? 'text-[#F87171]' : 'text-[#F87171]/60'
                    }`}
                    aria-hidden="true"
                  />
                  <span>Attack</span>
                  {selectedSide === 'attack' && (
                    <>
                      <span
                        aria-hidden="true"
                        className="absolute -bottom-1 left-0 right-0 h-[2px] bg-[#F87171] rounded-full"
                      />
                      <span
                        aria-hidden="true"
                        className="absolute -bottom-2.5 left-1/2 -translate-x-1/2 w-0 h-0 border-l-[4px] border-r-[4px] border-b-[5px] border-l-transparent border-r-transparent border-b-[#F87171]"
                      />
                    </>
                  )}
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={selectedSide === 'defense'}
                  onClick={() => {
                    setIsPlaying(false)
                    setSelectedSide('defense')
                    setSelectedRoundKey(null)
                  }}
                  className={`relative inline-flex items-center gap-2 py-1.5 text-sm sm:text-base font-bold transition-colors cursor-pointer ${
                    selectedSide === 'defense'
                      ? 'text-white'
                      : 'text-[#8FA5BA] hover:text-[#D3E4F8]'
                  }`}
                >
                  <Shield
                    className={`w-4 h-4 ${
                      selectedSide === 'defense' ? 'text-[#6BF0CC]' : 'text-[#6BF0CC]/60'
                    }`}
                    aria-hidden="true"
                  />
                  <span>Defense</span>
                  {selectedSide === 'defense' && (
                    <>
                      <span
                        aria-hidden="true"
                        className="absolute -bottom-1 left-0 right-0 h-[2px] bg-[#F87171] rounded-full"
                      />
                      <span
                        aria-hidden="true"
                        className="absolute -bottom-2.5 left-1/2 -translate-x-1/2 w-0 h-0 border-l-[4px] border-r-[4px] border-b-[5px] border-l-transparent border-r-transparent border-b-[#F87171]"
                      />
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Subtle Architectural Pearl Dome Skyline Line-Art (Top-Right) */}
            <div
              aria-hidden="true"
              className="hidden lg:block w-72 h-12 opacity-40 pointer-events-none select-none"
            >
              <svg viewBox="0 0 320 56" fill="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-full">
                <path d="M52 54 C96 14, 224 12, 276 54" stroke="#A0CAFF" strokeWidth="1" strokeOpacity="0.55" />
                <path d="M16 54 H308" stroke="#A0CAFF" strokeWidth="0.8" strokeOpacity="0.38" />
                <rect x="76" y="38" width="20" height="16" stroke="#A0CAFF" strokeWidth="0.8" strokeOpacity="0.5" />
                <polygon points="74,38 86,30 98,38" stroke="#A0CAFF" strokeWidth="0.8" strokeOpacity="0.5" />
                <rect x="136" y="34" width="26" height="20" stroke="#A0CAFF" strokeWidth="0.8" strokeOpacity="0.5" />
                <polygon points="134,34 149,25 164,34" stroke="#A0CAFF" strokeWidth="0.8" strokeOpacity="0.5" />
                <rect x="230" y="22" width="16" height="32" stroke="#A0CAFF" strokeWidth="0.9" strokeOpacity="0.65" />
                <path d="M230 22 C230 12, 246 12, 246 22" stroke="#A0CAFF" strokeWidth="0.9" strokeOpacity="0.65" />
                <line x1="238" y1="7" x2="238" y2="14" stroke="#A0CAFF" strokeWidth="0.9" strokeOpacity="0.65" />
              </svg>
            </div>
          </div>
        </header>

        {/* Main Split Stage (~59.5% left map stage, ~40.5% right frameless brief) */}
        <main className="flex-1 w-full max-w-[1440px] mx-auto px-6 md:px-10 py-3 grid grid-cols-1 lg:grid-cols-[minmax(0,1.48fr)_minmax(340px,1fr)] gap-8 lg:gap-10 items-center">
          {/* Left/Center (~59.5%): 3D Isometric Layered Tactical Map */}
          <section aria-label="Interactive tactical map" className="flex flex-col">
            <TacticalMapStage
              mapName={selectedMap}
              mapMeta={mapMeta}
              filteredRounds={filteredRounds}
              selectedRound={selectedRound}
              sniperMap={sniperMap}
              timelineTime={currentTime}
              utilityTimeSec={utilityTimeSec}
              contactTimeSec={contactTimeSec}
              mapViewMode={mapViewMode}
              onChangeMapViewMode={setMapViewMode}
              is3D={is3D}
              onToggle3D={() => setIs3D((prev) => !prev)}
              onResetView={() => setIs3D(true)}
              onSelectRound={(round) => handleSelectRound(round, true)}
              onResetFilters={handleResetFilters}
              hasZeroMatches={hasZeroMatches}
            />
          </section>

          {/* Right Panel (~40.5%): Frameless Tactical Brief */}
          <section
            aria-label="Hero-drops and counter-play brief"
            className="flex flex-col gap-6 lg:pl-2"
          >
            {/* Hero-drops Strip */}
            <div className="flex flex-col gap-3.5">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="font-display text-2xl font-bold text-white tracking-tight">
                  Hero-drops
                </h2>
                <span className="text-sm text-[#9FB2C5] tabular-nums">
                  {heroDropRounds.length} {heroDropRounds.length === 1 ? 'round' : 'rounds'}
                </span>
              </div>

              {heroDropRounds.length === 0 ? (
                <p className="text-sm text-[#7D94AB]">No hero-drops on this filter</p>
              ) : (
                <div className="flex flex-wrap items-start gap-5">
                  {heroDropRounds.map((round) => {
                    const drop = round.heroDrop
                    const isActive = getRoundKey(round) === activeRoundKey
                    const portrait = valorantAgents[drop?.dropperAgent] || null
                    return (
                      <button
                        key={getRoundKey(round)}
                        type="button"
                        onClick={() => handleSelectRound(round, true)}
                        className="group flex flex-col items-center gap-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6BF0CC] rounded-xl"
                      >
                        <div
                          className={`w-[72px] h-[72px] sm:w-[78px] sm:h-[78px] rounded-full overflow-hidden bg-[#091F34] border-2 transition-all duration-150 ${
                            isActive
                              ? 'border-[#F87171] ring-2 ring-[#F87171]/35 scale-[1.04]'
                              : 'border-[#8AB8F1]/20 group-hover:border-[#6BF0CC]/60 opacity-75 group-hover:opacity-100'
                          }`}
                        >
                          {portrait ? (
                            <img
                              src={portrait}
                              alt={`${drop.dropperName} (${drop.dropperAgent})`}
                              className="w-full h-full object-cover object-top scale-110"
                              draggable={false}
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-sm font-bold text-white">
                              {(drop?.dropperName || 'HD').slice(0, 2).toUpperCase()}
                            </div>
                          )}
                        </div>
                        <span
                          className={`text-xs sm:text-sm font-semibold tabular-nums transition-colors ${
                            isActive
                              ? 'text-[#F87171]'
                              : 'text-[#9FB2C5] group-hover:text-white'
                          }`}
                        >
                          R{round.roundNumber}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            {/* Active Round Economy / Dropper Callout */}
            {selectedRound ? (
              selectedRound.heroDrop ? (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-baseline gap-2.5">
                    <h3 className="font-display text-2xl font-bold text-white tracking-tight">
                      {selectedRound.heroDrop.dropperName}
                    </h3>
                    <span className="text-sm font-medium text-[#8AB8F1]">
                      {selectedRound.heroDrop.dropperAgent}
                    </span>
                    {selectedRound.heroDrop.dropperArea && (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-400/10 border border-amber-400/25 text-[11px] font-medium text-amber-300/90 whitespace-nowrap leading-none">
                        Anchors {selectedRound.heroDrop.dropperArea}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-4 pt-1">
                    <div className="flex-1 flex flex-col items-center gap-2">
                      <div className="h-10 sm:h-11 flex items-center justify-center">
                        <img
                          src={operatorIcon}
                          alt="Operator"
                          className="h-9 sm:h-11 max-w-[200px] w-auto object-contain -scale-x-100 opacity-90 select-none"
                          draggable={false}
                        />
                      </div>
                      <span className="text-xs text-[#9FB2C5]">
                        Dropped {selectedRound.heroDrop.droppedWeapon || 'Operator'}
                      </span>
                    </div>

                    <ArrowRight
                      className="w-5 h-5 text-[#7E95AC] shrink-0 -mt-6"
                      aria-hidden="true"
                    />

                    <div className="flex-1 flex flex-col items-center gap-2">
                      <div className="h-10 sm:h-11 flex items-center justify-center">
                        <img
                          src={keptWeaponIcon}
                          alt={keptWeaponName}
                          className={`${
                            isLargerSecondary
                              ? 'h-7 sm:h-8 max-w-[140px]'
                              : 'h-6 sm:h-7 max-w-[96px]'
                          } w-auto object-contain -scale-x-100 opacity-90 select-none`}
                          draggable={false}
                        />
                      </div>
                      <span className="text-xs text-[#9FB2C5]">Kept {keptWeaponName}</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <div className="flex items-baseline gap-2.5">
                    <h3 className="font-display text-2xl font-bold text-white tracking-tight">
                      {selectedSniper?.name || selectedRound.sniperId}
                    </h3>
                    <span className="text-sm font-medium text-[#8AB8F1]">
                      {selectedSniper?.agent || 'Operator'}
                    </span>
                  </div>

                  <div className="flex items-center gap-5 pt-1">
                    <img
                      src={operatorIcon}
                      alt="Operator"
                      className="h-9 sm:h-11 max-w-[200px] w-auto object-contain -scale-x-100 opacity-90 select-none"
                      draggable={false}
                    />
                    <span className="text-xs sm:text-sm text-[#9FB2C5] capitalize">
                      Full Buy · {formatPhaseLabel(selectedRound.phase)} · {selectedRound.outcome}
                    </span>
                  </div>
                </div>
              )
            ) : (
              <div className="flex items-center justify-between gap-4 py-2">
                <p className="text-sm text-[#8FA5BA]">No Operator rounds match this filter.</p>
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="px-3 py-1.5 rounded-lg bg-[#6BF0CC] hover:bg-[#82F5D6] text-[#051B28] text-xs font-bold transition-colors cursor-pointer shrink-0"
                >
                  Reset Filters
                </button>
              </div>
            )}

            {/* Counter-play Block (strategy-aware) */}
            <div className="flex flex-col gap-2">
              <h3 className="font-display text-2xl font-bold text-white tracking-tight">
                Counter-play
              </h3>
              <div className="flex items-start gap-2.5">
                {counterPlayDisplay.strategyType === 'exploit_weak_anchor' ? (
                  <Crosshair
                    className="w-5 h-5 text-[#FBBF24] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                ) : (
                  renderUtilityIcon(counterPlayDisplay.utilityType)
                )}
                <div className="flex flex-col gap-0.5">
                  {counterPlayDisplay.strategyType === 'exploit_weak_anchor' && (
                    <span className="text-[10px] font-semibold tracking-[0.14em] uppercase text-[#FBBF24]/90 leading-none">
                      Exploit weak site
                    </span>
                  )}
                  <p className="text-sm sm:text-[15px] text-[#DCE9F6] leading-snug">
                    {counterPlayDisplay.callout}
                  </p>
                </div>
              </div>
            </div>

            {/* Compact Frameless Macro Tendency Read */}
            <div className="flex flex-col gap-1.5 pt-3 border-t border-cyan-500/10">
              <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#7D94AB]">
                Tendency
              </span>
              {macroTendency.topAngles.length > 0 ? (
                <p className="text-xs sm:text-[13px] text-[#C8DAEC] leading-snug">
                  {macroTendency.topAngles.map((item, idx) => (
                    <span key={item.area}>
                      {idx > 0 && <span className="mx-1.5 text-[#546F8A]">·</span>}
                      <span>{item.area} </span>
                      <span className="font-semibold text-white tabular-nums">{item.pct}%</span>
                    </span>
                  ))}
                </p>
              ) : (
                <p className="text-xs sm:text-[13px] text-[#7D94AB]">—</p>
              )}

              {macroTendency.avgContactTimeSec !== null && (
                <p className="text-xs text-[#9FB2C5] tabular-nums leading-snug">
                  <span>Avg contact {macroTendency.avgContactTimeSec}s</span>
                  {macroTendency.aggressionProfile && (
                    <>
                      <span className="mx-1.5 text-[#546F8A]">·</span>
                      <span className="text-[#D3E4F8]">{macroTendency.aggressionProfile}</span>
                    </>
                  )}
                  {macroTendency.weakAnchorAreas.length > 0 && (
                    <>
                      <span className="mx-1.5 text-[#546F8A]">·</span>
                      <span>
                        Weak anchor:{' '}
                        <span className="font-medium text-amber-300/90">
                          {macroTendency.weakAnchorAreas[0].area}
                        </span>
                      </span>
                    </>
                  )}
                </p>
              )}
            </div>

            {/* 4-Column Frameless KPI Strip with Exact Sample Sizes */}
            <div className="pt-4 border-t border-cyan-500/15 grid grid-cols-4 gap-2 text-center">
              <div className="flex flex-col gap-0.5">
                <span className="text-[11px] sm:text-xs text-[#8FA5BA]">Buy Rate</span>
                <span className="font-display text-base sm:text-lg font-bold text-white tabular-nums">
                  {kpiBuyRate}
                </span>
                <span className="text-[11px] text-slate-400/80 tabular-nums whitespace-nowrap">
                  {kpiBuyRateSub}
                </span>
              </div>

              <div className="flex flex-col gap-0.5">
                <span className="text-[11px] sm:text-xs text-[#8FA5BA]">Duel Win</span>
                <span className="font-display text-base sm:text-lg font-bold text-[#6BF0CC] tabular-nums">
                  {kpiDuelWin}
                </span>
                <span className="text-[11px] text-slate-400/80 tabular-nums whitespace-nowrap">
                  {kpiDuelWinSub}
                </span>
              </div>

              <div className="flex flex-col gap-0.5">
                <span className="text-[11px] sm:text-xs text-[#8FA5BA]">Avg Kills</span>
                <span className="font-display text-base sm:text-lg font-bold text-white tabular-nums">
                  {kpiAvgKills}
                </span>
                <span className="text-[11px] text-slate-400/80 tabular-nums whitespace-nowrap">
                  {kpiAvgKillsSub}
                </span>
              </div>

              <div className="flex flex-col gap-0.5">
                <span className="text-[11px] sm:text-xs text-[#8FA5BA]">Op-Death Loss</span>
                <span
                  className={`font-display text-base sm:text-lg font-bold tabular-nums ${
                    opDeathLossHigh ? 'text-[#F87171]' : 'text-white'
                  }`}
                >
                  {kpiOpDeathLoss}
                </span>
                <span className="text-[11px] text-slate-400/80 tabular-nums whitespace-nowrap">
                  {kpiOpDeathLossSub}
                </span>
              </div>
            </div>
          </section>
        </main>

        {/* Bottom Timeline Scrubber & Round Navigation */}
        <footer className="w-full max-w-[1440px] mx-auto px-6 md:px-10 pb-4 pt-2 flex flex-col gap-1.5">
          <div className="flex items-center gap-3 sm:gap-4">
            <button
              type="button"
              disabled={!selectedRound}
              onClick={() => {
                if (!selectedRound) return
                if (currentTime >= timeline.durationSec - 0.05) setCurrentTime(0)
                setIsPlaying((prev) => !prev)
              }}
              aria-label={isPlaying ? 'Pause timeline' : 'Play timeline'}
              className="text-white hover:text-[#6BF0CC] disabled:opacity-40 transition-colors p-1 cursor-pointer"
            >
              {isPlaying ? (
                <Pause className="w-5 h-5 fill-current" aria-hidden="true" />
              ) : (
                <Play className="w-5 h-5 fill-current" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              disabled={!selectedRound}
              onClick={handleStepNextEvent}
              aria-label="Step to next timeline event"
              className="text-white hover:text-[#6BF0CC] disabled:opacity-40 transition-colors p-1 cursor-pointer"
            >
              <SkipForward className="w-4 h-4 fill-current" aria-hidden="true" />
            </button>

            <span className="font-mono text-xs text-[#D3E4F8] tabular-nums w-9 text-right shrink-0">
              {formatClock(currentTime)}
            </span>

            {/* Draggable Scrubber Track */}
            <div
              ref={scrubberRef}
              role="slider"
              tabIndex={0}
              aria-label="Round timeline scrubber"
              aria-valuemin={0}
              aria-valuemax={timeline.durationSec}
              aria-valuenow={Math.round(currentTime)}
              onPointerDown={(e) => {
                if (!selectedRound) return
                draggingRef.current = true
                setIsPlaying(false)
                e.currentTarget.setPointerCapture?.(e.pointerId)
                updateScrubberFromClientX(e.clientX)
              }}
              onPointerMove={(e) => {
                if (!draggingRef.current) return
                updateScrubberFromClientX(e.clientX)
              }}
              onPointerUp={() => {
                draggingRef.current = false
              }}
              onPointerCancel={() => {
                draggingRef.current = false
              }}
              onKeyDown={(e) => {
                if (!selectedRound) return
                if (e.key === 'ArrowRight') {
                  setCurrentTime((t) => Math.min(timeline.durationSec, t + 1))
                } else if (e.key === 'ArrowLeft') {
                  setCurrentTime((t) => Math.max(0, t - 1))
                }
              }}
              className="relative flex-1 h-7 flex items-center cursor-pointer touch-none focus-visible:outline-2 focus-visible:outline-[#6BF0CC] rounded"
            >
              <div className="relative w-full h-[2px] bg-[#8AB8F1]/25 rounded-full">
                <div
                  className="h-full bg-[#F87171] rounded-full"
                  style={{ width: `${progressPct}%` }}
                />
                {/* Event Tick Marks */}
                {timeline.events.map((ev) => {
                  const pct =
                    timeline.durationSec > 0
                      ? Math.max(0, Math.min(100, (ev.timeSec / timeline.durationSec) * 100))
                      : 0
                  return (
                    <span
                      key={`${ev.type}-${ev.timeSec}`}
                      title={`${ev.type} (${formatClock(ev.timeSec)})`}
                      className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[1.5px] h-2.5 ${
                        ev.type === 'utility'
                          ? 'bg-[#6BF0CC]/85'
                          : ev.type === 'contact'
                            ? 'bg-[#F87171]/85'
                            : 'bg-[#9FB2C5]/60'
                      }`}
                      style={{ left: `${pct}%` }}
                    />
                  )
                })}
                {/* White Thumb Dot */}
                <span
                  aria-hidden="true"
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.6)]"
                  style={{ left: `${progressPct}%` }}
                />
              </div>
            </div>

            <span className="font-mono text-xs text-[#9FB2C5] tabular-nums w-9 shrink-0">
              {formatClock(timeline.durationSec)}
            </span>

            <button
              type="button"
              onClick={() => setSpeedIndex((prev) => (prev + 1) % SPEEDS.length)}
              className="inline-flex items-center gap-0.5 font-mono text-xs text-[#D3E4F8] hover:text-[#6BF0CC] tabular-nums px-1.5 py-1 rounded cursor-pointer shrink-0"
              aria-label="Cycle playback speed"
            >
              <span>{SPEEDS[speedIndex]}x</span>
            </button>

            {/* Compact Prev / Next Filtered Round Navigation */}
            <div className="inline-flex items-center gap-1 ml-1 shrink-0">
              <button
                type="button"
                disabled={filteredRounds.length <= 1}
                onClick={handlePrevRound}
                aria-label="Previous filtered round"
                className="w-7 h-7 rounded bg-[#0C2136]/80 hover:bg-[#163452] disabled:opacity-35 border border-cyan-500/15 inline-flex items-center justify-center text-white cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <span className="font-mono text-xs text-white tabular-nums min-w-[34px] text-center">
                {selectedRound ? `R${selectedRound.roundNumber}` : '—'}
              </span>
              <button
                type="button"
                disabled={filteredRounds.length <= 1}
                onClick={handleNextRound}
                aria-label="Next filtered round"
                className="w-7 h-7 rounded bg-[#0C2136]/80 hover:bg-[#163452] disabled:opacity-35 border border-cyan-500/15 inline-flex items-center justify-center text-white cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="flex justify-end">
            <span className="text-[10px] text-[#607891]">
              Parallax isn&apos;t endorsed by Riot Games.
            </span>
          </div>
        </footer>
      </div>

      {/* File Guide Modal opened directly from Page 3 */}
      <FileGuideModal
        isOpen={guideOpen}
        onClose={() => setGuideOpen(false)}
        onLoadSample={(samplePayload) => {
          if (typeof onTrySample === 'function') onTrySample(samplePayload)
        }}
      />
    </div>
  )
}
