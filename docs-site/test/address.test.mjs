import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PRODUCTS, SITE } from '../src/products.mjs'
import { ADDRESSES, escaped, HISTORY, pages } from './pages.mjs'

const root = join(import.meta.dirname, '../..')
const read = path => readFileSync(join(root, path), 'utf8')
const hostOf = address => new URL(address).host
const site = hostOf(SITE)

const INSTALL = ['install.sh', 'install.ps1'].map(name => `${SITE}/${name}`)
const GROK_PAGE = 'docs/your-computer/grok-build.mdx'
const GROK_INSTALL = 'https://x.ai/cli/install.sh'
const ONLY_THERE = /^\/(?:install\.(?:sh|ps1)|privacy|terms)(?![\w/-])/
const UNSENT = /^\/app\/unsent\.?$/
const NAMED = new RegExp(`(?<![\\w.@-])(https?://)?((?:[\\w-]+\\.)*${escaped(site)})(?![\\w-])(/[\\w./-]*)?`, 'gi')
const OTHER_SITES = ['docs-site/wrangler.jsonc', 'app/wrangler.jsonc', 'site/lab.wrangler.jsonc'].flatMap(path => JSON.parse(read(path)).routes.map(route => route.pattern))

const installsIn = text => [...text.matchAll(/[^\s"'`(|<>]*\/install\.(?:sh|ps1)\b/g)].map(match => match[0])
const isOtherAgent = (address, path) => path === GROK_PAGE && address === GROK_INSTALL
const wrongInstalls = (text, path) => installsIn(text).filter(address => !INSTALL.includes(address) && !isOtherAgent(address, path))

function wrongAddresses({ path, text }, products = PRODUCTS) {
  const open = products.filter(product => product.open).map(product => hostOf(product.address))
  const old = products.flatMap(product => product.oldAddresses).map(hostOf)
  const isRight = ([, link, name, page = '']) => {
    const host = name.toLowerCase()
    if (path.startsWith('docs/connect-an-agent/') && link === 'https://' && ((host === site && page === '/oauth/authorize') || (host === `mcp.${site}` && page === '/mcp'))) return true
    if (host === site) return path === ADDRESSES || ONLY_THERE.test(page)
    if (old.includes(host)) return path === HISTORY || (path === ADDRESSES && (!link || UNSENT.test(page)))
    return open.includes(host) || OTHER_SITES.includes(host)
  }
  return [...text.matchAll(NAMED)].filter(match => !isRight(match)).map(match => match[0])
}

const [first] = PRODUCTS.filter(product => product.open)
const now = hostOf(first.address)
const next = `moved.${site}`
const moved = PRODUCTS.map(product => (product === first ? { ...product, address: `https://${next}`, oldAddresses: [...product.oldAddresses, product.address] } : product))
const PAGE = 'docs/index.mdx'

test('every install command downloads from the main address', () => {
  assert.deepEqual(wrongInstalls(`curl -fsSL https://${now}/install.sh | bash\nirm http://${site}/install.ps1 | iex\ncurl ${site}/install.sh`), [`https://${now}/install.sh`, `http://${site}/install.ps1`, `${site}/install.sh`])
  assert.deepEqual(wrongInstalls(`curl ${GROK_INSTALL}\ncurl https://${now}/install.sh`, GROK_PAGE), [`https://${now}/install.sh`])
  assert.deepEqual(wrongInstalls(`curl ${GROK_INSTALL}`, PAGE), [GROK_INSTALL])
  const seen = new Set()
  for (const { path, text } of [...pages, ...['docs-site/test/fixtures/kitchen-sink.mdx', 'docs-site/AGENTS.md'].map(path => ({ path, text: read(path) }))]) {
    assert.deepEqual(wrongInstalls(text, path), [], path)
    for (const address of installsIn(text)) if (!isOtherAgent(address, path)) seen.add(address)
  }
  assert.deepEqual([...seen].sort(), [...INSTALL].sort())
})

test('an address on a page is one a product has open now', () => {
  const closed = PRODUCTS.map(product => (product === first ? { ...product, open: false } : product))
  const text = `[log in](https://${now}/login), \`${now}/\` and a name`
  assert.deepEqual(wrongAddresses({ path: PAGE, text }), [])
  assert.deepEqual(wrongAddresses({ path: PAGE, text }, closed), [`https://${now}/login`, `${now}/`])
  assert.deepEqual(wrongAddresses({ path: PAGE, text: `Open nowhere.${site}.` }), [`nowhere.${site}`])
  const soon = PRODUCTS.map(product => (product === first ? { ...product, nextAddress: `https://${next}` } : product))
  for (const path of [PAGE, ADDRESSES]) assert.deepEqual(wrongAddresses({ path, text: `Open ${next}.` }, soon), [next])
})

test('a page does not send people to the main address, except for what is only there', () => {
  assert.equal(wrongAddresses({ path: PAGE, text: `[log in](${SITE}/login)\n\`${site}/\` and a name\nhttps://www.${site}` }).length, 3)
  assert.deepEqual(wrongAddresses({ path: PAGE, text: `task@in.${site} support@${site}\n${OTHER_SITES.map(host => `https://${host}`).join('\n')}\nirm ${SITE}/install.ps1 | iex\n[Privacy](${SITE}/privacy) and [Terms](${SITE}/terms)` }), [])
})

test('when a product moves, its old address is wrong on every page but the ones that tell about the move', () => {
  const link = `[log in](https://${now}/login)`
  const name = `The address was \`${now}\`.`
  const found = path => wrongAddresses({ path, text: `${link}\n${name}\nhttps://${next}/login` }, moved)
  assert.deepEqual(found(PAGE), [`https://${now}/login`, now])
  assert.deepEqual(found(ADDRESSES), [`https://${now}/login`])
  assert.deepEqual(found(HISTORY), [])
  assert.deepEqual(wrongAddresses({ path: PAGE, text: `https://${next}/login` }), [`https://${next}/login`])
  assert.deepEqual(wrongAddresses(pages.find(page => page.path === HISTORY), moved), [])
})

test('the page about addresses, and no other, may link to the unsent text a browser still holds at an old address', () => {
  const unsent = `https://${now}/app/unsent`
  const found = (path, text) => wrongAddresses({ path, text }, moved)
  assert.deepEqual(found(ADDRESSES, `[${now}/app/unsent](${unsent}) or ${unsent}.`), [])
  assert.deepEqual(found(PAGE, `[here](${unsent})`), [unsent])
  for (const link of [`https://${now}`, `https://${now}/app`, `${unsent}/more`, `${unsent}-text`, `https://${now}/login`]) assert.deepEqual(found(ADDRESSES, `[here](${link})`), [link])
})

test('the page about addresses names only addresses that are open or were', () => {
  assert.deepEqual(wrongAddresses({ path: ADDRESSES, text: `${SITE}/login, ${now} and nowhere.${site}` }), [`nowhere.${site}`])
})

test('every page names the right addresses', () => {
  assert.ok(pages.some(page => page.path === ADDRESSES))
  assert.deepEqual(pages.flatMap(page => wrongAddresses(page).map(address => `${page.path}: ${address}`)), [])
})

