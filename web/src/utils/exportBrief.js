import valorantAgents from '../data/valorantAgents.json'
import valorantWeapons from '../data/valorantWeapons.json'
import { getPage3Kpis } from './matchAnalytics.js'

function sanitizeSlug(value, fallback = 'all') {
  if (typeof value !== 'string' || !value.trim()) return fallback
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || fallback
}

function normalized(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

function resolveDisplayKpis(kpis, filteredRounds) {
  const hasRounds = Array.isArray(filteredRounds) && filteredRounds.length > 0
  const totalSideRounds = Number.isFinite(kpis?.totalSideRounds) ? kpis.totalSideRounds : 0
  const totalOpRounds = Number.isFinite(kpis?.totalOpRounds)
    ? kpis.totalOpRounds
    : hasRounds
      ? filteredRounds.length
      : 0
  const duelsFought = Number.isFinite(kpis?.duelsFought) ? kpis.duelsFought : 0
  const duelWins = Number.isFinite(kpis?.duelWins) ? kpis.duelWins : 0
  const totalKills = Number.isFinite(kpis?.totalKills) ? kpis.totalKills : 0
  const opDeaths = Number.isFinite(kpis?.opDeaths) ? kpis.opDeaths : 0
  const opDeathLosses = Number.isFinite(kpis?.opDeathLosses) ? kpis.opDeathLosses : 0

  if (!hasRounds || !kpis) {
    return {
      buyRate: '—',
      buyRateSub: totalSideRounds > 0 ? `0/${totalSideRounds} rds` : '0/0 rds',
      duelWin: '—',
      duelWinSub: `${duelWins}/${duelsFought} duels`,
      avgKills: '—',
      avgKillsSub: `${totalKills}k / ${totalOpRounds} rds`,
      opDeathLoss: '—',
      opDeathLossSub: `${opDeathLosses}/${opDeaths} deaths`,
      lossHigh: false,
    }
  }

  const buyRate =
    totalSideRounds > 0 && Number.isFinite(kpis.buyRatePct) ? `${kpis.buyRatePct}%` : '—'
  const buyRateSub = totalSideRounds > 0 ? `${totalOpRounds}/${totalSideRounds} rds` : '—'

  const duelWin =
    duelsFought > 0 && Number.isFinite(kpis.duelWinPct) ? `${kpis.duelWinPct}%` : '—'
  const duelWinSub = `${duelWins}/${duelsFought} duels`

  const avgKills =
    totalOpRounds > 0 && Number.isFinite(kpis.avgKills) ? `${kpis.avgKills}` : '—'
  const avgKillsSub = totalOpRounds > 0 ? `${totalKills}k / ${totalOpRounds} rds` : '—'

  const opDeathLoss =
    opDeaths > 0 && Number.isFinite(kpis.opDeathLossPct) ? `${kpis.opDeathLossPct}%` : '—'
  const opDeathLossSub = `${opDeathLosses}/${opDeaths} deaths`
  const lossHigh = opDeaths > 0 && Number.isFinite(kpis.opDeathLossPct) && kpis.opDeathLossPct >= 50

  return {
    buyRate,
    buyRateSub,
    duelWin,
    duelWinSub,
    avgKills,
    avgKillsSub,
    opDeathLoss,
    opDeathLossSub,
    lossHigh,
  }
}

function formatHeroDropSentence(round) {
  const drop = round?.heroDrop
  if (!drop) return ''
  const dropped = drop.droppedWeapon || 'Operator'
  const kept = drop.keptWeapon || 'Sidearm'
  const anchor = drop.dropperArea ? ` · Anchors ${drop.dropperArea}` : ''
  return `${drop.dropperName || 'Unknown player'} (${drop.dropperAgent || 'Unknown agent'}) — Dropped ${dropped}, Kept ${kept}${anchor}`
}

function formatContactProfileLine(rounds) {
  const times = rounds.map((round) => round?.timeSec).filter(Number.isFinite)
  if (times.length === 0) return '—'
  const average = times.reduce((total, time) => total + time, 0) / times.length
  const roundedAverage = Math.round(average * 10) / 10
  const profile = average <= 14 ? 'Early Peeker' : average <= 35 ? 'Mid-Round Hold' : 'Late / Retake'
  return `${roundedAverage}s · ${profile}`
}

function getPhaseBucket(phase) {
  const p = normalized(phase)
  if (p === 'opening' || p === 'early') return 'Early'
  if (p === 'mid' || p === 'mid-round') return 'Mid'
  if (p === 'post-plant') return 'Post-Plant'
  if (p === 'late') return 'Late'
  return 'Other'
}

const PHASE_ORDER = ['Early', 'Mid', 'Post-Plant', 'Late', 'Other']

function getHoldTendencies(rounds) {
  const areas = new Map()
  for (const round of rounds) {
    const area =
      typeof round?.targetArea === 'string' && round.targetArea.trim()
        ? round.targetArea.trim()
        : 'Unspecified area'
    const tendency = areas.get(area) || { area, count: 0, phases: new Map() }
    tendency.count += 1

    const phaseName = getPhaseBucket(round?.phase)
    tendency.phases.set(phaseName, (tendency.phases.get(phaseName) || 0) + 1)
    areas.set(area, tendency)
  }

  return [...areas.values()]
    .map((tendency) => ({
      ...tendency,
      pct: rounds.length === 0 ? 0 : Math.round((tendency.count / rounds.length) * 100),
      phases: [...tendency.phases.entries()].sort(
        ([left], [right]) => PHASE_ORDER.indexOf(left) - PHASE_ORDER.indexOf(right),
      ),
    }))
    .sort((left, right) => right.count - left.count || left.area.localeCompare(right.area))
    .slice(0, 4)
}

function getFilteredHeroDrops(rounds, fallbackRounds = []) {
  const source = Array.isArray(rounds) ? rounds : fallbackRounds
  return source
    .filter((round) => round?.heroDrop && typeof round.heroDrop === 'object')
    .sort((left, right) => (left.roundNumber || 0) - (right.roundNumber || 0))
}

function getCounterPlayPlan(rounds) {
  const groups = new Map()
  for (const round of rounds) {
    const counterPlay = round?.counterPlay
    const callout = typeof counterPlay?.callout === 'string' ? counterPlay.callout.trim() : ''
    if (!callout) continue

    const strategyType = normalized(counterPlay.strategyType) || 'utility_deny'
    const key = `${strategyType}:${callout.toLowerCase().replace(/\s+/g, ' ')}`
    const group = groups.get(key) || {
      callout,
      strategyType,
      count: 0,
      roundNumbers: [],
    }
    group.count += 1
    if (Number.isFinite(round.roundNumber)) group.roundNumbers.push(round.roundNumber)
    groups.set(key, group)
  }

  return [...groups.values()].sort(
    (left, right) => right.count - left.count || left.callout.localeCompare(right.callout),
  )
}

function strategyLabel(strategyType) {
  return normalized(strategyType) === 'exploit_weak_anchor' ? 'Weak-anchor exploit' : 'Utility deny'
}

function formatPhaseSplit(phases, total) {
  return phases
    .map(([phase, count]) => `${phase} ${count}/${total} (${Math.round((count / total) * 100)}%)`)
    .join(' · ')
}

export function buildBriefFilename(matchData, filters, ext) {
  const opponent = sanitizeSlug(matchData?.meta?.opponentTeam, 'opponent')
  const mapSlug = sanitizeSlug(filters?.map, 'all-maps')
  const sideSlug = sanitizeSlug(filters?.side, 'all-sides')
  return `parallax-brief-${opponent}-${mapSlug}-${sideSlug}.${ext}`
}

export function buildFullSeriesFilename(matchData) {
  const opponent = sanitizeSlug(matchData?.meta?.opponentTeam, 'opponent')
  return `parallax-brief-${opponent}-full-series.md`
}

export function buildFullSeriesMarkdown(matchData) {
  const allRounds = Array.isArray(matchData?.rounds) ? matchData.rounds : []
  const metaMaps = Array.isArray(matchData?.meta?.maps) ? matchData.meta.maps : []
  const mapNames = []
  const seenMaps = new Set()

  ;[...metaMaps, ...allRounds.map((round) => round?.map)].forEach((name) => {
    if (typeof name !== 'string' || !name.trim()) return
    const key = normalized(name)
    if (seenMaps.has(key)) return
    seenMaps.add(key)
    mapNames.push(name.trim())
  })

  const opponent = matchData?.meta?.opponentTeam || 'Unknown Opponent'
  const isSynthetic = Boolean(matchData?.meta?.isSynthetic)
  const sourceLabel = isSynthetic ? 'SAMPLE DATA' : 'GRID VCT DATA'

  const sections = []
  const populatedMaps = new Set()
  let totalSeriesOpRounds = 0

  for (const mapName of mapNames) {
    for (const side of ['attack', 'defense']) {
      const sectionRounds = allRounds
        .filter(
          (round) => normalized(round?.map) === normalized(mapName) && normalized(round?.side) === side,
        )
        .sort((left, right) => (left.roundNumber || 0) - (right.roundNumber || 0))
      if (sectionRounds.length === 0) continue

      populatedMaps.add(mapName)
      totalSeriesOpRounds += sectionRounds.length

      const sideLabel = side === 'attack' ? 'Attack' : 'Defense'
      const sectionKpis = getPage3Kpis(matchData, { map: mapName, side })
      const display = resolveDisplayKpis(sectionKpis, sectionRounds)
      const holdTendencies = getHoldTendencies(sectionRounds)
      const drops = getFilteredHeroDrops(sectionRounds)
      const counterPlayPlan = getCounterPlayPlan(sectionRounds)

      sections.push(
        `## ${mapName} — ${sideLabel}`,
        '',
        `- **Matching Operator Rounds:** ${sectionRounds.length}`,
        '',
        '### Key Metrics',
        '',
        '| Metric | Value | Sample |',
        '| --- | --- | --- |',
        `| Buy Rate | ${display.buyRate} | ${display.buyRateSub} |`,
        `| Duel Win | ${display.duelWin} | ${display.duelWinSub} |`,
        `| Avg Kills | ${display.avgKills} | ${display.avgKillsSub} |`,
        `| Op-Death Loss | ${display.opDeathLoss} | ${display.opDeathLossSub} |`,
        '',
        '### Top Hold Tendencies',
        '',
        `- **Average contact:** ${formatContactProfileLine(sectionRounds)}`,
      )

      holdTendencies.forEach((tendency) => {
        sections.push(
          `- **${tendency.area}:** ${tendency.pct}% share (${tendency.count}/${sectionRounds.length} rounds) · Phase split: ${formatPhaseSplit(tendency.phases, tendency.count)}`,
        )
      })

      sections.push('', `### Hero-Drop Events (${drops.length})`, '')
      if (drops.length === 0) {
        sections.push('No Hero-Drop events recorded on this side.', '')
      } else {
        drops.forEach((round) => {
          sections.push(`- R${round.roundNumber} · ${formatHeroDropSentence(round)}`)
        })
        sections.push('')
      }

      sections.push(`### Counter-Play Gameplan (${counterPlayPlan.length} unique callouts)`, '')
      if (counterPlayPlan.length === 0) {
        sections.push('No counter-play callouts recorded on this side.', '')
      } else {
        counterPlayPlan.forEach((item) => {
          const roundRefs =
            item.roundNumbers.length > 0
              ? ` · ${item.roundNumbers.map((roundNumber) => `R${roundNumber}`).join(', ')}`
              : ''
          sections.push(
            `- **${strategyLabel(item.strategyType)} · ${item.count} ${item.count === 1 ? 'round' : 'rounds'}${roundRefs}:** ${item.callout}`,
          )
        })
        sections.push('')
      }
    }
  }

  const lines = ['# PARALLAX — FULL SERIES COACH BRIEF']
  if (isSynthetic) {
    lines.push('> **[SAMPLE DATA]** Generated from synthetic match telemetry.')
  }
  lines.push(
    '',
    `- **Opponent:** ${opponent}`,
    `- **Source:** ${sourceLabel}${matchData?.meta?.matchLabel ? ` · ${matchData.meta.matchLabel}` : ''}`,
    `- **Maps Covered:** ${populatedMaps.size > 0 ? [...populatedMaps].join(', ') : 'None'}`,
    `- **Total Operator Rounds:** ${totalSeriesOpRounds}`,
    '',
  )

  if (sections.length === 0) {
    lines.push('No Operator rounds recorded in this series.', '')
  } else {
    lines.push(...sections)
  }

  lines.push(
    '---',
    '*Generated locally by Parallax · Unofficial fan project; not endorsed by Riot Games.*',
  )
  return lines.join('\n')
}

export function buildMarkdownBrief(params) {
  const {
    matchData,
    filters,
    kpis,
    filteredRounds,
    heroDropRounds: providedHeroDropRounds = [],
    sniperMap = {},
  } = params
  const rounds = Array.isArray(filteredRounds) ? filteredRounds : []
  const drops = Array.isArray(filteredRounds)
    ? getFilteredHeroDrops(rounds)
    : getFilteredHeroDrops(null, providedHeroDropRounds)
  const holdTendencies = getHoldTendencies(rounds)
  const counterPlayPlan = getCounterPlayPlan(rounds)
  const opponent = matchData?.meta?.opponentTeam || 'Unknown Opponent'
  const isSynthetic = Boolean(matchData?.meta?.isSynthetic)
  const mapLabel = filters?.map && normalized(filters.map) !== 'all' ? filters.map : 'All Maps'
  const sideLabel =
    filters?.side && normalized(filters.side) !== 'all'
      ? `${filters.side.charAt(0).toUpperCase()}${filters.side.slice(1)}`
      : 'Both Sides'
  const phaseLabel =
    filters?.phase && normalized(filters.phase) !== 'all' ? filters.phase : 'All Phases'
  const economyLabel =
    filters?.economy && normalized(filters.economy) !== 'all' ? filters.economy : 'All Economy'
  const sniperLabel =
    filters?.sniperId && normalized(filters.sniperId) !== 'all'
      ? sniperMap[filters.sniperId]?.name || filters.sniperId
      : 'All Snipers'

  const display = resolveDisplayKpis(kpis, rounds)
  const sourceLabel = isSynthetic ? 'SAMPLE DATA' : 'GRID VCT DATA'

  const lines = [`# ${opponent} — ${mapLabel} · ${sideLabel}`]
  if (isSynthetic) {
    lines.push('> **[SAMPLE DATA]** Generated from synthetic match telemetry.')
  }
  lines.push(
    '',
    '## Scope',
    `- **Source:** ${sourceLabel}${matchData?.meta?.matchLabel ? ` · ${matchData.meta.matchLabel}` : ''}`,
    `- **Map / Side:** ${mapLabel} · ${sideLabel}`,
    `- **Active Filters:** ${sniperLabel} · ${phaseLabel} · ${economyLabel}`,
    `- **Matching Operator Rounds:** ${rounds.length}`,
    '',
    '## Key Metrics',
    '',
    '| Metric | Value | Sample |',
    '| --- | --- | --- |',
    `| Buy Rate | ${display.buyRate} | ${display.buyRateSub} |`,
    `| Duel Win | ${display.duelWin} | ${display.duelWinSub} |`,
    `| Avg Kills | ${display.avgKills} | ${display.avgKillsSub} |`,
    `| Op-Death Loss | ${display.opDeathLoss} | ${display.opDeathLossSub} |`,
    '',
    '## Hold Tendencies',
    '',
    `- **Average contact:** ${formatContactProfileLine(rounds)}`,
  )

  if (holdTendencies.length === 0) {
    lines.push('- No Operator hold tendencies match the current filters.')
  } else {
    holdTendencies.forEach((tendency) => {
      lines.push(
        `- **${tendency.area}:** ${tendency.pct}% share (${tendency.count}/${rounds.length} rounds) · Phase split: ${formatPhaseSplit(tendency.phases, tendency.count)}`,
      )
    })
  }
  lines.push('', `## Hero-Drop Summary (${drops.length})`, '')

  if (drops.length === 0) {
    lines.push('No Hero-Drop events match the current filters.', '')
  } else {
    drops.forEach((round) => {
      lines.push(`- **R${round.roundNumber}:** ${formatHeroDropSentence(round)}`)
    })
    lines.push('')
  }

  lines.push(`## Counter-Play Gameplan (${counterPlayPlan.length} unique callouts)`, '')
  if (counterPlayPlan.length === 0) {
    lines.push('No counter-play callouts match the current filters.', '')
  } else {
    counterPlayPlan.forEach((item) => {
      const roundRefs =
        item.roundNumbers.length > 0
          ? ` · ${item.roundNumbers.map((roundNumber) => `R${roundNumber}`).join(', ')}`
          : ''
      lines.push(
        `- **${strategyLabel(item.strategyType)} · ${item.count} ${item.count === 1 ? 'round' : 'rounds'}${roundRefs}:** ${item.callout}`,
      )
    })
    lines.push('')
  }

  lines.push(
    '---',
    '*Generated locally by Parallax · Unofficial fan project; not endorsed by Riot Games.*',
  )
  return lines.join('\n')
}

export async function copyMarkdownBrief(params) {
  const md = buildMarkdownBrief(params)
  if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
    throw new Error('Clipboard API is unavailable in this browser.')
  }
  await navigator.clipboard.writeText(md)
  return md
}

