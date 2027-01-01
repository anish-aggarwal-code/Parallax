import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, Check, Copy } from 'lucide-react'
import ConfidenceTag from './ConfidenceTag'
import {
  SNIPER_WEAPON_LABELS,
  resolveRoundTimingAndPhase,
} from '../data/dataAdapter'
import RoundPills, { SampleSize } from './RoundEvidence'
import { formatAggregateBreadth } from '../utils/aggregateCaseStudyAdapter'
import {
  formatTakeawaysMarkdown,
  generateTakeaways,
} from '../utils/generateTakeaways'
import {
  SMALL_SAMPLE_SIZE,
  buildPositionProvenance,
  countUniqueRounds,
  formatHoldPercentage,
  formatSample,
  getAngleSummary,
  getEscapeBreakdown,
  getHoldAreas,
  getMatchCount,
  getRoundKey,
  getTimingSummary,
  getVisibleHoldAreas,
  pluralize,
} from '../utils/matchAnalytics'

const OPERATOR_COLORS = ['#5EEAD4', '#38BDF8', '#818CF8', '#60A5FA']
const ANGLE_COLORS = {
  aggressive: '#F87171',
  passive: '#38BDF8',
  off_angle: '#F59E0B',
}
const ANGLE_SUBTITLES = {
  aggressive: 'Forward early-space peeks',
  passive: 'Deep site & pixel holds',
  off_angle: 'Non-default exposed cross-angles',
}
const WEAPON_COLORS = {
  operator: '#5EEAD4',
  outlaw: '#38BDF8',
  marshal: '#A78BFA',
  tour_de_force: '#EAB308',
}
const ECONOMY_DISPLAY_ORDER = ['full_buy', 'force', 'bonus', 'eco']
const ECONOMY_NOUNS = {
  full_buy: ['full buy', 'full buys'],
  force: ['force round', 'force rounds'],
  bonus: ['bonus round', 'bonus rounds'],
  eco: ['eco round', 'eco rounds'],
}

const TIMING_WINDOW_STYLE = {
  early_0_20: {
    label: '0–20s',
    role: 'Early',
    color: '#5EEAD4',
  },
  mid_20_40: {
    label: '20–40s',
    role: 'Mid',
    color: '#38BDF8',
  },
  late_40_plus: {
    label: '40s+ Pre-Plant',
    role: '',
    color: '#94A3B8',
  },
  post_plant: {
    label: 'Post-Plant',
    role: 'Spike down',
    color: '#FBBF24',
  },
}

function formatClock(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const whole = Math.round(sec)
  const mins = Math.floor(whole / 60)
  const rem = whole % 60
  return `${mins}:${String(rem).padStart(2, '0')}`
}

function outcomeLabel(outcome) {
  const value = String(outcome || '').trim().toLowerCase()
  if (value === 'kill') return 'Win'
  if (value === 'death') return 'Death'
  if (value === 'trade') return 'Trade'
  return outcome || 'Duel'
}

