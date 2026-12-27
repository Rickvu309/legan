import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export const summary = 'ci, site, docs-site and cli pass oxlint correctness and safety checks'
export const fix = 'fix the reported oxlint errors in ci/, site/, docs-site/ or cli/ (run app/node_modules/.bin/oxlint --deny-warnings -c ci/oxlint-scripts.json ci site docs-site cli).'

const TARGETS = ['ci', 'site', 'docs-site', 'cli']

export function lintTargets(root, targets = TARGETS, config = join(root, 'ci/oxlint-scripts.json')) {
  const bin = join(root, 'app/node_modules/.bin/oxlint')
  if (!existsSync(bin)) return ['app/node_modules/.bin/oxlint is missing; run bun install --frozen-lockfile --cwd app']
  const existing = targets.filter(dir => existsSync(join(root, dir)))
  if (!existing.length) return []
  const result = spawnSync(bin, ['--deny-warnings', '-c', config, '-f', 'json', ...existing], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 2 ** 26,
  })
  if (result.status === 0) return []
  try {
    const parsed = JSON.parse(result.stdout || '{}')
    const items = (parsed.diagnostics ?? []).map(d => {
      const span = d.labels?.[0]?.span
      const at = span?.line ? `${d.filename}:${span.line}` : d.filename
      return `${at}  ${d.code}  ${d.message}`
    })
    if (items.length) return items
  } catch {}
  return [(result.stderr || result.stdout || `oxlint exited with ${result.status}`).trim()]
}

export function check({ root }) {
  return lintTargets(root)
}
