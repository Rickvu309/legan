import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId, SourcePlace, SourceRoutes } from '../../../../shared/index.ts'
import type { MachineId } from '../../platform/index.ts'
import { choose, placeAgain, type Known } from './choose.ts'
import { account, AGENTS, bench, MARK, OTHER, REPO, SHARED } from './testing/router.ts'

const WORK = { chat: { kind: 'chat' }, document: { kind: 'document', documentId: 'doc-1' }, message: { kind: 'message' }, thread: { kind: 'thread' }, factory_chat: { kind: 'factory_chat' }, build: { kind: 'build' } } as const
type Kind = keyof typeof WORK
const KINDS = Object.keys(WORK) as Kind[]
const FOR_CODEX: Kind[] = ['chat', 'document', 'message', 'build']
const CODEX_MARK = 'e'.repeat(64)
const CHATGPT = `codex/mark/${CODEX_MARK}`
const claude = account('claude', MARK)
const codex = { ...account('codex', CODEX_MARK), fingerprint: 'b'.repeat(64) }

type Where = Record<string, ReturnType<typeof account>[]>

const routesTo = (kinds: readonly Kind[], agent: AgentId, source: string, machine: string): SourceRoutes => Object.fromEntries(kinds.map(kind => [kind, { agent, source, model: null, machine }]))

async function world(where: Where) {
  const s = await bench()
  const computers = await Promise.all(Object.keys(where).map(async name => ({ name, on: await s.pair(s.person.accountId, name), away: false })))
  const beat = ({ name, on }: (typeof computers)[number], running: string[] = []) => {
    const accounts = where[name] ?? []
    return s.poll(on, accounts, running, AGENTS.map(agent => (accounts.some(one => one.agent === agent.id) ? agent : { ...agent, problem: 'signed_out' })))
  }
  for (const computer of computers) await beat(computer)
  const at = (name: string) => computers.find(one => one.name === name)!
  const id = (name: string): MachineId => at(name).on.machineId
  const run = async (kind: Kind, more: object = {}) => {
    const { id: started } = await s.start({ ...WORK[kind], ...more })
    for (const computer of computers.filter(({ away }) => !away)) {
      const given = (await beat(computer)).flatMap(command => (command.type === 'run' ? [command.run] : [])).find(one => one.id === started)
      if (!given) continue
      await s.finish(computer.on, started, given.leaseToken)
      return { to: `${computer.name}/${given.agent}`, choice: (await s.run(started)).choice }
    }
    return { to: 'waits', choice: null }
  }
  const builds = async () => {
    const { chosen, refused } = await s.runs.resolve(s.person.accountId, { kind: 'build', repository: REPO }, { person: s.person.accountId })
    return chosen ? `${computers.find(({ on }) => on.machineId === chosen.machine)?.name}/${chosen.agent}` : refused?.reason
  }
  const all = async () => {
    const out = {} as Record<Kind, string | undefined>
    for (const kind of KINDS) out[kind] = kind === 'build' ? await builds() : (await run(kind)).to
    return out
  }
  const set = (routes: SourceRoutes, home: string) => s.set({ routes, machine: id(home) })
  return { ...s, at, id, run, builds, all, set, beat }
}

const CASES: { name: string; where: Where; ticked: readonly Kind[]; agent?: AgentId; before?: SourceRoutes }[] = [
  { name: 'one kind, the account on two computers', where: { Laptop: [claude], Desktop: [claude] }, ticked: ['document'] },
  { name: 'one kind, the account on the hub alone', where: { Laptop: [account('claude', OTHER)], Desktop: [claude] }, ticked: ['document'] },
  { name: 'all kinds, the account on two computers', where: { Laptop: [claude], Desktop: [claude] }, ticked: KINDS },
  { name: 'one kind, while chats are set to another account that is on both', where: { Laptop: [claude, codex], Desktop: [claude, codex] }, ticked: ['document'], before: { chat: { agent: 'codex', source: CHATGPT, model: null } } },
  { name: 'all that Codex does, while each computer has its own Claude account', where: { Laptop: [account('claude', OTHER)], Desktop: [claude, codex] }, ticked: FOR_CODEX, agent: 'codex' },
  { name: 'all that Codex does, while Claude is on two other computers', where: { Laptop: [account('claude', OTHER)], Studio: [claude], Desktop: [codex] }, ticked: FOR_CODEX, agent: 'codex' },
]

