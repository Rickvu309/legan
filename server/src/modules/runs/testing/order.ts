import assert from 'node:assert/strict'
import type { HubReport, OrderAccounts, OrderEntry } from '../../../../../shared/index.ts'
import type { MutationResult } from '../../workspace/index.ts'
import { HUB_ACCOUNT_FROM } from '../../machines/testing/install.ts'
import { account, AGENTS, bench, MARK, OTHER, type Paired } from './router.ts'

export const WORK = `claude/mark/${MARK}`
export const HOME = `claude/mark/${OTHER}`
export const WORK_LABEL = 'w•••@e•••.com'
export const HOME_LABEL = 'h•••@e•••.org'
export const PAID = '2026-12-01T00:00:00.000Z'
export const DEEPSEEK = { id: 'src-one', agent: 'claude', name: 'DeepSeek', kind: 'key', host: 'ai.example.net', model: 'big-model', rev: 1, problem: null }
export const REPORT: HubReport = { address: '100.64.0.9:47820', version: HUB_ACCOUNT_FROM, accounts: [{ id: 'acc-1', label: 'Work key', kind: 'key', form: 'anthropic', on: true }, { id: 'acc-2', label: 'Local model', kind: 'local', form: 'anthropic', on: true }], callers: [] }

export async function orderBench({ router = true, version = HUB_ACCOUNT_FROM, signIn = account('claude', MARK, { label: WORK_LABEL }) }: { router?: boolean; version?: string; signIn?: object } = {}) {
  const s = await bench({ router, hub: { mode: 'on', accounts: new Set() } })
  s.platform.config.ownSourcesFor = { mode: 'on', accounts: new Set() }
  const laptop = await s.pair(s.person.accountId, 'Laptop')
  const desktop = await s.pair(s.person.accountId, 'Desktop')
  const now = new Map<string, { accounts: unknown[]; more: Record<string, unknown> }>([
    [laptop.machineId, { accounts: [signIn], more: { sources: [DEEPSEEK], hub: { rev: null, state: null } } }],
    [desktop.machineId, { accounts: [account('claude', OTHER, { label: HOME_LABEL })], more: { hub: { rev: null, state: REPORT } } }],
  ])
  const beat = async (on: Paired, running: string[] = []) => {
    const { accounts = [], more = {} } = now.get(on.machineId) ?? {}
    return (await s.poll(on, accounts, running, AGENTS, { version, ...more })).flatMap(command => (command.type === 'run' ? [command.run] : []))
  }
  const tell = async (on: Paired, change: { accounts?: unknown[]; more?: Record<string, unknown> }) => {
    const before = now.get(on.machineId) ?? { accounts: [], more: {} }
    now.set(on.machineId, { accounts: change.accounts ?? before.accounts, more: { ...before.more, ...change.more } })
    return beat(on)
  }
  for (const on of [laptop, desktop, laptop]) await beat(on)
  const ok = async (method: string, path: string, init: object) => {
    const res = await s.request(method, path, init)
    assert.ok(res.ok, `${path} ${res.status}`)
    return res.status === 204 ? null : res.json()
  }
  const join = async () => {
    const { join: { id } } = await ok('PUT', `/api/machines/${laptop.machineId}/hub`, { headers: s.person.headers, body: { hub: desktop.machineId } }) as { join: { id: string } }
    await ok('POST', '/api/runner/hub/offer', { token: laptop.token, body: { join: id, hash: 'a'.repeat(64), address: '100.64.0.7' } })
    await ok('POST', '/api/runner/hub/answer', { token: desktop.token, body: { join: id, joined: true } })
  }
  const candidates = async () => (await ok('GET', '/api/runs/order/accounts', { headers: s.person.headers }) as OrderAccounts).accounts
  const keySource = async () => (await candidates()).find(({ label }) => label === 'DeepSeek')?.source ?? ''
  let n = 0
  const stored = async () => (await s.records.get(s.person.accountId, 'settings', 'computer'))?.data
  const send = async (order: Record<string, unknown>, { more = {}, op = 'put', from = {} }: { more?: object; op?: 'put' | 'patch'; from?: object } = {}) => {
    const res = await ok('POST', '/api/sync/mutations', { headers: s.person.headers, body: { mutations: [{ mutationId: `order-${++n}`, op, collection: 'settings', id: 'computer', data: { ...(op === 'put' && { agent: 'claude', models: {} }), order, ...more }, from }] } }) as { results: MutationResult[] }
    const [result] = res.results
    return result?.status === 'refused' ? result.message : result?.status
  }
  const save = async (order: Record<string, unknown>, more: object = {}, op: 'put' | 'patch' = 'put') => send(order, { more, op, from: { order: (await stored())?.['order'] ?? null } })
  const orderIs = async (...claude: OrderEntry[]) => assert.equal(await save({ claude }), 'applied')
  return { ...s, laptop, desktop, HUB: `claude/hub/${desktop.machineId}`, beat, tell, join, candidates, keySource, send, save, orderIs, stored, ok }
}

export type OrderBench = Awaited<ReturnType<typeof orderBench>>
