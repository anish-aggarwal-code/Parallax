import { useState } from 'react'
import { ArrowLeft, CheckCircle2, FileText, Layers, Shield, Sparkles } from 'lucide-react'
import LandingPage from './components/LandingPage'

function PageTwoTransitionView({ payload, onReturnToImport }) {
  const { filename, isSample, data } = payload
  const rounds = Array.isArray(data?.rounds) ? data.rounds : []
  const snipers = Array.isArray(data?.snipers) ? data.snipers : []
  const heroDropsCount = rounds.filter((r) => r.economy === 'hero-drop' && r.heroDrop).length
  const maps = Array.isArray(data?.meta?.maps) ? data.meta.maps : []
  const opponentTeam = data?.meta?.opponentTeam || 'Unknown Opponent'

  return (
    <div className="relative min-h-screen flex bg-[#031523] text-[#D3E4F8] overflow-x-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          background:
            'radial-gradient(ellipse 75% 58% at 90% -4%, rgba(62, 206, 236, 0.28) 0%, rgba(20, 118, 168, 0.34) 28%, rgba(7, 50, 88, 0.72) 60%, #031523 100%)',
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
        <header className="w-full px-6 md:px-10 h-16 flex items-center justify-between border-b border-[#3D4945]/40">
          <div className="inline-flex items-center gap-2.5 text-white">
            <span className="font-logo text-[26px] md:text-[34px] font-semibold leading-none tracking-[-0.02em]">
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
                stroke="#6FE6C8"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <span className="font-mono text-xs text-[#9FB2C5]">Page 2 · Indexing Ready</span>
        </header>

        <main className="flex-1 flex items-center justify-center px-6 md:px-10 py-10">
          <div className="w-full max-w-4xl flex flex-col gap-6">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="flex flex-col gap-2">
                <div className="inline-flex items-center gap-2 text-xs font-mono text-[#3CE5A6]">
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>Validated {isSample ? 'synthetic sample' : 'match profile'} loaded</span>
                </div>
                <h1 className="font-display text-3xl md:text-5xl font-bold tracking-tight text-white">
                  Analyzing match telemetry
                </h1>
                <p className="text-base md:text-lg text-[#9FB2C5]">
                  Match payload routed to Page 2 state locally in your browser.
                </p>
              </div>

              <button
                type="button"
                onClick={onReturnToImport}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-lg bg-[#1B2C3A]/80 hover:bg-[#263646] border border-[#8AB8F1]/25 text-sm font-semibold text-white transition-colors cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>Cancel &amp; Return</span>
              </button>
            </div>

            <div className="rounded-xl bg-[#0B1D2B]/75 backdrop-blur-md border border-[#8AB8F1]/25 px-6 py-5 grid grid-cols-1 md:grid-cols-3 gap-5">
              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-xs font-medium text-[#8EA2B6]">Source file</span>
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-4 h-4 text-[#3CE5A6] shrink-0" aria-hidden="true" />
                  <span className="font-mono text-sm text-white truncate">{filename}</span>
                </div>
              </div>

              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-xs font-medium text-[#8EA2B6]">Opponent team</span>
                <div className="flex items-center gap-2 min-w-0">
                  <Shield className="w-4 h-4 text-[#A0CAFF] shrink-0" aria-hidden="true" />
                  <span className="font-semibold text-sm text-white truncate">{opponentTeam}</span>
                </div>
              </div>

              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-xs font-medium text-[#8EA2B6]">Detected maps</span>
                <div className="flex flex-wrap gap-1.5">
                  {maps.map((mapName) => (
                    <span
                      key={mapName}
                      className="px-2.5 py-0.5 rounded bg-[#1B2C3A] border border-[#8AB8F1]/25 font-mono text-xs text-[#D3E4F8]"
                    >
                      {mapName}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-xl bg-[#10212F]/75 border border-[#8AB8F1]/20 p-5 flex flex-col gap-2">
                <div className="flex items-center justify-between text-xs text-[#8EA2B6]">
                  <span>Operator rounds</span>
                  <Layers className="w-4 h-4 text-[#3CE5A6]" aria-hidden="true" />
                </div>
                <p className="font-display text-4xl font-bold text-white tabular-nums">
                  {rounds.length}
                </p>
              </div>

              <div className="rounded-xl bg-[#10212F]/75 border border-[#8AB8F1]/20 p-5 flex flex-col gap-2">
                <div className="flex items-center justify-between text-xs text-[#8EA2B6]">
                  <span>Unique snipers</span>
                  <Shield className="w-4 h-4 text-[#A0CAFF]" aria-hidden="true" />
                </div>
                <p className="font-display text-4xl font-bold text-white tabular-nums">
                  {snipers.length}
                </p>
              </div>

              <div className="rounded-xl bg-[#10212F]/75 border border-[#8AB8F1]/20 p-5 flex flex-col gap-2">
                <div className="flex items-center justify-between text-xs text-[#8EA2B6]">
                  <span>Hero-drop rounds</span>
                  <Sparkles className="w-4 h-4 text-[#FFC87B]" aria-hidden="true" />
                </div>
                <p className="font-display text-4xl font-bold text-white tabular-nums">
                  {heroDropsCount}
                </p>
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  )
}

export default function App() {
  const [activePage, setActivePage] = useState('page-1')
  const [matchPayload, setMatchPayload] = useState(null)

  const handleMatchLoaded = (payload) => {
    setMatchPayload(payload)
    setActivePage('page-2')
  }

  const handleReturnToImport = () => {
    setActivePage('page-1')
  }

  if (activePage === 'page-2' && matchPayload) {
    return (
      <PageTwoTransitionView
        payload={matchPayload}
        onReturnToImport={handleReturnToImport}
      />
    )
  }

  return <LandingPage onMatchLoaded={handleMatchLoaded} />
}