export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.setTimeout(() => URL.revokeObjectURL(url), 100)
}

export function downloadMarkdownBrief(params) {
  const md = buildMarkdownBrief(params)
  const filename = buildBriefFilename(params.matchData, params.filters, 'md')
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
  triggerBlobDownload(blob, filename)
  return filename
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function wrapCanvasLines(ctx, text, maxWidth) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean)
  if (words.length === 0) return ['—']

  const lines = []
  let line = ''
  for (const word of words) {
    if (ctx.measureText(word).width > maxWidth) {
      if (line) lines.push(line)
      line = ''
      let fragment = ''
      for (const character of word) {
        if (fragment && ctx.measureText(`${fragment}${character}`).width > maxWidth) {
          lines.push(fragment)
          fragment = character
        } else {
          fragment += character
        }
      }
      line = fragment
      continue
    }

    const candidate = line ? `${line} ${word}` : word
    if (line && ctx.measureText(candidate).width > maxWidth) {
      lines.push(line)
      line = word
    } else {
      line = candidate
    }
  }
  if (line) lines.push(line)
  return lines.length > 0 ? lines : ['—']
}

function assetSlug(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

function loadLocalImage(url) {
  if (!url || typeof Image === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = url
  })
}

// Exact lowercase Page 3 navbar wave SVG scaled cleanly to ~20px header height
function drawBrandWave(ctx, x, y, scale = 0.84) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  ctx.lineWidth = 2
  ctx.lineCap = 'round'

  ctx.strokeStyle = '#FFFFFF'
  ctx.beginPath()
  ctx.moveTo(1.5, 4.5)
  ctx.bezierCurveTo(4.5, 1.5, 7.5, 1.5, 10.5, 4.5)
  ctx.bezierCurveTo(13.5, 7.5, 16.5, 7.5, 19.5, 4.5)
  ctx.bezierCurveTo(20.6, 3.4, 21.6, 2.8, 22.5, 2.6)
  ctx.stroke()

  ctx.strokeStyle = '#6BF0CC'
  ctx.beginPath()
  ctx.moveTo(1.5, 10.5)
  ctx.bezierCurveTo(4.5, 7.5, 7.5, 7.5, 10.5, 10.5)
  ctx.bezierCurveTo(13.5, 13.5, 16.5, 13.5, 19.5, 10.5)
  ctx.bezierCurveTo(20.6, 9.4, 21.6, 8.8, 22.5, 8.6)
  ctx.stroke()
  ctx.restore()
}

