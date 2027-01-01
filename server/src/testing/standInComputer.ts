import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { LATEST_RUNNER_VERSION, type RunnerCommand, type RunSpec } from '../modules/machines/index.ts'
import type { Person, Two } from './addresses.ts'

export const REPO = 'github.com/kestrel/client-portal'
const AGENTS = [{ id: 'claude', name: 'Claude Code', version: '2.1.400', model: 'sonnet' }]
const REPOS = [{ key: REPO, name: 'client-portal', defaultBranch: 'main', host: 'github', checks: [{ name: 'Tests', command: 'npm test', online: true }] }]

export const SHARED_REPORT = {
  sharedLinux: true,
  agents: [{ id: 'codex', name: 'Codex', version: '0.180.0', model: 'gpt-5.4-mini' }],
  sources: [{ id: 'work-local', agent: 'codex', name: 'Local model', kind: 'local', host: '127.0.0.1', model: 'gpt-5.4-mini', rev: 1 }],
}

export async function standInComputer({ platform, runs, send }: Two, who: Person, name: string, more: Record<string, unknown> = {}, method: 'claude.ai' | 'api_key' = 'claude.ai') {
  const { code } = await who.ok<{ code: string }>('POST', '/machines/pairing')
  const json = { 'content-type': 'application/json' }
  const paired = await send('POST', { path: '/runner/pair', headers: json, body: { code, name, os: 'Ubuntu 24.04' } })
  assert.equal(paired.status, 200, paired.text)
  const { machineId, token } = JSON.parse(paired.text) as { machineId: string; token: string }
  const headers = { ...json, authorization: `Bearer ${token}` }
  const signIn = { agent: 'claude', method, plan: method === 'claude.ai' ? 'max' : null, label: method === 'claude.ai' ? 'm•••@e•••.com' : 'API key', fingerprint: method === 'claude.ai' ? createHash('sha256').update(who.name).digest('hex') : null, expiresAt: null }
  const busy = new Set<string>()
  const said = new Map<string, number>()

  const tell = async <T>(path: string, body: unknown): Promise<T> => {
    const { status, text } = await send('POST', { path, headers, body })
    assert.ok(status < 300, `POST ${path} answered ${status}: ${text}`)
    return (text ? JSON.parse(text) : null) as T
  }
  const claim = async (): Promise<RunSpec[]> => {
    await runs.sweep()
    const { commands } = await tell<{ commands: RunnerCommand[] }>('/runner/poll', { agents: AGENTS, running: [...busy], version: LATEST_RUNNER_VERSION, repos: REPOS, commands: true, closes: true, accounts: [signIn], ...more })
    const given = commands.flatMap(command => (command.type === 'run' ? [command.run] : []))
    for (const { id } of given) busy.add(id)
    return given
  }
  const next = async (is: (spec: RunSpec) => boolean = () => true): Promise<RunSpec> => {
    const spec = (await claim()).find(is)
    assert.ok(spec, `${name} was given no work`)
    return spec
  }
  const submit = async (spec: RunSpec, ...events: Array<Record<string, unknown>>) => {
    const from = said.get(spec.id) ?? 0
    said.set(spec.id, from + events.length)
    await tell(`/runner/runs/${spec.id}/events`, { leaseToken: spec.leaseToken, events: events.map((event, n) => ({ seq: from + n + 1, ...event })) })
    if (events.some(({ type }) => type === 'done' || type === 'failed')) busy.delete(spec.id)
  }
  const report = async (spec: RunSpec, ...events: Array<Record<string, unknown>>) => {
    await submit(spec, ...events)
    await platform.outbox.drain()
  }
  const upload = async (spec: RunSpec, path: string, text: string): Promise<string> => {
    const body = new FormData()
    body.set('leaseToken', spec.leaseToken)
    body.set('path', path)
    body.set('file', new Blob([text]), path)
    const sent = await send('POST', { path: `/runner/runs/${spec.id}/artifacts`, headers, body })
    assert.equal(sent.status, 200, sent.text)
    return (JSON.parse(sent.text) as { fileId: string }).fileId
  }
  const connect = async (): Promise<string> => {
    const found = (await who.all('agentAccounts')).find(({ data }) => data['machine'] === machineId)
    assert.ok(found, `${name} shows no agent account`)
    const { account } = await who.ok<{ account: { id: string } }>('POST', `/machines/${machineId}/accounts`, { agent: signIn.agent, method: signIn.method, label: signIn.label, person: found.data['person'] ?? null })
    return account.id
  }
  await claim()
  return { machineId, token, headers, signIn, tell, claim, next, submit, report, upload, connect }
}

export type StandIn = Awaited<ReturnType<typeof standInComputer>>
