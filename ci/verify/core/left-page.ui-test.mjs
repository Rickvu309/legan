import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { openBrowser } from './browser.mjs'

const SLOW_MS = 1500
const PAGES = {
  '/first': "<script>addEventListener('pagehide', () => { fetch('/never', { keepalive: true }).catch(() => {}) })</script><main>First</main>",
  '/second': '<main>Second</main>',
  '/slow': "<main>Waits</main><script>fetch('/late').then(res => res.text()).then(text => { document.querySelector('main').textContent = text })</script>",
}

test('the next page waits for its own slow request and not for one of the page that was left', { timeout: 60_000 }, async t => {
  const asked = []
  const server = createServer((req, res) => {
    asked.push(req.url)
    if (req.url === '/never') return
    if (req.url === '/late') return setTimeout(() => res.end('It came'), SLOW_MS)
    res.writeHead(PAGES[req.url] ? 200 : 404, { 'content-type': 'text/html' }).end(`<!doctype html><title>Made up</title>${PAGES[req.url] ?? ''}`)
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const site = `http://127.0.0.1:${server.address().port}`
  const page = await openBrowser()
  t.after(async () => {
    await page.close()
    server.closeAllConnections()
    server.close()
  })
  const open = async path => {
    const from = performance.now()
    await page.go(site + path)
    return { took: performance.now() - from, text: await page.js("document.querySelector('main').textContent") }
  }
  await open('/first')
  const second = await open('/second')
  assert.ok(asked.includes('/never'), 'the page that was left asked for something that never ends')
  assert.equal(second.text, 'Second')
  assert.ok(second.took < 3000, `the next page took ${Math.round(second.took)} ms`)
  await open('/first')
  const slow = await open('/slow')
  assert.equal(slow.text, 'It came')
  assert.ok(slow.took >= SLOW_MS, `the slow page took only ${Math.round(slow.took)} ms`)
  assert.ok(slow.took < 3500, `the slow page took ${Math.round(slow.took)} ms`)
})
