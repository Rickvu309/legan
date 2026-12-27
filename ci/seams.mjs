import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, matchesGlob, posix, resolve } from 'node:path'
import { specifiers } from './parse.mjs'

const requireApp = createRequire(join(import.meta.dirname, '../app/package.json'))
const YAML = requireApp('yaml')

const REGISTRY = 'ci/nx/projects.json'
const OUTSIDE_PROJECTS = { '.agents': ['ci'] }

export const readProjects = root => existsSync(join(root, REGISTRY)) ? JSON.parse(readFileSync(join(root, REGISTRY), 'utf8')).projects : null

export function reachesOf(projects) {
  const rootOf = new Map(projects.map(p => [p.name, p.root]))
  return {
    ...Object.fromEntries(projects.map(p => [p.root, (p.implicitDependencies ?? []).map(dep => rootOf.get(dep)).filter(Boolean)])),
    ...OUTSIDE_PROJECTS,
  }
}

export function partsOf(projects) {
  const roots = projects.map(p => p.root).sort((a, b) => b.length - a.length)
  return path => roots.find(r => path.startsWith(r + '/')) ?? (path.includes('/') ? path.slice(0, path.indexOf('/')) : '.')
}

const OWN_PROJECTS = readProjects(resolve(import.meta.dirname, '..')) ?? []
export const REACHES = reachesOf(OWN_PROJECTS)
const SOURCE = /\.(js|jsx|mjs|cjs|ts|tsx|mts|cts)$/
const COPIED = ['cli/templates/']
const SUFFIXES = ['', '.js', '.jsx', '.mjs', '.ts', '.tsx', '/index.js', '/index.jsx', '/index.ts', '/index.tsx']
const CALLERS = ['app/src/lib/remote/', 'app/src/lib/agent/agentTransport.ts']
const SERVER_CALL = /['"`]\/api(?=[/'"`?])|\bfetch\(/g
const MODE_CALL = /\bremoteMode\(/g
const TEST_FILE = /\.test\.(?:mjs|ts)$/
const NFC_CALL = /\.normalize(?:\?\.)?\(\s*(?:(['"`])NFC\1\s*,?\s*)?\)/g
const NFC_OWNERS = ['server/src/platform/whole.ts', ...['docxText.ts', 'documentLanguage.ts'].map(name => 'server/src/modules/documents/' + name)]
const NFC_IN_TESTS = /\.testkit\.ts$/
const TEST_SIDE = /\.(test|spec|stories)\.[cm]?[jt]sx?$|(^|\/)testing\//

const readYaml = path => existsSync(path) ? YAML.parse(readFileSync(path, 'utf8')) ?? {} : {}

function packsOf(root, files) {
  const packs = files.filter(f => f === 'pack.yml' || f.endsWith('/pack.yml')).map(f => {
    const dir = posix.dirname(f)
    const { public: door = ['index.ts', 'src/index.ts'] } = readYaml(join(root, f))
    const { testing = [], ...faces } = Array.isArray(door) ? { runtime: door } : door
    const files = list => new Set(list.map(p => posix.join(dir, p)))
    return { dir, door: files(Object.values(faces).flat()), testing: files(testing) }
  }).sort((a, b) => b.dir.length - a.dir.length)
  return path => packs.find(p => p.dir === '.' || path.startsWith(p.dir + '/'))
}

export function findSeams({ root, files, projects = readProjects(root) ?? OWN_PROJECTS }) {
  const reaches = reachesOf(projects)
  const partOf = partsOf(projects)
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
    let checkedByPackwerk
    for (const { value, start } of specifiers(file, src)) {
      const to = target(file, value)
      if (!to) continue
      if (TEST_FILE.test(to) && !TEST_SIDE.test(file)) {
        found.push({ rule: 'test-import', file, line: lineAt(start), message: `${to} runs in a narrower set of lanes than production code. Move the shared code out of the test file` })
        continue
      }
      const into = partOf(to)
      const allowed = reaches[from] ?? []
      if (into !== from && !allowed.includes(into)) {
        found.push({ rule: 'part', file, line: lineAt(start), message: `${from}/ may not import ${into}/ (${to}); ${from}/ may use ${allowed.length ? allowed.map(p => p + '/').join(', ') : 'only its own files'}, as ${Object.hasOwn(OUTSIDE_PROJECTS, from) ? 'OUTSIDE_PROJECTS in ci/seams.mjs' : 'implicitDependencies in ci/nx/projects.json'} says` })
        continue
      }
      const pack = packOf(to)
      if (!pack || (checkedByPackwerk ??= packwerkReads(file)) || packOf(file) === pack || pack.door.has(to)) continue
      if (pack.testing.has(to)) {
        if (!TEST_SIDE.test(file)) found.push({ rule: 'privacy', file, line: lineAt(start), message: `${to} is the testing interface of ${pack.dir}; only a test, a story or a file in a testing/ folder may import it, as ts-packwerk says for testing` })
        continue
      }
      found.push({ rule: 'privacy', file, line: lineAt(start), message: `${to} is private to ${pack.dir}; import a public file (${[...pack.door].join(', ')}) or list this one under public in ${pack.dir}/pack.yml` })
    }
    if (file.startsWith('server/src/') && !NFC_OWNERS.includes(file) && !TEST_SIDE.test(file) && !NFC_IN_TESTS.test(file)) {
      for (const m of src.matchAll(NFC_CALL)) found.push({ rule: 'nfc', file, line: lineAt(m.index), message: 'only server/src/platform/whole.ts brings text to NFC; use nfc() from it, so the same word compares as equal everywhere' })
    }
    if (!file.startsWith('app/src/')) continue
    if (!CALLERS.some(c => file.startsWith(c))) {
      for (const m of src.matchAll(SERVER_CALL)) found.push({ rule: 'server-call', file, line: lineAt(m.index), message: 'only app/src/lib/remote calls the server and only app/src/lib/agent/agentTransport.ts calls the local agent worker; use api() or another name from app/src/lib/remote/index.ts' })
    }
    if (!file.startsWith('app/src/lib/') && posix.dirname(file) !== 'app/src') {
      for (const m of src.matchAll(MODE_CALL)) found.push({ rule: 'mode', file, line: lineAt(m.index), message: 'only app/src/lib and the app entry ask remoteMode(); ask available(feature) from app/src/lib/available.ts, or move the signed-in and demo branches into app/src/lib' })
    }
  }
  return found
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, '..')
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean)
  const found = findSeams({ root, files })
  for (const f of found) console.log(`${f.file}:${f.line}  ${f.rule}  ${f.message}`)
  console.log(`${files.filter(f => SOURCE.test(f)).length} files, ${found.length} crossings`)
  process.exit(found.length ? 1 : 0)
}
