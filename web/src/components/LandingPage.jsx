import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import {
  AlertCircle,
  Check,
  ChevronDown,
  Copy,
  Download,
  FileCode2,
  History,
  Layers,
  Loader2,
  Play,
  Terminal,
  Upload,
  UploadCloud,
  X,
} from 'lucide-react'
import {
  MAX_FILE_BYTES,
  downloadSampleMatchJson,
  getCloud9SelfScoutPayload,
  getMibrAggregatePayload,
  getSampleMatchPayload,
  importMatchFile,
  loadLastImportedMatch,
  parseAndValidateMatchText,
  saveLastImportedMatch,
} from '../data/dataAdapter'
import { getAggregatePayloadSummary } from '../utils/aggregateCaseStudyAdapter'
import {
  createDepthParallaxCity,
  createSharedLightField,
  createStationaryGeodesicDome,
  createUnderwaterBackdropSystem,
  disposeSceneResources,
} from './pearlDepthScene'

const MAX_FILE_MB = MAX_FILE_BYTES / (1024 * 1024)
const PARSER_COMMAND =
  'python parser/parse_grid.py match.jsonl --team "Team Name" --output match_profile.json'

// Mirrors the round checks in the analysis pipeline so failures surface here first
const ROUND_ENUMS = {
  side: ['attack', 'defense'],
  phase: ['opening', 'mid', 'post-plant'],
  economy: ['full-buy', 'hero-drop'],
}

function findRoundFieldError(rounds) {
  for (let i = 0; i < rounds.length; i += 1) {
    const round = rounds[i]
    const label = `Round ${round.roundNumber ?? i + 1}`
    if (typeof round.map !== 'string' || !round.map.trim()) {
      return { title: 'Missing round map', detail: `${label} is missing a map name.` }
    }
    for (const [field, allowed] of Object.entries(ROUND_ENUMS)) {
      const value = round[field]
      if (field !== 'side' && !value) continue
      const token = typeof value === 'string' ? value.trim().toLowerCase() : ''
      if (!allowed.includes(token)) {
        return {
          title: `Invalid round ${field}`,
          detail: `${label} has ${field} "${value ?? ''}". Expected one of: ${allowed.join(', ')}.`,
        }
      }
    }
  }
  return null
}

async function checkMatchFile(file) {
  if (/\.jsonl(\.zst)?$/i.test(file.name)) {
    return {
      ok: false,
      title: 'Wrong file type: raw GRID log',
      detail: `"${file.name}" is unparsed. Parallax needs the parsed GRID .json file. Convert it with: ${PARSER_COMMAND}`,
    }
  }
  if (!/\.json$/i.test(file.name) && file.type !== 'application/json') {
    return {
      ok: false,
      title: 'Wrong file type',
      detail: `"${file.name}" isn't supported. Parallax needs a parsed GRID match file in .json format.`,
    }
  }
  if (file.size > MAX_FILE_BYTES) {
    return {
      ok: false,
      title: `Over the ${MAX_FILE_MB} MB browser limit`,
      detail: `"${file.name}" is ${(file.size / (1024 * 1024)).toFixed(1)} MB. Import the compact .json written by the parser CLI. See File guide.`,
    }
  }

  const result = await importMatchFile(file)
  if (!result.ok) return result
  const roundError = findRoundFieldError(result.payload.data.rounds)
  return roundError ? { ok: false, ...roundError } : result
}

