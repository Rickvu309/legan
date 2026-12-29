import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { signedInNow } from '../accounts.mjs'
import { fakeGrok } from './fake-agents.mjs'
import { setup, withEnv } from './harness.mjs'
import { stands, through } from './open-wall.mjs'

export const UNIX = { skip: process.platform === 'win32' && 'Grok Build is not offered on Windows' }

export async function withGrok(t, { knownAgents = ['claude', 'codex', 'grok'], ...backend } = {}) {
  const ctx = await setup(t, { backend: { knownAgents, ...backend } })
  const signedInAt = join(ctx.dir, 'grok-sign-in', 'auth.json')
  mkdirSync(dirname(signedInAt))
  writeFileSync(signedInAt, '{}')
  withEnv(t, { GROK_AUTH_PATH: signedInAt, HOME: join(ctx.dir, 'person') })
  ctx.commands.grok = fakeGrok(ctx.dir)
  const signIn = await signedInNow('grok', { command: ctx.commands.grok, home: ctx.home, own: true })
  rmSync(join(ctx.dir, 'grok.starts'), { force: true })
  const queue = ctx.backend.queueRun
  ctx.backend.queueRun = spec => queue({ ...(spec.agent === 'grok' && { signIn: { agent: 'grok', ...signIn } }), ...spec })
  const run = async spec => {
    const queued = ctx.backend.queueRun({ agent: 'grok', mode: 'work', ...spec })
    await ctx.backend.settled(queued.id)
    return { queued, events: ctx.backend.events(queued.id) }
  }
  const start = options => ctx.start({ wall: through, wallProblem: stands, ...options })
  return { ...ctx, start, startWithItsOwnWall: ctx.start, signIn, signedInAt, run, machine: () => ctx.backend.machines.get(ctx.config.machineId) }
}
