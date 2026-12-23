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

const changed = (git, from, to) => git('diff', '--name-only', '--no-renames', from, to).split('\n').filter(Boolean)

export function newerOverlapping(git, { base, main, head }) {
  const ours = changed(git, base, head)
  const read = new Map()
  const readOurs = path => read.get(path) ?? read.set(path, git('show', `${head}:${path}`)).get(path)
  const commits = git('log', '--reverse', '--format=%H%x09%s', `${base}..${main}`).split('\n').filter(Boolean)
  return commits.flatMap(line => {
    const [sha, subject] = line.split('\t')
    const reason = overlap(ours, changed(git, `${sha}^`, sha), { readOurs, readTheirs: path => git('show', `${sha}:${path}`) })
    return reason ? [{ sha, subject, reason, pull: subject.match(/\(#(\d+)\)\s*$/)?.[1] ?? null }] : []
  })
}
