import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy, Download, ImageDown, Loader2, X } from 'lucide-react'
import {
  formatAggregateBreadth,
  isAggregateCaseStudyData,
  resolveAggregateDefaultSide,
} from '../utils/aggregateCaseStudyAdapter'
import {
  buildBriefFilename,
  buildFullSeriesFilename,
  buildFullSeriesMarkdown,
  buildMarkdownBrief,
  downloadPngBrief,
  formatEconomyTierFilterLabel,
  formatWeaponFilterLabel,
  getExportRoundNoun,
  renderPngBriefBlob,
  triggerBlobDownload,
} from '../utils/exportBrief'
import { countUniqueRounds, getMatchCount, pluralize, sortRounds } from '../utils/matchAnalytics'
import RoundPills from './RoundEvidence'

const EMPTY_FILTERS = {}
const EMPTY_ROUNDS = []

const TIMING_WINDOW_LABELS = {
  early_0_20: '0–20s',
  mid_20_40: '20–40s',
  late_40_plus: '40s+ Pre-Plant',
  post_plant: 'Post-Plant',
}

function formatScopeLabel(value, fallback) {
  if (!value || String(value).trim().toLowerCase() === 'all') return fallback
  const s = String(value).trim()
  const lower = s.toLowerCase()
  if (lower === 'full-buy') return 'Full Buy'
  if (lower === 'hero-drop') return 'Hero-Drop'
  if (lower === 'late_preplant' || lower === 'late-preplant') return 'Late Pre-Plant'
  if (lower === 'post_plant' || lower === 'post-plant') return 'Post-Plant'
  if (TIMING_WINDOW_LABELS[lower]) return TIMING_WINDOW_LABELS[lower]
  return s.charAt(0).toUpperCase() + s.slice(1)
}

// One group per map and side, since round numbers repeat across maps
function groupByMapSide(rounds) {
  const groups = new Map()
  for (const round of sortRounds(rounds)) {
    const side = String(round.side).toLowerCase() === 'attack' ? 'Attack' : 'Defense'
    const label = `${round.map} ${side}`
    groups.set(label, [...(groups.get(label) || []), round])
  }
  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([label, groupRounds]) => ({ label, rounds: groupRounds }))
}

