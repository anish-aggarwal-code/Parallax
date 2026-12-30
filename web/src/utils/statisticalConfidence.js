/**
 * Statistical Confidence Engine — JS twin of `parser/statistical_confidence.py`.
 * Thresholds, labels, scores and rounding must stay identical across both.
 */

const WATCHLIST_TIERS = new Set(['observed_once', 'insufficient'])

export function wilsonInterval(k, n, z = 1.96) {
  if (n <= 0) return { lower: 0, upper: 0 }

  const trials = Math.trunc(n)
  const successes = Math.min(Math.max(Math.trunc(k), 0), trials)
  const zSquared = z ** 2
  const proportion = successes / trials
  const denominator = 1 + zSquared / trials
  const center = (proportion + zSquared / (2 * trials)) / denominator
  const margin =
    (z * Math.sqrt((proportion * (1 - proportion)) / trials + zSquared / (4 * trials * trials))) /
    denominator

  return {
    lower: Math.min(1, Math.max(0, center - margin)),
    upper: Math.min(1, Math.max(0, center + margin)),
  }
}

export function assessStatisticalConfidence({ count, total, matchCount = 1, kind = 'pattern' }) {
  const interval = wilsonInterval(count, total)
  const ci95 = {
    lowerPct: Math.round(interval.lower * 100),
    upperPct: Math.round(interval.upper * 100),
  }
  const isSingleMatch = matchCount < 2
  const build = (tier, label, guidance, shortLabel, score, isLowSample) => ({
    tier,
    label,
    guidance,
    shortLabel,
    score,
    ci95,
    isLowSample,
    isSingleMatch,
  })

  if (total <= 0 || count <= 0) {
    return build(
      'insufficient',
      'Insufficient data',
      `Not observed in this sample (${count} of ${total}).`,
      `Insufficient · ${count} of ${total}`,
      0,
      true,
    )
  }

  if (count === 1) {
    return build(
      'observed_once',
      'Observed once',
      'Observed once — investigate further in VOD before building a gameplan around it.',
      `Observed once · ${count} of ${total}`,
      22,
      true,
    )
  }

  const proportion = count / total
  const isEstablished =
    count >= 3 &&
    total >= 4 &&
    !isSingleMatch &&
    (kind !== 'rate' || proportion >= 0.55 || interval.lower >= 0.35)

  if (isEstablished) {
    return build(
      'established',
      'Established tendency',
      `Repeated across ${count} of ${total} rounds spanning ${matchCount} matches.`,
      `Established · ${count} of ${total} (${matchCount} matches)`,
      total >= 8 ? 95 : 90,
      false,
    )
  }

  let guidance = `Emerging tendency — mixed conversion (${count} of ${total}); monitor with caution.`
  if (total < 4) {
    guidance = `Limited supporting evidence (${count} of ${total}) — flag as a contingency, verify in VOD.`
  } else if (isSingleMatch) {
    guidance = `Repeated within 1 match (${count} of ${total}) — verify across additional matches before treating as a team habit.`
  }

  return build(
    'emerging',
    'Emerging tendency',
    guidance,
    `Emerging · ${count} of ${total} (${matchCount} ${matchCount === 1 ? 'match' : 'matches'})`,
    total < 4 ? 50 : 68,
    total < 4,
  )
}

/** Flat fields shared by takeaways and counter-play records. */
export function toConfidenceFields(confidence) {
  return {
    confidence,
    confidenceTier: confidence.tier,
    confidenceLabel: confidence.label,
    confidenceGuidance: confidence.guidance,
    ci95: confidence.ci95,
    isWatchlist: WATCHLIST_TIERS.has(confidence.tier),
  }
}

/**
 * Distinct matches behind the supporting rounds, so a pattern from one match of a
 * series is never described as repeated across matches.
 */
export function countSupportingMatches(rounds, fallback = 1) {
  if (rounds.length === 0 || !rounds.every((round) => round?.matchId)) return fallback
  return new Set(rounds.map((round) => round.matchId)).size
}

export function frameHeroDrop(confidence, count, total, matchCount = 1) {
  if (confidence.tier === 'established') {
    return 'Established Hero-Drop vulnerability — repeated across matches.'
  }
  if (confidence.tier === 'emerging') {
    const scope = matchCount < 2 ? 'single match' : `${matchCount} matches`
    return `Emerging Hero-Drop pattern (${count} of ${total} · ${scope}) — worth preparing an exploit call.`
  }
  if (confidence.tier === 'observed_once') {
    return `Potential weak-site punish — observed once (${count} of ${total}); verify in VOD before committing the call.`
  }
  return confidence.guidance
}

export function frameSelfHeroDrop(confidence, count, total, matchCount = 1, area = 'the anchor') {
  if (confidence.tier === 'established') {
    return `Established anchor exposure — repeated across ${count} of ${total} Hero-Drop rounds spanning ${matchCount} matches.`
  }
  if (confidence.tier === 'emerging') {
    return `Emerging anchor exposure (${count} of ${total}) — vary handoff positioning and anchor assignments.`
  }
  if (confidence.tier === 'observed_once') {
    return `Observed once — investigate further in VOD: ${area} anchor exposure on Hero-Drop rounds (${count} of ${total}).`
  }
  return confidence.guidance
}
