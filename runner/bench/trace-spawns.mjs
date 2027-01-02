import childProcess from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { basename } from 'node:path'

const log = process.env.LEGAN_BENCH_SPAWNS
const now = () => performance.timeOrigin + performance.now()
const write = entry => appendFileSync(log, `${JSON.stringify(entry)}\n`)
const said = (file, args) => [basename(String(file)), ...(Array.isArray(args) ? args : [])].join(' ').replace(/\s+/g, ' ').slice(0, 160)

for (const name of ['spawn', 'execFile']) {
  const real = childProcess[name]
  childProcess[name] = function traced(file, args, ...rest) {
    const from = now()
    const child = real.call(this, file, args, ...rest)
    child.once('close', code => write({ from, to: now(), code, command: said(file, args) }))
    return child
  }
}
for (const name of ['spawnSync', 'execFileSync']) {
  const real = childProcess[name]
  childProcess[name] = function traced(file, args, ...rest) {
    const from = now()
    try {
      return real.call(this, file, args, ...rest)
    } finally {
      write({ from, to: now(), sync: true, command: said(file, args) })
    }
  }
}
syncBuiltinESMExports()
