import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { call, doorway, heard, type Person } from './testing/doorway.ts'

type Doorway = Awaited<ReturnType<typeof doorway>>
type Said = { person: string; workspace: { id: string; name: string }; level: string; projects: { all: boolean; total: number; named: { id: string; name: string }[] }; repositories: { all: boolean; named: string[] }; factory: { on: boolean; mayBuild: boolean } | null; computers: { name: string; online: boolean; paused: boolean; repositories: string[] }[]; version: string }

const repository = (key: string) => ({ key, name: key.split('/').at(-1), defaultBranch: 'main', host: 'github' })
const [PORTAL, SHOP] = ['github.com/kestrel/portal', 'github.com/kestrel/shop']

async function computer(d: Doorway, who: Person, name: string) {
  const json = { 'content-type': 'application/json' }
  const { code } = (await (await d.app.request('/api/machines/pairing', { method: 'POST', headers: who.headers })).json()) as { code: string }
  const { token } = (await (await d.app.request('/api/runner/pair', { method: 'POST', headers: json, body: JSON.stringify({ code, name, os: 'Linux' }) })).json()) as { token: string }
  const poll = await d.app.request('/api/runner/poll', { method: 'POST', headers: { ...json, authorization: `Bearer ${token}` }, body: JSON.stringify({ agents: [], running: [], version: '0.0.0', repos: [PORTAL, SHOP].map(repository), closes: true }) })
  assert.equal(poll.status, 200)
}

const status = async (d: Doorway, token: string) => {
  const { result } = await heard(await d.post(token, call('status')))
  assert.equal(result?.['isError'], undefined, JSON.stringify(result))
  const { structuredContent, content } = result as { structuredContent: Said; content: [{ text: string }] }
  return { said: structuredContent, text: content[0].text }
}

const turnOn = (d: Doorway, place: AccountId, enabled: boolean) => d.put(place, 'storeValues', 'settings', { value: { features: { factory: { enabled } } } })

test('status says who, where, what is allowed, how the Factory stands and which computers are there, as the pages do', async t => {
  const d = await doorway(t)
  const who = await d.person('Kestrel', 'mai@kestrel.example')
  await d.put(who.accountId, 'projects', 'portal', { name: 'Portal' })
  await d.put(who.accountId, 'projects', 'shop', { name: 'Shop' })
  await computer(d, who, 'Desk')
  const { token } = await d.connect(who)
  const first = await status(d, token)
  assert.deepEqual({ ...first.said, projects: { ...first.said.projects, named: first.said.projects.named.toSorted((a, b) => a.id.localeCompare(b.id)) } }, {
    person: 'mai@kestrel.example',
    workspace: { id: who.accountId, name: 'Kestrel' },
    level: 'full',
    projects: { all: true, total: 2, named: [{ id: 'portal', name: 'Portal' }, { id: 'shop', name: 'Shop' }] },
    repositories: { all: true, named: [] },
    factory: { on: false, mayBuild: false },
    computers: [{ name: 'Desk', online: true, paused: false, repositories: [PORTAL, SHOP] }],
    version: d.platform.config.version,
  })
  for (const part of ['Workspace: Kestrel', 'Level: Full control', 'Factory: off', 'Computer Desk: online', PORTAL, `Legan ${d.platform.config.version}`]) assert.ok(first.text.includes(part), `${part} in ${first.text}`)

  await turnOn(d, who.accountId, true)
  const page = async () => (await (await d.app.request('/api/factory', { headers: who.headers })).json()) as { enabled: boolean; mayBuild: boolean }
  for (const may of [false, true]) {
    d.platform.mayBuild(who.accountId, may)
    const { said, text } = await status(d, token)
    const { enabled, mayBuild } = await page()
    assert.deepEqual([said.factory, { on: enabled, mayBuild }], [{ on: true, mayBuild: may }, { on: true, mayBuild: may }])
    assert.match(text, may ? /Factory: on, building is open/ : /Factory: on, building isn’t open/)
  }
  d.clock.advance(60_000)
  const later = await status(d, token)
  assert.equal(later.said.computers[0]?.online, false)
  assert.match(later.text, /Computer Desk: offline/)
})

test('status names only the projects, repositories and computers of this connection', async t => {
  const d = await doorway(t)
  const [owner, member] = [await d.person('Kestrel'), await d.person('Osprey')]
  await d.put(owner.accountId, 'projects', 'portal', { name: 'Portal' })
  await d.put(owner.accountId, 'projects', 'shop', { name: 'Shop' })
  await computer(d, owner, 'Owner desk')
  const chosen = await d.connect(owner, { level: 'read', projects: ['portal'], repositories: [PORTAL] })
  const { said, text } = await status(d, chosen.token)
  assert.deepEqual([said.level, said.projects, said.repositories, said.computers[0]?.repositories], ['read', { all: false, total: 1, named: [{ id: 'portal', name: 'Portal' }] }, { all: false, named: [PORTAL] }, [PORTAL]])
  assert.doesNotMatch(text + JSON.stringify(said), /shop/i)

  await d.join(owner.accountId, member.accountId)
  const joined = await status(d, (await d.connect(member, { level: 'act', projects: 'all', repositories: 'all' }, owner.accountId)).token)
  assert.deepEqual([joined.said.workspace.name, joined.said.factory, joined.said.computers], ['Kestrel', null, []])
})
