import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Crosshair,
  Flame,
  Layers,
  Pause,
  Play,
  Plus,
  Radar,
  Share,
  Shield,
  SkipForward,
  SlidersHorizontal,
  Swords,
  Upload,
  UploadCloud,
  X,
  Zap,
} from 'lucide-react'
import ExportBriefModal from '../components/ExportBriefModal'
import FileGuideModal from '../components/FileGuideModal'
import KpiStrip from '../components/KpiStrip'
import RoundPills, { SampleSize } from '../components/RoundEvidence'
import ScoutingRead from '../components/ScoutingRead'
import SniperWeaponSilhouette from '../components/SniperWeaponSilhouette'
import TacticalMapStage from '../components/TacticalMapStage'
import {
  CANONICAL_ECONOMY_TIERS,
  CANONICAL_SNIPER_WEAPONS,
  SNIPER_WEAPON_LABELS,
  getCloud9SelfScoutPayload,
  getMibrAggregatePayload,
  getSampleMatchPayload,
  getSyntheticSelfScoutDemoPayload,
  importMatchFiles,
  resolveRoundTimingAndPhase,
  saveLastImportedMatch,
} from '../data/dataAdapter'
import valorantAgents from '../data/valorantAgents.json'
import valorantMaps from '../data/valorantMaps.json'
import valorantWeapons from '../data/valorantWeapons.json'
import {
  buildAggregateBoardView,
  getAggregatePayloadSummary,
  isAggregateCaseStudyData,
  resolveAggregateDefaultSide,
} from '../utils/aggregateCaseStudyAdapter'
import { resolveRoundCounterPlay } from '../utils/counterPlayEngine'
import { ANGLE_LABELS, classifyAngleAggression } from '../utils/angleClassifier'
import {
  aggregateSeriesMatches,
  appendMatchesToSeries,
  areSameScoutedTeam,
} from '../utils/seriesAggregator'
import {
  countUniqueRounds,
  formatSample,
  getActiveCounterPlay,
  getAngleSummary,
  getCounterPlayGroups,
  getEconomyTierBreakdown,
  getHeroDropRounds,
  getMacroTendencySummary,
  getOpeningDuelSummary,
  getOperatorSplit,
  getPage3Kpis,
  getRoundEconomyTier,
  getRoundKey,
  getRoundSniperWeapon,
  getRoundTimelineEvents,
  getSniperWeaponBreakdown,
  getTimingSummary,
  pluralize,
} from '../utils/matchAnalytics'
import { normalizeScoutMode, resolveScoutingPerspective } from '../utils/scoutPerspective'

const SPEEDS = [0.5, 1, 2]
const DEFAULT_SPEED_INDEX = 1 // 1x default
const ECONOMY_TIER_LABELS = {
  eco: 'Eco',
  force: 'Force',
  bonus: 'Bonus',
  full_buy: 'Full Buy',
}
const ECONOMY_TIER_OPTIONS = [
  { id: 'full_buy', label: 'Full Buy' },
  { id: 'force', label: 'Force' },
  { id: 'bonus', label: 'Bonus' },
  { id: 'eco', label: 'Eco' },
]
const WEAPON_FILTER_OPTIONS = [
  { id: 'operator', label: 'Operator', shortUnit: 'Op' },
  { id: 'outlaw', label: 'Outlaw', shortUnit: 'Outlaw' },
  { id: 'marshal', label: 'Marshal', shortUnit: 'Marshal' },
  { id: 'tour_de_force', label: 'Tour de Force', shortUnit: 'Tour de Force' },
]
const ANGLE_FILTER_OPTIONS = [
  { id: 'aggressive', label: 'Aggressive' },
  { id: 'passive', label: 'Passive' },
  { id: 'off_angle', label: 'Off-angle' },
]
const ANGLE_ACCENT_CLASSES = {
  aggressive: 'text-[#F87171]',
  passive: 'text-[#38BDF8]',
  off_angle: 'text-[#A78BFA]',
}

function resolveRoundAngleInfo(round) {
  if (!round) return null
  const pre = round.angleClassification
  if (pre?.angleType && pre?.angleLabel) {
    return {
      angleType: pre.angleType,
      angleLabel: pre.angleLabel,
      angleReason: pre.angleReason || '',
    }
  }
  const computed = classifyAngleAggression(round)
  return {
    angleType: computed.angleType,
    angleLabel: computed.label,
    angleReason: computed.reason,
  }
}

function AngleTagInline({ info, alignRight = false }) {
  const [open, setOpen] = useState(false)
  if (!info?.angleLabel) return null
  const accentClass = ANGLE_ACCENT_CLASSES[info.angleType] || 'text-[#38BDF8]'

  return (
    <span
      className="relative inline-flex items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <span
        tabIndex={0}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        aria-describedby={info.angleReason && open ? 'angle-rationale-tooltip' : undefined}
        className={`font-medium ${accentClass} cursor-help rounded-sm focus-visible:outline-2 focus-visible:outline-[#5EEAD4]`}
      >
        {info.angleLabel}
      </span>
      {open && info.angleReason && (
        <span
          id="angle-rationale-tooltip"
          role="tooltip"
          className={`pointer-events-none absolute bottom-full mb-1.5 w-max max-w-[260px] px-2.5 py-1.5 rounded bg-[#081A2D]/95 border border-[#8AB8F1]/30 text-[11px] font-medium text-white leading-snug shadow-2xl tabular-nums z-50 whitespace-normal ${
            alignRight ? 'right-0 text-right' : 'left-1/2 -translate-x-1/2 text-center'
          }`}
        >
          {info.angleReason}
        </span>
      )}
    </span>
  )
}

function norm(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function formatClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const whole = Math.floor(sec)
  const mins = Math.floor(whole / 60)
  const rem = whole % 60
  return `${mins}:${String(rem).padStart(2, '0')}`
}

const TIMING_FILTER_LABELS = {
  early_0_20: '0–20s',
  mid_20_40: '20–40s',
  late_40_plus: '40s+ Pre-Plant',
  post_plant: 'Post-Plant',
}

function normalizePhaseToken(phase) {
  const p = norm(phase)
  if (p === 'early') return 'opening'
  if (p === 'mid-round') return 'mid'
  if (p === 'late-preplant' || p === 'late') return 'late_preplant'
  if (p === 'post-plant') return 'post_plant'
  return p
}

function resolveRoundCanonicalPhase(round) {
  if (!round || typeof round !== 'object') return 'opening'
  return resolveRoundTimingAndPhase(round).phase
}

function resolveTimingBucketId(round) {
  if (!round || typeof round !== 'object') return null
  const { phase, timingWindow } = resolveRoundTimingAndPhase(round)
  if (phase === 'post_plant') return 'post_plant'
  if (timingWindow === '0_20') return 'early_0_20'
  if (timingWindow === '20_40') return 'mid_20_40'
  if (timingWindow === '40_plus') return 'late_40_plus'
  return null
}

function formatPhaseLabel(phase, round = null) {
  const p = normalizePhaseToken(round ? resolveRoundCanonicalPhase(round) : phase)
  if (p === 'opening') return 'Opening'
  if (p === 'mid') return 'Mid-Round'
  if (p === 'late_preplant') return 'Late Pre-Plant'
  if (p === 'post_plant') return 'Post-Plant'
  return phase || 'All'
}

function formatOutcomeLabel(outcome) {
  const o = norm(outcome)
  if (o === 'no_contact' || o === 'no contact') return 'No Contact'
  if (!o) return 'Unknown'
  return o.charAt(0).toUpperCase() + o.slice(1)
}

