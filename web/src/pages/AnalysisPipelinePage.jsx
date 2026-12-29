import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  ArrowLeftRight,
  Check,
  ChevronsUpDown,
  Circle,
  Crosshair,
  FileText,
  Loader2,
  Lock,
  Shield,
  Users,
  X,
} from 'lucide-react'
import {
  MAX_FILE_BYTES,
  importMatchFiles,
  parseAndValidateMatchText,
  saveLastImportedMatch,
  validateMatchProfile,
} from '../data/dataAdapter'
import { aggregateSeriesMatches } from '../utils/seriesAggregator'
import {
  getCoachTakeaways,
  formatSample,
  getMapBreakdown,
  getMatchSummary,
  getRoundCoverage,
  getSniperProfiles,
  pluralize,
} from '../utils/matchAnalytics'

const STEP_DELAY_MS = 350

const PIPELINE_STEPS = [
  { id: '01', label: 'Reading match rounds' },
  { id: '02', label: 'Detecting Operator buys' },
  { id: '03', label: 'Tracking teammate hero-drops' },
  { id: '04', label: 'Mapping Operator holds and opening duels' },
  { id: '05', label: 'Building Anti-Op counter-plan' },
]

const VALID_SIDES = new Set(['attack', 'defense'])
const VALID_PHASES = new Set(['opening', 'mid', 'late_preplant', 'post_plant', 'post-plant'])
const VALID_ECONOMIES = new Set(['full-buy', 'hero-drop'])

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isCoordInBounds(point) {
  return (
    isPlainObject(point) &&
    typeof point.x === 'number' &&
    typeof point.y === 'number' &&
    Number.isFinite(point.x) &&
    Number.isFinite(point.y) &&
    point.x >= 0 &&
    point.x <= 100 &&
    point.y >= 0 &&
    point.y <= 100
  )
}

