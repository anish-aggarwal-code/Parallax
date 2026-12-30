import { assessStatisticalConfidence } from './statisticalConfidence.js'

const normalized = (value) => String(value ?? '').trim().toLowerCase()

function findPerspective(profiles, teamName) {
  if (!profiles || typeof profiles !== 'object' || Array.isArray(profiles)) return null
  const entry = Object.entries(profiles).find(([name]) => normalized(name) === normalized(teamName))
  return entry ? entry[1] : null
}

export function normalizeScoutMode(scoutMode = 'opponent') {
  return normalized(scoutMode) === 'self' ? 'self' : 'opponent'
}

/** Resolve a pre-parsed team profile without changing legacy one-team match data. */
export function resolveScoutingPerspective(matchData, { teamName = null, scoutMode = 'opponent' } = {}) {
  const base = matchData && typeof matchData === 'object' ? matchData : { meta: {}, snipers: [], rounds: [] }
  const meta = base.meta && typeof base.meta === 'object' ? base.meta : {}
  const mode = normalizeScoutMode(scoutMode)
  const defaultName = mode === 'self'
    ? meta.selfTeamName || meta.teamName || meta.opponentTeam
    : meta.opposingTeam || meta.opponentName || meta.opponentTeamName || meta.opponentTeam || meta.teamName
  const requestedName = String(teamName || defaultName || '').trim()
  const perspective = findPerspective(meta.teamPerspectives, requestedName)
  const baseName = meta.teamName || meta.opponentTeam

  if (perspective && typeof perspective === 'object') {
    return {
      ...base,
      ...perspective,
      meta: {
        ...meta,
        ...(perspective.meta && typeof perspective.meta === 'object' ? perspective.meta : {}),
        scoutMode: mode,
        teamName: perspective.meta?.teamName || perspective.teamName || requestedName,
      },
    }
  }

  if (!requestedName || normalized(requestedName) === normalized(baseName)) {
    return { ...base, meta: { ...meta, scoutMode: mode, teamName: baseName || requestedName } }
  }

  return {
    ...base,
    meta: { ...meta, scoutMode: mode, teamName: requestedName },
    snipers: [],
    rounds: [],
    counterPlan: {},
  }
}

export function buildScoutingSlice(matchData, {
  teamName = null,
  scoutMode = 'opponent',
  map = 'ALL',
  side = 'ALL',
} = {}) {
  const profile = resolveScoutingPerspective(matchData, { teamName, scoutMode })
  const mapFilter = normalized(map)
  const sideFilter = normalized(side)
  const rounds = (Array.isArray(profile.rounds) ? profile.rounds : []).filter((round) => {
    return (!mapFilter || mapFilter === 'all' || normalized(round.map) === mapFilter) &&
      (!sideFilter || sideFilter === 'all' || normalized(round.side) === sideFilter)
  })
  const count = rounds.length
  const matchCount = Number(profile.meta?.matchCount) > 0 ? Number(profile.meta.matchCount) : 1
  const confidence = assessStatisticalConfidence({ count, total: count, matchCount })

  return {
    teamName: profile.meta?.teamName || profile.meta?.opponentTeam || teamName || '',
    scoutMode: normalizeScoutMode(scoutMode),
    map: map || 'ALL',
    side: side || 'ALL',
    rounds,
    totalRounds: count,
    totalSideRounds: countSideRounds(profile.meta, map, side),
    confidence,
    message: count === 0 ? 'No sniper rounds recorded for this team on this side.' : null,
  }
}

function countSideRounds(meta, map, side) {
  const totals = meta?.mapRoundTotals
  if (!totals || typeof totals !== 'object') return 0
  const mapName = Object.keys(totals).find((key) => normalized(key) === normalized(map))
  const row = mapName ? totals[mapName] : null
  if (!row || typeof row !== 'object') return 0
  const normalizedSide = normalized(side)
  if (normalizedSide === 'attack' || normalizedSide === 'defense') return Number(row[normalizedSide]) || 0
  return (Number(row.attack) || 0) + (Number(row.defense) || 0)
}