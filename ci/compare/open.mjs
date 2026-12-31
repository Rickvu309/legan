import { readdirSync, readFileSync } from 'node:fs'

const read = file => { try { return readFileSync(file, 'utf8') } catch { return '' } }

export function openPrograms(work) {
  const seconds = Number(read('/proc/uptime').split(' ')[0])
  const found = readdirSync('/proc').filter(name => /^\d+$/.test(name)).flatMap(pid => {
    const args = read(`/proc/${pid}/cmdline`).split('\0')
    if (!args.includes('stream-json')) return []
    const home = read(`/proc/${pid}/environ`).split('\0').find(one => one.startsWith('HOME='))?.slice(5) ?? ''
    const product = ['legan', 't3'].find(name => home.startsWith(`${work}/${name}/`)) ?? 'other'
    const fields = read(`/proc/${pid}/stat`).split(') ').at(-1).split(' ')
    if (fields[0] === 'Z') return []
    return [{ pid: Number(pid), parent: Number(fields[1]), product, age: Math.round(seconds - Number(fields[19]) / 100), args: args.map(one => one.slice(0, 80)).join(' ').slice(0, 1200) }]
  })
  const pids = new Set(found.map(({ pid }) => pid))
  return found.map(one => ({ ...one, isFirst: !pids.has(one.parent) }))
}
