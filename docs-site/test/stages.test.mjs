import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EVERYTHING, keepOpen, OPEN } from '../src/held.mjs'
import { attribute, parseMdx } from '../src/mdx/markdown.mjs'
import { productFact } from '../src/mdx/product-rows.mjs'
import { PRODUCTS } from '../src/products.mjs'
import { escaped, HISTORY, pages } from './pages.mjs'

const STAGES = [...pages.find(page => page.path === 'docs/how-it-works/stages.mdx').text.matchAll(/^- \*\*([^*]+)\*\*:/gm)].map(match => match[1])

const anyCase = text => escaped(text).replace(/[a-z]/gi, letter => `[${letter.toLowerCase()}${letter.toUpperCase()}]`)
const oneOf = (words, write) => `(?<![\\w-])(?:${words.map(write).join('|')})(?![\\w-])`

function rulesFor(products, stages) {
  const parts = products.flatMap(product => product.parts ?? [])
  const name = `(?:${oneOf(products.map(product => product.name), escaped)}|${oneOf(parts.flatMap(part => [part.name, part.key]), anyCase)})`
  const stage = `(?<!Legan )${oneOf(stages, anyCase)}`
  const label = `(?<!Legan )${oneOf(stages, escaped)}`
  const opening = new RegExp(`^\\W*${label}(?=\\s+\\w)`)
  const says = new RegExp([
    `${name}(?:,[^,]*,)?\\s+(?:is|are|was|stays|remains)\\s+(?:[\\w']+\\s+){0,2}${stage}`,
    `${name}[\\s:,(–—-]+${stage}`,
    `${stage}[\\s:,(–—-]+(?:of\\s+)?(?:the\\s+)?${name}`,
  ].join('|'))
  const named = new RegExp(name)
  const labelled = new RegExp(label)
  return text => says.test(text) || (named.test(text) && labelled.test(text.replace(opening, '')))
}

const sentences = text => text.split(/(?<=[.!?])\s+(?=[^a-z])/)

function textOf(node, products) {
  if (node.type === 'text' || node.type === 'inlineCode') return node.value
  if (node.name === 'Product') {
    const [of, part, show] = ['of', 'part', 'show'].map(name => attribute(node, name))
    return show === 'name' ? productFact({ of, part, show }, undefined, products) : ''
  }
  const inner = (node.children ?? []).map(child => textOf(child, products)).join(node.type === 'tableRow' || node.type === 'listItem' || node.type === 'list' ? ' ' : '')
  return node.name === 'Card' ? `${attribute(node, 'title')}: ${inner}` : inner
}

function piecesOf(node, products) {
  if (['tableRow', 'listItem'].includes(node.type) || node.name === 'Card') return [textOf(node, products)]
  if (node.type === 'yaml' || node.type === 'code') return node.value.split('\n').flatMap(sentences)
  if (node.type === 'paragraph' || node.type === 'heading') return sentences(textOf(node, products))
  const written = (node.attributes ?? []).filter(({ name, value }) => ['title', 'alt'].includes(name) && typeof value === 'string').map(({ value }) => value)
  return [...written, ...(node.children ?? []).flatMap(child => piecesOf(child, products))]
}

function typedStages(source, products = PRODUCTS, stages = STAGES, open = OPEN) {
  const tree = parseMdx(source)
  keepOpen(tree, open)
  const saysStage = rulesFor(products, stages)
  return piecesOf(tree, products).map(piece => piece.replace(/\s+/g, ' ').trim()).filter(saysStage)
}

const list = [
  { key: 'desk', name: 'Desk', stage: 'Beta', line: 'Keeps work.', parts: [] },
  { key: 'router', name: 'Router', stage: 'Beta', line: 'Sends work.', parts: [{ key: 'hub', name: 'A hub on your own network', stage: 'In development' }] },
]

for (const [form, source, found = source] of [
  ['a sentence', 'Sign in first. Desk is in beta. Then go on.', 'Desk is in beta.'],
  ['a sentence with a clause in it', 'Router, which sends the work, is still in development.'],
  ['a sentence about a part', 'A hub is still in development and open to some workspaces only.'],
  ['a sentence with the stage first', 'The beta of Router starts today.'],
  ['a sentence with the stage as a name', 'You can try Router while its stage is Beta.'],
  ['a table row', '| Product | Stage |\n| --- | --- |\n| Router | Beta |', 'Router Beta'],
  ['a table row that takes only the name from the list', '| Product | Stage |\n| --- | --- |\n| <Product of="router" part="hub" show="name" /> | In development |', 'A hub on your own network In development'],
  ['a list row', '- **Desk**: Available', 'Desk: Available'],
  ['a list row with the stage in a row below', '- Router\n  - Beta', 'Router Beta'],
  ['a card', '<Cards>\n<Card title="Router" href="/router">In development.</Card>\n</Cards>', 'Router: In development.'],
  ['a title', '<Accordion title="Is Router (beta) ready?">\nAsk us.\n</Accordion>', 'Is Router (beta) ready?'],
  ['a description', '---\ntitle: Router\ndescription: Router is available.\n---', 'description: Router is available.'],
]) {
  test(`a stage typed by hand is found in ${form}`, () => assert.deepEqual(typedStages(source, list), [found]))
}

test('a stage from the shared part and ordinary uses of the words pass', () => {
  for (const source of [
    '| <Product of="router" show="name" /> | <Product of="router" show="stage" /> |\n| --- | --- |',
    'If the computer is [a hub](/hub) (<Product of="router" part="hub" show="stage" />), remove it.',
    '- **Available**: works for anyone who signs up.\n- **Beta**: works, and will still change.\n- **In development**: not ready yet.',
    'In the Legan Beta, Desk belongs to one account.',
    'Router waits until a computer is available.',
    'Available computers come first in Router.',
    'The desk is available on Monday.',
    'Router lists computers. **Update available** means an older runner.',
  ]) assert.deepEqual(typedStages(source, list), [], source)
})

test('the page on stages explains every stage the list uses', () => {
  assert.deepEqual(PRODUCTS.flatMap(product => [product, ...product.parts]).map(({ stage }) => stage).filter(stage => !STAGES.includes(stage)), [])
  assert.ok(STAGES.length)
})

test('the names come from the list and the stage words from the page on stages, so a new one is checked at once', () => {
  assert.deepEqual(typedStages('Atlas is in trial.', [{ key: 'atlas', name: 'Atlas', parts: [] }], ['In trial']), ['Atlas is in trial.'])
})

test('a stage typed in held text is found once the text opens', () => {
  const [switchName] = Object.keys(OPEN)
  const source = `Sign in.<When open="${switchName}"> Router is in beta.</When>`
  const found = on => typedStages(source, list, STAGES, { ...OPEN, [switchName]: on })
  assert.deepEqual([found(false), found(true)], [[], ['Router is in beta.']])
})

for (const [when, open] of [['as they are today', OPEN], ['with everything open', EVERYTHING]]) {
  test(`no page types the stage of a product or of its part by hand, ${when}`, () => {
    assert.ok(pages.some(page => page.path === HISTORY))
    assert.deepEqual(pages.filter(page => page.path !== HISTORY).flatMap(({ path, text }) => typedStages(text, PRODUCTS, STAGES, open).map(piece => `${path}: ${piece}`)), [])
  })
}
