import assert from 'node:assert/strict'
import test from 'node:test'
import { ON_FOR_EVERYONE, PRODUCTS } from '../products.js'
import { homePage } from './home.mjs'

const published = { home: true, legal: true }
const page = (products = PRODUCTS, more = {}) => homePage({ products, published, script: '/home.js', blueprint: '/blueprint.webp', ...more })
const change = (key, fields) => PRODUCTS.map(product => (product.key === key ? { ...product, ...fields } : product))
const words = html => html.replace(/<(style|script|title)\b[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const between = (html, from, to) => html.slice(html.indexOf(from), html.indexOf(to, html.indexOf(from)))

test('a new name in the product list reaches every place, and the old one is on none', () => {
  const html = page(change('task', { name: 'Office', address: 'https://office.legan.app' }))
  assert.doesNotMatch(html.replaceAll('task@in.legan.app', ''), /task\b/i)
  for (const text of ['<title>Legan · Office and Factory</title>', '<a href="#office">Office</a>', 'id="office"', 'Legan Office <span>Beta</span>', '<a class="button" href="https://office.legan.app">Open Legan Office</a>', 'Read about Office']) assert.ok(html.includes(text), text)
})

test('a chapter whose product left the list stops the build', () => {
  assert.throws(() => page(change('task', { key: 'office' })), /has a chapter for task, which is not in the product list/)
})

test('the page makes one promise and names every product with its stage, in the order of the list', () => {
  const html = page(change('bot', { stage: 'In development' }))
  const titles = html.match(/<h1[\s>][\s\S]*?<\/h1>/g)
  assert.equal(titles.length, 1)
  assert.ok(words(titles[0]).trim().split(' ').length <= 8)
  const text = words(html)
  const places = ['Legan Task Beta', 'Legan Factory Beta', 'Router Beta', 'Bot In development'].map(name => text.indexOf(name))
  assert.ok(places.every((at, i) => at > (places[i - 1] ?? 0)), places.join())
  const footer = words(between(html, '<nav aria-label="Products">', '</nav>')).trim()
  assert.equal(footer, ['Products', ...PRODUCTS.map(({ name }) => name)].join(' '))
})

test('a product whose address is not open gets no link to it', () => {
  const origins = html => new Set([...html.matchAll(/https?:[^"'\s<>)]+/g)].map(([address]) => new URL(address).origin))
  const { address: factory } = PRODUCTS.find(({ key }) => key === 'factory')
  assert.ok(origins(page(change('factory', { open: true }))).has(factory))
  const html = page(change('factory', { open: false }))
  assert.ok(!html.includes('Open Legan Factory'))
  for (const address of [factory, ...PRODUCTS.filter(({ open }) => !open).map(({ address }) => address)]) assert.ok(!origins(html).has(address), address)
})

test('the note of a product follows its line, and goes when the list drops it', () => {
  const note = 'Building is by invitation for now.'
  assert.ok(page(change('factory', { note })).includes(`to a pull request. ${note}</p>`))
  assert.ok(page(change('factory', { note: null })).includes('to a pull request.</p>'))
})

test('the hub is named with its own stage until it is on for everyone', () => {
  const hub = '<span>A hub on your own network · In development</span>'
  assert.ok(page(PRODUCTS, { on: { ...ON_FOR_EVERYONE, HUB: false } }).includes(hub))
  assert.ok(!page(PRODUCTS, { on: { ...ON_FOR_EVERYONE, HUB: true } }).includes(hub))
})

test('every picture of the product says that it is a sample, and nothing old came along', () => {
  const html = page()
  const pictures = [...html.matchAll(/<div class="bar">.*?<\/div>|<figcaption[\s\S]*?<\/figcaption>/g)].map(([text]) => text)
  assert.equal(pictures.length, 3)
  for (const picture of pictures) assert.ok(picture.includes('<span>Sample</span>'), picture)
  assert.doesNotMatch(html, /Minh(%20| )Corp|>(Overview|Guide|Diff)</)
})

test('the footer names Privacy and Terms only while they are published', () => {
  assert.ok(page().includes('<a href="/privacy">Privacy</a>'))
  assert.doesNotMatch(page(PRODUCTS, { published: { home: true, legal: false } }), /href="\/(privacy|terms)"/)
})
