import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import JSZip from 'jszip'
import type { Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { files } from '../files/index.ts'
import { identity, testSignIn, type TestSignIn } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { runs, type RunsHandle } from '../runs/index.ts'
import { workspace, type MutationResult, type WorkspaceHandle } from '../workspace/index.ts'
import { documents } from './index.ts'
import type { VersionSummary } from './versions.ts'

async function setup(engine: { on: boolean }) {
  let h: { records: WorkspaceHandle; runs: RunsHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      h = { records: use(workspace), runs: use(runs) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, probe], { decks: engine })
  after(() => platform.close())
  if (!h) throw new Error('the modules did not start')
  const handles = h
  const call = (who: TestSignIn, method: string, path: string, body?: unknown) =>
    app.request(path, { method, headers: who.headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const name = (who: TestSignIn, wanted = `Corner Bakery ${who.accountId.replace(/[^a-z0-9]/gi, '').slice(-12)}`) => call(who, 'POST', '/api/auth/workspace', { name: wanted })
  const documentsOf = async (who: TestSignIn) => (await handles.records.list<string>(who.accountId, 'documents')).filter(one => !one.deleted)
  const sync = async (who: TestSignIn, mutation: Record<string, unknown>): Promise<MutationResult | undefined> => {
    const res = await call(who, 'POST', '/api/sync/mutations', { mutations: [{ mutationId: `test-${Math.random()}`, collection: 'documents', ...mutation }] })
    assert.equal(res.status, 200, await res.clone().text())
    return ((await res.json()) as { results: MutationResult[] }).results[0]
  }
  const person = async () => {
    const who = await testSignIn(app, platform)
    assert.equal((await name(who)).status, 201)
    return who
  }
  return { ...handles, app, platform, call, name, documentsOf, sync, person }
}

const on = await setup({ on: true })
const off = await setup({ on: false })

const figures = (text: string) => [...new Set(text.match(/\$[\d,]+/g) ?? [])].toSorted()
const ids = (rows: { id: string }[]) => rows.map(row => row.id).toSorted()

for (const [name, s] of [['on', on], ['off', off]] as const) {
  test(`a new workspace holds one sample memo and one sample deck that open and download with no computer and no run, deck engine ${name}`, async () => {
    const who = await s.person()
    const made = await s.documentsOf(who)
    assert.deepEqual(ids(made), ['sample-deck', 'sample-memo'])
    assert.ok(made.every(row => row.data?.['sample'] === true && !row.data['project'] && !row.data['team'] && !row.data['issue']))
    assert.deepEqual(await s.runs.latest(who.accountId), [])
    assert.deepEqual(await s.records.list(who.accountId, 'agentSessions'), [])

    const memo = await s.call(who, 'GET', '/api/documents/sample-memo/export')
    assert.equal(memo.status, 200)
    assert.match(memo.headers.get('content-disposition') ?? '', /Second kitchen.*\.docx/)
    const words = await (await JSZip.loadAsync(await memo.arrayBuffer())).file('word/document.xml')?.async('string')
    assert.match(words ?? '', /Open the second kitchen\./)

    const shown = await s.call(who, 'GET', '/api/documents/sample-deck/slides')
    assert.equal(shown.status, 200)
    const { slides } = (await shown.json()) as { slides: { title: string; html: string; charts?: unknown[] }[] }
    assert.equal(slides.length, 5)
    assert.equal(slides[1]?.title, 'Open the second kitchen: it pays for itself in about 19 months')

    const file = await s.call(who, 'GET', '/api/documents/sample-deck/export')
    assert.equal(file.status, 200)
    assert.match(file.headers.get('content-disposition') ?? '', /Second kitchen.*\.pptx/)
    const zip = await JSZip.loadAsync(await file.arrayBuffer())
    assert.equal(zip.file(/^ppt\/slides\/slide\d+\.xml$/).length, 5)
    assert.equal(zip.file(/^ppt\/charts\/chart\d+\.xml$/).length, 1)

    for (const id of ['sample-memo', 'sample-deck']) {
      const { versions } = (await (await s.call(who, 'GET', `/api/documents/${id}/versions`)).json()) as { versions: VersionSummary[] }
      assert.deepEqual(versions.map(({ n, by, reason, run }) => ({ n, by, reason, run })), [{ n: 1, by: 'legan', reason: 'agent', run: null }])
    }
  })
}

test('the memo and the deck give the same figures, and the figures add up', async () => {
  const who = await on.person()
  const memo = JSON.stringify((await on.documentsOf(who)).find(row => row.id === 'sample-memo')?.data?.['body'])
  const { slides } = (await (await on.call(who, 'GET', '/api/documents/sample-deck/slides')).json()) as { slides: { texts?: { text: string }[]; notes: string }[] }
  const deck = slides.flatMap(slide => (slide.texts ?? []).map(({ text }) => text)).join('\n')
  assert.deepEqual(figures(deck), figures(memo))
  const [sales, rent, wages, ingredients, left] = [14_000, 2_200, 5_400, 3_900, 2_500]
  for (const amount of [48_000, sales, rent, wages, ingredients, left, 480]) assert.ok(figures(memo).includes(`$${amount.toLocaleString('en-US')}`), String(amount))
  assert.equal(sales - rent - wages - ingredients, left)
  assert.equal(Math.round(48_000 / left), 19)
  assert.equal(sales * 0.8 - rent - wages - ingredients * 0.8, 480)
})

test('a deleted sample never comes back, from the server or from a device that still has it', async () => {
  const who = await on.person()
  const memo = (await on.documentsOf(who)).find(row => row.id === 'sample-memo')
  assert.equal((await on.sync(who, { op: 'delete', id: 'sample-memo' }))?.status, 'applied')
  assert.equal((await on.name(who)).status, 200)
  assert.equal((await on.call(who, 'PATCH', '/api/auth/workspace', { name: 'Corner Bakery and Café' })).status, 200)
  const back = await on.sync(who, { op: 'put', id: 'sample-memo', data: memo?.data })
  assert.deepEqual([back?.status, back?.status === 'refused' && back.reason], ['refused', 'server_owned'])
  assert.deepEqual(ids(await on.documentsOf(who)), ['sample-deck'])
  assert.equal((await on.call(who, 'GET', '/api/documents/sample-memo/export')).status, 404)
})

test('only the server marks a document as a sample, and a copy without the mark is a normal document', async () => {
  const who = await on.person()
  const { sample: _sample, ...copy } = (await on.documentsOf(who)).find(row => row.id === 'sample-deck')?.data ?? {}
  assert.equal((await on.sync(who, { op: 'put', id: 'copy', data: { ...copy, id: 'copy', title: 'My copy' } }))?.status, 'applied')
  for (const [id, sample] of [['copy', true], ['sample-deck', false]] as const) {
    assert.equal((await on.sync(who, { op: 'patch', id, data: { sample } }))?.status, 'refused')
  }
  assert.equal((await on.sync(who, { op: 'patch', id: 'sample-deck', data: { title: 'Renamed' } }))?.status, 'applied')
  assert.equal((await on.records.get<string>(who.accountId, 'documents', 'sample-deck'))?.data?.['sample'], true)
  assert.equal((await on.call(who, 'GET', '/api/documents/copy/export')).status, 200)
})
