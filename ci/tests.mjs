import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, normalize, relative } from 'node:path'

export const GROUPS = [
  { name: 'ci', folder: 'ci/', globs: ['ci/*.test.mjs', 'ci/nx/*.test.mjs', 'ci/dev/land.test.mjs', 'ci/dev/remote.test.mjs', 'ci/ops/*.test.mjs', 'ci/ops/release/*.test.mjs', 'ci/remote/*.test.mjs', 'ci/checks/*.test.mjs', 'ci/verify/*.test.mjs', 'ci/verify/core/*.test.mjs', 'ci/outcome/*.test.mjs', 'ci/evals/*.test.mjs'] },
  { name: 'skills', folder: '.agents/', globs: ['.agents/skills/*/bin/*.test.mjs'] },
]

export const DEV_TESTS = 'ci/dev/*.test.mjs'

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g
const LITERAL = /['"`]([\w.@-]*[/.][\w./@-]*\.(?:mjs|js|ts|tsx|json|md|yml|steps|html|css))['"`]/g
const FOLDER = /(['"`])((?:\.{1,2}\/)*[\w.-]+(?:\/[\w.-]+)*)\1/g

function expand(root, glob) {
  const [dir, pattern] = [dirname(glob), glob.slice(dirname(glob).length + 1)]
  const dirs = dir.split('/').reduce((found, part) => found.flatMap(base => {
    if (part !== '*') return [join(base, part)]
    const at = join(root, base)
    return existsSync(at) ? readdirSync(at, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => join(base, e.name)) : []
  }), [''])
  const match = new RegExp(`^${pattern.replace(/[\\^$+?.()|[\]{}]/g, '\\$&').replace(/\*/g, '[^/]*')}$`)
  return dirs.flatMap(d => existsSync(join(root, d)) ? readdirSync(join(root, d)).filter(name => match.test(name)).map(name => join(d, name)) : []).sort()
}

const isFolder = path => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

export const isFile = path => {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

const once = make => {
  const kept = new Map()
  return key => {
    if (!kept.has(key)) kept.set(key, make(key))
    return kept.get(key)
  }
}

function treeOf(root) {
  const file = once(path => isFile(join(root, path)))
  const folder = once(path => isFolder(join(root, path)))
  const text = once(path => readFileSync(join(root, path), 'utf8'))
  const imports = once(path => [...text(path).matchAll(IMPORT)].map(([, spec]) => normalize(join(dirname(path), spec))))
  const folders = once(path => [...new Set([...text(path).matchAll(FOLDER)].flatMap(([, , literal]) => [dirname(path), ''].map(base => normalize(join(base, literal)))))]
    .filter(found => !found.startsWith('..') && found !== '.' && folder(found)))
  return { file, text, imports, folders }
}

export function closure(root, start, seen = new Set(), tree = treeOf(root)) {
  if (seen.has(start) || !tree.file(start)) return seen
  seen.add(start)
  if (!/\.(mjs|js)$/.test(start)) return seen
  for (const path of tree.imports(start)) closure(root, path, seen, tree)
  return seen
}

function subject(test, group) {
  const dir = dirname(test)
  const name = test.slice(dir.length + 1).replace(/\.test\.mjs$/, '')
  const own = [`${dir}/${name}.mjs`, `${dir}/${name}/`, `${dir}/${name}.rule.md`]
  if (group.name === 'skills') return [...own, dir.split('/').slice(0, 3).join('/') + '/']
  return dir === 'ci' ? own : [...own, `${dir}/`]
}

export function coverage(root, test, group, tree = treeOf(root)) {
  const files = closure(root, test, new Set(), tree)
  for (const [, literal] of tree.text(test).matchAll(LITERAL)) {
    for (const base of [dirname(test), '']) {
      const path = normalize(join(base, literal))
      if (!path.startsWith('..') && tree.file(path)) closure(root, path, files, tree)
    }
  }
  const folders = new Set()
  const trees = new Set()
  for (const module of files) {
    if (!/\.(mjs|js)$/.test(module)) continue
    for (const path of tree.folders(module)) {
      if (GROUPS.some(g => path.startsWith(g.folder))) folders.add(path + '/')
      else trees.add(path + '/')
    }
  }
  return { covers: [...files, ...folders, ...subject(test, group)], trees: [...trees] }
}

const covers = (entries, path) => entries.some(entry => entry.endsWith('/') ? path.startsWith(entry) : path === entry)

export function testMap(root) {
  const tree = treeOf(root)
  return GROUPS.map(group => ({ ...group, tests: group.globs.flatMap(glob => expand(root, glob)).map(test => ({ test, ...coverage(root, test, group, tree) })) }))
}

export function selectTests(root, paths, reshaped = [], map = testMap(root)) {
  const picked = new Set()
  const why = []
  for (const path of reshaped) {
    if (GROUPS.some(g => path.startsWith(g.folder))) continue
    const walkers = map.flatMap(group => group.tests).filter(t => t.trees.some(tree => path.startsWith(tree))).map(t => t.test)
    if (!walkers.length) continue
    for (const test of walkers) picked.add(test)
    why.push(`${path} was added or deleted, so the ${walkers.length} test${walkers.length === 1 ? '' : 's'} naming a folder that holds it run`)
  }
  for (const group of map) {
    const all = group.tests.map(t => t.test)
    const unmapped = paths.find(path => path.startsWith(group.folder) && !group.tests.some(t => covers(t.covers, path)))
    if (unmapped) {
      for (const test of all) picked.add(test)
      why.push(`${unmapped} is in no ${group.name} test's map, so every ${group.name} test runs`)
      continue
    }
    for (const { test, covers: entries } of group.tests) if (paths.some(path => covers(entries, path))) picked.add(test)
  }
  return { tests: [...picked].sort(), why }
}

export const TEST_GLOBS = GROUPS.flatMap(group => group.globs)

export const testFiles = root => [...new Set(TEST_GLOBS.flatMap(glob => expand(root, glob)))]

if (import.meta.main) {
  const root = join(import.meta.dirname, '..')
  const paths = process.argv.slice(2).map(p => relative(root, join(root, p)))
  console.log(JSON.stringify(selectTests(root, paths), null, 2))
}
