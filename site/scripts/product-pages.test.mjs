import assert from 'node:assert/strict'
import test from 'node:test'
import { lineOf, ON_FOR_EVERYONE, PRODUCTS, SITE } from '../products.js'
import { CHAPTERS } from './chapters.mjs'
import { homePage, OVERVIEW } from './home.mjs'
import { labMissing, labPage } from './lab.mjs'
import { PAGES, pathOf, productFiles, productPage } from './product-pages.mjs'

const published = { home: true, legal: true, products: true }
const EVERY_SETTING = Object.fromEntries(Object.keys(ON_FOR_EVERYONE).map(name => [name, true]))
const NOTHING_ON = Object.fromEntries(Object.keys(ON_FOR_EVERYONE).map(name => [name, false]))
const EVERY_STATE = [NOTHING_ON, { ...NOTHING_ON, BOT_THREAD: true }, { ...NOTHING_ON, HUB: true }, EVERY_SETTING]
const PROOF = { issue: 'LEG-1', date: '2026-12-27' }
const page = (key, more = {}) => productPage(key, { published, script: '/frame.js', ...more })
const change = (key, fields) => PRODUCTS.map(product => (product.key === key ? { ...product, ...fields } : product))
const main = html => html.match(/<main[\s\S]*<\/main>/)[0]
const words = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const proved = (key, count) => ({ ...PAGES, [key]: { ...PAGES[key], tasks: PAGES[key].tasks.map((task, i) => ({ ...task, proof: i < count ? PROOF : null })) } })
const listUnder = (html, title) => [...html.match(new RegExp(`<h2[^>]*>${title}</h2>[\\s\\S]*?</ul>`))[0].matchAll(/<li>(.*?)<\/li>/g)].map(([, line]) => line)
const tasksOn = html => html.match(/<article>/g)?.length ?? 0

test('every product of the list has a page, at an address that stays when the product is renamed', () => {
  assert.deepEqual(PRODUCTS.map(({ key }) => pathOf(key)), ['/office', '/factory', '/router', '/bot'])
  assert.throws(() => pathOf('lab'), /lab has no page/)
  const files = productFiles({ script: '/frame.js' })
  assert.deepEqual(files.map(({ file, path, when }) => [file, path, when]), PRODUCTS.map(({ key }) => [`${pathOf(key).slice(1)}.html`, pathOf(key), 'products']))
})

test('each page has its own title, description and address, and one heading', () => {
  const seen = PRODUCTS.map(({ key }) => {
    const html = page(key)
    assert.equal(html.match(/<h1[\s>]/g).length, 1)
    assert.ok(html.includes(`<link rel="canonical" href="${SITE}${pathOf(key)}">`))
    assert.ok(html.includes(`<meta property="og:url" content="${SITE}${pathOf(key)}">`))
    return [html.match(/<title>(.*)<\/title>/)[1], html.match(/<meta name="description" content="([^"]+)">/)[1]]
  })
  for (const of of [0, 1]) assert.equal(new Set(seen.map(one => one[of])).size, PRODUCTS.length)
})

test('name, stage, note and address come from the product list, and the old name is on no page', () => {
  const products = change('task', { name: 'Office', stage: 'Available', note: 'A note.', address: 'https://office.legan.app' })
  const html = page('task', { products })
  for (const text of ['<title>Office · Legan</title>', 'Legan Office <span>Available</span></h1>', `<p>${CHAPTERS.task.line} A note.</p>`, '<a class="button" href="https://office.legan.app">Open Legan Office</a>']) assert.ok(html.includes(text), text)
  for (const { key } of PRODUCTS) assert.doesNotMatch(page(key, { products }), /\bTask\b|\btask\.legan\.app\b/)
})

