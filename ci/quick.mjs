import { readFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { SERVER_TIMES, isRunnerTest } from './changes.mjs'
import { scan } from './stories.mjs'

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
  const related = paths.filter(p => p !== SERVER_TIMES && /^(?:server|shared|runner)\//.test(p) && !(isRunnerTest(p) && files.includes(p)))
  if (related.length && related.every(p => p.startsWith('server/src/') && p.endsWith('.test.ts') && files.includes(p))) {
    skipped.push('other server tests: no server code changed outside tests')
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
  if (paths.some(path => /^runner\/(?:[^/]+\.mjs|package\.json|install\/(?:install\.sh|build(?:-v1)?\.mjs|node\.json))$/.test(path))) {
    steps.unshift({ name: 'runner version', cwd: '.', cmd: 'node runner/install/release-check.mjs' })
  }
  const skipped = []
  const code = paths.filter(p => CODE.test(p) && files.includes(p))
  const app = code.filter(p => p.startsWith('app/'))
  const server = code.filter(p => p.startsWith('server/') || p.startsWith('runner/'))
  if (paths.some(p => p.startsWith('app/'))) steps.push({ name: 'app checks', cwd: 'app', cmd: 'bun run --silent check:tokens && bun run --silent check:icons && bun run --silent check:harness' })
  if (app.length) steps.push({ name: 'app lint', cwd: 'app', cmd: `oxlint ${app.map(p => p.slice(4)).join(' ')}` })
  if (server.length) steps.push({ name: 'server lint', cwd: '.', cmd: `server/node_modules/.bin/oxlint --deny-warnings -c server/oxlint.config.ts ${server.join(' ')}` })
  if (paths.some(p => p.startsWith('server/src/') || p.startsWith('shared/') || /^server\/tsconfig\.json$/.test(p))) steps.push({ name: 'server tsc', cwd: 'server', cmd: typecheck })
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
    if (pkg === 'ci' && paths.includes(SERVER_TIMES)) tests.add('ci/server-parts.test.mjs')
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

function loadsRunner(read) {
  const cache = new Map()
  function dependencies(file) {
    if (file.startsWith('runner/')) return null
    let text
    try {
      text = read(file)
    } catch {
      return null
    }
    if (text == null) return null
    const { deps, stars, reexports, dynamic } = scan(text)
    if (dynamic.length) return null
    const calls = []
    for (const match of text.matchAll(/(?<!\.|async )\b(?:require|import)\s*\(\s*(?:(['"`])([^'"`$\n]+)\1\s*[,)])?/g)) {
      if (!match[2]) return null
      calls.push(match[2])
    }
    if (/node:child_process|new Worker\(/.test(text) && /\b(?:spawn|execFile|exec|fork)(?:Sync)?\s*\([^)]*\brunner\b|\bcli\.mjs\b/.test(text)) return null
    const next = []
    const guard = /^server\/src\/platform\/testing\/(index|ends-with-test)\.ts$/.test(file)
    if (!guard && file.startsWith('server/') && /\bENDS_WITH_TEST\b/.test(text)) return null
    for (const [, spec] of text.matchAll(/new URL\(\s*`([^`]+)`\s*,\s*import\.meta\.url/g)) {
      if (!spec.includes('${')) deps.push({ spec, leaf: true })
      else {
        const prefix = spec.split('${')[0]
        const folder = join(dirname(file), dirname(prefix + 'x'))
        if (!prefix.includes('/') || /^(?:\.|\.\.(?:\/.*)?|runner(?:\/.*)?)$/.test(folder)) return null
      }
    }
    const imports = [...deps, ...reexports].filter(d => !d.leaf || /\.(?:[cm]?[jt]sx?|sh)\b/.test(d.spec))
    for (const spec of imports.map(d => d.spec).concat(stars, calls)) {
      if (!spec || /^(?:file:|\/)/.test(spec)) return null
      if (!spec.startsWith('.')) continue
      const target = join(dirname(file), spec.split(/[?#]/)[0])
      if (guard && target === 'runner/test/only-made-up.cjs') continue
      next.push(target)
    }
    return next
  }
  return file => {
    const seen = new Set([file])
    for (const path of seen) {
      if (!cache.has(path)) cache.set(path, dependencies(path))
      const next = cache.get(path)
      if (!next) return true
      for (const dep of next) seen.add(dep)
    }
    return false
  }
}

function testCommand({ name, cmd }) {
  if (!name.endsWith(' tests')) return
  const [node, script, ...files] = cmd.split(' ')
  if (node !== 'node' || !['--test', 'scripts/test.mjs'].includes(script) || !files.length || !files.every(f => TEST.test(f))) throw new Error(`plan mismatch: ${name}`)
  return { command: node + ' ' + script, files }
}

export const testCount = steps => steps.reduce((n, step) => n + (testCommand(step)?.files.length ?? 0), 0)

export function checkParts(steps, { rest, runner }) {
  const units = list => list.flatMap(step => {
    const tests = testCommand(step)
    return (tests ? tests.files.map(file => tests.command + ' ' + file) : [step.cmd]).map(cmd => JSON.stringify([step.name, step.cwd, cmd]))
  }).sort()
  const actual = units([...rest, ...runner])
  if (new Set(actual).size !== actual.length || JSON.stringify(actual) !== JSON.stringify(units(steps))) throw new Error('quick plan mismatch')
}

export function quickParts(steps, read = readTest) {
  const starts = loadsRunner(read)
  const parts = { rest: [], runner: [] }
  for (const step of steps) {
    const tests = testCommand(step)
    if (!tests) {
      parts.rest.push(step)
      continue
    }
    const groups = Object.groupBy(tests.files, file => starts(join(step.cwd, file)) ? 'runner' : 'rest')
    for (const [part, files] of Object.entries(groups)) parts[part].push({ ...step, cmd: tests.command + ' ' + files.join(' ') })
  }
  checkParts(steps, parts)
  return parts
}
