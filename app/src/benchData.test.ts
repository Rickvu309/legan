import test from 'node:test'
import assert from 'node:assert/strict'
import { withBench } from './benchData.ts'
import { demo } from './data/demo.ts'

globalThis.location ??= { pathname: '/', search: '', hash: '' } as Location
const { getState, startStore } = await import('./lib/store.ts')
const areas = await Promise.all(['assist', 'issue', 'issues-list', 'org', 'reviews', 'settings', 'workspace'].map(page => import(`./pages/${page}/data.ts`)))
const pages = await Promise.all(['assist', 'issue', 'org', 'reviews', 'settings', 'workspace'].map(page => import(`./pages/${page}/demo.ts`)))

const started = (size: number) => {
  const { base, added } = withBench({ base: [demo.seeded], added: [...pages, demo.added] }, size)
  startStore([...base, ...areas, ...added])
  return getState()
}

test('bench records join the demo rows, and the pages fill them in like any other row', () => {
  const plain = started(0)
  const bench = started(200)
  assert.equal(bench.issues.length, plain.issues.length + 200)
  assert.equal(bench.documents.length, plain.documents.length + 20)
  assert.equal(bench.inbox.length, plain.inbox.length + 30)
  const added = bench.documents.filter(d => d.id.startsWith('bench-doc-'))
  assert.equal(added.length, 20)
  assert.ok(added.every(d => d.body?.length))
})
