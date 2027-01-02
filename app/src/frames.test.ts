import test from 'node:test'
import assert from 'node:assert/strict'
import { layoutOf, lookOf, ownFrame } from './frames.ts'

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
