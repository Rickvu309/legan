import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { test } from 'node:test'
import { createClient, type ClientOptions } from './client.ts'
import { staysHere } from './workspaces.ts'

type Data = Record<string, unknown>
type Sent = { mutationId: string; op: 'put' | 'patch' | 'delete'; collection: string; id: string; data?: Data }
type Role = 'Owner' | 'Admin' | 'Member'

async function page(role: Role, refuses: string | null = null) {
  const rows = new Map<string, { data: Data | null; rev: number }>([
    ['labels/old', { data: { id: 'old', name: 'Old', color: '#112233' }, rev: 1 }],
    ['issues/A-1', { data: { id: 'A-1', title: 'One' }, rev: 1 }],
    ['teams/ops', { data: { id: 'ops', name: 'Operations', key: 'OPS', icon: 'teamOps', access: 'private', archived: false }, rev: 1 }],
    ['projects/p1', { data: { id: 'p1', name: 'First' }, rev: 1 }],
    ['agentSessions/c1', { data: { id: 'c1', title: 'A chat', project: 'p1', mine: true, activities: [], runs: [] }, rev: 1 }],
  ])
  const sent: string[] = []
  const patches: Omit<Sent, 'mutationId'>[] = []
  let seq = 0
  const answer = (body: unknown) => ({ status: 200, ok: true, json: async () => body })
  const write = ({ mutationId, ...patch }: Sent) => {
    patches.push(patch)
    const { op, collection, id, data } = patch
    sent.push(`${op} ${collection}/${id}`)
    if (collection === 'storeOrder' && id !== 'inbox' && role !== 'Owner') return { mutationId, status: 'refused', reason: 'not_found' }
    if (collection === 'agentSessions' && refuses) return { mutationId, status: 'refused', reason: refuses }
    const was = rows.get(`${collection}/${id}`)
    const next = { data: op === 'delete' ? null : op === 'patch' ? { ...was?.data, ...data } : data ?? null, rev: (was?.rev ?? 0) + 1 }
    if (collection === 'teams' && data?.['joined'] === true) {
      if (refuses) return { mutationId, status: 'refused', reason: refuses }
      next.data = { ...next.data, members: ['a', 'mv'], lead: 'a' }
    }
    rows.set(`${collection}/${id}`, next)
    return { mutationId, status: 'applied', seq: ++seq, record: { collection, id, ...next, deleted: op === 'delete' } }
  }
  const fetch = (async (url: string, init: { body?: string } = {}) => {
    if (url.endsWith('/sync/snapshot')) return answer({ seq, records: [...rows].flatMap(([k, { data, rev }]) => data ? [{ collection: k.split('/')[0], id: k.split('/')[1], data, rev, deleted: false }] : []), numbers: {} })
    return answer({ results: (JSON.parse(init.body!) as { mutations: Sent[] }).mutations.map(write) })
  }) as unknown as ClientOptions['fetch']
  class Stream { onerror = null; addEventListener() {} close() {} }
  const starts = () => ({ labels: [], issues: [], projects: [], inbox: [], agentSessions: [], teams: [] })
  let state: Record<string, Data[]> = starts()
  const heard = new Set<() => void>()
  const update = (fn: (s: typeof state) => Partial<typeof state>) => {
    state = { ...state, ...fn(state) } as typeof state
    for (const tell of heard) tell()
  }
  const store = { getState: () => state, update: (next: unknown) => update(typeof next === 'function' ? next as typeof update extends (fn: infer F) => void ? F : never : () => next as Data as typeof state), subscribe: (tell: () => void) => { heard.add(tell); return () => heard.delete(tell) } }
  const client = createClient({ store: store as unknown as ClientOptions['store'], fetch, EventSource: Stream as unknown as ClientOptions['EventSource'], sleep: async () => {}, random: () => 0.5, staysHere: change => staysHere(change, role) })
  await client.start()
  const refused: string[] = []
  client.onRefused(change => refused.push(`${change.collection}/${change.id}`))
  const act = async (fn: (s: typeof state) => Partial<typeof state>) => {
    sent.length = 0
    update(fn)
    for (let i = 0; i < 5; i++) { await client.idle(); await setImmediate() }
    return { sent: [...sent], refused: refused.splice(0) }
  }
  return { act, patches, state: () => state, stored: (k: string) => rows.get(k)?.data }
}

