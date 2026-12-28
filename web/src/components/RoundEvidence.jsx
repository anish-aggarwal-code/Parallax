import { Fragment } from 'react'
import { SMALL_SAMPLE_SIZE, getRoundKey } from '../utils/matchAnalytics'

const MARK_TONES = {
  good: 'text-[#6BF0CC]',
  bad: 'text-[#FF9B9B]',
  muted: 'text-[#9FB2C5]',
}

export function SampleSize({ total, className = '', children }) {
  const isSmall = total < SMALL_SAMPLE_SIZE
  return (
    <span
      title={isSmall ? `Small sample (under ${SMALL_SAMPLE_SIZE})` : undefined}
      className={`text-[11px] leading-snug tabular-nums ${
        isSmall ? 'text-amber-300/90' : 'text-[#8EA4BE]'
      } ${className}`}
    >
      {children}
      {isSmall && <span className="sr-only"> (small sample)</span>}
    </span>
  )
}

export default function RoundPills({
  rounds,
  activeKey = null,
  onInspect,
  context = '',
  getMark,
  variant = 'quiet', // 'quiet' (borderless dot-separated links) | 'replay' (unboxed underlined tabs)
  className = '',
}) {
  if (!rounds || rounds.length === 0) return null

  const isReplay = variant === 'replay'

  if (isReplay) {
    return (
      <span className={`inline-flex flex-wrap items-center gap-1 ${className}`}>
        {rounds.map((round) => {
          const key = getRoundKey(round)
          const isActive = key === activeKey
          const mark = getMark?.(round)
          const isShared = rounds.some(
            (other) => other !== round && other.roundNumber === round.roundNumber,
          )
          const label = [
            `Inspect Round ${round.roundNumber}`,
            context,
            isShared ? `(player ${round.sniperId})` : '',
            mark?.spoken ? `(${mark.spoken})` : '',
          ]
            .filter(Boolean)
            .join(' ')

          return (
            <button
              key={key}
              type="button"
              onClick={() => onInspect(round)}
              aria-label={label}
              aria-current={isActive ? 'true' : undefined}
              className={`relative inline-flex items-center gap-1 bg-transparent border-0 px-2 py-1 text-xs tabular-nums transition-colors cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5EEAD4] ${
                isActive
                  ? 'text-white font-semibold'
                  : 'text-slate-400 hover:text-slate-100 font-medium'
              }`}
            >
              <span>R{round.roundNumber}</span>
              {mark && (
                <span aria-hidden="true" className={MARK_TONES[mark.tone]}>
                  {mark.text}
                </span>
              )}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 left-1 right-1 h-[2px] bg-[#5EEAD4] rounded-full"
                />
              )}
            </button>
          )
        })}
      </span>
    )
  }

  return (
    <span className={`inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 ${className}`}>
      {rounds.map((round, index) => {
        const key = getRoundKey(round)
        const isActive = key === activeKey
        const mark = getMark?.(round)
        const isShared = rounds.some(
          (other) => other !== round && other.roundNumber === round.roundNumber,
        )
        const label = [
          `Inspect Round ${round.roundNumber}`,
          context,
          isShared ? `(player ${round.sniperId})` : '',
          mark?.spoken ? `(${mark.spoken})` : '',
        ]
          .filter(Boolean)
          .join(' ')

        return (
          <Fragment key={key}>
            {index > 0 && (
              <span aria-hidden="true" className="text-slate-600 text-xs select-none">
                ·
              </span>
            )}
            <button
              type="button"
              onClick={() => onInspect(round)}
              aria-label={label}
              aria-current={isActive ? 'true' : undefined}
              className={`inline-flex items-center gap-1 bg-transparent border-0 px-1 py-1 text-xs leading-none tabular-nums transition-colors cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5EEAD4] ${
                isActive
                  ? 'text-[#5EEAD4] font-semibold underline underline-offset-4 decoration-[#5EEAD4]/80 decoration-[1.5px]'
                  : 'text-slate-400 hover:text-white font-medium'
              }`}
            >
              <span>R{round.roundNumber}</span>
              {mark && (
                <span aria-hidden="true" className={MARK_TONES[mark.tone]}>
                  {mark.text}
                </span>
              )}
            </button>
          </Fragment>
        )
      })}
    </span>
  )
}