function drawHairline(ctx, x1, y1, x2, y2, color = 'rgba(255, 255, 255, 0.08)') {
  ctx.strokeStyle = color
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2, y2)
  ctx.stroke()
}

function drawCircularPortrait(ctx, image, x, y, size, agent) {
  ctx.save()
  ctx.beginPath()
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2)
  ctx.clip()
  ctx.fillStyle = '#0F253A'
  ctx.fillRect(x, y, size, size)
  if (image) {
    // Match Page 3 object-cover object-top scale-110 framing so faces read crisply
    const zoom = 1.12
    const srcSize = Math.min(image.width, image.height) / zoom
    const sx = (image.width - srcSize) / 2
    const sy = Math.max(0, Math.min(image.height - srcSize, image.height * 0.04))
    ctx.drawImage(image, sx, sy, srcSize, srcSize, x, y, size, size)
  } else {
    const initials =
      String(agent || '?')
        .replace(/[^a-z]/gi, '')
        .slice(0, 2)
        .toUpperCase() || '?'
    ctx.fillStyle = '#D3E4F8'
    ctx.font = '700 11px "Manrope", system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(initials, x + size / 2, y + size / 2)
    ctx.textAlign = 'start'
    ctx.textBaseline = 'alphabetic'
  }
  ctx.restore()

  ctx.beginPath()
  ctx.arc(x + size / 2, y + size / 2, size / 2 - 0.5, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)'
  ctx.lineWidth = 1.25
  ctx.stroke()
}