const EXAMPLE_SCHEMA_TEXT = JSON.stringify(
  {
    meta: {
      opponentTeam: 'Team Vesper',
      matchLabel: 'Scrim Telemetry',
      isSynthetic: true,
      maps: ['Pearl', 'Ascent'],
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
        position: { x: 22.5, y: 31.0 },
        sightlineEnd: { x: 18.0, y: 64.5 },
        outcome: 'kill',
        timeSec: 9,
        heroDrop: {
          dropperName: 'Mako',
          dropperAgent: 'Astra',
          dropperWeapon: 'Spectre',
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
  2
)

export default function LandingPage({ onMatchLoaded, onFileSelected, onSelfScoutCloud9 }) {
  const canvasRef = useRef(null)
  const fileInputRef = useRef(null)
  const dropdownRef = useRef(null)
  const schemaCodeRef = useRef(null)
  const copyTimerRef = useRef(null)
  const dragDepthRef = useRef(0)
  const menuRef = useRef(null)
  const menuButtonRef = useRef(null)
  const menuStartRef = useRef('first')
  const modalRef = useRef(null)
  const returnFocusRef = useRef(null)
  const importRequestRef = useRef(0)

  const [menuOpen, setMenuOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const [parsingName, setParsingName] = useState(null)
  const [pasteText, setPasteText] = useState('')
  const [pasteError, setPasteError] = useState(null)
  const [copiedSchema, setCopiedSchema] = useState(false)
  const [lastCachedMeta, setLastCachedMeta] = useState(() => {
    const cached = loadLastImportedMatch()
    return cached ? { filename: cached.filename, team: cached.data?.meta?.opponentTeam } : null
  })

  // 2.5D Depth-Parallax + Synchronized Volumetric Rays and Glass Caustics
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return undefined

    let renderer
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      })
    } catch {
      return undefined
    }

    const initialWidth = Math.max(1, window.innerWidth)
    const initialHeight = Math.max(1, window.innerHeight)
    const initialPixelRatio = Math.min(window.devicePixelRatio || 1, 2)

    renderer.setClearColor(0x031226, 1)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.NoToneMapping
    renderer.setPixelRatio(initialPixelRatio)
    renderer.setSize(initialWidth, initialHeight, false)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(36, initialWidth / initialHeight, 0.1, 100)
    camera.position.set(0, 0, 12.0)

    const lightField = createSharedLightField()
    const underwater = createUnderwaterBackdropSystem(lightField)
    const citySystem = createDepthParallaxCity()
    const domeSystem = createStationaryGeodesicDome(lightField)

    const cityAnchorGroup = new THREE.Group()
    cityAnchorGroup.add(citySystem.group)
    cityAnchorGroup.add(domeSystem.domeGroup)

    scene.add(underwater.group)
    scene.add(cityAnchorGroup)

    // EffectComposer with HalfFloatType RenderTarget, RenderPass, UnrealBloomPass & OutputPass
    const maxSamples = renderer.capabilities.isWebGL2
      ? Math.min(4, renderer.capabilities.maxSamples || 0)
      : 0
    const renderTarget = new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(initialWidth * initialPixelRatio)),
      Math.max(1, Math.floor(initialHeight * initialPixelRatio)),
      {
        type: THREE.HalfFloatType,
        samples: maxSamples,
      }
    )

    const composer = new EffectComposer(renderer, renderTarget)
    composer.setPixelRatio(initialPixelRatio)
    composer.setSize(initialWidth, initialHeight)

    const renderPass = new RenderPass(scene, camera)
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(initialWidth, initialHeight),
      0.36,
      0.30,
      1.05
    )
    const outputPass = new OutputPass()
    composer.addPass(renderPass)
    composer.addPass(bloomPass)
    composer.addPass(outputPass)

    const pointerTarget = new THREE.Vector2(0, 0)
    const pointerCurrent = new THREE.Vector2(0, 0)
    const swayOffset = new THREE.Vector2(0, 0)
    const updateViewportLayout = () => {
      const width = Math.max(1, window.innerWidth)
      const height = Math.max(1, window.innerHeight)
      const aspect = width / height
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)

      camera.aspect = aspect
      camera.updateProjectionMatrix()

      renderer.setPixelRatio(pixelRatio)
      renderer.setSize(width, height, false)
      composer.setPixelRatio(pixelRatio)
      composer.setSize(width, height)
      renderer.getDrawingBufferSize(lightField.uResolution.value)

      // Shift city + biodome ~3-4% further right so dome left rim clears subtitle "...from a" cleanly
      const vH = 2 * camera.position.z * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5))
      const vW = vH * aspect
      const desktopWeight = THREE.MathUtils.clamp((width - 760) / 360, 0, 1)

      const targetSpanW = THREE.MathUtils.lerp(vW * 0.92, vW * 0.56, desktopWeight)
      const targetSpanH = vH * 0.88
      const fitScale = Math.min(targetSpanW / 6.7, targetSpanH / 5.2, 1.04)

      const domeOffsetX = 0.24 * fitScale
      const rightCenterX = THREE.MathUtils.lerp(0, vW * 0.212, desktopWeight)
      cityAnchorGroup.scale.setScalar(fitScale)
      cityAnchorGroup.position.set(
        rightCenterX - domeOffsetX,
        THREE.MathUtils.lerp(-0.22, 0.12, desktopWeight),
        0
      )

    }

    updateViewportLayout()

    const handleResize = () => {
      updateViewportLayout()
    }

    const handlePointerMove = (e) => {
      const w = window.innerWidth || 1
      const h = window.innerHeight || 1
      pointerTarget.set((e.clientX / w) * 2 - 1, -((e.clientY / h) * 2 - 1))
    }

    const handlePointerLeave = () => {
      pointerTarget.set(0, 0)
    }

    window.addEventListener('resize', handleResize)
    window.addEventListener('pointermove', handlePointerMove, { passive: true })
    window.addEventListener('pointerleave', handlePointerLeave)

    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    let reducedMotion = reducedMotionQuery.matches
    const handleReducedMotionChange = (event) => {
      reducedMotion = event.matches
    }
    reducedMotionQuery.addEventListener('change', handleReducedMotionChange)

    let rafId = 0
    let isDisposed = false
    let elapsedTime = 0
    let lastFrameMs = performance.now()

    const animate = (now = performance.now()) => {
      if (isDisposed || document.hidden) {
        rafId = 0
        return
      }
      rafId = requestAnimationFrame(animate)

      const delta = Math.min(Math.max((now - lastFrameMs) * 0.001, 0), 0.05)
      lastFrameMs = now
      elapsedTime += delta
      const elapsed = reducedMotion ? 4.25 : elapsedTime

      const smooth = 1 - Math.exp(-4.0 * delta)
      pointerCurrent.lerp(pointerTarget, smooth)

      // Smooth figure-8 orbital sway + damped mouse parallax, tightly clamped <= 0.022
      swayOffset.set(
        Math.sin(elapsed * 0.45) * 0.0085 + pointerCurrent.x * 0.011,
        Math.cos(elapsed * 0.35) * 0.0055 + pointerCurrent.y * 0.0075
      )
      if (swayOffset.length() > 0.022) {
        swayOffset.setLength(0.022)
      }

      // Gentle mouse camera parallax
      camera.position.set(pointerCurrent.x * 0.16, pointerCurrent.y * 0.1, 12.0)
      camera.lookAt(0, 0, 0)

      underwater.update(elapsed)
      citySystem.update(elapsed, pointerCurrent, swayOffset)
      domeSystem.update()

      composer.render()
    }

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (rafId) {
          cancelAnimationFrame(rafId)
          rafId = 0
        }
      } else if (!isDisposed && !rafId) {
        lastFrameMs = performance.now()
        rafId = requestAnimationFrame(animate)
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    if (!document.hidden) {
      animate(performance.now())
    }

    return () => {
      isDisposed = true
      if (rafId) cancelAnimationFrame(rafId)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('resize', handleResize)
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerleave', handlePointerLeave)
      reducedMotionQuery.removeEventListener('change', handleReducedMotionChange)
      bloomPass.dispose()
      outputPass.dispose()
      composer.dispose()
      renderTarget.dispose()
      disposeSceneResources(scene)
      renderer.dispose()
    }
  }, [])

  const completeImport = useCallback(
    (payload, cacheOnDevice = true) => {
      setFeedback(null)
      setPasteError(null)
      if (cacheOnDevice) {
        saveLastImportedMatch(payload)
        setLastCachedMeta({
          filename: payload.filename,
          team: payload.data?.meta?.opponentTeam,
        })
      }
      if (typeof onMatchLoaded === 'function') {
        onMatchLoaded(payload)
      }
    },
    [onMatchLoaded]
  )

  const handleSelectedFiles = useCallback(
    async (inputFiles) => {
      const list = Array.from(inputFiles || []).filter(Boolean)
      if (list.length === 0) return

      importRequestRef.current += 1
      const requestId = importRequestRef.current
      setMenuOpen(false)
      setGuideOpen(false)
      setPasteOpen(false)
      setFeedback(null)
      setParsingName(
        list.length === 1 ? list[0].name : `${list.length} match files (series)`,
      )

      // Let the loading indicator paint before JSON.parse blocks the main thread
      await new Promise((resolve) => requestAnimationFrame(() => window.setTimeout(resolve, 0)))

      for (const file of list) {
        const result = await checkMatchFile(file)
        if (requestId !== importRequestRef.current) return
        if (!result.ok) {
          setParsingName(null)
          setFeedback({ title: result.title, detail: result.detail })
          return
        }
      }

      setParsingName(null)
      if (typeof onFileSelected === 'function') {
        onFileSelected(list.length === 1 ? list[0] : list)
        return
      }
      if (list.length === 1) {
        const single = await checkMatchFile(list[0])
        if (single.ok) completeImport(single.payload, true)
      }
    },
    [completeImport, onFileSelected]
  )

  const openFilePicker = useCallback(() => {
    setFeedback(null)
    setMenuOpen(false)
    fileInputRef.current?.click()
  }, [])

  const openGuide = useCallback(() => {
    returnFocusRef.current = document.activeElement
    setMenuOpen(false)
    setGuideOpen(true)
  }, [])

  const openPaste = useCallback(() => {
    returnFocusRef.current = menuButtonRef.current
    setMenuOpen(false)
    setPasteError(null)
    setPasteOpen(true)
  }, [])

  const openMenu = useCallback((start = 'first') => {
    menuStartRef.current = start
    setMenuOpen(true)
  }, [])

  const handleMenuKeyDown = useCallback((e) => {
    const items = Array.from(menuRef.current?.querySelectorAll('[role="menuitem"]') || [])
    const index = items.indexOf(document.activeElement)
    const nextByKey = {
      ArrowDown: (index + 1) % items.length,
      ArrowUp: (index - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    }

    if (e.key in nextByKey) {
      e.preventDefault()
      items[nextByKey[e.key]]?.focus()
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      // Tab keeps its default action and moves on from the menu button
      if (e.key === 'Escape') e.preventDefault()
      menuButtonRef.current?.focus()
      setMenuOpen(false)
    }
  }, [])

  const handleTrySample = useCallback(() => {
    importRequestRef.current += 1
    setParsingName(null)
    setMenuOpen(false)
    setGuideOpen(false)
    completeImport(getSampleMatchPayload(), false)
  }, [completeImport])

  const handleViewVctCaseStudy = useCallback(() => {
    importRequestRef.current += 1
    setParsingName(null)
    setMenuOpen(false)
    setGuideOpen(false)
    completeImport(getMibrAggregatePayload(), false)
  }, [completeImport])

  const handleLoadLastImported = useCallback(() => {
    setMenuOpen(false)
    const cached = loadLastImportedMatch()
    if (!cached) {
      setFeedback({
        title: 'No cached match found',
        detail: 'Import a valid match .json file once to enable one-click reload from this browser.',
      })
      return
    }
    completeImport(cached, false)
  }, [completeImport])

  const handlePasteSubmit = useCallback(
    (e) => {
      e.preventDefault()
      const result = parseAndValidateMatchText(pasteText, 'pasted-match.json')
      if (!result.ok) {
        setPasteError({ title: result.title, detail: result.detail })
        return
      }
      const roundError = findRoundFieldError(result.payload.data.rounds)
      if (roundError) {
        setPasteError(roundError)
        return
      }
      setPasteOpen(false)
      setPasteText('')
      completeImport(result.payload, true)
    },
    [pasteText, completeImport]
  )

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

  // Reset right-hand schema preview scroll position to top whenever File Guide opens
  useEffect(() => {
    if (guideOpen && schemaCodeRef.current) {
      schemaCodeRef.current.scrollTop = 0
    }
  }, [guideOpen])

  useEffect(() => {
    return () => {
      // Drop any import still in flight once the page is left
      importRequestRef.current += 1
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  // Move focus into an opened menu
  useEffect(() => {
    if (!menuOpen) return
    const items = menuRef.current?.querySelectorAll('[role="menuitem"]')
    if (!items?.length) return
    items[menuStartRef.current === 'last' ? items.length - 1 : 0].focus()
  }, [menuOpen])

  // Move focus into an opened dialog and hand it back to the trigger on close
  const modalOpen = guideOpen || pasteOpen
  useEffect(() => {
    if (!modalOpen) return undefined
    const trigger = returnFocusRef.current
    modalRef.current?.querySelector('[data-autofocus]')?.focus()
    return () => {
      if (trigger?.isConnected) trigger.focus()
    }
  }, [modalOpen])

  // Close dropdown & modals on outside click / Escape
  useEffect(() => {
    const onDocClick = (e) => {
      if (menuOpen && dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setMenuOpen(false)
      }
    }
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setMenuOpen(false)
        setGuideOpen(false)
        setPasteOpen(false)
      }
    }
    document.addEventListener('click', onDocClick)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('click', onDocClick)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  // Full-viewport drag-and-drop listeners
  useEffect(() => {
    const hasFiles = (e) =>
      Boolean(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'))

    const onDragEnter = (e) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragDepthRef.current += 1
      setIsDragging(true)
    }
    const onDragOver = (e) => {
      if (!hasFiles(e)) return
      e.preventDefault()
    }
    const onDragLeave = (e) => {
      if (!hasFiles(e)) return
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
      if (dragDepthRef.current === 0) setIsDragging(false)
    }
    const onDrop = (e) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      dragDepthRef.current = 0
      setIsDragging(false)
      const files = Array.from(e.dataTransfer?.files || [])
      if (files.length > 0) handleSelectedFiles(files)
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
  }, [handleSelectedFiles])

  const lastImportSubtitle = useMemo(() => {
    if (!lastCachedMeta) return 'None cached yet'
    return lastCachedMeta.team
      ? `${lastCachedMeta.team} · ${lastCachedMeta.filename}`
      : lastCachedMeta.filename
  }, [lastCachedMeta])

  return (
    <div
      className="landing-page relative min-h-[100dvh] flex text-[#D3E4F8] overflow-x-hidden"
      style={{
        background:
          'radial-gradient(ellipse 96% 105% at 85% 12%, #0F3A66 0%, #0A2C52 24%, #061E3B 52%, rgba(6,30,59,0.82) 72%, rgba(6,30,59,0) 100%), radial-gradient(ellipse 62% 48% at 100% 100%, #04152B 0%, rgba(4,21,43,0) 100%), linear-gradient(165deg, #04162E 0%, #061E3B 54%, #031226 100%)',
      }}
    >
      {/* Full-Viewport 2.5D Depth-Parallax + 3D Dome WebGL Scene */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="fixed inset-0 z-0 h-full w-full block pointer-events-none select-none"
      />

      {/* Subtle left contrast vignette & top-right header legibility scrim */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[1]"
        style={{
          background:
            'linear-gradient(90deg, rgba(3,18,38,0.16) 0%, rgba(3,18,38,0.08) 30%, rgba(3,18,38,0) 52%)',
        }}
      />

      {/* Landscape phones have no room beside the dome, so back the text there */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[1] hidden short:block"
        style={{
          background:
            'linear-gradient(90deg, rgba(3,18,38,0.92) 0%, rgba(3,18,38,0.82) 46%, rgba(3,18,38,0) 72%)',
        }}
      />

      {/* Fixed 32px Portuguese azulejo column */}
      <aside
        aria-hidden="true"
        className="fixed inset-y-0 left-0 z-20 w-8 border-r border-[#1F4C86]/45 bg-[#0A254D] shadow-[inset_-7px_0_12px_rgba(2,13,31,0.48)]"
        style={{
          backgroundImage: "url('/assets/filigree-border.png')",
          backgroundSize: '100% auto',
          backgroundRepeat: 'repeat-y',
          backgroundPosition: 'top center',
          filter: 'brightness(0.78) contrast(1.22) saturate(1.12)',
        }}
      />

      {/* Main Content Shell (Offset cleanly from the fixed azulejo strip) */}
      <div
        inert={modalOpen}
        className="relative z-10 flex-1 flex flex-col min-w-0 min-h-[100dvh] pl-8"
      >
        {/* Top Bar */}
        <header className="absolute top-0 left-8 right-0 z-20 h-16 w-auto px-6 md:px-14 flex items-center justify-between">
          <a
            href="#top"
            onClick={(e) => e.preventDefault()}
            className="inline-flex items-center gap-2.5 text-[#FFFFFF] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6BF0CC] rounded"
            aria-label="Parallax home"
          >
            <span className="font-logo text-[26px] md:text-[32px] font-semibold leading-none tracking-[-0.02em] text-white">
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
                stroke="#64F0BA"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d="M1.5 10.5C4.5 7.5 7.5 7.5 10.5 10.5C13.5 13.5 16.5 13.5 19.5 10.5C20.6 9.4 21.6 8.8 22.5 8.6"
                stroke="#64F0BA"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </a>

          <nav aria-label="Primary utility navigation">
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={openGuide}
              className="text-sm font-medium text-slate-300 hover:text-white transition-colors px-1 py-1 cursor-pointer"
            >
              File guide
            </button>
          </nav>
        </header>

        {/* Left UI Overlay: below lg the copy sits above the dome and the actions below it */}
        <main className="flex-1 flex px-6 md:px-14 pt-20 pb-6 lg:py-16 lg:items-center short:pt-16 short:pb-3">
          <div className="w-full grid grid-cols-1 lg:grid-cols-12 lg:items-center">
            <section className="lg:col-span-5 flex flex-col items-start justify-between lg:justify-center gap-6 short:justify-center short:gap-3">
              <div className="flex flex-col gap-4 short:gap-2">
                <h1 className="relative z-[1] font-display text-[min(46px,calc((100vw_-_80px)/6.75))] sm:text-[60px] lg:text-[72px] short:text-[36px] font-black leading-[1.03] tracking-tight text-white drop-shadow-[0_4px_24px_rgba(2,16,34,0.78)]">
                  <span className="block lg:whitespace-nowrap">Find their</span>
                  <span className="block lg:whitespace-nowrap">
                    favorite angle<span className="text-[#64F0BA]">.</span>
                  </span>
                </h1>
                {/* Backed where it crosses the dome; an open error takes this space on small screens */}
                <p
                  className={`max-xl:w-fit max-xl:rounded-lg max-xl:bg-[#031226]/65 max-xl:shadow-[0_0_20px_14px_rgba(3,18,38,0.65)] text-[17px] md:text-[19px] short:text-[15px] leading-[1.48] text-[#D3DFEC] max-w-[46ch] text-pretty drop-shadow-[0_2px_10px_rgba(2,13,31,0.9)] ${
                    feedback ? 'max-lg:hidden [@media(max-height:700px)]:hidden' : ''
                  }`}
                >
                  Scout VALORANT sniper holds (Operator, Outlaw, Marshal &amp; Tour de Force),
                  economy tiers, and Hero-Drops from a match or full series—then export a coach
                  brief.
                </p>
              </div>

              {/* Action Cluster */}
              <div className="flex flex-col items-start gap-4 short:gap-2 w-full max-w-md">
                <div className="flex flex-col short:flex-row items-start gap-4 short:gap-3">
                  {/* Split CTA: mint import button with a cobalt dropdown segment */}
                  <div ref={dropdownRef} className="relative inline-flex items-stretch shadow-[0_8px_28px_rgba(3,16,33,0.5)] rounded-md">
                    <button
                      type="button"
                      onClick={openFilePicker}
                      className="inline-flex items-center justify-center gap-2.5 px-6 py-3 min-h-[48px] rounded-l-md bg-[#6EF2C1] hover:bg-[#82F5D6] active:bg-[#54E1BC] text-[#051B28] font-bold text-[16px] tracking-[-0.01em] transition-colors duration-150 cursor-pointer"
                    >
                      <Upload className="w-[18px] h-[18px] text-[#051B28] stroke-[2.4]" aria-hidden="true" />
                      <span>Import match</span>
                    </button>

                    <button
                      ref={menuButtonRef}
                      type="button"
                      aria-haspopup="menu"
                      aria-expanded={menuOpen}
                      aria-controls={menuOpen ? 'import-menu' : undefined}
                      aria-label="More import options"
                      onClick={() => (menuOpen ? setMenuOpen(false) : openMenu())}
                      onKeyDown={(e) => {
                        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
                        e.preventDefault()
                        openMenu(e.key === 'ArrowUp' ? 'last' : 'first')
                      }}
                      className="inline-flex items-center justify-center px-3.5 min-h-[48px] rounded-r-md bg-[#1550A6] hover:bg-[#1D61C4] text-white transition-colors duration-150 cursor-pointer"
                    >
                      <ChevronDown
                        className={`w-[18px] h-[18px] transition-transform duration-150 motion-reduce:transition-none ${
                          menuOpen ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </button>

                    {menuOpen && (
                      <div
                        ref={menuRef}
                        id="import-menu"
                        role="menu"
                        aria-label="Alternate import methods"
                        onKeyDown={handleMenuKeyDown}
                        className="absolute left-0 top-full mt-2 w-72 rounded-xl bg-[#091E33]/95 backdrop-blur-md border border-[#8AB8F1]/25 shadow-2xl p-1.5 z-30 flex flex-col gap-1"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          tabIndex={-1}
                          onClick={openFilePicker}
                          className="w-full flex items-start gap-3 px-3 py-2.5 rounded-lg text-left text-sm font-medium text-[#E7F2FF] hover:bg-[#133252] transition-colors cursor-pointer"
                        >
                          <Layers className="w-4 h-4 text-[#6EF2C1] shrink-0 mt-0.5" aria-hidden="true" />
                          <span className="flex flex-col min-w-0">
                            <span>Import multi-match series</span>
                            <span className="text-xs text-[#8FA5BA] font-normal">
                              Select 2–3 map .json files at once
                            </span>
                          </span>
                        </button>

                        <button
                          type="button"
                          role="menuitem"
                          tabIndex={-1}
                          onClick={openPaste}
                          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left text-sm font-medium text-[#E7F2FF] hover:bg-[#133252] transition-colors cursor-pointer"
                        >
                          <FileCode2 className="w-4 h-4 text-[#8AB8F1] shrink-0" aria-hidden="true" />
                          <span>Paste JSON text</span>
                        </button>

                        <button
                          type="button"
                          role="menuitem"
                          tabIndex={-1}
                          onClick={handleLoadLastImported}
                          className="w-full flex items-start gap-3 px-3 py-2.5 rounded-lg text-left text-sm font-medium text-[#E7F2FF] hover:bg-[#133252] transition-colors cursor-pointer"
                        >
                          <History
                            className="w-4 h-4 text-[#FFC87B] shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <span className="flex flex-col min-w-0">
                            <span>Load last imported match</span>
                            <span className="text-xs font-mono text-[#8FA5BA] truncate">
                              {lastImportSubtitle}
                            </span>
                          </span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Secondary Action: one-click synthetic sandbox */}
                  <button
                    type="button"
                    onClick={handleTrySample}
                    className="inline-flex items-center gap-2 px-5 min-h-[48px] rounded-md border border-[rgba(255,255,255,0.16)] max-lg:bg-[#020D1F]/45 text-[16px] font-bold text-white hover:bg-[#020D1F]/55 hover:border-white/30 transition-colors duration-150 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                    <span>Try interactive sample</span>
                  </button>
                </div>

                {/* Discovery links for the available real VCT scouting perspectives */}
                {!feedback && (() => {
                  const mibrSummary = getAggregatePayloadSummary(getMibrAggregatePayload())
                  const cloud9Summary = getAggregatePayloadSummary(getCloud9SelfScoutPayload())
                  return (
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13.5px] sm:text-sm font-medium text-[#D3DFEC]">
                      <span aria-hidden="true" className="w-2 h-2 rounded-full bg-[#6EF2C1] shrink-0" />
                      <span className="text-[#9AB0C9]">VCT case study:</span>
                      <button
                        type="button"
                        onClick={handleViewVctCaseStudy}
                        title={
                          mibrSummary
                            ? `Open MIBR VCT Aggregate (${mibrSummary.seriesCount} series · ${mibrSummary.mapCount} maps · ${mibrSummary.totalSniperRounds} sniper rounds)`
                            : 'Open MIBR VCT Aggregate'
                        }
                        className="bg-transparent border-0 p-0 underline underline-offset-4 decoration-[#6EF2C1]/45 hover:decoration-[#6EF2C1] hover:text-white transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6EF2C1] rounded tabular-nums"
                      >
                        {mibrSummary
                          ? `MIBR · ${mibrSummary.matchCount}-Match VCT Series (${mibrSummary.totalSniperRounds} sniper rounds) →`
                          : 'MIBR · VCT Series →'}
                      </button>
                      <span aria-hidden="true" className="text-[#61778D]">·</span>
                      <button
                        type="button"
                        onClick={onSelfScoutCloud9}
                        className="bg-transparent border-0 p-0 underline underline-offset-4 decoration-white/25 hover:decoration-[#6EF2C1] hover:text-white transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6EF2C1] rounded tabular-nums"
                        title={
                          cloud9Summary
                            ? `Open Cloud9 real VCT Self-Scout (${cloud9Summary.seriesCount} series · ${cloud9Summary.mapCount} maps · ${cloud9Summary.totalSniperRounds} sniper rounds)`
                            : 'Open interactive 2-match Synthetic Self-Scout Demo (illustrative telemetry, not real Cloud9 stats)'
                        }
                      >
                        {cloud9Summary
                          ? `Cloud9 · ${cloud9Summary.matchCount}-Match Self-Scout →`
                          : 'Self-scout demo (Synthetic) →'}
                      </button>
                      <span className="sm:ml-auto text-[11px] font-medium text-[#8FA5BA] tracking-wide uppercase">
                        {cloud9Summary ? 'Real VCT' : 'Aggregate · Demo'}
                      </span>
                    </div>
                  )
                })()}

                {/* Loading indicator */}
                <div role="status" className={parsingName ? 'max-w-full' : 'sr-only'}>
                  {parsingName && (
                    <p className="flex items-center gap-2 text-sm text-[#D3DFEC]">
                      <Loader2
                        className="w-4 h-4 shrink-0 text-[#6EF2C1] animate-spin motion-reduce:animate-none"
                        aria-hidden="true"
                      />
                      <span className="truncate">Checking {parsingName} on this device…</span>
                    </p>
                  )}
                </div>

                {/* Privacy line */}
                {!feedback && (
                  <p className="text-[13px] md:text-sm leading-relaxed text-[#9AB0C9]">
                    Your match files never leave this device · Single match or series JSON up to{' '}
                    {MAX_FILE_MB} MB
                  </p>
                )}

                {/* Inline validation / error feedback */}
                {feedback && (
                  <div
                    role="alert"
                    className="relative w-full rounded-xl bg-[#3A0F16]/95 border border-[#FFB4AB]/45 pl-4 pr-10 py-3 short:py-2 flex items-start gap-3 text-[#FFDAD6]"
                  >
                    <AlertCircle
                      className="w-[18px] h-[18px] text-[#FFB4AB] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="flex flex-col gap-1 min-w-0 items-start">
                      <span className="text-sm font-semibold text-white">{feedback.title}</span>
                      <span className="text-[13px] leading-snug [overflow-wrap:anywhere]">
                        {feedback.detail}
                      </span>
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={handleTrySample}
                          className="min-h-[32px] px-3 rounded-md bg-[#6EF2C1] hover:bg-[#82F5D6] text-[#051B28] text-[13px] font-bold transition-colors cursor-pointer"
                        >
                          Try interactive sample
                        </button>
                        <button
                          type="button"
                          aria-haspopup="dialog"
                          onClick={openGuide}
                          className="min-h-[32px] px-3 rounded-md border border-[#FFDAD6]/40 hover:border-white text-white text-[13px] font-semibold transition-colors cursor-pointer"
                        >
                          File guide
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label="Dismiss error"
                      onClick={() => {
                        setFeedback(null)
                        menuButtonRef.current?.focus()
                      }}
                      className="absolute top-1.5 right-1.5 w-8 h-8 inline-flex items-center justify-center rounded-md text-[#FFDAD6] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.jsonl,application/json"
                multiple
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => {
                  const files = Array.from(e.target.files || [])
                  if (files.length > 0) handleSelectedFiles(files)
                  e.target.value = ''
                }}
              />
            </section>
          </div>
        </main>
      </div>

      {/* Full-Viewport Drag-and-Drop Overlay */}
      {isDragging && (
        <div
          aria-live="polite"
          className="fixed inset-0 z-[60] bg-[#020D1F]/85 backdrop-blur-sm p-3 pointer-events-none"
        >
          <div className="h-full w-full rounded-2xl border-2 border-dashed border-[#6EF2C1] shadow-[inset_0_0_60px_rgba(110,242,193,0.14)] flex flex-col items-center justify-center text-center gap-4 px-6">
            <UploadCloud className="w-11 h-11 text-[#6EF2C1]" aria-hidden="true" />
            <p className="font-display text-2xl md:text-3xl font-bold text-white text-balance">
              Drop GRID match JSON to scout locally
            </p>
            <p className="text-sm text-[#B4C6D8]">
              Up to {MAX_FILE_MB} MB · Never leaves this device
            </p>
          </div>
        </div>
      )}

      {/* Paste JSON Modal */}
      {pasteOpen && (
        <div
          ref={modalRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="paste-json-title"
          className="fixed inset-0 z-50 bg-[#020A14]/80 backdrop-blur-md flex items-center justify-center p-4 md:p-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPasteOpen(false)
          }}
        >
          <form
            onSubmit={handlePasteSubmit}
            className="w-full max-w-2xl rounded-xl bg-[#0A1D31]/95 border border-[#8AB8F1]/25 shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-[#3D4945]/60 flex items-center justify-between">
              <h2 id="paste-json-title" className="font-display text-xl font-bold text-white">
                Paste match JSON
              </h2>
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-sm text-[#A5B7C8] hover:text-white hover:bg-[#1B2C3A] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
                <span>Close</span>
              </button>
            </div>

            <div className="p-6 flex flex-col gap-3">
              <label htmlFor="paste-json-input" className="text-sm text-[#A5B7C8]">
                Paste a validated <code className="font-mono text-[#6BF0CC]">match_profile.json</code>{' '}
                payload (up to 25 MB).
              </label>
              <textarea
                data-autofocus
                id="paste-json-input"
                rows={11}
                value={pasteText}
                onChange={(e) => {
                  setPasteText(e.target.value)
                  if (pasteError) setPasteError(null)
                }}
                placeholder='{ "meta": { "opponentTeam": "Team Vesper", ... }, "snipers": [...], "rounds": [...], "counterPlan": {...} }'
                className="w-full rounded-lg bg-[#040E1A] border border-[#3D4945]/80 focus:border-[#6BF0CC] focus:outline-none p-3.5 font-mono text-xs text-[#D3E4F8] leading-relaxed"
              />

              {pasteError && (
                <div
                  role="alert"
                  className="rounded-lg bg-[#4A1219]/85 border border-[#FFB4AB]/40 px-3.5 py-2.5 text-xs text-[#FFDAD6] flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 text-[#FFB4AB] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="flex flex-col gap-0.5">
                    <span className="font-semibold text-white">{pasteError.title}</span>
                    <span className="font-mono">{pasteError.detail}</span>
                  </div>
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-[#3D4945]/60 bg-[#071626] flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setPasteText(EXAMPLE_SCHEMA_TEXT)
                  setPasteError(null)
                }}
                className="px-3.5 py-2 rounded-lg text-sm font-medium text-[#A0CAFF] hover:text-white hover:bg-[#1B2C3A] transition-colors cursor-pointer"
              >
                Fill example JSON
              </button>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setPasteOpen(false)}
                  className="px-4 py-2 rounded-lg text-sm font-medium text-[#A5B7C8] hover:text-white hover:bg-[#1B2C3A] transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-[#6BF0CC] hover:bg-[#82F5D6] text-[#051B28] font-bold text-sm transition-colors cursor-pointer"
                >
                  Analyze JSON
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* File Guide Modal */}
      {guideOpen && (
        <div
          ref={modalRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="file-guide-title"
          className="fixed inset-0 z-50 bg-[#020A14]/80 backdrop-blur-md flex items-center justify-center p-3 md:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setGuideOpen(false)
          }}
        >
          <div className="w-full max-w-5xl max-h-[92vh] rounded-xl bg-[#0A1D31]/95 border border-[#8AB8F1]/25 shadow-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-3 border-b border-[#3D4945]/60 flex items-center justify-between gap-4 shrink-0">
              <h2 id="file-guide-title" className="font-display text-xl font-bold text-white">
                Supported files
              </h2>
              <button
                data-autofocus
                type="button"
                onClick={() => setGuideOpen(false)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-sm text-[#A5B7C8] hover:text-white hover:bg-[#1B2C3A] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
                <span>Close</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-3.5 flex flex-col gap-3">
              {/* Spec strip */}
              <section className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-0 sm:divide-x sm:divide-[#3D4945]/60 pb-2.5 border-b border-[#3D4945]/60">
                <div className="sm:pr-4 flex flex-col gap-0.5">
                  <span className="text-xs font-medium text-[#8EA2B6]">Accepted format</span>
                  <span className="font-mono text-xs sm:text-sm text-white">
                    .json (match_profile schema, UTF-8)
                  </span>
                </div>
                <div className="sm:px-4 flex flex-col gap-0.5">
                  <span className="text-xs font-medium text-[#8EA2B6]">File size limit</span>
                  <span className="font-mono text-xs sm:text-sm text-white">Up to 25 MB</span>
                </div>
                <div className="sm:pl-4 flex flex-col gap-0.5">
                  <span className="text-xs font-medium text-[#8EA2B6]">Processing</span>
                  <span className="font-mono text-xs sm:text-sm text-white">100% client-side · No login</span>
                </div>
              </section>

              {/* Raw GRID .jsonl parser bar */}
              <section className="flex items-start gap-2.5 pb-2.5 border-b border-[#3D4945]/50 text-xs sm:text-sm text-[#A5B7C8]">
                <Terminal className="w-4 h-4 text-[#8AB8F1] shrink-0 mt-0.5" aria-hidden="true" />
                <p>
                  <strong className="font-semibold text-white">Have raw GRID .jsonl logs?</strong>{' '}
                  Run the companion Python parser first:{' '}
                  <code className="inline-block bg-[#040E1A] border border-[#3D4945]/80 rounded px-2 py-0.5 font-mono text-xs text-[#6BF0CC] [overflow-wrap:anywhere]">
                    {PARSER_COMMAND}
                  </code>{' '}
                  to extract Operator holds, hero-drops, and sightlines.
                </p>
              </section>

              {/* 2-Column Schema & Code Preview */}
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                <div className="lg:col-span-6 flex flex-col justify-between gap-3">
                  <div className="flex flex-col gap-1.5">
                    <h3 className="text-sm sm:text-base font-bold text-white">Expected JSON schema</h3>
                    <p className="text-xs sm:text-sm text-[#9FB2C5]">
                      Map coordinates use <code className="font-mono text-white">0–100</code>{' '}
                      normalized bounds.
                    </p>
                    <dl className="divide-y divide-[#3D4945]/50 border-y border-[#3D4945]/50 text-xs sm:text-sm">
                      <div className="py-1.5 grid grid-cols-[96px_1fr] gap-2">
                        <dt className="font-mono text-[#6BF0CC]">meta</dt>
                        <dd className="text-[#9FB2C5]">
                          object · opponentTeam, matchLabel, isSynthetic, maps
                        </dd>
                      </div>
                      <div className="py-1.5 grid grid-cols-[96px_1fr] gap-2">
                        <dt className="font-mono text-[#6BF0CC]">snipers</dt>
                        <dd className="text-[#9FB2C5]">array · playerId, name, agent</dd>
                      </div>
                      <div className="py-1.5 grid grid-cols-[96px_1fr] gap-2">
                        <dt className="font-mono text-[#6BF0CC]">rounds</dt>
                        <dd className="text-[#9FB2C5]">
                          array · roundNumber, sniperId, map, side, phase, economy,
                          position/sightlineEnd (x, y), outcome, timeSec, heroDrop
                        </dd>
                      </div>
                      <div className="py-1.5 grid grid-cols-[96px_1fr] gap-2">
                        <dt className="font-mono text-[#6BF0CC]">counterPlan</dt>
                        <dd className="text-[#9FB2C5]">
                          object · keyed by [map]_[side]: highRiskAngles, utilityCounters, ecoPunish
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className="rounded-lg bg-[#071626] border border-[#3D4945]/70 px-3.5 py-2.5 flex flex-col gap-1">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-white">
                      Validation rules
                    </h4>
                    <ul className="text-xs text-[#9FB2C5] flex flex-col gap-0.5 list-disc pl-4">
                      <li>Valid UTF-8 JSON file, ≤ 25 MB</li>
                      <li>At least 1 Operator round record in rounds</li>
                      <li>All x and y coordinates within 0–100 bounds</li>
                    </ul>
                  </div>
                </div>

                <div className="lg:col-span-6 flex flex-col rounded-lg bg-[#040E1A] border border-[#3D4945]/70 overflow-hidden">
                  <div className="px-3.5 py-1.5 border-b border-[#3D4945]/60 flex items-center justify-between bg-[#071626] shrink-0">
                    <span className="font-mono text-xs text-[#9FB2C5]">Schema example (.json)</span>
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
                    tabIndex={0}
                    aria-label="Schema example"
                    className="max-h-[290px] overflow-y-auto p-3.5 font-mono text-xs text-[#C4D7EA] leading-relaxed"
                  >
                    {EXAMPLE_SCHEMA_TEXT}
                  </pre>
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
                onClick={handleTrySample}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-[#6BF0CC] hover:bg-[#82F5D6] text-[#051B28] text-sm font-bold transition-colors cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                <span>Try sample match</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
