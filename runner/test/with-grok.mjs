import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { signedInNow } from '../accounts.mjs'
import { fakeGrok } from './fake-agents.mjs'
import { setup, withEnv } from './harness.mjs'
import { stands, through } from './open-wall.mjs'

const SYSTEM = '/usr/bin:/bin'
if (process.platform !== 'win32') process.env.PATH = SYSTEM

export const UNIX = { skip: process.platform === 'win32' && 'Grok Build is not offered on Windows' }

export function installGrok(t, person, program, name = 'grok') {
  const [file, link] = ['.grok/bin', '.local/bin'].map(path => join(person, path, name))
  for (const path of [file, link]) mkdirSync(dirname(path), { recursive: true })
  renameSync(program, file)
  symlinkSync(file, link)
  withEnv(t, { HOME: person, PATH: `${SYSTEM}:${dirname(link)}:${SYSTEM}` })
  return { file, link }
}

export async function withGrok(t, { knownAgents = ['claude', 'codex', 'grok'], program: made = fakeGrok, ...backend } = {}) {
  const ctx = await setup(t, { backend: { knownAgents, ...backend } })
  const signedInAt = join(ctx.dir, 'grok-sign-in', 'auth.json')
  mkdirSync(dirname(signedInAt))
  writeFileSync(signedInAt, '{}')
  withEnv(t, { GROK_AUTH_PATH: signedInAt })
  ctx.commands.grok = `grok-${basename(ctx.dir)}`
  const program = installGrok(t, join(ctx.dir, 'person'), made(ctx.dir), ctx.commands.grok)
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
  return { ...ctx, start, signIn, signedInAt, program, run, machine: () => ctx.backend.machines.get(ctx.config.machineId) }
}