test('Office and Factory open with the sentence of their chapter on the home page, and Router and Bot with the line of the list', () => {
  const home = homePage({ published, script: '/home.js', blueprint: '/blueprint.webp' })
  for (const product of PRODUCTS) {
    const line = CHAPTERS[product.key]?.line ?? lineOf(product)
    const sentence = [line, product.note].filter(Boolean).join(' ')
    const html = page(product.key)
    assert.ok(html.includes(`<p>${sentence}</p>`), product.key)
    assert.ok(html.includes(`<meta name="description" content="${sentence}">`), product.key)
    assert.ok(home.includes(`<p>${sentence}`), product.key)
  }
  assert.deepEqual(Object.keys(CHAPTERS), ['task', 'factory'])
})

test('a task without the record of its run is on no page', () => {
  for (const { key } of PRODUCTS) for (const on of [NOTHING_ON, EVERY_SETTING]) {
    const recorded = PAGES[key].tasks.filter(({ proof, setting }) => proof && (!setting || on[setting]))
    const html = page(key, { on })
    assert.equal(tasksOn(html), recorded.length, key)
    assert.equal(html.includes('From start to finish'), recorded.length > 0, key)
    for (const { title, proof } of PAGES[key].tasks) if (!proof) assert.ok(!html.includes(title), title)
  }
})

test('the page shows none, one or three tasks, in their order, and the heading only above a task', () => {
  for (const { key } of PRODUCTS) for (const count of [0, 1, 3]) {
    const html = page(key, { on: EVERY_SETTING, pages: proved(key, count) })
    assert.equal(tasksOn(html), count)
    assert.equal(html.includes('From start to finish'), count > 0)
    const places = PAGES[key].tasks.slice(0, count).map(({ title }) => html.indexOf(`<h3>${title}</h3>`))
    assert.ok(places.every((at, i) => at > (places[i - 1] ?? 0)), `${key}: ${places}`)
    assert.ok(!html.includes(PROOF.issue))
  }
})

test('Bot shows one example, work sent by email, until the conversation is on', () => {
  const html = page('bot', { on: NOTHING_ON })
  assert.equal(tasksOn(html), 1)
  assert.ok(html.includes('<h3>Send work by email</h3>'))
  const all = page('bot', { on: EVERY_SETTING, pages: proved('bot', 9) })
  assert.equal(all.match(/<article>\s*<h3>([^<]+)<\/h3>/)[1], 'Send work by email')
})

test('a record needs a real issue and a real day', () => {
  for (const proof of [{}, true, { issue: 'soon', date: '2026-12-27' }, { issue: 'LEG-1' }, { issue: 'LEG-1', date: '2026-02-31' }]) {
    const pages = { ...PAGES, bot: { ...PAGES.bot, tasks: [{ ...PAGES.bot.tasks[0], proof }] } }
    assert.throws(() => page('bot', { pages, on: EVERY_SETTING }), /needs an issue id and a day/)
  }
})

test('the hub and the conversation wait for their settings, also with a record', () => {
  const off = key => page(key, { on: NOTHING_ON, pages: proved(key, 9) })
  const on = key => page(key, { on: EVERY_SETTING, pages: proved(key, 9) })
  assert.equal(tasksOn(off('router')), 3)
  assert.equal(tasksOn(on('router')), 4)
  assert.equal(tasksOn(off('bot')), 1)
  assert.equal(tasksOn(on('bot')), 3)
  assert.doesNotMatch(main(off('bot')), /\bconversation\b|\bcards?\b|\bdelete/i)
  assert.doesNotMatch(main(on('bot')), /\bdelete/i)
  assert.equal(main(off('router')).match(/\bhub\b/gi).length, 1)
  assert.ok(off('router').includes('<p class="part">A hub on your own network · In development</p>'))
  assert.ok(!on('router').includes('class="part"'))
})

