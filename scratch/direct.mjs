import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { members } from './watch.mjs'

const count = Number(process.argv[3])
const { runCheck } = await import(pathToFileURL(join(resolve(process.argv[2]), 'runner/checks.mjs')))
const dir = mkdtempSync(join(tmpdir(), 'direct-'))
const watched = process.kill
let calls
process.kill = (pid, signal) => {
  const one = calls?.get(-pid) ?? { codes: [] }
  calls?.set(-pid, one)
  try { const sent = watched(pid, signal); one.codes.push('sent'); return sent } catch (error) { one.codes.push(error.code); throw error }
}
calls = new Map()
const totals = { stopped: 0, late: 0, kills: {}, longest: 0 }
let next = 0
let tick = performance.now()
const gaps = []
setInterval(() => { const now = performance.now(); if (now - tick > 300) gaps.push([tick, now]); tick = now }, 50).unref()
async function one(i) {
  const mark = join(dir, `mark-${i}`)
  const stop = new AbortController()
  const before = new Set(calls.keys())
  const running = runCheck({ file: '/bin/sh', args: ['-c', `touch ${mark}; sleep 8`], cwd: dir, env: process.env }, { log: join(dir, `log-${i}`), timeout: 60000, signal: stop.signal, clean: text => text })
  while (!existsSync(mark)) await new Promise(setImmediate)
  const wait = (i % 20) / 10
  const from = performance.now()
  while (performance.now() - from < wait) ;
  stop.abort()
  const mine = [...calls.keys()].filter(key => !before.has(key)).at(-1)
  const left = []
  const look = setTimeout(() => left.push(...members(mine)), 1500)
  await running
  clearTimeout(look)
  const took = performance.now() - from
  totals.stopped++
  totals.longest = Math.max(totals.longest, took)
  const codes = calls.get(mine)?.codes.join(' ')
  totals.kills[codes] = (totals.kills[codes] ?? 0) + 1
  const now = performance.now()
  const stall = Math.max(now - tick, 0, ...gaps.filter(([start, end]) => end >= from && start <= now).map(([start, end]) => end - start))
  if (took > 1500) {
    totals.late++
    if (left.length) totals.left = (totals.left ?? 0) + 1
    if (took - stall < 1500) totals.explainedByStall = (totals.explainedByStall ?? 0) + 1
    if (totals.late <= 40) console.log(`stop ${i}: ended after ${(took / 1000).toFixed(1)} s, longest stall of this process ${(stall / 1000).toFixed(1)} s, kills ${codes}; ${left.join(' | ') || 'the group was empty'}`)
  }
  rmSync(mark, { force: true })
}
await Promise.all(Array.from({ length: 6 }, async () => { while (next < count) await one(next++) }))
console.log(JSON.stringify(totals, null, 1))