for (const { name, where, ticked, agent = 'claude', before = {} } of CASES) {
  test(`exactly the work that names a computer moves there: ${name}`, async () => {
    const s = await world(where)
    await s.set(before, 'Laptop')
    const was = await s.all()
    await s.set({ ...before, ...routesTo(ticked, agent, agent === 'claude' ? SHARED : CHATGPT, s.id('Desktop')) }, 'Laptop')
    assert.deepEqual(await s.all(), { ...was, ...Object.fromEntries(ticked.map(kind => [kind, `Desktop/${agent}`])) })
  })
}

test('work whose computer was set says that the person chose the computer', async () => {
  const s = await world({ Laptop: [claude], Desktop: [claude] })
  await s.set(routesTo(['document'], 'claude', SHARED, s.id('Desktop')), 'Laptop')
  const { to, choice } = await s.run('document')
  assert.deepEqual([to, choice?.reason, choice?.computer], ['Desktop/claude', 'your_setting', 'picked'])
})

test('work goes on as before while the computer it names is away, was removed, holds another account or is not a computer', async () => {
  const s = await world({ Laptop: [claude], Desktop: [claude], Studio: [codex] })
  const goes = async (machine: unknown) => {
    await s.set(routesTo(['document'], 'claude', SHARED, machine as string), 'Laptop')
    return (await s.run('document')).to
  }
  assert.equal(await goes(s.id('Desktop')), 'Desktop/claude')
  for (const wrong of [s.id('Studio'), 'mach_nobody', 7, null, '']) assert.equal(await goes(wrong), 'Laptop/claude', String(wrong))
  s.at('Desktop').away = true
  assert.equal((await s.request('DELETE', `/api/machines/${s.id('Desktop')}`, { headers: s.person.headers })).status, 204)
  assert.equal(await goes(s.id('Desktop')), 'Laptop/claude')
})

test('work goes to the default computer while the one it names is offline or paused, and back after', async () => {
  const s = await world({ Laptop: [claude], Desktop: [claude] })
  await s.set(routesTo(['document'], 'claude', SHARED, s.id('Desktop')), 'Laptop')
  const pause = async (paused: boolean) => assert.equal((await s.request('PUT', `/api/machines/${s.id('Desktop')}/paused`, { headers: s.person.headers, body: { paused } })).status, 200)
  await pause(true)
  assert.equal((await s.run('document')).to, 'Laptop/claude')
  await pause(false)
  assert.equal((await s.run('document')).to, 'Desktop/claude')
  s.at('Desktop').away = true
  s.platform.clock.advance(10 * 60_000)
  await s.beat(s.at('Laptop'))
  assert.equal((await s.run('document')).to, 'Laptop/claude')
})

test('the same account picked by hand without a computer uses the one that was set, and a computer picked by hand wins', async () => {
  const s = await world({ Laptop: [claude], Desktop: [claude] })
  await s.set(routesTo(['document'], 'claude', SHARED, s.id('Desktop')), 'Laptop')
  assert.equal((await s.run('document', { pick: { agent: 'claude' } })).to, 'Desktop/claude')
  assert.equal((await s.run('document', { pick: { source: SHARED } })).to, 'Desktop/claude')
  assert.equal((await s.run('document', { pick: { source: SHARED, machine: s.id('Laptop') } })).to, 'Laptop/claude')
})

test('another account picked by hand does not follow the computer that was set for the first one', async () => {
  const s = await world({ Laptop: [claude, codex], Desktop: [claude, codex] })
  await s.set(routesTo(['document'], 'claude', SHARED, s.id('Desktop')), 'Laptop')
  assert.equal((await s.run('document', { pick: { source: CHATGPT } })).to, 'Laptop/codex')
})

test('waiting work moved by hand to another account leaves the computer that was set for the first one', async () => {
  const s = await world({ Laptop: [claude, codex], Desktop: [claude, codex] })
  await s.set(routesTo(['document'], 'claude', SHARED, s.id('Desktop')), 'Laptop')
  const { id } = await s.start(WORK.document)
  const moved = await s.request('POST', `/api/runs/${id}/rerun`, { headers: s.person.headers, body: { requestId: 'move-1', pick: { source: CHATGPT } } })
  assert.equal(moved.status, 200, await moved.text())
  for (const [name, runs] of [['Desktop', []], ['Laptop', [id]]] as const) {
    const given = (await s.beat(s.at(name))).flatMap(command => (command.type === 'run' ? [command.run.id] : []))
    assert.deepEqual(given, runs, name)
  }
})

