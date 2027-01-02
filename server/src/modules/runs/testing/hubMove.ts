import assert from 'node:assert/strict'
import type { HubAccount, HubPlan, HubReport, HubWanted } from '../../../../../shared/index.ts'
import { HUB_MOVES_FROM } from '../../machines/testing/install.ts'
import type { StartInput } from '../index.ts'
import { orderBench } from './order.ts'
import { AGENTS, type Paired } from './router.ts'

const NETWORK = { tailscale: 'running', keyExpiresAt: null, blocksIncoming: false, mark: 'a'.repeat(64), sharing: false }
export const DOCUMENT: Partial<StartInput> = { documentId: 'doc-1' }
export const key = (id: string, label: string, kind: HubAccount['kind'] = 'key'): HubAccount => ({ id, label, kind, form: 'anthropic', on: true })
const SIGNED_OUT = AGENTS.map(agent => ({ ...agent, problem: 'signed_out' }))

export const report = (accounts: HubAccount[]): HubReport => ({ address: '100.64.0.9:47820', version: HUB_MOVES_FROM, accounts, callers: [] })

type On = { paired: Paired; report: HubReport | null; accounts: object[]; running: string[]; asleep?: true }

export async function moveBench({ laptop: own = [] as object[], desktopHas = [key('old-1', 'DeepSeek'), key('old-2', 'Local model', 'local')], studioHas = [key('new-1', 'DeepSeek')], desktopIn = [] as object[], studioIn = [] as object[] } = {}) {
  const s = await orderBench({ version: HUB_MOVES_FROM })
  const studio = await s.pair(s.person.accountId, 'Studio')
  const on: Record<'laptop' | 'desktop' | 'studio', On> & { mini?: On } = {
    laptop: { paired: s.laptop, report: null, accounts: own, running: [] }, desktop: { paired: s.desktop, report: report(desktopHas), accounts: desktopIn, running: [] }, studio: { paired: studio, report: report(studioHas), accounts: studioIn, running: [] },
  }
  const ask = async (method: string, path: string, body?: object) => {
    const res = await s.request(method, `/api${path}`, { headers: s.person.headers, ...(body && { body }) })
    assert.ok(res.ok, `${path} ${res.status} ${res.ok ? '' : await res.text()}`)
    return res.status === 204 ? null : res.json()
  }
  const beat = async (name: keyof typeof on) => {
    const it = on[name]
    if (!it || it.asleep) return []
    const { paired: { token }, report: state, accounts, running } = it
    const signedIn = AGENTS.map((agent, i) => (accounts.length && i === 0 ? agent : SIGNED_OUT[i]))
    const given = await s.poll({ ...it.paired }, accounts, running, signedIn, { version: HUB_MOVES_FROM, network: NETWORK, sources: [], hub: { rev: null, on: !!state, turn: 0, state } })
    const post = async (path: string, body: object) => (await s.request('POST', `/api/runner/hub/${path}`, { token, body })).json()
    for (const command of given) {
      if (command.type !== 'hub_request') continue
      const { action } = await post('requests/start', { request: command.request }) as { action: string }
      if (action === 'hub_off') it.report = null
      await s.request('POST', '/api/runner/hub/requests/answer', { token, body: { request: command.request, done: true } })
    }
    const wanted = await (await s.request('GET', '/api/runner/hub', { token })).json() as HubWanted
    for (const half of [wanted.join, wanted.next]) if (half?.state === 'asked') await post('offer', { join: half.id, hash: 'a'.repeat(64), address: '100.64.0.7' })
    for (const caller of state ? wanted.callers : []) if (caller.state === 'offered') await post('answer', { join: caller.join, joined: true })
    if (wanted.next?.go) await post('moved', { join: wanted.next.id })
    const specs = given.flatMap(command => (command.type === 'run' ? [command.run] : []))
    running.push(...specs.map(({ id }) => id))
    return specs
  }
  const ends = async (name: 'laptop' | 'desktop' | 'studio', id: string, leaseToken: string) => {
    on[name].running = on[name].running.filter(one => one !== id)
    await s.finish(on[name].paired, id, leaseToken)
  }
  const go = async (rounds = 5) => {
    const given = []
    for (let i = 0; i < rounds; i++) {
      for (const name of ['laptop', 'mini', 'desktop', 'studio'] as const) given.push(...(await beat(name)).map(spec => ({ on: name, spec })))
      s.platform.clock.advance(1000)
    }
    return given
  }
  const [DESK, STUDIO] = [`claude/hub/${s.desktop.machineId}`, `claude/hub/${studio.machineId}`]
  await go(1)
  await ask('PUT', '/hub-plan', { hub: s.desktop.machineId, computers: [s.laptop.machineId] })
  await go(4)
  const move = async (more: object = {}) => (await ask('PUT', '/hub-plan', { hub: studio.machineId, computers: [s.laptop.machineId], from: s.desktop.machineId, go: true, ...more }) as { plan: HubPlan }).plan
  const plan = async () => {
    const { records } = await s.records.snapshot(s.person.accountId, s.person.accountId)
    return (records.find(({ collection, deleted }) => collection === 'hubPlans' && !deleted)?.data ?? null) as HubPlan | null
  }
  const planId = async () => (await s.records.snapshot(s.person.accountId, s.person.accountId)).records.find(({ collection, deleted }) => collection === 'hubPlans' && !deleted)?.id
  const documentSource = async () => (await s.stored() as { routes: { document: { source: string } } }).routes.document.source
  const why = async (id: string) => {
    const { state, queuedCause } = await s.run(id as Parameters<typeof s.run>[0])
    return [state, queuedCause]
  }
  const bound = async (id: string) => (await s.platform.db.query<{ source: string | null; bound: { source: string; account?: string } | null }>('select source, bound from runs_runs where id = $1', [id])).rows[0]
  const sleeps = (name: 'laptop' | 'desktop' | 'studio') => {
    on[name].asleep = true
    s.platform.clock.advance(2 * 60_000)
  }
  const mini = async () => {
    const paired = await s.pair(s.person.accountId, 'Mini')
    on.mini = { paired, report: null, accounts: [], running: [] }
    await go(1)
    await ask('PUT', `/machines/${paired.machineId}/hub`, { hub: s.desktop.machineId })
    await go(3)
    return paired
  }
  let changes = 0
  const set = async (data: Record<string, unknown>) => {
    const mutation = { mutationId: `set-${++changes}`, op: 'put' as const, collection: 'settings', id: 'computer', data: { agent: 'claude', models: {}, ...data }, from: { order: (await s.stored())?.['order'] ?? null } }
    assert.deepEqual((await s.records.mutate(s.person.accountId, 'browser', [mutation])).map(({ status }) => status), ['applied'], JSON.stringify(data))
  }
  return { ...s, set, studio, mini, on, ask, beat, ends, go, move, plan, planId, documentSource, sleeps, why, bound, DESK, STUDIO }
}
