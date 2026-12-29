import { spawnSync } from 'node:child_process'
import { sandboxState } from '../sandbox.mjs'

const inShell = commands => spawnSync('bash', ['-ec', commands.join('\n')], { encoding: 'utf8' })

export async function letSandboxStart({ path, sudo = process.env.LEGAN_CHECK_SUDO === '1', look = sandboxState, run = inShell } = {}) {
  const before = await look({ path })
  if (!before) return
  if (!sudo) throw new Error(`${before.problem} Nothing was changed here, because LEGAN_CHECK_SUDO isn’t 1.`)
  if (before.fix.length) {
    const { status, signal, stdout, stderr } = run(['sudo apt-get update -q', ...before.fix])
    if (status !== 0) throw new Error(`The sandbox was not set up: the commands ended with ${status ?? signal}.\n${stdout}${stderr}`)
  }
  const after = await look({ path })
  if (after) throw new Error(`The sandbox was set up, and it still doesn’t start. ${after.problem}`)
}
