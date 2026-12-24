function sanitizeSlug(value, fallback = 'all') {
  if (typeof value !== 'string' || !value.trim()) return fallback
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || fallback
}

function formatSec(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '—'
  const whole = Math.floor(sec)
  const mins = Math.floor(whole / 60)
  const rem = whole % 60
  return `${mins}:${String(rem).padStart(2, '0')}`
}

function resolveDisplayKpis(kpis, filteredRounds) {
  const hasRounds = Array.isArray(filteredRounds) && filteredRounds.length > 0
  if (!hasRounds || !kpis) {
    return {
      buyRate: '—',
      buyRateSub: kpis?.totalSideRounds > 0 ? `0/${kpis.totalSideRounds} rds` : '—',
      duelWin: '—',
      duelWinSub: '—',
      avgKills: '—',
      avgKillsSub: '—',
      opDeathLoss: '—',
      opDeathLossSub: '—',
      lossHigh: false,
    }
  }
  const totalSideRounds = Number.isFinite(kpis.totalSideRounds) ? kpis.totalSideRounds : 0
  const totalOpRounds = Number.isFinite(kpis.totalOpRounds) ? kpis.totalOpRounds : filteredRounds.length
  const duelsFought = Number.isFinite(kpis.duelsFought) ? kpis.duelsFought : 0
  const duelWins = Number.isFinite(kpis.duelWins) ? kpis.duelWins : 0
  const totalKills = Number.isFinite(kpis.totalKills) ? kpis.totalKills : 0
  const opDeaths = Number.isFinite(kpis.opDeaths) ? kpis.opDeaths : 0
  const opDeathLosses = Number.isFinite(kpis.opDeathLosses) ? kpis.opDeathLosses : 0

  const buyRate =
    totalSideRounds > 0 && Number.isFinite(kpis.buyRatePct) ? `${kpis.buyRatePct}%` : '—'
  const buyRateSub = totalSideRounds > 0 ? `${totalOpRounds}/${totalSideRounds} rds` : '—'

  const duelWin =
    duelsFought > 0 && Number.isFinite(kpis.duelWinPct) ? `${kpis.duelWinPct}%` : '—'
  const duelWinSub = duelsFought > 0 ? `${duelWins}/${duelsFought} duels` : '—'

  const avgKills =
    totalOpRounds > 0 && Number.isFinite(kpis.avgKills) ? `${kpis.avgKills}` : '—'
  const avgKillsSub = totalOpRounds > 0 ? `${totalKills}k / ${totalOpRounds} rds` : '—'

  const opDeathLoss =
    opDeaths > 0 && Number.isFinite(kpis.opDeathLossPct) ? `${kpis.opDeathLossPct}%` : '—'
  const opDeathLossSub = opDeaths > 0 ? `${opDeathLosses}/${opDeaths} deaths` : '—'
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

function formatDropWeaponShort(weapon) {
  if (!weapon || typeof weapon !== 'string') return 'Op'
  return weapon.trim().toLowerCase() === 'operator' ? 'Op' : weapon.trim()
}

function formatHeroDropSentence(round) {
  const drop = round?.heroDrop
  if (!drop) return ''
  const dropped = formatDropWeaponShort(drop.droppedWeapon)
  const kept = drop.keptWeapon || 'Sidearm'
  const areaSuffix = drop.dropperArea ? ` on ${drop.dropperArea}` : ''
  return `${drop.dropperName} (${drop.dropperAgent}) dropped ${dropped}, kept ${kept}${areaSuffix}`
}

function formatTopAnglesLine(macroTendency) {
  const angles = Array.isArray(macroTendency?.topAngles) ? macroTendency.topAngles : []
  if (angles.length === 0) return '—'
  return angles.map((item) => `${item.area} ${item.pct}%`).join(' · ')
}

function formatContactProfileLine(macroTendency) {
  if (!Number.isFinite(macroTendency?.avgContactTimeSec)) return '—'
  const profile = macroTendency?.aggressionProfile
  return profile ? `${macroTendency.avgContactTimeSec}s · ${profile}` : `${macroTendency.avgContactTimeSec}s`
}

function resolveCounterPlayCallout(counterPlay) {
  if (!counterPlay) return 'No specific counter-play callout available for this filter.'
  if (typeof counterPlay.callout === 'string' && counterPlay.callout.trim()) {
    return counterPlay.callout.trim()
  }
  if (typeof counterPlay === 'object') {
    const entries = Object.values(counterPlay).filter(
      (entry) => entry && Array.isArray(entry.utilityCounters) && entry.utilityCounters.length > 0,
    )
    if (entries.length > 0) {
      const first = entries[0].utilityCounters[0]
      return `${first.type} ${first.target} (${first.timing})`
    }
  }
  return 'No specific counter-play callout available for this filter.'
}

export function buildBriefFilename(matchData, filters, ext) {
  const opponent = sanitizeSlug(matchData?.meta?.opponentTeam, 'opponent')
  const mapSlug = sanitizeSlug(filters?.map, 'all-maps')
  const sideSlug = sanitizeSlug(filters?.side, 'all-sides')
  return `parallax-brief-${opponent}-${mapSlug}-${sideSlug}.${ext}`
}

export function buildMarkdownBrief({
  matchData,
  filters,
  kpis,
  macroTendency = null,
  heroDropRounds = [],
  activeCounterPlay = null,
  selectedRound = null,
  filteredRounds = [],
  sniperMap = {},
}) {
  const opponent = matchData?.meta?.opponentTeam || 'Unknown Opponent'
  const isSynthetic = Boolean(matchData?.meta?.isSynthetic)
  const mapLabel = filters?.map && filters.map !== 'ALL' ? filters.map : 'All Maps'
  const sideLabel =
    filters?.side && filters.side !== 'ALL'
      ? filters.side.charAt(0).toUpperCase() + filters.side.slice(1)
      : 'Both Sides'
  const phaseLabel =
    filters?.phase && filters.phase !== 'ALL' ? filters.phase : 'All Phases'
  const economyLabel =
    filters?.economy && filters.economy !== 'ALL' ? filters.economy : 'All Buys'
  const sniperLabel =
    filters?.sniperId && filters.sniperId !== 'ALL'
      ? sniperMap[filters.sniperId]?.name || filters.sniperId
      : 'All Snipers'

  const display = resolveDisplayKpis(kpis, filteredRounds)
  const topAnglesLine = formatTopAnglesLine(macroTendency)
  const contactLine = formatContactProfileLine(macroTendency)
  const weakAnchors = Array.isArray(macroTendency?.weakAnchorAreas)
    ? macroTendency.weakAnchorAreas
    : []

  const lines = [
    `# Parallax — Operator Scouting Brief: ${opponent}`,
    '',
    `- **Source:** ${matchData?.meta?.matchLabel || 'Match Telemetry'}${isSynthetic ? ' (SAMPLE DATA)' : ''}`,
    `- **Scope:** ${mapLabel} · ${sideLabel} · ${sniperLabel} · ${phaseLabel} · ${economyLabel}`,
    `- **Filtered Operator Rounds:** ${filteredRounds.length}`,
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
    '## Macro Tendency',
    '',
    `- **Top Hold Angles:** ${topAnglesLine}`,
    `- **Avg Contact Time:** ${contactLine}`,
  ]

  if (weakAnchors.length > 0) {
    lines.push(
      `- **Weak Anchor Sites:** ${weakAnchors.map((w) => `${w.area} (${w.count})`).join(', ')}`,
    )
  }
  lines.push('')

  if (filteredRounds.length === 0) {
    lines.push('## Round Telemetry', '', 'No Operator rounds match the current filter selection.', '')
  } else {
    lines.push('## Counter-Play Callout', '', `- ${resolveCounterPlayCallout(activeCounterPlay)}`, '')

    if (selectedRound) {
      const sniper = sniperMap[selectedRound.sniperId]
      lines.push(
        `## Active Round — R${selectedRound.roundNumber}`,
        '',
        `- **Sniper:** ${sniper ? `${sniper.name} (${sniper.agent})` : selectedRound.sniperId}`,
        `- **Area:** ${selectedRound.targetArea || '—'} · **Phase:** ${selectedRound.phase || '—'} · **Outcome:** ${selectedRound.outcome || '—'} (${formatSec(selectedRound.timeSec)})`,
      )
      if (selectedRound.heroDrop) {
        lines.push(`- **Hero-Drop:** ${formatHeroDropSentence(selectedRound)}`)
      }
      if (selectedRound.note) {
        lines.push(`- **Note:** ${selectedRound.note}`)
      }
      lines.push('')
    }

    lines.push(`## Hero-Drop Weak Anchors (${heroDropRounds.length})`, '')
    if (heroDropRounds.length === 0) {
      lines.push('No hero-drop rounds on this filter.', '')
    } else {
      heroDropRounds.forEach((round) => {
        lines.push(`- **R${round.roundNumber}:** ${formatHeroDropSentence(round)}`)
      })
      lines.push('')
    }
  }

  lines.push('---', "*Parallax isn't endorsed by Riot Games.*")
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

export function downloadMarkdownBrief(params) {
  const md = buildMarkdownBrief(params)
  const filename = buildBriefFilename(params.matchData, params.filters, 'md')
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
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

function wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 3) {
  const words = String(text || '').split(/\s+/)
  let line = ''
  let linesDrawn = 0
  let curY = y

  for (let i = 0; i < words.length; i += 1) {
    const testLine = line ? `${line} ${words[i]}` : words[i]
    if (ctx.measureText(testLine).width > maxWidth && line) {
      ctx.fillText(line, x, curY)
      linesDrawn += 1
      if (linesDrawn >= maxLines - 1) {
        const remaining = words.slice(i).join(' ')
        let clipped = remaining
        while (ctx.measureText(`${clipped}…`).width > maxWidth && clipped.length > 0) {
          clipped = clipped.slice(0, -1)
        }
        ctx.fillText(clipped.length < remaining.length ? `${clipped}…` : remaining, x, curY + lineHeight)
        return
      }
      line = words[i]
      curY += lineHeight
    } else {
      line = testLine
    }
  }
  if (line) {
    ctx.fillText(line, x, curY)
  }
}

export async function downloadPngBrief(params) {
  const {
    matchData,
    filters,
    kpis,
    macroTendency = null,
    heroDropRounds = [],
    activeCounterPlay = null,
    selectedRound = null,
    filteredRounds = [],
    sniperMap = {},
  } = params

  const W = 1200
  const H = 675
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')

  // Background deep underwater navy gradient
  const bg = ctx.createLinearGradient(0, 0, W, H)
  bg.addColorStop(0, '#021022')
  bg.addColorStop(0.55, '#04182e')
  bg.addColorStop(1, '#06203a')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)

  // Subtle top-right aqua surface glow
  const glow = ctx.createRadialGradient(W * 0.92, -30, 10, W * 0.92, -30, 520)
  glow.addColorStop(0, 'rgba(56, 189, 248, 0.28)')
  glow.addColorStop(0.5, 'rgba(14, 73, 123, 0.14)')
  glow.addColorStop(1, 'rgba(2, 16, 34, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, W, H)

  // Left signature royal-navy vertical accent strip
  const rail = ctx.createLinearGradient(0, 0, 0, H)
  rail.addColorStop(0, '#0c356a')
  rail.addColorStop(1, '#061a36')
  ctx.fillStyle = rail
  ctx.fillRect(0, 0, 20, H)
  ctx.fillStyle = 'rgba(107, 240, 204, 0.45)'
  ctx.fillRect(20, 0, 1, H)

  // Header wordmark
  ctx.fillStyle = '#FFFFFF'
  ctx.font = '700 30px Outfit, system-ui, -apple-system, sans-serif'
  ctx.fillText('parallax', 60, 66)

  // Double-wave mint mark next to wordmark
  ctx.strokeStyle = '#FFFFFF'
  ctx.lineWidth = 2.2
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(182, 54)
  ctx.quadraticCurveTo(190, 47, 197, 54)
  ctx.quadraticCurveTo(204, 61, 211, 54)
  ctx.stroke()
  ctx.strokeStyle = '#6BF0CC'
  ctx.beginPath()
  ctx.moveTo(182, 62)
  ctx.quadraticCurveTo(190, 55, 197, 62)
  ctx.quadraticCurveTo(204, 69, 211, 62)
  ctx.stroke()

  // Opponent title + filter scope
  const opponent = matchData?.meta?.opponentTeam || 'Unknown Opponent'
  const isSynthetic = Boolean(matchData?.meta?.isSynthetic)
  ctx.fillStyle = '#FFFFFF'
  ctx.font = '800 44px Outfit, system-ui, -apple-system, sans-serif'
  ctx.fillText(opponent, 60, 134)

  if (isSynthetic) {
    drawRoundedRect(ctx, W - 196, 44, 136, 30, 15)
    ctx.fillStyle = 'rgba(14, 73, 123, 0.55)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(150, 196, 254, 0.35)'
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.fillStyle = '#A0CAFF'
    ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace'
    ctx.fillText('SAMPLE DATA', W - 170, 63)
  }

  const mapLabel = filters?.map && filters.map !== 'ALL' ? filters.map : 'All Maps'
  const sideLabel =
    filters?.side && filters.side !== 'ALL'
      ? filters.side.charAt(0).toUpperCase() + filters.side.slice(1)
      : 'Both Sides'
  const sniperLabel =
    filters?.sniperId && filters.sniperId !== 'ALL'
      ? sniperMap[filters.sniperId]?.name || filters.sniperId
      : 'All Snipers'
  const phaseLabel =
    filters?.phase && filters.phase !== 'ALL' ? filters.phase : 'All Phases'
  const ecoLabel =
    filters?.economy && filters.economy !== 'ALL' ? filters.economy : 'All Buys'

  ctx.fillStyle = '#9FB2C5'
  ctx.font = '500 18px Manrope, system-ui, -apple-system, sans-serif'
  ctx.fillText(
    `${mapLabel}  ·  ${sideLabel}  ·  ${sniperLabel}  ·  ${phaseLabel}  ·  ${ecoLabel}  ·  ${filteredRounds.length} Op rounds`,
    60,
    170,
  )

  // Thin divider
  ctx.fillStyle = 'rgba(138, 184, 241, 0.18)'
  ctx.fillRect(60, 196, W - 120, 1)

  // 4-Column KPI strip with exact sample-size denominators
  const display = resolveDisplayKpis(kpis, filteredRounds)
  const kpiItems = [
    { label: 'Buy Rate', value: display.buyRate, sub: display.buyRateSub, color: '#FFFFFF' },
    { label: 'Duel Win', value: display.duelWin, sub: display.duelWinSub, color: '#6BF0CC' },
    { label: 'Avg Kills', value: display.avgKills, sub: display.avgKillsSub, color: '#FFFFFF' },
    {
      label: 'Op-Death Loss',
      value: display.opDeathLoss,
      sub: display.opDeathLossSub,
      color: display.lossHigh ? '#F87171' : '#FFFFFF',
    },
  ]

  const cardW = (W - 120 - 54) / 4
  kpiItems.forEach((item, idx) => {
    const x = 60 + idx * (cardW + 18)
    const y = 216
    drawRoundedRect(ctx, x, y, cardW, 114, 14)
    ctx.fillStyle = 'rgba(9, 28, 46, 0.85)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(107, 240, 204, 0.14)'
    ctx.lineWidth = 1
    ctx.stroke()

    ctx.fillStyle = '#9FB2C5'
    ctx.font = '500 14px Manrope, system-ui, -apple-system, sans-serif'
    ctx.fillText(item.label, x + 20, y + 30)

    ctx.fillStyle = item.color
    ctx.font = '800 40px Outfit, system-ui, -apple-system, sans-serif'
    ctx.fillText(item.value, x + 20, y + 76)

    ctx.fillStyle = 'rgba(159, 178, 197, 0.82)'
    ctx.font = '500 13px "JetBrains Mono", ui-monospace, monospace'
    ctx.fillText(item.sub, x + 20, y + 99)
  })

  // Macro Tendency summary strip (Top Hold Angles + Avg Contact / Aggression Profile)
  drawRoundedRect(ctx, 60, 344, W - 120, 44, 10)
  ctx.fillStyle = 'rgba(9, 28, 46, 0.65)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(138, 184, 241, 0.14)'
  ctx.lineWidth = 1
  ctx.stroke()

  const topAnglesText = formatTopAnglesLine(macroTendency)
  const contactText = formatContactProfileLine(macroTendency)
  const clippedAngles =
    topAnglesText.length > 68 ? `${topAnglesText.slice(0, 67)}…` : topAnglesText

  ctx.fillStyle = '#6BF0CC'
  ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace'
  ctx.fillText('TOP ANGLES', 80, 370)

  ctx.fillStyle = '#E7F2FF'
  ctx.font = '500 14px Manrope, system-ui, -apple-system, sans-serif'
  ctx.fillText(clippedAngles, 170, 371)

  const contactLabel = `CONTACT: ${contactText}`
  ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace'
  const cWidth = ctx.measureText(contactLabel).width
  ctx.fillStyle = '#FBBF24'
  ctx.fillText(contactLabel, W - 80 - cWidth, 370)

  // Left lower panel: Counter-play + Active round note
  drawRoundedRect(ctx, 60, 404, 526, 212, 14)
  ctx.fillStyle = 'rgba(9, 28, 46, 0.72)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(138, 184, 241, 0.18)'
  ctx.lineWidth = 1
  ctx.stroke()

  const isExploit =
    typeof activeCounterPlay?.strategyType === 'string' &&
    activeCounterPlay.strategyType.trim().toLowerCase() === 'exploit_weak_anchor'

  ctx.fillStyle = isExploit ? '#FBBF24' : '#6BF0CC'
  ctx.font = '600 13px "JetBrains Mono", ui-monospace, monospace'
  ctx.fillText(
    isExploit ? 'COUNTER-PLAY · EXPLOIT WEAK SITE' : 'COUNTER-PLAY CALLOUT',
    84,
    438,
  )

  ctx.fillStyle = '#FFFFFF'
  ctx.font = '600 20px Manrope, system-ui, -apple-system, sans-serif'
  wrapCanvasText(ctx, resolveCounterPlayCallout(activeCounterPlay), 84, 474, 478, 30, 3)

  if (selectedRound) {
    const sniper = sniperMap[selectedRound.sniperId]
    ctx.fillStyle = '#9FB2C5'
    ctx.font = '500 14px Manrope, system-ui, -apple-system, sans-serif'
    const roundMeta = `Active R${selectedRound.roundNumber} · ${sniper ? `${sniper.name} (${sniper.agent})` : 'Operator'} · ${selectedRound.targetArea || 'Hold'} · ${selectedRound.outcome || 'duel'}`
    wrapCanvasText(ctx, roundMeta, 84, 582, 478, 20, 1)
  } else if (filteredRounds.length === 0) {
    ctx.fillStyle = '#9FB2C5'
    ctx.font = '500 14px Manrope, system-ui, -apple-system, sans-serif'
    ctx.fillText('No matching Operator rounds on this filter combination.', 84, 582)
  }

  // Right lower panel: Hero-Drop Weak Anchors
  drawRoundedRect(ctx, 608, 404, 532, 212, 14)
  ctx.fillStyle = 'rgba(9, 28, 46, 0.72)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(138, 184, 241, 0.18)'
  ctx.lineWidth = 1
  ctx.stroke()

  ctx.fillStyle = '#FBBF24'
  ctx.font = '600 13px "JetBrains Mono", ui-monospace, monospace'
  ctx.fillText(`HERO-DROP WEAK ANCHORS (${heroDropRounds.length})`, 634, 438)

  if (heroDropRounds.length === 0) {
    ctx.fillStyle = '#8FA5BA'
    ctx.font = '500 15px Manrope, system-ui, -apple-system, sans-serif'
    ctx.fillText('No hero-drops recorded on this filter.', 634, 478)
  } else {
    heroDropRounds.slice(0, 4).forEach((round, idx) => {
      const ry = 474 + idx * 36
      ctx.fillStyle = '#6BF0CC'
      ctx.font = '700 14px "JetBrains Mono", ui-monospace, monospace'
      ctx.fillText(`R${round.roundNumber}:`, 634, ry)

      ctx.fillStyle = '#E7F2FF'
      ctx.font = '500 14px Manrope, system-ui, -apple-system, sans-serif'
      wrapCanvasText(ctx, formatHeroDropSentence(round), 676, ry, 444, 18, 1)
    })
  }

  // Footer
  ctx.fillStyle = '#6C849C'
  ctx.font = '400 13px Manrope, system-ui, -apple-system, sans-serif'
  ctx.fillText('Generated locally by Parallax · Zero backend upload', 60, H - 30)
  const disclaimer = "Parallax isn't endorsed by Riot Games."
  const dWidth = ctx.measureText(disclaimer).width
  ctx.fillText(disclaimer, W - 60 - dWidth, H - 30)

  const filename = buildBriefFilename(matchData, filters, 'png')
  await new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Unable to rasterize PNG brief.'))
        return
      }
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)
      resolve()
    }, 'image/png')
  })
}
