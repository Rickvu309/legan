import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { Socket } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'

const dir = process.argv[2]
if (!dir) throw new Error('Pass the data folder to watch.')

function owners(): number[] {
  return execFileSync('ps', ['-A', '-ww', '-o', 'pid=,args='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n')
    .filter(line => line.includes(`/postgres -D ${dir} `) || line.includes(`/initdb --pgdata=${dir} `))
    .map(line => Number.parseInt(line, 10))
}

await new Promise<void>(resolve => {
  new Socket({ fd: 3 }).on('error', () => {}).on('close', () => resolve()).resume()
})

for (let pids = owners(); pids.length > 0; pids = owners()) {
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGINT')
    } catch {}
  }
  await sleep(200)
}
rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
