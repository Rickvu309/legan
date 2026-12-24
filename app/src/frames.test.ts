import test from 'node:test'
import assert from 'node:assert/strict'
import { ownFrame } from './frames.ts'

const withCrm = [{ key: 'task', pages: '*', open: true }, { key: 'factory', pages: ['factory', 'requirement'], open: true }, { key: 'crm', pages: ['customers'], open: true }] as const

test('a third product gets its own frame from the product list alone', () => {
  assert.equal(ownFrame({ path: '/customers/:id' }, withCrm), 'crm')
  assert.equal(ownFrame({ path: '/customers/:id' }), null)
  for (const products of [undefined, withCrm]) {
    assert.equal(ownFrame({ path: '/requirement/:id', layout: 'factory' }, products), 'factory')
    assert.equal(ownFrame({ path: '/issue/:id', layout: 'home' }, products), null)
  }
})

test('pages of a product that is not open yet stay in the frame of the product that takes every other page', () => {
  assert.equal(ownFrame({ path: '/router/computer/:id' }), null)
  assert.equal(ownFrame({ path: '/customers/:id' }, withCrm.map(product => ({ ...product, open: product.key !== 'crm' }))), null)
})

test('a page without a frame and an address without a page get no product’s frame', () => {
  assert.equal(ownFrame({ path: '/factory/print', layout: 'bare' }), null)
  assert.equal(ownFrame(undefined), null)
})
