import { readFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { isRunnerTest } from './changes.mjs'

const MODULES = 'server/src/modules/'
const CODE = /\.(?:m?js|jsx|tsx?)$/
const TEST = /\.test\.(?:m?js|ts)$/
const PACKAGES = ['runner', 'site', 'cli', 'ci', 'app']

export function packDependencies(text) {
  const deps = []
  let inList = false
  for (const line of text.split('\n')) {
    if (/^dependencies:\s*$/.test(line)) inList = true
    else if (inList && /^\s+-\s+/.test(line)) deps.push(line.replace(/^\s+-\s+/, '').replace(/#.*$/, '').trim())
    else if (inList && line.trim()) inList = false
  }
  const inline = text.match(/^dependencies:\s*\[(.*)\]\s*$/m)
  if (inline) deps.push(...inline[1].split(',').map(d => d.replace(/#.*$/, '').trim()).filter(Boolean))
  return [...new Set(deps)]
}

export function dependents(packs, start) {
  const found = new Set(start)
  for (let grew = true; grew;) {
    grew = false
    for (const [pack, deps] of Object.entries(packs)) {
      if (!found.has(pack) && deps.some(dep => found.has(dep))) {
        found.add(pack)
        grew = true
      }
    }
  }
  return [...found]
}

const packOf = path => {
  if (path.startsWith(MODULES)) return MODULES + path.slice(MODULES.length).split('/')[0]
  if (path.startsWith('server/src/platform/')) return 'server/src/platform'
  if (path.startsWith('server/src/')) return 'server/src'
  return null
}

const serverTests = (files, pack) => files.filter(f => TEST.test(f) && (pack === 'server/src' ? dirname(f) === 'server/src' : f.startsWith(`${pack}/`)))

const nextTo = (files, path) => {
  if (TEST.test(path)) return files.includes(path) ? [path] : []
  const stem = posix.basename(path).replace(/\.[^.]+$/, '')
  const pkg = path.split('/')[0]
  const near = new Set([dirname(path), `${pkg}/test`])
  return files.filter(f => TEST.test(f) && near.has(dirname(f)) && posix.basename(f).replace(TEST, '') === stem)
}

function serverSelection(paths, files, packs, skipped) {
  const related = paths.filter(p => /^(?:server|shared|runner)\//.test(p) && !(isRunnerTest(p) && files.includes(p)))
  if (related.length && related.every(p => p.startsWith('server/src/') && p.endsWith('.test.ts') && files.includes(p))) {
    skipped.push('other server tests: only test files changed in the server')
    return new Set(related)
  }
  const touched = [...new Set(paths.map(packOf).filter(p => p && p !== 'server/src/platform'))]
  const reached = dependents(packs, touched)
  const serverFiles = new Set()
  for (const pack of reached) for (const f of serverTests(files, pack)) serverFiles.add(f)
  for (const path of paths.filter(p => packOf(p) === 'server/src/platform')) {
    const near = nextTo(files, path)
    for (const f of near) serverFiles.add(f)
    skipped.push(`${path}: every module uses the platform, so only ${near.length ? near.join(', ') : 'no test'} ran here`)
  }
  const untouched = Object.keys(packs).filter(p => p.startsWith(MODULES) && !reached.includes(p)).map(p => p.slice(MODULES.length))
  if (touched.length && untouched.length) skipped.push(`server tests of ${untouched.join(', ')}: they do not depend on what changed`)
  for (const path of paths.filter(p => p.startsWith('server/') && !packOf(p) && !p.endsWith('.md'))) skipped.push(`${path}: no module owns it`)
  return serverFiles
}

const readTest = path => readFileSync(join(import.meta.dirname, '..', path), 'utf8')

export function quickPlan(paths, { files, packs, read = readTest, fresh = false }) {
  const typecheck = fresh ? 'bun run --silent typecheck' : 'bun run --silent typecheck --incremental --tsBuildInfoFile ./node_modules/.cache/legan-quick.tsbuildinfo'
  const steps = [
    { name: 'comments', cwd: '.', cmd: 'node ci/comments.mjs' },
    { name: 'checks', cwd: '.', cmd: 'node ci/checks.mjs' },
    { name: 'packs', cwd: 'app', cmd: 'bun run --silent check:boundaries' },
  ]
  if (paths.some(path => /^runner\/(?:[^/]+\.mjs|package\.json|install\/install\.sh)$/.test(path))) {
    steps.unshift({ name: 'runner version', cwd: '.', cmd: 'node runner/install/release-check.mjs' })
  }
  const skipped = []
  const code = paths.filter(p => CODE.test(p) && files.includes(p))
  const app = code.filter(p => p.startsWith('app/'))
  const server = code.filter(p => p.startsWith('server/') || p.startsWith('runner/'))
  if (paths.some(p => p.startsWith('app/'))) steps.push({ name: 'app checks', cwd: 'app', cmd: 'bun run --silent check:tokens && bun run --silent check:icons && bun run --silent check:harness' })
  if (app.length) steps.push({ name: 'app lint', cwd: 'app', cmd: `oxlint ${app.map(p => p.slice(4)).join(' ')}` })
  if (server.length) steps.push({ name: 'server lint', cwd: '.', cmd: `server/node_modules/.bin/oxlint --deny-warnings -c server/oxlint.config.ts ${server.join(' ')}` })
  if (paths.some(p => p.startsWith('server/src/') || p.startsWith('shared/'))) steps.push({ name: 'server tsc', cwd: 'server', cmd: typecheck })
  if (paths.some(p => p.startsWith('app/src/') || p.startsWith('shared/') || p === 'app/tsconfig.json')) steps.push({ name: 'app tsc', cwd: 'app', cmd: typecheck })

  const serverFiles = serverSelection(paths, files, packs, skipped)
  if (serverFiles.size) {
    const ordered = [...serverFiles].sort()
    const sharePostgres = ordered.length > 1 && ordered.some(path => path.includes('/testing/') || read(path).includes('/testing/'))
    const command = sharePostgres ? 'node scripts/test.mjs' : 'node --test'
    steps.push({ name: 'server tests', cwd: 'server', cmd: `${command} ${ordered.map(f => f.slice(7)).join(' ')}` })
  }

  for (const pkg of PACKAGES) {
    const tests = new Set()
    for (const path of paths.filter(p => p.startsWith(`${pkg}/`) && CODE.test(p))) {
      const near = nextTo(files, path)
      if (near.length) near.forEach(f => tests.add(f))
      else skipped.push(`${path}: no test next to it`)
    }
    const cwd = pkg === 'ci' ? '.' : pkg
    const rel = f => (cwd === '.' ? f : f.slice(pkg.length + 1))
    if (tests.size) steps.push({ name: `${pkg} tests`, cwd, cmd: `node --test ${[...tests].sort().map(rel).join(' ')}` })
  }
  return { steps, skipped }
}
