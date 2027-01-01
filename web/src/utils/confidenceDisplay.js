/**
 * Shared wording for statistical confidence, used by the board, the scouting
 * breakdown and both Coach Brief exports so they can never disagree.
 */

import { getMatchCount, isScoutedTeamLoss, pluralize } from './matchAnalytics.js'
import {
  assessStatisticalConfidence,
  countSupportingMatches,
  wilsonInterval,
} from './statisticalConfidence.js'

export const METHODOLOGY_LEGEND =
  'Observed once = 1 event (investigate) · Emerging = 2+ events (<4 rounds or 1 match) · Established = 3+ of 4+ across 2+ matches.'

export const SINGLE_OBSERVATION_NOTE =
  'Single observation — flag for VOD check before over-indexing your gameplan.'

export function getDatasetMatchCount(matchData) {
  return matchData?.matchCount || getMatchCount(matchData)
}

/** Confidence for `count of total`; `rounds` are the ones counted in `count`. */
export function assessSample({ count, total, rounds = [], matchData = null, kind = 'pattern' }) {
  return assessStatisticalConfidence({
    count,
    total,
    matchCount: countSupportingMatches(rounds, getDatasetMatchCount(matchData)),
    kind,
  })
}

export function formatConfidenceLabel(confidence) {
  if (confidence?.tier === 'established') return 'Established'
  if (confidence?.tier === 'emerging') {
    return confidence.isSingleMatch ? 'Emerging · 1 match' : 'Emerging'
  }
  if (confidence?.tier === 'observed_once') return 'Observed once'
  return 'Insufficient data'
}

export function getConfidenceTone(confidence) {
  if (confidence?.tier === 'established') return { color: '#5EEAD4', hollow: false }
  if (confidence?.tier === 'emerging') {
    return { color: confidence.isLowSample ? '#FBBF24' : '#38BDF8', hollow: false }
  }
  if (confidence?.tier === 'observed_once') {
    return { color: 'rgba(245, 158, 11, 0.85)', hollow: true }
  }
  return { color: '#CBD5E1', hollow: true }
}

export function formatCi(ci95) {
  return ci95 ? `95% CI: ${ci95.lowerPct}%–${ci95.upperPct}%` : ''
}

function extractRatioPair(text) {
  const match = String(text || '').match(/(\d+)\s+of\s+(\d+)/i)
  return match ? { count: Number(match[1]), total: Number(match[2]) } : null
}

function cleanEvidenceText(evidenceLabel) {
  return String(evidenceLabel || '')
    .trim()
    .replace(/\s+won$/i, '')
    .trim()
}

function inferSampleUnit(evidenceLabel, total) {
  const clean = cleanEvidenceText(evidenceLabel).toLowerCase()
  if (clean.includes('hero-drop')) return pluralize(total, 'Hero-Drop')
  if (clean.includes('opening duel')) return pluralize(total, 'opening duel')
  if (clean.includes('sniper death')) return pluralize(total, 'sniper death')
  if (clean.includes('sniper hold')) return pluralize(total, 'sniper hold')
  if (clean.includes('non-full-buy round')) return pluralize(total, 'non-Full-Buy round')
  if (clean.includes('escaped duel') || clean.includes('exit')) return pluralize(total, 'duel exit')
  if (clean.includes('round') || /\brds?\b/.test(clean)) return pluralize(total, 'round')
  return pluralize(total, 'round')
}

