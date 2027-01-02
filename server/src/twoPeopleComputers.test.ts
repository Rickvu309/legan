import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asForNobody, LINES, type Ask, type Person } from './testing/addresses.ts'
import { standInComputer } from './testing/standInComputer.ts'
import { invitedWorkspace } from './testing/invited.ts'
import { eachFinds, recordsOf, whoFinds } from './testing/twoPeople.ts'

type Names = 'desk' | 'attic' | 'old' | 'again' | 'source' | 'account' | 'guest' | 'former' | 'plan'
type Ids = Readonly<Record<Names, string>>
type Try = readonly [route: string, of: Names, ask: (id: string, ids: Ids, mine: string) => Ask, control?: 'left out']

const place = await invitedWorkspace()
const { platform, owner, admin, member, colleague, guest, stranger } = place
for (const who of [admin, member, colleague, guest, stranger]) who.headers['x-legan-workspace'] = who.accountId
const DAY = '2026-12-16'
const COUNTS = { kind: null, fresh: 1, cached: 0, written: 0, output: 1, requests: 1, notCounted: 0 }
const read = (who: Person) => recordsOf(place, who)

const reports = (name: string, n: number) => {
  const src = `${name}-src`
  const caller = { id: `guest_${name}_now`, by: 'code', name: `Visitor of ${name}`, computer: `${name} laptop`, lastUsedAt: null, limit: null, used: null, reached: false, change: null }
  return {
    network: { tailscale: 'running', keyExpiresAt: null, blocksIncoming: false, mark: null, sharing: false, addresses: [{ id: src, rev: 1, on: 'network', open: null }] },
    sources: [{ id: src, agent: 'claude', name: `Address of ${name}`, kind: 'key', host: `192.168.1.${n}:8000`, model: null, rev: 1, problem: null }],
    state: { address: `100.64.0.${n}:47820`, version: '0.2.40', accounts: [{ id: `${name}-acc-1`, label: `Key of ${name}`, kind: 'key', form: 'anthropic', on: true }], callers: [], guests: [caller] },
    uses: { mark: `guest_${name}_uses`, name: `Neighbour of ${name}`, state: 'answers', forms: [] },
  }
}

const wordsOf = (name: string) => ['Desk', 'Attic', 'Address', 'Visitor', 'Neighbour'].map(word => `${word} of ${name}`)

async function sample(who: Person, name: string, n: number): Promise<Ids> {
  const { network, sources, state, uses } = reports(name, n)
  const [now, former] = [`guest_${name}_now`, `guest_${name}_before`]
  const old = await standInComputer(place, who, `Again of ${name}`)
  platform.clock.advance(3_600_000)
  const desk = await standInComputer(place, who, `Desk of ${name}`, { sources, network, hub: { rev: null, state: null, uses } })
  const attic = await standInComputer(place, who, `Attic of ${name}`, { network, hub: { rev: null, state, uses: null } })
  const again = await standInComputer(place, who, `Again of ${name}`, { hub: { rev: null, state: null, uses: null } })
  const account = await desk.connect()
  const source = (await who.all('aiSources')).find(({ data }) => data['machine'] === desk.machineId)
  assert.ok(source, 'no address is shown')
  await who.ok('POST', `/machines/${desk.machineId}/sources/${source.id}/check`)
  await who.ok('PUT', `/machines/${desk.machineId}/hub`, { hub: attic.machineId })
  await attic.tell('/runner/hub/usage', { ledger: `${name}-ledger`, names: { [now]: `Visitor of ${name}`, [former]: `Earlier of ${name}` }, days: [{ day: DAY, totals: [now, former].map(caller => ({ caller, account: `${name}-acc-1`, model: 'claude-haiku', ...COUNTS })) }] })
  await desk.tell('/runner/hub/used', { mark: uses.mark, name: uses.name, ledger: `${name}-used-ledger`, days: [{ day: DAY, totals: [{ model: 'claude-haiku', ...COUNTS }] }] })
  const { plan } = await who.ok<{ plan: { id: string } }>('PUT', '/hub-plan', { hub: again.machineId, computers: [desk.machineId] })
  return { desk: desk.machineId, attic: attic.machineId, old: old.machineId, again: again.machineId, source: source.id, account, guest: now, former, plan: plan.id }
}

test('F8 the addresses, hubs and hub uses of the owner are in the records of the owner alone', async () => {
  await sample(owner, 'records', 9)
  const words = wordsOf('records')
  assert.deepEqual(await whoFinds([owner, admin, member, colleague, guest, stranger], words, read), eachFinds([owner], words))
})

