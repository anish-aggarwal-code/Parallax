/**
 * Shared wording for statistical confidence, used by the board, the scouting
 * breakdown and both Coach Brief exports so they can never disagree.
 */

import { getMatchCount, isScoutedTeamLoss } from './matchAnalytics.js'
import {
  assessStatisticalConfidence,
  countSupportingMatches,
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