function drawWeaponAsset(ctx, image, boxX, boxY, boxW, boxH, fallback, { flipX = true } = {}) {
  if (image && image.width > 0 && image.height > 0) {
    const scale = Math.min(boxW / image.width, boxH / image.height)
    const drawW = image.width * scale
    const drawH = image.height * scale
    const drawX = boxX + (boxW - drawW) / 2
    const drawY = boxY + (boxH - drawH) / 2

    ctx.save()
    ctx.globalAlpha = 0.92
    if (flipX) {
      ctx.translate(drawX + drawW / 2, drawY + drawH / 2)
      ctx.scale(-1, 1)
      ctx.drawImage(image, -drawW / 2, -drawH / 2, drawW, drawH)
    } else {
      ctx.drawImage(image, drawX, drawY, drawW, drawH)
    }
    ctx.restore()
  } else {
    ctx.fillStyle = '#9FB2C5'
    ctx.font = '600 8px "JetBrains Mono", ui-monospace, monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(
      String(fallback || '?').slice(0, 8).toUpperCase(),
      boxX + boxW / 2,
      boxY + boxH / 2,
    )
    ctx.textAlign = 'start'
    ctx.textBaseline = 'alphabetic'
  }
}

function drawWrappedText(ctx, lines, x, y, lineHeight, color, font) {
  ctx.fillStyle = color
  ctx.font = font
  lines.forEach((line, index) => ctx.fillText(line, x, y + index * lineHeight))
  return y + lines.length * lineHeight
}

