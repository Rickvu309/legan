import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LATEST_RUNNER_VERSION } from './modules/machines/index.ts'
import { heardAt } from './modules/machines/testing/heard.ts'
import type { MachineId } from './platform/index.ts'
import { LINES, type Person } from './testing/addresses.ts'
import { invitedWorkspace } from './testing/invited.ts'
import { REPO, standInComputer, type StandIn } from './testing/standInComputer.ts'
import { eachFinds, recordsOf, whoFinds } from './testing/twoPeople.ts'

const MINUTE = 60_000
const DAY = '2026-12-16'
const LINK = 'https://login.tailscale.com/a/madeup0000001'
const DESK = { address: '100.64.0.9:47820', key: 'Quarry key', guest: 'Quarry visitor', id: 'guest_quarry_now' }
const COUNTS = { kind: null, fresh: 5, cached: 0, written: 0, output: 5, requests: 1, notCounted: 0 }
const BUILT = 'Built through the hub.'
const DONE = { type: 'done', text: 'Result ended.', files: [], usage: { own: { 'claude-haiku': { fresh: 5, cached: 0, written: 0, output: 5 } } } }

const place = await invitedWorkspace()
const { platform, owner, admin, member, colleague, guest, stranger, bot } = place
for (const who of [admin, member, colleague, guest]) Object.assign(who.headers, place.named(who))
const others = [admin, member, colleague, guest, stranger]

const yes = { state: 'yes', why: null, fix: null }
const staysOn = { sleep: yes, restart: yes, power: yes, battery: false }
const caller = { id: DESK.id, by: 'code', name: DESK.guest, computer: 'Quarry laptop', lastUsedAt: null, limit: null, used: null, reached: false, change: null }
const state = { address: DESK.address, version: null, accounts: [{ id: 'quarry-acc-1', label: DESK.key, kind: 'key', form: 'anthropic', on: true }], callers: [], guests: [caller] }
const network = { tailscale: 'running', keyExpiresAt: null, blocksIncoming: false, mark: null, sharing: false, addresses: [] }

const hub = await standInComputer(place, owner, 'Quarry workstation', { staysOn, network, hub: { rev: null, on: true, state } })
const desk = await standInComputer(place, owner, 'Quarry notebook', { staysOn, network, hub: { rev: null, state: null } })
const spare = await standInComputer(place, owner, 'Quarry spare', { staysOn, network, hub: { rev: null, state: null } })
const source = `claude/hub/${hub.machineId}`
const pick = { source, machine: desk.machineId }
const runs: string[] = []

const told = async (path: string, computer: StandIn, body: object) => {
  const { status, text } = await place.send('POST', { path, headers: computer.headers, body })
  assert.ok(status < 300, `${path} ${status} ${text}`)
}

async function joins(): Promise<void> {
  const { join } = await owner.ok<{ join: { id: string } }>('PUT', `/machines/${desk.machineId}/hub`, { hub: hub.machineId })
  await told('/runner/hub/offer', desk, { join: join.id, hash: 'a'.repeat(64), address: '100.64.0.7' })
  await told('/runner/hub/answer', hub, { join: join.id, joined: true })
}

async function builds(): Promise<void> {
  const target = { machine: desk.machineId, machineName: 'Quarry notebook', account: source, accountLabel: 'the hub on Quarry workstation', accountMachine: hub.machineId, accountMachineName: 'Quarry workstation', agent: 'claude', model: null, repository: REPO, title: BUILT }
  const put = (collection: string, id: string, data: object) => ({ mutationId: `factory:${place.fresh()}`, op: 'put', collection, id, data: { ...data } }) as const
  const results = await place.records.mutate(owner.accountId, 'server:factory', [
    put('workOrders', 'wor_quarry', { title: BUILT, project: null, stage: 'ready', target: { machine: target.machine, account: source, model: null } }),
    put('workAttempts', 'att_quarry', { order: 'wor_quarry', n: 1, state: 'finished', accepted: true, target }),
  ])
  assert.deepEqual(results.map(({ status }) => status), ['applied', 'applied'])
}

async function asks(message: string, more: object): Promise<string> {
  const { run } = await owner.ok<{ run: { id: string } }>('POST', '/runs', { requestId: place.fresh(), sessionId: place.fresh(), message, pick, ...more })
  runs.push(run.id)
  return run.id
}

const quiet = (computer: StandIn, minutes: number) => heardAt(platform.db, computer.machineId as MachineId, new Date(platform.clock.now().getTime() - minutes * MINUTE))

