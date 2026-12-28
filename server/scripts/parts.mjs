import { globSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

const root = join(import.meta.dirname, '..')
const SECONDS = JSON.parse(readFileSync(join(import.meta.dirname, 'seconds.json'), 'utf8'))
const BYTES_PER_SECOND = 3400
const FILES_AT_ONCE = 3

const testFiles = () => globSync('src/**/*.test.ts', { cwd: root }).map(path => path.replaceAll('\\', '/')).toSorted()

const estimated = new Map()

function secondsOf(path) {
  return SECONDS[path] ?? estimated.get(path)
}

function estimateMissing(files) {
  const missing = files.filter(path => SECONDS[path] === undefined)
  for (const [folder, paths] of Object.entries(Object.groupBy(missing, path => dirname(path)))) {
    const rates = []
    for (const path of files) {
      if (SECONDS[path] === undefined || dirname(path) !== folder) continue
      const bytes = statSync(join(root, path)).size
      if (bytes) rates.push(SECONDS[path] / bytes)
    }
    rates.sort((a, b) => a - b)
    const middle = (rates.length - 1) / 2
    const rate = rates.length ? (rates[Math.floor(middle)] + rates[Math.ceil(middle)]) / 2 : 1 / BYTES_PER_SECOND
    for (const path of paths) estimated.set(path, statSync(join(root, path)).size * rate)
  }
}

function finishOf(paths) {
  const free = Array.from({ length: FILES_AT_ONCE }, () => 0)
  for (const path of paths.toSorted()) free[free.indexOf(Math.min(...free))] += secondsOf(path)
  return Math.max(...free)
}

const total = paths => paths.reduce((sum, path) => sum + secondsOf(path), 0)

function split(files, n) {
  estimateMissing(files)
  const parts = Array.from({ length: n }, () => [])
  const slowestFirst = files.toSorted((a, b) => secondsOf(b) - secondsOf(a) || (a < b ? -1 : 1))
  for (const path of slowestFirst) {
    const costs = parts.map(part => ({ part, finish: finishOf([...part, path]), before: total(part) }))
    costs.reduce((best, cost) => cost.finish < best.finish || (cost.finish === best.finish && cost.before < best.before) ? cost : best).part.push(path)
  }
  return parts
}

export function filesOf(...args) {
  const [k, n] = args.join(' ').match(/^([1-9]\d?)\/([1-9]\d?)$/)?.slice(1).map(Number) ?? []
  const files = k <= n ? split(testFiles(), n)[k - 1] : []
  if (!files.length) throw new Error(`No part "${args.join(' ')}" of the server tests. Name one as k/n, such as 1/5, and no test file with it.`)
  return files
}

if (import.meta.main) process.stdout.write(filesOf(...process.argv.slice(2)).map(path => `${path}\n`).join(''))