test('a conversation stays on the computer that has it when its kind of work is set to another one', async () => {
  const s = await world({ Laptop: [claude], Desktop: [claude] })
  await s.set({}, 'Laptop')
  assert.equal((await s.run('chat', { sessionId: 'talk' })).to, 'Laptop/claude')
  await s.set(routesTo(['chat'], 'claude', SHARED, s.id('Desktop')), 'Laptop')
  assert.equal((await s.run('chat', { sessionId: 'talk' })).to, 'Laptop/claude')
  assert.equal((await s.run('chat', { sessionId: 'new' })).to, 'Desktop/claude')
})

test('a build runs where its repository is, also when its kind of work names another computer', async () => {
  const s = await world({ Laptop: [claude], Desktop: [claude] })
  await s.poll(s.at('Desktop').on, [claude], [], AGENTS.slice(0, 1), { repos: [] })
  await s.set(routesTo(['build'], 'claude', SHARED, s.id('Desktop')), 'Desktop')
  assert.equal(await s.builds(), 'Laptop/claude')
})

test('a computer that is paired again keeps the work that names it, and other work keeps its own computer', async () => {
  const s = await world({ Laptop: [claude], Desktop: [claude] })
  const [laptop, old] = [s.id('Laptop'), s.id('Desktop')]
  await s.set({ ...routesTo(['document'], 'claude', SHARED, old), ...routesTo(['chat'], 'claude', SHARED, laptop) }, 'Laptop')
  s.platform.clock.advance(1)
  const { code } = await s.machines.createPairingCode(s.person.accountId, s.person.accountId)
  const res = await s.request('POST', '/api/runner/pair', { body: { code, name: 'Desktop', os: 'Ubuntu 24.04', previousToken: s.at('Desktop').on.token } })
  assert.equal(res.status, 200)
  const now = (await res.json()) as { token: string; machineId: MachineId }
  assert.notEqual(now.machineId, old)
  await s.platform.outbox.drain()
  const saved = (await s.records.snapshot(s.person.accountId)).records.find(one => one.collection === 'settings')?.data as { machine: string; routes: SourceRoutes }
  assert.deepEqual([saved.machine, saved.routes.document?.machine, saved.routes.chat?.machine], [laptop, now.machineId, laptop])
  Object.assign(s.at('Desktop').on, now)
  await s.beat(s.at('Desktop'))
  assert.equal((await s.run('document')).to, 'Desktop/claude')
})

const none = { left: new Map<string, string>(), guests: () => false, ended: () => false }
const place = (machine: string): SourcePlace => ({ source: 'mine', own: `${machine}/claude`, agent: 'claude', label: 'm', machine, machineName: machine, owner: 'me', state: 'ready', on: true, shares: false })
const facts = (kind: Kind, machine: string, { withRepository = ['Laptop', 'Desktop'], ended = false } = {}): Known => ({
  places: [place('Laptop'), place('Desktop')], settings: { agent: 'claude', machine: 'Laptop', routes: { [kind]: { agent: 'claude', source: 'mine', model: null, machine } } }, blocked: new Map(), knowModes: new Set(), holds: () => false, gaps: new Map(), limits: new Map(), builders: new Set(), ...none, forComputers: () => ({ ...none, ended: () => ended }), held: () => null,
  computers: ['Laptop', 'Desktop'].map(id => ({ id, name: id, owner: 'me', state: 'ready', repositories: withRepository.includes(id) ? [REPO] : [] })),
})

const drafts = (withRepository: string[]) => {
  const { machine, bound } = choose({ kind: 'factory_chat', starter: 'me', repository: REPO }, facts('factory_chat', 'Desktop', { withRepository }))
  return [machine, bound?.prefer, bound?.set]
}

test('drafting for a project goes to the computer that was set when the repository is there, and else to the one that has it', () => {
  assert.deepEqual(drafts(['Laptop', 'Desktop']), ['Desktop', 'Desktop', true])
  assert.deepEqual(drafts(['Laptop']), ['Laptop', 'Laptop', undefined])
})

test('work that goes on with the account that was set, and has no computer yet, goes to the computer that was set', () => {
  assert.equal(choose({ kind: 'chat', starter: 'me', earlier: { agent: 'claude', source: 'mine', model: null, machine: null } }, facts('chat', 'Desktop')).machine, 'Desktop')
})

const afterItsAccount = (set?: true) => placeAgain('thread', { bound: { agent: 'claude', source: 'gone', only: null, prefer: 'Desktop', set, repository: null, lent: false }, picked_account: null }, 'me', facts('thread', 'Desktop', { ended: true })).bound.prefer

test('a bot whose account is gone leaves the computer that was set for that account, and keeps the one that has its conversation', () => {
  assert.deepEqual([afterItsAccount(true), afterItsAccount()], [null, 'Desktop'])
})