export default function ExportBriefModal({ isOpen, onClose, exportParams, onInspectRound }) {
  const [format, setFormat] = useState('md') // 'md' | 'png'
  const [mdScope, setMdScope] = useState('current') // 'current' | 'full'
  const [copied, setCopied] = useState(false)
  const [busyPng, setBusyPng] = useState(false)
  const [status, setStatus] = useState({
    text: 'Ready to export filtered coach brief.',
    tone: 'muted', // 'muted' | 'ok' | 'error'
  })
  const [pngState, setPngState] = useState({
    key: null,
    url: null,
    blob: null,
    error: null,
  })

  const mdRef = useRef(null)
  const statusTimerRef = useRef(null)
  const activeUrlRef = useRef(null)

  const matchData = exportParams?.matchData
  const isAggregate = isAggregateCaseStudyData(matchData)
  const filters = exportParams?.filters ?? EMPTY_FILTERS
  const filteredRounds = Array.isArray(exportParams?.filteredRounds)
    ? exportParams.filteredRounds
    : EMPTY_ROUNDS
  const sniperMap = exportParams?.sniperMap ?? EMPTY_FILTERS

  const opponentTeam = matchData?.meta?.opponentTeam || 'Unknown Opponent'
  const isSelfScout = matchData?.meta?.scoutMode === 'self'
  const scoutedTeamName = isSelfScout
    ? matchData?.meta?.teamName || matchData?.teamName || opponentTeam
    : opponentTeam
  const matchCount = getMatchCount(matchData)
  const selectedAggregateSlice = isAggregate && typeof filters.map === 'string'
    ? Object.entries(matchData?.mapAggregates || {}).find(
        ([mapName]) => mapName.toLowerCase() === filters.map.toLowerCase(),
      )?.[1]
    : null
  const aggregateMatchCount = selectedAggregateSlice?.matchCount || matchCount
  const aggregateSeriesCount =
    selectedAggregateSlice?.seriesCount || matchData?.seriesCount || matchData?.meta?.seriesCount || null
  const aggregateBreadth = formatAggregateBreadth(
    aggregateMatchCount,
    aggregateSeriesCount,
    selectedAggregateSlice?.aggregateBreadth || (!selectedAggregateSlice ? matchData?.aggregateBreadth : null),
  )
  const isSynthetic = Boolean(matchData?.meta?.isSynthetic)
  const isSyntheticSelfDemo = Boolean(matchData?.meta?.isSyntheticSelfDemo)
  const mapLabel = formatScopeLabel(filters.map, 'All Maps')
  const sideNorm = String(filters.side || (isAggregate ? resolveAggregateDefaultSide(matchData) : 'all')).trim().toLowerCase()
  const sideLabel =
    sideNorm === 'defense' ? 'Defense' : sideNorm === 'attack' ? 'Attack' : 'Both Sides'
  const sideTextColor =
    sideNorm === 'defense'
      ? 'text-[#6FE6C8]'
      : sideNorm === 'attack'
        ? 'text-[#FFB4AB]'
        : 'text-[#D3E4F8]'
  const sniperLabel =
    filters.sniperId && String(filters.sniperId).trim().toLowerCase() !== 'all'
      ? sniperMap[filters.sniperId]?.name || filters.sniperId
      : 'All Players'
  const weaponFilterLabel = formatWeaponFilterLabel(filters.weaponFilter)
  const economyTierLabel = formatEconomyTierFilterLabel(filters.economyTier)
  const phaseLabel = formatScopeLabel(filters.phase, 'All Phases')
  const timingWindowLabel = formatScopeLabel(filters.timingWindow, 'All Windows')
  const economyLabel = formatScopeLabel(filters.economy, 'All Buy Types')
  const opNoun = getExportRoundNoun(filteredRounds, filters.weaponFilter)

  const isFullSeries = format === 'md' && mdScope === 'full'

  const aggregateSideCount = isAggregate
    ? sideNorm === 'attack'
      ? matchData?.sides?.Attack?.sampleSummary?.totalSniperRounds || 0
      : matchData?.sides?.Defense?.sampleSummary?.totalSniperRounds || 0
    : 0
  const aggregateTotalCount = isAggregate
    ? (matchData?.sides?.Attack?.sampleSummary?.totalSniperRounds || 0) +
      (matchData?.sides?.Defense?.sampleSummary?.totalSniperRounds || 0)
    : 0

  const seriesOpRoundCount = useMemo(
    () =>
      isAggregate
        ? aggregateTotalCount
        : Array.isArray(matchData?.rounds)
          ? matchData.rounds.length
          : 0,
    [isAggregate, aggregateTotalCount, matchData],
  )

  const mdFilename = useMemo(
    () =>
      mdScope === 'full'
        ? buildFullSeriesFilename(matchData)
        : buildBriefFilename(matchData, filters, 'md'),
    [mdScope, matchData, filters],
  )
  const pngFilename = useMemo(
    () => buildBriefFilename(matchData, filters, 'png'),
    [matchData, filters],
  )
  const currentMarkdownText = useMemo(
    () => (exportParams ? buildMarkdownBrief(exportParams) : ''),
    [exportParams],
  )
  const markdownText = useMemo(() => {
    if (mdScope === 'full') return matchData ? buildFullSeriesMarkdown(matchData) : ''
    return currentMarkdownText
  }, [mdScope, matchData, currentMarkdownText])

  const renderKey = useMemo(() => {
    if (!isOpen || format !== 'png' || !exportParams) return null
    return `${pngFilename}|${matchCount}|${filteredRounds.length}|${currentMarkdownText.length}|${isSynthetic ? 's' : 'g'}|${filters.sniperId}|${filters.weaponFilter}|${filters.economyTier}|${filters.timingWindow}|${filters.phase}|${filters.economy}|${filteredRounds.map((r) => `${r.roundNumber}-${r.sniperWeapon || 'op'}-${r.counterPlay?.priority || ''}-${r.counterPlay?.recommendedAgent || ''}`).join(',')}`
  }, [
    isOpen,
    format,
    exportParams,
    pngFilename,
    matchCount,
    filteredRounds,
    currentMarkdownText,
    isSynthetic,
    filters.sniperId,
    filters.weaponFilter,
    filters.economyTier,
    filters.timingWindow,
    filters.phase,
    filters.economy,
  ])

  const resetStatusLater = useCallback((nextText, tone = 'ok', delayMs = 2400) => {
    setStatus({ text: nextText, tone })
    if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current)
    statusTimerRef.current = window.setTimeout(() => {
      setStatus({ text: 'Ready to export filtered coach brief.', tone: 'muted' })
      setCopied(false)
    }, delayMs)
  }, [])

  // Close on Escape
  useEffect(() => {
    if (!isOpen) return undefined
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && typeof onClose === 'function') {
        onClose()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  // Reset Markdown scroll position to top when modal opens or scope switches
  useEffect(() => {
    if (isOpen && mdRef.current) {
      mdRef.current.scrollTop = 0
    }
  }, [isOpen, format, mdScope])

  // Generate live HiDPI PNG preview when PNG tab is active
  useEffect(() => {
    if (!isOpen || format !== 'png' || !exportParams || !renderKey) return undefined
    let cancelled = false

    renderPngBriefBlob(exportParams)
      .then((blob) => {
        if (cancelled) return
        const nextUrl = URL.createObjectURL(blob)
        if (activeUrlRef.current) {
          URL.revokeObjectURL(activeUrlRef.current)
        }
        activeUrlRef.current = nextUrl
        setPngState({ key: renderKey, url: nextUrl, blob, error: null })
      })
      .catch(() => {
        if (cancelled) return
        setPngState({
          key: renderKey,
          url: null,
          blob: null,
          error: 'Unable to render PNG scouting card preview.',
        })
      })

    return () => {
      cancelled = true
    }
  }, [isOpen, format, exportParams, renderKey])

  // Clean up object URLs and timers on unmount
  useEffect(() => {
    return () => {
      if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current)
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current)
        activeUrlRef.current = null
      }
    }
  }, [])

  const handleClose = useCallback(() => {
    if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current)
    setCopied(false)
    setStatus({ text: 'Ready to export filtered coach brief.', tone: 'muted' })
    if (typeof onClose === 'function') onClose()
  }, [onClose])

  const handleCopyMarkdown = useCallback(async () => {
    if (!exportParams) return
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(markdownText)
        setCopied(true)
        resetStatusLater('Copied Markdown to clipboard!', 'ok')
        return
      } catch {
        // Fall through to selection feedback
      }
    }
    mdRef.current?.select()
    resetStatusLater(
      'Clipboard unavailable — text selected for manual copy (Ctrl/Cmd+C).',
      'error',
      3500,
    )
  }, [exportParams, markdownText, resetStatusLater])

  const handleDownloadMarkdown = useCallback(() => {
    if (!exportParams) return
    const blob = new Blob([markdownText], { type: 'text/markdown;charset=utf-8' })
    triggerBlobDownload(blob, mdFilename)
    resetStatusLater(`Downloaded ${mdFilename}`, 'ok')
  }, [exportParams, markdownText, mdFilename, resetStatusLater])

  const handleDownloadPng = useCallback(async () => {
    if (!exportParams) return
    setBusyPng(true)
    setStatus({ text: 'Preparing 2x HiDPI PNG card…', tone: 'muted' })
    try {
      if (pngState.key === renderKey && pngState.blob) {
        triggerBlobDownload(pngState.blob, pngFilename)
      } else {
        await downloadPngBrief(exportParams)
      }
      resetStatusLater(`Downloaded ${pngFilename}`, 'ok')
    } catch {
      resetStatusLater('Unable to export PNG scouting card.', 'error', 3500)
    } finally {
      setBusyPng(false)
    }
  }, [exportParams, pngState.key, pngState.blob, renderKey, pngFilename, resetStatusLater])

  if (!isOpen) return null

  const sourceGroups = groupByMapSide(
    isFullSeries && Array.isArray(matchData?.rounds) ? matchData.rounds : filteredRounds,
  )
  const inspect = (round) => {
    handleClose()
    onInspectRound?.(round)
  }

  const pngLoading = format === 'png' && pngState.key !== renderKey
  const currentPngUrl = pngState.key === renderKey ? pngState.url : null
  const currentPngError = pngState.key === renderKey ? pngState.error : null

  return (
    <div
      className="fixed inset-0 z-50 bg-[#000F1D]/72 backdrop-blur-[4px] flex items-center justify-center p-4 md:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-modal-title"
        className="relative w-full max-w-5xl max-h-[88vh] rounded-lg bg-[#0B1D2B]/96 border border-[#3D4945]/60 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Modal Header */}
        <header className="px-6 py-4 border-b border-[#3D4945]/45 flex flex-wrap items-center justify-between gap-4 shrink-0">
          <div className="flex flex-wrap items-center gap-4">
            <h2
              id="export-modal-title"
              className="font-display text-2xl font-bold text-[#D3E4F8] tracking-tight leading-none"
            >
              Export Coach Brief
            </h2>

            {/* Segmented Tab Switcher */}
            <div
              role="tablist"
              aria-label="Export format"
              className="inline-flex items-center rounded bg-[#10212F] p-1 border border-[#3D4945]/45"
            >
              <button
                type="button"
                role="tab"
                aria-selected={format === 'md'}
                onClick={() => setFormat('md')}
                className={`px-2.5 py-1.5 rounded-sm text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  format === 'md'
                    ? 'bg-[#6FE6C8] text-[#00382D] font-semibold'
                    : 'text-[#BCCAC4] hover:text-[#D3E4F8]'
                }`}
              >
                Markdown (.md)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={format === 'png'}
                onClick={() => setFormat('png')}
                className={`px-2.5 py-1.5 rounded-sm text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  format === 'png'
                    ? 'bg-[#6FE6C8] text-[#00382D] font-semibold'
                    : 'text-[#BCCAC4] hover:text-[#D3E4F8]'
                }`}
              >
                PNG Card (.png)
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-sm text-sm font-medium text-[#BCCAC4] hover:text-[#D3E4F8] hover:bg-[#1B2C3A] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#6FE6C8]"
          >
            <X className="w-4 h-4" aria-hidden="true" />
            <span>Close</span>
          </button>
        </header>

        {/* Export Scope Summary Strip */}
        <div
          aria-label="Active export scope"
          className="px-6 py-2.5 bg-[#10212F]/75 border-b border-[#3D4945]/35 flex flex-wrap items-center justify-between gap-2 shrink-0"
        >
          {isFullSeries ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <span className="font-bold text-[#D3E4F8]">{scoutedTeamName}</span>
              {isSelfScout && <span className="text-[10px] tracking-wider uppercase text-[#A7DCCD]">Self-Scout</span>}
              <span className="text-[#5C7084]">·</span>
              <span className="text-[#6FE6C8] font-medium">
                {isAggregate ? aggregateBreadth : matchCount > 1 ? `${matchCount}-Match Series` : 'Full Series'}
              </span>
              <span className="text-[#5C7084]">·</span>
              <span className="text-[#BCCAC4]">All Snipers</span>
              <span className="text-[#5C7084]">·</span>
              <span className="text-[#BCCAC4]">All Maps &amp; Both Sides</span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <span className="font-bold text-[#D3E4F8]">{scoutedTeamName}</span>
              {isSelfScout && <span className="text-[10px] tracking-wider uppercase text-[#A7DCCD]">Self-Scout</span>}
              {(isAggregate || matchCount > 1) && (
                <>
                  <span className="text-[#5C7084]">·</span>
                  <span className="text-[#6FE6C8] font-medium">
                    {isAggregate ? aggregateBreadth : `${matchCount}-Match Series`}
                  </span>
                </>
              )}
              <span className="text-[#5C7084]">·</span>
              <span className="text-[#D3E4F8]">{mapLabel}</span>
              <span className="text-[#5C7084]">·</span>
              <span className={`font-medium ${sideTextColor}`}>{sideLabel}</span>
              <span className="text-[#5C7084]">·</span>
              <span className="font-medium text-[#5EEAD4]">{weaponFilterLabel}</span>
              <span className="text-[#5C7084]">·</span>
              <span className="text-[#BCCAC4]">{economyTierLabel}</span>
              <span className="text-[#5C7084]">·</span>
              <span className="text-[#BCCAC4]">{sniperLabel}</span>
              {timingWindowLabel !== 'All Windows' && (
                <>
                  <span className="text-[#5C7084]">·</span>
                  <span className="text-[#BCCAC4]">{timingWindowLabel}</span>
                </>
              )}
              {phaseLabel !== 'All Phases' && (
                <>
                  <span className="text-[#5C7084]">·</span>
                  <span className="text-[#BCCAC4]">{phaseLabel}</span>
                </>
              )}
              {economyLabel !== 'All Buy Types' && (
                <>
                  <span className="text-[#5C7084]">·</span>
                  <span className="text-[#BCCAC4]">{economyLabel}</span>
                </>
              )}
            </div>
          )}

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="text-xs font-medium text-[#A6FFE6] tabular-nums">
              {isFullSeries
                ? `${seriesOpRoundCount} ${seriesOpRoundCount === 1 ? 'round' : 'rounds'} total`
                : isAggregate
                  ? `${aggregateSideCount} ${aggregateSideCount === 1 ? 'round' : 'rounds'} matched`
                  : `${filteredRounds.length} ${filteredRounds.length === 1 ? 'round' : 'rounds'} matched`}
            </span>
            {isAggregate ? (
              <span className="px-2 py-0.5 rounded-sm bg-[#006B58]/25 border border-[#6FE6C8]/40 text-[11px] font-semibold tracking-wider text-[#6FE6C8] uppercase whitespace-nowrap">
                VCT Aggregate
              </span>
            ) : isSyntheticSelfDemo ? (
              <span className="px-2 py-0.5 rounded-sm bg-[#0E497B]/50 border border-[#A0CAFF]/35 text-[11px] font-semibold tracking-wider text-[#A0CAFF] uppercase whitespace-nowrap">
                Synthetic Demo · Self-Scout
              </span>
            ) : isSynthetic ? (
              <span className="px-2 py-0.5 rounded-sm bg-[#0E497B]/50 border border-[#A0CAFF]/35 text-[11px] font-semibold tracking-wider text-[#A0CAFF] uppercase whitespace-nowrap">
                Sample Match
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-sm bg-[#006B58]/25 border border-[#6FE6C8]/40 text-[11px] font-semibold tracking-wider text-[#6FE6C8] uppercase whitespace-nowrap">
                GRID VCT Data
              </span>
            )}
          </div>
        </div>

        {/* Scrollable Modal Body */}
        <div className="flex-1 overflow-y-auto px-6 py-4">
          {!isAggregate ? (
            <div
              role="group"
              aria-label="Source rounds for this brief"
              className="flex flex-col gap-1.5 pb-3"
            >
              <span className="text-xs text-[#BCCAC4]">
                Verify a claim: open its source round on the Tactical Board
              </span>
              {sourceGroups.length === 0 && (
                <span className="text-xs text-[#9FB2C5]">0 source rounds in this filter</span>
              )}
              {sourceGroups.map((group) => (
                <div key={group.label} className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-medium text-[#9FB2C5] tabular-nums">
                    {group.label} · {countUniqueRounds(group.rounds)}{' '}
                    {pluralize(countUniqueRounds(group.rounds), isFullSeries ? 'sniper round' : opNoun)}
                  </span>
                  <RoundPills
                    rounds={group.rounds}
                    onInspect={inspect}
                    context={`${group.label} from the coach brief`}
                  />
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[#8EA4BE] pb-3">
              Aggregate VCT scouting summary · individual GRID round inspection omitted per GRID data license.
            </p>
          )}

          {format === 'md' ? (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-[#BCCAC4] font-medium">
                    Discord &amp; Notion-ready Markdown Brief
                  </span>

                  <div
                    role="tablist"
                    aria-label="Markdown scope"
                    className="inline-flex items-center rounded bg-[#10212F] p-0.5 border border-[#3D4945]/45"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mdScope === 'current'}
                      onClick={() => setMdScope('current')}
                      className={`px-2 py-1 rounded-sm text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        mdScope === 'current'
                          ? 'bg-[#1B2C3A] text-[#6FE6C8] font-semibold'
                          : 'text-[#9FB2C5] hover:text-[#D3E4F8]'
                      }`}
                    >
                      Current View
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mdScope === 'full'}
                      onClick={() => setMdScope('full')}
                      className={`px-2 py-1 rounded-sm text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        mdScope === 'full'
                          ? 'bg-[#1B2C3A] text-[#6FE6C8] font-semibold'
                          : 'text-[#9FB2C5] hover:text-[#D3E4F8]'
                      }`}
                    >
                      Full Series
                    </button>
                  </div>
                </div>

                <span className="text-xs text-[#9FB2C5] tabular-nums">{mdFilename}</span>
              </div>
              <textarea
                ref={mdRef}
                readOnly
                value={markdownText}
                aria-label="Markdown coach brief output"
                rows={16}
                className="font-sans w-full min-h-[340px] max-h-[50vh] rounded-sm bg-[#000F1D] border border-[#3D4945]/55 p-4 text-[13px] text-[#D3E4F8] leading-relaxed tabular-nums focus-visible:outline-2 focus-visible:outline-[#6FE6C8] resize-none overflow-y-auto subtle-scrollbar"
              />
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
                <span className="text-[#BCCAC4] font-medium">
                  HiDPI Scouting Card Preview (2x Retina · 3200px wide)
                </span>
                <span className="text-xs text-[#9FB2C5] tabular-nums">{pngFilename}</span>
              </div>

              <div className="w-full max-h-[54vh] rounded-sm border border-[#3D4945]/45 bg-[#000F1D] p-2.5 md:p-3 flex items-center justify-center overflow-hidden">
                {pngLoading ? (
                  <div className="flex items-center gap-2.5 text-sm text-[#9FB2C5] py-20">
                    <Loader2 className="w-4 h-4 animate-spin text-[#6FE6C8]" aria-hidden="true" />
                    <span>Rendering 2x HiDPI scouting card…</span>
                  </div>
                ) : currentPngError ? (
                  <p className="text-sm text-[#FFB4AB] py-16">{currentPngError}</p>
                ) : currentPngUrl ? (
                  <img
                    src={currentPngUrl}
                    alt={`${scoutedTeamName} ${mapLabel} ${sideLabel} scouting brief card`}
                    className="max-h-[50vh] w-full object-contain mx-auto rounded-sm border border-white/10 shadow-2xl"
                  />
                ) : null}
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <footer className="px-6 py-3.5 border-t border-[#3D4945]/45 bg-[#000F1D]/45 flex flex-wrap items-center justify-between gap-4 shrink-0">
          <p
            role="status"
            aria-live="polite"
            className={`text-sm flex-1 min-w-[200px] ${
              status.tone === 'ok'
                ? 'text-[#6FE6C8]'
                : status.tone === 'error'
                  ? 'text-[#FFB4AB]'
                  : 'text-[#BCCAC4]'
            }`}
          >
            {status.text}
          </p>

          <div className="flex items-center gap-2.5 shrink-0">
            {format === 'md' ? (
              <>
                <button
                  type="button"
                  onClick={handleCopyMarkdown}
                  className="inline-flex items-center gap-1.5 px-4 min-h-10 rounded-sm bg-[#1B2C3A] border border-[#3D4945]/75 text-[#D3E4F8] text-sm font-semibold hover:border-[#6FE6C8]/60 hover:text-[#6FE6C8] transition-colors cursor-pointer"
                >
                  {copied ? (
                    <Check className="w-4 h-4 text-[#6FE6C8]" aria-hidden="true" />
                  ) : (
                    <Copy className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>{copied ? 'Copied!' : 'Copy Markdown'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadMarkdown}
                  className="inline-flex items-center gap-1.5 px-4 min-h-10 rounded-sm bg-[#6FE6C8] text-[#00382D] text-sm font-bold hover:opacity-90 transition-opacity cursor-pointer"
                >
                  <Download className="w-4 h-4" aria-hidden="true" />
                  <span>Download .md</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={busyPng || pngLoading || Boolean(currentPngError)}
                onClick={handleDownloadPng}
                className="inline-flex items-center gap-1.5 px-4 min-h-10 rounded-sm bg-[#6FE6C8] text-[#00382D] text-sm font-bold hover:opacity-90 disabled:opacity-45 disabled:pointer-events-none transition-opacity cursor-pointer"
              >
                <ImageDown className="w-4 h-4" aria-hidden="true" />
                <span>{busyPng ? 'Downloading…' : 'Download .png'}</span>
              </button>
            )}
          </div>
        </footer>
      </section>
    </div>
  )
}
