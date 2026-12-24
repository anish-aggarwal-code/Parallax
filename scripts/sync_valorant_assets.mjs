import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ASSET_ROOT = join(PROJECT_ROOT, 'web', 'public', 'assets')
const DATA_ROOT = join(PROJECT_ROOT, 'web', 'src', 'data')
const MAP_NAMES = new Set([
  'Pearl',
  'Ascent',
  'Haven',
  'Bind',
  'Split',
  'Lotus',
  'Abyss',
  'Sunset',
  'Icebox',
  'Breeze',
  'Fracture',
])
const WEAPON_NAMES = [
  'Operator',
  'Sheriff',
  'Classic',
  'Ghost',
  'Frenzy',
  'Shorty',
  'Spectre',
  'Marshal',
  'Outlaw',
]
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const API_ROOT = 'https://valorant-api.com/v1'

function slugify(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '')
}

function normalizeCallout(value) {
  return value
    .toLowerCase()
    .replace(/post[- ]plant/g, '')
    .replace(/[^a-z0-9]/g, '')
}

async function fetchData(endpoint) {
  const response = await fetch(`${API_ROOT}/${endpoint}`)
  if (!response.ok) throw new Error(`API request failed (${response.status}): ${endpoint}`)

  const payload = await response.json()
  if (!Array.isArray(payload.data)) throw new Error(`Unexpected API payload: ${endpoint}`)
  return payload.data
}

