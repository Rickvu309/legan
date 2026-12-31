import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import type { TestContext } from 'node:test'
import type { HubPlan, HubPlanBefore, HubRefusalReason, HubRunnerReason, HubWanted, NetworkFacts } from '../../../../../shared/index.ts'
import type { AccountId, MachineId, Module } from '../../../platform/index.ts'
import { NO_MIGRATIONS, testApp, type LockKind, type TestPlatformOptions } from '../../../platform/testing/index.ts'
import { identity, testSignIn } from '../../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand } from '../index.ts'
import { computerLocks, hubJoinLocks, hubPlanLocks, hubUseLocks, pairingLocks } from './locks.ts'

export const OLD = '0.2.57'
export const NET: string = 'a'.repeat(64)
export const OTHER_NET: string = 'b'.repeat(64)

export const LOCKS: readonly LockKind[] = [pairingLocks, computerLocks, hubPlanLocks, hubJoinLocks, { kind: 'hubs', sql: /from machines_hubs[^]*for update/ }, hubUseLocks, { kind: 'workspace', sql: /'workspace:'/ }]

export type Runner = {
  name: string
  token: string
  machineId: MachineId
  version: string
  tailscale: NetworkFacts['tailscale']
  net: string
  blocks: boolean
  sees: boolean
  on: boolean
  says: boolean
  setOn: boolean
  uses: object | null
  left: string | null
  fails: HubRunnerReason | null
  refuses: HubRefusalReason | null
  turnsAway: string[]
  turnOns: number
  letIn: string[]
  offered: string | null
  more: object
}

export const by = ({ token }: Runner): { authorization: string } => ({ authorization: `Bearer ${token}` })

type Server = Awaited<ReturnType<typeof testApp>>
type App = Server['app']
type Answer = { status: number; body: unknown; code: string | null }

export type Bench = {
  person: Awaited<ReturnType<typeof testSignIn>>
  call(method: string, path: string, headers: Record<string, string>, body?: unknown, app?: App): Promise<Answer>
  pair(name: string, more?: { os?: string; owner?: AccountId; previousToken?: string }): Promise<Runner>
  report(it: Runner, app?: App): Promise<Answer>
  poll(it: Runner, app?: App): Promise<RunnerCommand[]>
  beat(it: Runner, step?: () => void): Promise<void>
  go(computers: readonly Runner[], rounds?: number): Promise<void>
  plans(who?: AccountId): Promise<Awaited<ReturnType<WorkspaceHandle['snapshot']>>['records']>
  plan(): Promise<HubPlan | null>
  says(): Promise<(string | null)[][] | null>
  start(hub: Runner, computers: readonly Runner[], headers?: Record<string, string>, app?: App, leftOut?: readonly Runner[]): Promise<Answer>
  started(hub: Runner, computers: readonly Runner[], leftOut?: readonly Runner[]): Promise<HubPlan | null>
  again(machine?: Runner, app?: App): Promise<Answer>
  before(hub: Runner): Promise<HubPlanBefore>
  joins(): Promise<{ caller_id: MachineId; hub_id: MachineId; state: string }[]>
  joinOf(it: Runner): Promise<{ id: string; state: string } | undefined>
  sameAs(it: Runner): Promise<MachineId | null | undefined>
  withoutPlan(): Promise<unknown>
  joinedTo(hub: Runner): Promise<MachineId[]>
  everJoins(): Promise<number | undefined>
  requests(): Promise<{ id: string; action: string }[]>
  joinToday(caller: Runner, hub: Runner): Promise<Answer>
  stopToday(caller: Runner): Promise<Answer>
  turn(hub: Runner, action: string): Promise<Answer>
  away(ms: number): void
  newServer(): Promise<void>
  secondServer(): Promise<Server>
  three(): Promise<{ desktop: Runner; laptop: Runner; studio: Runner; all: Runner[] }>
  readonly app: App
  readonly platform: Server['platform']
  readonly records: WorkspaceHandle
  readonly handle: MachinesHandle
}

