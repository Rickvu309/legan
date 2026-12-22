import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildSite } from '../scripts/build.mjs'

const dist = join(import.meta.dirname, '../dist')

test('the build renders every page as a full document', async () => {
  const { tree } = await buildSite({ quiet: true })
  for (const url of ['/', '/learn', '/use-cases', '/resources/support']) assert.ok(tree.pages.some(page => page.url === url), url)
  for (const page of tree.pages) {
    const html = readFileSync(join(dist, page.url, 'index.html'), 'utf8')
    assert.match(html, /^<!doctype html><html lang="en">/)
    assert.ok(html.includes(`<title>${page.title} · Legan Docs</title>`), page.url)
    assert.ok(html.includes(`<link rel="canonical" href="https://docs.legan.app${page.url}"/>`), page.url)
    assert.ok(html.includes('<meta name="description"'), page.url)
    assert.ok(!/<script\b(?![^>]*\ssrc=)[^>]*>/i.test(html), `${page.url} has an inline script`)
    assert.ok(html.includes('href="/resources/support">Contact support'), page.url)
  }
  assert.ok(existsSync(join(dist, '404.html')))
  assert.ok(existsSync(join(dist, 'favicon.svg')))
  const home = readFileSync(join(dist, 'index.html'), 'utf8')
  for (const part of ['class="callout', 'class="docs-steps"', 'class="docs-cards"', '<kbd', 'role="tablist"', 'class="docs-accordion"', 'class="cblock', '<table>', 'id="start-here"', 'On this page']) {
    assert.ok(home.includes(part), part)
  }
  assert.ok(home.includes('<kbd class="kbd "><!-- -->⌘') || home.includes('>⌘</kbd>'), 'the ⌘ key prints as written')
})
