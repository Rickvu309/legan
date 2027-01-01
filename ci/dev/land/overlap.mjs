import { spawnSync } from 'node:child_process'
import { posix } from 'node:path'

const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|@import\s+(?:url\(\s*)?)['"`](\.{1,2}\/[^'"`\n]*)['"`]/g
const CODE = /\.(?:[mc]?[jt]sx?|css)$/
const EXTENSIONS = ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '.cjs', '.json', '.css']

export const specifiers = text => [...text.matchAll(SPECIFIER)].map(m => m[1].split(/[?#]/)[0])

export function targets(from, spec) {
  const base = posix.normalize(posix.join(posix.dirname(from), spec))
  const stem = base.replace(/\.(?:m|c)?jsx?$/, '')
  return [...new Set([base, ...EXTENSIONS.map(ext => base + ext), ...EXTENSIONS.map(ext => stem + ext), ...EXTENSIONS.map(ext => `${base}/index${ext}`)])]
}

function importer(files, others, read) {
  for (const file of files.filter(path => CODE.test(path))) {
    for (const spec of specifiers(read(file))) {
      const hit = targets(file, spec).find(path => others.has(path))
      if (hit) return `${file} imports ${hit}`
    }
  }
  return null
}

export function overlap(ours, theirs, { readOurs, readTheirs }) {
  const [mine, yours] = [new Set(ours), new Set(theirs)]
  const same = ours.find(path => yours.has(path))
  if (same) return `both change ${same}`
  return importer(ours, yours, readOurs) ?? importer(theirs, mine, readTheirs)
}

export const changed = (git, from, to) => git('diff', '--name-only', '--no-renames', from, to).split('\n').filter(Boolean)

function history(git, base, main) {
  const log = git('log', '--reverse', '--format=%x00%H%x09%P%x09%s', '--name-only', '--no-renames', '--no-show-signature', `${base}..${main}`)
  if (!log.startsWith('\0')) throw new Error('Could not read the newer commits on main.')
  return log.slice(1).split('\0').map(entry => {
    const [line, ...files] = entry.split('\n')
    const [sha, parents, subject] = line.split('\t')
    const paths = parents.includes(' ') ? changed(git, `${sha}^`, sha) : files.filter(Boolean)
    return { sha, subject, paths }
  })
}

function batch(names, cwd, env) {
  const input = names.join('\n') + '\n'
  const { status, stdout } = spawnSync('git', ['cat-file', '--batch'], { cwd, env, input, maxBuffer: 16 * 1024 * 1024 })
  const texts = new Map()
  if (status !== 0) return texts
  let at = 0
  for (const name of names) {
    const next = stdout.indexOf(10, at)
    if (next < 0) break
    const header = stdout.toString('utf8', at, next)
    at = next + 1
    if (header === name + ' missing') {
      texts.set(name, '')
      continue
    }
    const blob = /^[0-9a-f]+ blob (\d+)$/.exec(header)
    if (!blob) break
    const end = at + Number(blob[1])
    if (stdout[end] !== 10) break
    texts.set(name, stdout.toString('utf8', at, end).trim())
    at = end + 1
  }
  return texts
}

export function newerOverlapping(git, { base, main, head, cwd, env, ours = changed(git, base, head) }) {
  if (base === main) return []
  const commits = history(git, base, main)
  const names = commits.flatMap(({ sha, paths }) => paths.filter(path => CODE.test(path)).map(path => `${sha}:${path}`))
  const positions = new Map(names.map((name, i) => [name, i]))
  const read = new Map()
  const readOurs = path => read.get(path) ?? read.set(path, git('show', `${head}:${path}`)).get(path)
  let texts = new Map()
  let until = 0
  function readMain(name) {
    const i = positions.get(name)
    if (i >= until) {
      until = i + 64
      texts = batch(names.slice(i, until), cwd, env)
    }
    return texts.get(name) ?? git('show', name)
  }
  return commits.flatMap(({ sha, subject, paths }) => {
    const reason = overlap(ours, paths, { readOurs, readTheirs: path => readMain(`${sha}:${path}`) })
    return reason ? [{ sha, subject, reason, pull: subject.match(/\(#(\d+)\)\s*$/)?.[1] ?? null }] : []
  })
}
