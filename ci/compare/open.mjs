import { readdirSync, readFileSync } from 'node:fs'

const read = file => { try { return readFileSync(file, 'utf8') } catch { return '' } }

export function endAll(place) {
  const ended = []
  for (let round = 0; round < 10; round++) {
    const mine = readdirSync('/proc').filter(name => /^\d+$/.test(name) && Number(name) !== process.pid && !/^\S+ \(.*\) Z/.test(read(`/proc/${name}/stat`)) && read(`/proc/${name}/environ`).split('\0').some(one => one.startsWith('HOME=') && `${one.slice(5)}/`.startsWith(`${place}/`)))
    if (!mine.length) return ended
    for (const pid of mine) {
      ended.push(read(`/proc/${pid}/cmdline`).replaceAll('\0', ' ').slice(0, 120))
      try { process.kill(Number(pid), 'SIGKILL') } catch {}
    }
  }
  throw new Error(`Programs of ${place} do not end.`)
}

export function openAgents(root) {
  return readdirSync('/proc').filter(name => /^\d+$/.test(name)).flatMap(pid => {
    const args = read(`/proc/${pid}/cmdline`).split('\0')
    const kind = args.includes('stream-json') ? 'claude' : /(^|\/)codex$/.test(args[0]) ? 'codex' : null
    const home = read(`/proc/${pid}/environ`).split('\0').find(one => one.startsWith('HOME='))?.slice(5) ?? ''
    return kind && `${home}/`.startsWith(`${root}/`) && !/^\S+ \(.*\) Z/.test(read(`/proc/${pid}/stat`)) ? [{ kind, pid: Number(pid), args: args.map(one => one.slice(0, 40)).join(' ').slice(0, 160) }] : []
  })
}

export function openPrograms(work, names) {
  const seconds = Number(read('/proc/uptime').split(' ')[0])
  const found = readdirSync('/proc').filter(name => /^\d+$/.test(name)).flatMap(pid => {
    const args = read(`/proc/${pid}/cmdline`).split('\0')
    if (!args.includes('stream-json')) return []
    const home = read(`/proc/${pid}/environ`).split('\0').find(one => one.startsWith('HOME='))?.slice(5) ?? ''
    const product = names.find(name => home.startsWith(`${work}/${name}/`)) ?? 'other'
    const fields = read(`/proc/${pid}/stat`).split(') ').at(-1).split(' ')
    if (fields[0] === 'Z') return []
    return [{ pid: Number(pid), parent: Number(fields[1]), product, age: Math.round(seconds - Number(fields[19]) / 100), args: args.map(one => one.slice(0, 80)).join(' ').slice(0, 1200) }]
  })
  const pids = new Set(found.map(({ pid }) => pid))
  return found.map(one => ({ ...one, isFirst: !pids.has(one.parent) }))
}
