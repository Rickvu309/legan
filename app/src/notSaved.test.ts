import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createClient, type ClientOptions } from './lib/remote/client.ts'
import { tellNotSaved } from './notSaved.ts'

type Row = Record<string, unknown> & { id: string }
type Rows = Record<string, Row[]>

const ROWS: Rows = {
  labels: [{ id: 'l1', name: 'Bug' }],
  labelGroups: [{ id: 'g1', name: 'Kind' }],
  savedViews: [{ id: 'v1', name: 'Late work' }],
  initiatives: [{ id: 'i1', name: 'Launch' }],
  updates: [{ id: 'u1', body: 'On track' }],
  templates: [{ id: 't1', name: 'Report' }],
  documentTemplates: [{ id: 'd1', name: 'Memo' }],
  teams: [{ id: 'team1', name: 'Client work' }],
  issues: [{ id: 'ENG-1', title: 'Fix the door', dueDate: null }],
  projects: [{ id: 'p1', name: 'Harbour', targetDate: null }],
  documents: [{ id: 'doc1', title: 'Plan', project: null }],
}

class Silent {
  onerror = null
  addEventListener() {}
  close() {}
}

const answer = (status: number, body: unknown) => ({ status, ok: status < 400, json: async () => body })

async function opened(refusal: { status?: number; reason?: string }) {
  let state: Record<string, unknown> = structuredClone({ ...ROWS, session: { me: 'mv', signedIn: true }, route: '/x', activity: {}, settings: { theme: 'light' }, favorites: [] })
  const listeners = new Set<() => void>()
  const store = {
    getState: () => state,
    update(fn: unknown) {
      state = { ...state, ...(typeof fn === 'function' ? fn(state) : fn) as Record<string, unknown> }
      for (const listener of listeners) listener()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const records = [
    ...Object.entries(ROWS).flatMap(([collection, rows]) => rows.map(data => ({ collection, id: data.id, data, rev: 1, deleted: false }))),
    { collection: 'storeValues', id: 'settings', data: { value: { theme: 'light' } }, rev: 1, deleted: false },
    { collection: 'storeValues', id: 'favorites', data: { value: [] }, rev: 1, deleted: false },
  ]
  const fetch = async (url: string, init: { body?: unknown } = {}) => {
    if (!url.endsWith('/sync/mutations')) return answer(200, { seq: 1, records })
    if (refusal.status) return answer(refusal.status, { error: { code: 'x' } })
    const { mutations } = JSON.parse(String(init.body)) as { mutations: { mutationId: string }[] }
    return answer(200, { results: mutations.map(({ mutationId }) => ({ mutationId, status: 'refused', reason: refusal.reason })) })
  }
  const client = createClient({ store, fetch, EventSource: Silent, sleep: async () => {}, random: () => 0.5 } as unknown as ClientOptions)
  await client.start()
  const said: string[] = []
  const nameOf = (collection: string, id: string) => {
    const row = (state[collection] as Row[] | undefined)?.find(one => one.id === id)
    return (row?.['name'] ?? row?.['title'] ?? null) as string | null
  }
  const off = tellNotSaved(client, nameOf, text => said.push(text))
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await client.idle()
      await setImmediate()
    }
  }
  return {
    said,
    rows: (collection: string) => state[collection],
    async change(collection: string, to: (rows: Row[]) => unknown) {
      store.update((now: Record<string, unknown>) => ({ [collection]: to(now[collection] as Row[]) }))
      await settle()
    },
    stop() {
      off()
      client.stop()
    },
  }
}

const CHANGES: [string, Record<string, unknown>, string][] = [
  ['labels', { name: 'Fault' }, 'Your change to the label “Bug” wasn’t saved. Try again.'],
  ['labelGroups', { name: 'Sort' }, 'Your change to the label group “Kind” wasn’t saved. Try again.'],
  ['savedViews', { name: 'Late' }, 'Your change to the view “Late work” wasn’t saved. Try again.'],
  ['initiatives', { name: 'Start' }, 'Your change to the initiative “Launch” wasn’t saved. Try again.'],
  ['updates', { body: 'Late' }, 'Your change to this update wasn’t saved. Try again.'],
  ['templates', { name: 'Weekly' }, 'Your change to the template “Report” wasn’t saved. Try again.'],
  ['documentTemplates', { name: 'Letter' }, 'Your change to the template “Memo” wasn’t saved. Try again.'],
  ['teams', { name: 'Clients' }, 'Your change to the team “Client work” wasn’t saved. Try again.'],
  ['issues', { dueDate: '2027-01-08' }, 'Your change to the issue “Fix the door” wasn’t saved. Try again.'],
  ['projects', { targetDate: '2027-01-08' }, 'Your change to the project “Harbour” wasn’t saved. Try again.'],
  ['documents', { project: 'p1' }, 'Your change to the document “Plan” wasn’t saved. Try again.'],
]

