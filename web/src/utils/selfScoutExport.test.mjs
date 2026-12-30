import test from 'node:test'
import assert from 'node:assert/strict'

import {
  getSampleMatchPayload,
  getSyntheticSelfScoutDemoPayload,
} from '../data/dataAdapter.js'
import { getPage3Kpis } from './matchAnalytics.js'
import {
  buildBriefFilename,
  buildFullSeriesFilename,
  buildFullSeriesMarkdown,
  buildMarkdownBrief,
  renderPngBriefBlob,
} from './exportBrief.js'
import { formatTakeawaysMarkdown } from './generateTakeaways.js'

test('self-scout Markdown uses internal-audit headings and keeps finite samples', () => {
  const matchData = getSampleMatchPayload().data
  matchData.meta = {
    ...matchData.meta,
    scoutMode: 'self',
    teamName: 'Team Vesper',
  }
  const filters = {
    map: 'Pearl',
    side: 'defense',
    sniperId: 'ALL',
    weaponFilter: 'ALL',
    economyTier: 'ALL',
    timingWindow: 'ALL',
    phase: 'ALL',
    economy: 'ALL',
  }
  const filteredRounds = matchData.rounds.filter(
    (round) => round.map === 'Pearl' && round.side === 'defense',
  )
  const markdown = buildMarkdownBrief({
    matchData,
    filters,
    kpis: getPage3Kpis(matchData, { map: 'Pearl', side: 'defense' }),
    filteredRounds,
    sniperMap: {},
  })

  assert.match(markdown, /^# Self-Scout Report — Team Vesper/m)
  assert.match(markdown, /## Self-Scout Action Plan/)
  assert.match(markdown, /## Opponent Counter-Risk/)
  assert.match(markdown, /## Exposed Anchor Risk/)
  assert.doesNotMatch(markdown, /NaN|Highest-confidence call/)

  const fullSeries = buildFullSeriesMarkdown(matchData)
  assert.match(fullSeries, /^# Self-Scout Report — Team Vesper/m)
  assert.match(fullSeries, /Death Dependency/)
  assert.match(fullSeries, /Round-by-Round Opponent Counter-Risk/)
  assert.match(buildBriefFilename(matchData, filters, 'md'), /team-vesper/)
  assert.match(buildFullSeriesFilename(matchData), /team-vesper/)
})

test('copied self-scout takeaways keep Observed Once separate from primary actions', () => {
  const markdown = formatTakeawaysMarkdown({
    scoutMode: 'self',
    opponentName: 'Cloud9',
    totalRounds: 1,
    takeaways: [
      {
        category: 'PRIMARY HOLD',
        evidenceLabel: 'Emerging · 2 of 2',
        text: 'Predictability risk — vary the setup.',
        isWatchlist: false,
        ci95: { lowerPct: 20, upperPct: 80 },
      },
      {
        category: 'WEAK ANCHOR',
        evidenceLabel: 'Observed once · 1 of 1',
        text: 'Observed once — investigate further in VOD.',
        isWatchlist: true,
      },
    ],
  })

  assert.match(markdown, /^\*\*Self-Scout Report — Cloud9\*\*/m)
  assert.match(markdown, /### Self-Scout Action Plan/)
  assert.match(markdown, /95% CI 20–80%/)
  assert.match(markdown, /### Observed once — investigate further/)
  assert.doesNotMatch(markdown, /Highest-confidence call/)
})

test('Synthetic Self-Scout Demo Markdown and PNG export explicitly label synthetic self-scout demo', async () => {
  const { data } = getSyntheticSelfScoutDemoPayload()
  const pearlAtk = data.rounds.filter((r) => r.map === 'Pearl' && r.side === 'attack')
  const filters = {
    map: 'Pearl',
    side: 'attack',
    sniperId: 'ALL',
    weaponFilter: 'ALL',
    economyTier: 'ALL',
    timingWindow: 'ALL',
    phase: 'ALL',
    economy: 'ALL',
  }
  const kpis = getPage3Kpis(data, { map: 'Pearl', side: 'attack' })
  const md = buildMarkdownBrief({
    matchData: data,
    filters,
    kpis,
    filteredRounds: pearlAtk,
    scoutMode: 'self',
  })

  assert.match(md, /^# \[SYNTHETIC SELF-SCOUT DEMO\] Self-Scout Demo · 2-Match Series — Pearl · Attack/m)
  assert.match(md, /\*\*\[SYNTHETIC DEMO · SELF-SCOUT\]\*\*/)
  assert.match(md, /\*\*Data Source:\*\* Synthetic Demo · Self-Scout/)
  assert.match(md, /## Self-Scout Action Plan/)
  assert.match(md, /### Observed once — investigate further/)
  assert.match(md, /## Exposed Anchor Risk/)
  assert.match(md, /\| Death Dependency \| 100% \| 2 of 2 deaths \|/)
  assert.doesNotMatch(md, /\bNaN\b|Highest-confidence call/)

  const fullMd = buildFullSeriesMarkdown(data)
  assert.match(fullMd, /^# \[SYNTHETIC SELF-SCOUT DEMO\] Self-Scout Report — Self-Scout Demo/m)
  assert.match(fullMd, /\*\*Data Source:\*\* Synthetic Demo · Self-Scout/)
  assert.match(fullMd, /## Pearl — Attack/)
  assert.match(fullMd, /## Ascent — Defense/)
  assert.doesNotMatch(fullMd, /\bNaN\b|Highest-confidence call/)

  assert.equal(buildBriefFilename(data, filters, 'png'), 'parallax-brief-self-scout-demo-pearl-attack.png')
  assert.equal(buildFullSeriesFilename(data), 'parallax-brief-self-scout-demo-full-series.md')

  // Verify PNG canvas rendering executes with explicit synthetic self-scout labels and zero NaN
  const renderedTexts = []
  const origDocument = globalThis.document
  try {
    const gradient = { addColorStop() {} }
    const ctx = {
      font: '',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'round',
      textAlign: 'start',
      scale() {},
      translate() {},
      save() {},
      restore() {},
      beginPath() {},
      closePath() {},
      moveTo() {},
      lineTo() {},
      arc() {},
      arcTo() {},
      bezierCurveTo() {},
      clip() {},
      fill() {},
      stroke() {},
      drawImage() {},
      fillRect() {},
      createLinearGradient: () => gradient,
      createRadialGradient: () => gradient,
      measureText: (str) => ({ width: String(str || '').length * 7 }),
      fillText: (str) => renderedTexts.push(String(str ?? '')),
    }
    globalThis.document = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ctx,
        toBlob: (cb) => cb(new Blob(['png'], { type: 'image/png' })),
      }),
    }
    const blob = await renderPngBriefBlob({
      matchData: data,
      filters,
      kpis,
      filteredRounds: pearlAtk,
      scoutMode: 'self',
    })
    assert.ok(blob)
    const joined = renderedTexts.join('\n')
    assert.match(joined, /SYNTHETIC DEMO · SELF-SCOUT/)
    assert.match(joined, /SYNTHETIC SELF-SCOUT DEMO/)
    assert.match(joined, /DEATH DEPENDENCY/)
    assert.doesNotMatch(joined, /\bNaN\b/)
  } finally {
    globalThis.document = origDocument
  }
})