const ACTIONS = {
  'a new label': [(s: Record<string, Data[]>) => ({ labels: [...s['labels']!, { id: 'new', name: 'New', color: '#445566' }] }), 'put labels/new', 'labels'],
  'a new issue': [(s: Record<string, Data[]>) => ({ issues: [{ id: 'A-2', title: 'Two' }, ...s['issues']!] }), 'put issues/A-2', 'issues'],
  'a new project': [(s: Record<string, Data[]>) => ({ projects: [...s['projects']!, { id: 'p2', name: 'Second' }] }), 'put projects/p2', 'projects'],
  'a deleted issue': [() => ({ issues: [] }), 'delete issues/A-1', 'issues'],
  'a deleted label': [() => ({ labels: [] }), 'delete labels/old', 'labels'],
} as const

for (const role of ['Admin', 'Member'] as const) {
  for (const [what, [change, row]] of Object.entries(ACTIONS)) {
    test(`${what} of ${role === 'Admin' ? 'an Admin' : 'a Member'} is saved without a word and without the order of the list`, async () => {
      const { act } = await page(role)
      assert.deepEqual(await act(change), { sent: [row], refused: [] })
    })
  }

  test(`the inbox of ${role === 'Admin' ? 'an Admin' : 'a Member'} keeps its own order`, async () => {
    const { act } = await page(role)
    assert.deepEqual((await act(() => ({ inbox: [{ id: 'n1', at: '2027-01-02T03:04:05.000Z' }] }))).sent.toSorted(), ['put inbox/n1', 'put storeOrder/inbox'])
  })
}

test('an Owner still sends the order of a list', async () => {
  for (const [change, row, key] of Object.values(ACTIONS)) {
    const { act } = await page('Owner')
    assert.deepEqual((await act(change)).sent.toSorted(), [row, `put storeOrder/${key}`].toSorted())
  }
})

const moved = (project: string | null) => (s: Record<string, Data[]>) => ({ agentSessions: s['agentSessions']!.map(one => ({ ...one, project })) })

test('a chat moves into another project and out of every project', async () => {
  for (const project of ['p2', null]) {
    const { act, state, stored } = await page('Member')
    assert.deepEqual(await act(moved(project)), { sent: ['patch agentSessions/c1'], refused: [] })
    assert.equal(stored('agentSessions/c1')!['project'], project)
    assert.equal(state()['agentSessions']![0]!['project'], project)
  }
})

test('a move the server refuses puts the chat back into its project and is told once', async () => {
  for (const reason of ['forbidden', 'not_found', 'a_later_word']) {
    for (const project of ['p2', null]) {
      const { act, state } = await page('Member', reason)
      assert.deepEqual(await act(moved(project)), { sent: ['patch agentSessions/c1'], refused: ['agentSessions/c1'] })
      assert.equal(state()['agentSessions']![0]!['project'], 'p1')
    }
  }
})

const join = (s: Record<string, Data[]>) => ({ teams: s['teams']!.map(one => ({ ...one, joined: true })) })

test('joining a team that came without its members sends the one field and no list', async () => {
  const { act, patches } = await page('Owner')
  assert.deepEqual(await act(join), { sent: ['patch teams/ops'], refused: [] })
  assert.deepEqual(patches, [{ op: 'patch', collection: 'teams', id: 'ops', data: { joined: true } }])
})

test('the Owner sees the full team after joining and a second press sends nothing', async () => {
  const { act, state } = await page('Owner')
  await act(join)
  assert.deepEqual(state()['teams']![0]!['members'], ['a', 'mv'])
  assert.equal(state()['teams']![0]!['lead'], 'a')
  assert.deepEqual(await act(join), { sent: [], refused: [] })
})

test('a refused join leaves the private team outside and can be tried again', async () => {
  const { act, state } = await page('Owner', 'forbidden')
  for (let press = 0; press < 2; press++) {
    assert.deepEqual(await act(join), { sent: ['patch teams/ops'], refused: ['teams/ops'] })
    assert.equal(state()['teams']![0]!['joined'], undefined)
    assert.equal(state()['teams']![0]!['members'], undefined)
  }
})
