import { spawnSync } from 'node:child_process'
import { sandboxState } from '../sandbox.mjs'

const MIRRORS = '/etc/apt/apt-mirrors.txt'
const WITHOUT_NEAR_MIRROR = `if [ -f ${MIRRORS} ]; then sudo sed -i '/azure\\.archive/d' ${MIRRORS}; fi`
const TRIES = [{ seconds: 60, first: [] }, { seconds: 90, first: [WITHOUT_NEAR_MIRROR] }]
const isOverTime = ({ status, signal }) => status === 124 || status === 137 || signal === 'SIGKILL'

export const inShell = (commands, seconds, as = ['sudo']) => {
  const [file, ...args] = [...as, 'timeout', '-k', '5', String(seconds), 'bash', '-ec', commands.join('\n')]
  return spawnSync(file, args, { stdio: ['ignore', 2, 2], timeout: (seconds + 10) * 1000, killSignal: 'SIGKILL' })
}

export async function letSandboxStart({ path, sudo = process.env.LEGAN_CHECK_SUDO === '1', look = sandboxState, run = inShell, say = console.error } = {}) {
  const before = await look({ path })
  if (!before) return
  if (!sudo) throw new Error(`${before.problem} Nothing was changed here, because LEGAN_CHECK_SUDO isn’t 1.`)
  if (before.fix.length) {
    const ends = []
    for (const { seconds, first } of TRIES) {
      say(`The sandbox is being set up, try ${ends.length + 1} of ${TRIES.length}, for ${seconds} s at most.`)
      const end = run([...first, 'sudo apt-get update', ...before.fix], seconds)
      if (end.status === 0) break
      ends.push(isOverTime(end) ? `were not done after ${seconds} s` : `ended with ${end.status ?? end.signal ?? end.error?.message}`)
      say(`The commands ${ends.at(-1)}.`)
    }
    if (ends.length === TRIES.length) throw new Error(`The sandbox was not set up: the commands ${ends.join(', and then ')}. What they said is above.`)
  }
  const after = await look({ path })
  if (after) throw new Error(`The sandbox was set up, and it still doesn’t start. ${after.problem}`)
}
