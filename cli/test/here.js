import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { availableParallelism } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { format } from 'node:util'

const cli = resolve(import.meta.dirname, '..')

let calls = 0

export async function runHere(cwd, ...args) {
  const { argv, exitCode } = process
  const { log, error } = console
  const back = process.cwd()
  const out = { stdout: '', stderr: '' }
  const keep = stream => (...values) => { out[stream] += format(...values) + '\n' }
  try {
    process.chdir(cwd)
    process.argv = [process.execPath, cli, ...args]
    process.exitCode = undefined
    console.log = keep('stdout')
    console.error = keep('stderr')
    await import(pathToFileURL(join(cli, 'legan-ds.js')).href + '?call=' + ++calls)
    return { status: process.exitCode ?? 0, ...out }
  } finally {
    Object.assign(console, { log, error })
    process.exitCode = exitCode
    process.argv = argv
    process.chdir(back)
  }
}

function parsed({ status, stdout, stderr }) {
  assert.equal(status, 0, stderr)
  return JSON.parse(stdout)
}

function refused({ status, stdout, stderr }, pattern, args) {
  assert.equal(status, 1, args.join(' '))
  assert.equal(stdout, '')
  assert.match(JSON.parse(stderr).error, pattern)
}

export const jsonHere = async (cwd, ...args) => parsed(await runHere(cwd, ...args, '--json'))

export const failsHere = async (cwd, pattern, ...args) => refused(await runHere(cwd, ...args, '--json'), pattern, args)

export function lanes(cwd) {
  const count = Math.min(8, Math.max(1, availableParallelism() - 1))
  const queues = Array.from({ length: count }, () => [])
  let next = 0
  const run = (...args) => new Promise((resolve, reject) => queues[next++ % count].push({ args, resolve, reject }))
  return {
    run,
    json: async (...args) => parsed(await run(...args, '--json')),
    fails: async (pattern, ...args) => refused(await run(...args, '--json'), pattern, args),
    start() {
      for (const queue of queues) {
        const settle = (error, results) => queue.forEach(({ resolve, reject }, i) => error ? reject(error) : resolve(results[i]))
        const child = execFile(process.execPath, [join(import.meta.dirname, 'lane.js'), cwd], { encoding: 'utf8', maxBuffer: 2 ** 26 }, (error, stdout) =>
          settle(error, error ? null : JSON.parse(stdout)))
        child.stdin.end(JSON.stringify(queue.map(({ args }) => args)))
      }
    },
  }
}