test('F8 the addresses, hubs and hub uses of a member are in the records of the member alone', async () => {
  const { network, sources, state, uses } = reports('quorn', 8)
  await standInComputer(place, member, 'Desk of quorn', { sources, network, hub: { rev: null, state: null, uses } })
  await standInComputer(place, member, 'Attic of quorn', { network, hub: { rev: null, state, uses: null } })
  const words = wordsOf('quorn')
  const found = await whoFinds([owner, admin, member, colleague, guest, stranger], words, read)
  assert.deepEqual(found, eachFinds([member], words))
  for (const who of [admin, member, colleague]) {
    const shared = await who.ok('GET', '/sync/snapshot', undefined, place.named(who))
    assert.ok(words.every(word => !JSON.stringify(shared).includes(word)))
  }
})

const TRIES: readonly Try[] = [
  ['GET /api/machines/:id/addresses', 'desk', id => ({ path: `/machines/${id}/addresses` })],
  ['GET /api/machines/:id/others', 'desk', id => ({ path: `/machines/${id}/others` })],
  ['GET /api/machines/:id/hub/usage', 'attic', id => ({ path: `/machines/${id}/hub/usage?from=2026-12-14` })],
  ['GET /api/machines/:id/hub/used', 'desk', id => ({ path: `/machines/${id}/hub/used?from=2026-12-14` })],
  ['GET /api/machines/:id/hub/former', 'attic', id => ({ path: `/machines/${id}/hub/former` })],
  ['GET /api/machines/:id/hub/hours', 'attic', id => ({ path: `/machines/${id}/hub/hours?zone=UTC` })],
  ['GET /api/machines/:id/on-times', 'desk', id => ({ path: `/machines/${id}/on-times` })],
  ['GET /api/machines/:id/hub/requests', 'attic', id => ({ path: `/machines/${id}/hub/requests` })],
  ['POST /api/machines/:id/hub/requests', 'attic', id => ({ path: `/machines/${id}/hub/requests`, body: { action: 'hub_on' } })],
  ['DELETE /api/machines/:id/hub/requests/:request', 'attic', id => ({ path: `/machines/${id}/hub/requests/hrq_unknown` })],
  ['PUT /api/machines/:id/hub/costs', 'attic', id => ({ path: `/machines/${id}/hub/costs`, body: { agent: 'claude', to: 'unknown', paid: true } })],
  ['GET /api/machines/:id/hub/accounts', 'attic', id => ({ path: `/machines/${id}/hub/accounts` })],
  ['GET /api/machines/:id/tailscale', 'attic', id => ({ path: `/machines/${id}/tailscale` })],
  ['POST /api/machines/:id/tailscale/sign-in', 'attic', id => ({ path: `/machines/${id}/tailscale/sign-in` })],
  ['POST /api/machines/:id/tailscale/link', 'attic', id => ({ path: `/machines/${id}/tailscale/link` })],
  ['GET /api/machines/:id/stays-on', 'desk', id => ({ path: `/machines/${id}/stays-on` })],
  ['GET /api/machines/:id/hub/plan', 'attic', id => ({ path: `/machines/${id}/hub/plan` })],
  ['POST /api/hub-plan/:id/again', 'plan', id => ({ path: `/hub-plan/${id}/again`, body: {} })],
  ['POST /api/hub-plan/:id/now', 'plan', id => ({ path: `/hub-plan/${id}/now` }), 'left out'],
  ['POST /api/machines/:id/look', 'desk', id => ({ path: `/machines/${id}/look` })],
  ['PUT /api/machines/:id/at-once', 'desk', id => ({ path: `/machines/${id}/at-once`, body: { atOnce: 3 } })],
  ['POST /api/machines/:id/sources/:sourceId/check', 'desk', (id, { source }) => ({ path: `/machines/${id}/sources/${source}/check` })],
  ['POST /api/machines/:id/sources/:sourceId/check', 'source', (id, _ids, mine) => ({ path: `/machines/${mine}/sources/${id}/check` })],
  ['PUT /api/machines/:id/sources/:sourceId', 'desk', (id, { source }) => ({ path: `/machines/${id}/sources/${source}`, body: { on: true } })],
  ['PUT /api/machines/:id/sources/:sourceId', 'source', (id, _ids, mine) => ({ path: `/machines/${mine}/sources/${id}`, body: { on: true } })],
  ['POST /api/machines/:id/connections/:holderId/check', 'desk', (id, { attic }) => ({ path: `/machines/${id}/connections/${attic}/check`, body: { way: 'hub' } })],
  ['POST /api/machines/:id/connections/:holderId/check', 'attic', (id, _ids, mine) => ({ path: `/machines/${mine}/connections/${id}/check`, body: { way: 'hub' } })],
  ['PUT /api/machines/:id/hub', 'desk', (id, { attic }) => ({ path: `/machines/${id}/hub`, body: { hub: attic } })],
  ['PUT /api/machines/:id/hub', 'attic', (id, _ids, mine) => ({ path: `/machines/${mine}/hub`, body: { hub: id } })],
  ['PUT /api/machines/:id/hub/guests/:guest/limit', 'attic', (id, ids) => ({ path: `/machines/${id}/hub/guests/${ids.guest}/limit`, body: { limit: { tokens: null, requests: 5 } } })],
  ['POST /api/machines/:id/accounts', 'attic', id => ({ path: `/machines/${id}/accounts`, body: { agent: 'claude', method: 'claude.ai', label: 'Another', person: null } })],
  ['DELETE /api/machines/:id/hub/former/:guest/name', 'attic', (id, { former }) => ({ path: `/machines/${id}/hub/former/${former}/name` })],
  ['DELETE /api/machines/:id/hub/guests/:guest', 'attic', (id, ids) => ({ path: `/machines/${id}/hub/guests/${ids.guest}` })],
  ['DELETE /api/hub-plan/:id', 'plan', id => ({ path: `/hub-plan/${id}` }), 'left out'],
  ['DELETE /api/machines/:id/hub', 'desk', id => ({ path: `/machines/${id}/hub` })],
  ['DELETE /api/machines/:id/accounts/:accountId', 'account', (id, _ids, mine) => ({ path: `/machines/${mine}/accounts/${id}` }), 'left out'],
  ['DELETE /api/machines/:id/accounts/:accountId', 'desk', (id, { account }) => ({ path: `/machines/${id}/accounts/${account}` })],
  ['POST /api/machines/:id/same', 'old', (id, _ids, mine) => ({ path: `/machines/${mine}/same`, body: { earlier: id, same: false } }), 'left out'],
  ['POST /api/machines/:id/same', 'again', (id, { old }) => ({ path: `/machines/${id}/same`, body: { earlier: old, same: true } })],
  ['PUT /api/machines/:id/paused', 'desk', id => ({ path: `/machines/${id}/paused`, body: { paused: true } })],
  ['PUT /api/machines/:id/audience', 'desk', id => ({ path: `/machines/${id}/audience`, body: { kind: 'person' } })],
  ['POST /api/machines/:id/audience/answer', 'desk', id => ({ path: `/machines/${id}/audience/answer`, body: { yes: true, requestedAt: '2026-12-16T10:00:00.000Z' } }), 'left out'],
  ['DELETE /api/machines/:id', 'attic', id => ({ path: `/machines/${id}` })],
]

