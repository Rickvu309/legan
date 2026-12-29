import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Doc } from '../../../../../shared/index.ts'
import { drive, emptyWorkspace, items } from '../../../lib/testing/drivePage.ts'

const { update } = await import('../../../lib/store.ts')
const { getRoute, navigate } = await import('../../../lib/router.ts')
const { Documents } = await import('./Documents.tsx')

test('in the documents J and K go on from the place of a document that has left the list, until the pointer moves', () => {
  const { me } = emptyWorkspace()
  const documents = Array.from({ length: 9 }, (_, i): Doc => ({ id: `d${i + 1}`, title: `Kế hoạch ${i + 1}`, owner: me, access: [{ person: me, role: 'Owner' }] }))
  update({ documents })
  navigate('/documents?tab=mine')
  const page = drive(Documents, { query: { tab: 'mine' }, path: '/documents' })
  const lists = () => [...items(page.shown())].map(item => item.props).filter(props => props?.['renderItem'])
  const ids = () => lists().flatMap(props => (props!['items'] as Doc[]).map(d => d.id))
  const here = () => lists()[0]?.['activeKey']
  const without = (...gone: unknown[]) => update({ documents: documents.filter(d => !gone.includes(d.id)) })
  for (let i = 0; i < 5; i++) page.press('j')
  const [before, at, after] = ids().slice(3, 6)
  assert.equal(here(), at)
  without(at)
  assert.equal(here(), null)
  page.press('Enter')
  assert.equal(getRoute().path, '/documents')
  page.press('j')
  assert.equal(here(), after)
  without(at, after)
  page.press('k')
  assert.equal(here(), before)
  const point = (id: string, movementX: number) => {
    const list = lists()[0]!
    const row = (list['renderItem'] as (doc: Doc, i: number, position: object) => unknown)(documents.find(d => d.id === id)!, 0, {})
    const run = [...items(row)].map(item => item.props?.['onMouseMove']).find(value => typeof value === 'function') as (event: object) => void
    run({ movementX, movementY: 0, clientX: movementX, clientY: 0 })
    page.shown()
  }
  const [first, second, third] = ids()
  without(at, after, before)
  point(first!, 0)
  page.press('k')
  assert.equal(here(), third)
  without(at, after, before, third)
  point(first!, 3)
  page.press('j')
  assert.equal(here(), second)
})

test('Escape in the documents forgets the place of a document that has left the list, and J starts at the top', () => {
  const { me } = emptyWorkspace()
  const documents = Array.from({ length: 9 }, (_, i): Doc => ({ id: `d${i + 1}`, title: `Kế hoạch ${i + 1}`, owner: me, access: [{ person: me, role: 'Owner' }] }))
  update({ documents })
  navigate('/documents?tab=mine')
  const page = drive(Documents, { query: { tab: 'mine' }, path: '/documents' })
  const here = () => [...items(page.shown())].map(item => item.props).find(props => props?.['renderItem'])?.['activeKey']
  page.press('j')
  const first = here()
  for (let i = 0; i < 4; i++) page.press('j')
  const gone = here()
  update({ documents: documents.filter(d => d.id !== gone) })
  assert.equal(here(), null)
  page.press('Escape')
  page.press('j')
  assert.equal(here(), first)
})