const readAt = (route: string): string[] => {
  const path = route.replace('GET /api', '').replace('/hub/hours', '/hub/hours?zone=UTC').replace('/hub/usage', '/hub/usage?from=2026-12-14').replace('/hub/used', '/hub/used?from=2026-12-14')
    .replace('/machines/targets', `/machines/targets?repository=${encodeURIComponent(REPO)}`).replace('/runs/tokens', '/runs/tokens?from=2026-12-10&days=7&zone=UTC').replace('/project-history', '/project-history?zone=UTC').replace(':day', `${DAY}?zone=UTC`).replace('/:n', '/1')
  const ids = path.startsWith('/machines/') ? [hub, desk, spare].map(({ machineId }) => machineId) : path.startsWith('/documents/') ? ['shared'] : /^\/(decks\/)?runs\//.test(path) ? runs : []
  return path.includes(':id') ? ids.map(id => path.replace(':id', id)) : [path]
}

const ELSEWHERE = /stream$|\/files\/:|\/factory\/|\/slides$/
const paths = () => LINES.filter(({ route, who }) => who === 'signed-in' && route.startsWith('GET ') && !ELSEWHERE.test(route)).flatMap(({ route }) => readAt(route))

async function reads(who: Person): Promise<string> {
  const said = who === guest ? [] : [await recordsOf(place, who)]
  for (const path of paths()) {
    const { text } = await who.ask('GET', { path })
    const asked = [...runs, hub.machineId, desk.machineId, spare.machineId].filter(id => path.includes(id))
    said.push(asked.reduce((left, id) => (who === owner ? left : left.replaceAll(id, '<asked>')), text))
  }
  return said.join('\n')
}

test('in a workspace of several people the owner alone reads about their hub, its plan, its sign-in and the work through it', async () => {
  await owner.put('documents', 'shared', { owner: owner.accountId, title: 'Shared plan.', body: [{ id: 'b1', type: 'p', text: 'Shared text.' }], visibility: 'Restricted', access: [admin, member, colleague, guest].map(who => ({ person: who.accountId, role: 'Can view' })) })
  await owner.ok('PATCH', '/bot/notices', { zone: 'UTC', quiet: { from: '00:00', to: '00:00' } })
  await joins()
  const { plan } = await owner.ok<{ plan: { id: string } }>('PUT', '/hub-plan', { hub: spare.machineId, computers: [] })
  await owner.ok('POST', `/machines/${hub.machineId}/tailscale/sign-in`)
  const { commands } = await hub.tell<{ commands: Array<{ type: string; request?: string }> }>('/runner/poll', { agents: [], running: [], version: LATEST_RUNNER_VERSION, commands: true, staysOn, network, hub: { rev: null, on: true, state } })
  const request = commands.find(({ type }) => type === 'hub_request')?.request
  assert.ok(request)
  await told('/runner/hub/requests/start', hub, { request })
  await told('/runner/hub/tailscale', hub, { request, step: 'link', link: LINK })
  await told('/runner/hub/usage', hub, { ledger: 'quarry-ledger', names: { [DESK.id]: DESK.guest }, days: [{ day: DAY, totals: [{ caller: DESK.id, account: 'quarry-acc-1', model: 'claude-haiku', ...COUNTS }] }], hours: [{ at: `${DAY}T10:00:00.000Z`, tokens: 10, requests: 1 }] })

  await asks('Message ended.', { sources: ['shared'] })
  const ended = await desk.next(({ id }) => id === runs[0])
  assert.ok(ended.hub)
  await desk.report(ended, { type: 'started', sessionId: 'agent-session-quarry' }, { type: 'text', text: 'Step ended.' }, DONE)

  await builds()

  const { link } = await owner.ok<{ link: string }>('POST', `/machines/${hub.machineId}/tailscale/link`)
  assert.equal(link, LINK)
  const shown = ['Quarry', ...[hub, desk, spare].map(({ machineId }) => machineId), DESK.id, plan.id, '/hub/mach_']
  const words = [...shown, BUILT, DESK.address, LINK]
  const shared = ['Message ended.', 'Result ended.']
  assert.deepEqual(await whoFinds([owner], shown, reads), eachFinds([owner], shown))
  assert.deepEqual(await whoFinds(others, words, reads), [])
  assert.deepEqual(await whoFinds([owner, ...others], shared, reads), eachFinds([owner, admin, member, colleague], shared))

  platform.clock.advance(60 * MINUTE)
  await hub.claim()
  platform.clock.advance(20 * MINUTE)
  await quiet(hub, 20)
  await desk.claim()
  const waits = await asks('Message waits.', { documentId: 'shared' })
  const { run } = await owner.ok<{ run: { queuedReason: string } }>('GET', `/runs/${waits}`)
  assert.match(run.queuedReason, /Quarry workstation/)
  await bot.lookAtHubs()
  await platform.outbox.drain()
  assert.match(await reads(owner), /Your hub on Quarry workstation has been off since/)
  assert.deepEqual(await whoFinds(others, words, reads), [])

  await owner.ok('DELETE', `/machines/${desk.machineId}/hub`)
  await desk.claim()
  await platform.outbox.drain()
  assert.deepEqual(await whoFinds(others, words, reads), [])
})
