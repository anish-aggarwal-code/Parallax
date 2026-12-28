import sampleMatch from './sampleMatch.json'

export const MAX_FILE_BYTES = 25 * 1024 * 1024
const LAST_MATCH_STORAGE_KEY = 'parallax_last_imported_match_v1'
const REQUIRED_ROOT_KEYS = ['meta', 'snipers', 'rounds', 'counterPlan']

/**
 * Guard division against zero or non-finite denominators.
 */
export function safeDivide(numerator, denominator) {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
    return null
  }
  return numerator / denominator
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isCoordInBounds(point) {
  if (!isPlainObject(point)) return false
  return (
    typeof point.x === 'number' &&
    typeof point.y === 'number' &&
    Number.isFinite(point.x) &&
    Number.isFinite(point.y) &&
    point.x >= 0 &&
    point.x <= 100 &&
    point.y >= 0 &&
    point.y <= 100
  )
}

function looksLikeJsonl(text) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (lines.length < 2) return false
  let validLines = 0
  for (let i = 0; i < Math.min(lines.length, 5); i += 1) {
    try {
      const parsed = JSON.parse(lines[i])
      if (isPlainObject(parsed)) validLines += 1
    } catch {
      return false
    }
  }
  return validLines >= 2
}

/**
 * Validate a parsed match_profile JSON object against the locked data contract.
 */
export function validateMatchProfile(data) {
  if (!isPlainObject(data)) {
    return {
      ok: false,
      title: 'Invalid match schema',
      detail: 'Root JSON payload must be an object containing meta, snipers, rounds, and counterPlan.',
    }
  }

  const missingKeys = REQUIRED_ROOT_KEYS.filter((key) => !(key in data))
  if (missingKeys.length > 0) {
    return {
      ok: false,
      title: 'Missing required schema keys',
      detail: `Missing root key(s): ${missingKeys.join(', ')}. See Supported files for the expected match_profile schema.`,
    }
  }

  if (!isPlainObject(data.meta) || !Array.isArray(data.meta.maps) || data.meta.maps.length === 0) {
    return {
      ok: false,
      title: 'Invalid meta section',
      detail: 'meta must be an object with a non-empty maps array.',
    }
  }

  if (!Array.isArray(data.snipers)) {
    return {
      ok: false,
      title: 'Invalid snipers list',
      detail: 'snipers must be an array of Operator player profiles.',
    }
  }

  if (!Array.isArray(data.rounds) || data.rounds.length === 0) {
    return {
      ok: false,
      title: 'No Operator rounds found',
      detail: 'The rounds array is empty. Datasets must contain at least 1 Operator round record.',
    }
  }

  for (let i = 0; i < data.rounds.length; i += 1) {
    const round = data.rounds[i]
    if (!isPlainObject(round)) {
      return {
        ok: false,
        title: 'Invalid round record',
        detail: `Round entry at index ${i} must be an object.`,
      }
    }
    if (!isCoordInBounds(round.position) || !isCoordInBounds(round.sightlineEnd)) {
      return {
        ok: false,
        title: 'Out-of-bounds map coordinates',
        detail: `Round ${round.roundNumber ?? i + 1} has position or sightlineEnd coordinates outside 0–100 bounds.`,
      }
    }
  }

  if (!isPlainObject(data.counterPlan)) {
    return {
      ok: false,
      title: 'Invalid counterPlan section',
      detail: 'counterPlan must be an object keyed by [map]_[side] (e.g., Pearl_defense).',
    }
  }

  return { ok: true, data }
}

/**
 * Parse and validate a raw JSON text string (file contents or pasted JSON).
 */
