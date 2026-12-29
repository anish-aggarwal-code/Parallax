/**
 * VALORANT Anti-Operator Agent Ability Capabilities & Comp-Aware Counter Resolver.
 * Maps opposing team rosters (`counterTeamAgents`) to concrete executable abilities,
 * adapting transparently or surfacing role requirements when tools are missing.
 */

const AGENT_ALIASES = {
  kayo: 'KAY/O',
  'kay/o': 'KAY/O',
  'kay-o': 'KAY/O',
  'kay o': 'KAY/O',
  omen: 'Omen',
  astra: 'Astra',
  brimstone: 'Brimstone',
  clove: 'Clove',
  viper: 'Viper',
  harbor: 'Harbor',
  phoenix: 'Phoenix',
  breach: 'Breach',
  skye: 'Skye',
  yoru: 'Yoru',
  gekko: 'Gekko',
  reyna: 'Reyna',
  vyse: 'Vyse',
  sova: 'Sova',
  fade: 'Fade',
  killjoy: 'Killjoy',
  raze: 'Raze',
  tejo: 'Tejo',
  jett: 'Jett',
  neon: 'Neon',
  cypher: 'Cypher',
  chamber: 'Chamber',
  deadlock: 'Deadlock',
  iso: 'Iso',
  sage: 'Sage',
  waylay: 'Waylay',
}

export const AGENT_UTILITY_CAPABILITIES = {
  dome_smoke: {
    Omen: { ability: 'Dark Cover', utilityType: 'smoke' },
    Astra: { ability: 'Nebula', utilityType: 'smoke' },
    Brimstone: { ability: 'Sky Smoke', utilityType: 'smoke' },
    Clove: { ability: 'Ruse', utilityType: 'smoke' },
  },
  wall_smoke: {
    Viper: { ability: 'Toxic Screen', utilityType: 'smoke' },
    Harbor: { ability: 'High Tide', utilityType: 'smoke' },
    Phoenix: { ability: 'Blaze', utilityType: 'smoke', shortRangeOnly: true },
  },
  flash: {
    'KAY/O': { ability: 'FLASH/drive', utilityType: 'flash' },
    Breach: { ability: 'Flashpoint', utilityType: 'flash' },
    Skye: { ability: 'Guiding Light', utilityType: 'flash' },
    Yoru: { ability: 'Blindside', utilityType: 'flash' },
    Phoenix: { ability: 'Curveball', utilityType: 'flash' },
    Gekko: { ability: 'Dizzy', utilityType: 'flash' },
    Omen: { ability: 'Paranoia', utilityType: 'flash' },
    Reyna: { ability: 'Leer', utilityType: 'flash' },
    Vyse: { ability: 'Arc Rose', utilityType: 'flash' },
  },
  recon_clear: {
    Sova: { ability: 'Owl Drone', utilityType: 'recon' },
    Fade: { ability: 'Prowler', utilityType: 'recon' },
    Skye: { ability: 'Trailblazer', utilityType: 'recon' },
    Gekko: { ability: 'Dizzy', utilityType: 'recon' },
    'KAY/O': { ability: 'ZERO/point', utilityType: 'recon' },
  },
  flush_molly: {
    Killjoy: { ability: 'Nanoswarm', utilityType: 'molly' },
    Brimstone: { ability: 'Incendiary', utilityType: 'molly' },
    Viper: { ability: 'Snake Bite', utilityType: 'molly' },
    'KAY/O': { ability: 'FRAG/ment', utilityType: 'molly' },
    Gekko: { ability: 'Mosh Pit', utilityType: 'molly' },
    Raze: { ability: 'Paint Shells', utilityType: 'molly' },
    Breach: { ability: 'Aftershock', utilityType: 'molly' },
    Tejo: { ability: 'Guided Salvo', utilityType: 'molly' },
    Phoenix: { ability: 'Hot Hands', utilityType: 'molly' },
  },
}

// Reference catalog for Sova chip damage (kept distinct from sustained area-denial flush mollies)
export const CHIP_CLEAR_ABILITIES = {
  Sova: { ability: 'Shock Bolt', utilityType: 'recon' },
}

export function canonicalizeAgentName(rawAgent) {
  if (typeof rawAgent !== 'string') return ''
  const trimmed = rawAgent.trim()
  if (!trimmed) return ''
  const key = trimmed.toLowerCase()
  return (
    AGENT_ALIASES[key] ||
    `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1).toLowerCase()}`
  )
}

function normalizeTeamRoster(counterTeamAgents) {
  if (!Array.isArray(counterTeamAgents)) return []
  const seen = new Set()
  const roster = []
  for (const agent of counterTeamAgents) {
    const canon = canonicalizeAgentName(agent)
    if (!canon || seen.has(canon)) continue
    seen.add(canon)
    roster.push(canon)
  }
  return roster
}

