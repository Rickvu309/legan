import { createHash } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs'
import { createServer, connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const MARGIN = 0.4

export function writeWhole(path, text) {
  const part = `${path}.${process.pid}.part`
  const fd = openSync(part, 'w')
  try {
    writeSync(fd, text)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(part, path)
}

export class LimitReached extends Error {
  constructor() {
    super('the spending limit was reached')
  }
}

export function openLedger(path, limit) {
  const items = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).items : []
  const running = new Set()
  let wake = []
  const save = () => writeWhole(path, JSON.stringify({ limit, items }, null, 2))
  const spent = what => items.filter(i => !what || i.what === what).reduce((sum, i) => sum + i.usd, 0)
  const ledger = {
    limit,
    spent,
    left: () => Math.max(0, limit - spent()),
    take(what, usd) {
      if (spent() + usd > limit) throw new LimitReached()
      const item = { what, usd, settled: false }
      items.push(item)
      save()
      running.add(item)
      return item
    },
    settle(item, usd) {
      if (Number.isFinite(usd)) item.usd = usd
      item.settled = true
      running.delete(item)
      save()
      for (const go of wake.splice(0)) go()
    },
    async reserve(what, usd) {
      while (spent() + usd > limit && running.size) await new Promise(go => wake.push(go))
      return ledger.take(what, usd)
    },
  }
  return ledger
}

export function holdLock(name) {
  const hash = createHash('sha256').update(name).digest('hex').slice(0, 32)
  const address = process.platform === 'linux' ? `\0legan-outcome-${hash}` : join(tmpdir(), `legan-outcome-${hash}.sock`)
  return new Promise((ok, fail) => {
    const listen = left => {
      const server = createServer(socket => socket.destroy())
      server.once('error', error => {
        if (error.code !== 'EADDRINUSE' && error.code !== 'EEXIST') return fail(error)
        if (process.platform === 'linux' || left === 0) return ok(null)
        const probe = connect(address)
        probe.once('connect', () => {
          probe.destroy()
          ok(null)
        })
        probe.once('error', () => {
          try {
            unlinkSync(address)
          } catch {}
          listen(left - 1)
        })
      })
      server.listen(address, () => {
        server.unref()
        ok(() => {
          server.close()
          if (process.platform !== 'linux') {
            try {
              unlinkSync(address)
            } catch {}
          }
        })
      })
    }
    listen(1)
  })
}