function dominantTierSniperLabel(weaponCounts) {
  if (!weaponCounts || typeof weaponCounts !== 'object') return 'None'
  const active = ['operator', 'tour_de_force', 'outlaw', 'marshal']
    .map((id) => ({ id, count: weaponCounts[id] || 0 }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count)
  if (active.length === 0) return 'None'
  return active
    .slice(0, 2)
    .map((entry) => SNIPER_WEAPON_LABELS[entry.id] || entry.id)
    .join(' / ')
}

function MapContextTag({ mapName, show = false }) {
  if (!show || !mapName) return null
  return (
    <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-800/80 border border-slate-700/75 text-[10px] font-medium text-[#94A3B8] leading-none shrink-0">
      {mapName}
    </span>
  )
}

export default function ScoutingRead({
  matchData = null,
  filters = null,
  filteredRounds = [],
  holdAreas: holdAreasProp = null,
  externalTakeaways = null,
  aggregateMode = false,
  aggregateMatchCount = null,
  aggregateSeriesCount = null,
  aggregateBreadth: aggregateBreadthProp = null,
  scoutMode = 'opponent',
  summary,
  kpis = null,
  openingDuels,
  operatorSplit,
  weaponBreakdown = [],
  economyBreakdown = [],
  angleBreakdown = null,
  timingSummary = null,
  heroDropRounds = null,
  selectedWeapon = 'ALL',
  selectedEconomyTier = 'ALL',
  selectedAngleType = 'ALL',
  selectedTimingWindow = 'ALL',
  opNoun,
  activeKey,
  selectedMap,
  sideLabel,
  opponentName = '',
  activeFilterTags = [],
  onToggleWeaponFilter,
  onToggleEconomyTierFilter,
  onToggleAngleFilter,
  onToggleTimingFilter,
  onInspect,
  onBackToMap,
  onOpenExport,
}) {
  const [copiedBrief, setCopiedBrief] = useState(false)
  const [expandedHoldScopeKey, setExpandedHoldScopeKey] = useState(null)
  const holdScopeKey = `${opponentName || ''}::${selectedMap || ''}::${sideLabel || ''}::${aggregateMode ? 'agg' : 'raw'}`
  const showAllHoldAreas = expandedHoldScopeKey === holdScopeKey
  const copyTimerRef = useRef(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])
  const totalRounds = aggregateMode ? (summary?.totalRounds ?? 0) : filteredRounds.length
  const matchCount = aggregateMode && Number.isInteger(aggregateMatchCount) && aggregateMatchCount > 0
    ? aggregateMatchCount
    : getMatchCount(matchData)
  const resolvedAggregateBreadth = aggregateMode
    ? formatAggregateBreadth(matchCount, aggregateSeriesCount, aggregateBreadthProp)
    : null
  const isSelfScout = scoutMode === 'self'
  const isAllMapsView = ['all maps', 'all'].includes(
    String(selectedMap || '').trim().toLowerCase(),
  )

  const holdAreas = useMemo(
    () =>
      Array.isArray(holdAreasProp)
        ? holdAreasProp
        : getHoldAreas(filteredRounds, { groupByMap: isAllMapsView }),
    [holdAreasProp, filteredRounds, isAllMapsView],
  )
  const {
    sorted: sortedHoldAreas,
    hasMore: hasMoreHoldAreas,
    visible: visibleHoldAreas,
  } = useMemo(
    () => getVisibleHoldAreas(holdAreas, showAllHoldAreas, 6),
    [holdAreas, showAllHoldAreas],
  )
  const escapeStats = useMemo(
    () => (aggregateMode ? { totalWithEscape: 0, items: [] } : getEscapeBreakdown(filteredRounds)),
    [aggregateMode, filteredRounds],
  )
  const positionProvenance = useMemo(
    () =>
      aggregateMode && summary?.positionProvenance
        ? summary.positionProvenance
        : buildPositionProvenance(filteredRounds),
    [aggregateMode, summary, filteredRounds],
  )
  const holdProvenanceSubtitle = aggregateMode
    ? 'First-contact zones · aggregate VCT telemetry'
    : positionProvenance.mode === 'first_contact_only'
      ? 'First-contact zones · event-only telemetry'
      : positionProvenance.mode === 'setup_verified'
        ? 'Verified setup & contact zones'
        : `${positionProvenance.setupVerifiedCount} verified setups · ${positionProvenance.firstContactOnlyCount} first-contact zones`
  const angleMethodologyCue =
    positionProvenance.mode === 'first_contact_only'
      ? 'Classified from zone depth, contact timing & cover offset (first-contact telemetry)'
      : 'Classified from zone depth, contact timing & cover offset'
  const footerProvenanceNote =
    positionProvenance.mode === 'first_contact_only'
      ? 'Event-only GRID feeds map first-contact positions, not initial setup or hold duration.'
      : positionProvenance.mode === 'setup_verified'
        ? 'Maps barrier-drop setup to first-contact coordinates (static hold duration not directly timed).'
        : 'Mix of verified pre-contact setups and event-only first-contact positions (static hold duration not logged).'
  const resolvedTimingSummary = useMemo(
    () =>
      timingSummary ||
      getTimingSummary({ ...(matchData || {}), rounds: filteredRounds }),
    [timingSummary, matchData, filteredRounds],
  )
  const timingRailRounds = useMemo(() => {
    const bucketRounds = resolvedTimingSummary?.timingBreakdown?.flatMap((b) => b.rounds || [])
    if (Array.isArray(bucketRounds) && bucketRounds.length > 0) return bucketRounds
    return filteredRounds
  }, [resolvedTimingSummary, filteredRounds])

  // Contact timing dots along 0:00 -> 1:40 (expands cleanly if a round exceeds 100s)
  const timingModel = useMemo(() => {
    const validRounds = timingRailRounds.filter((r) => Number.isFinite(r?.timeSec))
    const maxObserved = validRounds.reduce((max, r) => Math.max(max, r.timeSec), 0)
    const domainMax = Math.max(100, Math.ceil(maxObserved / 20) * 20)

    const positioned = validRounds
      .slice()
      .sort((a, b) => a.timeSec - b.timeSec || a.roundNumber - b.roundNumber)
      .map((round) => {
        const { phase, timingWindow } = resolveRoundTimingAndPhase(round)
        const bucketId =
          phase === 'post_plant'
            ? 'post_plant'
            : timingWindow === '0_20'
              ? 'early_0_20'
              : timingWindow === '20_40'
                ? 'mid_20_40'
                : 'late_40_plus'
        const phaseLabel =
          phase === 'post_plant'
            ? 'Post-Plant'
            : phase === 'late_preplant'
              ? '40s+ Pre-Plant'
              : phase === 'mid'
                ? '20–40s'
                : '0–20s'
        return {
          round,
          key: getRoundKey(round),
          pct: Math.max(0, Math.min(100, (round.timeSec / domainMax) * 100)),
          lane: 0,
          bucketId,
          phaseLabel,
        }
      })

    // Separate nearby timestamps slightly vertically so every dot stays clickable
    const lastPctByLane = []
    positioned.forEach((entry) => {
      let assigned = -1
      for (let i = 0; i < lastPctByLane.length; i += 1) {
        if (entry.pct - lastPctByLane[i] >= 3.2) {
          assigned = i
          break
        }
      }
      if (assigned === -1) {
        assigned = lastPctByLane.length
        lastPctByLane.push(entry.pct)
      } else {
        lastPctByLane[assigned] = entry.pct
      }
      entry.lane = assigned % 3
    })

    const earlyEndPct = Math.min(100, (20 / domainMax) * 100)
    const midEndPct = Math.min(100, (40 / domainMax) * 100)
    const avgSec = resolvedTimingSummary?.avgContactTimeSec ?? summary?.avgContactTimeSec ?? null
    const avgPct =
      avgSec !== null
        ? Math.max(0, Math.min(100, (avgSec / domainMax) * 100))
        : null

    const ticks = [0, 20, 40, 60, 100]
    if (domainMax > 100) ticks.push(domainMax)

    return {
      domainMax,
      dots: positioned,
      earlyEndPct,
      midEndPct,
      avgSec,
      avgProfile: resolvedTimingSummary?.aggressionProfile ?? summary?.aggressionProfile ?? null,
      avgPct,
      ticks: ticks.filter((t) => t <= domainMax),
    }
  }, [timingRailRounds, resolvedTimingSummary, summary])

  const arsenalTotalRounds = useMemo(
    () => weaponBreakdown.reduce((total, row) => total + (row.count || 0), 0),
    [weaponBreakdown],
  )
  const orderedEconomyBreakdown = useMemo(() => {
    const byId = new Map(economyBreakdown.map((row) => [row.economyTier, row]))
    return ECONOMY_DISPLAY_ORDER.map((id) => byId.get(id)).filter(Boolean)
  }, [economyBreakdown])
  const halfTotalPlayed = useMemo(
    () => orderedEconomyBreakdown.reduce((total, row) => total + (row.totalSideRounds || 0), 0),
    [orderedEconomyBreakdown],
  )
  const arsenalNoun = useMemo(() => {
    const allArsenalRounds = weaponBreakdown.flatMap((row) => row.rounds || [])
    const isShared =
      allArsenalRounds.length > 0 &&
      countUniqueRounds(allArsenalRounds) !== allArsenalRounds.length
    return isShared ? 'sniper hold' : 'sniper round'
  }, [weaponBreakdown])
  const isOperatorOnlyFilter = String(selectedWeapon || '').trim().toLowerCase() === 'operator'
  const shareHeading = isOperatorOnlyFilter ? 'Operator share' : 'Sniper share'

  const resolvedAngleBreakdown = useMemo(() => {
    if (Array.isArray(angleBreakdown) && angleBreakdown.length > 0) return angleBreakdown
    if (Array.isArray(summary?.angleBreakdown) && summary.angleBreakdown.length > 0) {
      return summary.angleBreakdown
    }
    return getAngleSummary({ rounds: filteredRounds }).angleBreakdown
  }, [angleBreakdown, summary, filteredRounds])

  const angleTotalRounds = useMemo(
    () => resolvedAngleBreakdown.reduce((sum, item) => sum + (item.count || 0), 0),
    [resolvedAngleBreakdown],
  )
  const angleNoun = useMemo(() => {
    const allAngleRounds = resolvedAngleBreakdown.flatMap((row) => row.rounds || [])
    const shared =
      allAngleRounds.length > 0 && countUniqueRounds(allAngleRounds) !== allAngleRounds.length
    const base = isOperatorOnlyFilter ? 'Op' : 'sniper'
    return `${base} ${shared ? 'hold' : 'round'}`
  }, [resolvedAngleBreakdown, isOperatorOnlyFilter])
  const dominantAngleCallout = useMemo(() => {
    if (angleTotalRounds === 0) return '0 rounds'
    const sorted = resolvedAngleBreakdown.slice().sort((a, b) => b.count - a.count)
    const top = sorted[0]
    const tied = sorted.filter((row) => row.count === top.count)
    if (tied.length > 1) return 'Balanced profile'
    return `${top.pct}% ${top.label}`
  }, [resolvedAngleBreakdown, angleTotalRounds])

  const subtitleParts = [
    selectedMap,
    sideLabel,
    `${totalRounds} ${pluralize(totalRounds, opNoun)}`,
    ...activeFilterTags,
  ].filter(Boolean)

  const takeaways = useMemo(
    () =>
      aggregateMode && Array.isArray(externalTakeaways)
        ? externalTakeaways
        : generateTakeaways({
            matchData,
            filters: filters || {
              map: selectedMap || 'ALL',
              side: 'ALL',
              weaponFilter: selectedWeapon,
              economyTier: selectedEconomyTier,
            },
            filteredRounds,
            summary,
            kpis,
            openingDuels,
            operatorSplit,
            weaponBreakdown,
            economyBreakdown,
            heroDropRounds,
            opNoun,
            scoutMode,
          }),
    [
      aggregateMode,
      externalTakeaways,
      matchData,
      filters,
      selectedMap,
      selectedWeapon,
      selectedEconomyTier,
      filteredRounds,
      summary,
      kpis,
      openingDuels,
      operatorSplit,
      weaponBreakdown,
      economyBreakdown,
      heroDropRounds,
      opNoun,
      scoutMode,
    ],
  )

  const handleCopyTakeaways = async () => {
    const markdown = formatTakeawaysMarkdown({
      takeaways,
      opponentName: opponentName || matchData?.meta?.opponentTeam || '',
      matchCount,
      selectedMap,
      sideLabel,
      totalRounds,
      opNoun,
      scoutMode,
    })
    if (!markdown) return
    try {
      await navigator.clipboard?.writeText(markdown)
      setCopiedBrief(true)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopiedBrief(false), 2000)
    } catch {
      // Ignore clipboard write errors in restricted contexts
    }
  }

  return (
    <section
      id="scouting-breakdown"
      aria-label="Scouting breakdown"
      className="w-full border-t border-white/10 bg-[#041120]/55"
    >
      <div className="w-full max-w-[1440px] mx-auto px-5 md:px-8 py-10 lg:py-12 flex flex-col gap-7">
        {/* Section Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
              Scouting breakdown
            </h2>
            <p className="text-sm text-[#8EA4BE] tabular-nums">
              {subtitleParts.join(' · ')}
            </p>
          </div>

          <button
            type="button"
            onClick={onBackToMap}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-[#CBD5E1] hover:text-[#5EEAD4] transition-colors cursor-pointer"
          >
            <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{aggregateMode ? 'Back to summary' : 'Back to map'}</span>
          </button>
        </div>

        {/* 2-Column Bento Grid: Card D (12) + Row 1 [Hold (7) | Timing (5)] + Weak Anchor (12) + Card C (12) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Card D — Sniper Arsenal Mix & Buy Rate by Economy Tier */}
          <article className="lg:col-span-12 bg-[#07182B]/80 border border-white/10 rounded-xl p-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-0 lg:divide-x lg:divide-white/10">
              {/* Left Half: Interactive Sniper Arsenal Mix */}
              <div className="flex flex-col gap-4 lg:pr-8">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex items-baseline gap-2.5">
                    <h3 className="font-display text-lg font-bold text-white tracking-tight">
                      Sniper arsenal
                    </h3>
                    {selectedWeapon !== 'ALL' && (
                      <button
                        type="button"
                        onClick={() => onToggleWeaponFilter?.('ALL')}
                        className="text-[11px] font-medium text-[#5EEAD4] hover:text-white transition-colors cursor-pointer"
                      >
                        Show all
                      </button>
                    )}
                  </div>
                  <SampleSize total={arsenalTotalRounds}>
                    {arsenalTotalRounds} {pluralize(arsenalTotalRounds, arsenalNoun)}
                  </SampleSize>
                </div>

                {arsenalTotalRounds === 0 ? (
                  <p className="text-sm text-[#8EA4BE] py-2">
                    No sniper rounds recorded for this map side filter.
                  </p>
                ) : (
                  <>
                    {/* Sleek Segmented Proportional Bar */}
                    <div
                      role="group"
                      aria-label="Sniper weapon share"
                      className={`h-3 w-full rounded-full overflow-hidden flex bg-white/5 ${
                        weaponBreakdown.filter((w) => w.count > 0).length > 1 ? 'gap-[2px]' : ''
                      }`}
                    >
                      {weaponBreakdown
                        .filter((item) => item.count > 0)
                        .map((item) => {
                          const color = WEAPON_COLORS[item.weapon] || '#5EEAD4'
                          const isSelected = selectedWeapon === item.weapon
                          const isDimmed = selectedWeapon !== 'ALL' && !isSelected
                          return (
                            <button
                              key={item.weapon}
                              type="button"
                              disabled={aggregateMode}
                              onClick={() => !aggregateMode && onToggleWeaponFilter?.(item.weapon)}
                              aria-pressed={aggregateMode ? undefined : isSelected}
                              title={`${item.label} · ${item.sharePct}% (${item.count} of ${arsenalTotalRounds})`}
                              aria-label={`${aggregateMode ? '' : 'Filter by '}${item.label}, ${item.sharePct}% (${formatSample(
                                item.count,
                                arsenalTotalRounds,
                                arsenalNoun,
                              )})`}
                              className={`h-full transition-opacity focus-visible:outline-2 focus-visible:outline-white ${
                                aggregateMode
                                  ? 'opacity-100 cursor-default'
                                  : isDimmed
                                    ? 'opacity-35 hover:opacity-80 cursor-pointer'
                                    : 'opacity-100 hover:opacity-85 cursor-pointer'
                              }`}
                              style={{
                                width: `${(item.count / arsenalTotalRounds) * 100}%`,
                                backgroundColor: color,
                              }}
                            />
                          )
                        })}
                    </div>

                    {/* Interactive Per-Weapon Rows */}
                    <div className="flex flex-col divide-y divide-white/[0.06]">
                      {weaponBreakdown.map((item) => {
                        const color = WEAPON_COLORS[item.weapon] || '#5EEAD4'
                        const isSelected = selectedWeapon === item.weapon
                        const isDimmed = selectedWeapon !== 'ALL' && !isSelected
                        const isEmpty = item.count === 0
                        const impactText = isEmpty
                          ? '0 rounds'
                          : item.duelsFought > 0
                            ? `${item.duelWinPct}% duel win · ${item.totalKills} ${pluralize(
                                item.totalKills,
                                'kill',
                              )}`
                            : `${item.totalKills} ${pluralize(item.totalKills, 'kill')} · no duel`

                        return (
                          <button
                            key={item.weapon}
                            type="button"
                            disabled={aggregateMode || (isEmpty && !isSelected)}
                            aria-pressed={aggregateMode ? undefined : isSelected}
                            onClick={() => !aggregateMode && onToggleWeaponFilter?.(item.weapon)}
                            className={`group flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-left transition-opacity rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5EEAD4] ${
                              aggregateMode
                                ? isEmpty
                                  ? 'opacity-40 cursor-default'
                                  : 'opacity-100 cursor-default'
                                : isEmpty && !isSelected
                                  ? 'opacity-40 cursor-not-allowed'
                                  : isDimmed
                                    ? 'opacity-55 hover:opacity-100 cursor-pointer'
                                    : 'opacity-100 cursor-pointer'
                            }`}
                          >
                            <span className="inline-flex items-center gap-2.5 min-w-0">
                              <span
                                aria-hidden="true"
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: color }}
                              />
                              <span
                                className={`text-sm font-semibold transition-colors ${
                                  isSelected
                                    ? 'text-[#5EEAD4]'
                                    : isEmpty
                                      ? 'text-[#8EA4BE]'
                                      : 'text-white group-hover:text-[#5EEAD4]'
                                }`}
                              >
                                {item.label}
                              </span>
                              {!isEmpty && (
                                <span className="text-xs text-[#8EA4BE] tabular-nums">
                                  {item.sharePct}% ·{' '}
                                  {formatSample(item.count, arsenalTotalRounds, arsenalNoun)}
                                </span>
                              )}
                            </span>

                            <span
                              className={`text-xs tabular-nums ${
                                isEmpty
                                  ? 'text-[#6E849C]'
                                  : item.duelsFought > 0 && item.duelWinPct >= 50
                                    ? 'text-[#CBD5E1]'
                                    : 'text-[#8EA4BE]'
                              }`}
                            >
                              {impactText}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </>
                )}
              </div>

              {/* Right Half: Buy Rate by Economy Tier */}
              <div className="flex flex-col gap-4 lg:pl-8">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex items-baseline gap-2.5">
                    <h3 className="font-display text-lg font-bold text-white tracking-tight">
                      Economy tiers
                    </h3>
                    {selectedEconomyTier !== 'ALL' && (
                      <button
                        type="button"
                        onClick={() => onToggleEconomyTierFilter?.('ALL')}
                        className="text-[11px] font-medium text-[#5EEAD4] hover:text-white transition-colors cursor-pointer"
                      >
                        All tiers
                      </button>
                    )}
                  </div>
                  <span className="text-[11px] text-[#8EA4BE] tabular-nums">
                    {halfTotalPlayed > 0
                      ? `${halfTotalPlayed} ${pluralize(halfTotalPlayed, 'played round')}`
                      : 'Tier totals unavailable'}
                  </span>
                </div>

                <div className="flex flex-col gap-3">
                  {orderedEconomyBreakdown.map((tier) => {
                    const hasPlayedRounds = tier.totalSideRounds > 0
                    const hasSniperRounds = tier.count > 0
                    const isSelected = selectedEconomyTier === tier.economyTier
                    const isDimmed = selectedEconomyTier !== 'ALL' && !isSelected
                    const dominantLabel = dominantTierSniperLabel(tier.weaponCounts)
                    const [singularNoun, pluralNoun] = ECONOMY_NOUNS[tier.economyTier] || [
                      'round',
                      'rounds',
                    ]
                    const tierNoun = tier.totalSideRounds === 1 ? singularNoun : pluralNoun
                    const barWidth =
                      hasPlayedRounds && tier.buyRatePct > 0
                        ? Math.max(4, Math.min(100, tier.buyRatePct))
                        : 0
                    const canFilter = !aggregateMode && (hasSniperRounds || isSelected)

                    return (
                      <button
                        key={tier.economyTier}
                        type="button"
                        disabled={!canFilter}
                        aria-pressed={aggregateMode ? undefined : isSelected}
                        onClick={() => canFilter && onToggleEconomyTierFilter?.(tier.economyTier)}
                        className={`group w-full flex flex-col gap-1.5 text-left rounded focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#5EEAD4] transition-opacity ${
                          aggregateMode
                            ? hasSniperRounds
                              ? 'opacity-100 cursor-default'
                              : 'opacity-65 cursor-default'
                            : !canFilter
                              ? 'opacity-70 cursor-default'
                              : isDimmed
                                ? 'opacity-55 hover:opacity-100 cursor-pointer'
                                : 'opacity-100 cursor-pointer'
                        }`}
                      >
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                          <span className="inline-flex items-baseline gap-2 min-w-0">
                            <span
                              className={`text-sm font-medium transition-colors ${
                                isSelected
                                  ? 'text-[#5EEAD4]'
                                  : canFilter
                                    ? 'text-white group-hover:text-[#5EEAD4]'
                                    : 'text-[#9FB2C5]'
                              }`}
                            >
                              {tier.label}
                            </span>
                            <span className="text-[11px] text-[#6E849C] truncate">
                              {hasSniperRounds ? dominantLabel : 'No sniper'}
                            </span>
                          </span>

                          {hasPlayedRounds ? (
                            <span className="inline-flex items-baseline gap-2 tabular-nums">
                              <span
                                className={`text-sm font-bold ${
                                  tier.buyRatePct > 0 ? 'text-white' : 'text-[#8EA4BE]'
                                }`}
                              >
                                {tier.buyRatePct}%
                              </span>
                              <SampleSize total={tier.totalSideRounds}>
                                {tier.uniqueRounds} of {tier.totalSideRounds} {tierNoun}
                              </SampleSize>
                            </span>
                          ) : hasSniperRounds ? (
                            <span className="inline-flex items-baseline gap-2 tabular-nums">
                              <span className="text-sm font-bold text-[#8EA4BE]">—</span>
                              <SampleSize total={tier.uniqueRounds}>
                                {tier.uniqueRounds} {pluralize(tier.uniqueRounds, opNoun)}
                              </SampleSize>
                            </span>
                          ) : (
                            <span className="inline-flex items-baseline gap-2 tabular-nums text-[#6E849C]">
                              <span className="text-sm font-bold">—</span>
                              <span className="text-[11px]">0 rounds</span>
                            </span>
                          )}
                        </div>

                        <div className="h-2 w-full rounded-full bg-white/5 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${barWidth}%`,
                              background:
                                isSelected || tier.buyRatePct >= 50
                                  ? 'linear-gradient(90deg, #14B8A6 0%, #5EEAD4 100%)'
                                  : 'linear-gradient(90deg, #1E4B68 0%, #38BDF8 100%)',
                            }}
                          />
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </article>

          {/* Row 1 Left — Hold Position Distribution */}
          <article className="lg:col-span-7 bg-[#07182B]/80 border border-white/10 rounded-xl p-6 flex flex-col gap-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <h3 className="font-display text-lg font-bold text-white tracking-tight">
                  Hold positions
                </h3>
                <span className="text-xs text-slate-400 tabular-nums">
                  {holdProvenanceSubtitle}
                </span>
              </div>
              <SampleSize total={totalRounds}>
                from {totalRounds} {pluralize(totalRounds, opNoun)}
              </SampleSize>
            </div>

            {sortedHoldAreas.length === 0 ? (
              <p className="text-sm text-[#8EA4BE] py-6">
                No hold positions recorded for the current filter.
              </p>
            ) : (
              <div className="flex flex-col gap-3.5">
                {visibleHoldAreas.map((item, idx) => {
                  const isTop = idx === 0
                  const hasActiveRound = item.rounds.some((r) => getRoundKey(r) === activeKey)
                  const isHighlighted = isTop || hasActiveRound
                  const barWidth = Math.max(item.count > 0 ? 4 : 0, Math.min(100, item.pct))
                  const pctLabel = formatHoldPercentage(item.pct, item.count)
                  const rowKey = `${item.map || ''}::${item.area}`

                  return (
                    <div key={rowKey} className="flex flex-col gap-2">
                      {aggregateMode ? (
                        <div className="w-full flex flex-col gap-1.5 text-left">
                          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                            <span className="inline-flex flex-wrap items-center gap-1.5 min-w-0">
                              <span className="text-sm font-medium text-white">
                                {item.area}
                              </span>
                              <MapContextTag mapName={item.map} show={isAllMapsView} />
                            </span>
                            <span className="inline-flex items-baseline gap-2 tabular-nums">
                              <span className="text-sm font-bold text-white">{pctLabel}</span>
                              <SampleSize total={totalRounds}>
                                {formatSample(item.count, totalRounds, opNoun)}
                              </SampleSize>
                            </span>
                          </div>

                          <div className="h-2.5 w-full rounded-full bg-white/5 overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{
                                width: `${barWidth}%`,
                                background: isHighlighted
                                  ? 'linear-gradient(90deg, #14B8A6 0%, #5EEAD4 100%)'
                                  : 'linear-gradient(90deg, #1E4B68 0%, #3B7FA3 100%)',
                              }}
                            />
                          </div>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => onInspect?.(item.rounds[0])}
                            aria-label={`Inspect ${item.area}${
                              isAllMapsView && item.map ? ` on ${item.map}` : ''
                            }, ${pctLabel}, held in ${formatSample(
                              item.count,
                              totalRounds,
                              opNoun,
                            )}`}
                            className="group w-full flex flex-col gap-1.5 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#5EEAD4] rounded"
                          >
                            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                              <span className="inline-flex flex-wrap items-center gap-1.5 min-w-0">
                                <span
                                  className={`text-sm font-medium transition-colors ${
                                    hasActiveRound
                                      ? 'text-[#5EEAD4]'
                                      : 'text-white group-hover:text-[#5EEAD4]'
                                  }`}
                                >
                                  {item.area}
                                </span>
                                <MapContextTag mapName={item.map} show={isAllMapsView} />
                              </span>
                              <span className="inline-flex items-baseline gap-2 tabular-nums">
                                <span className="text-sm font-bold text-white">{pctLabel}</span>
                                <SampleSize total={totalRounds}>
                                  {formatSample(item.count, totalRounds, opNoun)}
                                </SampleSize>
                              </span>
                            </div>

                            <div className="h-2.5 w-full rounded-full bg-white/5 overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all duration-300"
                                style={{
                                  width: `${barWidth}%`,
                                  background: isHighlighted
                                    ? 'linear-gradient(90deg, #14B8A6 0%, #5EEAD4 100%)'
                                    : 'linear-gradient(90deg, #1E4B68 0%, #3B7FA3 100%)',
                                }}
                              />
                            </div>
                          </button>

                          <RoundPills
                            rounds={item.rounds}
                            activeKey={activeKey}
                            onInspect={onInspect}
                            context={`hold at ${item.area}`}
                          />
                        </>
                      )}
                    </div>
                  )
                })}

                {hasMoreHoldAreas && (
                  <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedHoldScopeKey((prev) =>
                          prev === holdScopeKey ? null : holdScopeKey,
                        )
                      }
                      aria-expanded={showAllHoldAreas}
                      className="text-xs font-medium text-[#8EA4BE] hover:text-[#5EEAD4] transition-colors cursor-pointer bg-transparent border-0 p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5EEAD4] rounded tabular-nums"
                    >
                      {showAllHoldAreas
                        ? 'Show top 6'
                        : `Show all ${sortedHoldAreas.length} locations`}
                    </button>
                  </div>
                )}
              </div>
            )}
          </article>

          {/* Row 1 Right — Contact Timing & 0–20s vs 20–40s Comparison */}
          <article className="lg:col-span-5 bg-[#07182B]/80 border border-white/10 rounded-xl p-6 flex flex-col gap-4">
              <div className="flex flex-col gap-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-baseline gap-2.5">
                      <h3 className="font-display text-lg font-bold text-white tracking-tight">
                        Contact timing
                      </h3>
                      {selectedTimingWindow !== 'ALL' && (
                        <button
                          type="button"
                          onClick={() => onToggleTimingFilter?.('ALL')}
                          className="text-[11px] font-medium text-[#5EEAD4] hover:text-white transition-colors cursor-pointer"
                        >
                          All windows
                        </button>
                      )}
                    </div>
                    <SampleSize total={resolvedTimingSummary.knownTimingRounds}>
                      {resolvedTimingSummary.knownTimingRounds > 0
                        ? `Time to first contact · ${resolvedTimingSummary.knownTimingRounds} ${pluralize(
                            resolvedTimingSummary.knownTimingRounds,
                            opNoun,
                          )}`
                        : 'Time to first contact · No timed rounds'}
                    </SampleSize>
                  </div>

                  {timingModel.avgSec !== null ? (
                    <div className="flex flex-col items-end text-right tabular-nums">
                      <span className="font-display text-lg font-bold text-[#5EEAD4] leading-tight">
                        {formatClock(timingModel.avgSec)}
                      </span>
                      <span className="text-[11px] font-medium text-[#8EA4BE]">
                        Avg first contact · {timingModel.avgProfile}
                      </span>
                    </div>
                  ) : (
                    <span className="font-display text-lg font-bold text-[#8EA4BE]">—</span>
                  )}
                </div>

                {(!aggregateMode && timingModel.dots.length === 0) ||
                (aggregateMode && resolvedTimingSummary.knownTimingRounds === 0) ? (
                  <p className="text-sm text-[#8EA4BE] py-4">
                    No contact timestamps recorded for this filter.
                  </p>
                ) : (
                  <div className="flex flex-col gap-1 pt-1 pb-0.5">
                    {/* Dedicated Top Lane for Team Average Pill (never collides with segment labels) */}
                    {timingModel.avgPct !== null && (
                      <div aria-hidden="true" className="relative h-5">
                        <span
                          className={`absolute top-0 px-1.5 py-0.5 rounded bg-[#081A2E] border border-[#5EEAD4]/40 text-[10px] font-semibold text-[#5EEAD4] tabular-nums whitespace-nowrap ${
                            timingModel.avgPct <= 10
                              ? 'translate-x-0'
                              : timingModel.avgPct >= 90
                                ? '-translate-x-full'
                                : '-translate-x-1/2'
                          }`}
                          style={{ left: `${timingModel.avgPct}%` }}
                        >
                          avg {formatClock(timingModel.avgSec)}
                        </span>
                      </div>
                    )}

                    {/* Rail Track with subtle hairline dividers at 0:20 and 0:40 */}
                    <div className="relative h-10 flex items-center">
                      {/* Hairline zone dividers */}
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute top-1 bottom-1 w-px bg-white/15 z-[5]"
                        style={{ left: `${timingModel.earlyEndPct}%` }}
                      />
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute top-1 bottom-1 w-px bg-white/15 z-[5]"
                        style={{ left: `${timingModel.midEndPct}%` }}
                      />

                      {/* Shaded zone segments */}
                      <div className="w-full h-2.5 rounded-full overflow-hidden flex bg-white/[0.04] border border-white/[0.06]">
                        <div
                          className="h-full bg-[#5EEAD4]/[0.10] border-r border-white/15"
                          style={{ width: `${timingModel.earlyEndPct}%` }}
                        />
                        <div
                          className="h-full bg-[#38BDF8]/[0.09] border-r border-white/15"
                          style={{ width: `${timingModel.midEndPct - timingModel.earlyEndPct}%` }}
                        />
                        <div
                          className="h-full bg-white/[0.02]"
                          style={{ width: `${100 - timingModel.midEndPct}%` }}
                        />
                      </div>

                      {/* Team Average Vertical Pin */}
                      {timingModel.avgPct !== null && (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute top-0 bottom-0 -translate-x-1/2 z-10 flex flex-col items-center"
                          style={{ left: `${timingModel.avgPct}%` }}
                        >
                          <span className="w-[2px] h-full bg-[#5EEAD4]/85 rounded-full" />
                        </div>
                      )}

                      {/* Round Contact Dots (omitted in aggregate-only mode) */}
                      {!aggregateMode &&
                        timingModel.dots.map(({ round, key, pct, lane, bucketId, phaseLabel }) => {
                        const isActive = key === activeKey
                        const isDimmedDot =
                          selectedTimingWindow !== 'ALL' && bucketId !== selectedTimingWindow
                        const isPostPlantDot = bucketId === 'post_plant'
                        const offsetY = lane === 1 ? -10 : lane === 2 ? 10 : 0
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => onInspect(round)}
                            title={`R${round.roundNumber} · ${formatClock(round.timeSec)} · ${phaseLabel}${
                              round.targetArea ? ` · ${round.targetArea}` : ''
                            }`}
                            aria-label={`Inspect Round ${round.roundNumber} contact at ${formatClock(
                              round.timeSec,
                            )} (${phaseLabel})`}
                            className={`group absolute -translate-x-1/2 -translate-y-1/2 z-20 rounded-full transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5EEAD4] ${
                              isActive
                                ? 'w-3.5 h-3.5 bg-[#5EEAD4] border-2 border-[#041120] ring-2 ring-[#5EEAD4]/50 scale-110'
                                : isPostPlantDot
                                  ? 'w-2.5 h-2.5 bg-[#FBBF24]/90 hover:bg-[#FBBF24] border border-[#041120]/80 hover:scale-125'
                                  : 'w-2.5 h-2.5 bg-[#CBD5E1]/80 hover:bg-[#5EEAD4] border border-[#041120]/80 hover:scale-125'
                            } ${isDimmedDot ? 'opacity-25' : 'opacity-100'}`}
                            style={{
                              left: `${pct}%`,
                              top: `calc(50% + ${offsetY}px)`,
                            }}
                          >
                            <span className="pointer-events-none opacity-0 group-hover:opacity-100 absolute left-1/2 -translate-x-1/2 bottom-full mb-1.5 px-1.5 py-0.5 rounded bg-[#041120]/95 border border-white/15 text-[10px] font-medium text-white whitespace-nowrap tabular-nums shadow-lg transition-opacity z-30">
                              R{round.roundNumber} · {formatClock(round.timeSec)} · {phaseLabel}
                            </span>
                          </button>
                        )
                      })}
                    </div>

                    {/* Zone Segment Labels cleanly below the rail track */}
                    <div className="relative h-4 text-[10px] font-medium tracking-wider text-[#6E849C] tabular-nums">
                      <span
                        className="absolute left-0"
                        style={{ width: `${timingModel.earlyEndPct}%` }}
                      >
                        0–20s
                      </span>
                      <span
                        className="absolute text-center"
                        style={{
                          left: `${timingModel.earlyEndPct}%`,
                          width: `${timingModel.midEndPct - timingModel.earlyEndPct}%`,
                        }}
                      >
                        20–40s
                      </span>
                      <span
                        className="absolute text-right right-0"
                        style={{ width: `${100 - timingModel.midEndPct}%` }}
                      >
                        40s+
                      </span>
                    </div>

                    {/* Axis Tick Labels (0:00 · 0:20 · 0:40 · 1:00 · 1:40) */}
                    <div className="relative h-4 text-[10px] text-[#6E849C] tabular-nums">
                      {timingModel.ticks.map((tick) => {
                        const pct = (tick / timingModel.domainMax) * 100
                        const alignClass =
                          pct <= 2 ? 'translate-x-0' : pct >= 98 ? '-translate-x-full' : '-translate-x-1/2'
                        return (
                          <span
                            key={tick}
                            className={`absolute top-0 ${alignClass}`}
                            style={{ left: `${pct}%` }}
                          >
                            {formatClock(tick)}
                          </span>
                        )
                      })}
                    </div>
                  </div>
                )}

                {/* 0–20s vs 20–40s & Verified Phase Window Comparison Strip (No Nested Cards) */}
                {resolvedTimingSummary.knownTimingRounds > 0 && (
                  <div className="border-t border-white/[0.08] divide-y divide-white/[0.06] pt-1">
                    {resolvedTimingSummary.timingBreakdown.map((bucket) => {
                      const meta = TIMING_WINDOW_STYLE[bucket.id] || {
                        label: bucket.shortLabel,
                        role: '',
                        color: '#38BDF8',
                      }
                      const totalTimed = resolvedTimingSummary.knownTimingRounds
                      const isEmpty = bucket.count === 0
                      const isSelected = selectedTimingWindow === bucket.id
                      const isDimmed = selectedTimingWindow !== 'ALL' && !isSelected
                      const canSelect = !aggregateMode && (!isEmpty || isSelected)
                      const barWidth =
                        bucket.pct > 0 ? Math.max(4, Math.min(100, bucket.pct)) : 0
                      const duelSummary =
                        bucket.duelTotal > 0
                          ? `${bucket.duelWinPct}% duel win`
                          : bucket.count > 0
                            ? 'no duel'
                            : 'No timed contacts'

                      return (
                        <div
                          key={bucket.id}
                          className={`py-2 flex flex-col gap-1 transition-opacity ${
                            isEmpty && !isSelected
                              ? 'opacity-60'
                              : isDimmed
                                ? 'opacity-50 hover:opacity-100'
                                : 'opacity-100'
                          }`}
                        >
                          <div className="grid grid-cols-12 items-center gap-2 text-xs tabular-nums">
                            <button
                              type="button"
                              disabled={!canSelect}
                              aria-pressed={isSelected}
                              onClick={() => canSelect && onToggleTimingFilter?.(bucket.id)}
                              className={`col-span-5 inline-flex items-baseline gap-1.5 min-w-0 text-left rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5EEAD4] ${
                                canSelect ? 'cursor-pointer group' : 'cursor-default'
                              }`}
                            >
                              <span
                                aria-hidden="true"
                                className="w-2 h-2 rounded-full shrink-0 self-center"
                                style={{ backgroundColor: isEmpty ? '#475569' : meta.color }}
                              />
                              <span
                                className={`font-medium truncate transition-colors ${
                                  isSelected
                                    ? 'text-[#5EEAD4]'
                                    : isEmpty
                                      ? 'text-[#8EA4BE]'
                                      : 'text-white group-hover:text-[#5EEAD4]'
                                }`}
                              >
                                {meta.label}
                              </span>
                              {meta.role && (
                                <span className="text-[11px] text-[#6E849C] shrink-0">
                                  {meta.role}
                                </span>
                              )}
                            </button>

                            <div className="col-span-3 flex items-center">
                              <div className="w-full h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                                <div
                                  className="h-full rounded-full transition-all duration-300"
                                  style={{
                                    width: `${barWidth}%`,
                                    backgroundColor: meta.color,
                                  }}
                                />
                              </div>
                            </div>

                            <div className="col-span-4 flex items-baseline justify-end gap-1.5">
                              <span
                                className={`font-bold ${
                                  isEmpty ? 'text-[#8EA4BE]' : 'text-white'
                                }`}
                              >
                                {bucket.pct}%
                              </span>
                              <SampleSize total={bucket.count > 0 ? totalTimed : SMALL_SAMPLE_SIZE}>
                                {bucket.count} of {totalTimed}
                              </SampleSize>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 pl-3.5 text-[11px] tabular-nums">
                            <span className="inline-flex flex-wrap items-center gap-y-0.5 text-[#8EA4BE]">
                              {bucket.dominantArea ? (
                                <>
                                  <span className="inline-flex items-center gap-1.5 text-[#CBD5E1] font-medium">
                                    <span>{bucket.dominantArea}</span>
                                    <MapContextTag mapName={bucket.dominantMap} show={isAllMapsView} />
                                  </span>
                                  <span aria-hidden="true" className="text-slate-600 px-1.5">
                                    ·
                                  </span>
                                  <span
                                    className={
                                      bucket.duelTotal > 0 && bucket.duelWinPct >= 50
                                        ? 'text-[#5EEAD4]'
                                        : 'text-[#8EA4BE]'
                                    }
                                  >
                                    {duelSummary}
                                  </span>
                                </>
                              ) : (
                                <span className="text-[#6E849C]">{duelSummary}</span>
                              )}
                            </span>

                            {!aggregateMode && bucket.rounds.length > 0 && (
                              <RoundPills
                                rounds={bucket.rounds}
                                activeKey={activeKey}
                                onInspect={onInspect}
                                context={`${meta.label} timing window`}
                              />
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Post-Shot Escape Behavior */}
              {escapeStats.totalWithEscape > 0 && (
                <div className="border-t border-white/[0.08] pt-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs">
                  <span className="text-[#8EA4BE] shrink-0">Post-shot escape</span>
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums text-[#CBD5E1]">
                    {escapeStats.items.map((item, idx) => (
                      <span key={item.id} className="inline-flex items-baseline gap-1">
                        {idx > 0 && (
                          <span aria-hidden="true" className="text-slate-600 pr-0.5">
                            ·
                          </span>
                        )}
                        <span>{item.label}</span>
                        <span className="font-semibold text-white">{item.count}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </article>

            {/* Row 2 Full-Width — Weak Anchor & Hero-Drop Risk */}
            <article className="lg:col-span-12 bg-[#07182B]/80 border border-white/10 rounded-xl p-6 flex flex-col gap-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-white/[0.08]">
                <h3 className="font-display text-lg font-bold text-white tracking-tight">
                  {isSelfScout ? 'Exposed Anchor Risk' : 'Weak anchor'}
                </h3>
                {summary.heroDropTotal > 0 ? (
                  summary.weakAnchorAreas.length === 1 ? (
                    <span
                      title={
                        summary.heroDropTotal < SMALL_SAMPLE_SIZE
                          ? `Small sample (under ${SMALL_SAMPLE_SIZE})`
                          : undefined
                      }
                      className={`text-[11px] leading-snug tabular-nums ${
                        summary.heroDropTotal < SMALL_SAMPLE_SIZE
                          ? 'text-[#EAB308]/90'
                          : 'text-[#8EA4BE]'
                      }`}
                    >
                      {formatSample(
                        summary.weakAnchorAreas[0].count,
                        summary.heroDropTotal,
                        'Hero-Drop',
                      )}
                      {summary.heroDropTotal < SMALL_SAMPLE_SIZE && (
                        <span className="sr-only"> (small sample)</span>
                      )}
                    </span>
                  ) : (
                    <span
                      title={
                        summary.heroDropTotal < SMALL_SAMPLE_SIZE
                          ? `Small sample (under ${SMALL_SAMPLE_SIZE})`
                          : undefined
                      }
                      className={`text-[11px] leading-snug tabular-nums ${
                        summary.heroDropTotal < SMALL_SAMPLE_SIZE
                          ? 'text-[#EAB308]/90'
                          : 'text-[#8EA4BE]'
                      }`}
                    >
                      {summary.heroDropTotal} {pluralize(summary.heroDropTotal, 'Hero-Drop')}
                      {summary.heroDropTotal < SMALL_SAMPLE_SIZE && (
                        <span className="sr-only"> (small sample)</span>
                      )}
                    </span>
                  )
                ) : (
                  <span className="text-[11px] text-[#8EA4BE]">0 Hero-Drops</span>
                )}
              </div>

              {summary.weakAnchorAreas.length === 0 ? (
                <p className="text-sm text-[#8EA4BE]">
                  {isSelfScout
                    ? 'No Hero-Drop anchor exposure recorded on this slice.'
                    : 'No Hero-Drop weak anchor exposed on this slice.'}
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-3">
                  {summary.weakAnchorAreas.map((anchor, idx) => {
                    const isLastMobile = idx === summary.weakAnchorAreas.length - 1
                    const desktopTail = summary.weakAnchorAreas.length % 2 === 0 ? 2 : 1
                    const isLastDesktop = idx >= summary.weakAnchorAreas.length - desktopTail
                    const droppers = [
                      ...new Set(
                        (anchor.rounds || [])
                          .map((r) => String(r?.heroDrop?.dropperName || '').trim())
                          .filter(Boolean),
                      ),
                    ]
                    const keptWeapons = [
                      ...new Set(
                        (anchor.rounds || [])
                          .map((r) => String(r?.heroDrop?.keptWeapon || '').trim())
                          .filter(Boolean),
                      ),
                    ]
                    const patternLine =
                      anchor.patternSummary ||
                      [
                        droppers.length > 0 ? droppers.join(' / ') : null,
                        keptWeapons.length > 0 ? keptWeapons.join(' / ') : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')

                    return (
                      <div
                        key={`${anchor.map || ''}::${anchor.area}`}
                        className={`flex flex-col gap-1 ${
                          !isLastMobile ? 'pb-2.5 border-b border-white/[0.06]' : ''
                        } ${isLastDesktop ? 'md:pb-0 md:border-b-0' : ''}`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="text-sm font-semibold text-white">{anchor.area}</span>
                            <MapContextTag mapName={anchor.map} show={isAllMapsView} />
                          </div>
                          {aggregateMode ? (
                            <span className="text-xs text-[#EAB308]/90 tabular-nums shrink-0">
                              {formatSample(anchor.count, summary.heroDropTotal, 'Hero-Drop')}
                            </span>
                          ) : (
                            <RoundPills
                              rounds={anchor.rounds}
                              activeKey={activeKey}
                              onInspect={onInspect}
                              context={`Hero-Drop anchor at ${anchor.area}`}
                            />
                          )}
                        </div>
                        {patternLine && (
                          <span className="text-xs text-[#8EA4BE] tabular-nums">
                            {patternLine}
                          </span>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </article>

          {/* Angle Aggression Breakdown Visual */}
          <article className="lg:col-span-12 bg-[#07182B]/80 border border-white/10 rounded-xl p-6 flex flex-col gap-4">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div className="flex flex-wrap items-baseline gap-3">
                <h3 className="font-display text-lg font-bold text-white tracking-tight">
                  Angle aggression
                </h3>
                {selectedAngleType !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => onToggleAngleFilter?.('ALL')}
                    className="text-[11px] font-medium text-[#5EEAD4] hover:text-white transition-colors cursor-pointer"
                  >
                    Show all
                  </button>
                )}
                <span className="text-xs text-slate-400">
                  {angleMethodologyCue}
                </span>
              </div>

              <div className="flex items-baseline gap-2.5 tabular-nums">
                <span
                  className={`text-sm font-semibold ${
                    angleTotalRounds > 0 && angleTotalRounds < SMALL_SAMPLE_SIZE
                      ? 'text-[#EAB308]/95'
                      : 'text-white'
                  }`}
                >
                  {dominantAngleCallout}
                </span>
                {angleTotalRounds > 0 && (
                  <SampleSize total={angleTotalRounds}>
                    {angleTotalRounds} {pluralize(angleTotalRounds, angleNoun)}
                  </SampleSize>
                )}
              </div>
            </div>

            {angleTotalRounds === 0 ? (
              <p className="text-sm text-[#8EA4BE] py-2">
                No angle aggression telemetry available for this slice.
              </p>
            ) : (
              <>
                {/* Compact 3-Segment Proportional Bar */}
                <div
                  role="group"
                  aria-label="Angle aggression distribution"
                  className={`h-2 w-full rounded-full overflow-hidden flex bg-white/5 ${
                    resolvedAngleBreakdown.filter((r) => r.count > 0).length > 1 ? 'gap-[2px]' : ''
                  }`}
                >
                  {resolvedAngleBreakdown
                    .filter((item) => item.count > 0)
                    .map((item) => {
                      const color = ANGLE_COLORS[item.type] || '#38BDF8'
                      const isSelected = selectedAngleType === item.type
                      const isDimmed = selectedAngleType !== 'ALL' && !isSelected
                      return (
                        <button
                          key={item.type}
                          type="button"
                          disabled={aggregateMode}
                          onClick={() => !aggregateMode && onToggleAngleFilter?.(item.type)}
                          aria-pressed={aggregateMode ? undefined : isSelected}
                          title={`${item.label} · ${item.pct}% (${formatSample(
                            item.count,
                            angleTotalRounds,
                            angleNoun,
                          )})`}
                          aria-label={`${aggregateMode ? '' : 'Filter by '}${item.label}, ${item.pct}%`}
                          className={`h-full transition-opacity focus-visible:outline-2 focus-visible:outline-white ${
                            aggregateMode
                              ? 'opacity-100 cursor-default'
                              : isDimmed
                                ? 'opacity-35 hover:opacity-80 cursor-pointer'
                                : 'opacity-100 hover:opacity-85 cursor-pointer'
                          }`}
                          style={{
                            width: `${(item.count / angleTotalRounds) * 100}%`,
                            backgroundColor: color,
                          }}
                        />
                      )
                    })}
                </div>

                {/* 3 Structured Hairline-Separated Rows */}
                <div className="flex flex-col divide-y divide-white/[0.06]">
                  {resolvedAngleBreakdown.map((item) => {
                    const color = ANGLE_COLORS[item.type] || '#38BDF8'
                    const isSelected = selectedAngleType === item.type
                    const isDimmed = selectedAngleType !== 'ALL' && !isSelected
                    const isEmpty = item.count === 0
                    const canFilter = !aggregateMode && (!isEmpty || isSelected)
                    const barWidth =
                      item.count > 0 ? Math.max(4, Math.min(100, item.pct)) : 0

                    return (
                      <div
                        key={item.type}
                        className={`grid grid-cols-1 md:grid-cols-12 gap-x-6 gap-y-2 items-center py-3 first:pt-1 last:pb-0 transition-opacity ${
                          isEmpty && !isSelected
                            ? 'opacity-45'
                            : isDimmed
                              ? 'opacity-55 hover:opacity-100'
                              : 'opacity-100'
                        }`}
                      >
                        {/* Left: Dot + Interactive Label + Micro-Subtitle */}
                        <div className="md:col-span-4 flex flex-col gap-0.5 min-w-0">
                          <button
                            type="button"
                            disabled={!canFilter}
                            aria-pressed={isSelected}
                            onClick={() => canFilter && onToggleAngleFilter?.(item.type)}
                            className={`group inline-flex items-center gap-2.5 text-left w-fit rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5EEAD4] ${
                              canFilter ? 'cursor-pointer' : 'cursor-not-allowed'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: color }}
                            />
                            <span
                              className={`text-sm font-semibold transition-colors ${
                                isSelected
                                  ? 'text-[#5EEAD4]'
                                  : canFilter
                                    ? 'text-white group-hover:text-[#5EEAD4]'
                                    : 'text-[#8EA4BE]'
                              }`}
                            >
                              {item.label}
                            </span>
                          </button>
                          <span className="text-xs text-[#8EA4BE] pl-5">
                            {ANGLE_SUBTITLES[item.type]}
                          </span>
                        </div>

                        {/* Middle: Proportional Bar + % + Sample Count */}
                        <button
                          type="button"
                          disabled={!canFilter}
                          onClick={() => canFilter && onToggleAngleFilter?.(item.type)}
                          aria-label={`Filter by ${item.label}: ${item.pct}% (${formatSample(
                            item.count,
                            angleTotalRounds,
                            angleNoun,
                          )})`}
                          className={`md:col-span-4 flex flex-col gap-1.5 text-left rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5EEAD4] ${
                            canFilter ? 'cursor-pointer' : 'cursor-not-allowed'
                          }`}
                        >
                          <div className="flex items-baseline justify-between gap-2 tabular-nums">
                            <span className="text-sm font-bold text-white">{item.pct}%</span>
                            <SampleSize total={angleTotalRounds}>
                              {formatSample(item.count, angleTotalRounds, angleNoun)}
                            </SampleSize>
                          </div>
                          <div className="h-2 w-full rounded-full bg-white/5 overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{
                                width: `${barWidth}%`,
                                backgroundColor: color,
                              }}
                            />
                          </div>
                        </button>

                        {/* Right: Duel Win Rate + Borderless Proof Round Links */}
                        <div className="md:col-span-4 flex flex-wrap items-center justify-between md:justify-end gap-x-4 gap-y-1.5">
                          <span className="text-xs tabular-nums text-[#CBD5E1] whitespace-nowrap">
                            {item.duelTotal > 0 ? (
                              <span
                                className={
                                  item.duelWinPct >= 50 ? 'text-[#CBD5E1]' : 'text-[#8EA4BE]'
                                }
                              >
                                {item.duelWinPct}% duel win
                              </span>
                            ) : (
                              <span className="text-[#6E849C]">—</span>
                            )}
                          </span>

                          {!aggregateMode && item.rounds.length > 0 && (
                            <RoundPills
                              rounds={item.rounds}
                              activeKey={activeKey}
                              onInspect={onInspect}
                              context={`${item.label} angle hold`}
                            />
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </>
            )}
          </article>

          {/* Card C — Sniper Roster Share & Opening Duels */}
          <article className="lg:col-span-12 bg-[#07182B]/80 border border-white/10 rounded-xl p-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-0 lg:divide-x lg:divide-white/10">
              {/* Left Half: Sniper Share Segmented Stacked Bar */}
              <div className="flex flex-col gap-4 lg:pr-8">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-display text-lg font-bold text-white tracking-tight">
                    {shareHeading}
                  </h3>
                  <SampleSize total={totalRounds}>
                    {totalRounds} {pluralize(totalRounds, opNoun)}
                  </SampleSize>
                </div>

                {operatorSplit.length === 0 ? (
                  <p className="text-sm text-[#8EA4BE] py-2">
                    No {isOperatorOnlyFilter ? 'Operator' : 'sniper'} records for this filter.
                  </p>
                ) : (
                  <>
                    {/* Single Segmented Horizontal Bar */}
                    <div
                      role="group"
                      aria-label={`${shareHeading} by player`}
                      className={`h-3.5 w-full rounded-full overflow-hidden flex bg-white/5 ${
                        operatorSplit.length > 1 ? 'gap-[2px]' : ''
                      }`}
                    >
                      {operatorSplit.map((operator, idx) => {
                        const pct = Math.round((operator.count / operator.total) * 100)
                        const color = OPERATOR_COLORS[idx % OPERATOR_COLORS.length]
                        return (
                          <button
                            key={operator.sniperId}
                            type="button"
                            disabled={aggregateMode}
                            onClick={() => !aggregateMode && onInspect?.(operator.rounds[0])}
                            title={`${operator.name} · ${pct}% (${operator.count} ${pluralize(
                              operator.count,
                              'rd',
                            )})`}
                            aria-label={`${aggregateMode ? '' : 'Inspect '}${operator.name}, ${pct}% (${formatSample(
                              operator.count,
                              operator.total,
                              opNoun,
                            )})`}
                            className={`h-full transition-opacity focus-visible:outline-2 focus-visible:outline-white ${
                              aggregateMode ? 'cursor-default' : 'hover:opacity-85 cursor-pointer'
                            }`}
                            style={{
                              width: `${(operator.count / operator.total) * 100}%`,
                              backgroundColor: color,
                            }}
                          />
                        )
                      })}
                    </div>

                    {/* Compact Legend Rows */}
                    <div className="flex flex-col gap-3">
                      {operatorSplit.map((operator, idx) => {
                        const pct = Math.round((operator.count / operator.total) * 100)
                        const color = OPERATOR_COLORS[idx % OPERATOR_COLORS.length]
                        return (
                          <div
                            key={operator.sniperId}
                            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
                          >
                            {aggregateMode ? (
                              <span className="inline-flex items-center gap-2.5 text-left">
                                <span
                                  aria-hidden="true"
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: color }}
                                />
                                <span className="text-sm font-semibold text-white">
                                  {operator.name}
                                </span>
                                {operator.agent && (
                                  <span className="text-xs text-[#8AB8F1]">{operator.agent}</span>
                                )}
                                <span className="text-xs text-[#8EA4BE] tabular-nums">
                                  {pct}% ({formatSample(operator.count, operator.total, 'round')})
                                </span>
                              </span>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onInspect?.(operator.rounds[0])}
                                  className="inline-flex items-center gap-2.5 text-left group cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5EEAD4] rounded"
                                >
                                  <span
                                    aria-hidden="true"
                                    className="w-2.5 h-2.5 rounded-full shrink-0"
                                    style={{ backgroundColor: color }}
                                  />
                                  <span className="text-sm font-semibold text-white group-hover:text-[#5EEAD4] transition-colors">
                                    {operator.name}
                                  </span>
                                  <span className="text-xs text-[#8EA4BE] tabular-nums">
                                    {pct}% ({operator.count} {pluralize(operator.count, 'rd')})
                                  </span>
                                </button>

                                <RoundPills
                                  rounds={operator.rounds}
                                  activeKey={activeKey}
                                  onInspect={onInspect}
                                  context={`with ${operator.name}`}
                                />
                              </>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </>
                )}
              </div>

              {/* Right Half: Opening Duels Outcome Track */}
              <div className="flex flex-col gap-4 lg:pl-8">
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <h3 className="font-display text-lg font-bold text-white tracking-tight">
                    Opening duels
                  </h3>
                  <div className="inline-flex items-baseline gap-2 tabular-nums">
                    <span
                      className={`font-display text-lg font-bold ${
                        openingDuels.pct === null
                          ? 'text-[#8EA4BE]'
                          : openingDuels.pct >= 50
                            ? 'text-[#5EEAD4]'
                            : 'text-[#F87171]'
                      }`}
                    >
                      {openingDuels.pct === null ? '—' : `${openingDuels.pct}%`}
                    </span>
                    <SampleSize total={openingDuels.total}>
                      {openingDuels.total === 0
                        ? '0 opening duels'
                        : `${formatSample(openingDuels.wins, openingDuels.total, 'opening duel')} won`}
                    </SampleSize>
                  </div>
                </div>

                {openingDuels.total === 0 ? (
                  <p className="text-sm text-[#8EA4BE] py-2">
                    No opening-phase duels recorded in this filter.
                  </p>
                ) : aggregateMode ? (
                  <div className="flex flex-col gap-3 pt-2">
                    <div
                      role="img"
                      aria-label={`Opening duels: ${openingDuels.wins} won, ${openingDuels.lossesOrTraded ?? Math.max(0, openingDuels.total - openingDuels.wins)} lost or traded`}
                      className="h-3 w-full rounded-full overflow-hidden flex bg-white/5 gap-[2px]"
                    >
                      {openingDuels.wins > 0 && (
                        <div
                          className="h-full bg-[#5EEAD4]"
                          style={{ width: `${(openingDuels.wins / openingDuels.total) * 100}%` }}
                        />
                      )}
                      {openingDuels.total - openingDuels.wins > 0 && (
                        <div
                          className="h-full bg-[#F87171]"
                          style={{
                            width: `${((openingDuels.total - openingDuels.wins) / openingDuels.total) * 100}%`,
                          }}
                        />
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 text-xs tabular-nums">
                      <span className="text-[#CBD5E1]">
                        {openingDuels.wins} {pluralize(openingDuels.wins, 'win')} ·{' '}
                        {openingDuels.total - openingDuels.wins} lost / traded
                      </span>

                      <div className="flex items-center gap-4 text-[11px] text-[#8EA4BE]">
                        <span className="inline-flex items-center gap-1.5">
                          <span aria-hidden="true" className="w-2 h-2 rounded-full bg-[#5EEAD4]" />
                          Duel won
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span aria-hidden="true" className="w-2 h-2 rounded-full bg-[#F87171]" />
                          Duel lost / traded
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3 pt-2">
                    {/* Horizontal Node Track */}
                    <div className="relative flex flex-wrap items-center gap-4 sm:gap-6">
                      <span
                        aria-hidden="true"
                        className="pointer-events-none hidden sm:block absolute left-2 right-2 top-[11px] h-px bg-white/10"
                      />
                      {openingDuels.rounds.map((round) => {
                        const key = getRoundKey(round)
                        const isActive = key === activeKey
                        const won = String(round.outcome || '').trim().toLowerCase() === 'kill'
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => onInspect(round)}
                            title={`R${round.roundNumber} · ${outcomeLabel(round.outcome)}${
                              round.targetArea ? ` · ${round.targetArea}` : ''
                            }`}
                            aria-label={`Inspect Round ${round.roundNumber} opening duel (${outcomeLabel(
                              round.outcome,
                            )})`}
                            aria-current={isActive ? 'true' : undefined}
                            className="group relative z-10 flex flex-col items-center gap-1.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#5EEAD4] rounded-md"
                          >
                            <span
                              className={`w-6 h-6 rounded-full flex items-center justify-center bg-[#07182B] border transition-all ${
                                isActive
                                  ? won
                                    ? 'border-[#5EEAD4] ring-2 ring-[#5EEAD4]/35'
                                    : 'border-[#F87171] ring-2 ring-[#F87171]/35'
                                  : 'border-white/15 group-hover:border-white/40'
                              }`}
                            >
                              <span
                                className={`w-2.5 h-2.5 rounded-full ${
                                  won ? 'bg-[#5EEAD4]' : 'bg-[#F87171]'
                                }`}
                              />
                            </span>
                            <span
                              className={`text-[11px] font-medium tabular-nums transition-colors ${
                                isActive
                                  ? 'text-[#5EEAD4]'
                                  : 'text-[#94A3B8] group-hover:text-white'
                              }`}
                            >
                              R{round.roundNumber}
                            </span>
                          </button>
                        )
                      })}
                    </div>

                    {/* Minimal Outcome Key */}
                    <div className="flex items-center gap-4 text-[11px] text-[#8EA4BE] pt-1">
                      <span className="inline-flex items-center gap-1.5">
                        <span aria-hidden="true" className="w-2 h-2 rounded-full bg-[#5EEAD4]" />
                        Duel won
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span aria-hidden="true" className="w-2 h-2 rounded-full bg-[#F87171]" />
                        Duel lost / traded
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </article>

          {/* Coaching Takeaways — Full-Width Clean Card Above Footer */}
          <article className="lg:col-span-12 bg-[#07182B]/80 border border-white/10 rounded-xl p-6 flex flex-col gap-5">
            <div className="flex flex-col gap-2 pb-4 border-b border-white/[0.08]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-display text-lg font-bold text-white tracking-tight">
                  {isSelfScout ? 'Self-scout action plan' : 'Coaching takeaways'}
                </h3>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                  <span className="text-[#8EA4BE] tabular-nums">
                    {aggregateMode
                      ? `${resolvedAggregateBreadth} · `
                      : matchCount > 1
                        ? `${matchCount}-Match Series · `
                        : ''}
                    {selectedMap} {sideLabel} · {totalRounds} {pluralize(totalRounds, opNoun)}
                  </span>

                  <button
                    type="button"
                    onClick={handleCopyTakeaways}
                    disabled={takeaways.length === 0}
                    className={`inline-flex items-center gap-1.5 bg-transparent border-0 text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5EEAD4] rounded ${
                      copiedBrief
                        ? 'text-[#5EEAD4]'
                        : 'text-[#CBD5E1] hover:text-[#5EEAD4]'
                    }`}
                  >
                    {copiedBrief ? (
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{copiedBrief ? 'Copied' : 'Copy brief'}</span>
                  </button>

                  {typeof onOpenExport === 'function' && (
                    <button
                      type="button"
                      onClick={onOpenExport}
                      className="bg-transparent border-0 text-xs font-medium text-[#8EA4BE] hover:text-white transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5EEAD4] rounded"
                    >
                      Export
                    </button>
                  )}
                </div>
              </div>
              {Boolean(matchData?.meta?.isSyntheticSelfDemo) && (
                <p className="text-xs text-[#8EA4BE] leading-snug">
                  Synthetic 2-match demonstration of the Cloud9 self-scouting workflow — not real VCT match telemetry. Import any local GRID JSON to self-scout real matches.
                </p>
              )}
            </div>

            {takeaways.length === 0 ? (
              <p className="text-sm text-[#8EA4BE] py-1">
                No sniper rounds match this filter to summarize.
              </p>
            ) : (
              (() => {
                const primaryTakeaways = takeaways.filter((item) => !item.isWatchlist)
                const watchlistTakeaways = takeaways.filter((item) => item.isWatchlist)
                const renderTakeawayItem = (item) => (
                  <div key={item.id} className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className="inline-flex items-center gap-2">
                          <span
                            aria-hidden="true"
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: item.accentColor }}
                          />
                          <span className="text-[11px] tracking-wider font-semibold text-slate-400 uppercase">
                            {item.category}
                          </span>
                        </span>
                        {item.confidence && (
                          <ConfidenceTag
                            confidence={item.confidence}
                            evidenceLabel={item.evidenceLabel}
                            sample={item.confidenceSample}
                          />
                        )}
                      </span>

                      <SampleSize total={item.sampleSize}>{item.evidenceLabel}</SampleSize>
                    </div>

                    <p className="text-sm text-slate-200 leading-relaxed tabular-nums">
                      {item.segments.map((seg, idx) =>
                        seg.strong ? (
                          <span key={idx} className="text-white font-medium">
                            {seg.text}
                          </span>
                        ) : (
                          seg.text
                        ),
                      )}
                    </p>

                    {!aggregateMode && (
                      <RoundPills
                        rounds={item.rounds}
                        activeKey={activeKey}
                        onInspect={onInspect}
                        context={`for ${item.category.toLowerCase()}`}
                      />
                    )}
                  </div>
                )

                return (
                  <div className="flex flex-col gap-5">
                    {primaryTakeaways.length > 0 ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-5">
                        {primaryTakeaways.map(renderTakeawayItem)}
                      </div>
                    ) : (
                      <p className="text-xs sm:text-sm text-[#8EA4BE]">
                        No established or emerging patterns in this filter yet — see watchlist checks below.
                      </p>
                    )}

                    {watchlistTakeaways.length > 0 && (
                      <div className="border-t border-white/[0.08] pt-4 flex flex-col gap-3.5">
                        <h4 className="text-[11px] font-semibold tracking-[0.12em] uppercase text-[#F59E0B]/85">
                          Observed once — investigate further
                        </h4>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-5">
                          {watchlistTakeaways.map(renderTakeawayItem)}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })()
            )}
          </article>
        </div>

        {/* Single Understated Footnote */}
        <footer className="flex flex-wrap items-center justify-between gap-2 pt-2 text-[11px] text-[#6E849C]">
          <span>
            Muted amber counts indicate fewer than {SMALL_SAMPLE_SIZE} sampled rounds. ·{' '}
            {footerProvenanceNote}
          </span>
          <span>Match data provided by GRID · Not endorsed by Riot Games</span>
        </footer>
      </div>
    </section>
  )
}
