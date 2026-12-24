import { execFileSync } from 'node:child_process'
import { basename } from 'node:path'
import { appendFileSync } from 'node:fs'

const OUT = process.env.WATCH_OUT
const say = line => appendFileSync(OUT, `${line}\n`)
const real = process.kill.bind(process)
const seen = new Map()
export function members(group) {
  const lines = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,pgid=,state=,comm='], { encoding: 'utf8' }).split('\n')
  return lines.map(line => line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/)).filter(m => m && Number(m[3]) === group)
    .map(([, pid, parent, , state, name]) => `pid ${pid} parent ${parent} state ${state} ${basename(name.replace(/^[(-]|\)$/g, ''))}`)
}
process.kill = (pid, signal) => {
  if (!(pid < 0) || signal !== 'SIGKILL') return real(pid, signal)
  const group = -pid
  let one = seen.get(group)
  if (!one) {
    seen.set(group, one = { calls: 0, codes: {} })
    for (const after of [1500, 5000]) setTimeout(() => {
      const left = members(group)
      if (left.length) say(`LEFT after ${after} ms, kills ${one.calls}, codes ${JSON.stringify(one.codes)}: ${left.join(' | ')}`)
    }, after).unref()
  }
  one.calls++
  let code = 'sent'
  try { return real(pid, signal) } catch (error) { code = error.code; throw error } finally {
    one.codes[code] = (one.codes[code] ?? 0) + 1
    say(`KILL ${one.calls === 1 ? 'first' : 'later'} ${code}`)
  }
}