function isLargerWeapon(name) {
  return [
    'operator',
    'marshal',
    'outlaw',
    'spectre',
    'stinger',
    'bucky',
    'judge',
    'ares',
  ].includes(normalized(name))
}

function getClippedSingleLine(ctx, text, maxWidth) {
  const str = String(text || '')
  if (ctx.measureText(str).width <= maxWidth) return str
  let trimmed = str
  while (trimmed.length > 0 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1)
  }
  return trimmed.length > 0 ? `${trimmed}…` : '—'
}

export async function renderPngBriefBlob(params) {
  const {
    matchData,
    filters,
    kpis,
    filteredRounds,
    heroDropRounds: providedHeroDropRounds = [],
  } = params
  const rounds = Array.isArray(filteredRounds) ? filteredRounds : []
  const drops = Array.isArray(filteredRounds)
    ? getFilteredHeroDrops(rounds)
    : getFilteredHeroDrops(null, providedHeroDropRounds)
  const holdTendencies = getHoldTendencies(rounds)
  const counterPlayPlan = getCounterPlayPlan(rounds)
  const sniperMap =
    params.sniperMap ||
    Object.fromEntries(
      (Array.isArray(matchData?.snipers) ? matchData.snipers : [])
        .filter((sniper) => sniper?.playerId)
        .map((sniper) => [sniper.playerId, sniper]),
    )
  const opponent = matchData?.meta?.opponentTeam || 'Unknown Opponent'
  const isSynthetic = Boolean(matchData?.meta?.isSynthetic)
  const mapLabel = filters?.map && normalized(filters.map) !== 'all' ? filters.map : 'All Maps'
  const sideLabel =
    filters?.side && normalized(filters.side) !== 'all'
      ? `${filters.side.charAt(0).toUpperCase()}${filters.side.slice(1)}`
      : 'Both Sides'
  const sniperLabel =
    filters?.sniperId && normalized(filters.sniperId) !== 'all'
      ? sniperMap[filters.sniperId]?.name || filters.sniperId
      : 'All Snipers'
  const phaseLabel =
    filters?.phase && normalized(filters.phase) !== 'all' ? filters.phase : 'All Phases'
  const economyLabel =
    filters?.economy && normalized(filters.economy) !== 'all' ? filters.economy : 'All Economy'
  const headline = `${opponent} · ${mapLabel} · ${sideLabel}`
  const scopeText = `SCOPE · ${sniperLabel} · ${phaseLabel} · ${economyLabel} · ${rounds.length} ${rounds.length === 1 ? 'OP ROUND' : 'OP ROUNDS'} MATCHED`
  const sourceLabel = isSynthetic ? 'SAMPLE DATA' : 'GRID VCT DATA'
  const display = resolveDisplayKpis(kpis, rounds)
  const kpiItems = [
    { label: 'BUY RATE', value: display.buyRate, sub: display.buyRateSub, color: '#FFFFFF' },
    { label: 'DUEL WIN', value: display.duelWin, sub: display.duelWinSub, color: '#6BF0CC' },
    { label: 'AVG KILLS', value: display.avgKills, sub: display.avgKillsSub, color: '#FFFFFF' },
    {
      label: 'OP-DEATH LOSS',
      value: display.opDeathLoss,
      sub: display.opDeathLossSub,
      color: display.lossHigh ? '#F87171' : '#FFFFFF',
    },
  ]

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready
  }

  const dropAssets = await Promise.all(
    drops.map(async (round) => {
      const drop = round.heroDrop
      const agent = drop.dropperAgent || ''
      const droppedWeapon = drop.droppedWeapon || 'Operator'
      const keptWeapon = drop.keptWeapon || 'Classic'
      const [portrait, droppedImage, keptImage] = await Promise.all([
        loadLocalImage(valorantAgents[agent] || `/assets/agents/${assetSlug(agent)}.png`),
        loadLocalImage(
          valorantWeapons[droppedWeapon] || `/assets/weapons/${assetSlug(droppedWeapon)}.png`,
        ),
        loadLocalImage(valorantWeapons[keptWeapon] || `/assets/weapons/${assetSlug(keptWeapon)}.png`),
      ])
      return { portrait, droppedImage, keptImage }
    }),
  )

  const W = 1200
  const scale = 2
  const padding = 56
  const contentWidth = W - padding * 2
  const columnGap = 48
  const columnWidth = (contentWidth - columnGap) / 2
  const leftX = padding
  const rightX = leftX + columnWidth + columnGap

  const canvas = document.createElement('canvas')
  canvas.width = W * scale
  canvas.height = 675 * scale
  let ctx = canvas.getContext('2d')

  const headlineFont = '800 32px "Outfit", system-ui, -apple-system, sans-serif'
  const scopeFont = '500 12px "JetBrains Mono", ui-monospace, monospace'
  const holdLabelFont = '700 14px "Manrope", system-ui, sans-serif'
  const holdMetaFont = '500 12px "Manrope", system-ui, sans-serif'
  const calloutFont = '500 13px "Manrope", system-ui, sans-serif'
  const calloutMetaFont = '600 10px "JetBrains Mono", ui-monospace, monospace'

  ctx.font = headlineFont
  const headlineLines = wrapCanvasLines(ctx, headline, contentWidth)
  ctx.font = scopeFont
  const scopeLines = wrapCanvasLines(ctx, scopeText, contentWidth)

  const holdBarOffsetY = 6
  const holdBarHeight = 5
  const holdBarToPhaseGap = 22
  const holdPhaseLineHeight = 16
  const holdRowBottomPad = 14

  const holdRows = holdTendencies.map((tendency) => {
    ctx.font = holdLabelFont
    const areaLines = wrapCanvasLines(ctx, tendency.area, columnWidth - 68)
    ctx.font = holdMetaFont
    const phaseText = `Phase split · ${formatPhaseSplit(tendency.phases, tendency.count)}`
    const phaseLines = wrapCanvasLines(ctx, phaseText, columnWidth)
    const areaHeight = areaLines.length * 18
    return {
      ...tendency,
      areaLines,
      phaseLines,
      areaHeight,
      height:
        areaHeight +
        holdBarOffsetY +
        holdBarHeight +
        holdBarToPhaseGap +
        phaseLines.length * holdPhaseLineHeight +
        holdRowBottomPad,
    }
  })

  const holdBodyHeight =
    holdRows.length === 0 ? 48 : holdRows.reduce((total, row) => total + row.height, 0)

  const calloutRows = counterPlayPlan.map((item) => {
    const roundRefs =
      item.roundNumbers.length > 0
        ? ` · ${item.roundNumbers.map((roundNumber) => `R${roundNumber}`).join(', ')}`
        : ''
    const meta = `${strategyLabel(item.strategyType).toUpperCase()} · ${item.count} ${item.count === 1 ? 'ROUND' : 'ROUNDS'}${roundRefs}`
    ctx.font = calloutMetaFont
    const metaLines = wrapCanvasLines(ctx, meta, columnWidth - 16)
    ctx.font = calloutFont
    const textLines = wrapCanvasLines(ctx, item.callout, columnWidth - 16)
    return {
      ...item,
      metaLines,
      textLines,
      height: metaLines.length * 14 + textLines.length * 18 + 16,
    }
  })

  const dropRowHeight = 58
  const heroBlockHeight = drops.length > 0 ? drops.length * dropRowHeight : 34
  const calloutBlockHeight =
    calloutRows.length > 0 ? calloutRows.reduce((total, item) => total + item.height, 0) : 34
  const bodyHeight = Math.max(66 + holdBodyHeight + 18, 72 + heroBlockHeight + calloutBlockHeight + 20)

  const headerRuleY = 78
  const headlineTop = 94
  const scopeTop = headlineTop + headlineLines.length * 38 + 8
  const kpiTop = scopeTop + scopeLines.length * 17 + 22
  const kpiHeight = 108
  const bodyTop = kpiTop + kpiHeight + 32
  const footerY = bodyTop + bodyHeight + 34
  const logicalHeight = Math.max(675, footerY + 36)

  canvas.width = W * scale
  canvas.height = logicalHeight * scale
  ctx = canvas.getContext('2d')
  ctx.scale(scale, scale)

  // Deep underwater navy editorial backdrop
  const background = ctx.createLinearGradient(0, 0, W, logicalHeight)
  background.addColorStop(0, '#04101E')
  background.addColorStop(0.6, '#061526')
  background.addColorStop(1, '#081A2E')
  ctx.fillStyle = background
  ctx.fillRect(0, 0, W, logicalHeight)

  // Subtle top-right ocean light falloff
  const oceanGlow = ctx.createRadialGradient(W * 0.9, -40, 20, W * 0.9, -40, 520)
  oceanGlow.addColorStop(0, 'rgba(62, 206, 236, 0.14)')
  oceanGlow.addColorStop(0.55, 'rgba(14, 73, 123, 0.08)')
  oceanGlow.addColorStop(1, 'rgba(4, 16, 30, 0)')
  ctx.fillStyle = oceanGlow
  ctx.fillRect(0, 0, W, logicalHeight)

  // Crisp left accent edge
  const edgeRail = ctx.createLinearGradient(0, 0, 0, logicalHeight)
  edgeRail.addColorStop(0, '#6BF0CC')
  edgeRail.addColorStop(0.45, '#1F4C86')
  edgeRail.addColorStop(1, '#0B2444')
  ctx.fillStyle = edgeRail
  ctx.fillRect(0, 0, 4, logicalHeight)

  // Compact Page 3 brand mark (lowercase parallax + wave SVG, ~20px height)
  ctx.fillStyle = '#FFFFFF'
  ctx.font = '600 19px "Syne", system-ui, sans-serif'
  const wordmark = 'parallax'
  const wordmarkX = padding
  const wordmarkY = 55
  ctx.fillText(wordmark, wordmarkX, wordmarkY)
  drawBrandWave(ctx, wordmarkX + ctx.measureText(wordmark).width + 7, 43, 0.84)

  // Dynamic source pill top-right
  ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace'
  const sourceWidth = ctx.measureText(sourceLabel).width + 22
  const sourceX = W - padding - sourceWidth
  drawRoundedRect(ctx, sourceX, 36, sourceWidth, 24, 4)
  ctx.fillStyle = isSynthetic ? 'rgba(14, 73, 123, 0.48)' : 'rgba(0, 107, 88, 0.25)'
  ctx.fill()
  ctx.strokeStyle = isSynthetic ? 'rgba(160, 202, 255, 0.4)' : 'rgba(107, 240, 204, 0.48)'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = isSynthetic ? '#A0CAFF' : '#6BF0CC'
  ctx.fillText(sourceLabel, sourceX + 11, 51.5)

  drawHairline(ctx, padding, headerRuleY, W - padding, headerRuleY)

  // Dominant 32px bold match headline + subtle filter subtitle
  ctx.fillStyle = '#FFFFFF'
  ctx.font = headlineFont
  headlineLines.forEach((line, index) =>
    ctx.fillText(line, padding, headlineTop + (index + 1) * 38),
  )
  ctx.fillStyle = '#9FB2C5'
  ctx.font = scopeFont
  scopeLines.forEach((line, index) =>
    ctx.fillText(line, padding, scopeTop + (index + 1) * 17),
  )

  // 4-column hairline KPI strip with large tabular numerals & exact denominators
  drawHairline(ctx, padding, kpiTop, W - padding, kpiTop)
  drawHairline(ctx, padding, kpiTop + kpiHeight, W - padding, kpiTop + kpiHeight)
  const kpiWidth = contentWidth / kpiItems.length
  kpiItems.forEach((item, index) => {
    const x = padding + index * kpiWidth
    const insetX = index === 0 ? 0 : 20
    if (index > 0) drawHairline(ctx, x, kpiTop + 14, x, kpiTop + kpiHeight - 14)

    ctx.fillStyle = '#9FB2C5'
    ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace'
    ctx.fillText(item.label, x + insetX, kpiTop + 26)

    ctx.fillStyle = item.color
    ctx.font = '700 38px "Outfit", system-ui, sans-serif'
    ctx.fillText(item.value, x + insetX, kpiTop + 69)

    ctx.fillStyle = 'rgba(159, 178, 197, 0.85)'
    ctx.font = '400 11px "JetBrains Mono", ui-monospace, monospace'
    ctx.fillText(item.sub, x + insetX, kpiTop + 92)
  })

  // 2-Column Editorial Body
  drawHairline(ctx, W / 2, bodyTop, W / 2, bodyTop + bodyHeight)

  // Left Column: Hold Tendencies + avg contact time & phase split
  ctx.fillStyle = '#6BF0CC'
  ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace'
  ctx.fillText('TOP HOLD TENDENCIES', leftX, bodyTop + 14)

  ctx.fillStyle = '#FBBF24'
  ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace'
  ctx.fillText(`AVG CONTACT · ${formatContactProfileLine(rounds)}`, leftX, bodyTop + 42)

  let holdY = bodyTop + 66
  if (holdRows.length === 0) {
    drawWrappedText(
      ctx,
      wrapCanvasLines(ctx, 'No Operator hold tendencies match the current filters.', columnWidth),
      leftX,
      holdY + 16,
      20,
      '#9FB2C5',
      '500 14px "Manrope", system-ui, sans-serif',
    )
  } else {
    holdRows.forEach((row, index) => {
      drawWrappedText(ctx, row.areaLines, leftX, holdY + 15, 18, '#E7F2FF', holdLabelFont)

      ctx.fillStyle = '#6BF0CC'
      ctx.font = '700 13px "JetBrains Mono", ui-monospace, monospace'
      ctx.textAlign = 'right'
      ctx.fillText(`${row.pct}%`, leftX + columnWidth, holdY + 15)
      ctx.textAlign = 'start'

      const barY = holdY + row.areaHeight + holdBarOffsetY
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)'
      ctx.fillRect(leftX, barY, columnWidth, holdBarHeight)
      ctx.fillStyle = '#6BF0CC'
      ctx.fillRect(
        leftX,
        barY,
        (columnWidth * Math.max(0, Math.min(100, row.pct))) / 100,
        holdBarHeight,
      )

      drawWrappedText(
        ctx,
        row.phaseLines,
        leftX,
        barY + holdBarHeight + holdBarToPhaseGap,
        holdPhaseLineHeight,
        '#9FB2C5',
        holdMetaFont,
      )
      holdY += row.height
      if (index < holdRows.length - 1) {
        drawHairline(ctx, leftX, holdY - 10, leftX + columnWidth, holdY - 10)
      }
    })
  }

  // Right Column: Hero-Drop Rows (portraits + weapon swap silhouettes) + Counter-Play Callouts
  ctx.fillStyle = '#FBBF24'
  ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace'
  ctx.fillText(`HERO-DROPS · ${drops.length} ${drops.length === 1 ? 'EVENT' : 'EVENTS'}`, rightX, bodyTop + 14)

  let heroY = bodyTop + 34
  if (drops.length === 0) {
    ctx.fillStyle = '#9FB2C5'
    ctx.font = '500 13px "Manrope", system-ui, sans-serif'
    ctx.fillText('No Hero-Drop events match the current filters.', rightX, heroY + 16)
    heroY += 34
  } else {
    drops.forEach((round, index) => {
      const drop = round.heroDrop
      const visual = dropAssets[index]
      const rowY = heroY + index * dropRowHeight
      const droppedName = drop.droppedWeapon || 'Operator'
      const keptName = drop.keptWeapon || 'Classic'

      drawCircularPortrait(ctx, visual.portrait, rightX, rowY + 6, 36, drop.dropperAgent)

      const textMaxW = columnWidth - 47 - 156
      ctx.fillStyle = '#E7F2FF'
      ctx.font = '600 13px "Manrope", system-ui, sans-serif'
      ctx.fillText(
        getClippedSingleLine(
          ctx,
          `R${round.roundNumber} · ${drop.dropperName || 'Unknown'} (${drop.dropperAgent || 'Agent'})`,
          textMaxW,
        ),
        rightX + 47,
        rowY + 21,
      )
      ctx.fillStyle = '#9FB2C5'
      ctx.font = '400 11px "Manrope", system-ui, sans-serif'
      ctx.fillText(
        getClippedSingleLine(ctx, `Anchors ${drop.dropperArea || 'area unavailable'}`, textMaxW),
        rightX + 47,
        rowY + 38,
      )

      // Crisp properly proportioned Operator -> Kept Weapon silhouettes flipped right
      const droppedBoxW = 64
      const keptBoxW = isLargerWeapon(keptName) ? 54 : 38
      const arrowGap = 20
      const swapTotalW = droppedBoxW + arrowGap + keptBoxW
      const droppedX = rightX + columnWidth - swapTotalW
      const keptX = droppedX + droppedBoxW + arrowGap
      const weaponY = rowY + 10
      const weaponH = 22

      drawWeaponAsset(ctx, visual.droppedImage, droppedX, weaponY, droppedBoxW, weaponH, droppedName, {
        flipX: true,
      })

      ctx.fillStyle = '#6C849C'
      ctx.font = '600 11px "Manrope", system-ui, sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('→', droppedX + droppedBoxW + arrowGap / 2, weaponY + weaponH / 2 + 4)

      drawWeaponAsset(ctx, visual.keptImage, keptX, weaponY, keptBoxW, weaponH, keptName, {
        flipX: true,
      })

      ctx.fillStyle = '#7D94AB'
      ctx.font = '500 8px "JetBrains Mono", ui-monospace, monospace'
      ctx.fillText(droppedName.toUpperCase(), droppedX + droppedBoxW / 2, weaponY + weaponH + 12)
      ctx.fillText(keptName.toUpperCase(), keptX + keptBoxW / 2, weaponY + weaponH + 12)
      ctx.textAlign = 'start'
    })
    heroY += drops.length * dropRowHeight
  }

  const calloutHeaderY = heroY + 14
  drawHairline(ctx, rightX, calloutHeaderY - 10, rightX + columnWidth, calloutHeaderY - 10)
  ctx.fillStyle = '#6BF0CC'
  ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace'
  ctx.fillText(`COUNTER-PLAY GAMEPLAN · ${calloutRows.length} UNIQUE`, rightX, calloutHeaderY + 8)

  let calloutY = calloutHeaderY + 24
  if (calloutRows.length === 0) {
    drawWrappedText(
      ctx,
      wrapCanvasLines(ctx, 'No counter-play callouts match the current filters.', columnWidth - 16),
      rightX + 12,
      calloutY + 14,
      18,
      '#9FB2C5',
      '500 13px "Manrope", system-ui, sans-serif',
    )
  } else {
    calloutRows.forEach((item) => {
      const itemColor =
        normalized(item.strategyType) === 'exploit_weak_anchor' ? '#FBBF24' : '#6BF0CC'
      ctx.fillStyle = itemColor
      ctx.fillRect(rightX, calloutY + 2, 3, item.height - 12)
      const metaEnd = drawWrappedText(
        ctx,
        item.metaLines,
        rightX + 12,
        calloutY + 10,
        14,
        itemColor,
        calloutMetaFont,
      )
      drawWrappedText(ctx, item.textLines, rightX + 12, metaEnd + 4, 18, '#E7F2FF', calloutFont)
      calloutY += item.height
    })
  }

  // Footer
  drawHairline(ctx, padding, footerY - 18, W - padding, footerY - 18)
  ctx.fillStyle = '#6C849C'
  ctx.font = '400 11px "Manrope", system-ui, sans-serif'
  ctx.fillText(
    'Generated locally by Parallax · Zero backend upload · Unofficial fan project; not endorsed by Riot Games.',
    padding,
    footerY,
  )

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Unable to rasterize PNG brief.'))
        return
      }
      resolve(blob)
    }, 'image/png')
  })
}

export async function downloadPngBrief(params) {
  const blob = await renderPngBriefBlob(params)
  const filename = buildBriefFilename(params.matchData, params.filters, 'png')
  triggerBlobDownload(blob, filename)
  return filename
}
