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
  FolderOpen,
  History,
  Play,
  Terminal,
  Upload,
  UploadCloud,
  X,
} from 'lucide-react'
import {
  downloadSampleMatchJson,
  getSampleMatchPayload,
  importMatchFile,
  loadLastImportedMatch,
  parseAndValidateMatchText,
  saveLastImportedMatch,
} from '../data/dataAdapter'
import {
  createDepthParallaxCity,
  createSharedLightField,
  createStationaryGeodesicDome,
  createUnderwaterBackdropSystem,
  disposeSceneResources,
} from './pearlDepthScene'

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

export default function LandingPage({ onMatchLoaded, onFileSelected }) {
  const canvasRef = useRef(null)
  const fileInputRef = useRef(null)
  const dropdownRef = useRef(null)
  const schemaCodeRef = useRef(null)
  const copyTimerRef = useRef(null)
  const dragDepthRef = useRef(0)

  const [menuOpen, setMenuOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [feedback, setFeedback] = useState(null)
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

    const clock = new THREE.Clock()
    let rafId = 0

    const animate = () => {
      rafId = requestAnimationFrame(animate)

      const delta = Math.min(clock.getDelta(), 0.05)
      const elapsed = reducedMotion ? 4.25 : clock.elapsedTime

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

    animate()

    return () => {
      cancelAnimationFrame(rafId)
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

  const handleSelectedFile = useCallback(
    async (file) => {
      if (!file) return
      if (typeof onFileSelected === 'function') {
        setFeedback(null)
        onFileSelected(file)
        return
      }
      const result = await importMatchFile(file)
      if (!result.ok) {
        setFeedback({ title: result.title, detail: result.detail })
        return
      }
      completeImport(result.payload, true)
    },
    [completeImport, onFileSelected]
  )

  const handleTrySample = useCallback(() => {
    setMenuOpen(false)
    setGuideOpen(false)
    completeImport(getSampleMatchPayload(), false)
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
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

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
      e.preventDefault()
      dragDepthRef.current = 0
      setIsDragging(false)
      const file = e.dataTransfer?.files?.[0]
      if (file) handleSelectedFile(file)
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
  }, [handleSelectedFile])

  const lastImportSubtitle = useMemo(() => {
    if (!lastCachedMeta) return 'None cached yet'
    return lastCachedMeta.team
      ? `${lastCachedMeta.team} · ${lastCachedMeta.filename}`
      : lastCachedMeta.filename
  }, [lastCachedMeta])

  return (
    <div
      className="relative min-h-screen lg:h-screen flex text-[#D3E4F8] overflow-x-hidden lg:overflow-hidden"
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
      <div className="relative z-10 flex-1 flex flex-col min-w-0 min-h-screen pl-8">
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
              onClick={() => setGuideOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-md text-sm font-medium text-[#E2EEF9] hover:text-[#6BF0CC] hover:bg-[#072742]/60 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6BF0CC] cursor-pointer"
            >
              File guide
            </button>
          </nav>
        </header>

        {/* Left UI Overlay */}
        <main className="flex-1 flex items-center px-6 md:px-14">
          <div className="w-full grid grid-cols-1 lg:grid-cols-12 items-center">
            <section className="lg:col-span-5 flex flex-col items-start gap-6">
              <div className="flex flex-col gap-4">
                <h1 className="font-display text-[46px] sm:text-[60px] lg:text-[72px] font-black leading-[1.03] tracking-tight text-white drop-shadow-[0_4px_24px_rgba(2,16,34,0.78)]">
                  <span className="block lg:whitespace-nowrap">Find their</span>
                  <span className="block lg:whitespace-nowrap">
                    favorite angle<span className="text-[#64F0BA]">.</span>
                  </span>
                </h1>
                <p className="text-[17px] md:text-[19px] leading-[1.48] text-[#E0E7EF] max-w-md">
                  Explore Operator holds and opening duels from a single match file.
                </p>
              </div>

              {/* Action Cluster */}
              <div className="flex flex-col items-start gap-4 w-full max-w-sm">
                {/* Split CTA: mint import button with a cobalt dropdown segment */}
                <div ref={dropdownRef} className="relative inline-flex items-stretch shadow-[0_8px_28px_rgba(3,16,33,0.5)] rounded-md">
                  <button
                    type="button"
                    onClick={() => {
                      setFeedback(null)
                      setMenuOpen(false)
                      fileInputRef.current?.click()
                    }}
                    className="inline-flex items-center justify-center gap-2.5 px-6 py-3 min-h-[48px] rounded-l-md bg-[#6EF2C1] hover:bg-[#82F5D6] active:bg-[#54E1BC] text-[#051B28] font-bold text-[16px] tracking-[-0.01em] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#A6FFE6] cursor-pointer"
                  >
                    <Upload className="w-[18px] h-[18px] text-[#051B28] stroke-[2.4]" aria-hidden="true" />
                    <span>Import match</span>
                  </button>

                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    aria-label="More import options"
                    onClick={() => setMenuOpen((prev) => !prev)}
                    className="inline-flex items-center justify-center px-3.5 min-h-[48px] rounded-r-md bg-[#1550A6] hover:bg-[#1D61C4] text-white transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#A6FFE6] cursor-pointer"
                  >
                    <ChevronDown
                      className={`w-[18px] h-[18px] transition-transform duration-150 ${
                        menuOpen ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {menuOpen && (
                    <div
                      role="menu"
                      aria-label="Alternate import methods"
                      className="absolute left-0 top-full mt-2 w-72 rounded-xl bg-[#091E33]/95 backdrop-blur-md border border-[#8AB8F1]/25 shadow-2xl p-1.5 z-30 flex flex-col gap-1"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false)
                          fileInputRef.current?.click()
                        }}
                        className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left text-sm font-medium text-[#E7F2FF] hover:bg-[#133252] transition-colors cursor-pointer"
                      >
                        <FolderOpen className="w-4 h-4 text-[#6BF0CC] shrink-0" aria-hidden="true" />
                        <span>Select from device</span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false)
                          setPasteError(null)
                          setPasteOpen(true)
                        }}
                        className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left text-sm font-medium text-[#E7F2FF] hover:bg-[#133252] transition-colors cursor-pointer"
                      >
                        <FileCode2 className="w-4 h-4 text-[#8AB8F1] shrink-0" aria-hidden="true" />
                        <span>Paste JSON text</span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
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

                {/* Secondary Action: Try a sample */}
                <button
                  type="button"
                  onClick={handleTrySample}
                  className="inline-flex items-center gap-2 py-1.5 min-h-[40px] rounded text-[16px] font-bold text-white hover:text-[#64F0BA] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#64F0BA] cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                  <span>Try a sample</span>
                </button>

                {/* Compliance caption */}
                <p className="text-xs text-slate-400">
                  JSON up to 25 MB · Stays on this device
                </p>

                {/* Inline validation / error feedback */}
                {feedback && (
                  <div
                    role="alert"
                    className="w-full rounded-xl bg-[#4A1219]/85 backdrop-blur-md border border-[#FFB4AB]/40 px-4 py-3 flex items-start gap-3 text-[#FFDAD6]"
                  >
                    <AlertCircle
                      className="w-[18px] h-[18px] text-[#FFB4AB] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="flex flex-col gap-1 min-w-0 items-start">
                      <span className="text-sm font-semibold text-white">{feedback.title}</span>
                      <span className="font-mono text-xs text-[#FFDAD6]/90 leading-relaxed">
                        {feedback.detail}
                      </span>
                      <button
                        type="button"
                        onClick={() => setGuideOpen(true)}
                        className="mt-1 text-xs font-semibold text-[#FFB4AB] underline underline-offset-4 hover:text-white cursor-pointer"
                      >
                        Open File guide
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.jsonl,application/json"
                className="sr-only"
                aria-label="Select match JSON file"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) handleSelectedFile(file)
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
          className="fixed inset-0 z-40 bg-[#020D1F]/78 backdrop-blur-sm flex items-center justify-center p-8 pointer-events-none"
        >
          <div className="w-full max-w-md rounded-2xl border-2 border-dashed border-[#64F0BA] bg-[#020D1F]/95 p-10 flex flex-col items-center text-center gap-4 shadow-[0_0_50px_rgba(100,240,186,0.18)]">
            <UploadCloud className="w-11 h-11 text-[#64F0BA]" aria-hidden="true" />
            <p className="font-display text-2xl font-bold text-white">
              Drop match JSON to analyze
            </p>
            <p className="font-mono text-xs text-[#B4C6D8]">
              Up to 25 MB · Processed locally in your browser
            </p>
          </div>
        </div>
      )}

      {/* Paste JSON Modal */}
      {pasteOpen && (
        <div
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
                File guide
              </h2>
              <button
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
                  <code className="inline-block bg-[#040E1A] border border-[#3D4945]/80 rounded px-2 py-0.5 font-mono text-xs text-[#6BF0CC]">
                    python parser/parse_grid.py match.jsonl -o match_profile.json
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
                <span>Try a sample now</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
