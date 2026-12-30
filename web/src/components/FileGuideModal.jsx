import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Copy, Download, Play, Terminal, X } from 'lucide-react'
import { downloadSampleMatchJson, getSampleMatchPayload } from '../data/dataAdapter'

const EXAMPLE_SCHEMA_TEXT = JSON.stringify(
  {
    meta: {
      opponentTeam: 'Team Vesper',
      matchLabel: 'Scrim Telemetry',
      isSynthetic: true,
      maps: ['Pearl', 'Ascent'],
      mapRoundTotals: {
        Pearl: { attack: 12, defense: 12 },
        Ascent: { attack: 12, defense: 12 },
      },
    },
    snipers: [{ playerId: 'p1', name: 'Kiro', agent: 'Jett' }],
    rounds: [
      {
        roundNumber: 4,
        map: 'Pearl',
        side: 'defense',
        phase: 'opening',
        economy: 'hero-drop',
        sniperId: 'p1',
        targetArea: 'B Long',
        position: { x: 13.92, y: 60.01 },
        sightlineEnd: { x: 18.41, y: 77.95 },
        outcome: 'kill',
        timeSec: 9,
        killsInRound: 1,
        opponentWonRound: true,
        counterPlay: {
          callout: 'Smoke B Ramp at 0:06, then re-peek B Pillar.',
          utilityType: 'smoke',
          utilityTimeSec: 6,
          utilityPos: { x: 18.41, y: 77.95 },
          repeekPos: { x: 25.82, y: 46.36 },
        },
        heroDrop: {
          dropperName: 'Mako',
          dropperAgent: 'Astra',
          droppedWeapon: 'Operator',
          keptWeapon: 'Sheriff',
        },
      },
    ],
    counterPlan: {
      Pearl_defense: {
        highRiskAngles: [{ area: 'B Long (Pillar)', frequencyPct: 50, severity: 'high' }],
        utilityCounters: [{ type: 'Smoke', target: 'B Ramp', timing: '0:04' }],
        ecoPunish: ["Pressure Mako's site anchor on hero-drop rounds."],
      },
    },
  },
  null,
  2,
)

