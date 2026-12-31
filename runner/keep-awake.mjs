import { spawn } from 'node:child_process'

const AGAIN_MS = 60_000
const CAFFEINATE = '/usr/bin/caffeinate'

const whileRunning = pid => ['-s', '-w', String(pid)]

export function createKeepAwake({ log, platform = process.platform, command = CAFFEINATE, pid = process.pid, againMs = AGAIN_MS }) {
  let holding = null
  let triedAt = -Infinity
  let ended = false
  let told = false

  return {
    keep() {
      if (platform !== 'darwin' || ended || holding || performance.now() - triedAt < againMs) return
      triedAt = performance.now()
      const mine = spawn(command, whileRunning(pid), { stdio: 'ignore', env: {} })
      holding = mine
      mine.unref()
      const gone = () => {
        if (holding !== mine) return
        holding = null
        if (ended || told) return
        told = true
        log('The hub couldn’t keep this Mac awake, so it may go to sleep. The hub tries again every minute.')
      }
      mine.once('error', gone)
      mine.once('exit', gone)
    },
    end() {
      ended = true
      holding?.kill()
    },
  }
}

export async function isKeptAwake(pid, run) {
  const { failed, stdout } = await run('ps', ['-axww', '-o', 'args='])
  const asked = ` ${whileRunning(pid).join(' ')}`
  return !failed && stdout.split('\n').some(line => /^(?:\S*\/)?caffeinate /.test(line) && line.trimEnd().endsWith(asked))
}