export function parseAndValidateMatchText(rawText, filename = 'Imported Match.json') {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return {
      ok: false,
      title: 'Empty file or input',
      detail: 'No JSON content was found. Select a non-empty match_profile .json file or paste valid JSON.',
    }
  }

  const byteSize = new Blob([rawText]).size
  if (byteSize > MAX_FILE_BYTES) {
    return {
      ok: false,
      title: 'Input exceeds 25 MB limit',
      detail: `Payload size is ${(byteSize / (1024 * 1024)).toFixed(1)} MB. Maximum supported size is 25 MB.`,
    }
  }

  if (/\.jsonl$/i.test(filename) || looksLikeJsonl(rawText)) {
    return {
      ok: false,
      title: 'Raw GRID .jsonl log detected',
      detail:
        'Convert raw .jsonl logs first with the companion Python parser: python parser/parse_grid.py match.jsonl --team "Team Name" --output match_profile.json',
    }
  }

  let parsed
  try {
    parsed = JSON.parse(rawText)
  } catch {
    return {
      ok: false,
      title: 'Invalid JSON syntax',
      detail: 'Could not parse JSON syntax. See Supported files to verify the expected match_profile structure.',
    }
  }

  const validation = validateMatchProfile(parsed)
  if (!validation.ok) return validation

  return {
    ok: true,
    payload: {
      filename,
      isSample: Boolean(parsed.meta?.isSynthetic),
      importedAt: new Date().toISOString(),
      data: parsed,
    },
  }
}

/**
 * Read, validate, and normalize a File object from file input or drag-and-drop.
 */
export async function importMatchFile(file) {
  if (!file) {
    return {
      ok: false,
      title: 'No file selected',
      detail: 'Choose a .json match telemetry file up to 25 MB.',
    }
  }

  if (/\.jsonl$/i.test(file.name)) {
    return {
      ok: false,
      title: 'Raw GRID .jsonl log detected',
      detail:
        'Parallax imports processed match_profile .json files. Run `python parser/parse_grid.py match.jsonl --team "Team Name" --output match_profile.json` first.',
    }
  }

  const isJsonName = /\.json$/i.test(file.name)
  const isJsonType = !file.type || file.type === 'application/json' || file.type === 'text/json'
  if (!isJsonName && !isJsonType) {
    return {
      ok: false,
      title: 'Unsupported file format',
      detail: `Selected file "${file.name}" is not a .json match profile.`,
    }
  }

  if (file.size === 0) {
    return {
      ok: false,
      title: 'Empty file',
      detail: `"${file.name}" is 0 bytes. Select a valid match_profile .json file.`,
    }
  }

  if (file.size > MAX_FILE_BYTES) {
    return {
      ok: false,
      title: 'File exceeds 25 MB limit',
      detail: `Selected file is ${(file.size / (1024 * 1024)).toFixed(1)} MB. Maximum supported size is 25 MB.`,
    }
  }

  try {
    const text = await file.text()
    return parseAndValidateMatchText(text, file.name)
  } catch {
    return {
      ok: false,
      title: 'File read error',
      detail: 'Unable to read the selected file from disk.',
    }
  }
}

/**
 * Return the built-in synthetic sample match payload.
 */
export function getSampleMatchPayload() {
  return {
    filename: 'parallax-sample-match.json',
    isSample: true,
    importedAt: new Date().toISOString(),
    data: structuredClone(sampleMatch),
  }
}

/**
 * Trigger a UTF-8 JSON download for the built-in sample match.
 */
export function downloadSampleMatchJson(filename = 'sample_match_profile.json') {
  const safeFilename =
    typeof filename === 'string' && filename.trim() ? filename : 'sample_match_profile.json'
  const jsonString = JSON.stringify(sampleMatch, null, 2)
  const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = safeFilename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

/**
 * Persist the last valid imported match payload in browser storage for quick reload.
 */
export function saveLastImportedMatch(payload) {
  if (!payload || !payload.data) return
  try {
    const serialized = JSON.stringify(payload)
    localStorage.setItem(LAST_MATCH_STORAGE_KEY, serialized)
    sessionStorage.setItem(LAST_MATCH_STORAGE_KEY, serialized)
  } catch {
    // Ignore quota or privacy storage restrictions
  }
}

/**
 * Retrieve and re-validate the last imported match payload from browser storage.
 */
export function loadLastImportedMatch() {
  try {
    const raw =
      localStorage.getItem(LAST_MATCH_STORAGE_KEY) ||
      sessionStorage.getItem(LAST_MATCH_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || !parsed.data) return null
    const check = validateMatchProfile(parsed.data)
    if (!check.ok) return null
    return parsed
  } catch {
    return null
  }
}
