import { appendFileSync, readdirSync, readFileSync } from 'node:fs'

const out = process.argv[2]
const read = file => { try { return readFileSync(file, 'utf8') } catch { return '' } }
const booted = Number(/^btime (\d+)$/m.exec(read('/proc/stat'))[1]) * 1000
const offset = Date.now() - booted - Number(read('/proc/uptime').split(' ')[0]) * 1000
const known = new Map()
const say = one => appendFileSync(out, `${JSON.stringify(one)}\n`)
let round = 0
setInterval(() => {
  const now = Date.now()
  round++
  const there = new Set()
  for (const pid of readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue
    const fields = read(`/proc/${pid}/stat`).split(') ').at(-1).split(' ')
    const key = `${pid} ${fields[19]}`
    if (!fields[19] || fields[0] === 'Z') continue
    there.add(key)
    const old = known.get(key)
    if (!old || (!old.kind && old.looks < 4)) {
      const args = read(`/proc/${pid}/cmdline`).split('\0')
      const isClaude = args.includes('stream-json')
      const isCodex = (/(^|\/)codex$/.test(args[0]) || /codex\.js$/.test(args[1] ?? ''))
      const kind = isClaude ? 'claude' : isCodex ? `codex ${args.find(one => ['exec', 'app-server', 'mcp', 'login', 'debug', '--version'].includes(one)) ?? ''}` : null
      const home = read(`/proc/${pid}/environ`).split('\0').find(one => one.startsWith('HOME='))?.slice(5) ?? ''
      known.set(key, { kind, looks: (old?.looks ?? 0) + 1, pid: Number(pid), parent: Number(fields[1]), home: home.split('/').slice(-2).join('/'), start: booted + offset + Number(fields[19]) * 10 })
      if (kind) say({ what: 'began', ...known.get(key) })
    }
    const one = known.get(key)
    if (one.kind && round % 20 === 0) say({ what: 'size', at: now, pid: one.pid, kind: one.kind, home: one.home, kb: Number(/^Pss:\s+(\d+)/m.exec(read(`/proc/${pid}/smaps_rollup`))?.[1] ?? 0) })
  }
  for (const [key, one] of known) if (!there.has(key)) { known.delete(key); if (one.kind) say({ what: 'ended', at: now, pid: one.pid, kind: one.kind, home: one.home, start: one.start }) }
}, 25)
