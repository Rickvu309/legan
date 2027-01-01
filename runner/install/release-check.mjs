import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { newer } from '../update.mjs'
import { runnerFiles, shipped } from './build.mjs'

const runner = join(import.meta.dirname, '..')
const root = join(runner, '..')
const INPUTS = ['install/install.sh', 'install/node.json', 'install/build.mjs', 'install/build-v1.mjs']

export const releaseInput = name => (!name.includes('/') && shipped(name)) || INPUTS.includes(name)

const withoutVersion = text => {
  const { version: _version, ...rest } = JSON.parse(text)
  return JSON.stringify(rest)
}

export function snapshot(names, read) {
  const pkg = read('package.json')
  return {
    version: JSON.parse(pkg).version,
    files: new Map(names.filter(name => shipped(name) || INPUTS.includes(name)).map(name => [name, name === 'package.json' ? withoutVersion(read(name)) : read(name)])),
  }
}

export function unbumped(base, head) {
  const changed = [...new Set([...base.files.keys(), ...head.files.keys()])].filter(name => base.files.get(name) !== head.files.get(name)).sort()
  if (!changed.length || newer(head.version, base.version)) return null
  return changed
}

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })

export function snapshotAt(cwd, base) {
  const options = { cwd, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }
  const list = execFileSync('git', ['ls-tree', '-r', '--name-only', `${base}:runner`], options).toString()
  const names = list.split('\n').filter(releaseInput)
  const input = names.map(name => `${base}:runner/${name}\n`).join('')
  const data = execFileSync('git', ['cat-file', '--batch'], { ...options, input })
  const files = new Map()
  let at = 0
  for (const name of names) {
    const next = data.indexOf(10, at)
    const header = /^\w+ blob (\d+)$/.exec(data.toString('ascii', at, next))
    if (!header) throw new Error(`Could not read runner/${name} at ${base}.`)
    const end = next + 1 + Number(header[1])
    if (data[end] !== 10) throw new Error(`Incomplete runner/${name} at ${base}.`)
    files.set(name, data.toString('utf8', next + 1, end))
    at = end + 1
  }
  return snapshot(names, name => files.get(name))
}

function main() {
  const ref = process.argv[2] ?? 'origin/main'
  const base = git('merge-base', ref, 'HEAD').trim()
  const before = snapshotAt(root, base)
  const now = snapshot([...runnerFiles(), ...INPUTS], name => readFileSync(join(runner, name), 'utf8'))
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
