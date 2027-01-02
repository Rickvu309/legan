import test from 'node:test'
import assert from 'node:assert/strict'
import { drawnPage, layoutOf, lookOf, ownFrame, sidebarOf } from './frames.ts'

const withCrm = [{ key: 'task', pages: '*', open: true }, { key: 'factory', pages: ['factory', 'requirement'], open: true }, { key: 'crm', pages: ['customers'], open: true }] as const
const crmClosed = withCrm.map(product => ({ ...product, open: product.key !== 'crm' }))

test('a third product gets its own frame from the product list alone', () => {
  assert.equal(ownFrame({ path: '/customers/:id' }, withCrm), 'crm')
  for (const products of [undefined, withCrm]) {
    assert.equal(ownFrame({ path: '/requirement/:id', layout: 'factory' }, products), 'factory')
    assert.equal(ownFrame({ path: '/issue/:id', layout: 'home' }, products), null)
  }
})

test('pages of a product that is not open yet stay in the frame of the product that takes every other page', () => {
  assert.equal(ownFrame({ path: '/customers/:id' }, crmClosed), null)
})

test('a page without a frame and an address without a page get no product’s frame', () => {
  assert.equal(ownFrame({ path: '/factory/print', layout: 'bare' }), null)
  assert.equal(ownFrame(undefined), null)
})

test('a page that carries its product’s layout has it once the product is open, and the main frame’s layout until then', () => {
  const customer = { path: '/customers/:id', layout: 'crm' }
  assert.equal(layoutOf(customer, withCrm), 'crm')
  assert.equal(layoutOf(customer, crmClosed), 'home')
  for (const products of [withCrm, crmClosed]) {
    assert.equal(layoutOf({ path: '/issue/:id', layout: 'home' }, products), 'home')
    assert.equal(layoutOf({ path: '/inbox', layout: 'rail' }, products), 'rail')
    assert.equal(layoutOf({ path: '/settings', layout: 'settings' }, products), 'settings')
    assert.equal(layoutOf({ path: '/requirement/:id', layout: 'factory' }, products), 'factory')
    assert.equal(layoutOf(undefined, products), undefined)
  }
})

test('Router’s pages stay in Task’s frame until Router opens, and then have their own', () => {
  const listed = (open: boolean) => [{ key: 'task', pages: '*', open: true }, { key: 'router', pages: ['router'], open }] as const
  for (const path of ['/router', '/router/models', '/router/computer/:id', '/router/hub/:id', '/router/hub/:id/details']) {
    const page = { path, layout: 'router' }
    assert.deepEqual([ownFrame(page, listed(false)), layoutOf(page, listed(false))], [null, 'home'], path)
    assert.deepEqual([ownFrame(page, listed(true)), layoutOf(page, listed(true))], ['router', 'router'], path)
  }
  assert.equal(ownFrame({ path: '/settings/computer/:id' }, listed(true)), null)
})

test('while Office is closed, account and workspace pages look like Factory, and the pages of a product keep their own look', () => {
  for (const path of ['/members', '/person/:id', '/teams', '/settings', '/settings/:section']) {
    assert.equal(lookOf({ path, layout: 'home' }, true), 'factory', path)
    assert.equal(lookOf({ path, layout: 'home' }, false), null, path)
  }
  assert.equal(lookOf(undefined, true), 'factory', 'the private beta page')
  for (const closed of [true, false]) {
    assert.equal(lookOf({ path: '/requirement/:id', layout: 'factory' }, closed), 'factory')
    assert.equal(lookOf({ path: '/router', layout: 'router' }, closed), 'router')
  }
})

test('while the next page’s code loads, the sidebar and the look stay those of the page that is still drawn', () => {
  const at = (path: string, layout: string) => ({ route: { path, layout } })
  const members = at('/members', 'home'), factory = at('/factory/:project', 'factory'), router = at('/router', 'router')
  const drawn = (page: typeof members, last: typeof members | null, ready: boolean, officeClosed = true) => {
    const { view } = drawnPage<typeof page & { underlay?: null }>({ page, last, ready, failed: false })
    return { content: view!.route.path, sidebar: sidebarOf(view!.route, officeClosed), look: lookOf(view!.route, officeClosed) }
  }
  const onMembers = { content: '/members', sidebar: 'account', look: 'factory' }
  assert.deepEqual(drawn(factory, members, false), onMembers)
  assert.deepEqual(drawn(router, members, false), onMembers)
  assert.deepEqual(drawn(factory, members, true), { content: '/factory/:project', sidebar: 'factory', look: 'factory' })
  assert.deepEqual(drawn(members, router, false), { content: '/router', sidebar: 'router', look: 'router' })
  assert.deepEqual(drawn(factory, members, false, false), { content: '/members', sidebar: null, look: null })
})

test('the way a page that failed to load, and a page over another one, are drawn', () => {
  const list = { route: '/issues' }, dialog = { route: '/issue/new', underlay: list }
  assert.equal(drawnPage({ page: dialog, last: null, ready: true, failed: false }).view, list)
  assert.deepEqual(drawnPage<{ route: string; underlay?: null }>({ page: list, last: { route: '/inbox' }, ready: false, failed: true }), { shown: null, view: list })
})
