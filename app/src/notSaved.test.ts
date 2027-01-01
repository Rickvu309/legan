import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createClient, type ClientOptions } from './lib/remote/testing/sync.ts'
import { markTold } from './lib/told/told.ts'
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

async function opened(refusal: { status?: number; reason?: string; accepts?: boolean }, defaults: Record<string, unknown> = {}, hear: (change: { collection: string; id: string }) => void = () => {}) {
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
    const { mutations } = JSON.parse(String(init.body)) as { mutations: { mutationId: string; op: string; collection: string; id: string; data?: unknown }[] }
    if (refusal.accepts) return answer(200, { results: mutations.map(({ mutationId, op, collection, id, data }) => ({ mutationId, status: 'applied', seq: 2, record: { collection, id, data: data ?? null, rev: 2, deleted: op === 'delete' } })) })
    return answer(200, { results: mutations.map(({ mutationId }) => ({ mutationId, status: 'refused', reason: refusal.reason })) })
  }
  const client = createClient({ store, fetch, EventSource: Silent, sleep: async () => {}, random: () => 0.5, defaults: () => defaults } as unknown as ClientOptions)
  const said: string[] = []
  const nameOf = (collection: string, id: string) => {
    const row = (state[collection] as Row[] | undefined)?.find(one => one.id === id)
    return (row?.['name'] ?? row?.['title'] ?? null) as string | null
  }
  const off = tellNotSaved(client, nameOf, text => said.push(text))
  client.onRefused(hear)
  await client.start()
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await client.idle()
      await setImmediate()
    }
  }
  await settle()
  return {
    client,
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
  ['labels', { name: 'Fault' }, 'Your change to the label “Bug” wasn’t saved. Reload the page, then try again.'],
  ['labelGroups', { name: 'Sort' }, 'Your change to the label group “Kind” wasn’t saved. Reload the page, then try again.'],
  ['savedViews', { name: 'Late' }, 'Your change to the view “Late work” wasn’t saved. Reload the page, then try again.'],
  ['initiatives', { name: 'Start' }, 'Your change to the initiative “Launch” wasn’t saved. Reload the page, then try again.'],
  ['updates', { body: 'Late' }, 'Your change to this update wasn’t saved. Reload the page, then try again.'],
  ['templates', { name: 'Weekly' }, 'Your change to the template “Report” wasn’t saved. Reload the page, then try again.'],
  ['documentTemplates', { name: 'Letter' }, 'Your change to the template “Memo” wasn’t saved. Reload the page, then try again.'],
  ['teams', { name: 'Clients' }, 'Your change to the team “Client work” wasn’t saved. Reload the page, then try again.'],
  ['issues', { dueDate: '2027-01-08' }, 'Your change to the issue “Fix the door” wasn’t saved. Reload the page, then try again.'],
  ['projects', { targetDate: '2027-01-08' }, 'Your change to the project “Harbour” wasn’t saved. Reload the page, then try again.'],
  ['documents', { project: 'p1' }, 'Your change to the document “Plan” wasn’t saved. Reload the page, then try again.'],
  ['projects', { comments: [{ id: 'c1', who: 'mv', text: 'On time' }] }, 'Your change to the project “Harbour” wasn’t saved. Reload the page, then try again.'],
  ['documents', { parent: 'doc2' }, 'Your change to the document “Plan” wasn’t saved. Reload the page, then try again.'],
]

