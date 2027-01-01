import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Info } from 'lucide-react'
import {
  buildConfidenceTooltipDetails,
  formatConfidenceLabel,
  getConfidenceTone,
} from '../utils/confidenceDisplay'

const VIEWPORT_MARGIN = 10
const TOOLTIP_GAP = 8

function computeViewportSafePosition(triggerRect, tooltipRect) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800
  const width = tooltipRect?.width || 248
  const height = tooltipRect?.height || 86

  const centeredLeft = triggerRect.left + triggerRect.width / 2 - width / 2
  const maxLeft = Math.max(VIEWPORT_MARGIN, vw - width - VIEWPORT_MARGIN)
  const left = Math.max(VIEWPORT_MARGIN, Math.min(centeredLeft, maxLeft))

  const spaceAbove = triggerRect.top - VIEWPORT_MARGIN
  const spaceBelow = vh - triggerRect.bottom - VIEWPORT_MARGIN
  const placeBelow = spaceAbove < height + TOOLTIP_GAP && spaceBelow >= spaceAbove

  const rawTop = placeBelow
    ? triggerRect.bottom + TOOLTIP_GAP
    : triggerRect.top - height - TOOLTIP_GAP
  const maxTop = Math.max(VIEWPORT_MARGIN, vh - height - VIEWPORT_MARGIN)
  const top = Math.max(VIEWPORT_MARGIN, Math.min(rawTop, maxTop))

  return { top, left }
}

export default function ConfidenceTag({
  confidence,
  evidenceLabel = '',
  sample = null,
  label = '',
  className = '',
}) {
  const [isHovered, setIsHovered] = useState(false)
  const [isFocused, setIsFocused] = useState(false)
  const [isPinned, setIsPinned] = useState(false)
  const [isDismissed, setIsDismissed] = useState(false)
  const [position, setPosition] = useState({ top: -9999, left: -9999 })
  const triggerRef = useRef(null)
  const tooltipRef = useRef(null)
  const tooltipId = useId()

  const isOpen = Boolean(confidence && !isDismissed && (isHovered || isFocused || isPinned))

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current
    if (!triggerEl || typeof window === 'undefined') return
    const triggerRect = triggerEl.getBoundingClientRect()
    if (triggerRect.bottom < 0 || triggerRect.top > window.innerHeight) {
      setIsHovered(false)
      setIsFocused(false)
      setIsPinned(false)
      setIsDismissed(false)
      return
    }
    const tooltipRect = tooltipRef.current?.getBoundingClientRect() || null
    setPosition(computeViewportSafePosition(triggerRect, tooltipRect))
  }, [])

  useLayoutEffect(() => {
    if (!isOpen) return undefined
    updatePosition()
    const frameId = typeof window !== 'undefined'
      ? window.requestAnimationFrame(updatePosition)
      : null
    window.addEventListener('scroll', updatePosition, true)
    window.addEventListener('resize', updatePosition)
    return () => {
      if (frameId !== null) window.cancelAnimationFrame(frameId)
      window.removeEventListener('scroll', updatePosition, true)
      window.removeEventListener('resize', updatePosition)
    }
  }, [isOpen, updatePosition])

  useEffect(() => {
    if (!isOpen) return undefined
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setIsDismissed(true)
        setIsHovered(false)
        setIsPinned(false)
      }
    }
    const handlePointerDown = (event) => {
      if (triggerRef.current && !triggerRef.current.contains(event.target)) {
        setIsPinned(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('pointerdown', handlePointerDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('pointerdown', handlePointerDown)
    }
  }, [isOpen])

  if (!confidence) return null
  const tone = getConfidenceTone(confidence)
  const details = buildConfidenceTooltipDetails(confidence, { evidenceLabel, sample })
  const displayLabel = label || formatConfidenceLabel(confidence)

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-describedby={isOpen ? tooltipId : undefined}
        onMouseEnter={() => {
          setIsDismissed(false)
          setIsHovered(true)
        }}
        onMouseLeave={() => {
          setIsHovered(false)
          setIsDismissed(false)
        }}
        onFocus={() => {
          setIsDismissed(false)
          setIsFocused(true)
        }}
        onBlur={() => {
          setIsFocused(false)
          setIsPinned(false)
          setIsDismissed(false)
        }}
        onClick={() => {
          setIsDismissed(false)
          setIsPinned((prev) => !prev)
        }}
        className={`group/conf inline-flex items-center gap-1.5 bg-transparent border-0 p-0 text-[11px] leading-snug tabular-nums text-[#B6C6D8] hover:text-white focus-visible:text-white cursor-help rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5EEAD4] transition-colors ${className}`}
      >
        <span
          aria-hidden="true"
          className="w-[7px] h-[7px] rounded-full shrink-0 box-border"
          style={
            tone.hollow ? { border: `1.5px solid ${tone.color}` } : { backgroundColor: tone.color }
          }
        />
        <span className="underline decoration-dashed underline-offset-[3px] decoration-slate-500/70 group-hover/conf:decoration-slate-300 group-focus-visible/conf:decoration-[#5EEAD4]">
          {displayLabel}
        </span>
        <Info
          className="w-3 h-3 text-[#7D93AC] group-hover/conf:text-[#CBD5E1] group-focus-visible/conf:text-[#5EEAD4] transition-colors shrink-0"
          aria-hidden="true"
        />
        {details && <span className="sr-only"> ({details.srText})</span>}
      </button>

      {isOpen &&
        details &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={tooltipRef}
            id={tooltipId}
            role="tooltip"
            style={{ top: `${position.top}px`, left: `${position.left}px` }}
            className="pointer-events-none fixed z-[80] w-max max-w-[272px] rounded-lg bg-[#0B1220] border border-slate-700/90 px-3 py-2 shadow-xl text-left tabular-nums"
          >
            <div className="text-[11.5px] font-semibold text-slate-100 leading-snug">
              {details.ciText}
            </div>
            <div className="text-[11px] font-medium text-slate-300 leading-snug mt-0.5">
              {details.sampleText}
            </div>
            <div className="text-[11px] text-slate-400 leading-snug mt-1 pt-1 border-t border-slate-800">
              {details.tierExplanation}
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}
