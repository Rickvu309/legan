import assert from 'node:assert/strict'
import { test } from 'node:test'
import { eachForItsOwn, twoAccounts, way, type Person } from './testing/addresses.ts'
import { REPO, standInComputer } from './testing/standInComputer.ts'

const MARKED = { computer: 'Heronsgate', address: 'Kittiwake', key: 'Marshwood', guest: 'Saltmarsh' }
const OTHER = { computer: 'Plain desk', address: 'Plain address', key: 'Plain key', guest: 'Plain guest' }
const DAY = '2026-12-16'

const two = await twoAccounts()
const { first, second } = two

const COUNTS = { kind: null, fresh: 1, cached: 0, written: 0, output: 1, requests: 1, notCounted: 0 }

async function sample(who: Person, words: typeof MARKED) {
  const { name, ids, ok, all, at } = who
  Object.assign(ids, { guest: `guest_${name}_now`, former: `guest_${name}_before`, mark: `guest_${name}_uses` })
  const guest = { id: at('guest'), by: 'code', name: words.guest, computer: `${name} laptop`, lastUsedAt: null, limit: null, used: null, reached: false, change: null }
  const state = { address: '100.64.0.9:47820', version: '0.2.40', accounts: [{ id: `${name}-acc-1`, label: words.key, kind: 'key', form: 'anthropic', on: true }], callers: [], guests: [guest] }
  const uses = { mark: at('mark'), name: `${name} neighbour`, state: 'answers', forms: [] }
  const network = { tailscale: 'running', keyExpiresAt: null, blocksIncoming: false, mark: null, sharing: false, addresses: [{ id: `${name}-src`, rev: 1, on: 'network', open: null }] }
  const sources = [{ id: `${name}-src`, agent: 'claude', name: words.address, kind: 'key', host: '192.168.1.5:8000', model: null, rev: 1, problem: null }]

  const old = await standInComputer(two, who, `${words.computer} again`)
  two.platform.clock.advance(3_600_000)
  const desk = await standInComputer(two, who, words.computer, { sources, network, hub: { rev: null, state: null, uses } })
  const attic = await standInComputer(two, who, `${words.computer} attic`, { network, hub: { rev: null, state, uses: null } })
  const again = await standInComputer(two, who, `${words.computer} again`, { hub: { rev: null, state: null, uses: null } })
  const spare = await standInComputer(two, who, `${words.computer} spare`, { hub: { rev: null, state: null, uses: null } })
  Object.assign(ids, { desk: desk.machineId, attic: attic.machineId, old: old.machineId, again: again.machineId, spare: spare.machineId, account: await desk.connect() })
  const source = (await all('aiSources')).find(({ data }) => data['machine'] === desk.machineId)
  assert.ok(source, 'no address is shown')
  ids['source'] = source.id
  await ok('POST', `/machines/${at('desk')}/sources/${at('source')}/check`)
  await ok('PUT', `/machines/${at('desk')}/hub`, { hub: at('attic') })
  const { plan } = await ok<{ plan: { id: string } }>('PUT', '/hub-plan', { hub: at('spare'), computers: [at('again')] })
  ids['plan'] = plan.id
  ids['request'] = (await ok<{ request: { id: string } }>('POST', `/machines/${at('attic')}/hub/requests`, { action: 'hub_on' })).request.id
  await attic.tell('/runner/hub/usage', { ledger: `${name}-ledger`, names: { [at('guest')]: words.guest, [at('former')]: `${words.guest} before` }, days: [{ day: DAY, totals: [at('guest'), at('former')].map(caller => ({ caller, account: `${name}-acc-1`, model: 'claude-haiku', ...COUNTS })) }] })
  await desk.tell('/runner/hub/used', { mark: at('mark'), name: `${name} neighbour`, ledger: `${name}-used-ledger`, days: [{ day: DAY, totals: [{ model: 'claude-haiku', ...COUNTS }] }] })
}

await sample(first, MARKED)
await sample(second, OTHER)

