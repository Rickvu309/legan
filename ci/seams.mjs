import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, matchesGlob, posix, resolve } from 'node:path'

const requireApp = createRequire(join(import.meta.dirname, '../app/package.json'))
const { parseSync } = requireApp('oxc-parser')
const YAML = requireApp('yaml')

export const REACHES = {
  site: ['app', 'runner', 'server'],
  ci: ['app', 'runner', 'site'],
  '.agents': ['ci'],
}
const SOURCE = /\.(js|jsx|mjs|cjs|ts|tsx|mts|cts)$/
const COPIED = ['cli/templates/']
const SUFFIXES = ['', '.js', '.jsx', '.mjs', '.ts', '/index.js', '/index.jsx', '/index.ts']
const CALLERS = ['app/src/lib/remote/', 'app/src/lib/agent/agentTransport.js']
const SERVER_CALL = /['"`]\/api(?=[/'"`?])|\bfetch\(/g
const MODE_CALL = /\bremoteMode\(/g
export const TODO = 'ci/seams-todo.json'

const partOf = path => path.includes('/') ? path.slice(0, path.indexOf('/')) : '.'
const readYaml = path => existsSync(path) ? YAML.parse(readFileSync(path, 'utf8')) ?? {} : {}
const literal = text => /^(['"`])([^'"`$]*)\1$/.exec(text.trim())?.[2]

function specifiers(file, src) {
  const { module } = parseSync(file, src)
  return [
    ...module.staticImports.map(i => i.moduleRequest),
    ...module.staticExports.flatMap(e => e.entries.map(x => x.moduleRequest).filter(Boolean)),
    ...module.dynamicImports.map(d => ({ start: d.moduleRequest.start, value: literal(src.slice(d.moduleRequest.start, d.moduleRequest.end)) })),
  ].filter(r => r.value)
}

function packsOf(root, files) {
  const packs = files.filter(f => f === 'pack.yml' || f.endsWith('/pack.yml')).map(f => {
    const dir = posix.dirname(f)
    const { public: door = ['index.ts', 'src/index.ts'] } = readYaml(join(root, f))
    const listed = Array.isArray(door) ? door : Object.values(door).flat()
    return { dir, door: new Set(listed.map(p => posix.join(dir, p))) }
  }).sort((a, b) => b.dir.length - a.dir.length)
  return path => packs.find(p => p.dir === '.' || path.startsWith(p.dir + '/'))
}

export function findSeams({ root, files }) {
  const known = new Set(files)
  const packOf = packsOf(root, files)
  const { include = [], exclude = [] } = readYaml(join(root, 'packwerk.yml'))
  const packwerkReads = f => include.some(g => matchesGlob(f, g)) && !exclude.some(g => matchesGlob(f, g))
  const target = (from, spec) => {
    if (!spec.startsWith('.')) return null
    const base = posix.join(posix.dirname(from), spec.split('?')[0])
    return SUFFIXES.map(s => base + s).find(c => known.has(c)) ?? null
  }
  const found = []
  for (const file of files) {
    if (!SOURCE.test(file) || COPIED.some(c => file.startsWith(c))) continue
    const src = readFileSync(join(root, file), 'utf8')
    const lineAt = offset => src.slice(0, offset).split('\n').length
    const from = partOf(file)
    for (const { value, start } of specifiers(file, src)) {
      const to = target(file, value)
      if (!to) continue
      const into = partOf(to)
      const allowed = REACHES[from] ?? []
      if (into !== from && !allowed.includes(into)) {
        found.push({ rule: 'part', file, line: lineAt(start), message: `${from}/ may not import ${into}/ (${to}); ${from}/ may use ${allowed.length ? allowed.map(p => p + '/').join(', ') : 'only its own files'}, as REACHES in ci/seams.mjs says` })
        continue
      }
      const pack = packOf(to)
      if (!pack || packwerkReads(file) || packOf(file) === pack || pack.door.has(to)) continue
      found.push({ rule: 'privacy', file, line: lineAt(start), message: `${to} is private to ${pack.dir}; import a public file (${[...pack.door].join(', ')}) or list this one under public in ${pack.dir}/pack.yml` })
    }
    if (!file.startsWith('app/src/')) continue
    if (!CALLERS.some(c => file.startsWith(c))) {
      for (const m of src.matchAll(SERVER_CALL)) found.push({ rule: 'server-call', file, line: lineAt(m.index), message: 'only app/src/lib/remote calls the server and only app/src/lib/agent/agentTransport.js calls the local agent worker; use api() or another name from app/src/lib/remote/index.js' })
    }
    if (!file.startsWith('app/src/lib/') && posix.dirname(file) !== 'app/src') {
      for (const m of src.matchAll(MODE_CALL)) found.push({ rule: 'mode', file, line: lineAt(m.index), message: 'only app/src/lib and the app entry ask remoteMode(); ask available(feature) from app/src/lib/available.js, or move the signed-in and demo branches into app/src/lib' })
    }
  }
  return found
}

export function compare(found, todo) {
  const counts = {}
  for (const f of found) (counts[f.rule] ??= {})[f.file] = (counts[f.rule]?.[f.file] ?? 0) + 1
  const fresh = found.filter(f => (counts[f.rule][f.file]) > (todo[f.rule]?.[f.file] ?? 0))
  const stale = Object.entries(todo).flatMap(([rule, byFile]) => Object.entries(byFile)
    .filter(([file, n]) => (counts[rule]?.[file] ?? 0) < n)
    .map(([file, n]) => ({ rule, file, listed: n, now: counts[rule]?.[file] ?? 0 })))
  const lowered = Object.fromEntries(Object.entries(todo).map(([rule, byFile]) => [rule, Object.fromEntries(Object.entries(byFile)
    .map(([file, n]) => [file, Math.min(n, counts[rule]?.[file] ?? 0)]).filter(([, n]) => n > 0))]).filter(([, byFile]) => Object.keys(byFile).length))
  const listed = found.length - fresh.length
  return { fresh, stale, listed, lowered }
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, '..')
  const update = process.argv.includes('--update')
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean)
  const todo = existsSync(join(root, TODO)) ? JSON.parse(readFileSync(join(root, TODO), 'utf8')) : {}
  const found = findSeams({ root, files })
  const { fresh, stale, listed, lowered } = compare(found, todo)
  if (update) {
    writeFileSync(join(root, TODO), JSON.stringify(lowered, null, 2) + '\n')
    console.log(`${TODO} lowered to what the code holds; it never records a new crossing`)
  }
  for (const f of fresh) console.log(`${f.file}:${f.line}  ${f.rule}  ${f.message}`)
  if (!update) for (const s of stale) console.log(`${s.file}  ${s.rule}  stale: ${TODO} lists ${s.listed}, the file has ${s.now}; run node ci/seams.mjs --update`)
  console.log(`${files.filter(f => SOURCE.test(f)).length} files, ${fresh.length} new, ${update ? 0 : stale.length} stale, ${listed} known in ${TODO}`)
  process.exit(fresh.length || (!update && stale.length) ? 1 : 0)
}
