import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { cleanEnv } from '../../acceptance/clean-env.mjs'
import { mailbox } from '../../acceptance/local.mjs'
import { startLegan } from '../core/legan.mjs'
import { client } from '../core/session.mjs'

export const READY_MS = 60_000

export async function until(check, what, ms) {
  for (const end = performance.now() + ms; ; await sleep(50)) {
    const found = await check()
    if (found) return found
    if (performance.now() > end) throw new Error(`Timed out after ${ms} ms waiting for ${what}.`)
  }
}

export async function openServer(switches) {
  const work = mkdtempSync(join(tmpdir(), 'legan-bench-team-'))
  const stops = []
  const close = async () => {
    for (const stop of stops.toReversed()) await stop()
    rmSync(work, { recursive: true, force: true })
  }
  try {
    const { site, server } = await startLegan({ work, stops, assets: { fetch: async () => new Response('') }, switches })
    return { work, site: site.origin, computers: site.computers, mail: mailbox(server.mailLog), close }
  } catch (error) {
    await close()
    throw error
  }
}

export async function signIn({ site, mail }, more) {
  const api = client(site, undefined, more)
  const call = async (method, path, body) => {
    const { status, data } = await api.json(method, path, body)
    if (status >= 300) throw new Error(`${method} ${path} answered ${status} ${data?.error?.code ?? ''}`)
    return data
  }
  const email = `bench-${randomBytes(4).toString('hex')}@verify-legan.test`
  await call('POST', '/auth/start', { email })
  const code = await until(() => mail.to(email).map(({ body }) => /\b(\d{6})\b/.exec(body.text ?? '')?.[1]).findLast(Boolean), 'the sign-in mail', READY_MS)
  const { workspace } = await call('POST', '/auth/verify', { email, code })
  if (!workspace?.slug) await call('POST', '/auth/workspace', { name: `Bench ${randomBytes(4).toString('hex')}` })
  return call
}

export async function pair(call, { cli, env, server, name }) {
  const { code } = await call('POST', '/machines/pairing', {})
  const [exit] = await once(spawn(process.execPath, [cli, 'pair', code, '--server', server, '--name', name], { env: { ...cleanEnv(), ...env }, stdio: ['ignore', 'ignore', 'inherit'] }), 'exit')
  if (exit !== 0) throw new Error(`Pairing ${name} exited ${exit}.`)
}

export async function useAccounts(call, count) {
  const accounts = await until(async () => {
    const { records } = await call('GET', '/sync/snapshot')
    const read = records.filter(({ collection, deleted, data }) => collection === 'agentAccounts' && !deleted && data.method !== 'unread')
    return read.length === count && read
  }, `${count} accounts from the computers`, READY_MS)
  for (const { data: { machine, agent, method, label, person = null } } of accounts) await call('POST', `/machines/${machine}/accounts`, { agent, method, label, person })
}

export const letSubagentsStart = (call, machine) => call('POST', '/sync/mutations', { mutations: [{ mutationId: randomBytes(8).toString('hex'), collection: 'settings', id: 'computer', op: 'put', data: { machine, subagents: { on: true } } }] })

export async function end(child) {
  if (child.exitCode !== null) return
  const exited = once(child, 'exit')
  child.kill('SIGTERM')
  await Promise.race([exited, sleep(10_000, null, { ref: false })])
  if (child.exitCode === null) child.kill('SIGKILL')
}
