import { randomUUID } from 'node:crypto'
import { linkSync, mkdirSync, readFileSync, readdirSync, rmSync, truncateSync } from 'node:fs'
import { join } from 'node:path'
import { startOfLiving } from './family.mjs'
import { alive, writePrivate } from './home.mjs'

const WAIT_MS = 5000
const AGAIN_MS = 25
const NAME = /^lists\.lock\.(\d+)$/

export class Busy extends Error {}

const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const busy = why => new Busy(`Nothing was saved, because ${why}. Try again.`)

function isFree(file) {
  try {
    const text = readFileSync(file, 'utf8')
    if (!text) return true
    const { pid, start } = JSON.parse(text)
    if (!alive(pid)) return true
    const now = startOfLiving(pid)
    return now === null || (!!start && now !== undefined && start !== now)
  } catch (error) {
    return error.code === 'ENOENT'
  }
}

export function withLists(folder, act, { waitMs = WAIT_MS } = {}) {
  const at = number => join(folder, `lists.lock.${number}`)
  const numbers = () => readdirSync(folder).flatMap(name => NAME.exec(name)?.[1] ?? []).map(Number).sort((a, b) => a - b)
  const mine = join(folder, `lists.${randomUUID()}.tmp`)

  function take() {
    const last = numbers().at(-1) ?? 0
    if (last && !isFree(at(last))) return null
    try {
      linkSync(mine, at(last + 1))
    } catch (error) {
      if (error.code === 'EEXIST') return null
      throw busy(`the lists of this hub couldn’t be locked (${error.code})`)
    }
    if (numbers().at(-1) === last + 1) return last + 1
    rmSync(at(last + 1), { force: true })
    return null
  }

  mkdirSync(folder, { recursive: true, mode: 0o700 })
  writePrivate(mine, { pid: process.pid, start: startOfLiving(process.pid) ?? null })
  let held = null
  try {
    for (const end = performance.now() + waitMs; !(held = take()); pause(AGAIN_MS)) if (performance.now() >= end) throw busy('another Legan process is still changing who may use this hub')
  } finally {
    rmSync(mine, { force: true })
  }
  try {
    for (const number of numbers()) if (number < held) rmSync(at(number), { force: true })
    return act()
  } finally {
    truncateSync(at(held))
  }
}
