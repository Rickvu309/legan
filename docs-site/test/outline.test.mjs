import { test } from 'node:test'
import assert from 'node:assert/strict'
import { remarkOutline, slugify } from '../src/mdx/remark-outline.mjs'

test('slugs are lowercase words joined by dashes', () => {
  assert.equal(slugify('Connect your computer'), 'connect-your-computer')
  assert.equal(slugify('What runs where?'), 'what-runs-where')
  assert.equal(slugify('Café & Co.'), 'cafe-co')
  assert.equal(slugify('!!!'), 'section')
})

test('h2 and h3 get unique ids and an exported outline', () => {
  const heading = (depth, value) => ({ type: 'heading', depth, children: [{ type: 'text', value }] })
  const tree = { type: 'root', children: [heading(1, 'Title'), heading(2, 'Setup'), heading(3, 'Setup'), heading(2, 'Use `legan`'), heading(4, 'Deep')] }
  remarkOutline()(tree)
  const ids = tree.children.filter(node => node.type === 'heading').map(node => node.data?.hProperties?.id)
  assert.deepEqual(ids, [undefined, 'setup', 'setup-1', 'use-legan', undefined])
  const esm = tree.children[0]
  assert.equal(esm.type, 'mdxjsEsm')
  const declaration = esm.data.estree.body[0].declaration.declarations[0]
  assert.equal(declaration.id.name, 'outline')
  assert.equal(declaration.init.elements.length, 3)
})

test('a heading that ends in a number keeps its own id', () => {
  const heading = value => ({ type: 'heading', depth: 2, children: [{ type: 'text', value }] })
  const tree = { type: 'root', children: ['Email', 'Email 1', 'Email'].map(heading) }
  remarkOutline()(tree)
  const ids = tree.children.filter(node => node.type === 'heading').map(node => node.data.hProperties.id)
  assert.deepEqual(ids, ['email', 'email-1', 'email-2'])
})