const WAYS = [
  way('POST /api/machines/pairing', () => ({ path: '/machines/pairing' })),
  way('GET /api/machines', () => ({ path: '/machines' })),
  way('GET /api/machines/targets', () => ({ path: `/machines/targets?repository=${encodeURIComponent(REPO)}` })),
  way('GET /api/machines/left', () => ({ path: '/machines/left' })),
  way('GET /api/machines/:id/addresses', at => ({ path: `/machines/${at('desk')}/addresses` })),
  way('GET /api/machines/:id/on-times', at => ({ path: `/machines/${at('desk')}/on-times` })),
  way('GET /api/machines/:id/stays-on', at => ({ path: `/machines/${at('desk')}/stays-on` })),
  way('GET /api/machines/:id/others', at => ({ path: `/machines/${at('desk')}/others` })),
  way('GET /api/machines/:id/hub/accounts', at => ({ path: `/machines/${at('attic')}/hub/accounts` })),
  way('GET /api/machines/:id/hub/usage', at => ({ path: `/machines/${at('attic')}/hub/usage?from=2026-12-14` })),
  way('GET /api/machines/:id/hub/hours', at => ({ path: `/machines/${at('attic')}/hub/hours?zone=UTC` })),
  way('GET /api/machines/:id/hub/used', at => ({ path: `/machines/${at('desk')}/hub/used?from=2026-12-14` })),
  way('GET /api/machines/:id/hub/former', at => ({ path: `/machines/${at('attic')}/hub/former` })),
  way('GET /api/machines/:id/hub/requests', at => ({ path: `/machines/${at('attic')}/hub/requests` })),
  way('GET /api/machines/:id/hub/plan', at => ({ path: `/machines/${at('attic')}/hub/plan` })),
  way('PUT /api/hub-plan', at => ({ path: '/hub-plan', body: { hub: at('spare'), computers: [] } })),
  way('PUT /api/hub-plan', (at, own) => ({ path: '/hub-plan', body: { hub: own('spare'), computers: [at('again')] } })),
  way('POST /api/hub-plan/:id/again', at => ({ path: `/hub-plan/${at('plan')}/again`, body: {} })),
  way('POST /api/hub-plan/:id/again', (at, own) => ({ path: `/hub-plan/${own('plan')}/again`, body: { machine: at('again') } })),
  way('POST /api/machines/:id/hub/requests', at => ({ path: `/machines/${at('attic')}/hub/requests`, body: { action: 'hub_on' } })),
  way('DELETE /api/machines/:id/hub/requests/:request', at => ({ path: `/machines/${at('attic')}/hub/requests/${at('request')}` })),
  way('DELETE /api/machines/:id/hub/requests/:request', (at, own) => ({ path: `/machines/${own('attic')}/hub/requests/${at('request')}` })),
  way('POST /api/hub-plan/:id/now', at => ({ path: `/hub-plan/${at('plan')}/now` })),
  way('PUT /api/machines/:id/hub/costs', at => ({ path: `/machines/${at('attic')}/hub/costs`, body: { agent: 'claude', to: 'acc-1', paid: true } })),
  way('GET /api/machines/:id/tailscale', at => ({ path: `/machines/${at('attic')}/tailscale` })),
  way('GET /api/machines/:id/tailscale', (at, own) => ({ path: `/machines/${own('attic')}/tailscale?hub=${at('desk')}` })),
  way('POST /api/machines/:id/tailscale/sign-in', at => ({ path: `/machines/${at('attic')}/tailscale/sign-in` })),
  way('POST /api/machines/:id/tailscale/link', at => ({ path: `/machines/${at('attic')}/tailscale/link` })),
  way('POST /api/machines/:id/look', at => ({ path: `/machines/${at('desk')}/look` })),
  way('PUT /api/machines/:id/at-once', at => ({ path: `/machines/${at('desk')}/at-once`, body: { atOnce: 3 } })),
  way('POST /api/machines/:id/sources/:sourceId/check', at => ({ path: `/machines/${at('desk')}/sources/${at('source')}/check` })),
  way('POST /api/machines/:id/sources/:sourceId/check', (at, own) => ({ path: `/machines/${own('desk')}/sources/${at('source')}/check` })),
  way('PUT /api/machines/:id/sources/:sourceId', at => ({ path: `/machines/${at('desk')}/sources/${at('source')}`, body: { on: true } })),
  way('PUT /api/machines/:id/sources/:sourceId', (at, own) => ({ path: `/machines/${own('desk')}/sources/${at('source')}`, body: { on: true } })),
  way('POST /api/machines/:id/connections/:holderId/check', at => ({ path: `/machines/${at('desk')}/connections/${at('attic')}/check`, body: { way: 'hub' } })),
  way('POST /api/machines/:id/connections/:holderId/check', (at, own) => ({ path: `/machines/${own('desk')}/connections/${at('attic')}/check`, body: { way: 'hub' } })),
  way('PUT /api/machines/:id/hub', (at, own) => ({ path: `/machines/${at('desk')}/hub`, body: { hub: own('attic') } })),
  way('PUT /api/machines/:id/hub', (at, own) => ({ path: `/machines/${own('desk')}/hub`, body: { hub: at('attic') } })),
  way('PUT /api/machines/:id/hub/guests/:guest/limit', at => ({ path: `/machines/${at('attic')}/hub/guests/${at('guest')}/limit`, body: { limit: { tokens: null, requests: 5 } } })),
  way('PUT /api/machines/:id/hub/guests/:guest/limit', (at, own) => ({ path: `/machines/${own('attic')}/hub/guests/${at('guest')}/limit`, body: { limit: { tokens: null, requests: 6 } } })),
  way('POST /api/machines/:id/accounts', at => ({ path: `/machines/${at('attic')}/accounts`, body: { agent: 'claude', method: 'claude.ai', label: 'Another', person: null } })),
  way('DELETE /api/machines/:id/hub/former/:guest/name', at => ({ path: `/machines/${at('attic')}/hub/former/${at('former')}/name` })),
  way('DELETE /api/machines/:id/hub/guests/:guest', at => ({ path: `/machines/${at('attic')}/hub/guests/${at('guest')}` })),
  way('DELETE /api/machines/:id/hub/former/:guest/name', (at, own) => ({ path: `/machines/${own('attic')}/hub/former/${at('former')}/name` })),
  way('DELETE /api/machines/:id/hub/guests/:guest', (at, own) => ({ path: `/machines/${own('attic')}/hub/guests/${at('guest')}` })),
  way('DELETE /api/hub-plan/:id', at => ({ path: `/hub-plan/${at('plan')}` })),
  way('DELETE /api/machines/:id/hub', at => ({ path: `/machines/${at('desk')}/hub` })),
  way('DELETE /api/machines/:id/accounts/:accountId', (at, own) => ({ path: `/machines/${own('desk')}/accounts/${at('account')}` })),
  way('DELETE /api/machines/:id/accounts/:accountId', at => ({ path: `/machines/${at('desk')}/accounts/${at('account')}` })),
  way('POST /api/machines/:id/same', (at, own) => ({ path: `/machines/${own('again')}/same`, body: { earlier: at('old'), same: false } })),
  way('POST /api/machines/:id/same', at => ({ path: `/machines/${at('again')}/same`, body: { earlier: at('old'), same: true } })),
  way('PUT /api/machines/:id/paused', at => ({ path: `/machines/${at('desk')}/paused`, body: { paused: true } })),
  way('PUT /api/machines/:id/audience', at => ({ path: `/machines/${at('desk')}/audience`, body: { kind: 'person' } })),
  way('POST /api/machines/:id/audience/answer', at => ({ path: `/machines/${at('desk')}/audience/answer`, body: { yes: true, requestedAt: '2026-12-16T10:00:00.000Z' } })),
  way('DELETE /api/machines/:id', at => ({ path: `/machines/${at('spare')}` })),
]

test('each address of the computers answers for its own account', () => eachForItsOwn(two, 'computers', WAYS, { words: Object.values(MARKED) }))
