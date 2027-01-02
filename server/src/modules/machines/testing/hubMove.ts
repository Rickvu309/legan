import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import type { HubAccount, HubPlan, HubWanted } from '../../../../../shared/index.ts'
import type { AccountId, MachineId, Module } from '../../../platform/index.ts'
import { NO_MIGRATIONS, testApp, type TestPlatformOptions } from '../../../platform/testing/index.ts'
import { identity, testSignIn } from '../../identity/index.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import { LATEST_RUNNER_VERSION, machines, setPollHold, type MachinesHandle, type RunnerCommand } from '../index.ts'
import type { HubFollowers, HubMove } from '../parts.ts'

export const BEFORE_MOVES = '0.2.217'
export const MINUTE = 60_000
export const DAY = 24 * 60 * MINUTE
export const KEY = 'legan_hub_planted_key'
export const AT = '100.64.0.7'

type Use = { join: string; hub: string }
export type Runner = {
  name: string; token: string; machineId: MachineId; os: string; version: string
  on: boolean; turn: number; accounts: HubAccount[]; lets: Set<string>; silent: boolean; refuses: boolean; working: { request: string; action: string } | null; fails: string | null; guests: string[]
  now: Use | null; next: Use | null; left: Use | null; offs: number
}

const keyOf = (join: string) => createHash('sha256').update(`${KEY}${join}`).digest('hex')
export const account = (id: string, label: string, kind: HubAccount['kind'] = 'key', on = true): HubAccount => ({ id, label, kind, form: 'anthropic', on })

