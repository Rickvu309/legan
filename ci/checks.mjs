import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { localScans } from './clean-files.mjs'
import { mergeBase } from './diff.mjs'
import { reportLaneFailure } from './fail-artifacts.mjs'

const root = resolve(import.meta.dirname, '..')
const folder = join(import.meta.dirname, 'checks')
const names = readdirSync(folder).filter(f => f.endsWith('.mjs') && !f.endsWith('.test.mjs')).map(f => f.slice(0, -4)).sort()

let base = null
let baseError = null
try {
  base = mergeBase(root)
} catch (e) {
  baseError = (e.stderr?.trim() || e.message).split('\n')[0]
}

const cache = localScans(root)
let failed = 0
const failures = []
for (const name of names) {
  const mod = await import(pathToFileURL(join(folder, `${name}.mjs`)))
  const tag = name.padEnd(12)
  if (mod.needsBase && !base) {
    const line = `fail  ${tag}  no merge base with origin/main (${baseError}). Run git fetch origin main, then run this again.`
    console.log(line)
    failures.push({ name, cmd: 'node ci/checks.mjs', output: line })
    failed++
    continue
  }
  const problems = mod.check({ root, base, cache })
  if (!problems.length) {
    console.log(`pass  ${tag}  ${mod.summary}`)
    continue
  }
  failed++
  console.log(`fail  ${tag}  ${mod.summary}`)
  for (const p of problems) console.log(`    ${p}`)
  console.log(`    Fix: ${mod.fix}`)
  failures.push({ name, cmd: 'node ci/checks.mjs', output: [`fail  ${name}  ${mod.summary}`, ...problems, `Fix: ${mod.fix}`].join('\n') })
}
cache?.save()
console.log(failed ? `${failed} of ${names.length} checks failed.` : `All ${names.length} checks passed.`)
if (failed) reportLaneFailure('checks', failures)
process.exit(failed ? 1 : 0)
