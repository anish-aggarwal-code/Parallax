import {
  formatConfidenceLabel,
  formatConfidenceTooltip,
  getConfidenceTone,
} from '../utils/confidenceDisplay'

export default function ConfidenceTag({ confidence, label = '', className = '' }) {
  if (!confidence) return null
  const tone = getConfidenceTone(confidence)
  const tooltip = formatConfidenceTooltip(confidence)

  return (
    <span
      title={tooltip}
      className={`inline-flex items-center gap-1.5 text-[11px] leading-snug tabular-nums text-[#B6C6D8] cursor-help ${className}`}
    >
      <span
        aria-hidden="true"
        className="w-[7px] h-[7px] rounded-full shrink-0 box-border"
        style={
          tone.hollow ? { border: `1.5px solid ${tone.color}` } : { backgroundColor: tone.color }
        }
      />
      <span>{label || formatConfidenceLabel(confidence)}</span>
      <span className="sr-only"> ({tooltip})</span>
    </span>
  )
}
