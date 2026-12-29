import {
  CANONICAL_ECONOMY_TIERS,
  getCounterTeamAgents,
  inferEconomyTier,
  normalizeMatchProfile,
  normalizeSniperWeapon,
  resolveRoundPositionProvenance,
  resolveRoundTimingAndPhase,
} from '../data/dataAdapter.js'
import { buildRoundAngleClassification } from './angleClassifier.js'

const DUEL_OUTCOMES = new Set(['kill', 'death', 'trade'])
const OP_DEATH_OUTCOMES = new Set(['death', 'trade'])
const OPENING_PHASES = new Set(['opening', 'early'])

function norm(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function cleanOpponentBaseName(name) {
  if (typeof name !== 'string') return ''
  return name.replace(/\s*\(\d+\)\s*$/, '').trim()
}

export function areSameScoutedTeam(teamA, teamB) {
  const a = norm(cleanOpponentBaseName(teamA))
  const b = norm(cleanOpponentBaseName(teamB))
  return Boolean(a && b && a === b)
}

function fnv1aHex(input) {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function computeMatchFingerprint(data, fallbackName = '') {
  if (typeof data?.meta?.matchId === 'string' && data.meta.matchId.trim()) {
    return `id:${data.meta.matchId.trim()}`
  }

  const maps = Array.isArray(data?.meta?.maps) ? data.meta.maps.join(',') : ''
  const team = norm(cleanOpponentBaseName(data?.meta?.opponentTeam || ''))
  const label = norm(data?.meta?.matchLabel || '')
  const rounds = Array.isArray(data?.rounds) ? data.rounds : []
  const roundSig = rounds
    .slice()
    .sort(
      (a, b) =>
        String(a?.map || '').localeCompare(String(b?.map || '')) ||
        String(a?.side || '').localeCompare(String(b?.side || '')) ||
        (a?.roundNumber || 0) - (b?.roundNumber || 0) ||
        String(a?.sniperId || '').localeCompare(String(b?.sniperId || '')),
    )
    .map((r) =>
      [
        norm(r?.map),
        norm(r?.side),
        r?.roundNumber ?? '',
        norm(r?.sniperId),
        norm(r?.outcome),
        r?.timeSec ?? '',
        r?.position?.x ?? '',
        r?.position?.y ?? '',
      ].join(':'),
    )
    .join('|')

  const rawKey = `${team}||${maps}||${label}||${roundSig}`
  return `fp:${fnv1aHex(rawKey)}:${rounds.length}:${fnv1aHex(fallbackName + rawKey.length)}`
}

function stripJsonExt(filename = '') {
  return String(filename || '')
    .replace(/\.json$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim()
}

function buildShortMatchLabel(matchData, filename, index, totalCount) {
  if (totalCount <= 1) {
    return (
      (typeof matchData?.meta?.matchLabel === 'string' && matchData.meta.matchLabel.trim()) ||
      cleanOpponentBaseName(matchData?.meta?.opponentTeam) ||
      'Match 1'
    )
  }
  const maps = Array.isArray(matchData?.meta?.maps) ? matchData.meta.maps : []
  if (maps.length === 1 && maps[0]) {
    return `Map ${index + 1} · ${maps[0]}`
  }
  const cleanName = stripJsonExt(filename)
  if (cleanName && cleanName.length <= 28) {
    return `Match ${index + 1} (${cleanName})`
  }
  return `Match ${index + 1}`
}

function unwrapMatchItem(item) {
  if (!item) return []
  const data = item?.data && isPlainObject(item.data) ? item.data : item
  if (!isPlainObject(data)) return []

  const snapshots = Array.isArray(data?.meta?.matches) ? data.meta.matches : null
  const rounds = Array.isArray(data?.rounds) ? data.rounds : []

  if (snapshots && snapshots.length > 1 && rounds.every((r) => typeof r?.matchId === 'string' && r.matchId)) {
    return snapshots.map((snap) => {
      const subRounds = rounds.filter((r) => r.matchId === snap.matchId)
      const subSnipers = Array.isArray(data.snipers)
        ? data.snipers.filter((s) => subRounds.some((r) => r.sniperId === s.playerId))
        : []
      const subData = {
        meta: {
          opponentTeam: snap.opponentTeam || data.meta?.opponentTeam,
          matchLabel: snap.rawMatchLabel || snap.matchLabel || data.meta?.matchLabel,
          isSynthetic: Boolean(snap.isSynthetic),
          maps: Array.isArray(snap.maps) ? snap.maps : [],
          ...(snap.mapRoundTotals ? { mapRoundTotals: snap.mapRoundTotals } : {}),
          ...(snap.roundsByEconomyTier ? { roundsByEconomyTier: snap.roundsByEconomyTier } : {}),
          matchId: snap.matchId,
        },
        snipers: subSnipers.length > 0 ? subSnipers : data.snipers || [],
        rounds: subRounds,
        counterPlan: data.counterPlan || {},
      }
      return {
        filename: snap.filename || item.filename || 'Imported Match.json',
        isSample: Boolean(snap.isSynthetic),
        importedAt: item.importedAt || new Date().toISOString(),
        data: subData,
      }
    })
  }

  return [
    {
      filename: item.filename || 'Imported Match.json',
      isSample: Boolean(item.isSample ?? data.meta?.isSynthetic),
      importedAt: item.importedAt || new Date().toISOString(),
      data,
    },
  ]
}

function mergeRoundTotals(matches) {
  const totals = {}
  let hasTotals = false
  for (const entry of matches) {
    const mapTotals = entry.data?.meta?.mapRoundTotals
    if (!isPlainObject(mapTotals)) continue
    hasTotals = true
    for (const [mapName, sideObj] of Object.entries(mapTotals)) {
      if (!isPlainObject(sideObj)) continue
      if (!totals[mapName]) totals[mapName] = { attack: 0, defense: 0 }
      const atk = Number(sideObj.attack)
      const def = Number(sideObj.defense)
      if (Number.isFinite(atk) && atk > 0) totals[mapName].attack += Math.trunc(atk)
      if (Number.isFinite(def) && def > 0) totals[mapName].defense += Math.trunc(def)
    }
  }
  return hasTotals ? totals : undefined
}

function mergeEconomyTierTotals(matches) {
  const tiers = {}
  let hasTiers = false
  for (const entry of matches) {
    const raw = entry.data?.meta?.roundsByEconomyTier
    if (!isPlainObject(raw)) continue
    hasTiers = true
    for (const [mapName, sideObj] of Object.entries(raw)) {
      if (!isPlainObject(sideObj)) continue
      if (!tiers[mapName]) {
        tiers[mapName] = {
          attack: { eco: 0, force: 0, bonus: 0, full_buy: 0 },
          defense: { eco: 0, force: 0, bonus: 0, full_buy: 0 },
        }
      }
      for (const sideKey of ['attack', 'defense']) {
        const srcSide = sideObj[sideKey]
        if (!isPlainObject(srcSide)) continue
        for (const tier of CANONICAL_ECONOMY_TIERS) {
          const val = Number(srcSide[tier])
          if (Number.isFinite(val) && val > 0) {
            tiers[mapName][sideKey][tier] += Math.trunc(val)
          }
        }
      }
    }
  }
  return hasTiers ? tiers : undefined
}

function mergeCounterPlans(matches) {
  const merged = {}
  for (const entry of matches) {
    const plan = entry.data?.counterPlan
    if (!isPlainObject(plan)) continue
    for (const [key, val] of Object.entries(plan)) {
      if (!merged[key]) {
        merged[key] = structuredClone(val)
      } else if (isPlainObject(merged[key]) && isPlainObject(val)) {
        for (const section of ['highRiskAngles', 'utilityCounters', 'ecoPunish']) {
          const existingList = Array.isArray(merged[key][section]) ? merged[key][section] : []
          const nextList = Array.isArray(val[section]) ? val[section] : []
          const combined = [...existingList]
          nextList.forEach((item) => {
            const sig = JSON.stringify(item)
            if (!combined.some((prev) => JSON.stringify(prev) === sig)) {
              combined.push(structuredClone(item))
            }
          })
          if (combined.length > 0) merged[key][section] = combined
        }
      }
    }
  }
  return merged
}

/**
 * Pure aggregator that merges 1 or more parsed GRID/sample match payloads into a single
 * normalized series match_profile object while preserving identical behavior for 1 file.
 */
export function aggregateSeriesMatches(items = []) {
  const flattened = items.flatMap(unwrapMatchItem)
  const uniqueEntries = []
  const seenFingerprints = new Set()
  let deduplicatedCount = 0

  for (const item of flattened) {
    const normalizedSingle = normalizeMatchProfile(item.data)
    const fp = computeMatchFingerprint(normalizedSingle, item.filename)
    if (seenFingerprints.has(fp)) {
      deduplicatedCount += 1
      continue
    }
    seenFingerprints.add(fp)
    uniqueEntries.push({
      ...item,
      matchId: fp,
      data: normalizedSingle,
    })
  }

  if (uniqueEntries.length === 0) {
    return { payload: null, matchCount: 0, deduplicatedCount }
  }

  // Single match path: 100% identical meta behavior + safe round match tagging
  if (uniqueEntries.length === 1) {
    const only = uniqueEntries[0]
    const onlyLabel = buildShortMatchLabel(only.data, only.filename, 0, 1)
    const taggedData = {
      ...only.data,
      meta: {
        ...only.data.meta,
        matchCount: 1,
        matches: [
          {
            matchId: only.matchId,
            matchLabel: onlyLabel,
            rawMatchLabel: only.data.meta?.matchLabel || onlyLabel,
            filename: only.filename,
            opponentTeam: only.data.meta?.opponentTeam || 'Unknown Opponent',
            maps: [...(only.data.meta?.maps || [])],
            isSynthetic: Boolean(only.data.meta?.isSynthetic),
            ...(only.data.meta?.mapRoundTotals ? { mapRoundTotals: only.data.meta.mapRoundTotals } : {}),
            ...(only.data.meta?.roundsByEconomyTier
              ? { roundsByEconomyTier: only.data.meta.roundsByEconomyTier }
              : {}),
          },
        ],
      },
      rounds: (only.data.rounds || []).map((round) => ({
        ...round,
        matchId: round.matchId || only.matchId,
        matchLabel: round.matchLabel || onlyLabel,
      })),
    }

    return {
      payload: {
        filename: only.filename,
        isSample: Boolean(taggedData.meta?.isSynthetic),
        importedAt: only.importedAt || new Date().toISOString(),
        data: taggedData,
      },
      matchCount: 1,
      deduplicatedCount,
    }
  }

  // Multi-match series aggregation
  const mergedMaps = []
  const seenMaps = new Set()
  const canonicalSnipers = new Map() // canonicalId -> profile
  const nameToCanonicalId = new Map() // normalizedName|agent -> canonicalId
  const matchSnapshots = []
  const mergedRounds = []

  uniqueEntries.forEach((entry, matchIdx) => {
    const d = entry.data
    const shortLabel = buildShortMatchLabel(d, entry.filename, matchIdx, uniqueEntries.length)

    for (const m of d.meta?.maps || []) {
      const mClean = typeof m === 'string' ? m.trim() : ''
      if (mClean && !seenMaps.has(norm(mClean))) {
        seenMaps.add(norm(mClean))
        mergedMaps.push(mClean)
      }
    }

    const localSniperIdMap = new Map()
    for (const sniper of d.snipers || []) {
      if (!sniper || typeof sniper !== 'object') continue
      const origId = String(sniper.playerId || sniper.name || `p_${matchIdx}`)
      const nameKey = `${norm(sniper.name)}|${norm(sniper.agent)}`
      const existingById = canonicalSnipers.get(origId)

      let targetId = origId
      if (existingById) {
        if (norm(existingById.name) === norm(sniper.name)) {
          targetId = origId
        } else if (nameToCanonicalId.has(nameKey)) {
          targetId = nameToCanonicalId.get(nameKey)
        } else {
          targetId = `${origId}_m${matchIdx + 1}`
        }
      } else if (nameToCanonicalId.has(nameKey)) {
        targetId = nameToCanonicalId.get(nameKey)
      }

      localSniperIdMap.set(origId, targetId)
      if (!nameToCanonicalId.has(nameKey)) {
        nameToCanonicalId.set(nameKey, targetId)
      }
      if (!canonicalSnipers.has(targetId)) {
        canonicalSnipers.set(targetId, {
          playerId: targetId,
          name: sniper.name || origId,
          agent: sniper.agent || 'Jett',
          opRounds: 0,
          buyRatePct: 0,
          openingWinPct: 0,
          avgKillsPerOpRound: 0,
          opDeathRoundLossPct: 0,
        })
      }
    }

    for (const round of d.rounds || []) {
      const origSniperId = String(round?.sniperId || '')
      const resolvedSniperId = localSniperIdMap.get(origSniperId) || origSniperId
      const sniperWeapon = normalizeSniperWeapon(round?.sniperWeapon, 'operator')
      const economyTier = inferEconomyTier({ ...round, sniperWeapon })
      const { spikePlanted, plantTimeSec, timingWindow, phase } =
        resolveRoundTimingAndPhase(round)
      const {
        contactPos,
        setupPos,
        positionBasis,
        positionEventType,
        holdDurationMeasured,
      } = resolveRoundPositionProvenance(round)
      if (round?.map && !seenMaps.has(norm(round.map))) {
        seenMaps.add(norm(round.map))
        mergedMaps.push(round.map)
      }
      const mapCounterAgents = getCounterTeamAgents(d, round?.map)
      mergedRounds.push({
        ...round,
        sniperId: resolvedSniperId,
        ...(mapCounterAgents.length > 0 ? { counterTeamAgents: mapCounterAgents } : {}),
        phase,
        spikePlanted,
        plantTimeSec,
        timingWindow,
        contactPos,
        setupPos,
        positionBasis,
        positionEventType,
        holdDurationMeasured,
        sniperWeapon,
        economyTier,
        angleClassification: buildRoundAngleClassification({
          ...round,
          sniperId: resolvedSniperId,
          phase,
          spikePlanted,
          plantTimeSec,
          timingWindow,
          contactPos,
          setupPos,
          positionBasis,
          positionEventType,
          holdDurationMeasured,
          sniperWeapon,
          economyTier,
        }),
        matchId: entry.matchId,
        matchLabel: shortLabel,
      })
    }

    matchSnapshots.push({
      matchId: entry.matchId,
      matchLabel: shortLabel,
      rawMatchLabel: d.meta?.matchLabel || shortLabel,
      filename: entry.filename,
      opponentTeam: d.meta?.opponentTeam || 'Unknown Opponent',
      maps: [...(d.meta?.maps || [])],
      isSynthetic: Boolean(d.meta?.isSynthetic),
      ...(d.meta?.mapRoundTotals ? { mapRoundTotals: d.meta.mapRoundTotals } : {}),
      ...(d.meta?.roundsByEconomyTier ? { roundsByEconomyTier: d.meta.roundsByEconomyTier } : {}),
    })
  })

  const mergedMapRoundTotals = mergeRoundTotals(uniqueEntries)
  const mergedEconomyTiers = mergeEconomyTierTotals(uniqueEntries)
  const mergedCounterAgents = {}
  uniqueEntries.forEach((entry) => {
    const raw = entry.data.meta?.counterTeamAgents
    if (!isPlainObject(raw)) return
    Object.entries(raw).forEach(([mapName, agents]) => {
      if (Array.isArray(agents) && agents.length > 0) {
        mergedCounterAgents[mapName] = [...agents]
      }
    })
  })

  const totalSeriesPlayedRounds = mergedMapRoundTotals
    ? Object.values(mergedMapRoundTotals).reduce(
        (sum, s) => sum + (Number(s?.attack) || 0) + (Number(s?.defense) || 0),
        0,
      )
    : 0

  // Recompute summary fields for merged sniper roster
  const mergedSnipers = [...canonicalSnipers.values()]
    .map((profile) => {
      const own = mergedRounds.filter((r) => r.sniperId === profile.playerId)
      const uniqueOwnRounds = new Set(
        own.map((r) => `${r.matchId}-${norm(r.map)}-${norm(r.side)}-${r.roundNumber}`),
      ).size
      const openingDuels = own.filter(
        (r) => OPENING_PHASES.has(norm(r.phase)) && DUEL_OUTCOMES.has(norm(r.outcome)),
      )
      const openingWins = openingDuels.filter((r) => norm(r.outcome) === 'kill').length
      const kills = own.reduce((t, r) => t + (Number.isInteger(r.killsInRound) ? r.killsInRound : 0), 0)
      const opDeaths = own.filter((r) => OP_DEATH_OUTCOMES.has(norm(r.outcome)))
      const opDeathLosses = opDeaths.filter((r) => r.opponentWonRound === true).length
      return {
        ...profile,
        opRounds: own.length,
        buyRatePct:
          totalSeriesPlayedRounds > 0
            ? Number(((uniqueOwnRounds / totalSeriesPlayedRounds) * 100).toFixed(1))
            : 0,
        openingWinPct:
          openingDuels.length > 0
            ? Number(((openingWins / openingDuels.length) * 100).toFixed(1))
            : 0,
        avgKillsPerOpRound: own.length > 0 ? Number((kills / own.length).toFixed(2)) : 0,
        opDeathRoundLossPct:
          opDeaths.length > 0 ? Number(((opDeathLosses / opDeaths.length) * 100).toFixed(1)) : 0,
      }
    })
    .filter((s) => s.opRounds > 0)
    .sort((a, b) => b.opRounds - a.opRounds)

  const distinctTeams = []
  const seenTeamKeys = new Set()
  uniqueEntries.forEach((entry) => {
    const rawName = entry.data.meta?.opponentTeam || ''
    const baseName = cleanOpponentBaseName(rawName) || rawName
    const key = norm(baseName)
    if (key && !seenTeamKeys.has(key)) {
      seenTeamKeys.add(key)
      distinctTeams.push(baseName)
    }
  })

  const seriesOpponent =
    distinctTeams.length === 1
      ? distinctTeams[0]
      : distinctTeams.length > 1
        ? distinctTeams.slice(0, 2).join(' · ')
        : 'Series Opponent'

  const seriesData = normalizeMatchProfile({
    meta: {
      opponentTeam: seriesOpponent,
      matchLabel: `${uniqueEntries.length}-Match Series · ${matchSnapshots.map((m) => m.matchLabel).join(' / ')}`,
      isSynthetic: uniqueEntries.every((entry) => Boolean(entry.data.meta?.isSynthetic)),
      matchCount: uniqueEntries.length,
      maps: mergedMaps,
      matches: matchSnapshots,
      ...(mergedMapRoundTotals ? { mapRoundTotals: mergedMapRoundTotals } : {}),
      ...(mergedEconomyTiers ? { roundsByEconomyTier: mergedEconomyTiers } : {}),
      ...(Object.keys(mergedCounterAgents).length > 0
        ? { counterTeamAgents: mergedCounterAgents }
        : {}),
    },
    snipers: mergedSnipers,
    rounds: mergedRounds,
    counterPlan: mergeCounterPlans(uniqueEntries),
  })

  return {
    payload: {
      filename: `${uniqueEntries.length}-match-series (${uniqueEntries.map((m) => m.filename).join(', ')})`,
      isSample: Boolean(seriesData.meta.isSynthetic),
      importedAt: new Date().toISOString(),
      data: seriesData,
    },
    matchCount: uniqueEntries.length,
    deduplicatedCount,
  }
}

export function appendMatchesToSeries(existingPayload, incomingPayloads = []) {
  return aggregateSeriesMatches([existingPayload, ...incomingPayloads].filter(Boolean))
}
