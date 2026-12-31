import { randomUUID } from 'node:crypto'
import { uptime } from 'node:os'

const HEAR_MINUTES = 2
const HEAR_MS = HEAR_MINUTES * 60_000
export const HEAR_WORDS = `${HEAR_MINUTES} minutes`
const HOLD_MS = 15_000
const SLEPT_MS = 30_000
const TICK_MS = 1000
const WAITING_TICK_MS = 100

function clocksNow() {
  const both = [Date.now(), performance.now()]
  try {
    return [...both, uptime() * 1000]
  } catch {
    return both
  }
}

export function createWait({ store, log, hearMs = HEAR_MS, holdMs = HOLD_MS, sleptMs = SLEPT_MS, clocks = clocksNow }) {
  const held = new Set()
  let mark = null
  let until = 0
  let last = null
  let timer = null
  let closed = false

  const letGo = open => { for (const end of [...held]) end(open) }

  function begin(why) {
    mark = randomUUID()
    until = performance.now() + hearMs
    log(`hub: ${why}, so it waits to hear from Legan before it answers.`)
    try {
      store.saveWait(mark)
    } catch (error) {
      log(`hub: couldn’t ask Legan’s runner on this computer to say when it has heard from Legan: ${error.message}`)
    }
  }

  function end(line) {
    mark = null
    try { store.clearWait() } catch {}
    log(line)
    letGo(true)
  }

  function look() {
    const now = clocks()
    const slept = last !== null && now.some((at, clock) => at - last[clock] >= sleptMs)
    last = now
    if (slept) begin('this computer slept')
    if (mark === null) return
    if (store.confirmed() === mark) end('hub: Legan was heard, so the hub answers.')
    else if (performance.now() >= until) end(`hub: Legan wasn’t heard for ${Math.round(hearMs / 1000)} seconds, so the hub answers its owner’s computers without it.`)
  }

  function tick() {
    look()
    timer = setTimeout(tick, mark === null ? TICK_MS : WAITING_TICK_MS).unref()
  }

  return {
    start() {
      last = clocks()
      begin('the hub has started')
      tick()
    },
    isOver() {
      if (!closed) look()
      return !closed && mark === null
    },
    held(req) {
      if (closed) return Promise.resolve(false)
      return new Promise(ok => {
        const { socket } = req
        const over = open => {
          clearTimeout(late)
          held.delete(over)
          socket.off('close', left)
          ok(open)
        }
        const left = () => over(false)
        const late = setTimeout(left, holdMs)
        held.add(over)
        socket.once('close', left)
        if (socket.destroyed) left()
      })
    },
    close() {
      if (closed) return
      closed = true
      clearTimeout(timer)
      letGo(false)
      if (mark !== null) try { store.clearWait() } catch {}
    },
  }
}