for (const [collection, fields, words] of CHANGES) {
  test(`${collection}: a refused change goes back and the person is told once`, async () => {
    for (const refusal of [{ reason: 'server_owned' }, { status: 400 }, { status: 403 }, { status: 404 }, { status: 409 }, { status: 413 }]) {
      const page = await opened(refusal)
      await page.change(collection, rows => rows.map(row => ({ ...row, ...fields })))
      assert.deepEqual(page.rows(collection), ROWS[collection])
      assert.deepEqual(page.said, [words])
      page.stop()
    }
  })
}

test('Settings and Favorites: a refused change is told', async () => {
  const page = await opened({ reason: 'server_owned' })
  await page.change('settings', () => ({ theme: 'dark' }))
  await page.change('favorites', () => ['ENG-1'])
  assert.deepEqual(page.said, ['Your change to Settings wasn’t saved. Try again.', 'Your change to Favorites wasn’t saved. Try again.'])
  page.stop()
})

test('it says why when the server gave a reason a person can use', async () => {
  const large = await opened({ reason: 'too_large' })
  await large.change('initiatives', rows => rows.map(row => ({ ...row, description: 'Long' })))
  assert.deepEqual(large.said, ['Your change to the initiative “Launch” wasn’t saved. It’s too large. Make it smaller, then try again.'])
  large.stop()
  const gone = await opened({ reason: 'deleted' })
  await gone.change('labels', rows => rows.map(row => ({ ...row, name: 'Fault' })))
  assert.deepEqual(gone.said, ['Your change to the label “Bug” wasn’t saved. It was deleted.'])
  gone.stop()
})

test('a new record and a deletion say what did not happen', async () => {
  const page = await opened({ reason: 'server_owned' })
  await page.change('labels', rows => [...rows, { id: 'l2', name: 'Idea' }])
  assert.equal(page.said[0], 'The label “Idea” wasn’t saved. Try again.')
  await page.change('savedViews', () => [])
  assert.equal(page.said.at(-1), 'The view “Late work” wasn’t deleted. Try again.')
  assert.deepEqual([page.rows('labels'), page.rows('savedViews')], [ROWS['labels'], ROWS['savedViews']])
  page.stop()
})

test('several refused changes of one moment are told in one sentence', async () => {
  const said: string[] = []
  let tell: Parameters<Parameters<typeof tellNotSaved>[0]['onRefused']>[0] = () => {}
  tellNotSaved({ onRefused: fn => { tell = fn; return () => {} } }, () => null, text => said.push(text))
  for (const id of ['a', 'b', 'c']) tell({ op: 'patch', collection: 'labels', id, data: { color: 'red' } })
  await setImmediate()
  assert.deepEqual(said, ['3 changes weren’t saved. Try again.'])
})

test('a change that is told in another place, or that no person made, is not told here', async () => {
  const said: string[] = []
  let tell: Parameters<Parameters<typeof tellNotSaved>[0]['onRefused']>[0] = () => {}
  tellNotSaved({ onRefused: fn => { tell = fn; return () => {} } }, () => null, text => said.push(text))
  for (const [collection, data] of [['issues', { title: 'New' }], ['projects', { status: 'done' }], ['documents', { title: 'New' }], ['documents', { parent: 'doc2' }], ['feedback', { title: 'New' }], ['storeValues', { value: [] }], ['storeOrder', { ids: [] }], ['activity', { replies: [] }]] as const) {
    tell({ op: 'patch', collection, id: 'recents', data })
    await setImmediate()
  }
  tell({ op: 'put', collection: 'issues', id: 'ENG-2', data: { title: 'New' } })
  await setImmediate()
  assert.deepEqual(said, [])
})
