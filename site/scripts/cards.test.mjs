import assert from 'node:assert/strict'
import test from 'node:test'
import { PRODUCTS, SITE } from '../products.js'
import { homePage } from './home.mjs'
import { productPage } from './product-pages.mjs'
import { PUBLISHED } from './published.mjs'

test('home and every product share their own headline and image in the initial HTML', () => {
  const options = { published: PUBLISHED, script: '/script.js' }
  const pages = [homePage(options), ...PRODUCTS.map(({ key }) => productPage(key, options))]
  const images = new Set()
  for (const html of pages) {
    const tags = Object.fromEntries([...html.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]+)">/g)].map(([, name, value]) => [name, value]))
    assert.equal(tags['og:description'], tags.description)
    for (const key of ['title', 'description', 'image', 'image:alt']) {
      assert.ok(tags['og:' + key])
      assert.equal(tags['twitter:' + key], tags['og:' + key])
    }
    assert.equal(new URL(tags['og:image']).origin, SITE)
    images.add(tags['og:image'])
  }
  assert.equal(images.size, pages.length)
  assert.match(pages[0], /property="og:image:alt" content="Legan\. An AI associate for your firm\."/)
})
