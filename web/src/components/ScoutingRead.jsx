import { useMemo } from 'react'
import { ArrowUp } from 'lucide-react'
import RoundPills, { SampleSize } from './RoundEvidence'
import {
  SMALL_SAMPLE_SIZE,
  formatSample,
  getHoldAreas,
  getRoundKey,
  pluralize,
} from '../utils/matchAnalytics'

const OPERATOR_COLORS = ['#5EEAD4', '#38BDF8', '#818CF8', '#60A5FA']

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

export default function ScoutingRead({
  filteredRounds = [],
  summary,
  openingDuels,
  operatorSplit,
  opNoun,
  activeKey,
  selectedMap,
  sideLabel,
  activeFilterTags = [],
  onInspect,
  onBackToMap,
}) {
  const totalRounds = filteredRounds.length

  const holdAreas = useMemo(() => getHoldAreas(filteredRounds), [filteredRounds])

  // Contact timing dots along 0:00 -> 1:40 (expands cleanly if a round exceeds 100s)
  const timingModel = useMemo(() => {
    const validRounds = filteredRounds.filter((r) => Number.isFinite(r?.timeSec))
    const maxObserved = validRounds.reduce((max, r) => Math.max(max, r.timeSec), 0)
    const domainMax = Math.max(100, Math.ceil(maxObserved / 20) * 20)

    const positioned = validRounds
      .slice()
      .sort((a, b) => a.timeSec - b.timeSec || a.roundNumber - b.roundNumber)
      .map((round) => ({
        round,
        key: getRoundKey(round),
        pct: Math.max(0, Math.min(100, (round.timeSec / domainMax) * 100)),
        lane: 0,
      }))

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

    const earlyEndPct = Math.min(100, (15 / domainMax) * 100)
    const midEndPct = Math.min(100, (35 / domainMax) * 100)
    const avgPct =
      summary.avgContactTimeSec !== null
        ? Math.max(0, Math.min(100, (summary.avgContactTimeSec / domainMax) * 100))
        : null

    const ticks = [0, 15, 35, 60, 100]
    if (domainMax > 100) ticks.push(domainMax)

    return {
      domainMax,
      dots: positioned,
      earlyEndPct,
      midEndPct,
      avgPct,
      ticks: ticks.filter((t) => t <= domainMax),
    }
  }, [filteredRounds, summary.avgContactTimeSec])

  const subtitleParts = [
    selectedMap,
    sideLabel,
    `${totalRounds} ${pluralize(totalRounds, opNoun === 'Op hold' ? 'Operator hold' : 'Operator round')}`,
    ...activeFilterTags,
  ].filter(Boolean)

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
            <span>Back to map</span>
          </button>
        </div>

        {/* 2-Column Bento Grid: Card A (7) + Card B (5) + Card C (12) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Card A — Hold Position Distribution */}
          <article className="lg:col-span-7 bg-[#07182B]/80 border border-white/10 rounded-xl p-6 flex flex-col gap-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-display text-lg font-bold text-white tracking-tight">
                Hold positions
              </h3>
              <SampleSize total={totalRounds}>
                from {totalRounds} {pluralize(totalRounds, opNoun)}
              </SampleSize>
            </div>

            {holdAreas.length === 0 ? (
              <p className="text-sm text-[#8EA4BE] py-6">
                No hold positions recorded for the current filter.
              </p>
            ) : (
              <div className="flex flex-col gap-4">
                {holdAreas.map((item, idx) => {
                  const isTop = idx === 0
                  const hasActiveRound = item.rounds.some((r) => getRoundKey(r) === activeKey)
                  const isHighlighted = isTop || hasActiveRound
                  const barWidth = Math.max(4, Math.min(100, item.pct))

                  return (
                    <div key={item.area} className="flex flex-col gap-2">
                      <button
                        type="button"
                        onClick={() => onInspect(item.rounds[0])}
                        aria-label={`Inspect ${item.area}, ${item.pct}%, held in ${formatSample(
                          item.count,
                          totalRounds,
                          opNoun,
                        )}`}
                        className="group w-full flex flex-col gap-1.5 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#5EEAD4] rounded"
                      >
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                          <span
                            className={`text-sm font-medium transition-colors ${
                              hasActiveRound
                                ? 'text-[#5EEAD4]'
                                : 'text-white group-hover:text-[#5EEAD4]'
                            }`}
                          >
                            {item.area}
                          </span>
                          <span className="inline-flex items-baseline gap-2 tabular-nums">
                            <span className="text-sm font-bold text-white">{item.pct}%</span>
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
                    </div>
                  )
                })}
              </div>
            )}
          </article>

          {/* Card B — Contact Timing & Weak Anchor Vulnerability */}
          <article className="lg:col-span-5 bg-[#07182B]/80 border border-white/10 rounded-xl p-6 flex flex-col justify-between gap-6">
            {/* Top half: Contact Timing Round-Clock Rail */}
            <div className="flex flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col gap-0.5">
                  <h3 className="font-display text-lg font-bold text-white tracking-tight">
                    Contact timing
                  </h3>
                  <SampleSize total={summary.contactSampleSize}>
                    {summary.contactSampleSize > 0
                      ? `${summary.contactSampleSize} ${pluralize(summary.contactSampleSize, opNoun)} timed`
                      : 'No timed contacts'}
                  </SampleSize>
                </div>

                {summary.avgContactTimeSec !== null ? (
                  <div className="flex flex-col items-end text-right tabular-nums">
                    <span className="font-display text-lg font-bold text-[#5EEAD4] leading-tight">
                      {summary.avgContactTimeSec}s
                    </span>
                    <span className="text-[11px] font-medium text-[#8EA4BE]">
                      {summary.aggressionProfile}
                    </span>
                  </div>
                ) : (
                  <span className="font-display text-lg font-bold text-[#8EA4BE]">—</span>
                )}
              </div>

              {timingModel.dots.length === 0 ? (
                <p className="text-sm text-[#8EA4BE] py-4">
                  No contact timestamps recorded for this filter.
                </p>
              ) : (
                <div className="flex flex-col gap-2 pt-4 pb-1">
                  {/* Zone Labels */}
                  <div className="relative h-4 text-[10px] font-medium uppercase tracking-wider text-[#6E849C]">
                    <span
                      className="absolute left-0"
                      style={{ width: `${timingModel.earlyEndPct}%` }}
                    >
                      Early
                    </span>
                    <span
                      className="absolute text-center"
                      style={{
                        left: `${timingModel.earlyEndPct}%`,
                        width: `${timingModel.midEndPct - timingModel.earlyEndPct}%`,
                      }}
                    >
                      Mid
                    </span>
                    <span
                      className="absolute text-right right-0"
                      style={{ width: `${100 - timingModel.midEndPct}%` }}
                    >
                      Late
                    </span>
                  </div>

                  {/* Rail Track */}
                  <div className="relative h-12 flex items-center">
                    {/* Shaded zone segments */}
                    <div className="w-full h-2.5 rounded-full overflow-hidden flex bg-white/[0.04] border border-white/[0.06]">
                      <div
                        className="h-full bg-[#5EEAD4]/[0.08] border-r border-white/10"
                        style={{ width: `${timingModel.earlyEndPct}%` }}
                      />
                      <div
                        className="h-full bg-[#38BDF8]/[0.07] border-r border-white/10"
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
                        <span
                          className={`absolute bottom-full mb-0.5 px-1.5 py-0.5 rounded bg-[#081A2E] border border-[#5EEAD4]/50 text-[10px] font-semibold text-[#5EEAD4] tabular-nums whitespace-nowrap ${
                            timingModel.avgPct <= 10
                              ? 'left-0'
                              : timingModel.avgPct >= 90
                                ? 'right-0'
                                : 'left-1/2 -translate-x-1/2'
                          }`}
                        >
                          avg {summary.avgContactTimeSec}s
                        </span>
                        <span className="w-[2px] h-full bg-[#5EEAD4]/85 rounded-full shadow-[0_0_8px_rgba(94,234,212,0.45)]" />
                      </div>
                    )}

                    {/* Round Contact Dots */}
                    {timingModel.dots.map(({ round, key, pct, lane }) => {
                      const isActive = key === activeKey
                      const offsetY = lane === 1 ? -10 : lane === 2 ? 10 : 0
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => onInspect(round)}
                          title={`R${round.roundNumber} · ${formatClock(round.timeSec)}${
                            round.targetArea ? ` · ${round.targetArea}` : ''
                          }`}
                          aria-label={`Inspect Round ${round.roundNumber} contact at ${formatClock(
                            round.timeSec,
                          )}`}
                          className={`group absolute -translate-x-1/2 -translate-y-1/2 z-20 rounded-full transition-transform cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5EEAD4] ${
                            isActive
                              ? 'w-3.5 h-3.5 bg-[#5EEAD4] border-2 border-[#041120] ring-2 ring-[#5EEAD4]/50 scale-110'
                              : 'w-2.5 h-2.5 bg-[#CBD5E1]/75 hover:bg-[#5EEAD4] border border-[#041120]/80 hover:scale-125'
                          }`}
                          style={{
                            left: `${pct}%`,
                            top: `calc(50% + ${offsetY}px)`,
                          }}
                        >
                          <span className="pointer-events-none opacity-0 group-hover:opacity-100 absolute left-1/2 -translate-x-1/2 bottom-full mb-1.5 px-1.5 py-0.5 rounded bg-[#041120]/95 border border-white/15 text-[10px] font-medium text-white whitespace-nowrap tabular-nums shadow-lg transition-opacity z-30">
                            R{round.roundNumber} · {formatClock(round.timeSec)}
                          </span>
                        </button>
                      )
                    })}
                  </div>

                  {/* Axis Tick Labels */}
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
            </div>

            {/* Bottom half: Weak Anchor Vulnerability (unboxed, de-duplicated) */}
            <div className="border-t border-white/10 pt-5 flex flex-col gap-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-display text-lg font-bold text-white tracking-tight">
                  Weak anchor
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
                  No Hero-Drop anchor exposures recorded on this filter.
                </p>
              ) : (
                <div className="flex flex-col divide-y divide-white/[0.06]">
                  {summary.weakAnchorAreas.map((anchor) => (
                    <div
                      key={anchor.area}
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-1.5"
                    >
                      <div className="flex items-baseline gap-2.5 min-w-0">
                        <span className="text-sm font-semibold text-white">{anchor.area}</span>
                        {summary.weakAnchorAreas.length > 1 && (
                          <span className="text-[11px] text-[#8EA4BE] tabular-nums">
                            {anchor.count} of {summary.heroDropTotal}
                          </span>
                        )}
                      </div>
                      <RoundPills
                        rounds={anchor.rounds}
                        activeKey={activeKey}
                        onInspect={onInspect}
                        context={`Hero-Drop anchor at ${anchor.area}`}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </article>

          {/* Card C — Operator Roster Share & Opening Duels */}
          <article className="lg:col-span-12 bg-[#07182B]/80 border border-white/10 rounded-xl p-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-0 lg:divide-x lg:divide-white/10">
              {/* Left Half: Operator Share Segmented Stacked Bar */}
              <div className="flex flex-col gap-4 lg:pr-8">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-display text-lg font-bold text-white tracking-tight">
                    Operator share
                  </h3>
                  <SampleSize total={totalRounds}>
                    {totalRounds} {pluralize(totalRounds, opNoun)}
                  </SampleSize>
                </div>

                {operatorSplit.length === 0 ? (
                  <p className="text-sm text-[#8EA4BE] py-2">
                    No Operator sniper records for this filter.
                  </p>
                ) : (
                  <>
                    {/* Single Segmented Horizontal Bar */}
                    <div
                      role="group"
                      aria-label="Operator share by sniper"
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
                            onClick={() => onInspect(operator.rounds[0])}
                            title={`${operator.name} · ${pct}% (${operator.count} ${pluralize(
                              operator.count,
                              'rd',
                            )})`}
                            aria-label={`Inspect ${operator.name}, ${pct}% (${formatSample(
                              operator.count,
                              operator.total,
                              opNoun,
                            )})`}
                            className="h-full transition-opacity hover:opacity-85 cursor-pointer focus-visible:outline-2 focus-visible:outline-white"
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
                            <button
                              type="button"
                              onClick={() => onInspect(operator.rounds[0])}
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
        </div>

        {/* Single Understated Footnote */}
        <footer className="flex flex-wrap items-center justify-between gap-2 pt-2 text-[11px] text-[#6E849C]">
          <span>Muted amber counts indicate fewer than {SMALL_SAMPLE_SIZE} sampled rounds.</span>
          <span>Parallax isn&apos;t endorsed by Riot Games.</span>
        </footer>
      </div>
    </section>
  )
}
