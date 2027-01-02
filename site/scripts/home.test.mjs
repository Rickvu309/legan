import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ON_FOR_EVERYONE, PRODUCTS, SITE, STEPS } from '../products.js'
import { checkClaims } from './claims.mjs'
import { homePage } from './home.mjs'
import { OUTSIDE } from './outside.mjs'
import { legalLinks } from './pages.mjs'
import { productPage } from './product-pages.mjs'
import { EVERYTHING, pagesFor, PUBLISHED } from './published.mjs'

const published = { home: true, legal: true }
const page = (products = PRODUCTS, more = {}) => homePage({ products, published, script: '/home.js', ...more })
const change = (key, fields) => PRODUCTS.map(product => (product.key === key ? { ...product, ...fields } : product))
const words = html => html.replace(/<(style|script|title)\b[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const between = (html, from, to) => html.slice(html.indexOf(from), html.indexOf(to, html.indexOf(from)))

test('a new name in the product list reaches every place, and the old one is on none', () => {
  const steps = STEPS.map(({ who, text }) => ({ who: who.replace('Office', 'Desk'), text }))
  const html = page(change('task', { name: 'Desk', address: 'https://desk.legan.app' }), { steps })
  assert.doesNotMatch(html.replaceAll('task@in.legan.app', ''), /\b[Tt]ask\b|\bOffice\b|office\.legan/)
  for (const text of ['<title>Legan · Desk and Factory</title>', '<strong>Desk</strong>', 'id="desk"', 'Legan Desk <span>Beta</span>', '<a class="btn" href="https://desk.legan.app">Open Legan Desk</a>', 'Read about Desk', '<strong>Desk or Factory</strong>', 'Desk makes an issue']) assert.ok(html.includes(text), text)
})

test('the hero preloads exactly the responsive photo it displays and offers sharper sources for each product', () => {
  const html = page()
  const sources = [...html.matchAll(/data-srcset="([^"]+)"/g)].map(match => match[1])
  assert.equal(sources.length, 4)
  for (const source of sources) {
    assert.deepEqual(source.split(', ').map(candidate => candidate.split(' ')[1]), ['1800w', '2560w', '3600w'])
  }
  const preload = html.match(/imagesrcset="([^"]+)" imagesizes="([^"]+)"/)
  const image = html.match(/<img class="pic"[^>]* srcset="([^"]+)" sizes="([^"]+)"/)
  assert.equal(image[1], sources[0])
  assert.deepEqual(preload.slice(1), image.slice(1))
})

test('a chapter whose product left the list stops the build', () => {
  assert.throws(() => page(change('task', { key: 'office' })), /has a chapter for task, which is not in the product list/)
})

test('the page makes one promise and names every product with its stage, in the order of the tour', () => {
  const html = page(change('bot', { stage: 'In development' }))
  const titles = html.match(/<h1[\s>][\s\S]*?<\/h1>/g)
  assert.equal(titles.length, 1)
  assert.ok(words(titles[0]).trim().split(' ').length <= 8)
  const text = words(html)
  const places = ['Legan Office Beta', 'Legan Bot In development', 'Legan Factory Beta', 'Legan Router Beta'].map(name => text.indexOf(name))
  assert.ok(places.every((at, i) => at > (places[i - 1] ?? 0)), places.join())
  const footer = words(between(html, '<nav aria-label="Products">', '</nav>')).trim()
  assert.equal(footer, ['Products', 'Office', 'Bot', 'Factory', 'Router'].join(' '))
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
  const hub = '<span>A hub on your own network · Beta</span>'
  assert.ok(page(PRODUCTS, { on: { ...ON_FOR_EVERYONE, HUB: false } }).includes(hub))
  assert.ok(!page(PRODUCTS, { on: { ...ON_FOR_EVERYONE, HUB: true } }).includes(hub))
})

test('Router and Bot say as much as is on for everyone, and no more', () => {
  const line = (key, on) => words(page(PRODUCTS, { on: { ...ON_FOR_EVERYONE, ...on } }).split(`>${PRODUCTS.find(product => product.key === key).name}</a> <span>`)[1].split('</div>')[0]).trim()
  assert.equal(line('router', { HUB: false }), 'Beta Use your own AI, signed in on each computer. A hub on your own network · Beta')
  assert.equal(line('router', { HUB: true }), 'Beta Use your own AI, signed in on each computer or from one hub on your own network.')
  assert.equal(line('bot', { BOT_THREAD: false }), 'Beta Send Legan work by email or Telegram, and get the result back there.')
  assert.equal(line('bot', { BOT_THREAD: true }), 'Beta One conversation with Legan, in the app and on Telegram. Mail you send shows in it as cards. Ask what is waiting, start work in your own words, hear when it is done.')
  for (const other of [false, true]) {
    for (const on of [false, true]) {
      assert.equal(line('router', { HUB: on, BOT_THREAD: other }), line('router', { HUB: on }))
      assert.equal(line('bot', { BOT_THREAD: on, HUB: other }), line('bot', { BOT_THREAD: on }))
    }
  }
})

const flow = html => between(html, '<ol class="flow"', '</ol>')
const stepsOn = html => [...flow(html).matchAll(/<li>\s*<strong>(.*?)<\/strong>\s*<span>(.*?)<\/span>/g)].map(([, who, text]) => ({ who, text }))

test('the home page and the Docs page name the same five steps, with the same verbs, in the same order', () => {
  const docs = path => readFileSync(new URL(`../../docs-site/${path}`, import.meta.url), 'utf8')
  assert.equal(docs('content/docs/how-it-works/how-the-products-fit.mdx').match(/^<ProductSteps \/>$/gm)?.length, 1)
  const printed = JSON.parse(docs('src/products.mjs').match(/^export const STEPS = (\[[\s\S]*?^\])$/m)[1])
  assert.equal(printed.length, 5)
  assert.deepEqual(stepsOn(page()), printed)
})

test('the picture has room for five steps, and a list of another length stops the build', () => {
  for (const other of [STEPS.slice(1), [...STEPS, STEPS[0]]]) assert.throws(() => page(PRODUCTS, { steps: other }), /has five steps, and the product list has [46]/)
})

test('one example runs through all five steps, and nothing in it waits for the hub or the conversation', () => {
  const off = { BOT_THREAD: false, HUB: false }
  const examples = [...flow(page(PRODUCTS, { on: off })).matchAll(/<p>(.*?)<\/p>/g)].map(([, text]) => text)
  assert.equal(examples.length, 5)
  for (const example of examples) assert.equal(checkClaims({ name: 'The example' }, example, off), example)
  assert.throws(() => page(PRODUCTS, { on: off, steps: STEPS.map((step, i) => (i === 4 ? { ...step, text: 'keeps one conversation with you.' } : step)) }), /says "conversation" on the home page, which waits for BOT_THREAD/)
})

test('a line that promises what is not on for everyone stops the build', () => {
  const { fullLine } = PRODUCTS.find(product => product.key === 'bot')
  const refused = [
    ['bot', { line: fullLine }, /Bot says "conversation" on the home page, which waits for BOT_THREAD/],
    ['router', { line: 'Use one hub for everything.' }, /Router says "hub" on the home page, which waits for HUB/],
    ['router', { line: 'Use your own AI. See what every job and computer uses.' }, /waits for H1/],
    ['router', { line: 'Your own AI for your team.' }, /waits for H10/],
    ['factory', { note: 'Your team builds together.' }, /Factory says "team" on the home page, which waits for H10/],
    ['router', { parts: [{ key: 'cards', name: 'Cards for your hub', stage: 'In development', setting: 'HUB' }] }, /Router says "Cards" on the home page, which waits for BOT_THREAD/],
  ]
  for (const [key, fields, message] of refused) assert.throws(() => page(change(key, fields), { on: { ...ON_FOR_EVERYONE, HUB: false, BOT_THREAD: false } }), message)
})

test('the list that is asked on opening day holds every outside address of the home page and the product pages, and no other', () => {
  const html = [page(PRODUCTS, { published: PUBLISHED }), ...PRODUCTS.map(({ key }) => productPage(key, { published: PUBLISHED }))].map(one => one.replace(/<head>[\s\S]*?<\/head>/, '')).join('')
  const found = new Set([...html.matchAll(/href="(https:[^"]+)"/g)].map(([, address]) => address))
  const products = PRODUCTS.filter(({ open }) => open).map(({ address }) => address)
  assert.deepEqual([...found].sort(), [...OUTSIDE, ...products].sort())
})

test('the three illustrated drafts each link to a full document and have a cover and inside page', () => {
  const html = page()
  const files = [...html.matchAll(/data-pdf="\/([^"]+)"/g)].map(match => match[1])
  assert.deepEqual(files, ['meeting-brief.pdf', 'client-memo.pdf', 'project-proposal.pdf'])
  for (const file of files) assert.equal(readFileSync(new URL('../src/gallery/' + file, import.meta.url)).subarray(0, 5).toString(), '%PDF-')
  assert.equal(html.match(/data-large=/g).length, 6)
  assert.match(html, /What Legan drafts/)
  assert.doesNotMatch(html, /What changed this quarter|Where does client data|<div class="window"|class="blueprint"/)
})

test('the footer and the text name Privacy and Terms only while they are published', () => {
  const shown = legal => pagesFor([{ file: 'index.html', path: '/', html: published => page(PRODUCTS, { published }) }], { ...EVERYTHING, legal })[0].html
  assert.match(shown(true), /<a href="\/terms">Terms<\/a>/)
  assert.match(shown(true).split('<footer')[1], /<a href="\/privacy">Privacy<\/a>/)
  assert.doesNotMatch(shown(false), /href="\/(privacy|terms)"/)
})

test('the footer leads to the licences the app names, on every page and from the Lab', () => {
  const address = readFileSync(new URL('../../app/src/pages/settings/overview.tsx', import.meta.url), 'utf8').match(/LICENCES = '([^']+)'/)[1]
  const licences = html => html.match(/<a href="([^"]+)">Licences<\/a>/)?.[1]
  for (const legal of [true, false]) {
    assert.equal(licences(legalLinks({ legal })), address)
    assert.equal(new URL(licences(legalLinks({ legal }, SITE))).href, new URL(address, SITE).href)
  }
})