export async function setup(t: TestContext, options: TestPlatformOptions = { hub: { mode: 'on' } }, others: readonly Module[] = []): Promise<Bench> {
  let handle: MachinesHandle | undefined
  let records: WorkspaceHandle | undefined
  const probe: Module = { name: 'probe', migrations: NO_MIGRATIONS, start(_platform, use) { handle = use(machines); records = use(workspace); return {} } }
  const all = [identity, workspace, machines, ...others, probe]
  const opening = async (more: TestPlatformOptions) => {
    const next = await testApp(all, { ...options, ...more })
    t.after(() => next.platform.close())
    setPollHold(next.platform, 0)
    return next
  }
  let at = await opening({})
  const first = at
  const person = await testSignIn(at.app, at.platform)
  const call = async (method: string, path: string, headers: Record<string, string>, body?: unknown, app = at.app) => {
    const res = await app.request(`/api${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) })
    const text = await res.text()
    return { status: res.status, body: (text ? JSON.parse(text) : null) as unknown, code: text.includes('"error"') ? (JSON.parse(text) as { error: { code: string } }).error.code : null }
  }
  const pair = async (name: string, { os = 'Linux', owner = person.accountId, previousToken }: { os?: string; owner?: AccountId; previousToken?: string } = {}): Promise<Runner> => {
    at.platform.clock.advance(1)
    const { code } = await handle!.createPairingCode(person.accountId, owner)
    const { token, machineId } = (await call('POST', '/runner/pair', {}, { code, name, os, previousToken })).body as { token: string; machineId: MachineId }
    return { name, token, machineId, version: LATEST_RUNNER_VERSION, tailscale: 'running', net: NET, blocks: false, sees: true, on: false, says: true, setOn: false, uses: null, left: null, fails: null, refuses: null, turnsAway: [], turnOns: 0, letIn: [], offered: null, more: {} }
  }
  const report = async (it: Runner, app = at.app) => {
    const network = { tailscale: it.tailscale, keyExpiresAt: null, blocksIncoming: it.blocks, mark: it.tailscale === 'running' ? it.net : null, sharing: false }
    const state = it.on ? { address: '100.64.0.9:47820', version: LATEST_RUNNER_VERSION, accounts: [], callers: it.letIn.map(join => ({ join, lastUsedAt: null, refused: it.turnsAway.includes(join) ? 'other_user' : null })) } : null
    return call('POST', '/runner/poll', by(it), { agents: [], running: [], version: it.version, ...it.more, ...(it.sees && { network }), ...(it.version !== OLD && { hub: { rev: null, state, uses: it.uses, ...(it.says && { on: it.on || it.setOn }) } }), ...(it.left && { checking: [it.left] }) }, app)
  }
  const poll = async (it: Runner, app = at.app) => {
    const res = await report(it, app)
    assert.equal(res.status, 200, JSON.stringify(res.body))
    return (res.body as { commands: RunnerCommand[] }).commands
  }

  const acts = async (it: Runner, request: string, step: () => void, action = 'hub_on') => {
    if (action === 'hub_off') {
      it.on = false
      await call('POST', '/runner/hub/requests/answer', by(it), { request, done: true })
      return
    }
    if (it.fails) {
      const { status } = await call('POST', '/runner/hub/requests/answer', by(it), { request, failed: it.fails })
      assert.equal(status, 204)
      return
    }
    if (!it.on) {
      it.turnOns++
      it.on = true
    }
    step()
    await call('POST', '/runner/hub/requests/answer', by(it), { request, done: true })
    it.left = null
    step()
  }
  const beat = async (it: Runner, step: () => void = () => {}) => {
    const left = it.left
    const commands = await poll(it)
    step()
    if (left) await acts(it, left, step)
    for (const command of commands) {
      if (command.type !== 'hub_request') continue
      const { status, body } = await call('POST', '/runner/hub/requests/start', by(it), { request: command.request })
      step()
      if (status !== 200) continue
      const { action } = body as { action: string }
      if (!it.fails && action === 'hub_on') it.left = command.request
      step()
      await acts(it, command.request, step, action)
    }
    if (it.version === OLD) return
    const { join, callers } = (await call('GET', '/runner/hub', by(it))).body as HubWanted
    if (join && join.id !== it.offered && join.state === 'asked' && it.tailscale === 'running') {
      await call('POST', '/runner/hub/offer', by(it), { join: join.id, hash: createHash('sha256').update(join.id).digest('hex'), address: '100.64.0.7' })
      it.offered = join.id
      step()
    }
    for (const caller of it.on ? callers : []) {
      if (caller.state !== 'offered') continue
      await call('POST', '/runner/hub/answer', by(it), it.refuses ? { join: caller.join, refused: it.refuses } : { join: caller.join, joined: true })
      if (!it.refuses) it.letIn.push(caller.join)
      step()
    }
  }
  const go = async (computers: readonly Runner[], rounds = 6) => {
    for (let i = 0; i < rounds; i++) {
      for (const one of computers) await beat(one)
      at.platform.clock.advance(1000)
    }
  }
  const plans = async (who = person.accountId) => (await records!.snapshot(person.accountId, who)).records.filter(({ collection, deleted }) => collection === 'hubPlans' && !deleted)
  const plan = async (): Promise<HubPlan | null> => {
    const [one, ...more] = await plans()
    assert.equal(more.length, 0)
    return one ? { id: one.id, ...(one.data as Omit<HubPlan, 'id'>) } : null
  }
  const says = async () => {
    const now = await plan()
    return now && [[now.hub.state, now.hub.reason], ...now.computers.map(({ state, reason }) => [state, reason])]
  }
  const start = (hub: Runner, computers: readonly Runner[], headers = person.headers, app = at.app, leftOut?: readonly Runner[]) => call('PUT', '/hub-plan', headers, { hub: hub.machineId, computers: computers.map(({ machineId }) => machineId), ...(leftOut && { leftOut: leftOut.map(({ machineId }) => machineId) }) }, app)
  const started = async (hub: Runner, computers: readonly Runner[], leftOut?: readonly Runner[]) => {
    const res = await start(hub, computers, person.headers, at.app, leftOut)
    assert.equal(res.status, 200, JSON.stringify(res.body))
    return (res.body as { plan: HubPlan | null }).plan
  }
  const again = async (machine?: Runner, app = at.app) => call('POST', `/hub-plan/${(await plan())?.id}/again`, person.headers, machine ? { machine: machine.machineId } : {}, app)
  const before = async (hub: Runner) => (await call('GET', `/machines/${hub.machineId}/hub/plan`, person.headers)).body as HubPlanBefore
  const joins = async () => (await at.platform.db.query<{ caller_id: MachineId; hub_id: MachineId; state: string }>('select caller_id, hub_id, state from machines_hub_joins order by caller_id')).rows
  const joinOf = async ({ machineId }: Runner) => (await at.platform.db.query<{ id: string; state: string }>('select id, state from machines_hub_joins where caller_id = $1', [machineId])).rows[0]
  const sameAs = async ({ machineId }: Runner) => (await at.platform.db.query<{ same_as: MachineId | null }>('select same_as from machines_computers where id = $1', [machineId])).rows[0]?.same_as
  const withoutPlan = () => at.platform.db.query('delete from machines_hub_plans')
  const joinedTo = async (hub: Runner) => (await joins()).filter(({ hub_id, state }) => hub_id === hub.machineId && state === 'joined').map(({ caller_id }) => caller_id)
  const everJoins = async () => (await at.platform.db.query<{ n: number }>("select ((select count(*) from machines_hub_joins) + (select count(*) from machines_hubs, jsonb_object_keys(ended)))::int as n")).rows[0]?.n
  const requests = async () => (await at.platform.db.query<{ id: string; action: string }>('select id, action from machines_hub_requests order by action')).rows
  const joinToday = (caller: Runner, hub: Runner) => call('PUT', `/machines/${caller.machineId}/hub`, person.headers, { hub: hub.machineId })
  const stopToday = (caller: Runner) => call('DELETE', `/machines/${caller.machineId}/hub`, person.headers)
  const turn = (hub: Runner, action: string) => call('POST', `/machines/${hub.machineId}/hub/requests`, person.headers, { action })
  const away = (ms: number) => at.platform.clock.advance(ms)
  const newServer = async () => {
    at = await opening({ database: first.platform.database, start: at.platform.clock.now() })
  }
  const secondServer = () => opening({ database: first.platform.database, start: at.platform.clock.now() })
  const three = async () => {
    const [desktop, laptop, studio] = [await pair('Desktop'), await pair('Laptop'), await pair('Studio')]
    await go([desktop, laptop, studio], 1)
    return { desktop, laptop, studio, all: [desktop, laptop, studio] }
  }
  return {
    person, call, pair, report, poll, beat, go, plans, plan, says, start, started, again, before, joins, joinOf, sameAs, withoutPlan, joinedTo, everJoins, requests, joinToday, stopToday, turn, away, newServer, secondServer, three,
    get app() { return at.app }, get platform() { return at.platform }, get records() { return records! }, get handle() { return handle! },
  }
}