function getScopedRoundNoun(rounds, weaponFilter = 'ALL') {
  const isShared = countUniqueRounds(rounds) !== rounds.length
  const suffix = isShared ? 'hold' : 'round'
  if (weaponFilter === 'ALL') return `sniper ${suffix}`
  const option = WEAPON_FILTER_OPTIONS.find((w) => w.id === weaponFilter)
  const prefix = option ? option.shortUnit : SNIPER_WEAPON_LABELS[weaponFilter] || 'Op'
  return `${prefix} ${suffix}`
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

// Only round-level callouts are shown, so every counter-play has a source round
function resolveCounterPlayDisplay(counterPlay) {
  if (typeof counterPlay?.callout === 'string' && counterPlay.callout.trim()) {
    const strategyType = norm(counterPlay.strategyType) || 'utility_deny'
    const priority =
      counterPlay.priority ||
      (strategyType === 'exploit_weak_anchor' ? 'macro_exploit' : 'directional_cue')
    const placementBasis = counterPlay.placementBasis || priority
    return {
      utilityType: counterPlay.utilityType || 'smoke',
      strategyType,
      priority,
      placementBasis,
      anchorName: counterPlay.anchorName || null,
      recommendedAgent: counterPlay.recommendedAgent || null,
      recommendedAbility: counterPlay.recommendedAbility || null,
      abilityResolution: counterPlay.abilityResolution || null,
      confidenceCopy: counterPlay.confidenceCopy || null,
      callout: counterPlay.callout.trim(),
    }
  }
  return {
    utilityType: 'smoke',
    strategyType: 'utility_deny',
    priority: 'directional_cue',
    placementBasis: 'directional_cue',
    anchorName: null,
    recommendedAgent: null,
    recommendedAbility: null,
    abilityResolution: null,
    callout: 'No counter-play callout recorded for this filter.',
  }
}

function ScoutModeTabs({ scoutMode, onChange }) {
  return (
    <div role="tablist" aria-label="Scouting perspective" className="inline-flex items-center gap-4 shrink-0">
      {[
        { id: 'opponent', label: 'Opponent Scout' },
        { id: 'self', label: 'Self-Scout' },
      ].map((item) => {
        const selected = scoutMode === item.id
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(item.id)}
            className={`relative pb-1 text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
              selected ? 'text-white' : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            {item.label}
            {selected && (
              <span
                aria-hidden="true"
                className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#6BF0CC] rounded-full"
              />
            )}
          </button>
        )
      })}
    </div>
  )
}

export default function TacticalBoardPage({
  payload,
  onReturnToImport,
  onTrySample,
  onSeriesPayload,
  onSelfScoutCloud9,
}) {
  const sourceMatchData = payload?.data
  const [scoutMode, setScoutMode] = useState(() =>
    normalizeScoutMode(sourceMatchData?.meta?.scoutMode),
  )
  const matchData = useMemo(() => {
    const profile = resolveScoutingPerspective(sourceMatchData, { scoutMode })
    const rounds = Array.isArray(profile.rounds) ? profile.rounds : []
    return {
      ...profile,
      meta: { ...(profile.meta || {}), scoutMode },
      rounds: rounds.map((round) => ({
        ...round,
        counterPlay: resolveRoundCounterPlay(round, { scoutMode, matchData: profile }),
      })),
    }
  }, [sourceMatchData, scoutMode])
  const isAggregateMode = isAggregateCaseStudyData(matchData)
  const isSyntheticSelfDemo = Boolean(matchData?.meta?.isSyntheticSelfDemo)
  const aggregateTeamToken = norm(
    matchData?.teamName || matchData?.meta?.teamName || matchData?.meta?.opponentTeam,
  )
  const isRealCloud9Aggregate = isAggregateMode && aggregateTeamToken === 'cloud9'
  const isRealMibrAggregate = isAggregateMode && !isRealCloud9Aggregate
  const mibrSummary = useMemo(
    () => getAggregatePayloadSummary(getMibrAggregatePayload()),
    [],
  )
  const cloud9VctPayload = useMemo(() => getCloud9SelfScoutPayload(), [])
  const cloud9Summary = useMemo(
    () => getAggregatePayloadSummary(cloud9VctPayload),
    [cloud9VctPayload],
  )
  const availableMaps = useMemo(() => {
    const metaMaps = Array.isArray(matchData?.meta?.maps) ? matchData.meta.maps : []
    if (isAggregateMode) {
      const aggregateMaps = Array.isArray(matchData?.mapsIncluded) ? matchData.mapsIncluded : metaMaps
      const hasAllMaps = Boolean(matchData?.mapAggregates?.['All Maps'])
      const individualMaps = aggregateMaps.filter((map) => norm(map) !== 'all maps')
      const maps = hasAllMaps ? ['All Maps', ...individualMaps] : [...individualMaps]
      return maps.length > 0 ? maps : [matchData?.mapName || 'All Maps']
    }
    if (metaMaps.length > 0) return metaMaps
    const roundMaps = (Array.isArray(matchData?.rounds) ? matchData.rounds : [])
      .map((r) => r?.map)
      .filter((m) => typeof m === 'string' && m.trim())
    return [...new Set(roundMaps)]
  }, [isAggregateMode, matchData])

  const defaultMap = availableMaps[0] || 'Pearl'
  const defaultSide = useMemo(
    () =>
      isAggregateMode
        ? resolveAggregateDefaultSide(matchData)
        : resolveInitialSide(matchData, defaultMap),
    [isAggregateMode, matchData, defaultMap],
  )

  const [selectedMap, setSelectedMap] = useState(defaultMap)
  const [selectedSide, setSelectedSide] = useState(defaultSide)
  const [selectedSniperId, setSelectedSniperId] = useState('ALL')
  const [selectedWeapon, setSelectedWeapon] = useState('ALL')
  const [selectedEconomyTier, setSelectedEconomyTier] = useState('ALL')
  const [selectedAngleType, setSelectedAngleType] = useState('ALL')
  const [selectedTimingWindow, setSelectedTimingWindow] = useState('ALL')
  const [selectedPhase, setSelectedPhase] = useState('ALL')
  const [selectedEconomy, setSelectedEconomy] = useState('ALL')
  const [selectedRoundKey, setSelectedRoundKey] = useState(null)
  const [mapViewMode, setMapViewMode] = useState('replay') // 'all' | 'replay'
  const [is3D, setIs3D] = useState(true)

  const [filtersOpen, setFiltersOpen] = useState(false)
  const [importMenuOpen, setImportMenuOpen] = useState(false)
  const [datasetMenuOpen, setDatasetMenuOpen] = useState(false)
  const [importError, setImportError] = useState(null)
  const [isDraggingSeries, setIsDraggingSeries] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [hoveredMilestoneKey, setHoveredMilestoneKey] = useState(null)

  // Timeline playback state (keyed by active round so round switches start cleanly at utilityTimeSec)
  const [isPlaying, setIsPlaying] = useState(false)
  const [speedIndex, setSpeedIndex] = useState(DEFAULT_SPEED_INDEX)
  const [timelineState, setTimelineState] = useState({ roundKey: null, time: 0 })
  const handleScoutModeChange = useCallback((nextMode) => {
    const normalizedMode = normalizeScoutMode(nextMode)
    if (normalizedMode === scoutMode) return
    if (isAggregateMode && normalizedMode === 'self') {
      onSelfScoutCloud9?.()
      return
    }
    if (isAggregateMode && normalizedMode === 'opponent') {
      onTrySample?.(getMibrAggregatePayload())
      return
    }
    setIsPlaying(false)
    setSelectedSniperId('ALL')
    setSelectedRoundKey(null)
    setScoutMode(normalizedMode)
  }, [isAggregateMode, onSelfScoutCloud9, onTrySample, scoutMode])

  const filtersRef = useRef(null)
  const importMenuRef = useRef(null)
  const datasetMenuRef = useRef(null)
  const seriesFileInputRef = useRef(null)
  const importModeRef = useRef('append')
  const seriesDragDepthRef = useRef(0)
  const scrubberRef = useRef(null)
  const draggingRef = useRef(false)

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

  // Apply Sniper, Angle Type, Timing Window, Phase, and Hero-Drop pre-filter before invoking matchAnalytics.js
  // (matchAnalytics.js filters internally by map, side, weaponFilter, and economyTier)
  const scopedMatchData = useMemo(() => {
    const allRounds = Array.isArray(matchData?.rounds) ? matchData.rounds : []
    const expectedPhase =
      selectedPhase === 'ALL' ? 'ALL' : normalizePhaseToken(selectedPhase)
    const subset = allRounds.filter((round) => {
      if (selectedSniperId !== 'ALL' && round?.sniperId !== selectedSniperId) return false
      if (
        expectedPhase !== 'ALL' &&
        resolveRoundCanonicalPhase(round) !== expectedPhase
      ) {
        return false
      }
      if (selectedEconomy !== 'ALL' && norm(round?.economy) !== norm(selectedEconomy)) return false
      if (
        selectedAngleType !== 'ALL' &&
        resolveRoundAngleInfo(round)?.angleType !== selectedAngleType
      ) {
        return false
      }
      if (
        selectedTimingWindow !== 'ALL' &&
        resolveTimingBucketId(round) !== selectedTimingWindow
      ) {
        return false
      }
      return true
    })
    return { ...matchData, rounds: subset }
  }, [
    matchData,
    selectedSniperId,
    selectedPhase,
    selectedEconomy,
    selectedAngleType,
    selectedTimingWindow,
  ])

  const mapSidePreAngleRounds = useMemo(() => {
    const allRounds = Array.isArray(matchData?.rounds) ? matchData.rounds : []
    const expectedPhase =
      selectedPhase === 'ALL' ? 'ALL' : normalizePhaseToken(selectedPhase)
    return allRounds.filter((round) => {
      if (norm(round?.map) !== norm(selectedMap)) return false
      if (selectedSide !== 'ALL' && norm(round?.side) !== norm(selectedSide)) return false
      if (selectedSniperId !== 'ALL' && round?.sniperId !== selectedSniperId) return false
      if (
        expectedPhase !== 'ALL' &&
        resolveRoundCanonicalPhase(round) !== expectedPhase
      ) {
        return false
      }
      if (selectedEconomy !== 'ALL' && norm(round?.economy) !== norm(selectedEconomy)) return false
      if (
        selectedTimingWindow !== 'ALL' &&
        resolveTimingBucketId(round) !== selectedTimingWindow
      ) {
        return false
      }
      return true
    })
  }, [
    matchData,
    selectedMap,
    selectedSide,
    selectedSniperId,
    selectedPhase,
    selectedEconomy,
    selectedTimingWindow,
  ])

  const mapSidePreTimingRounds = useMemo(() => {
    const allRounds = Array.isArray(matchData?.rounds) ? matchData.rounds : []
    const expectedPhase =
      selectedPhase === 'ALL' ? 'ALL' : normalizePhaseToken(selectedPhase)
    return allRounds.filter((round) => {
      if (norm(round?.map) !== norm(selectedMap)) return false
      if (selectedSide !== 'ALL' && norm(round?.side) !== norm(selectedSide)) return false
      if (selectedSniperId !== 'ALL' && round?.sniperId !== selectedSniperId) return false
      if (
        expectedPhase !== 'ALL' &&
        resolveRoundCanonicalPhase(round) !== expectedPhase
      ) {
        return false
      }
      if (selectedEconomy !== 'ALL' && norm(round?.economy) !== norm(selectedEconomy)) return false
      if (
        selectedAngleType !== 'ALL' &&
        resolveRoundAngleInfo(round)?.angleType !== selectedAngleType
      ) {
        return false
      }
      if (selectedWeapon !== 'ALL' && getRoundSniperWeapon(round) !== selectedWeapon) return false
      if (selectedEconomyTier !== 'ALL' && getRoundEconomyTier(round) !== selectedEconomyTier) {
        return false
      }
      return true
    })
  }, [
    matchData,
    selectedMap,
    selectedSide,
    selectedSniperId,
    selectedPhase,
    selectedEconomy,
    selectedAngleType,
    selectedWeapon,
    selectedEconomyTier,
  ])

  const mapSideBaseRounds = useMemo(() => {
    const rounds = Array.isArray(scopedMatchData?.rounds) ? scopedMatchData.rounds : []
    return rounds.filter(
      (r) =>
        norm(r?.map) === norm(selectedMap) &&
        (selectedSide === 'ALL' || norm(r?.side) === norm(selectedSide)),
    )
  }, [scopedMatchData, selectedMap, selectedSide])

  const weaponCounts = useMemo(() => {
    const scoped =
      selectedEconomyTier === 'ALL'
        ? mapSideBaseRounds
        : mapSideBaseRounds.filter((r) => getRoundEconomyTier(r) === selectedEconomyTier)
    const counts = { ALL: scoped.length }
    CANONICAL_SNIPER_WEAPONS.forEach((weapon) => {
      counts[weapon] = scoped.filter((r) => getRoundSniperWeapon(r) === weapon).length
    })
    return counts
  }, [mapSideBaseRounds, selectedEconomyTier])

  const economyTierCounts = useMemo(() => {
    const scoped =
      selectedWeapon === 'ALL'
        ? mapSideBaseRounds
        : mapSideBaseRounds.filter((r) => getRoundSniperWeapon(r) === selectedWeapon)
    const counts = { ALL: scoped.length }
    CANONICAL_ECONOMY_TIERS.forEach((tier) => {
      counts[tier] = scoped.filter((r) => getRoundEconomyTier(r) === tier).length
    })
    return counts
  }, [mapSideBaseRounds, selectedWeapon])

  const angleCounts = useMemo(() => {
    const scoped = mapSidePreAngleRounds.filter((r) => {
      if (selectedWeapon !== 'ALL' && getRoundSniperWeapon(r) !== selectedWeapon) return false
      if (selectedEconomyTier !== 'ALL' && getRoundEconomyTier(r) !== selectedEconomyTier) {
        return false
      }
      return true
    })
    const counts = { ALL: scoped.length, aggressive: 0, passive: 0, off_angle: 0 }
    scoped.forEach((r) => {
      const t = resolveRoundAngleInfo(r)?.angleType
      if (t && t in counts) counts[t] += 1
    })
    return counts
  }, [mapSidePreAngleRounds, selectedWeapon, selectedEconomyTier])

  const analyticsFilters = useMemo(
    () => ({
      map: selectedMap,
      side: selectedSide,
      weaponFilter: selectedWeapon,
      economyTier: selectedEconomyTier,
    }),
    [selectedMap, selectedSide, selectedWeapon, selectedEconomyTier],
  )

  const filteredRounds = useMemo(() => {
    return mapSideBaseRounds
      .filter((r) => {
        if (selectedWeapon !== 'ALL' && getRoundSniperWeapon(r) !== selectedWeapon) return false
        if (selectedEconomyTier !== 'ALL' && getRoundEconomyTier(r) !== selectedEconomyTier) {
          return false
        }
        return true
      })
      .sort((a, b) => a.roundNumber - b.roundNumber)
  }, [mapSideBaseRounds, selectedWeapon, selectedEconomyTier])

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
  const openingDuels = useMemo(
    () => getOpeningDuelSummary(scopedMatchData, analyticsFilters),
    [scopedMatchData, analyticsFilters],
  )
  const operatorSplit = useMemo(
    () => getOperatorSplit(scopedMatchData, analyticsFilters),
    [scopedMatchData, analyticsFilters],
  )
  const weaponBreakdown = useMemo(
    () =>
      getSniperWeaponBreakdown(scopedMatchData, {
        map: selectedMap,
        side: selectedSide,
        weaponFilter: 'ALL',
        economyTier: selectedEconomyTier,
      }),
    [scopedMatchData, selectedMap, selectedSide, selectedEconomyTier],
  )
  const economyBreakdown = useMemo(
    () =>
      getEconomyTierBreakdown(scopedMatchData, {
        map: selectedMap,
        side: selectedSide,
        weaponFilter: selectedWeapon,
        economyTier: 'ALL',
      }),
    [scopedMatchData, selectedMap, selectedSide, selectedWeapon],
  )
  const angleSummary = useMemo(
    () =>
      getAngleSummary(
        { ...matchData, rounds: mapSidePreAngleRounds },
        {
          map: selectedMap,
          side: selectedSide,
          weaponFilter: selectedWeapon,
          economyTier: selectedEconomyTier,
        },
      ),
    [matchData, mapSidePreAngleRounds, selectedMap, selectedSide, selectedWeapon, selectedEconomyTier],
  )
  const timingSummary = useMemo(
    () =>
      getTimingSummary(
        { ...matchData, rounds: mapSidePreTimingRounds },
        {
          map: selectedMap,
          side: selectedSide,
          weaponFilter: selectedWeapon,
          economyTier: selectedEconomyTier,
        },
      ),
    [matchData, mapSidePreTimingRounds, selectedMap, selectedSide, selectedWeapon, selectedEconomyTier],
  )
  const opNoun = getScopedRoundNoun(filteredRounds, selectedWeapon)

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

  // Close filters, import, & dataset switcher menus on outside click / Escape
  useEffect(() => {
    const onDocClick = (e) => {
      if (filtersOpen && filtersRef.current && !filtersRef.current.contains(e.target)) {
        setFiltersOpen(false)
      }
      if (importMenuOpen && importMenuRef.current && !importMenuRef.current.contains(e.target)) {
        setImportMenuOpen(false)
      }
      if (datasetMenuOpen && datasetMenuRef.current && !datasetMenuRef.current.contains(e.target)) {
        setDatasetMenuOpen(false)
      }
    }
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setFiltersOpen(false)
        setImportMenuOpen(false)
        setDatasetMenuOpen(false)
      }
    }
    document.addEventListener('click', onDocClick)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('click', onDocClick)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [filtersOpen, importMenuOpen, datasetMenuOpen])

  const handleSeriesFilesSelected = useCallback(
    async (inputFiles, mode = 'auto') => {
      const list = Array.from(inputFiles || []).filter(Boolean)
      if (list.length === 0) return

      setImportMenuOpen(false)
      setDatasetMenuOpen(false)
      setImportError(null)
      const res = await importMatchFiles(list)
      if (!res.ok) {
        setImportError({ title: res.title, detail: res.detail })
        return
      }

      const currentIsSample = Boolean(
        payload?.data?.meta?.isSynthetic || isAggregateCaseStudyData(payload?.data),
      )
      const currentTeam = payload?.data?.meta?.opponentTeam || ''
      const matchesSameTeam =
        !currentIsSample &&
        res.payloads.every((p) => areSameScoutedTeam(currentTeam, p.data?.meta?.opponentTeam))

      const shouldAppend =
        mode === 'append' || (mode === 'auto' && list.length === 1 && matchesSameTeam)

      const merged = shouldAppend
        ? appendMatchesToSeries(payload, res.payloads)
        : aggregateSeriesMatches(res.payloads)

      if (!merged.payload) {
        setImportError({
          title: 'Unable to load match files',
          detail: 'No valid sniper match records were found in the selected files.',
        })
        return
      }

      saveLastImportedMatch(merged.payload)
      onSeriesPayload?.(merged.payload)
    },
    [payload, onSeriesPayload],
  )

  // Drag-and-drop multi-file support directly on the Tactical Board
  useEffect(() => {
    const hasFiles = (e) =>
      Boolean(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'))

    const onDragEnter = (e) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      seriesDragDepthRef.current += 1
      setIsDraggingSeries(true)
    }
    const onDragOver = (e) => {
      if (!hasFiles(e)) return
      e.preventDefault()
    }
    const onDragLeave = (e) => {
      if (!hasFiles(e)) return
      seriesDragDepthRef.current = Math.max(0, seriesDragDepthRef.current - 1)
      if (seriesDragDepthRef.current === 0) setIsDraggingSeries(false)
    }
    const onDrop = (e) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      seriesDragDepthRef.current = 0
      setIsDraggingSeries(false)
      const files = Array.from(e.dataTransfer?.files || [])
      if (files.length > 0) handleSeriesFilesSelected(files, 'auto')
    }

    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [handleSeriesFilesSelected])

  const activeCounterPlay = useMemo(
    () => getActiveCounterPlay(scopedMatchData, analyticsFilters, selectedRound),
    [scopedMatchData, analyticsFilters, selectedRound],
  )
  const counterPlayDisplay = useMemo(
    () => resolveCounterPlayDisplay(activeCounterPlay),
    [activeCounterPlay],
  )

  const mapMeta = useMemo(() => {
    if (!selectedMap) return valorantMaps.Pearl || null
    if (valorantMaps[selectedMap]) return valorantMaps[selectedMap]
    const needle = norm(selectedMap)
    const entry = Object.entries(valorantMaps).find(([name]) => norm(name) === needle)
    return entry ? entry[1] : null
  }, [selectedMap])
  const hasZeroMatches = filteredRounds.length === 0
  const selfScoutSideRoundCount = (Array.isArray(matchData?.rounds) ? matchData.rounds : [])
    .filter((round) => norm(round?.map) === norm(selectedMap) && norm(round?.side) === norm(selectedSide))
    .length
  const showSelfScoutEmptyNotice =
    scoutMode === 'self' &&
    !isAggregateMode &&
    ['attack', 'defense'].includes(norm(selectedSide)) &&
    selfScoutSideRoundCount === 0
  const scoutedTeamName =
    matchData?.meta?.teamName || matchData?.teamName || matchData?.meta?.opponentTeam || 'Unknown Team'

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

  // Jump to the round behind a claim, relaxing only the filters that would hide it
  const inspectRound = useCallback(
    (round) => {
      if (!round) return
      setSelectedMap(availableMaps.find((m) => norm(m) === norm(round.map)) || round.map)
      if (selectedSide !== 'ALL') setSelectedSide(norm(round.side))
      if (selectedSniperId !== 'ALL' && round.sniperId !== selectedSniperId) {
        setSelectedSniperId('ALL')
      }
      if (selectedWeapon !== 'ALL' && getRoundSniperWeapon(round) !== selectedWeapon) {
        setSelectedWeapon('ALL')
      }
      if (
        selectedEconomyTier !== 'ALL' &&
        getRoundEconomyTier(round) !== selectedEconomyTier
      ) {
        setSelectedEconomyTier('ALL')
      }
      if (
        selectedAngleType !== 'ALL' &&
        resolveRoundAngleInfo(round)?.angleType !== selectedAngleType
      ) {
        setSelectedAngleType('ALL')
      }
      if (
        selectedTimingWindow !== 'ALL' &&
        resolveTimingBucketId(round) !== selectedTimingWindow
      ) {
        setSelectedTimingWindow('ALL')
      }
      if (
        selectedPhase !== 'ALL' &&
        resolveRoundCanonicalPhase(round) !== normalizePhaseToken(selectedPhase)
      ) {
        setSelectedPhase('ALL')
      }
      if (selectedEconomy !== 'ALL' && norm(round.economy) !== norm(selectedEconomy)) {
        setSelectedEconomy('ALL')
      }
      handleSelectRound(round, true)
    },
    [
      availableMaps,
      selectedSide,
      selectedSniperId,
      selectedWeapon,
      selectedEconomyTier,
      selectedAngleType,
      selectedTimingWindow,
      selectedPhase,
      selectedEconomy,
      handleSelectRound,
    ],
  )

  const scrollToTop = useCallback(() => {
    if (typeof window === 'undefined') return
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top: 0, behavior: prefersReduced ? 'auto' : 'smooth' })
  }, [])

  const scrollToTopIfScrolled = useCallback(() => {
    if (typeof window === 'undefined' || window.scrollY < 120) return
    scrollToTop()
  }, [scrollToTop])

  const scrollToBreakdown = useCallback(() => {
    const el = document.getElementById('scouting-breakdown')
    if (!el) return
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'start' })
  }, [])

  const inspectFromBreakdown = useCallback(
    (round) => {
      inspectRound(round)
      scrollToTopIfScrolled()
    },
    [inspectRound, scrollToTopIfScrolled],
  )

  const inspectFromBrief = useCallback(
    (round) => {
      setExportOpen(false)
      inspectRound(round)
      scrollToTopIfScrolled()
    },
    [inspectRound, scrollToTopIfScrolled],
  )

  const calloutSource = selectedRound
    ? getCounterPlayGroups(filteredRounds).find((group) =>
        group.rounds.some((round) => getRoundKey(round) === activeRoundKey),
      )
    : null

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
    setSelectedWeapon('ALL')
    setSelectedEconomyTier('ALL')
    setSelectedAngleType('ALL')
    setSelectedTimingWindow('ALL')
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

  const handleChangeMapViewMode = useCallback(
    (nextMode) => {
      if (nextMode === 'all') {
        setIsPlaying(false)
        setMapViewMode('all')
        return
      }
      setMapViewMode('replay')
      if (!selectedRound && filteredRounds.length > 0) {
        const fallback = heroDropRounds[0] || filteredRounds[0]
        handleSelectRound(fallback, true)
      }
    },
    [filteredRounds, heroDropRounds, selectedRound, handleSelectRound],
  )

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

  const aggregateView = useMemo(
    () => (isAggregateMode ? buildAggregateBoardView(matchData, selectedSide, selectedMap) : null),
    [isAggregateMode, matchData, selectedSide, selectedMap],
  )

  const exportParams = useMemo(() => {
    if (isAggregateMode && aggregateView) {
      return {
        matchData,
        filters: {
          map: aggregateView.mapName,
          side: selectedSide === 'attack' || selectedSide === 'defense' ? selectedSide : 'defense',
          sniperId: 'ALL',
          weaponFilter: 'ALL',
          economyTier: 'ALL',
          timingWindow: 'ALL',
          phase: 'ALL',
          economy: 'ALL',
        },
        kpis: aggregateView.kpis,
        filteredRounds: [],
        sniperMap: {},
      }
    }
    return {
      matchData,
      filters: {
        map: selectedMap,
        side: selectedSide,
        sniperId: selectedSniperId,
        weaponFilter: selectedWeapon,
        economyTier: selectedEconomyTier,
        timingWindow: selectedTimingWindow,
        phase: selectedPhase,
        economy: selectedEconomy,
      },
      kpis,
      filteredRounds,
      sniperMap,
    }
  }, [
    isAggregateMode,
    aggregateView,
    matchData,
    selectedMap,
    selectedSide,
    selectedSniperId,
    selectedWeapon,
    selectedEconomyTier,
    selectedTimingWindow,
    selectedPhase,
    selectedEconomy,
    kpis,
    filteredRounds,
    sniperMap,
  ])

  const activeFiltersCount =
    (selectedWeapon !== 'ALL' ? 1 : 0) +
    (selectedEconomyTier !== 'ALL' ? 1 : 0) +
    (selectedAngleType !== 'ALL' ? 1 : 0) +
    (selectedPhase !== 'ALL' ? 1 : 0) +
    (selectedEconomy !== 'ALL' ? 1 : 0) +
    (selectedSide === 'ALL' ? 1 : 0)

  const sideDisplayLabel =
    selectedSide === 'attack'
      ? 'Attack'
      : selectedSide === 'defense'
        ? 'Defense'
        : 'All sides'

  const activeFilterTags = [
    selectedSniperId !== 'ALL'
      ? sniperMap[selectedSniperId]?.name || selectedSniperId
      : null,
    selectedWeapon !== 'ALL' ? SNIPER_WEAPON_LABELS[selectedWeapon] : null,
    selectedEconomyTier !== 'ALL' ? ECONOMY_TIER_LABELS[selectedEconomyTier] : null,
    selectedAngleType !== 'ALL' ? ANGLE_LABELS[selectedAngleType] : null,
    selectedTimingWindow !== 'ALL' ? TIMING_FILTER_LABELS[selectedTimingWindow] : null,
    selectedPhase !== 'ALL' ? formatPhaseLabel(selectedPhase) : null,
    selectedEconomy !== 'ALL'
      ? selectedEconomy === 'hero-drop'
        ? 'Hero-Drop'
        : 'Full Buy'
      : null,
  ].filter(Boolean)

  const progressPct =
    timeline.durationSec > 0
      ? Math.max(0, Math.min(100, (currentTime / timeline.durationSec) * 100))
      : 0

  const opponentTeam = scoutedTeamName
  const isSynthetic = Boolean(matchData?.meta?.isSynthetic)
  const matchCount =
    Number.isInteger(matchData?.meta?.matchCount) && matchData.meta.matchCount > 0
      ? matchData.meta.matchCount
      : Array.isArray(matchData?.meta?.matches) && matchData.meta.matches.length > 0
        ? matchData.meta.matches.length
        : 1
  const selectedSniper = selectedRound ? sniperMap[selectedRound.sniperId] : null
  const activeWeapon = selectedRound ? getRoundSniperWeapon(selectedRound) : 'operator'
  const activeWeaponLabel = SNIPER_WEAPON_LABELS[activeWeapon] || 'Operator'
  const activeEconomyTier = selectedRound ? getRoundEconomyTier(selectedRound) : 'full_buy'
  const activeEconomyTierLabel = ECONOMY_TIER_LABELS[activeEconomyTier] || 'Full Buy'
  const activeEscapeLabel = selectedRound?.escapeProfile?.label || null
  const activeAngleInfo = selectedRound ? resolveRoundAngleInfo(selectedRound) : null
  const scopedFilterLabel =
    selectedWeapon === 'ALL' ? 'Sniper' : SNIPER_WEAPON_LABELS[selectedWeapon] || 'Sniper'
  const activeSniperFilter = selectedSniperId === 'ALL' ? null : sniperMap[selectedSniperId]
  const activeSniperLabel = activeSniperFilter
    ? `${activeSniperFilter.name} (${activeSniperFilter.agent})`
    : 'All snipers'
  const keptWeaponName = selectedRound?.heroDrop?.keptWeapon || 'Sheriff'
  const keptWeaponIcon = valorantWeapons[keptWeaponName] || valorantWeapons.Sheriff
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
    <div className="relative min-h-screen flex bg-[#041120] text-[#D3E4F8] overflow-x-hidden">
      {/* Deep ocean underwater gradient backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          background:
            'radial-gradient(ellipse 75% 58% at 90% -4%, rgba(62, 206, 236, 0.22) 0%, rgba(20, 118, 168, 0.24) 28%, rgba(7, 50, 88, 0.65) 60%, #041120 100%), linear-gradient(165deg, #041C30 0%, #041120 58%, #020E1C 100%)',
        }}
      />

      {/* Signature Left Vertical Filigree Border Strip (continuous full page height) */}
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

      {/* Main Content Shell: Two-Section Vertical Layout */}
      <div className="relative z-10 flex-1 flex flex-col min-h-screen min-w-0 pl-[36px]">
        {/* SCREEN 1: Uncluttered first viewport — min-h-screen (never hard-clips vertically) */}
        <div
          id="tactical-board"
          className={isAggregateMode ? 'flex flex-col' : 'min-h-screen flex flex-col justify-between'}
        >
          {/* Top Navigation Bar */}
          <header className="shrink-0 w-full border-b border-white/10">
          <div className="w-full max-w-[1440px] mx-auto px-5 md:px-8 h-11 py-1.5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-5 min-w-0">
              <button
                type="button"
                onClick={onReturnToImport}
                className="inline-flex items-center gap-2 text-white hover:text-[#6BF0CC] transition-colors cursor-pointer shrink-0"
                aria-label="Return to Parallax landing"
              >
                <span className="font-logo text-[22px] md:text-[26px] font-semibold leading-none tracking-[-0.02em]">
                  parallax
                </span>
                <svg
                  width="20"
                  height="12"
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

              <div ref={datasetMenuRef} className="relative flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={datasetMenuOpen}
                  onClick={() => {
                    setFiltersOpen(false)
                    setImportMenuOpen(false)
                    setDatasetMenuOpen((prev) => !prev)
                  }}
                  className="inline-flex items-center gap-1.5 text-sm sm:text-base font-bold text-white hover:text-[#6BF0CC] transition-colors cursor-pointer min-w-0 rounded focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#5EEAD4]"
                >
                  <span className="truncate">
                    {isAggregateMode
                      ? `${matchData?.teamName || matchData?.meta?.teamName || 'MIBR'} · VCT`
                      : isSyntheticSelfDemo
                        ? 'Self-Scout Demo'
                        : opponentTeam}
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-[#8EA4BE] shrink-0 transition-transform duration-150 ${
                      datasetMenuOpen ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {!isAggregateMode && matchCount > 1 && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#5EEAD4]/10 border border-[#5EEAD4]/25 text-[10px] font-semibold tracking-wider text-[#5EEAD4] uppercase whitespace-nowrap tabular-nums">
                    {`${matchCount}-Match Series`}
                  </span>
                )}
                {isAggregateMode ? (
                  <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded bg-[#006B58]/25 border border-[#5EEAD4]/35 text-[10px] font-semibold tracking-wider text-[#6BF0CC] uppercase whitespace-nowrap tabular-nums">
                    VCT Aggregate
                  </span>
                ) : isSyntheticSelfDemo ? (
                  <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded bg-[#0E497B]/40 border border-[#96C4FE]/25 text-[10px] font-semibold tracking-wider text-[#96C4FE] uppercase whitespace-nowrap tabular-nums">
                    Synthetic Demo
                  </span>
                ) : (
                  isSynthetic && (
                    <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded bg-[#0E497B]/40 border border-[#96C4FE]/25 text-[10px] font-semibold tracking-wider text-[#96C4FE] uppercase whitespace-nowrap tabular-nums">
                      Sample Data
                    </span>
                  )
                )}
                {scoutMode === 'self' && (
                  <span className="hidden sm:inline-flex items-center text-[10px] font-semibold tracking-[0.14em] text-[#A7DCCD] uppercase whitespace-nowrap">
                    Self-Scout
                  </span>
                )}

                {datasetMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Switch scouting dataset"
                    className="absolute left-0 top-full mt-2 w-80 rounded-xl bg-[#091E33]/95 backdrop-blur-md border border-[#8AB8F1]/25 shadow-2xl p-1.5 z-50 flex flex-col gap-1"
                  >
                    <span className="px-3 pt-2 pb-0.5 text-[10px] font-semibold tracking-[0.14em] uppercase text-[#8FA5BA]">
                      Opponent Scout (Real VCT)
                    </span>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setDatasetMenuOpen(false)
                        if (!isRealMibrAggregate) {
                          setScoutMode('opponent')
                          onTrySample?.(getMibrAggregatePayload())
                        }
                      }}
                      className={`w-full flex items-start justify-between gap-2.5 px-3 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                        isRealMibrAggregate
                          ? 'bg-[#133252]/90 text-white'
                          : 'text-[#E7F2FF] hover:bg-[#133252]'
                      }`}
                    >
                      <span className="flex flex-col min-w-0">
                        <span className="text-xs sm:text-sm font-semibold">
                          {mibrSummary
                            ? `MIBR · ${mibrSummary.matchCount}-Match VCT Series`
                            : 'MIBR · VCT Series'}
                        </span>
                        <span className="text-[11px] text-[#8FA5BA] tabular-nums">
                          {mibrSummary
                            ? `${mibrSummary.seriesCount} series · ${mibrSummary.totalSniperRounds} sniper rds · ${mibrSummary.mapCount} maps`
                            : 'Real VCT aggregate report'}
                        </span>
                      </span>
                      {isRealMibrAggregate && (
                        <Check className="w-4 h-4 text-[#5EEAD4] shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                    </button>

                    {cloud9VctPayload && cloud9Summary && (
                      <>
                        <span className="px-3 pt-2 pb-0.5 text-[10px] font-semibold tracking-[0.14em] uppercase text-[#8FA5BA]">
                          Self-Scout (Real VCT)
                        </span>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setDatasetMenuOpen(false)
                            if (!isRealCloud9Aggregate) {
                              setScoutMode('self')
                              onTrySample?.(cloud9VctPayload)
                            }
                          }}
                          className={`w-full flex items-start justify-between gap-2.5 px-3 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                            isRealCloud9Aggregate
                              ? 'bg-[#133252]/90 text-white'
                              : 'text-[#E7F2FF] hover:bg-[#133252]'
                          }`}
                        >
                          <span className="flex flex-col min-w-0">
                            <span className="text-xs sm:text-sm font-semibold">
                              {`Cloud9 · ${cloud9Summary.matchCount}-Match VCT Series`}
                            </span>
                            <span className="text-[11px] text-[#8FA5BA] tabular-nums">
                              {`${cloud9Summary.seriesCount} series · ${cloud9Summary.totalSniperRounds} sniper rds · ${cloud9Summary.mapCount} maps`}
                            </span>
                          </span>
                          {isRealCloud9Aggregate && (
                            <Check className="w-4 h-4 text-[#5EEAD4] shrink-0 mt-0.5" aria-hidden="true" />
                          )}
                        </button>
                      </>
                    )}

                    <span className="px-3 pt-2 pb-0.5 text-[10px] font-semibold tracking-[0.14em] uppercase text-[#8FA5BA]">
                      Self-Scout Demo (Synthetic)
                    </span>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setDatasetMenuOpen(false)
                        if (!isSyntheticSelfDemo) {
                          setScoutMode('self')
                          onTrySample?.(getSyntheticSelfScoutDemoPayload())
                        }
                      }}
                      className={`w-full flex items-start justify-between gap-2.5 px-3 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                        isSyntheticSelfDemo
                          ? 'bg-[#133252]/90 text-white'
                          : 'text-[#E7F2FF] hover:bg-[#133252]'
                      }`}
                    >
                      <span className="flex flex-col min-w-0">
                        <span className="text-xs sm:text-sm font-semibold">Self-Scout Demo · 2-Match Series</span>
                        <span className="text-[11px] text-[#8FA5BA]">
                          Synthetic Cloud9 self-scouting workflow (interactive replay)
                        </span>
                      </span>
                      {isSyntheticSelfDemo && (
                        <Check className="w-4 h-4 text-[#5EEAD4] shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                    </button>

                    <span className="px-3 pt-2 pb-0.5 text-[10px] font-semibold tracking-[0.14em] uppercase text-[#8FA5BA]">
                      Opponent Sandbox (Synthetic)
                    </span>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setDatasetMenuOpen(false)
                        if (!(isSynthetic && !isAggregateMode && !isSyntheticSelfDemo)) {
                          setScoutMode('opponent')
                          onTrySample?.(getSampleMatchPayload())
                        }
                      }}
                      className={`w-full flex items-start justify-between gap-2.5 px-3 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                        isSynthetic && !isAggregateMode && !isSyntheticSelfDemo
                          ? 'bg-[#133252]/90 text-white'
                          : 'text-[#E7F2FF] hover:bg-[#133252]'
                      }`}
                    >
                      <span className="flex flex-col min-w-0">
                        <span className="text-xs sm:text-sm font-semibold">Team Vesper</span>
                        <span className="text-[11px] text-[#8FA5BA]">
                          Synthetic opponent round replay (Pearl &amp; Ascent)
                        </span>
                      </span>
                      {isSynthetic && !isAggregateMode && !isSyntheticSelfDemo && (
                        <Check className="w-4 h-4 text-[#5EEAD4] shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                    </button>

                    <div className="h-px bg-white/10 my-0.5" aria-hidden="true" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        importModeRef.current = 'replace'
                        setDatasetMenuOpen(false)
                        seriesFileInputRef.current?.click()
                      }}
                      className="w-full flex items-start gap-2.5 px-3 py-2 rounded-lg text-left text-xs sm:text-sm font-medium text-[#D3E4F8] hover:text-[#6BF0CC] hover:bg-[#133252] transition-colors cursor-pointer"
                    >
                      <Plus className="w-4 h-4 text-[#5EEAD4] shrink-0 mt-0.5" aria-hidden="true" />
                      <span className="flex flex-col min-w-0">
                        <span>Import local GRID file</span>
                        <span className="text-[11px] text-[#8FA5BA] font-normal">
                          Scout any opponent or self-scout real Cloud9 matches locally
                        </span>
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-4 shrink-0">
              <div ref={importMenuRef} className="relative">
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={importMenuOpen}
                  onClick={() => {
                    setFiltersOpen(false)
                    setImportMenuOpen((prev) => !prev)
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs sm:text-sm font-medium text-[#D3E4F8] hover:text-[#6BF0CC] transition-colors cursor-pointer"
                >
                  <span className="hidden sm:inline">Import match</span>
                  <Upload className="w-4 h-4" aria-hidden="true" />
                </button>

                {importMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Match and series upload options"
                    className="absolute right-0 top-full mt-2 w-64 rounded-xl bg-[#091E33]/95 backdrop-blur-md border border-[#8AB8F1]/25 shadow-2xl p-1.5 z-50 flex flex-col gap-1"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        importModeRef.current = 'append'
                        setImportMenuOpen(false)
                        seriesFileInputRef.current?.click()
                      }}
                      className="w-full flex items-start gap-2.5 px-3 py-2 rounded-lg text-left text-xs sm:text-sm font-medium text-[#E7F2FF] hover:bg-[#133252] transition-colors cursor-pointer"
                    >
                      <Plus className="w-4 h-4 text-[#5EEAD4] shrink-0 mt-0.5" aria-hidden="true" />
                      <span className="flex flex-col min-w-0">
                        <span>{isAggregateMode ? 'Import local GRID match(es)' : 'Add match to series'}</span>
                        <span className="text-[11px] text-[#8FA5BA] font-normal">
                          {isAggregateMode
                            ? 'Open round-by-round local replay'
                            : 'Append 1+ .json maps cleanly'}
                        </span>
                      </span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        importModeRef.current = 'replace'
                        setImportMenuOpen(false)
                        seriesFileInputRef.current?.click()
                      }}
                      className="w-full flex items-start gap-2.5 px-3 py-2 rounded-lg text-left text-xs sm:text-sm font-medium text-[#E7F2FF] hover:bg-[#133252] transition-colors cursor-pointer"
                    >
                      <Layers className="w-4 h-4 text-[#8AB8F1] shrink-0 mt-0.5" aria-hidden="true" />
                      <span className="flex flex-col min-w-0">
                        <span>Import new match(es)</span>
                        <span className="text-[11px] text-[#8FA5BA] font-normal">
                          Select 1 or multiple .json files
                        </span>
                      </span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setImportMenuOpen(false)
                        onReturnToImport?.()
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left text-xs sm:text-sm font-medium text-[#9FB2C5] hover:text-white hover:bg-[#133252] transition-colors cursor-pointer"
                    >
                      <Upload className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Return to landing screen</span>
                    </button>
                  </div>
                )}

                <input
                  ref={seriesFileInputRef}
                  type="file"
                  accept=".json,.jsonl,application/json"
                  multiple
                  className="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(e) => {
                    const files = Array.from(e.target.files || [])
                    if (files.length > 0) {
                      handleSeriesFilesSelected(files, importModeRef.current)
                    }
                    e.target.value = ''
                  }}
                />
              </div>

              <button
                type="button"
                onClick={() => setGuideOpen(true)}
                className="inline-flex items-center px-2.5 py-1.5 rounded-md text-xs sm:text-sm font-medium text-[#D3E4F8] hover:text-[#6BF0CC] transition-colors cursor-pointer"
              >
                File guide
              </button>

              <button
                type="button"
                aria-haspopup="dialog"
                aria-expanded={exportOpen}
                onClick={() => {
                  setFiltersOpen(false)
                  setExportOpen(true)
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs sm:text-sm font-medium text-[#D3E4F8] hover:text-[#6BF0CC] transition-colors cursor-pointer"
              >
                <span>Export</span>
                <Share className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </header>

        {isAggregateMode && aggregateView ? (
          <main className="w-full max-w-[1440px] mx-auto px-5 md:px-8 pt-6 pb-8 grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
            {/* Left Column: VCT Match Scouting Header, Attack/Defense Tabs, KPI Strip, Hero-Drop & Countering Comp */}
            <section
              aria-label="VCT aggregate match scouting summary"
              className="lg:col-span-7 flex flex-col gap-5"
            >
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-baseline gap-2.5">
                    <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight leading-none flex flex-wrap items-center gap-1.5">
                      <span>{aggregateView.teamName}</span>
                      <span className="text-[#8EA4BE]" aria-hidden="true">·</span>
                      {availableMaps.length > 1 ? (
                        <label className="relative inline-flex items-center group cursor-pointer">
                          <span className="sr-only">Select aggregate map</span>
                          <select
                            aria-label="Map filter"
                            value={selectedMap}
                            onChange={(e) => setSelectedMap(e.target.value)}
                            className="appearance-none bg-transparent text-white hover:text-[#6BF0CC] pr-6 py-0.5 font-display text-2xl sm:text-3xl font-bold tracking-tight cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5EEAD4]/60 rounded"
                          >
                            {availableMaps.map((m) => (
                              <option key={m} value={m} className="bg-[#06182c] text-white text-sm font-sans">
                                {m}
                              </option>
                            ))}
                          </select>
                          <ChevronDown
                            className="w-4 h-4 text-[#8EA4BE] group-hover:text-[#6BF0CC] pointer-events-none absolute right-0.5 top-1/2 -translate-y-1/2"
                            aria-hidden="true"
                          />
                        </label>
                      ) : (
                        <span>{aggregateView.mapName}</span>
                      )}
                    </h1>
                    {aggregateView.opponentName && (
                      <span className="text-sm font-medium text-[#8EA4BE]">
                        vs {aggregateView.opponentName}
                      </span>
                    )}
                  </div>
                  <p className="text-xs sm:text-sm text-[#8EA4BE] tabular-nums">
                    {aggregateView.tournament} · {aggregateView.aggregateBreadth} · {aggregateView.sideLabel} ({aggregateView.kpis.totalOpRounds}{' '}
                    {pluralize(aggregateView.kpis.totalOpRounds, 'sniper round')} of{' '}
                    {aggregateView.kpis.totalSideRounds} played)
                  </p>
                </div>

                {/* Unboxed Attack / Defense Side Tabs matching Screen 1 */}
                <div className="flex flex-wrap items-center justify-end gap-x-6 gap-y-2 shrink-0">
                  <ScoutModeTabs scoutMode={scoutMode} onChange={handleScoutModeChange} />
                  <div role="tablist" aria-label="Side filter" className="inline-flex items-center gap-5 shrink-0">
                  {['attack', 'defense'].map((sideId) => {
                    const isSelected = selectedSide === sideId
                    const label = sideId === 'attack' ? 'Attack' : 'Defense'
                    const Icon = sideId === 'attack' ? Swords : Shield
                    const activeUnderline =
                      sideId === 'attack' ? 'bg-[#FF7B72]' : 'bg-[#6BF0CC]'
                    const iconColor =
                      sideId === 'attack'
                        ? isSelected
                          ? 'text-[#FF7B72]'
                          : 'text-slate-400 group-hover:text-slate-200'
                        : isSelected
                          ? 'text-[#6BF0CC]'
                          : 'text-slate-400 group-hover:text-slate-200'
                    return (
                      <button
                        key={sideId}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        onClick={() => setSelectedSide(sideId)}
                        className={`group relative pb-1.5 inline-flex items-center gap-1.5 text-sm font-semibold transition-colors cursor-pointer bg-transparent border-0 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#5EEAD4] ${
                          isSelected ? 'text-white' : 'text-slate-400 hover:text-slate-100'
                        }`}
                      >
                        <Icon className={`w-3.5 h-3.5 shrink-0 transition-colors ${iconColor}`} aria-hidden="true" />
                        <span>{label}</span>
                        {isSelected && (
                          <span
                            aria-hidden="true"
                            className={`absolute bottom-0 left-0 right-0 h-[2px] rounded-full ${activeUnderline}`}
                          />
                        )}
                      </button>
                    )
                  })}
                  </div>
                </div>
              </div>

              <KpiStrip
                kpis={aggregateView.kpis}
                opNoun="sniper round"
                weaponFilter="ALL"
                scoutMode={scoutMode}
              />

              {/* Hero-Drop / Weak Anchor Callout & Countering Comp Roster Line */}
              <div className="pt-2.5 border-t border-white/10 flex flex-col gap-2 text-xs sm:text-[13px]">
                <div className="flex flex-wrap items-baseline justify-between gap-2 tabular-nums">
                  <div className="flex flex-wrap items-baseline gap-2 min-w-0">
                    <span
                      aria-hidden="true"
                      className={`w-2 h-2 rounded-full shrink-0 self-center ${
                        aggregateView.heroDropSummary?.totalHeroDrops > 0
                          ? 'bg-[#EAB308]'
                          : 'bg-slate-500'
                      }`}
                    />
                    <span className="font-semibold text-white">
                      {scoutMode === 'self' ? 'Exposed Anchor Risk:' : 'Hero-drop weak anchor:'}
                    </span>
                    {aggregateView.heroDropSummary?.totalHeroDrops > 0 ? (
                      <span className="text-[#CBD5E1]">
                        {aggregateView.heroDropSummary.weakAnchorSites
                          .map((s) =>
                            s.map && String(aggregateView.mapName || '').trim().toLowerCase() === 'all maps'
                              ? `${s.area} (${s.map})`
                              : s.area,
                          )
                          .join(', ')}{' '}
                        ·{' '}
                        {aggregateView.heroDropSummary.downgradePatterns
                          .map(
                            (p) =>
                              `${p.dropperAgent} dropped ${p.droppedWeapon} → kept ${p.keptWeapon}`,
                          )
                          .join(', ')}
                      </span>
                    ) : (
                      <span className="text-[#8EA4BE]">
                        No Hero-Drop handoffs exposed on {aggregateView.sideLabel}
                      </span>
                    )}
                  </div>
                  {aggregateView.heroDropSummary?.totalHeroDrops > 0 && (
                    <span className="text-[11px] font-medium text-[#EAB308]/90 shrink-0">
                      {formatSample(
                        aggregateView.heroDropSummary.totalHeroDrops,
                        aggregateView.kpis.totalOpRounds,
                        'sniper round',
                      )}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-baseline gap-2 text-xs text-[#8EA4BE] tabular-nums">
                  <span className="font-semibold text-[#CBD5E1]">Countering Comp:</span>
                  {aggregateView.counterTeamAgents?.length > 0 ? (
                    <span className="text-white font-medium">
                      {aggregateView.counterTeamAgents.join(' · ')}
                    </span>
                  ) : (
                    <span>
                      Opposing 5-agent roster omitted in pre-parsed case study JSON (surface role requirements honestly)
                    </span>
                  )}
                </div>
              </div>
            </section>

            {/* Right Column: Calm GRID Compliance Card */}
            <aside
              aria-label="GRID data compliance and local replay options"
              className="lg:col-span-5 rounded-xl bg-[#07182B]/75 border border-white/10 p-5 flex flex-col gap-3.5"
            >
              <span className="text-[11px] font-semibold tracking-wider uppercase text-[#5EEAD4]/90">
                Aggregate VCT output · Local replay ready
              </span>
              <p className="text-xs sm:text-[13px] text-[#CBD5E1] leading-relaxed">
                Live aggregate scouting output from real VCT Americas GRID telemetry. Per
                GRID&apos;s hackathon data license, raw event logs aren&apos;t redistributed
                publicly—drop your local GRID file via Import match (or switch to Team Vesper)
                for frame-by-frame isometric replay.
              </p>
              <div className="pt-1 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => {
                    importModeRef.current = 'replace'
                    seriesFileInputRef.current?.click()
                  }}
                  className="bg-transparent border-0 p-0 text-[#5EEAD4] hover:text-white underline underline-offset-4 decoration-[#5EEAD4]/45 hover:decoration-white transition-colors cursor-pointer"
                >
                  Import local GRID JSON
                </button>
                <button
                  type="button"
                  onClick={() => onTrySample?.(getSampleMatchPayload())}
                  className="bg-transparent border-0 p-0 text-[#CBD5E1] hover:text-white underline underline-offset-4 decoration-white/25 hover:decoration-white transition-colors cursor-pointer"
                >
                  Open interactive replay (Team Vesper)
                </button>
              </div>
            </aside>
          </main>
        ) : (
        <>
        {showSelfScoutEmptyNotice && (
          <p
            role="status"
            className="w-full max-w-[1440px] mx-auto px-5 md:px-8 pt-3 text-xs sm:text-sm text-[#9FB3C8] tabular-nums"
          >
            No sniper rounds recorded for {scoutedTeamName} on {selectedMap} [{sideDisplayLabel}] in
            this match — switch sides or import additional {scoutedTeamName} matches for cross-series
            self-scouting.
          </p>
        )}
        {/* Screen 1 Middle: 2-Column Split (both columns aligned flush at the top) */}
        <main className="flex-1 min-h-0 w-full max-w-[1440px] mx-auto px-5 md:px-8 pt-3 pb-2 grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-7 items-stretch">
          {/* Left Column (lg:col-span-7): Map Stage, Filter Bar & Legend */}
          <section
            aria-label="Interactive tactical map"
            className="relative w-full h-full min-h-0 lg:col-span-7 flex flex-col justify-between gap-1.5 overflow-visible"
          >

            {/* Left Column Header: Unboxed Minimal 2-Row Alignment (relative z-20 stays above map viewport) */}
            <div className="relative z-20 shrink-0 w-full flex flex-col gap-1.5">
              {/* Row 1 — Primary Controls (borderless, evenly spaced) */}
              <div className="flex flex-wrap items-center justify-between gap-4 gap-y-1.5">
                <div className="flex flex-wrap items-center gap-6 gap-y-1.5">
                  {/* Map Dropdown */}
                  <div className="relative inline-flex items-center gap-1.5 rounded focus-within:ring-1 focus-within:ring-[#5EEAD4]">
                    <span className="font-display text-2xl font-semibold tracking-tight text-white whitespace-nowrap pointer-events-none leading-none">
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
                  <div className="relative inline-flex items-center gap-1.5 py-1 rounded text-sm font-medium text-slate-300 hover:text-white transition-colors focus-within:ring-1 focus-within:ring-[#5EEAD4]">
                    <span className="whitespace-nowrap pointer-events-none">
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
                      className="inline-flex items-center gap-1.5 py-1 rounded text-sm font-medium text-slate-300 hover:text-white transition-colors cursor-pointer"
                    >
                      <SlidersHorizontal className="w-4 h-4 text-[#9FB2C5]" aria-hidden="true" />
                      <span>Filters</span>
                      {activeFiltersCount > 0 && (
                        <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-[#5EEAD4]/15 border border-[#5EEAD4]/45 text-[#5EEAD4] text-[10px] font-semibold tabular-nums">
                          {activeFiltersCount}
                        </span>
                      )}
                    </button>

                    {filtersOpen && (
                      <div className="absolute left-0 top-full mt-2 w-[320px] sm:w-[348px] max-h-[75vh] overflow-y-auto rounded-xl bg-[#091E33]/96 backdrop-blur-md border border-cyan-500/20 shadow-2xl p-3.5 z-50 flex flex-col gap-3">
                        <div className="flex items-center justify-between border-b border-white/10 pb-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                            Filters
                          </span>
                          <button
                            type="button"
                            onClick={handleResetFilters}
                            className="text-xs font-medium text-[#5EEAD4] hover:text-white transition-colors cursor-pointer"
                          >
                            Reset
                          </button>
                        </div>

                        {/* Weapon Class */}
                        <div className="flex flex-col gap-1.5">
                          <span className="text-[11px] font-medium text-[#9FB2C5]">
                            Weapon Class
                          </span>
                          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by weapon class">
                            <button
                              type="button"
                              onClick={() => {
                                setIsPlaying(false)
                                setSelectedWeapon('ALL')
                                setSelectedRoundKey(null)
                              }}
                              aria-pressed={selectedWeapon === 'ALL'}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium tabular-nums transition-colors cursor-pointer ${
                                selectedWeapon === 'ALL'
                                  ? 'bg-[#5EEAD4]/15 border-[#5EEAD4]/50 text-[#5EEAD4]'
                                  : 'bg-[#041222] border-white/10 text-slate-200 hover:border-cyan-400/35 hover:text-white'
                              }`}
                            >
                              <span>All Snipers</span>
                              <span className="text-[10.5px] opacity-75">{weaponCounts.ALL}</span>
                            </button>
                            {WEAPON_FILTER_OPTIONS.map((option) => {
                              const count = weaponCounts[option.id] ?? 0
                              const isActive = selectedWeapon === option.id
                              const isDisabled = count === 0 && !isActive
                              return (
                                <button
                                  key={option.id}
                                  type="button"
                                  disabled={isDisabled}
                                  aria-pressed={isActive}
                                  onClick={() => {
                                    setIsPlaying(false)
                                    setSelectedWeapon(option.id)
                                    setSelectedRoundKey(null)
                                  }}
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium tabular-nums transition-colors ${
                                    isActive
                                      ? 'bg-[#5EEAD4]/15 border-[#5EEAD4]/50 text-[#5EEAD4] cursor-pointer'
                                      : isDisabled
                                        ? 'bg-[#041222]/40 border-white/5 text-slate-500 opacity-45 cursor-not-allowed'
                                        : 'bg-[#041222] border-white/10 text-slate-200 hover:border-cyan-400/35 hover:text-white cursor-pointer'
                                  }`}
                                >
                                  <span>{option.label}</span>
                                  <span className="text-[10.5px] opacity-75">{count}</span>
                                </button>
                              )
                            })}
                          </div>
                        </div>

                        {/* Economy Tier */}
                        <div className="flex flex-col gap-1.5">
                          <span className="text-[11px] font-medium text-[#9FB2C5]">
                            Economy Tier
                          </span>
                          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by economy tier">
                            <button
                              type="button"
                              onClick={() => {
                                setIsPlaying(false)
                                setSelectedEconomyTier('ALL')
                                setSelectedRoundKey(null)
                              }}
                              aria-pressed={selectedEconomyTier === 'ALL'}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium tabular-nums transition-colors cursor-pointer ${
                                selectedEconomyTier === 'ALL'
                                  ? 'bg-[#5EEAD4]/15 border-[#5EEAD4]/50 text-[#5EEAD4]'
                                  : 'bg-[#041222] border-white/10 text-slate-200 hover:border-cyan-400/35 hover:text-white'
                              }`}
                            >
                              <span>All Tiers</span>
                              <span className="text-[10.5px] opacity-75">{economyTierCounts.ALL}</span>
                            </button>
                            {ECONOMY_TIER_OPTIONS.map((option) => {
                              const count = economyTierCounts[option.id] ?? 0
                              const isActive = selectedEconomyTier === option.id
                              const isDisabled = count === 0 && !isActive
                              return (
                                <button
                                  key={option.id}
                                  type="button"
                                  disabled={isDisabled}
                                  aria-pressed={isActive}
                                  onClick={() => {
                                    setIsPlaying(false)
                                    setSelectedEconomyTier(option.id)
                                    setSelectedRoundKey(null)
                                  }}
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium tabular-nums transition-colors ${
                                    isActive
                                      ? 'bg-[#5EEAD4]/15 border-[#5EEAD4]/50 text-[#5EEAD4] cursor-pointer'
                                      : isDisabled
                                        ? 'bg-[#041222]/40 border-white/5 text-slate-500 opacity-45 cursor-not-allowed'
                                        : 'bg-[#041222] border-white/10 text-slate-200 hover:border-cyan-400/35 hover:text-white cursor-pointer'
                                  }`}
                                >
                                  <span>{option.label}</span>
                                  <span className="text-[10.5px] opacity-75">{count}</span>
                                </button>
                              )
                            })}
                          </div>
                        </div>

                        {/* Angle Type */}
                        <div className="flex flex-col gap-1.5">
                          <span className="text-[11px] font-medium text-[#9FB2C5]">
                            Angle Type
                          </span>
                          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by angle type">
                            <button
                              type="button"
                              onClick={() => {
                                setIsPlaying(false)
                                setSelectedAngleType('ALL')
                                setSelectedRoundKey(null)
                              }}
                              aria-pressed={selectedAngleType === 'ALL'}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium tabular-nums transition-colors cursor-pointer ${
                                selectedAngleType === 'ALL'
                                  ? 'bg-[#5EEAD4]/15 border-[#5EEAD4]/50 text-[#5EEAD4]'
                                  : 'bg-[#041222] border-white/10 text-slate-200 hover:border-cyan-400/35 hover:text-white'
                              }`}
                            >
                              <span>All Angles</span>
                              <span className="text-[10.5px] opacity-75">{angleCounts.ALL}</span>
                            </button>
                            {ANGLE_FILTER_OPTIONS.map((option) => {
                              const count = angleCounts[option.id] ?? 0
                              const isActive = selectedAngleType === option.id
                              const isDisabled = count === 0 && !isActive
                              return (
                                <button
                                  key={option.id}
                                  type="button"
                                  disabled={isDisabled}
                                  aria-pressed={isActive}
                                  onClick={() => {
                                    setIsPlaying(false)
                                    setSelectedAngleType(option.id)
                                    setSelectedRoundKey(null)
                                  }}
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium tabular-nums transition-colors ${
                                    isActive
                                      ? 'bg-[#5EEAD4]/15 border-[#5EEAD4]/50 text-[#5EEAD4] cursor-pointer'
                                      : isDisabled
                                        ? 'bg-[#041222]/40 border-white/5 text-slate-500 opacity-45 cursor-not-allowed'
                                        : 'bg-[#041222] border-white/10 text-slate-200 hover:border-cyan-400/35 hover:text-white cursor-pointer'
                                  }`}
                                >
                                  <span>{option.label}</span>
                                  <span className="text-[10.5px] opacity-75">{count}</span>
                                </button>
                              )
                            })}
                          </div>
                        </div>

                        {/* Side, Phase & Hero-Drop Selects */}
                        <div className="grid grid-cols-3 gap-2 pt-1 border-t border-white/10">
                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] font-medium text-[#9FB2C5]">Side</span>
                            <select
                              value={selectedSide}
                              onChange={(e) => {
                                setIsPlaying(false)
                                setSelectedSide(e.target.value)
                                setSelectedRoundKey(null)
                              }}
                              className="rounded-lg bg-[#041222] border border-cyan-500/20 px-2 py-1 text-xs text-white focus:border-[#6BF0CC] focus:outline-none"
                            >
                              <option value="ALL">All</option>
                              <option value="attack">Attack</option>
                              <option value="defense">Defense</option>
                            </select>
                          </label>

                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] font-medium text-[#9FB2C5]">Phase</span>
                            <select
                              value={selectedPhase}
                              onChange={(e) => {
                                setIsPlaying(false)
                                setSelectedPhase(e.target.value)
                                setSelectedRoundKey(null)
                              }}
                              className="rounded-lg bg-[#041222] border border-cyan-500/20 px-2 py-1 text-xs text-white focus:border-[#6BF0CC] focus:outline-none"
                            >
                              <option value="ALL">All</option>
                              <option value="opening">Opening (0–20s)</option>
                              <option value="mid">Mid-Round (20–40s)</option>
                              <option value="late_preplant">Late Pre-Plant (40s+)</option>
                              <option value="post_plant">Post-Plant</option>
                            </select>
                          </label>

                          <label className="flex flex-col gap-1">
                            <span className="text-[11px] font-medium text-[#9FB2C5]">Buy Type</span>
                            <select
                              value={selectedEconomy}
                              onChange={(e) => {
                                setIsPlaying(false)
                                setSelectedEconomy(e.target.value)
                                setSelectedRoundKey(null)
                              }}
                              className="rounded-lg bg-[#041222] border border-cyan-500/20 px-2 py-1 text-xs text-white focus:border-[#6BF0CC] focus:outline-none"
                            >
                              <option value="ALL">All</option>
                              <option value="full-buy">Standard</option>
                              <option value="hero-drop">Hero-Drop</option>
                            </select>
                          </label>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Right Group: Borderless Inline Attack / Defense Tabs */}
                <div className="flex flex-wrap items-center justify-end gap-x-6 gap-y-2 shrink-0">
                  <ScoutModeTabs scoutMode={scoutMode} onChange={handleScoutModeChange} />
                  <div role="tablist" aria-label="Side filter" className="flex items-center gap-5 shrink-0">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={selectedSide === 'attack'}
                    onClick={() => {
                      setIsPlaying(false)
                      setSelectedSide('attack')
                      setSelectedRoundKey(null)
                    }}
                    className={`relative inline-flex items-center gap-1.5 py-1 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      selectedSide === 'attack'
                        ? 'text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Swords
                      className={`w-3.5 h-3.5 ${
                        selectedSide === 'attack' ? 'text-[#F87171]' : 'text-[#F87171]/55'
                      }`}
                      aria-hidden="true"
                    />
                    <span>Attack</span>
                    {selectedSide === 'attack' && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#F87171] rounded-full"
                      />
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
                    className={`relative inline-flex items-center gap-1.5 py-1 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                      selectedSide === 'defense'
                        ? 'text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Shield
                      className={`w-3.5 h-3.5 ${
                        selectedSide === 'defense' ? 'text-[#5EEAD4]' : 'text-[#5EEAD4]/55'
                      }`}
                      aria-hidden="true"
                    />
                    <span>Defense</span>
                    {selectedSide === 'defense' && (
                      <span
                        aria-hidden="true"
                        className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#5EEAD4] rounded-full"
                      />
                    )}
                  </button>
                  </div>
                </div>
              </div>

              {/* Row 2 — View Toggle & Active Round Readout (isolated z-20 above z-10 map stage) */}
              <div className="relative z-20 flex flex-wrap items-center justify-between gap-4 gap-y-1.5">
                <div
                  role="tablist"
                  aria-label="Map view mode"
                  className="inline-flex items-center p-0.5 rounded-lg bg-[#06182c]/85 backdrop-blur-md border border-cyan-500/20 shadow-sm shrink-0"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mapViewMode === 'all'}
                    onClick={() => handleChangeMapViewMode('all')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      mapViewMode === 'all'
                        ? 'bg-[#123352] text-[#6BF0CC] shadow-sm'
                        : 'text-[#9FB2C5] hover:text-white'
                    }`}
                  >
                    All Holds
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mapViewMode === 'replay'}
                    onClick={() => handleChangeMapViewMode('replay')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      mapViewMode === 'replay'
                        ? 'bg-[#123352] text-[#6BF0CC] shadow-sm'
                        : 'text-[#9FB2C5] hover:text-white'
                    }`}
                  >
                    Round Replay
                  </button>
                </div>

                <p
                  aria-live="polite"
                  className="min-w-0 text-sm text-right tabular-nums truncate"
                >
                  {selectedRound ? (
                    <>
                      <span className="font-medium text-[#5EEAD4]">
                        R{selectedRound.roundNumber}
                      </span>
                      {selectedWeapon === 'ALL' && (
                        <>
                          <span aria-hidden="true" className="text-white/25 mx-1.5">
                            ·
                          </span>
                          <span className="font-medium text-slate-300">
                            {activeWeaponLabel}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true" className="text-white/25 mx-1.5">
                        ·
                      </span>
                      <span className="text-[#9FB3C8]">
                        {selectedRound.targetArea || 'Area not recorded'}
                      </span>
                    </>
                  ) : (
                    <span className="text-[#9FB3C8]">No round selected</span>
                  )}
                </p>
              </div>
            </div>

            {/* Scaled 3D / 2D Map Stage + Legend */}
            <div className="relative z-10 flex-1 min-h-0 flex flex-col">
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
                onChangeMapViewMode={handleChangeMapViewMode}
                is3D={is3D}
                onToggle3D={() => setIs3D((prev) => !prev)}
                onResetView={() => setIs3D(true)}
                onSelectRound={(round) => handleSelectRound(round, true)}
                onResetFilters={handleResetFilters}
                hasZeroMatches={hasZeroMatches}
                showViewToggle={false}
              />
            </div>
          </section>

          {/* Right Column (lg:col-span-5): Compact Core Tactical Summary aligned flush-top with Pearl */}
          <section
            aria-label="Hero-drops, counter-play, and key metrics"
            className="lg:col-span-5 flex flex-col justify-start space-y-2.5"
          >
            {/* Hero-drops Strip */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="font-display text-lg sm:text-xl font-bold text-white tracking-tight leading-none">
                  {scoutMode === 'self' ? 'Exposed Anchor Risk' : 'Hero-drops'}
                </h2>
                <SampleSize total={filteredRounds.length}>
                  {formatSample(heroDropRounds.length, filteredRounds.length, opNoun)}
                </SampleSize>
              </div>

              {heroDropRounds.length === 0 ? (
                <p className="text-xs sm:text-sm text-[#8EA4BE]">No hero-drops on this filter</p>
              ) : (
                <div className="flex flex-wrap items-start gap-3">
                  {heroDropRounds.map((round) => {
                    const drop = round.heroDrop
                    const isActive = getRoundKey(round) === activeRoundKey
                    const portrait = valorantAgents[drop?.dropperAgent] || null
                    return (
                      <button
                        key={getRoundKey(round)}
                        type="button"
                        onClick={() => inspectRound(round)}
                        aria-label={`Inspect Round ${round.roundNumber} Hero-Drop`}
                        aria-current={isActive ? 'true' : undefined}
                        className="group flex flex-col items-center gap-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#5EEAD4] rounded-xl"
                      >
                        <div
                          className={`w-12 h-12 sm:w-[52px] sm:h-[52px] rounded-full overflow-hidden bg-[#091F34] border-2 transition-all duration-150 ${
                            isActive
                              ? 'border-[#F87171] ring-2 ring-[#F87171]/35 scale-[1.04]'
                              : 'border-[#8AB8F1]/20 group-hover:border-[#5EEAD4]/60 opacity-75 group-hover:opacity-100'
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
                            <div className="w-full h-full flex items-center justify-center text-xs font-bold text-white">
                              {(drop?.dropperName || 'HD').slice(0, 2).toUpperCase()}
                            </div>
                          )}
                        </div>
                        <span
                          className={`text-[11px] font-semibold leading-none tabular-nums transition-colors ${
                            isActive
                              ? 'text-[#F87171]'
                              : 'text-[#8EA4BE] group-hover:text-white'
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

            {/* Active Round Economy / Dropper Weapon-Swap Card */}
            {selectedRound ? (
              selectedRound.heroDrop ? (
                <div className="flex flex-col gap-1.5 rounded-xl bg-[#07182B]/65 border border-white/10 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-lg sm:text-xl font-bold text-white tracking-tight leading-tight">
                      {selectedRound.heroDrop.dropperName}
                    </h3>
                    <span className="text-xs sm:text-sm font-medium text-[#8AB8F1]">
                      {selectedRound.heroDrop.dropperAgent}
                    </span>
                    {selectedRound.heroDrop.dropperArea && (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-400/10 border border-amber-400/25 text-[10.5px] font-medium text-amber-300/90 whitespace-nowrap leading-none">
                        Anchors {selectedRound.heroDrop.dropperArea}
                      </span>
                    )}
                    <RoundPills
                      rounds={[selectedRound]}
                      activeKey={activeRoundKey}
                      onInspect={inspectRound}
                      context="Hero-Drop"
                    />
                  </div>

                  <div className="flex items-center gap-3 pt-0.5">
                    <div className="flex-1 flex flex-col items-center gap-1">
                      <div className="h-8 flex items-center justify-center">
                        <SniperWeaponSilhouette
                          weapon={activeWeapon}
                          className="h-7 sm:h-8 max-w-[165px] w-auto opacity-90 select-none"
                        />
                      </div>
                      <span className="text-[11px] text-[#8EA4BE] leading-tight inline-flex flex-wrap items-center justify-center gap-x-1">
                        <span>
                          Dropped {selectedRound.heroDrop.droppedWeapon || activeWeaponLabel}
                        </span>
                        {activeEscapeLabel && (
                          <span className="text-[#CBD5E1]">· {activeEscapeLabel}</span>
                        )}
                        {activeAngleInfo && (
                          <>
                            <span aria-hidden="true" className="text-white/25">
                              ·
                            </span>
                            <AngleTagInline info={activeAngleInfo} />
                          </>
                        )}
                      </span>
                    </div>

                    <ArrowRight
                      className="w-4 h-4 text-[#7E95AC] shrink-0 -mt-3.5"
                      aria-hidden="true"
                    />

                    <div className="flex-1 flex flex-col items-center gap-1">
                      <div className="h-8 flex items-center justify-center">
                        <img
                          src={keptWeaponIcon}
                          alt={keptWeaponName}
                          className={`${
                            isLargerSecondary
                              ? 'h-6 max-w-[122px]'
                              : 'h-5 max-w-[84px]'
                          } w-auto object-contain -scale-x-100 opacity-90 select-none`}
                          draggable={false}
                        />
                      </div>
                      <span className="text-[11px] text-[#8EA4BE] leading-tight">
                        Kept {keptWeaponName}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-1.5 rounded-xl bg-[#07182B]/65 border border-white/10 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-lg sm:text-xl font-bold text-white tracking-tight leading-tight">
                      {selectedSniper?.name || selectedRound.sniperId}
                    </h3>
                    <span className="text-xs sm:text-sm font-medium text-[#8AB8F1]">
                      {selectedSniper?.agent || activeWeaponLabel}
                    </span>
                    <RoundPills
                      rounds={[selectedRound]}
                      activeKey={activeRoundKey}
                      onInspect={inspectRound}
                      context={`${activeWeaponLabel} round`}
                    />
                  </div>

                  <div className="flex items-center gap-3.5 pt-0.5 min-w-0">
                    <SniperWeaponSilhouette
                      weapon={activeWeapon}
                      className="h-7 sm:h-8 max-w-[156px] w-auto shrink-0 opacity-95 select-none"
                    />
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[#9FB3C8] min-w-0">
                      <span className="font-medium text-white/90">{activeWeaponLabel}</span>
                      <span aria-hidden="true" className="text-white/25">
                        ·
                      </span>
                      <span>{activeEconomyTierLabel}</span>
                      <span aria-hidden="true" className="text-white/25">
                        ·
                      </span>
                      <span>{formatPhaseLabel(selectedRound.phase, selectedRound)}</span>
                      <span aria-hidden="true" className="text-white/25">
                        ·
                      </span>
                      <span>{formatOutcomeLabel(selectedRound.outcome)}</span>
                      {activeEscapeLabel && (
                        <>
                          <span aria-hidden="true" className="text-white/25">
                            ·
                          </span>
                          <span className="text-[#CBD5E1]">{activeEscapeLabel}</span>
                        </>
                      )}
                      {activeAngleInfo && (
                        <>
                          <span aria-hidden="true" className="text-white/25">
                            ·
                          </span>
                          <AngleTagInline info={activeAngleInfo} alignRight />
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )
            ) : (
              <div className="flex items-center justify-between gap-4 rounded-xl bg-[#07182B]/65 border border-white/10 p-3">
                <p className="text-sm text-[#8EA4BE]">
                  No {scopedFilterLabel} rounds match this filter.
                </p>
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="px-3 py-1.5 rounded-lg bg-[#5EEAD4]/15 hover:bg-[#5EEAD4]/25 border border-[#5EEAD4]/45 text-[#5EEAD4] text-xs font-semibold transition-colors cursor-pointer shrink-0"
                >
                  Reset Filters
                </button>
              </div>
            )}

            {/* Counter-play Block (strategy-aware) */}
            <div className="flex flex-col gap-1 py-0.5">
              <h3 className="font-display text-lg sm:text-xl font-bold text-white tracking-tight leading-tight">
                {scoutMode === 'self' ? 'Opponent counter-risk' : 'Counter-play'}
              </h3>
              <div className="flex items-start gap-2.5">
                {counterPlayDisplay.strategyType === 'exploit_weak_anchor' ? (
                  <Crosshair
                    className="w-4 h-4 text-[#FBBF24] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                ) : (
                  renderUtilityIcon(counterPlayDisplay.utilityType)
                )}
                <div className="flex flex-col gap-0.5 min-w-0">
                  {counterPlayDisplay.strategyType === 'exploit_weak_anchor' && (
                    <span className="text-[10px] font-semibold tracking-[0.14em] uppercase text-[#FBBF24]/90 leading-none">
                      {scoutMode === 'self' ? 'Anchor exposure' : 'Exploit weak site'}
                    </span>
                  )}
                  <p className="text-xs sm:text-[13.5px] text-[#DCE9F6] leading-snug">
                    {selectedRound
                      ? counterPlayDisplay.callout
                      : `No counter-play: 0 ${scopedFilterLabel} rounds match this filter.`}
                  </p>
                  {calloutSource && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <SampleSize total={filteredRounds.length}>
                        called in{' '}
                        {formatSample(calloutSource.rounds.length, filteredRounds.length, opNoun)}
                      </SampleSize>
                      <RoundPills
                        rounds={calloutSource.rounds}
                        activeKey={activeRoundKey}
                        onInspect={inspectRound}
                        context="counter-play"
                      />
                    </div>
                  )}
                  {selectedRound && (() => {
                    const isMacro =
                      counterPlayDisplay.strategyType === 'exploit_weak_anchor' ||
                      counterPlayDisplay.placementBasis === 'macro_exploit'
                    if (isMacro) {
                      return (
                        <p className="text-[11px] text-[#8EA4BE] leading-tight pt-0.5 tabular-nums">
                          {counterPlayDisplay.confidenceCopy ||
                            (scoutMode === 'self'
                              ? 'Anchor exposure · confidence is calibrated in the action plan'
                              : 'Weak-anchor macro call · confidence is calibrated in the action plan')}
                        </p>
                      )
                    }

                    const agent = counterPlayDisplay.recommendedAgent
                    const ability = counterPlayDisplay.recommendedAbility
                    const resStatus = counterPlayDisplay.abilityResolution?.status
                    const roleNeeded = counterPlayDisplay.abilityResolution?.roleNeeded
                    const compUnavailable = Boolean(
                      counterPlayDisplay.abilityResolution?.note?.includes('not available'),
                    )

                    if (counterPlayDisplay.placementBasis === 'verified_choke') {
                      if (resStatus === 'role_requirement' || !agent || !ability) {
                        return (
                          <p className="text-[11px] text-amber-300/90 leading-tight pt-0.5 tabular-nums">
                            {roleNeeded || 'Requires Controller smoke'} ·{' '}
                            {compUnavailable ? 'comp unavailable' : 'not in match comp'}
                          </p>
                        )
                      }
                      if (resStatus === 'adapted') {
                        return (
                          <p className="text-[11px] leading-tight pt-0.5 tabular-nums">
                            <span className="font-medium text-white">{agent}</span>{' '}
                            <span className="text-[#8EA4BE]">·</span>{' '}
                            <span className="font-medium text-[#5EEAD4]">{ability}</span>{' '}
                            <span className="text-[#8EA4BE]">· Adapted to match comp</span>
                          </p>
                        )
                      }
                      return (
                        <p className="text-[11px] leading-tight pt-0.5 tabular-nums">
                          <span className="font-medium text-white">{agent}</span>{' '}
                          <span className="text-[#8EA4BE]">·</span>{' '}
                          <span className="font-medium text-[#5EEAD4]">{ability}</span>{' '}
                          <span className="text-[#8EA4BE]">· Verified choke</span>
                        </p>
                      )
                    }

                    if (agent && ability) {
                      return (
                        <p className="text-[11px] leading-tight pt-0.5 tabular-nums">
                          <span className="font-medium text-white">{agent}</span>{' '}
                          <span className="text-[#8EA4BE]">·</span>{' '}
                          <span className="font-medium text-[#5EEAD4]">{ability}</span>{' '}
                          <span className="text-[#8EA4BE]">· Directional cue · off-angle lane</span>
                        </p>
                      )
                    }

                    return (
                      <p className="text-[11px] text-[#8EA4BE] leading-tight pt-0.5 tabular-nums">
                        Directional cue · off-angle lane
                        {resStatus === 'role_requirement' && roleNeeded && (
                          <span className="text-amber-300/90"> · {roleNeeded}</span>
                        )}
                      </p>
                    )
                  })()}
                </div>
              </div>
            </div>

            <KpiStrip
              kpis={kpis}
              opNoun={opNoun}
              weaponFilter={selectedWeapon}
              scoutMode={scoutMode}
            />
            {isSyntheticSelfDemo && (
              <p className="text-[11px] text-[#8EA4BE] leading-snug pt-0.5">
                Synthetic 2-match demonstration of the Cloud9 self-scouting workflow — not real VCT match telemetry. Import any local GRID JSON to self-scout real matches.
              </p>
            )}
          </section>
        </main>

        {/* Bottom Replay Scrubber Bar + Scouting Breakdown Jump Link (normal flex child, never overlaps) */}
        <footer className="shrink-0 w-full border-t border-white/10 bg-[#041120]/85 backdrop-blur-sm">
          <div className="w-full max-w-[1440px] mx-auto px-5 md:px-8 py-1.5 flex flex-col gap-0.5">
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

              <span className="text-xs font-medium text-[#D3E4F8] tabular-nums w-9 text-right shrink-0">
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
                className="relative flex-1 h-6 flex items-center cursor-pointer touch-none focus-visible:outline-2 focus-visible:outline-[#6BF0CC] rounded"
              >
                <div className="relative w-full h-[2px] bg-[#8AB8F1]/25 rounded-full">
                  <div
                    className="h-full bg-[#F87171] rounded-full"
                    style={{ width: `${progressPct}%` }}
                  />
                  {/* Multi-Phase Interactive Event Milestones */}
                  {timeline.events
                    .filter((ev) => ev.type !== 'setup')
                    .map((ev, idx) => {
                      const pct =
                        timeline.durationSec > 0
                          ? Math.max(0, Math.min(100, (ev.timeSec / timeline.durationSec) * 100))
                          : 0
                      const milestoneKey = `${ev.type}-${ev.timeSec}-${idx}`
                      const isHovered = hoveredMilestoneKey === milestoneKey
                      const utilNameMap = {
                        smoke: 'Smoke',
                        flash: 'Flash',
                        recon: 'Recon',
                        molly: 'Molly',
                      }
                      const utilName =
                        utilNameMap[norm(ev.utilityType)] || 'Counter Utility'
                      const zoneShort = selectedRound?.targetArea
                        ? selectedRound.targetArea.split('/')[0].trim()
                        : ''
                      const milestoneText =
                        ev.type === 'utility'
                          ? `${utilName}${zoneShort ? ` ${zoneShort}` : ''}`
                          : ev.type === 'spike_plant'
                            ? ev.label || 'Spike Planted'
                            : ev.type === 'contact'
                              ? 'First Contact'
                              : ev.type === 'escape'
                                ? ev.label || 'Escape'
                                : ev.label || 'Sniper Eliminated'
                      const fullTooltip = `${formatClock(ev.timeSec)} · ${milestoneText}`
                      const edgeAlign =
                        pct < 12
                          ? 'translate-x-0 left-0'
                          : pct > 88
                            ? '-translate-x-full left-full'
                            : '-translate-x-1/2 left-1/2'

                      return (
                        <div
                          key={milestoneKey}
                          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 z-10"
                          style={{ left: `${pct}%` }}
                        >
                          <button
                            type="button"
                            onPointerDown={(e) => {
                              e.stopPropagation()
                            }}
                            onClick={(e) => {
                              e.stopPropagation()
                              setIsPlaying(false)
                              setCurrentTime(ev.timeSec)
                            }}
                            onMouseEnter={() => setHoveredMilestoneKey(milestoneKey)}
                            onMouseLeave={() =>
                              setHoveredMilestoneKey((prev) =>
                                prev === milestoneKey ? null : prev,
                              )
                            }
                            onFocus={() => setHoveredMilestoneKey(milestoneKey)}
                            onBlur={() =>
                              setHoveredMilestoneKey((prev) =>
                                prev === milestoneKey ? null : prev,
                              )
                            }
                            aria-label={`Jump to ${fullTooltip}`}
                            className="relative w-5 h-5 flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-[#5EEAD4] rounded-full"
                          >
                            {ev.type === 'utility' && (
                              <span
                                aria-hidden="true"
                                className="w-2 h-2 rounded-full bg-[#38BDF8] ring-2 ring-[#041120] transition-transform"
                                style={{ transform: isHovered ? 'scale(1.3)' : 'scale(1)' }}
                              />
                            )}
                            {ev.type === 'spike_plant' && (
                              <span
                                aria-hidden="true"
                                className="w-[2.5px] h-3.5 rounded-full bg-[#FBBF24] ring-1 ring-[#5EEAD4]/60 shadow-[0_0_6px_rgba(251,191,36,0.5)] transition-transform"
                                style={{ transform: isHovered ? 'scaleY(1.25)' : 'scale(1)' }}
                              />
                            )}
                            {ev.type === 'contact' && (
                              <span
                                aria-hidden="true"
                                className="w-[2px] h-3 rounded-full bg-[#F87171] transition-transform"
                                style={{ transform: isHovered ? 'scaleY(1.25)' : 'scale(1)' }}
                              />
                            )}
                            {ev.type === 'escape' && (
                              <span
                                aria-hidden="true"
                                className="w-2 h-2 rounded-full bg-[#A78BFA] ring-2 ring-[#041120] transition-transform"
                                style={{ transform: isHovered ? 'scale(1.3)' : 'scale(1)' }}
                              />
                            )}
                            {ev.type === 'elimination' && (
                              <span
                                aria-hidden="true"
                                className="w-2.5 h-2.5 flex items-center justify-center text-[10px] font-bold leading-none text-[#F87171] transition-transform"
                                style={{ transform: isHovered ? 'scale(1.25)' : 'scale(1)' }}
                              >
                                ×
                              </span>
                            )}
                          </button>

                          {isHovered && (
                            <div
                              role="tooltip"
                              className={`pointer-events-none absolute bottom-6 ${edgeAlign} px-2 py-0.5 rounded bg-[#081A2D]/95 border border-[#8AB8F1]/30 text-[11px] font-medium text-white whitespace-nowrap tabular-nums shadow-xl z-30`}
                            >
                              {fullTooltip}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  {/* White Thumb Dot */}
                  <span
                    aria-hidden="true"
                    className="pointer-events-none z-20 absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.6)]"
                    style={{ left: `${progressPct}%` }}
                  />
                </div>
              </div>

              <span className="text-xs font-medium text-[#9FB2C5] tabular-nums w-9 shrink-0">
                {formatClock(timeline.durationSec)}
              </span>

              <button
                type="button"
                onClick={() => setSpeedIndex((prev) => (prev + 1) % SPEEDS.length)}
                className="inline-flex items-center gap-0.5 text-xs font-medium text-[#D3E4F8] hover:text-[#6BF0CC] tabular-nums px-1.5 py-1 rounded cursor-pointer shrink-0"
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
                <span className="text-xs font-semibold text-white tabular-nums min-w-[34px] text-center">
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

            <div className="flex flex-wrap items-center justify-between gap-2">
              {filteredRounds.length > 0 ? (
                <div role="group" aria-label="Round timeline" className="flex flex-wrap items-center gap-2.5">
                  <span className="text-[11px] font-medium text-[#8EA4BE] tabular-nums">
                    {filteredRounds.length} {pluralize(filteredRounds.length, opNoun)}
                  </span>
                  <span aria-hidden="true" className="h-3.5 w-px bg-white/15 shrink-0" />
                  <RoundPills
                    rounds={filteredRounds}
                    activeKey={activeRoundKey}
                    onInspect={inspectRound}
                    variant="replay"
                    context="on the round timeline"
                  />
                </div>
              ) : (
                <span />
              )}

              <button
                type="button"
                onClick={scrollToBreakdown}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium text-[#8EA4BE] hover:text-[#5EEAD4] hover:bg-white/5 transition-colors cursor-pointer shrink-0"
              >
                <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Scouting breakdown</span>
              </button>
            </div>
          </div>
        </footer>
        </>
        )}
        </div>

        {/* SCREEN 2: Full-Width Visual Scouting Breakdown */}
        {isAggregateMode && aggregateView ? (
          <ScoutingRead
            aggregateMode
            aggregateMatchCount={aggregateView.matchCount}
            aggregateSeriesCount={aggregateView.seriesCount}
            aggregateBreadth={aggregateView.aggregateBreadth}
            matchData={matchData}
            scoutMode={scoutMode}
            filters={{
              map: aggregateView.mapName,
              side: selectedSide === 'attack' || selectedSide === 'defense' ? selectedSide : 'defense',
              weaponFilter: 'ALL',
              economyTier: 'ALL',
            }}
            filteredRounds={[]}
            holdAreas={aggregateView.holdAreas}
            externalTakeaways={aggregateView.takeaways}
            summary={aggregateView.macroTendency}
            kpis={aggregateView.kpis}
            openingDuels={aggregateView.openingDuels}
            operatorSplit={aggregateView.operatorSplit}
            weaponBreakdown={aggregateView.weaponBreakdown}
            economyBreakdown={aggregateView.economyBreakdown}
            angleBreakdown={aggregateView.angleSummary.angleBreakdown}
            timingSummary={aggregateView.timingSummary}
            opNoun="sniper round"
            selectedMap={aggregateView.mapName}
            sideLabel={aggregateView.sideLabel}
            opponentName={
              aggregateView.opponentName
                ? `${aggregateView.teamName} (vs ${aggregateView.opponentName})`
                : aggregateView.teamName
            }
            activeFilterTags={['Aggregate VCT']}
            onBackToMap={scrollToTop}
            onOpenExport={() => setExportOpen(true)}
          />
        ) : (
          <ScoutingRead
            matchData={scopedMatchData}
            scoutMode={scoutMode}
            filters={analyticsFilters}
            filteredRounds={filteredRounds}
            summary={macroTendency}
            kpis={kpis}
            openingDuels={openingDuels}
            operatorSplit={operatorSplit}
            weaponBreakdown={weaponBreakdown}
            economyBreakdown={economyBreakdown}
            angleBreakdown={angleSummary.angleBreakdown}
            timingSummary={timingSummary}
            heroDropRounds={heroDropRounds}
            selectedWeapon={selectedWeapon}
            selectedEconomyTier={selectedEconomyTier}
            selectedAngleType={selectedAngleType}
            selectedTimingWindow={selectedTimingWindow}
            opNoun={opNoun}
            activeKey={activeRoundKey}
            selectedMap={selectedMap}
            sideLabel={sideDisplayLabel}
            opponentName={scoutedTeamName}
            activeFilterTags={activeFilterTags}
            onToggleWeaponFilter={(weaponId) => {
              setIsPlaying(false)
              setSelectedRoundKey(null)
              setSelectedWeapon((prev) => (prev === weaponId ? 'ALL' : weaponId))
            }}
            onToggleEconomyTierFilter={(tierId) => {
              setIsPlaying(false)
              setSelectedRoundKey(null)
              setSelectedEconomyTier((prev) => (prev === tierId ? 'ALL' : tierId))
            }}
            onToggleAngleFilter={(angleId) => {
              setIsPlaying(false)
              setSelectedRoundKey(null)
              setSelectedAngleType((prev) => (prev === angleId ? 'ALL' : angleId))
            }}
            onToggleTimingFilter={(timingId) => {
              setIsPlaying(false)
              setSelectedRoundKey(null)
              setSelectedTimingWindow((prev) => (prev === timingId ? 'ALL' : timingId))
            }}
            onInspect={inspectFromBreakdown}
            onBackToMap={scrollToTop}
            onOpenExport={() => setExportOpen(true)}
          />
        )}
      </div>

      {/* Non-destructive import validation banner when adding/dropping invalid files */}
      {importError && (
        <div
          role="alert"
          className="fixed top-14 right-5 z-50 max-w-md rounded-xl bg-[#4F161D]/95 backdrop-blur-md border border-[#FF6B6B]/45 px-4 py-3 pr-10 text-left shadow-2xl"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-[#FFB4AB] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="flex flex-col gap-0.5">
              <p className="text-xs font-semibold text-[#FFE2DF]">{importError.title}</p>
              <p className="text-[11px] text-[#FFDAD6]/90 leading-snug">{importError.detail}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setImportError(null)}
            aria-label="Dismiss import error"
            className="absolute top-2 right-2 w-6 h-6 inline-flex items-center justify-center rounded text-[#FFDAD6] hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Full-Viewport Series Drag-and-Drop Overlay */}
      {isDraggingSeries && (
        <div
          aria-live="polite"
          className="fixed inset-0 z-[60] bg-[#020D1F]/85 backdrop-blur-sm p-3 pointer-events-none"
        >
          <div className="h-full w-full rounded-2xl border-2 border-dashed border-[#6EF2C1] shadow-[inset_0_0_60px_rgba(110,242,193,0.14)] flex flex-col items-center justify-center text-center gap-3 px-6">
            <UploadCloud className="w-10 h-10 text-[#6EF2C1]" aria-hidden="true" />
            <p className="font-display text-2xl font-bold text-white">
              Drop match or series JSON files to scout locally
            </p>
            <p className="text-xs sm:text-sm text-[#B4C6D8]">
              Supports adding maps to the current team or loading a new multi-map series
            </p>
          </div>
        </div>
      )}

      {/* Export Coach Brief Modal (Page 5 port) */}
      <ExportBriefModal
        isOpen={exportOpen}
        onClose={() => setExportOpen(false)}
        exportParams={exportParams}
        onInspectRound={inspectFromBrief}
      />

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