export default function FileGuideModal({ isOpen, onClose, onLoadSample }) {
  const schemaCodeRef = useRef(null)
  const copyTimerRef = useRef(null)
  const [copiedSchema, setCopiedSchema] = useState(false)

  useEffect(() => {
    if (isOpen && schemaCodeRef.current) {
      schemaCodeRef.current.scrollTop = 0
    }
  }, [isOpen])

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

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  const handleCopySchema = useCallback(async () => {
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
      return
    }
    try {
      await navigator.clipboard.writeText(EXAMPLE_SCHEMA_TEXT)
      setCopiedSchema(true)
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = window.setTimeout(() => setCopiedSchema(false), 2000)
    } catch {
      // Ignore clipboard write rejection
    }
  }, [])

  const handleTrySampleNow = useCallback(() => {
    if (typeof onClose === 'function') onClose()
    if (typeof onLoadSample === 'function') {
      onLoadSample(getSampleMatchPayload())
    }
  }, [onClose, onLoadSample])

  if (!isOpen) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="page3-file-guide-title"
      className="fixed inset-0 z-50 bg-[#020A14]/80 backdrop-blur-md flex items-center justify-center p-3 md:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && typeof onClose === 'function') onClose()
      }}
    >
      <div className="w-full max-w-5xl max-h-[92vh] rounded-xl bg-[#0A1D31]/95 border border-[#8AB8F1]/25 shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-3 border-b border-[#3D4945]/60 flex items-center justify-between gap-4 shrink-0">
          <h2 id="page3-file-guide-title" className="font-display text-xl font-bold text-white">
            File guide
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-sm text-[#A5B7C8] hover:text-white hover:bg-[#1B2C3A] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
            <span>Close</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-3.5 flex flex-col gap-3">
          <section className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-0 sm:divide-x sm:divide-[#3D4945]/60 pb-2.5 border-b border-[#3D4945]/60">
            <div className="sm:pr-4 flex flex-col gap-0.5">
              <span className="text-xs font-medium text-[#8EA2B6]">Accepted format</span>
              <span className="text-xs sm:text-sm text-white tabular-nums">
                .json (match_profile schema, UTF-8)
              </span>
            </div>
            <div className="sm:px-4 flex flex-col gap-0.5">
              <span className="text-xs font-medium text-[#8EA2B6]">File size limit</span>
              <span className="text-xs sm:text-sm text-white tabular-nums">Up to 25 MB</span>
            </div>
            <div className="sm:pl-4 flex flex-col gap-0.5">
              <span className="text-xs font-medium text-[#8EA2B6]">Processing</span>
              <span className="text-xs sm:text-sm text-white tabular-nums">
                100% client-side · No login
              </span>
            </div>
          </section>

          <section className="flex items-start gap-2.5 pb-2.5 border-b border-[#3D4945]/50 text-xs sm:text-sm text-[#A5B7C8]">
            <Terminal className="w-4 h-4 text-[#8AB8F1] shrink-0 mt-0.5" aria-hidden="true" />
            <p>
              <strong className="font-semibold text-white">Have raw GRID .jsonl logs?</strong> Run
              the companion Python parser first:{' '}
              <code className="inline-block bg-[#040E1A] border border-[#3D4945]/80 rounded px-2 py-0.5 font-sans text-xs text-[#6BF0CC]">
                python parser/parse_grid.py match.jsonl -o match_profile.json
              </code>{' '}
              to extract Operator holds, hero-drops, and sightlines.
            </p>
          </section>

          <section className="pb-2.5 border-b border-[#3D4945]/50 text-xs sm:text-sm text-[#A5B7C8] leading-relaxed">
            <h3 className="text-xs font-semibold tracking-wide text-white">Self-Scout Mode</h3>
            <p>
              Toggle any loaded match into Self-Scout to turn opponent tendencies into an internal
              practice audit. The Cloud9 · Pearl aggregate is not included; use a local GRID match
              for Cloud9-specific stats.
            </p>
          </section>

          <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-between gap-3">
              <div className="flex flex-col gap-1.5">
                <h3 className="text-sm sm:text-base font-bold text-white">Expected JSON schema</h3>
                <p className="text-xs sm:text-sm text-[#9FB2C5]">
                  Map coordinates use <code className="font-sans font-semibold text-white tabular-nums">0–100</code> normalized
                  bounds.
                </p>
                <dl className="divide-y divide-[#3D4945]/50 border-y border-[#3D4945]/50 text-xs sm:text-sm">
                  <div className="py-1.5 grid grid-cols-[96px_1fr] gap-2">
                    <dt className="font-semibold text-[#6BF0CC]">meta</dt>
                    <dd className="text-[#9FB2C5]">
                      object · opponentTeam, matchLabel, isSynthetic, maps, mapRoundTotals
                    </dd>
                  </div>
                  <div className="py-1.5 grid grid-cols-[96px_1fr] gap-2">
                    <dt className="font-semibold text-[#6BF0CC]">snipers</dt>
                    <dd className="text-[#9FB2C5]">array · playerId, name, agent</dd>
                  </div>
                  <div className="py-1.5 grid grid-cols-[96px_1fr] gap-2">
                    <dt className="font-semibold text-[#6BF0CC]">rounds</dt>
                    <dd className="text-[#9FB2C5]">
                      array · roundNumber, sniperId, map, side, phase, economy, position/sightlineEnd
                      (x, y), outcome, timeSec, counterPlay, heroDrop
                    </dd>
                  </div>
                  <div className="py-1.5 grid grid-cols-[96px_1fr] gap-2">
                    <dt className="font-semibold text-[#6BF0CC]">counterPlan</dt>
                    <dd className="text-[#9FB2C5]">
                      object · keyed by [map]_[side]: highRiskAngles, utilityCounters, ecoPunish
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-lg bg-[#071626] border border-[#3D4945]/70 px-3.5 py-2 flex flex-col gap-1">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-white">
                  Validation rules
                </h4>
                <ul className="text-xs text-[#9FB2C5] flex flex-col gap-0.5 list-disc pl-4">
                  <li>Valid UTF-8 JSON file, ≤ 25 MB · At least 1 sniper round in rounds</li>
                  <li>All x and y coordinates within 0–100 bounds</li>
                </ul>
              </div>
            </div>

            <div className="lg:col-span-6 flex flex-col rounded-lg bg-[#040E1A] border border-[#3D4945]/70 overflow-hidden">
              <div className="px-3.5 py-1.5 border-b border-[#3D4945]/60 flex items-center justify-between bg-[#071626] shrink-0">
                <span className="text-xs text-[#9FB2C5]">Schema example (.json)</span>
                <button
                  type="button"
                  onClick={handleCopySchema}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#3D4945] bg-[#10212F] text-xs font-medium text-white hover:text-[#6BF0CC] hover:border-[#6BF0CC]/50 transition-colors cursor-pointer"
                >
                  {copiedSchema ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#6BF0CC]" aria-hidden="true" />
                      <span>Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-[#6BF0CC]" aria-hidden="true" />
                      <span>Copy Example Schema</span>
                    </>
                  )}
                </button>
              </div>
              <pre
                ref={schemaCodeRef}
                className="max-h-[210px] overflow-y-auto subtle-scrollbar p-3.5 font-sans text-xs text-[#C4D7EA] leading-relaxed tabular-nums"
              >
                {EXAMPLE_SCHEMA_TEXT}
              </pre>
            </div>
          </section>

          <section className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <div className="rounded-lg bg-[#071626] border border-[#3D4945]/70 px-3.5 py-2 flex flex-col gap-1">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-white">
                Position telemetry note
              </h4>
              <p className="text-xs text-[#9FB2C5] leading-snug tabular-nums">
                Event-only GRID feeds log coordinates on combat events (<span className="text-[#CBD5E1] font-medium">first_contact</span>,{' '}
                <span className="text-[#CBD5E1] font-medium">setupPos: null</span>). When
                pre-contact setup or ability anchors exist, <span className="text-[#CBD5E1] font-medium">setupPos</span> stays
                distinct from <span className="text-[#CBD5E1] font-medium">contactPos</span> while hold duration remains unmeasured without tick telemetry.
              </p>
            </div>

            <div className="rounded-lg bg-[#071626] border border-[#3D4945]/70 px-3.5 py-2 flex flex-col gap-1">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-white">
                Counter-utility methodology
              </h4>
              <p className="text-xs text-[#9FB2C5] leading-snug tabular-nums">
                Hero-Drop exploits are macro-derived priority calls. On Pearl and Ascent, flush smokes snap strictly to curated choke anchors validated against the countering roster; unmapped lanes fall back to directional cues.
              </p>
            </div>

            <div className="rounded-lg bg-[#071626] border border-[#3D4945]/70 px-3.5 py-2 flex flex-col gap-1">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-white">
                GRID data licensing &amp; reproducibility
              </h4>
              <p className="text-xs text-[#9FB2C5] leading-snug tabular-nums">
                Raw GRID feeds are never bundled or uploaded; imports run 100% client-side (or via{' '}
                <span className="text-[#CBD5E1] font-medium">parser/parse_grid.py</span> with{' '}
                <span className="text-[#CBD5E1] font-medium">STL_DATA_DIR</span>).{' '}
                <span className="text-[#CBD5E1] font-medium">MIBR</span> &amp;{' '}
                <span className="text-[#CBD5E1] font-medium">Cloud9</span> VCT case studies ship aggregate stats only;{' '}
                <span className="text-[#CBD5E1] font-medium">Self-Scout Demo</span> &amp;{' '}
                <span className="text-[#CBD5E1] font-medium">Team Vesper</span> provide synthetic replay.
              </p>
            </div>
          </section>
        </div>

        <div className="px-5 py-3 border-t border-[#3D4945]/60 bg-[#071626] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={() => downloadSampleMatchJson('sample_match_profile.json')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#14293D] hover:bg-[#1B354E] border border-[#8AB8F1]/25 text-sm font-semibold text-white transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4 text-[#8AB8F1]" aria-hidden="true" />
            <span>Download Sample JSON</span>
          </button>

          <button
            type="button"
            onClick={handleTrySampleNow}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-[#6BF0CC] hover:bg-[#82F5D6] text-[#051B28] text-sm font-bold transition-colors cursor-pointer"
          >
            <Play className="w-4 h-4 fill-current" aria-hidden="true" />
            <span>Try a sample now</span>
          </button>
        </div>
      </div>
    </div>
  )
}
