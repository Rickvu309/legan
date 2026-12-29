import { existsSync, readdirSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { localScans, scanCache } from './clean-files.mjs'
import { mergeBase } from './diff.mjs'
import { reportLaneFailure } from './fail-artifacts.mjs'

const HEAVY_FIRST = ['persona', 'safe-regex', 'seams', 'text-safety', 'clocks', 'no-secret-leaks', 'db-transactions', 'script-main', 'lint-scripts']

if (!isMainThread) {
  const { root, base, folder, previous } = workerData
  const prevSet = previous ? new Set(previous) : null
  parentPort.on('message', async name => {
    if (name === null) {
      parentPort.close()
      return
    }
    try {
      const mod = await import(pathToFileURL(join(folder, `${name}.mjs`)))
      if (mod.needsBase && !base) {
        parentPort.postMessage({ name, needsBase: true })
        return
      }
      const clean = prevSet ? new Set() : null
      const cache = prevSet ? scanCache(prevSet, clean) : null
      const problems = await mod.check({ root, base, cache })
      parentPort.postMessage({
        name,
        summary: mod.summary,
        fix: mod.fix,
        problems,
        clean: clean ? [...clean] : [],
      })
    } catch (error) {
      parentPort.postMessage({ name, error: error?.stack || error?.message || String(error) })
    }
  })
} else {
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
  const priority = name => {
    const idx = HEAVY_FIRST.indexOf(name)
    return idx === -1 ? HEAVY_FIRST.length : idx
  }
  const queue = [...names].sort((a, b) => priority(a) - priority(b) || a.localeCompare(b))
  const poolSize = Math.min(6, Math.max(1, availableParallelism()), queue.length)
  const results = new Map()
  const previous = cache ? [...cache.previous] : null

  if (poolSize > 0) await new Promise((done, fail) => {
    let active = poolSize
    let settled = false
    const workers = []
    const abort = err => {
      if (settled) return
      settled = true
      for (const worker of workers) worker.terminate()
      fail(err)
    }
    for (let i = 0; i < poolSize; i++) {
      const worker = new Worker(import.meta.filename, { workerData: { root, base, folder, previous } })
      workers.push(worker)
      const next = () => {
        if (queue.length) worker.postMessage(queue.shift())
        else worker.postMessage(null)
      }
      worker.on('message', msg => {
        if (msg.error) {
          abort(new Error(`check ${msg.name} threw:\n${msg.error}`))
          return
        }
        results.set(msg.name, msg)
        if (cache) for (const key of msg.clean ?? []) cache.clean.add(key)
        next()
      })
      worker.on('error', abort)
      worker.on('exit', code => {
        if (code !== 0 && !settled) {
          abort(new Error(`check worker exited with code ${code}`))
          return
        }
        if (--active === 0 && !settled) {
          settled = true
          done()
        }
      })
      next()
    }
  })

  let failed = 0
  const failures = []
  const failedProblems = []
  for (const name of names) {
    const result = results.get(name)
    const tag = name.padEnd(12)
    if (result.needsBase) {
      const line = `fail  ${tag}  no merge base with origin/main (${baseError}). Run git fetch origin main, then run this again.`
      console.log(line)
      failures.push({ name, cmd: 'node ci/checks.mjs', output: line })
      failed++
      continue
    }
    if (!result.problems.length) {
      console.log(`pass  ${tag}  ${result.summary}`)
      continue
    }
    failed++
    console.log(`fail  ${tag}  ${result.summary}`)
    for (const p of result.problems) console.log(`    ${p}`)
    console.log(`    Fix: ${result.fix}`)
    failures.push({ name, cmd: 'node ci/checks.mjs', output: [`fail  ${name}  ${result.summary}`, ...result.problems, `Fix: ${result.fix}`].join('\n') })
    failedProblems.push({ name, problems: result.problems })
  }
  if (failedProblems.length && process.env.GITHUB_ACTIONS === 'true' && existsSync(join(import.meta.dirname, 'annotations.mjs'))) {
    const { emitAnnotations, parseCheckFaults } = await import('./annotations.mjs')
    emitAnnotations(failedProblems.flatMap(({ name, problems }) => parseCheckFaults(problems, { title: name })))
  }
  cache?.save()
  console.log(failed ? `${failed} of ${names.length} checks failed.` : `All ${names.length} checks passed.`)
  if (failed) reportLaneFailure('checks', failures)
  process.exit(failed ? 1 : 0)
}