function pickFromBucket(bucketName, roster, { allowShortRange = false } = {}) {
  const table = AGENT_UTILITY_CAPABILITIES[bucketName] || {}
  for (const agent of roster) {
    const entry = table[agent]
    if (!entry) continue
    if (!allowShortRange && entry.shortRangeOnly) continue
    return {
      agent,
      ability: entry.ability,
      utilityType: entry.utilityType,
    }
  }
  return null
}

const ROLE_REQUIREMENT_META = {
  smoke: {
    recommendedType: 'trade_swing',
    missingLabel: 'dome smoker',
    note: 'Requires Controller dome smoke',
  },
  flash: {
    recommendedType: 'trade_swing',
    missingLabel: 'flash initiator',
    note: 'Requires flash utility to swing safely',
  },
  recon: {
    recommendedType: 'trade_swing',
    missingLabel: 'recon initiator',
    note: 'Requires Initiator recon clear',
  },
  molly: {
    recommendedType: 'trade_swing',
    missingLabel: 'flush molly',
    note: 'Requires flush molly or Initiator displacement',
  },
}

function normalizePreferredType(preferredType) {
  const t = String(preferredType || 'smoke').trim().toLowerCase()
  if (t === 'smoke' || t === 'flash' || t === 'recon' || t === 'molly') return t
  return 'smoke'
}

/**
 * Resolve the best executable Anti-Op counter utility available in `counterTeamAgents`.
 * Never recommends an uncastable smoke, flash, or flush molly without adapting or flagging role_requirement.
 */
export function resolveExecutableCounter(preferredType = 'smoke', counterTeamAgents = []) {
  const targetType = normalizePreferredType(preferredType)
  const roster = normalizeTeamRoster(counterTeamAgents)
  const roleMeta = ROLE_REQUIREMENT_META[targetType] || ROLE_REQUIREMENT_META.smoke

  if (roster.length === 0) {
    return {
      status: 'role_requirement',
      recommendedType: targetType,
      agent: null,
      ability: null,
      roleNeeded: roleMeta.note,
      note: `${roleMeta.note} (opposing match comp not available)`,
    }
  }

  // 1. Direct capability match in opposing team composition
  if (targetType === 'smoke') {
    const dome = pickFromBucket('dome_smoke', roster)
    if (dome) {
      return {
        status: 'executable',
        recommendedType: 'smoke',
        agent: dome.agent,
        ability: dome.ability,
        roleNeeded: null,
        note: `Executable via ${dome.agent} (${dome.ability})`,
      }
    }
    const wall = pickFromBucket('wall_smoke', roster, { allowShortRange: false })
    if (wall) {
      return {
        status: 'executable',
        recommendedType: 'smoke',
        agent: wall.agent,
        ability: wall.ability,
        roleNeeded: null,
        note: `Executable via ${wall.agent} (${wall.ability})`,
      }
    }
  } else if (targetType === 'flash') {
    const flash = pickFromBucket('flash', roster)
    if (flash) {
      return {
        status: 'executable',
        recommendedType: 'flash',
        agent: flash.agent,
        ability: flash.ability,
        roleNeeded: null,
        note: `Executable via ${flash.agent} (${flash.ability})`,
      }
    }
  } else if (targetType === 'recon') {
    const recon = pickFromBucket('recon_clear', roster)
    if (recon) {
      return {
        status: 'executable',
        recommendedType: 'recon',
        agent: recon.agent,
        ability: recon.ability,
        roleNeeded: null,
        note: `Executable via ${recon.agent} (${recon.ability})`,
      }
    }
  } else if (targetType === 'molly') {
    const molly = pickFromBucket('flush_molly', roster)
    if (molly) {
      return {
        status: 'executable',
        recommendedType: 'molly',
        agent: molly.agent,
        ability: molly.ability,
        roleNeeded: null,
        note: `Executable via ${molly.agent} (${molly.ability})`,
      }
    }
  }

  // 2. Fallback adaptation order using capabilities actually present in roster
  const fallbackOrderByType = {
    smoke: ['flash', 'recon_clear', 'flush_molly'],
    molly: ['recon_clear', 'flash', 'dome_smoke', 'wall_smoke'],
    flash: ['recon_clear', 'dome_smoke', 'wall_smoke', 'flush_molly'],
    recon: ['flash', 'dome_smoke', 'wall_smoke', 'flush_molly'],
  }
  const order = fallbackOrderByType[targetType] || ['flash', 'recon_clear', 'dome_smoke']

  for (const bucket of order) {
    const match = pickFromBucket(bucket, roster, { allowShortRange: false })
    if (match) {
      return {
        status: 'adapted',
        recommendedType: match.utilityType,
        agent: match.agent,
        ability: match.ability,
        roleNeeded: roleMeta.note,
        note: `Adapted to ${match.agent} (${match.ability}) — no ${roleMeta.missingLabel} in match comp`,
      }
    }
  }

  // 3. No counter utility tool present in comp -> explicit role requirement + trade swing
  return {
    status: 'role_requirement',
    recommendedType: 'trade_swing',
    agent: null,
    ability: null,
    roleNeeded: roleMeta.note,
    note: roleMeta.note,
  }
}