for (const [collection, fields, words] of CHANGES) {
  test(`${collection} ${Object.keys(fields)}: a refused change goes back and the person is told once`, async () => {
    for (const refusal of [{ reason: 'invalid_mutation' }, { status: 400 }, { status: 403 }, { status: 404 }, { status: 409 }, { status: 413 }]) {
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
  assert.deepEqual(page.said, ['Your change to Settings wasn’t saved. Reload the page, then try again.', 'Your change to Favorites wasn’t saved. Reload the page, then try again.'])
  page.stop()
})

test('it says why when the server gave a reason a person can use', async () => {
  const large = await opened({ reason: 'too_large' })
  await large.change('initiatives', rows => rows.map(row => ({ ...row, description: 'Long' })))
  assert.deepEqual(large.said, ['Your change to the initiative “Launch” wasn’t saved. It’s too large. Make it smaller, then try again.'])
  large.stop()
  const gone = await opened({ reason: 'deleted' })
  await gone.change('labels', rows => rows.map(row => ({ ...row, name: 'Fault' })))
  assert.deepEqual(gone.said, ['Your change to the label “Bug” wasn’t saved. The label was deleted.'])
  gone.stop()
})

test('a new record and a deletion say what did not happen', async () => {
  const page = await opened({ status: 403 })
  await page.change('labels', rows => [...rows, { id: 'l2', name: 'Idea' }])
  assert.equal(page.said[0], 'The label “Idea” wasn’t saved. Reload the page, then try again.')
  await page.change('savedViews', () => [])
  assert.equal(page.said.at(-1), 'The view “Late work” wasn’t deleted. Reload the page, then try again.')
  assert.deepEqual([page.rows('labels'), page.rows('savedViews')], [ROWS['labels'], ROWS['savedViews']])
  page.stop()
})

for (const [collection, words] of [['issues', 'The issue “Fix the door” wasn’t saved. Reload the page, then try again.'], ['projects', 'The project “Harbour” wasn’t saved. Reload the page, then try again.']] as const) {
  test(`${collection}: a deleted one that the server refuses to take back is told once`, async () => {
    for (const refused of [{ reason: 'forbidden' }, { status: 403 }]) {
      const refusal: Parameters<typeof opened>[0] = { accepts: true }
      const page = await opened(refusal)
      await page.change(collection, () => [])
      Object.assign(refusal, { accepts: false, ...refused })
      await page.change(collection, () => ROWS[collection])
      assert.deepEqual([page.rows(collection), page.said], [[], [words]])
      page.stop()
    }
  })
}

test('several refused changes of one moment are told in one sentence', async () => {
  const said: string[] = []
  let tell: Parameters<Parameters<typeof tellNotSaved>[0]['onRefused']>[0] = () => {}
  tellNotSaved({ onRefused: fn => { tell = fn; return () => {} } }, () => null, text => said.push(text))
  for (const id of ['a', 'b', 'c']) tell({ op: 'patch', collection: 'labels', id, data: { color: 'red' } })
  await setImmediate()
  assert.deepEqual(said, ['3 changes weren’t saved. Reload the page, then try again.'])
})

test('a change that is told in another place, or that no person made, is not told here', async () => {
  const said: string[] = []
  let tell: Parameters<Parameters<typeof tellNotSaved>[0]['onRefused']>[0] = () => {}
  tellNotSaved({ onRefused: fn => { tell = fn; return () => {} } }, () => null, text => said.push(text))
  for (const [collection, data] of [['issues', { title: 'New' }], ['projects', { status: 'done' }], ['documents', { body: [] }], ['documents', { viewed: 1 }], ['documents', { updated: 'Dec 29', touched: 1 }], ['feedback', { title: 'New' }], ['storeValues', { value: [] }], ['storeOrder', { ids: [] }], ['activity', { replies: [] }]] as const) {
    tell({ op: 'patch', collection, id: 'recents', data })
    await setImmediate()
  }
  const info = { told: false }
  tell({ op: 'patch', collection: 'labels', id: 'tax', data: { name: 'Tax' } }, 'forbidden', info)
  info.told = true
  tell({ op: 'put', collection: 'issues', id: 'ENG-2', data: { title: 'New' } })
  await setImmediate()
  assert.deepEqual(said, [])
})

test('a refused rename of a document is told here, unless the open page has told it', async () => {
  const away = await opened({ status: 403 })
  const rename = (rows: Row[]) => rows.map(row => ({ ...row, title: 'New plan', updated: 'Dec 29', touched: 1 }))
  await away.change('documents', rename)
  assert.deepEqual(away.said, ['Your change to the document “Plan” wasn’t saved. Reload the page, then try again.'])
  away.stop()
  const open = await opened({ status: 403 })
  const shown: unknown[] = []
  open.client.onRefused(change => {
    shown.push(change.data?.['title'])
    markTold(change)
  })
  await open.change('documents', rename)
  assert.deepEqual([shown, open.said], [['New plan'], []])
  open.stop()
})

test('a refused new document is told once', async () => {
  const page = await opened({ reason: 'forbidden' })
  await page.change('documents', rows => [...rows, { id: 'doc2', title: 'Plan copy', body: [], project: null }])
  assert.deepEqual(page.said, ['The document “Plan copy” wasn’t saved. Reload the page, then try again.'])
  assert.deepEqual(page.rows('documents'), ROWS['documents'])
  page.stop()
})

for (const refusal of [{ reason: 'forbidden' }, { status: 403 }]) {
  test(`defaults that Legan writes at the start and the server refuses are not told, a person’s change is: ${JSON.stringify(refusal)}`, async () => {
    const refused: unknown[] = []
    const page = await opened(refusal, { templates: [...ROWS['templates']!, { id: 't2', name: 'Letter' }] }, ({ collection, id }) => refused.push(`${collection}/${id}`))
    assert.deepEqual([refused, page.said], [['templates/t2', 'storeOrder/templates'], []])
    await page.change('templates', rows => rows.map(row => row.id === 't1' ? { ...row, name: 'Weekly' } : row))
    assert.deepEqual(page.said, ['Your change to the template “Report” wasn’t saved. Reload the page, then try again.'])
    page.stop()
  })
}