test('Factory names the two programs its sandbox needs on Linux, and Router asks for Tailscale on both computers, for a hub too once hubs are on', () => {
  const needs = (key, on) => page(key, { on }).match(/<h2[^>]*>What you need<\/h2>[\s\S]*?<\/ul>/)[0]
  const sandbox = '<li>On Linux, two small programs for the sandbox, bubblewrap and socat, so the agent can run your checks. Ubuntu 24.04 needs one more step.</li>'
  const tailscale = on => `<li>Tailscale on both computers, to build on one with the AI of the other${on.HUB ? ' or to use a hub' : ''}. Building is by invitation for now.</li>`
  for (const on of [NOTHING_ON, EVERY_SETTING]) {
    assert.ok(needs('factory', on).includes(sandbox))
    assert.ok(needs('router', on).includes(tailscale(on)))
  }
})

test('a promise that is not true for everyone stops the build, wherever it stands', () => {
  const refused = [
    [{ products: change('bot', { line: 'One conversation.' }) }, /waits for BOT_THREAD/],
    [{ pages: { ...PAGES, bot: { ...PAGES.bot, needs: () => ['A hub.'] } } }, /waits for HUB/],
    [{ pages: { ...PAGES, bot: { ...PAGES.bot, tasks: [{ title: 'Share', steps: ['Ask your team.', 'b', 'c'], proof: PROOF }] } } }, /waits for H10/],
  ]
  for (const [more, message] of refused) assert.throws(() => page('bot', { on: NOTHING_ON, ...more }), message)
})

test('only a product whose address is open has a button, and every page leads to its docs', () => {
  for (const product of PRODUCTS) for (const open of [true, false]) {
    const html = page(product.key, { products: change(product.key, { open }) })
    assert.equal(html.includes(`<a class="button" href="${product.address}">Open Legan ${product.name}</a>`), open)
    assert.equal(html.includes(product.address), open)
    assert.equal(html.includes('Open Legan'), open)
    assert.ok(html.includes(`<a class="read" href="${PAGES[product.key].docs}">Read the ${product.name} docs`))
  }
})

test('the invitation is said once, from the list, and goes when the list drops it', () => {
  const { note } = PRODUCTS.find(({ key }) => key === 'factory')
  const html = main(page('factory'))
  assert.equal(html.split(note).length, 2)
  assert.equal(html.match(/invitation/gi).length, 1)
  assert.doesNotMatch(main(page('factory', { products: change('factory', { note: null }) })), /invitation/i)
})

test('a screen says that it is a sample, and a page without a screen has no empty frame', () => {
  for (const { key } of PRODUCTS) {
    const html = page(key)
    assert.equal(html.includes('<figcaption'), Boolean(PAGES[key].shot))
    assert.equal(html.includes('<dialog'), Boolean(PAGES[key].shot))
    if (PAGES[key].shot) assert.match(html, /<figcaption class="caption">[^<]+<span>Sample<\/span><\/figcaption>/)
  }
})

test('what a product needs and what it does not do yet follow the settings', () => {
  for (const on of EVERY_STATE) {
    const needs = key => listUnder(page(key, { on }), 'What you need')
    const notYet = key => listUnder(page(key, { on }), 'What it does not do yet')
    const signedIn = line => `${line}${on.HUB ? ', or Claude Code with a hub' : ''}.`
    assert.equal(needs('task')[1], signedIn('Claude Code or Codex, signed in on that computer with your own account'))
    assert.equal(needs('factory')[1], signedIn('Claude Code for drafting. Builds run with Claude Code or Codex, signed in with your own account'))
    for (const key of ['router', 'bot']) assert.equal(needs(key)[0], signedIn('A Mac or Linux computer that stays on, with Claude Code or Codex signed in'))
    assert.equal(needs('router')[1], 'Or Grok Build on Linux, not in Factory.')
    assert.equal(needs('bot')[1], `Claude Code for ${on.BOT_THREAD ? 'the conversation, ' : ''}emails, forwarded messages and attached files.`)
    assert.equal(notYet('router')[0], on.HUB ? 'Use hubs without Claude Code.' : 'Serve a team. Only you can use your accounts.')
    assert.equal(notYet('bot')[0], on.BOT_THREAD ? 'Think while all your computers are off.' : 'Work while all your computers are off. New requests wait until one is on.')
  }
})