export async function setup(t: { after(run: () => Promise<void>): void }, options: TestPlatformOptions = { hub: { mode: 'on' } }) {
  let records: WorkspaceHandle | undefined
  let handle: MachinesHandle | undefined
  const now = { needs: [] as Awaited<ReturnType<HubFollowers['needs']>>, jobs: [] as Awaited<ReturnType<HubFollowers['jobs']>>, done: true, followed: [] as HubMove[], rest: (last: unknown): unknown => last ?? {} }
  const followers: HubFollowers = {
    needs: async () => now.needs,
    jobs: async () => now.jobs,
    costs: kind => kind !== 'local',
    async follow(_, move) {
      now.followed.push(move)
      return { done: now.done, kept: move.kept }
    },
    newWork: async () => [],
    rest: async (_, { rest }) => now.rest(rest),
  }
  const probe: Module = { name: 'probe', migrations: NO_MIGRATIONS, start(_, use) {
    handle = use(machines)
    records = use(workspace)
    handle.hubFollowers(followers)
    return {}
  } }
  const opening = async (more: TestPlatformOptions) => {
    const next = await testApp([identity, workspace, machines, probe], { ...options, ...more })
    t.after(() => next.platform.close())
    setPollHold(next.platform, 0)
    return next
  }
  let at = await opening({})
  const first = at
  const person = await testSignIn(at.app, at.platform)
  const everyone: Runner[] = []
  const twice = { on: false }
  const planted = { on: false }
  const call = async (method: string, path: string, headers: Record<string, string>, body?: unknown, app = at.app) => {
    const once = async () => {
      const res = await app.request(`/api${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body !== undefined && { body: JSON.stringify(planted.on && path.startsWith('/runner/') ? { ...(body as object), key: KEY, secret: { key: KEY } } : body) }) })
      const text = await res.text()
      return { status: res.status, body: (text ? JSON.parse(text) : null) as unknown, code: text.includes('"error"') ? (JSON.parse(text) as { error: { code: string } }).error.code : null }
    }
    const res = await once()
    if (twice.on && path.startsWith('/runner/hub/') && method === 'POST') await once()
    return res
  }
  const by = ({ token }: Runner) => ({ authorization: `Bearer ${token}` })
  const pair = async (name: string, more: Partial<Runner> & { previousToken?: string; owner?: AccountId } = {}): Promise<Runner> => {
    const { previousToken, owner = person.accountId, ...own } = more
    at.platform.clock.advance(1)
    const { code } = await handle!.createPairingCode(person.accountId, owner)
    const { token, machineId } = (await call('POST', '/runner/pair', {}, { code, name, os: own.os ?? 'Linux', previousToken })).body as { token: string; machineId: MachineId }
    const one: Runner = {
      name, token, machineId, os: 'Linux', version: LATEST_RUNNER_VERSION, on: false, turn: 0, accounts: [], lets: new Set(), silent: false, refuses: false, working: null, fails: null, guests: [],
      now: null, next: null, left: null, offs: 0, ...own,
    }
    everyone.push(one)
    return one
  }
  const poll = async (it: Runner) => {
    const state = it.on ? {
      address: '100.64.0.9:47820', version: it.version, accounts: it.accounts, callers: [...it.lets].map(join => ({ join, lastUsedAt: null, refused: null })),
      guests: it.guests.map(id => ({ id, by: 'code', name: 'Maya', computer: null, lastUsedAt: null, used: null, reached: false, change: null })),
    } : null
    const res = await call('POST', '/runner/poll', by(it), {
      agents: [], running: [], version: it.version, network: { tailscale: 'running', keyExpiresAt: null, blocksIncoming: false, mark: 'a'.repeat(64), sharing: false },
      hub: { rev: null, on: it.on, turn: it.turn, state, uses: null }, ...(it.working && { checking: [it.working.request] }),
    })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    return (res.body as { commands: RunnerCommand[] }).commands
  }
  const carryOut = async (it: Runner, request: string, { action, turn }: { action: string; turn?: number }, step: () => void) => {
    const fails = it.fails ?? (action === 'hub_off' && turn !== undefined && it.turn > turn ? 'turned_on_since' : null)
    if (!fails) {
      if (action === 'hub_off' && it.on) it.offs++
      it.on = action === 'hub_on'
      if (!it.on) it.lets.clear()
      step()
    }
    await call('POST', '/runner/hub/requests/answer', by(it), { request, ...(fails ? { failed: fails } : { done: true }) })
    it.working = null
    step()
  }
  const hubOf = (use: Use | null) => everyone.findLast(({ name }) => name === use?.hub) ?? null
  const beat = async (it: Runner, step: () => void = () => {}) => {
    const { working } = it
    const commands = await poll(it)
    step()
    if (working) await carryOut(it, working.request, working, step)
    for (const command of commands) {
      if (command.type !== 'hub_request') continue
      const { status, body } = await call('POST', '/runner/hub/requests/start', by(it), { request: command.request })
      step()
      if (status !== 200) continue
      const asked = body as { action: string }
      if (asked.action === 'hub_on') it.working = { request: command.request, action: asked.action }
      step()
      await carryOut(it, command.request, asked, step)
    }
    const { join, next, leaving = [], callers, off } = (await call('GET', '/runner/hub', by(it))).body as HubWanted
    if (it.on && !off) {
      it.lets = new Set([...it.lets].filter(id => callers.some(caller => caller.join === id)))
      for (const caller of callers) {
        if (caller.state !== 'joined' && caller.state !== 'offered') continue
        it.lets.add(caller.join)
        step()
        if (caller.state === 'offered') await call('POST', '/runner/hub/answer', by(it), it.refuses ? { join: caller.join, refused: 'other_user' } : { join: caller.join, joined: true })
        step()
      }
    }
    const tellMoved = async (id: string) => {
      const { status } = await call('POST', '/runner/hub/moved', by(it), { join: id })
      step()
      return status === 200
    }
    if (next && it.now?.join === next.id && await tellMoved(next.id)) return
    if (join && it.left?.join === join.id && it.now?.join !== join.id) Object.assign(it, { now: it.left, left: null })
    const half = async (own: NonNullable<HubWanted['join']>, mine: Use | null, save: (use: Use) => void) => {
      const use = mine?.join === own.id ? mine : { join: own.id, hub: own.hub.name }
      if (use !== mine) save(use)
      step()
      if (own.state === 'asked') await call('POST', '/runner/hub/offer', by(it), { join: own.id, hash: keyOf(own.id), address: AT })
      step()
      return use
    }
    if (!join) it.now = null
    else await half(join, it.now, use => { it.now = use })
    if (it.left && !leaving.includes(it.left.join)) it.left = null
    if (!next) it.next = null
    if (!next || it.version === BEFORE_MOVES) return
    const use = await half(next, it.next, one => { it.next = one })
    const hub = hubOf(use)
    if (!next.go || next.state !== 'joined' || !hub?.on || hub.silent || !hub.lets.has(use.join)) return
    Object.assign(it, { left: it.now, now: use, next: null })
    step()
    await tellMoved(use.join)
  }
  const go = async (computers: readonly Runner[], rounds = 8, check: () => unknown = () => {}) => {
    for (let i = 0; i < rounds; i++) {
      for (const one of computers) {
        await beat(one)
        await check()
      }
      at.platform.clock.advance(1000)
    }
  }
  const plan = async (): Promise<HubPlan | null> => {
    const all = (await records!.snapshot(person.accountId, person.accountId)).records.filter(({ collection, deleted }) => collection === 'hubPlans' && !deleted)
    assert.ok(all.length < 2)
    return all[0] ? { id: all[0].id, ...(all[0].data as Omit<HubPlan, 'id'>) } : null
  }
  const put = (hub: Runner, computers: readonly Runner[], more: { from?: Runner; go?: true; accounts?: object } = {}, headers = person.headers) =>
    call('PUT', '/hub-plan', headers, { hub: hub.machineId, computers: computers.map(({ machineId }) => machineId), ...more, ...(more.from && { from: more.from.machineId }) })
  const move = async (hub: Runner, computers: readonly Runner[], from: Runner, more: { go?: true; accounts?: object } = { go: true }) => {
    const res = await put(hub, computers, { from, ...more })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    return (res.body as { plan: HubPlan }).plan
  }
  const press = async (what: 'now' | 'again', body?: object, headers = person.headers) => call('POST', `/hub-plan/${(await plan())?.id}/${what}`, headers, body)
  const stay = async (headers = person.headers) => call('DELETE', `/hub-plan/${(await plan())?.id}`, headers)
  const rows = async () => (await at.platform.db.query<{ id: string; caller_id: MachineId; hub_id: MachineId; place: string; state: string }>('select id, caller_id, hub_id, place, state from machines_hub_joins order by caller_id, place')).rows
  const current = async (it: Runner) => (await rows()).find(({ caller_id, place }) => caller_id === it.machineId && place === 'current') ?? null
  const kept = async () => (await at.platform.db.query<{ id: string; machine_id: MachineId; kept: boolean; answered_at: Date | null; reason: string | null }>("select id, machine_id, kept, answered_at, reason from machines_hub_requests where action = 'hub_off' order by machine_id")).rows
  const works = (it: Runner) => {
    const hub = hubOf(it.now)
    return !!it.now && !!hub?.on && hub.lets.has(it.now.join)
  }
  const safe = async (computers: readonly Runner[]) => {
    for (const it of computers) {
      const row = await current(it)
      assert.ok(works(it), `${it.name} has no hub that lets it in: ${JSON.stringify([it.now, it.left])}`)
      assert.ok(row && [it.now, it.left].some(use => use?.join === row.id), `${it.name} doesn’t know the join that new work gets`)
      assert.ok(hubOf(it.left?.join === row.id ? it.left : it.now)?.on, `${it.name} gets work for a hub that is off`)
    }
  }
  const newServer = async () => {
    const before = at
    if (before !== first) await before.platform.close()
    at = await opening({ database: first.platform.database, start: before.platform.clock.now() })
  }
  const world = async (names = ['Desktop', 'Laptop', 'Mini', 'Studio']) => {
    const [desktop, laptop, mini, studio] = await Promise.all(names.map(name => name)).then(async all => [await pair(all[0]!), await pair(all[1]!), await pair(all[2]!), await pair(all[3]!)] as const)
    desktop.accounts = [account('old-1', 'DeepSeek')]
    studio.accounts = [account('new-1', 'DeepSeek 2')]
    const all = [desktop, laptop, mini, studio]
    await go(all, 1)
    assert.equal((await put(desktop, [laptop, mini])).status, 200)
    for (let i = 0; i < 12 && (i === 0 || await plan()); i++) await go(all, 1)
    await safe([laptop, mini])
    return { desktop, laptop, mini, studio, all, callers: [laptop, mini] }
  }
  return {
    person, everyone, now, twice, planted, records: () => records!, call, by, pair, beat, go, plan, put, move, press, stay, rows, current, kept, works, safe, newServer, world, away: (ms: number) => at.platform.clock.advance(ms),
    get platform() { return at.platform }, get app() { return at.app }, get handle() { return handle! },
  }
}

export const usesOnly = async (s: Awaited<ReturnType<typeof setup>>, hub: Runner, computers: readonly Runner[]) => {
  const rows = (await s.rows()).filter(({ caller_id }) => computers.some(({ machineId }) => machineId === caller_id))
  assert.deepEqual(rows.map(({ caller_id, hub_id, place, state }) => [caller_id, hub_id, place, state]).toSorted(), computers.map(({ machineId }) => [machineId, hub.machineId, 'current', 'joined']).toSorted())
  for (const it of computers) assert.deepEqual([s.works(it), it.next, it.left], [true, null, null])
}