export function buildConfidenceTooltipDetails(confidence, { evidenceLabel = '', sample = null } = {}) {
  if (!confidence) return null

  const shortPair = extractRatioPair(confidence.shortLabel)
  const guidancePair = extractRatioPair(confidence.guidance)
  const cleanedEvidence = cleanEvidenceText(evidenceLabel)
  const evidencePair = extractRatioPair(cleanedEvidence)

  const count = Number.isFinite(sample?.count)
    ? sample.count
    : shortPair?.count ?? guidancePair?.count ?? evidencePair?.count ?? 0
  const total = Number.isFinite(sample?.total) && sample.total > 0
    ? sample.total
    : shortPair?.total ?? guidancePair?.total ?? evidencePair?.total ?? 0

  let ci95 = confidence.ci95 || null
  if (!ci95 && total > 0) {
    const interval = wilsonInterval(count, total)
    ci95 = {
      lowerPct: Math.round(interval.lower * 100),
      upperPct: Math.round(interval.upper * 100),
    }
  }

  const ciText = ci95 && total > 0
    ? `95% Wilson CI: ${ci95.lowerPct}%–${ci95.upperPct}%`
    : '95% Wilson CI: — (0 trials)'

  let sampleValue = ''
  if (
    evidencePair &&
    total > 0 &&
    evidencePair.count === count &&
    evidencePair.total === total &&
    cleanedEvidence
  ) {
    sampleValue = cleanedEvidence
  } else if (total > 0) {
    sampleValue = `${count} of ${total} ${inferSampleUnit(cleanedEvidence, total)}`
  } else if (cleanedEvidence) {
    sampleValue = cleanedEvidence
  } else {
    sampleValue = '0 rounds'
  }
  const sampleText = `Sample: ${sampleValue}`

  const matchSpanMatch = String(confidence.shortLabel || confidence.guidance || '').match(
    /(\d+)\s+match(?:es)?/i,
  )
  const matchCount = Number.isFinite(sample?.matchCount) && sample.matchCount > 0
    ? sample.matchCount
    : matchSpanMatch
      ? Number(matchSpanMatch[1])
      : 1

  let tierExplanation = ''
  if (confidence.tier === 'established') {
    tierExplanation = matchCount >= 2
      ? `Multi-match recurring tendency (${matchCount} matches)`
      : 'Multi-match recurring tendency'
  } else if (confidence.tier === 'emerging') {
    if (confidence.isSingleMatch) {
      tierExplanation = 'Observed within 1 match — confirm across series'
    } else if (confidence.isLowSample) {
      tierExplanation = 'Limited sample size — verify in VOD'
    } else {
      tierExplanation = 'Emerging tendency — monitor over more rounds'
    }
  } else if (confidence.tier === 'observed_once') {
    tierExplanation = 'Single-round sample — verify in VOD'
  } else {
    tierExplanation = 'Insufficient supporting rounds in this sample'
  }

  return {
    ciText,
    sampleText,
    tierExplanation,
    ci95,
    count,
    total,
    matchCount,
    srText: `${ciText} · ${sampleText} · ${tierExplanation}`,
  }
}

export function formatConfidenceTooltip(confidence) {
  if (!confidence) return ''
  const sample = String(confidence.shortLabel || '').match(/\d+ of \d+/)?.[0]
  let guidance = String(confidence.guidance || '').replace(/\.$/, '')
  if (confidence.tier === 'observed_once' && sample) {
    guidance = guidance.replace(/^Observed once —/, `Observed once (${sample}) —`)
  }
  return [guidance, formatCi(confidence.ci95)].filter(Boolean).join(' · ')
}

/** Markdown table cell / bullet suffix: tier plus interval. */
export function formatConfidenceCell(confidence) {
  if (!confidence) return '—'
  return [formatConfidenceLabel(confidence), formatCi(confidence.ci95)].filter(Boolean).join(' · ')
}

/** Calibrated line under a Hero-Drop counter-play call. */
export function formatCounterPlayConfidenceLine(assessment) {
  const tier = assessment?.confidenceTier
  if (!tier) return ''
  const { count, total, matchCount } = assessment.confidenceSample
  if (tier === 'established') {
    return 'Established tendency · weak anchor repeated across matches'
  }
  if (tier === 'emerging') {
    return `Emerging tendency (${count} of ${total} · ${matchCount} ${
      matchCount === 1 ? 'match' : 'matches'
    }) · verify in VOD`
  }
  if (tier === 'observed_once') {
    return `Observed once (${count} of ${total}) · investigate further in VOD`
  }
  return assessment.confidenceGuidance
}

/**
 * Confidence behind each KPI denominator. Avg Kills is not a proportion, so its
 * interval describes how many rounds produced a kill (round-level data only).
 */
export function getKpiConfidence(kpis, rounds = [], matchData = null) {
  const list = Array.isArray(rounds) ? rounds : []
  const outcomeOf = (round) => String(round?.outcome || '').trim().toLowerCase()
  const rate = (count, total, supporting) =>
    total > 0 ? assessSample({ count, total, rounds: supporting, matchData, kind: 'rate' }) : null
  const killRounds = list.filter((round) => round?.killsInRound > 0)

  return {
    buyRate: rate(kpis?.opBuyRounds, kpis?.totalSideRounds, list),
    duelWin: rate(
      kpis?.duelWins,
      kpis?.duelsFought,
      list.filter((round) => outcomeOf(round) === 'kill'),
    ),
    avgKills: rate(killRounds.length, list.length, killRounds),
    opDeathLoss: rate(
      kpis?.opDeathLosses,
      kpis?.opDeaths,
      list.filter(
        (round) => ['death', 'trade'].includes(outcomeOf(round)) && isScoutedTeamLoss(round),
      ),
    ),
  }
}