function normalizeToken(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function createPipelineError(title, detail) {
  const err = new Error(detail)
  err.title = title
  err.detail = detail
  return err
}

function renderStatusPill(status) {
  if (status === 'complete') {
    return (
      <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#6BF0CC] text-[#041B15] text-xs font-semibold shrink-0">
        Complete
      </span>
    )
  }
  if (status === 'in-progress') {
    return (
      <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#0E497B] text-[#96C4FE] text-xs font-semibold shrink-0">
        In progress
      </span>
    )
  }
  if (status === 'failed') {
    return (
      <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#931A23] text-[#FFDAD6] text-xs font-semibold shrink-0">
        Failed
      </span>
    )
  }
  return (
    <span className="inline-flex items-center px-3 py-1 rounded-full bg-[#14273A] text-[#8EA4BA] text-xs font-medium shrink-0">
      Pending
    </span>
  )
}

function renderStepIcon(status) {
  if (status === 'complete') {
    return (
      <span className="w-6 h-6 rounded-full bg-[#6BF0CC] text-[#041B15] flex items-center justify-center shrink-0">
        <Check className="w-3.5 h-3.5 stroke-[2.8]" aria-hidden="true" />
      </span>
    )
  }
  if (status === 'in-progress') {
    return (
      <span className="w-6 h-6 rounded-full bg-[#0E497B] text-[#8AB8F1] flex items-center justify-center shrink-0">
        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
      </span>
    )
  }
  if (status === 'failed') {
    return (
      <span className="w-6 h-6 rounded-full bg-[#6E1822] text-[#FFB4AB] flex items-center justify-center shrink-0">
        <X className="w-3.5 h-3.5 stroke-[2.6]" aria-hidden="true" />
      </span>
    )
  }
  return (
    <span className="w-6 h-6 rounded-full bg-[#14273A] text-[#7D94AB] flex items-center justify-center shrink-0">
      <Circle className="w-3.5 h-3.5" aria-hidden="true" />
    </span>
  )
}

export default function AnalysisPipelinePage({
  file = null,
  files = null,
  initialPayload = null,
  onComplete,
  onCancel,
}) {
  const [stepStates, setStepStates] = useState(['pending', 'pending', 'pending', 'pending', 'pending'])
  const [progress, setProgress] = useState(0)
  const initialFileCount = Array.isArray(files) && files.length > 0 ? files.length : file ? 1 : 0
  const [sourceMeta, setSourceMeta] = useState(() => ({
    filename:
      initialFileCount > 1
        ? `${initialFileCount} match files`
        : file?.name || initialPayload?.filename || 'Uploaded Match.json',
    opponentTeam: initialPayload?.data?.meta?.opponentTeam || 'Inspecting…',
    maps: Array.isArray(initialPayload?.data?.meta?.maps) ? initialPayload.data.meta.maps : [],
  }))
  const [counters, setCounters] = useState({
    totalRounds: 0,
    opRounds: 0,
    uniqueSnipers: 0,
    heroDropRounds: 0,
  })
  // Distinct-round counts behind the counter cards, filled in once the file is read
  const [coverage, setCoverage] = useState(null)
  const [errorState, setErrorState] = useState(null)
  const [pipelineHeading, setPipelineHeading] = useState('Running indexing pipeline')

  const timersRef = useRef(new Set())
  const cancelledRef = useRef(false)
  const onCompleteRef = useRef(onComplete)

  useEffect(() => {
    onCompleteRef.current = onComplete
  }, [onComplete])

  const clearPendingTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id))
    timersRef.current.clear()
  }, [])

  const handleCancelClick = useCallback(() => {
    cancelledRef.current = true
    clearPendingTimers()
    if (typeof onCancel === 'function') {
      onCancel()
    }
  }, [clearPendingTimers, onCancel])

  useEffect(() => {
    cancelledRef.current = false
    const activeTimers = timersRef.current

    const waitMs = (ms) =>
      new Promise((resolve, reject) => {
        if (cancelledRef.current) {
          reject(new Error('CANCELLED'))
          return
        }
        const id = window.setTimeout(() => {
          activeTimers.delete(id)
          if (cancelledRef.current) {
            reject(new Error('CANCELLED'))
            return
          }
          resolve()
        }, ms)
        activeTimers.add(id)
      })

    const updateStep = (index, nextState) => {
      setStepStates((prev) => prev.map((val, idx) => (idx === index ? nextState : val)))
    }

    async function runPipeline() {
      setErrorState(null)
      setPipelineHeading('Running indexing pipeline')
      setStepStates(['pending', 'pending', 'pending', 'pending', 'pending'])
      setProgress(0)
      setCounters({ totalRounds: 0, opRounds: 0, uniqueSnipers: 0, heroDropRounds: 0 })
      setCoverage(null)

      let currentStepIndex = 0

      try {
        // --- Step 01: Reading match rounds (UTF-8 JSON & <= 25 MB) ---
        currentStepIndex = 0
        updateStep(0, 'in-progress')

        let parsedData
        const targetFiles =
          Array.isArray(files) && files.length > 0 ? files : file ? [file] : []
        let resolvedFilename =
          targetFiles.length > 1
            ? `${targetFiles.length} match files`
            : targetFiles[0]?.name || initialPayload?.filename || 'match_profile.json'

        if (targetFiles.length > 1) {
          const multiRes = await importMatchFiles(targetFiles)
          if (cancelledRef.current) return
          if (!multiRes.ok) {
            throw createPipelineError(multiRes.title, multiRes.detail)
          }
          const seriesResult = aggregateSeriesMatches(multiRes.payloads)
          if (!seriesResult.payload?.data) {
            throw createPipelineError(
              'Unable to merge series',
              'None of the selected files produced a valid match profile.',
            )
          }
          parsedData = seriesResult.payload.data
          resolvedFilename = seriesResult.payload.filename
        } else if (targetFiles.length === 1) {
          const singleFile = targetFiles[0]
          if (/\.jsonl$/i.test(singleFile.name)) {
            throw createPipelineError(
              'Raw GRID .jsonl log detected',
              'Run `python parser/parse_grid.py match.jsonl -o match_profile.json` first, then import the generated .json file.'
            )
          }
          const isJsonName = /\.json$/i.test(singleFile.name)
          const isJsonMime =
            !singleFile.type || singleFile.type === 'application/json' || singleFile.type === 'text/json'
          if (!isJsonName && !isJsonMime) {
            throw createPipelineError(
              'Unsupported file format',
              `"${singleFile.name}" is not a .json match telemetry file.`
            )
          }
          if (singleFile.size === 0) {
            throw createPipelineError(
              'Empty match file',
              `"${singleFile.name}" is 0 bytes. Select a non-empty match_profile .json file.`
            )
          }
          if (singleFile.size > MAX_FILE_BYTES) {
            throw createPipelineError(
              'File exceeds 25 MB limit',
              `Selected file is ${(singleFile.size / (1024 * 1024)).toFixed(1)} MB. Maximum supported size is 25 MB.`
            )
          }

          let rawText = ''
          try {
            rawText = await singleFile.text()
          } catch {
            throw createPipelineError(
              'Unable to read file',
              `Could not read "${singleFile.name}" from disk.`
            )
          }

          if (cancelledRef.current) return

          const parsedResult = parseAndValidateMatchText(rawText, singleFile.name)
          if (!parsedResult.ok) {
            let targetParseJson
            try {
              targetParseJson = JSON.parse(rawText)
            } catch {
              throw createPipelineError(parsedResult.title, parsedResult.detail)
            }
            parsedData = targetParseJson
          } else {
            parsedData = parsedResult.payload.data
          }
        } else if (initialPayload?.data) {
          parsedData = initialPayload.data
        } else {
          throw createPipelineError(
            'No match file provided',
            'Select a match_profile .json file up to 25 MB on the import screen.'
          )
        }

        if (!isPlainObject(parsedData)) {
          throw createPipelineError(
            'Invalid match JSON root',
            'Root JSON payload must be an object containing meta, snipers, rounds, and counterPlan.'
          )
        }

        if (!isPlainObject(parsedData.meta) || !Array.isArray(parsedData.meta.maps) || parsedData.meta.maps.length === 0) {
          throw createPipelineError(
            'Missing or invalid meta section',
            'Match JSON must include a meta object with a non-empty maps array.'
          )
        }

        if (!Array.isArray(parsedData.rounds)) {
          throw createPipelineError(
            'Missing rounds array',
            'Match JSON must include a rounds array matching PROJECT_SPEC.md.'
          )
        }

        setSourceMeta({
          filename: resolvedFilename,
          opponentTeam: parsedData.meta.opponentTeam || 'Unknown Opponent',
          maps: parsedData.meta.maps,
        })

        await waitMs(STEP_DELAY_MS)
        const roundCoverage = getRoundCoverage(parsedData)
        setCounters((prev) => ({ ...prev, totalRounds: roundCoverage.playedRounds }))
        setCoverage(roundCoverage)
        updateStep(0, 'complete')
        setProgress(20)

        // --- Step 02: Detecting Operator buys (validate rounds & 0-100 coordinate bounds) ---
        currentStepIndex = 1
        updateStep(1, 'in-progress')

        if (!Array.isArray(parsedData.snipers)) {
          throw createPipelineError(
            'Missing snipers array',
            'Match JSON must include a snipers array of Operator player profiles.'
          )
        }

        if (parsedData.rounds.length === 0) {
          throw createPipelineError(
            'No Operator rounds found',
            'The rounds array is empty. Datasets must contain at least 1 Operator round record.'
          )
        }

        const uniqueSniperIds = new Set()
        for (let i = 0; i < parsedData.rounds.length; i += 1) {
          const round = parsedData.rounds[i]
          const roundNum = round?.roundNumber ?? i + 1
          if (!isPlainObject(round)) {
            throw createPipelineError(
              'Invalid round record',
              `Round entry at index ${i} must be an object.`
            )
          }
          if (typeof round.map !== 'string' || !round.map.trim()) {
            throw createPipelineError(
              'Missing round map',
              `Round ${roundNum} is missing a valid map name.`
            )
          }
          if (!VALID_SIDES.has(normalizeToken(round.side))) {
            throw createPipelineError(
              'Invalid round side',
              `Round ${roundNum} has invalid side "${round.side}". Expected "attack" or "defense".`
            )
          }
          if (round.phase && !VALID_PHASES.has(normalizeToken(round.phase))) {
            throw createPipelineError(
              'Invalid round phase',
              `Round ${roundNum} has invalid phase "${round.phase}". Expected "opening", "mid", "late_preplant", or "post_plant".`
            )
          }
          if (round.economy && !VALID_ECONOMIES.has(normalizeToken(round.economy))) {
            throw createPipelineError(
              'Invalid round economy',
              `Round ${roundNum} has invalid economy "${round.economy}". Expected "full-buy" or "hero-drop".`
            )
          }
          if (!isCoordInBounds(round.position) || !isCoordInBounds(round.sightlineEnd)) {
            throw createPipelineError(
              'Out-of-bounds map coordinates',
              `Round ${roundNum} has position or sightlineEnd coordinates outside 0–100 normalized bounds.`
            )
          }
          if (typeof round.sniperId === 'string' && round.sniperId.trim()) {
            uniqueSniperIds.add(round.sniperId)
          }
        }

        const summary = getMatchSummary(parsedData)
        const sniperCount =
          uniqueSniperIds.size > 0 ? uniqueSniperIds.size : parsedData.snipers.length

        await waitMs(STEP_DELAY_MS)
        setCounters((prev) => ({
          ...prev,
          opRounds: roundCoverage.opRounds,
          uniqueSnipers: sniperCount,
        }))
        updateStep(1, 'complete')
        setProgress(40)

        // --- Step 03: Tracking teammate hero-drops ---
        currentStepIndex = 2
        updateStep(2, 'in-progress')

        const heroDropsByDropper = {}
        for (const round of parsedData.rounds) {
          if (round.heroDrop && typeof round.heroDrop.dropperName === 'string') {
            const name = round.heroDrop.dropperName
            if (!heroDropsByDropper[name]) {
              heroDropsByDropper[name] = {
                dropperName: name,
                dropperAgent: round.heroDrop.dropperAgent || 'Unknown',
                count: 0,
                weapons: new Set(),
              }
            }
            heroDropsByDropper[name].count += 1
            if (round.heroDrop.dropperWeapon) {
              heroDropsByDropper[name].weapons.add(round.heroDrop.dropperWeapon)
            }
          }
        }

        await waitMs(STEP_DELAY_MS)
        setCounters((prev) => ({ ...prev, heroDropRounds: roundCoverage.heroDropRounds }))
        updateStep(2, 'complete')
        setProgress(60)

        // --- Step 04: Mapping Operator holds and opening duels ---
        currentStepIndex = 3
        updateStep(3, 'in-progress')

        const sniperProfiles = getSniperProfiles(parsedData)
        const mapBreakdown = getMapBreakdown(parsedData)
        const takeaways = getCoachTakeaways(parsedData)

        await waitMs(STEP_DELAY_MS)
        updateStep(3, 'complete')
        setProgress(80)

        // --- Step 05: Building Anti-Op counter-plan ---
        currentStepIndex = 4
        updateStep(4, 'in-progress')

        const fullCheck = validateMatchProfile(parsedData)
        if (!fullCheck.ok) {
          throw createPipelineError(fullCheck.title, fullCheck.detail)
        }
        const validatedData = fullCheck.data

        const validatedCounterPlanKeys = []
        for (const mapName of validatedData.meta.maps) {
          for (const side of ['attack', 'defense']) {
            const key = `${mapName}_${side}`
            if (Object.prototype.hasOwnProperty.call(validatedData.counterPlan, key)) {
              validatedCounterPlanKeys.push(key)
            }
          }
        }

        await waitMs(STEP_DELAY_MS)
        updateStep(4, 'complete')
        setProgress(100)
        setPipelineHeading('Indexing complete — loading Sniper Report')

        const completedPayload = {
          filename: resolvedFilename,
          isSample: Boolean(validatedData.meta?.isSynthetic),
          importedAt: new Date().toISOString(),
          data: validatedData,
          analytics: {
            summary,
            sniperProfiles,
            mapBreakdown,
            takeaways,
            heroDropsByDropper,
            validatedCounterPlanKeys,
          },
        }

        saveLastImportedMatch({
          filename: completedPayload.filename,
          isSample: completedPayload.isSample,
          importedAt: completedPayload.importedAt,
          data: parsedData,
        })

        // Brief pause so user sees 100% completion state before entering Page 3
        await waitMs(220)
        if (!cancelledRef.current && typeof onCompleteRef.current === 'function') {
          onCompleteRef.current(completedPayload)
        }
      } catch (err) {
        if (cancelledRef.current || err?.message === 'CANCELLED') return
        updateStep(currentStepIndex, 'failed')
        setPipelineHeading(`Pipeline halted at step 0${currentStepIndex + 1}`)
        setErrorState({
          stepLabel: PIPELINE_STEPS[currentStepIndex]?.label || '',
          title: err?.title || 'Validation failed',
          detail: err?.detail || err?.message || 'Unable to parse and index match telemetry.',
        })
      }
    }

    runPipeline()

    return () => {
      cancelledRef.current = true
      activeTimers.forEach((id) => window.clearTimeout(id))
      activeTimers.clear()
    }
  }, [file, files, initialPayload])

  return (
    <div className="relative min-h-screen flex bg-[#021022] text-[#D3E4F8] overflow-x-hidden">
      {/* Deep underwater midnight navy background with subtle top-right ocean light */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          background:
            'radial-gradient(ellipse 75% 58% at 90% -4%, rgba(62, 206, 236, 0.30) 0%, rgba(20, 118, 168, 0.34) 28%, rgba(7, 50, 88, 0.74) 60%, #021022 100%), linear-gradient(165deg, #041C30 0%, #021022 60%, #020E1C 100%)',
        }}
      />

      {/* Left vertical filigree border strip */}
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
        {/* Persistent Top Bar */}
        <header className="w-full px-6 md:px-10 h-16 flex items-center justify-between border-b border-[#8AB8F1]/12">
          <button
            type="button"
            onClick={handleCancelClick}
            className="inline-flex items-center gap-2.5 text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6BF0CC] rounded cursor-pointer"
            aria-label="Parallax home"
          >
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
          </button>

          <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm text-[#9FB2C5]">
            <Lock className="w-3.5 h-3.5 text-[#8AB8F1]" aria-hidden="true" />
            <span>Local browser analysis</span>
          </span>
        </header>

        {/* Centered Pipeline Task Flow */}
        <main className="flex-1 flex items-center justify-center px-6 md:px-10 py-5">
          <div className="w-full max-w-4xl flex flex-col gap-4">
            {/* Header Row */}
            <section className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="flex flex-col gap-1.5">
                <h1 className="font-display text-3xl sm:text-4xl md:text-[46px] font-bold tracking-tight text-white leading-[1.08]">
                  Analyzing match telemetry
                </h1>
                <p className="text-[15px] md:text-[17px] text-[#9FB2C5] max-w-xl leading-snug">
                  Indexing rounds, Operator buys, hero-drops, and opening duels locally on your
                  device.
                </p>
              </div>

              <button
                type="button"
                onClick={handleCancelClick}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-lg bg-[#10263D]/80 hover:bg-[#183452] border border-[#8AB8F1]/25 text-sm font-semibold text-white transition-colors cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>Cancel &amp; Return</span>
              </button>
            </section>

            {/* 3-Column Metadata Strip */}
            <section
              aria-label="Source match metadata"
              className="rounded-xl bg-[#07192C]/75 backdrop-blur-md border border-[#8AB8F1]/18 px-5 py-4 grid grid-cols-1 md:grid-cols-3 gap-4 items-center"
            >
              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-xs font-medium text-[#8FA5BA]">Source file</span>
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-4 h-4 text-[#6BF0CC] shrink-0" aria-hidden="true" />
                  <span className="text-sm font-medium text-white truncate">
                    {sourceMeta.filename}
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-xs font-medium text-[#8FA5BA]">Opponent team</span>
                <div className="flex items-center gap-2 min-w-0">
                  <Shield className="w-4 h-4 text-[#8AB8F1] shrink-0" aria-hidden="true" />
                  <span className="text-sm font-bold text-white truncate">
                    {sourceMeta.opponentTeam}
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-xs font-medium text-[#8FA5BA]">Detected maps</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {sourceMeta.maps.length > 0 ? (
                    sourceMeta.maps.map((mapName) => (
                      <span
                        key={mapName}
                        className="inline-flex items-center px-2.5 py-0.5 rounded bg-[#13293F] border border-[#8AB8F1]/25 text-xs font-medium text-[#E2EEF9]"
                      >
                        {mapName}
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-[#7D94AB]">—</span>
                  )}
                </div>
              </div>
            </section>

            {/* Main Pipeline Card */}
            <section
              aria-label="Analysis pipeline"
              className="rounded-xl bg-[#081A2D]/78 backdrop-blur-md border border-[#8AB8F1]/18 p-5 md:p-6 flex flex-col gap-4"
            >
              <div className="flex flex-col gap-2.5">
                <div className="flex items-baseline justify-between gap-4">
                  <h2 className="font-display text-lg sm:text-xl font-bold text-white">
                    {pipelineHeading}
                  </h2>
                  <span
                    aria-live="polite"
                    className={`font-display text-3xl sm:text-4xl font-bold tabular-nums ${
                      errorState ? 'text-[#FFB4AB]' : 'text-[#6BF0CC]'
                    }`}
                  >
                    {progress}%
                  </span>
                </div>

                <div
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress}
                  className="w-full h-2 rounded-full bg-[#030E1A] border border-[#8AB8F1]/15 overflow-hidden"
                >
                  <div
                    className={`h-full rounded-full transition-transform duration-200 ease-out origin-left ${
                      errorState ? 'bg-[#FF6B6B]' : 'bg-[#6BF0CC]'
                    }`}
                    style={{ transform: `scaleX(${progress / 100})` }}
                  />
                </div>
              </div>

              <ol className="flex flex-col gap-2.5" aria-label="Indexing steps">
                {PIPELINE_STEPS.map((step, index) => {
                  const status = stepStates[index]
                  let rowClasses =
                    'flex items-center justify-between gap-4 px-4 py-3 rounded-lg border transition-colors duration-200 '
                  if (status === 'in-progress') {
                    rowClasses +=
                      'bg-[#10273F]/85 border-[#6BF0CC]/65 shadow-[0_0_0_1px_rgba(107,240,204,0.18)]'
                  } else if (status === 'failed') {
                    rowClasses += 'bg-[#2A1017]/80 border-[#FF6B6B]/65'
                  } else if (status === 'complete') {
                    rowClasses += 'bg-[#0B1D2D]/80 border-[#8AB8F1]/18'
                  } else {
                    rowClasses += 'bg-[#08192A]/70 border-[#8AB8F1]/14'
                  }

                  return (
                    <li key={step.id} className={rowClasses} data-step-state={status}>
                      <div className="flex items-center gap-3 min-w-0">
                        {renderStepIcon(status)}
                        <div className="flex items-baseline gap-2.5 min-w-0">
                          <span className="text-xs font-semibold text-[#7E95AC] tabular-nums shrink-0">
                            {step.id}
                          </span>
                          <span className="text-sm sm:text-[15px] font-medium text-[#EAF3FF] truncate">
                            {step.label}
                          </span>
                        </div>
                      </div>
                      {renderStatusPill(status)}
                    </li>
                  )
                })}
              </ol>

              {/* Inline Validation Failure Panel */}
              {errorState && (
                <article
                  role="alert"
                  className="rounded-xl bg-[#240D14]/90 border border-[#FF6B6B]/55 p-4 flex flex-col gap-3"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertCircle
                      className="w-5 h-5 text-[#FFB4AB] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="flex flex-col gap-1 min-w-0">
                      <h3 className="text-sm font-bold text-white">{errorState.title}</h3>
                      <p className="text-xs text-[#FFDAD6]/90 leading-relaxed">
                        {errorState.detail}
                      </p>
                    </div>
                  </div>
                  <div>
                    <button
                      type="button"
                      onClick={handleCancelClick}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#182B3E] hover:bg-[#223B54] border border-[#8AB8F1]/25 text-xs sm:text-sm font-semibold text-white transition-colors cursor-pointer"
                    >
                      <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                      <span>Cancel &amp; Return</span>
                    </button>
                  </div>
                </article>
              )}
            </section>

            {/* Bottom 4 Telemetry Counter Cards (Live Dynamic Counts) */}
            <section
              aria-label="Live indexing counters"
              className="grid grid-cols-2 lg:grid-cols-4 gap-4"
            >
              <article className="rounded-xl bg-[#07192C]/75 backdrop-blur-md border border-[#8AB8F1]/18 p-5 flex flex-col justify-between gap-4">
                <header className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#9FB2C5]">Rounds played</span>
                  <ChevronsUpDown className="w-4 h-4 text-[#8EA4BA] shrink-0" aria-hidden="true" />
                </header>
                <p className="font-display text-3xl sm:text-4xl font-bold text-white tabular-nums">
                  {counters.totalRounds || '—'}
                </p>
                <p className="text-[11px] text-[#9FB2C5] tabular-nums">
                  {!coverage
                    ? '—'
                    : coverage.playedRounds > 0
                      ? `across ${sourceMeta.maps.length} ${pluralize(sourceMeta.maps.length, 'map')}`
                      : 'round totals not in file'}
                </p>
              </article>

              <article className="rounded-xl bg-[#07192C]/75 backdrop-blur-md border border-[#8AB8F1]/18 p-5 flex flex-col justify-between gap-4">
                <header className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#9FB2C5]">Operator rounds found</span>
                  <Crosshair className="w-4 h-4 text-[#6BF0CC] shrink-0" aria-hidden="true" />
                </header>
                <p className="font-display text-3xl sm:text-4xl font-bold text-white tabular-nums">
                  {counters.opRounds}
                </p>
                <p className="text-[11px] text-[#9FB2C5] tabular-nums">
                  {!coverage
                    ? '—'
                    : coverage.playedRounds > 0
                      ? formatSample(coverage.opRounds, coverage.playedRounds, 'round')
                      : 'round total unavailable'}
                </p>
              </article>

              <article className="rounded-xl bg-[#07192C]/75 backdrop-blur-md border border-[#8AB8F1]/18 p-5 flex flex-col justify-between gap-4">
                <header className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#9FB2C5]">
                    Unique snipers detected
                  </span>
                  <Users className="w-4 h-4 text-[#8AB8F1] shrink-0" aria-hidden="true" />
                </header>
                <p className="font-display text-3xl sm:text-4xl font-bold text-white tabular-nums">
                  {counters.uniqueSnipers}
                </p>
                <p className="text-[11px] text-[#9FB2C5] tabular-nums">
                  {coverage ? `across ${coverage.opRounds} Op ${pluralize(coverage.opRounds, 'round')}` : '—'}
                </p>
              </article>

              <article className="rounded-xl bg-[#07192C]/75 backdrop-blur-md border border-[#8AB8F1]/18 p-5 flex flex-col justify-between gap-4">
                <header className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#9FB2C5]">
                    Hero-drop rounds counted
                  </span>
                  <ArrowLeftRight className="w-4 h-4 text-[#FF9B38] shrink-0" aria-hidden="true" />
                </header>
                <p className="font-display text-3xl sm:text-4xl font-bold text-white tabular-nums">
                  {counters.heroDropRounds}
                </p>
                <p className="text-[11px] text-[#9FB2C5] tabular-nums">
                  {coverage ? formatSample(coverage.heroDropRounds, coverage.opRounds, 'Op round') : '—'}
                </p>
              </article>
            </section>
          </div>
        </main>
      </div>
    </div>
  )
}
