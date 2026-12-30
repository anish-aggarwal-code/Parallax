import { SampleSize } from './RoundEvidence'
import { formatKpiSamples } from '../utils/matchAnalytics'
import { wilsonInterval } from '../utils/statisticalConfidence'

export default function KpiStrip({ kpis, opNoun, weaponFilter = 'ALL', scoutMode = 'opponent' }) {
  const samples = formatKpiSamples(kpis, opNoun)
  const isOperatorOnly = String(weaponFilter || '').trim().toLowerCase() === 'operator'
  const isSelfScout = scoutMode === 'self'
  const deathLossLabel = isSelfScout
    ? 'Death Dependency'
    : isOperatorOnly
      ? 'Op-Death Loss'
      : 'Sniper-Death Loss'
  const deathLossInterval = wilsonInterval(kpis.opDeathLosses, kpis.opDeaths)
  const deathLossTooltip = isSelfScout
    ? `Death Dependency: ${kpis.opDeathLosses} of ${kpis.opDeaths} rounds lost when the sniper died · 95% Wilson CI ${Math.round(deathLossInterval.lower * 100)}–${Math.round(deathLossInterval.upper * 100)}%`
    : undefined

  const items = [
    {
      id: 'buyRate',
      label: 'Buy Rate',
      value: kpis.totalSideRounds === 0 ? '—' : `${kpis.buyRatePct}%`,
      total: kpis.totalSideRounds,
      color: 'text-white',
    },
    {
      id: 'duelWin',
      label: 'Duel Win',
      value: kpis.duelsFought === 0 ? '—' : `${kpis.duelWinPct}%`,
      total: kpis.duelsFought,
      color: 'text-[#5EEAD4]',
    },
    {
      id: 'avgKills',
      label: 'Avg Kills',
      value: kpis.totalOpRounds === 0 ? '—' : `${kpis.avgKills}`,
      total: kpis.totalOpRounds,
      color: 'text-white',
    },
    {
      id: 'opDeathLoss',
      label: deathLossLabel,
      value: kpis.opDeaths === 0 ? '—' : `${kpis.opDeathLossPct}%`,
      total: kpis.opDeaths,
      color: kpis.opDeaths > 0 && kpis.opDeathLossPct >= 50 ? 'text-[#F87171]' : 'text-white',
    },
  ]

  return (
    <div
      aria-label={isOperatorOnly ? 'Key Operator metrics' : 'Key Sniper metrics'}
      className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 min-[1180px]:grid-cols-4 gap-2 pt-2.5 border-t border-white/10"
    >
      {items.map((item) => (
        <div
          key={item.id}
          title={item.id === 'opDeathLoss' ? deathLossTooltip : undefined}
          aria-label={item.id === 'opDeathLoss' ? deathLossTooltip : undefined}
          className="flex flex-col items-start justify-between gap-0.5 rounded-xl bg-[#07182B]/70 border border-white/10 p-2 min-w-0"
        >
          <span className="text-[11px] font-medium leading-tight text-[#8EA4BE] truncate w-full">
            {item.label}
          </span>
          <span
            className={`font-display text-lg sm:text-xl font-bold leading-tight tabular-nums ${item.color}`}
          >
            {item.value}
          </span>
          <SampleSize total={item.total} className="text-[10.5px] leading-tight">
            {samples[item.id]}
          </SampleSize>
        </div>
      ))}
    </div>
  )
}
