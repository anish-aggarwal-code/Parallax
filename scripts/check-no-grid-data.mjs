#!/usr/bin/env node
/**
 * Repository License Hygiene Guard
 * Ensures no raw GRID telemetry, starter kits, or per-round GRID dumps are tracked in Git.
 */

import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const PROHIBITED_EXTENSIONS = new Set(['.zst', '.jsonl', '.parquet', '.sqlite', '.duckdb'])

const PROHIBITED_PATTERNS = [
  { label: 'stl-hackathon-2026-grid-starter path', regex: /(^|\/)stl-hackathon-2026-grid-starter(\/|$)/i },
  { label: 'raw GRID event stream filename (*events_*_grid*)', regex: /events_[^/]*_grid/i },
  { label: 'raw/parsed MIBR match JSON (*mibr_*.json)', regex: /(^|\/)[^/]*mibr_[^/]*\.json$/i },
  { label: 'local GRID data directory (data-local/)', regex: /(^|\/)data-local(\/|$)/i },
  { label: 'parser/fixtures payload', regex: /^parser\/fixtures\//i },
  { label: 'parser/output JSON payload', regex: /^parser\/output\/.+\.json$/i },
]

function getRepoRoot() {
  return execSync('git rev-parse --show-toplevel', { encoding: 'utf8' }).trim()
}

function getTrackedFiles(repoRoot) {
  const raw = execSync('git ls-files -z', { cwd: repoRoot, encoding: 'utf8' })
  return raw.split('\0').filter(Boolean)
}

function main() {
  const repoRoot = getRepoRoot()
  const tracked = getTrackedFiles(repoRoot)
  const violations = []

  for (const relPath of tracked) {
    const normalized = relPath.replace(/\\/g, '/')
    const lower = normalized.toLowerCase()

    for (const ext of PROHIBITED_EXTENSIONS) {
      if (lower.endsWith(ext)) {
        violations.push({ path: normalized, reason: `prohibited GRID extension (${ext})` })
      }
    }

    for (const rule of PROHIBITED_PATTERNS) {
      if (rule.regex.test(normalized)) {
        violations.push({ path: normalized, reason: rule.label })
      }
    }

    // Also guard against committing non-synthetic raw round telemetry into web/src or web/public
    if (/^web\/(src|public)\/.*\.json$/i.test(normalized)) {
      const absPath = join(repoRoot, normalized)
      if (existsSync(absPath)) {
        try {
          const parsed = JSON.parse(readFileSync(absPath, 'utf8'))
          const isRealNonSynthetic = parsed?.meta?.isSynthetic === false
          const hasRawRounds = Array.isArray(parsed?.rounds) && parsed.rounds.length > 0
          if (isRealNonSynthetic && hasRawRounds) {
            violations.push({
              path: normalized,
              reason: 'real GRID per-round telemetry embedded in web bundle (use aggregate case study JSON only)',
            })
          }
        } catch {
          // Ignore non-object JSON or parse warnings here; build step validates syntax
        }
      }
    }
  }

  if (violations.length > 0) {
    console.error('License hygiene check FAILED — prohibited GRID data tracked in Git:')
    for (const v of violations) {
      console.error(`  - ${v.path} (${v.reason})`)
    }
    process.exit(1)
  }

  console.log(`License hygiene check PASSED (${tracked.length} tracked files checked; 0 GRID artifacts tracked).`)
}

main()
