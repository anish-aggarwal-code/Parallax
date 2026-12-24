import { useCallback, useMemo, useState } from 'react'
import { ArrowLeft, CheckCircle2, Crosshair, FileText, Layers, Shield, Sparkles } from 'lucide-react'
import LandingPage from './components/LandingPage'
import AnalysisPipelinePage from './pages/AnalysisPipelinePage'
import {
  getCoachTakeaways,
  getMapBreakdown,
  getMatchSummary,
  getSniperProfiles,
} from './utils/matchAnalytics'

function formatMetric(value, suffix = '') {
  if (value === null || value === undefined || Number.isNaN(value)) return '—'
  return `${value}${suffix}`
}

function PageThreeSummaryShell({ payload, onReturnToImport }) {
  const matchData = payload?.data
  const filename = payload?.filename || 'match_profile.json'
  const isSample = Boolean(payload?.isSample || matchData?.meta?.isSynthetic)
  const opponentTeam = matchData?.meta?.opponentTeam || 'Unknown Opponent'
  const maps = Array.isArray(matchData?.meta?.maps) ? matchData.meta.maps : []

  const analytics = useMemo(() => {
    const summary = getMatchSummary(matchData)
    const sniperProfiles = getSniperProfiles(matchData)
    const mapBreakdown = getMapBreakdown(matchData)
    const takeaways = getCoachTakeaways(matchData)
    return { summary, sniperProfiles, mapBreakdown, takeaways }
  }, [matchData])

  const { summary, sniperProfiles, mapBreakdown, takeaways } = analytics

  return (
    <div className="relative min-h-screen flex bg-[#021022] text-[#D3E4F8] overflow-x-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          background:
            'radial-gradient(ellipse 75% 58% at 90% -4%, rgba(62, 206, 236, 0.24) 0%, rgba(20, 118, 168, 0.28) 28%, rgba(7, 50, 88, 0.72) 60%, #021022 100%)',
        }}
      />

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

      <div className="relative z-10 flex-1 flex flex-col min-w-0 pl-[36px]">
        <header className="w-full px-6 md:px-10 h-16 flex items-center justify-between border-b border-[#8AB8F1]/12">
          <div className="inline-flex items-center gap-2.5 text-white">
            <span className="font-logo text-[26px] md:text-[32px] font-semibold leading-none tracking-[-0.02em]">
              parallax
            </span>
            <svg
              width="24"
              height="14"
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
          </div>

          <button
            type="button"
            onClick={onReturnToImport}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#10263D]/80 hover:bg-[#183452] border border-[#8AB8F1]/25 text-xs sm:text-sm font-semibold text-white transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Import another match</span>
          </button>
        </header>

        <main className="flex-1 px-6 md:px-10 py-8">
          <div className="w-full max-w-6xl mx-auto flex flex-col gap-6">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="flex flex-col gap-2">
                <div className="inline-flex items-center gap-2 text-xs font-mono text-[#6BF0CC]">
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>
                    Page 3 · Sniper Report ({isSample ? 'Synthetic Sample' : 'Validated Import'})
                  </span>
                </div>
                <h1 className="font-display text-3xl md:text-4xl font-bold tracking-tight text-white">
                  {opponentTeam} — Operator Scouting Report
                </h1>
                <p className="text-sm text-[#9FB2C5] flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#6BF0CC]" aria-hidden="true" />
                  <span className="font-mono">{filename}</span>
                </p>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {maps.map((mapName) => (
                  <span
                    key={mapName}
                    className="px-3 py-1 rounded-md bg-[#0E243B] border border-[#8AB8F1]/25 font-mono text-xs text-white"
                  >
                    {mapName}
                  </span>
                ))}
              </div>
            </div>

            {/* Dynamic KPI Strip */}
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl bg-[#07192C]/80 border border-[#8AB8F1]/20 p-5 flex flex-col gap-2">
                <span className="text-xs text-[#9FB2C5] flex items-center justify-between">
                  <span>Total Op Rounds</span>
                  <Layers className="w-4 h-4 text-[#6BF0CC]" aria-hidden="true" />
                </span>
                <p className="font-display text-3xl font-bold text-white tabular-nums">
                  {summary.totalOpRounds}
                </p>
              </div>

              <div className="rounded-xl bg-[#07192C]/80 border border-[#8AB8F1]/20 p-5 flex flex-col gap-2">
                <span className="text-xs text-[#9FB2C5] flex items-center justify-between">
                  <span>Opening Duel Win Rate</span>
                  <Crosshair className="w-4 h-4 text-[#6BF0CC]" aria-hidden="true" />
                </span>
                <p className="font-display text-3xl font-bold text-[#6BF0CC] tabular-nums">
                  {formatMetric(summary.openingDuelWinRate, '%')}
                </p>
              </div>

              <div className="rounded-xl bg-[#07192C]/80 border border-[#8AB8F1]/20 p-5 flex flex-col gap-2">
                <span className="text-xs text-[#9FB2C5] flex items-center justify-between">
                  <span>Avg First Contact</span>
                  <Shield className="w-4 h-4 text-[#8AB8F1]" aria-hidden="true" />
                </span>
                <p className="font-display text-3xl font-bold text-white tabular-nums">
                  {formatMetric(summary.avgFirstContactSec, 's')}
                </p>
              </div>

              <div className="rounded-xl bg-[#07192C]/80 border border-[#8AB8F1]/20 p-5 flex flex-col gap-2">
                <span className="text-xs text-[#9FB2C5] flex items-center justify-between">
                  <span>Hero-Drop Rounds</span>
                  <Sparkles className="w-4 h-4 text-[#FF9B38]" aria-hidden="true" />
                </span>
                <p className="font-display text-3xl font-bold text-[#FF9B38] tabular-nums">
                  {summary.heroDropCount}
                </p>
              </div>
            </section>

            {/* Snipers & Map Breakdown */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-7 rounded-xl bg-[#081A2D]/80 border border-[#8AB8F1]/20 p-5 flex flex-col gap-3">
                <h2 className="font-display text-lg font-bold text-white">Sniper Profiles</h2>
                <div className="flex flex-col gap-2.5">
                  {sniperProfiles.map((sniper) => (
                    <div
                      key={sniper.playerId}
                      className="rounded-lg bg-[#0B2136] border border-[#8AB8F1]/18 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3">
                        <span className="font-bold text-white">{sniper.name}</span>
                        <span className="px-2 py-0.5 rounded bg-[#142F49] text-xs font-mono text-[#9FB2C5]">
                          {sniper.agent}
                        </span>
                        {sniper.isPrimary && (
                          <span className="px-2 py-0.5 rounded-full bg-[#6BF0CC]/15 text-[#6BF0CC] text-xs font-semibold">
                            Primary Op
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-5 text-xs font-mono tabular-nums">
                        <span>{sniper.opRounds} rds</span>
                        <span>Win {formatMetric(sniper.winRate, '%')}</span>
                        <span>Threat {sniper.threatScore}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-5 rounded-xl bg-[#081A2D]/80 border border-[#8AB8F1]/20 p-5 flex flex-col gap-3">
                <h2 className="font-display text-lg font-bold text-white">Map Breakdown</h2>
                <div className="flex flex-col gap-2.5">
                  {mapBreakdown.map((item) => (
                    <div
                      key={item.map}
                      className="rounded-lg bg-[#0B2136] border border-[#8AB8F1]/18 px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <span className="font-semibold text-white">{item.map}</span>
                      <span className="text-xs font-mono text-[#9FB2C5] tabular-nums">
                        {item.totalOpRounds} rds · DEF {item.defenseRounds} / ATK{' '}
                        {item.attackRounds}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* Coach Takeaways */}
            <section className="rounded-xl bg-[#081A2D]/80 border border-[#8AB8F1]/20 p-5 flex flex-col gap-2">
              <h2 className="font-display text-lg font-bold text-white">Tactical Takeaways</h2>
              <ul className="flex flex-col gap-1.5 text-sm text-[#C4D7EA] list-disc pl-5">
                {takeaways.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </section>
          </div>
        </main>
      </div>
    </div>
  )
}

export default function App() {
  const [activePage, setActivePage] = useState('page-1')
  const [pendingFile, setPendingFile] = useState(null)
  const [pendingPayload, setPendingPayload] = useState(null)
  const [matchPayload, setMatchPayload] = useState(null)

  const handleFileSelected = useCallback((file) => {
    setPendingFile(file)
    setPendingPayload(null)
    setActivePage('page-2')
  }, [])

  const handleMatchLoaded = useCallback((payload) => {
    // "Try a sample" bypasses Page 2 and routes directly to Page 3
    if (payload?.isSample) {
      setPendingFile(null)
      setPendingPayload(null)
      setMatchPayload(payload)
      setActivePage('page-3')
      return
    }
    // Other non-sample payloads (pasted JSON / cached match) route through Page 2 pipeline
    setPendingFile(null)
    setPendingPayload(payload)
    setActivePage('page-2')
  }, [])

  const handlePipelineComplete = useCallback((completedPayload) => {
    setPendingFile(null)
    setPendingPayload(null)
    setMatchPayload(completedPayload)
    setActivePage('page-3')
  }, [])

  const handleReturnToLanding = useCallback(() => {
    setPendingFile(null)
    setPendingPayload(null)
    setActivePage('page-1')
  }, [])

  if (activePage === 'page-2') {
    return (
      <AnalysisPipelinePage
        file={pendingFile}
        initialPayload={pendingPayload}
        onComplete={handlePipelineComplete}
        onCancel={handleReturnToLanding}
      />
    )
  }

  if (activePage === 'page-3' && matchPayload) {
    return (
      <PageThreeSummaryShell
        payload={matchPayload}
        onReturnToImport={handleReturnToLanding}
      />
    )
  }

  return (
    <LandingPage
      onMatchLoaded={handleMatchLoaded}
      onFileSelected={handleFileSelected}
    />
  )
}
