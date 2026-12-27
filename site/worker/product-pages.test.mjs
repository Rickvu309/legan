import assert from 'node:assert/strict'
import test from 'node:test'
import { PRODUCTS, SITE } from '../products.js'
import { sitemap } from '../scripts/pages.mjs'
import { pathOf, productFiles } from '../scripts/product-pages.mjs'
import { pagesFor } from '../scripts/published.mjs'
import worker from './index.js'

const PATHS = PRODUCTS.map(({ key }) => pathOf(key))
const COOKIE = '__Host-legan_session=abc'
const STATES = [{}, { SITE_ORIGIN: SITE, TASK_MOVE: 'on' }, { SITE_ORIGIN: SITE, TASK_MOVE: 'split' }]

function siteWith(products) {
  const shown = pagesFor(productFiles({ script: '/frame.js' }), { home: false, legal: true, products })
  const ASSETS = {
    async fetch(input) {
      const { pathname } = new URL(input instanceof Request ? input.url : input)
      const page = shown.find(({ file }) => `/${file}` === `${pathname}.html`)
      return new Response(page?.html ?? 'no such page', { status: page ? 200 : 404, headers: { 'content-type': 'text/html' } })
    },
  }
  return { shown, ask: (path, headers, env) => worker.fetch(new Request(SITE + path, { headers, redirect: 'manual' }), { ASSETS, BACKEND_ORIGIN: '', ...env }) }
}

test('while the product pages are held, their addresses answer like any unknown page and the sitemap has none', async () => {
  const { shown, ask } = siteWith(false)
  assert.deepEqual(shown, [])
  for (const env of STATES) for (const headers of [{}, { cookie: COOKIE }]) {
    const unknown = await ask('/pricing.html', headers, env)
    for (const path of PATHS) {
      const answer = await ask(path, headers, env)
      assert.deepEqual([answer.status, await answer.text()], [unknown.status, 'no such page'], path)
      assert.equal(answer.status, 404)
    }
  }
})

test('once they are open, each answers with its own page signed out and signed in, and is in the sitemap', async () => {
  const { shown, ask } = siteWith(true)
  const map = sitemap(SITE, shown.map(({ path }) => path))
  for (const path of PATHS) assert.ok(map.includes(`<loc>${SITE}${path}</loc>`), path)
  for (const env of STATES) for (const headers of [{}, { cookie: COOKIE }]) {
    for (const path of PATHS) {
      const answer = await ask(path, headers, env)
      assert.equal(answer.status, 200, path)
      assert.ok((await answer.text()).includes(`<link rel="canonical" href="${SITE}${path}">`), path)
    }
  }
})