const KEPT = ['computers', 'agentAccounts', 'aiSources', 'hubs', 'hubUses', 'hubPlans']

async function reached(who: Person, n: number): Promise<string[]> {
  const ids = await sample(owner, who.name, n)
  let mine = ids.desk
  if (who !== owner) {
    const saved = who.headers['x-legan-workspace']
    if (who === guest) who.headers['x-legan-workspace'] = who.accountId
    mine = (await standInComputer(place, who, `Own of ${who.name}`)).machineId
    if (saved !== undefined) who.headers['x-legan-workspace'] = saved
  }
  const kept = async () => {
    const answers: string[] = []
    for (const collection of KEPT) answers.push(JSON.stringify((await owner.all(collection)).filter(({ data }) => collection === 'hubPlans' || JSON.stringify(data).includes(`of ${who.name}`))))
    return answers
  }
  const before = await kept()
  const told: string[] = []
  for (const [route, of, ask, control] of TRIES) {
    if (control && who === owner) continue
    const { theirs, none } = await asForNobody(who, ids[of], id => ask(id, ids, mine), route.split(' ')[0])
    if (JSON.stringify(theirs) !== JSON.stringify(none)) told.push(`${who.name}: ${route} (${of})`)
  }
  const after = await kept()
  return [...told, ...KEPT.filter((_, i) => after[i] !== before[i]).map(collection => `${who.name} changed ${collection}`)]
}

test('F9 each address of a computer answers another person like one that does not exist', async () => {
  const written = LINES.filter(({ route, who, group }) => who === 'signed-in' && group === 'computers' && route.includes('/:')).map(({ route }) => route)
  assert.deepEqual(written.filter(route => !TRIES.some(([one]) => one === route)), [])
  const own = await reached(owner, 10)
  assert.deepEqual(TRIES.flatMap(([route, of, , control]) => (control ? [] : [`${owner.name}: ${route} (${of})`])).filter(one => !own.includes(one)), [])
  assert.deepEqual(await reached(stranger, 11), [])
  for (const [n, who] of [admin, member, colleague, guest].entries()) {
    Object.assign(who.headers, place.named(who))
    assert.deepEqual(await reached(who, 20 + n), [])
  }
})
