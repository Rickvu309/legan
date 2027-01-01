import test from 'node:test'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { openBrowser } from './browser.mjs'

test('the next page waits', { timeout: 200_000 }, async t => {
  const server = createServer((req, res) => {
    if (req.url.startsWith('/never')) return
    if (req.url.startsWith('/soon')) return setTimeout(() => res.end('ok'), Number(req.url.split('=')[1]))
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>x</title><main>${req.url}</main><script>${req.url === '/hide' ? "addEventListener('pagehide', () => { fetch('/never?hide').catch(() => {}) })" : req.url === '/back' ? "document.addEventListener('visibilitychange', () => { if (!document.hidden) fetch('/soon?ms=3').catch(() => {}) })" : ''}</script>`)
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const one = `http://127.0.0.1:${server.address().port}`
  const two = `http://localhost:${server.address().port}`
  const page = await openBrowser()
  t.after(async () => { await page.close(); server.closeAllConnections(); server.close() })
  const ends = []
  const tries = []
  let from = 0
  for (const what of ['requestWillBeSent', 'responseReceived', 'loadingFinished', 'loadingFailed']) page.cdp.on(`Network.${what}`, event => ends.push(`${what}@${Math.round(performance.now() - from)}:${event.request?.url.slice(-14) ?? event.errorText ?? ''}`))
  const say = async (name, to) => {
    ends.length = 0
    from = performance.now()
    await page.go(to)
    tries.push(`TRY ${name}: ${Math.round(performance.now() - from)} ms ${ends.join(' ')}`)
  }
  for (const [name, first, script, to] of [
    ['never, same', '/a', "void fetch('/never').catch(() => {})", one],
    ['never, other', '/a', "void fetch('/never').catch(() => {})", two],
    ['never keepalive, same', '/a', "void fetch('/never', { keepalive: true }).catch(() => {})", one],
    ['never keepalive, other', '/a', "void fetch('/never', { keepalive: true }).catch(() => {})", two],
    ['beacon, same', '/a', "void navigator.sendBeacon('/never')", one],
    ['beacon, other', '/a', "void navigator.sendBeacon('/never')", two],
    ['pagehide, same', '/hide', '0', one],
    ['pagehide, other', '/hide', '0', two],
    ...[1, 3, 6, 10, 15, 25].flatMap(ms => [['same', one], ['other', two]].map(([at, to]) => [`soon ${ms}, ${at}`, '/a', `void fetch('/soon?ms=${ms}').catch(() => {})`, to])),
  ]) {
    await page.go(one + first)
    await page.js(script)
    await say(name, to + '/b')
  }
  for (let i = 0; i < 4; i++) {
    await page.go(`${one}/back`)
    await page.tab('B')
    await page.go(`${one}/b`)
    await page.tab('A')
    await say(`tab back ${i}`, `${one}/b`)
  }
  throw new Error(tries.join('\n'))
})