test('Router and Bot are about half as long as Office and Factory with all their examples, as they are and with every example of Bot', () => {
  for (const on of EVERY_STATE) {
    const length = (key, pages) => words(main(page(key, { on, pages })).replace(/<div class="intro">[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/, '')).split(' ').length
    const long = (length('task', proved('task', 9)) + length('factory', proved('factory', 9))) / 2
    for (const [key, pages] of [['router', PAGES], ['bot', PAGES], ['bot', proved('bot', 9)]]) assert.ok(length(key, pages) <= long * .6, `${key} has ${length(key, pages)} words with ${JSON.stringify(on)}, and a long page has ${long}`)
  }
})

test('the header and the footer lead to every product page, and the header marks the open one', () => {
  for (const { key } of PRODUCTS) {
    const html = page(key)
    const nav = html.slice(html.indexOf('<nav id="navigation"'), html.indexOf('</nav>'))
    const footer = html.slice(html.indexOf('<nav aria-label="Products">'))
    for (const product of PRODUCTS) for (const place of [nav, footer]) assert.ok(place.includes(`href="${pathOf(product.key)}"`), product.key)
    assert.deepEqual([...nav.matchAll(/href="([^"]+)" aria-current="page"/g)].map(([, path]) => path), [pathOf(key)])
  }
  const homeOf = home => page('bot', { published: { ...published, home } }).match(/<a class="lockup" href="([^"]+)"/)[1]
  assert.deepEqual([homeOf(true), homeOf(false)], ['/home', '/'])
})

test('Get started leads to sign-up and Log in to login, with the home page at / and at /home', () => {
  for (const { key } of PRODUCTS) for (const home of [true, false]) {
    const account = page(key, { published: { ...published, home } }).match(/<div class="account">[\s\S]*?<\/div>/)[0]
    assert.deepEqual([...account.matchAll(/<a[^>]* href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map(([, path, text]) => [text, path]), [['Log in', '/login'], ['Get started', '/signup']], pathOf(key))
  }
})

test('a page is first drawn once its opening is there: it waits for the element right after the hero, or after the header', () => {
  const home = homePage({ published, script: '/home.js', blueprint: '/blueprint.webp' })
  const lab = labPage({ entries: [], date: '2026-12-29' })
  for (const [html, opening] of [[home, '</section>'], [labMissing(), '</main>'], [lab, '</header>'], ...PRODUCTS.map(({ key }) => [page(key), '</header>'])]) {
    const [[link, id], ...more] = html.matchAll(/<link rel="expect" href="#([^"]+)" blocking="render">/g)
    assert.deepEqual(more, [])
    assert.ok(html.indexOf(link) < html.indexOf('</head>'))
    const after = html.slice(html.indexOf(opening) + opening.length).trimStart()
    assert.equal(after.match(/^<\w+ [^>]*id="([^"]+)"/)?.[1], id)
    assert.equal(html.split(` id="${id}"`).length, 2)
  }
})

test('the links to products on the home page lead to the product pages once they are open, and to Docs before', () => {
  const home = products => homePage({ published: { ...published, products }, script: '/home.js', blueprint: '/blueprint.webp' })
  const places = html => PRODUCTS.map(({ name }) => [...html.matchAll(new RegExp(`<a (?:class="read" )?href="([^"]+)">(?:Read about )?${name}(?: <svg|</a>)`, 'g'))].map(([, href]) => href).filter(href => !href.startsWith('#')))
  assert.deepEqual(places(home(true)), PRODUCTS.map(({ key }) => [pathOf(key), pathOf(key)]))
  assert.deepEqual(places(home(false)), [['https://docs.legan.app/get-started/quickstart', OVERVIEW], ['https://docs.legan.app/software-factory', OVERVIEW], [OVERVIEW, OVERVIEW], [OVERVIEW, OVERVIEW]])
})