async function downloadPng(url, destination) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Asset download failed (${response.status}): ${url}`)

  const bytes = Buffer.from(await response.arrayBuffer())
  if (!PNG_SIGNATURE.equals(bytes.subarray(0, PNG_SIGNATURE.length))) {
    throw new Error(`Asset is not a PNG image: ${url}`)
  }
  await writeFile(destination, bytes)
}

async function forEachConcurrent(items, concurrency, callback) {
  let nextIndex = 0
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const item = items[nextIndex]
      nextIndex += 1
      await callback(item)
    }
  })
  await Promise.all(workers)
}

function mapCallouts(map) {
  if (![map.xMultiplier, map.yMultiplier, map.xScalarToAdd, map.yScalarToAdd].every(Number.isFinite)) {
    throw new Error(`Missing minimap transform values for ${map.displayName}`)
  }

  return map.callouts.map((callout) => {
    const { regionName, superRegionName, location } = callout
    if (typeof regionName !== 'string' || typeof superRegionName !== 'string' || !location) {
      throw new Error(`Invalid callout data for ${map.displayName}`)
    }

    const x = Number(((location.y * map.xMultiplier + map.xScalarToAdd) * 100).toFixed(2))
    const y = Number(((location.x * map.yMultiplier + map.yScalarToAdd) * 100).toFixed(2))
    if (![x, y].every((coordinate) => Number.isFinite(coordinate) && coordinate >= 0 && coordinate <= 100)) {
      throw new Error(`Callout coordinates out of bounds for ${map.displayName}: ${regionName}`)
    }
    return { regionName, superRegionName, x, y }
  })
}

function makeSiteLabels(callouts) {
  const labels = ['A', 'B', 'C'].flatMap((site) => {
    const callout = callouts.find(
      (item) => item.regionName.toLowerCase() === 'site' && item.superRegionName.toLowerCase() === site.toLowerCase(),
    )
    return callout ? [{ label: `${site} Site`, x: callout.x, y: callout.y }] : []
  })
  const midCallouts = callouts.filter(
    (callout) => callout.superRegionName.toLowerCase() === 'mid' || callout.regionName.toLowerCase() === 'mid',
  )

  if (midCallouts.length > 0) {
    const x = midCallouts.reduce((total, callout) => total + callout.x, 0) / midCallouts.length
    const y = midCallouts.reduce((total, callout) => total + callout.y, 0) / midCallouts.length
    labels.push({ label: 'Mid', x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) })
  }
  return labels
}

function getMapPoint(map, mapName, reference, fallbackReference) {
  const aliases = {
    Pearl: { blong: 'B Main', midart: 'A Art', bpillar: 'B Site' },
  }
  const normalizedReference = normalizeCallout(reference || '')
  const aliasedReference = aliases[mapName]?.[normalizedReference] || reference
  const normalizedAliased = normalizeCallout(aliasedReference || '')
  const matches = (candidate, normalizedCandidate) =>
    normalizeCallout(`${candidate.superRegionName} ${candidate.regionName}`) === normalizedCandidate ||
    normalizeCallout(candidate.regionName) === normalizedCandidate

  const point = map.callouts.find((callout) => matches(callout, normalizedAliased))
  if (point) return { x: point.x, y: point.y }

  if (fallbackReference) return getMapPoint(map, mapName, fallbackReference)
  throw new Error(`Could not resolve ${mapName} callout: ${reference}`)
}

function getCounterPlayReferences(calloutText) {
  const utilityMatch = calloutText.match(/(?:smoke|flash|recon|molly)\s+(.+?)\s+at\b/i)
  const repeekMatch = calloutText.match(/re-?peek(?:\s+from)?\s+(.+?)(?:[.!]|$)/i)
  return {
    utility: utilityMatch?.[1]?.trim() || null,
    repeek: repeekMatch?.[1]?.trim() || null,
  }
}

function snapSampleCoordinates(sampleMatch, valorantMaps) {
  for (const round of sampleMatch.rounds) {
    const map = valorantMaps[round.map]
    if (!map) throw new Error(`No synced map data for sample round map: ${round.map}`)

    const references = getCounterPlayReferences(round.counterPlay?.callout || '')
    const position = getMapPoint(map, round.map, round.targetArea)
    const utilityPos = getMapPoint(map, round.map, references.utility, round.targetArea)
    const repeekPos = getMapPoint(map, round.map, references.repeek, round.targetArea)
    round.position = position
    round.sightlineEnd = utilityPos
    round.counterPlay.utilityPos = utilityPos
    round.counterPlay.repeekPos = repeekPos
  }
}

function serializeSampleMatch(sampleMatch) {
  return JSON.stringify(sampleMatch, null, 2)
    .replace(/"maps": \[\n((?:[ \t]+"[^"]+",?\n)+)[ \t]+\]/g, (_, mapLines) => {
      const mapNames = mapLines
        .trim()
        .split('\n')
        .map((line) => line.trim().replace(/,$/, ''))
      return `"maps": [${mapNames.join(', ')}]`
    })
    .replace(/\{\n[ \t]+"x": ([^,\n]+),\n[ \t]+"y": ([^\n]+)\n[ \t]+\}/g, '{ "x": $1, "y": $2 }')
}

async function main() {
  const [apiMaps, apiAgents, apiWeapons] = await Promise.all([
    fetchData('maps'),
    fetchData('agents?isPlayableCharacter=true'),
    fetchData('weapons'),
  ])

  const maps = apiMaps.filter(
    (map) => MAP_NAMES.has(map.displayName) && map.displayIcon && Array.isArray(map.callouts) && map.callouts.length > 0,
  )
  const agents = apiAgents.filter((agent) => agent.isPlayableCharacter && agent.displayIcon)
  const weapons = WEAPON_NAMES.map((name) => {
    const weapon = apiWeapons.find((item) => item.displayName === name)
    if (!weapon) throw new Error(`Weapon missing from API response: ${name}`)
    const image = weapon.killStreamIcon || weapon.displayIcon
    if (!image) throw new Error(`Weapon icon missing from API response: ${name}`)
    return { ...weapon, image }
  })

  const valorantMaps = Object.fromEntries(
    maps.map((map) => {
      const slug = slugify(map.displayName)
      const callouts = mapCallouts(map)
      return [
        map.displayName,
        {
          image: `/assets/maps/${slug}.png`,
          transform: {
            xMultiplier: map.xMultiplier,
            yMultiplier: map.yMultiplier,
            xScalarToAdd: map.xScalarToAdd,
            yScalarToAdd: map.yScalarToAdd,
          },
          callouts,
          siteLabels: makeSiteLabels(callouts),
        },
      ]
    }),
  )
  for (const mapName of MAP_NAMES) {
    if (!valorantMaps[mapName]) throw new Error(`Competitive map unavailable from API: ${mapName}`)
  }

  const valorantAgents = Object.fromEntries(
    agents
      .map((agent) => [agent.displayName, `/assets/agents/${slugify(agent.displayName)}.png`])
      .sort(([left], [right]) => left.localeCompare(right)),
  )
  const valorantWeapons = Object.fromEntries(
    weapons.map((weapon) => [weapon.displayName, `/assets/weapons/${slugify(weapon.displayName)}.png`]),
  )
  const sampleMatchPath = join(DATA_ROOT, 'sampleMatch.json')
  const sampleMatch = JSON.parse(await readFile(sampleMatchPath, 'utf8'))
  snapSampleCoordinates(sampleMatch, valorantMaps)

  const downloads = [
    ...maps.map((map) => ({ url: map.displayIcon, path: join(ASSET_ROOT, 'maps', `${slugify(map.displayName)}.png`) })),
    ...agents.map((agent) => ({ url: agent.displayIcon, path: join(ASSET_ROOT, 'agents', `${slugify(agent.displayName)}.png`) })),
    ...weapons.map((weapon) => ({ url: weapon.image, path: join(ASSET_ROOT, 'weapons', `${slugify(weapon.displayName)}.png`) })),
  ]

  await Promise.all(
    ['maps', 'agents', 'weapons'].map((directory) => mkdir(join(ASSET_ROOT, directory), { recursive: true })),
  )
  await forEachConcurrent(downloads, 6, ({ url, path }) => downloadPng(url, path))

  await Promise.all([
    writeFile(join(DATA_ROOT, 'valorantMaps.json'), `${JSON.stringify(valorantMaps, null, 2)}\n`),
    writeFile(join(DATA_ROOT, 'valorantAgents.json'), `${JSON.stringify(valorantAgents, null, 2)}\n`),
    writeFile(join(DATA_ROOT, 'valorantWeapons.json'), `${JSON.stringify(valorantWeapons, null, 2)}\n`),
    writeFile(sampleMatchPath, `${serializeSampleMatch(sampleMatch)}\n`),
  ])

  console.log(
    `Synced ${maps.length} maps, ${agents.length} agents, and ${weapons.length} weapons; snapped ${sampleMatch.rounds.length} sample rounds.`,
  )
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})