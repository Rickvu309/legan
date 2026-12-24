import { execFileSync, spawn, spawnSync } from 'node:child_process'
const mid = list => list.sort((a, b) => a - b)[list.length >> 1].toFixed(0)
const timed = (work, times = 15) => mid(Array.from({ length: times }, () => { const from = performance.now(); work(); return performance.now() - from }))
const env = { PATH: '/bin:/usr/bin', TZ: 'UTC', LC_ALL: 'C' }
const ps = (...args) => execFileSync('/bin/ps', args, { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const short = ['-A', '-o', 'pid=,ppid=,pgid=,stat=,lstart=']
const long = ['-A', '-Eww', '-o', 'pid=,ppid=,pgid=,stat=,lstart=,command=']
console.log(`lines ${ps(...short).trim().split('\n').length}`)
console.log(`short list ${timed(() => ps(...short))} ms, long list ${timed(() => ps(...long))} ms, one start time ${timed(() => ps('-o', 'lstart=', '-p', String(process.pid)))} ms`)
console.log(`node starts in ${timed(() => spawnSync(process.execPath, ['-e', '0']))} ms`)
const kinds = { sleep: ['/bin/sleep', ['20']], sh: ['/bin/sh', ['-c', 'while :; do sleep 1; done']], bash: ['/bin/bash', ['-c', 'while :; do sleep 1; done']], node: [process.execPath, ['-e', 'setInterval(() => {}, 1000)']], python: ['python3', ['-c', 'import time; time.sleep(20)']] }
const children = Object.entries(kinds).map(([name, [file, args]]) => [name, spawn(file, args, { detached: true, stdio: 'ignore', env: { PATH: process.env.PATH, TIMING_MARK: 'abc-123' } })])
await new Promise(ok => setTimeout(ok, 1500))
const lines = ps(...long).split('\n')
for (const [name, child] of children) {
  const line = lines.find(one => Number(one.trim().split(/\s+/)[0]) === child.pid) ?? ''
  const own = ps('-o', 'pid=,ppid=,pgid=,stat=,lstart=', '-p', String(child.pid)).trimEnd()
  console.log(`${name}: own variable shows ${/ TIMING_MARK=abc-123( |$)/.test(line)}, group is its number ${Number(line.trim().split(/\s+/)[2]) === child.pid}, line "${own}"`)
  process.kill(-child.pid, 'SIGKILL')
}
