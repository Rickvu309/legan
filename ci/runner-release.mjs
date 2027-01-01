import { execFileSync } from 'node:child_process'
import { releaseInput, snapshotAt, unbumped } from '../runner/install/release-check.mjs'
import { newer } from '../runner/restart.mjs'

const INSTALL = 'server/src/modules/machines/install.ts'
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const input = path => path.startsWith('runner/') && releaseInput(path.slice(7))

function thresholds(cwd, ref) {
  if (!git(cwd, 'ls-tree', ref, '--', INSTALL)) return new Map()
  const source = git(cwd, 'show', `${ref}:${INSTALL}`)
  return new Map([...source.matchAll(/^\s*export\s+const\s+(\w+_FROM)\s*(?::\s*string\s*)?=\s*['"`](\d+\.\d+\.\d+)['"`]/gm)].map(([, name, version]) => [name, version]))
}

export function runnerChange(cwd, base, head, paths) {
  const files = paths.some(input)
  const added = []
  if (paths.includes(INSTALL)) {
    const old = thresholds(cwd, base)
    for (const [name, version] of thresholds(cwd, head)) if (!old.has(name)) added.push([name, version])
  }
  if (!files && !added.length) return null
  const candidate = files && snapshotAt(cwd, head)
  return main => {
    const before = snapshotAt(cwd, main)
    const changed = files && unbumped(before, candidate)
    const stale = added.filter(([, version]) => !newer(version, before.version))
    if (!changed && !stale.length) return null
    const taken = git(cwd, 'log', '--first-parent', '-1', '--format=%h %s', '-S', JSON.stringify(before.version), main, '--', 'runner/package.json')
    const next = before.version.replace(/\d+$/, patch => String(Number(patch) + 1))
    const faults = [
      ...(changed ? [`Runner ${candidate.version} changes ${changed.join(', ')}.`] : []),
      ...stale.map(([name, version]) => `${name} starts at ${version}.`),
    ]
    return `${faults.join(' ')} Main already has runner ${before.version} from ${taken}. Use ${next} or newer in runner/package.json, LATEST_RUNNER_VERSION and any new *_FROM constants in ${INSTALL}.`
  }
}

export function mergedRelease(cwd, sha) {
  const parent = `${sha}^1`
  const paths = git(cwd, 'diff', '--name-only', '--no-renames', parent, sha, '--', 'runner', INSTALL).split('\n')
  const problem = runnerChange(cwd, parent, sha, paths)?.(parent)
  if (problem) throw new Error(`Runner release collision at ${sha}. ${problem} Publish a corrective release immediately if this reached main. Installed runners skip reused versions.`)
}

if (import.meta.main) {
  const cwd = process.cwd()
  const commits = git(cwd, 'rev-list', '--first-parent', '--reverse', `${process.argv[2]}..HEAD`, '--', 'runner', INSTALL)
  for (const sha of commits.split('\n').filter(Boolean)) mergedRelease(cwd, sha)
}
