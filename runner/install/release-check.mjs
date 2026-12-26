import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { newer } from '../update.mjs'
import { runnerFiles, shipped } from './build.mjs'

const runner = join(import.meta.dirname, '..')
const root = join(runner, '..')
const INSTALLER = 'install/install.sh'

const withoutVersion = text => {
  const { version: _version, ...rest } = JSON.parse(text)
  return JSON.stringify(rest)
}

export function snapshot(names, read) {
  const pkg = read('package.json')
  return {
    version: JSON.parse(pkg).version,
    files: new Map(names.filter(name => shipped(name) || name === INSTALLER).map(name => [name, name === 'package.json' ? withoutVersion(read(name)) : read(name)])),
  }
}

export function unbumped(base, head) {
  const changed = [...new Set([...base.files.keys(), ...head.files.keys()])].filter(name => base.files.get(name) !== head.files.get(name)).sort()
  if (!changed.length || newer(head.version, base.version)) return null
  return changed
}

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

function main() {
  const ref = process.argv[2] ?? 'origin/main'
  const base = git('merge-base', ref, 'HEAD').trim()
  const names = git('ls-tree', '--name-only', `${base}:runner`).split('\n').filter(Boolean).concat(INSTALLER)
  const before = snapshot(names, name => git('show', `${base}:runner/${name}`))
  const now = snapshot([...runnerFiles(), INSTALLER], name => readFileSync(join(runner, name), 'utf8'))
  const changed = unbumped(before, now)
  const at = base.slice(0, 7)
  if (changed) {
    console.error(`The runner files ${changed.join(', ')} changed since ${at}, but runner/package.json says ${now.version}, which is not newer than ${before.version}. Installed runners only move to a newer version, so they would keep the old code. Raise the version in runner/package.json and LATEST_RUNNER_VERSION in server/src/modules/machines/install.ts.`)
    process.exit(1)
  }
  const same = [...now.files].every(([name, text]) => before.files.get(name) === text) && now.files.size === before.files.size
  console.log(same ? `The runner files are the same as at ${at} (version ${before.version} there, ${now.version} here).` : `The runner files changed since ${at}, and the version went from ${before.version} to ${now.version}.`)
}

if (import.meta.main) main()
