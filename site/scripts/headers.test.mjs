import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import worker from '../worker/index.js'
import { appFont, landingFont, writeShared } from './pages.mjs'

const YEAR = 'public, max-age=31536000, immutable'

function cacheRules(t, options) {
  const dist = mkdtempSync(join(tmpdir(), 'legan-headers-'))
  t.after(() => rmSync(dist, { recursive: true, force: true }))
  mkdirSync(join(dist, 'fonts'))
  writeShared(dist, options)
  const rules = readFileSync(join(dist, '_headers'), 'utf8').split(/\n(?=\/)/).map(rule => rule.trim().split(/\n\s*/))
  return path => rules.filter(([pattern]) => pattern.endsWith('*') ? path.startsWith(pattern.slice(0, -1)) : path === pattern)
    .flatMap(([, ...lines]) => lines).find(line => /^cache-control:/i.test(line))?.replace(/^[^:]+:\s*/, '') ?? 'public, max-age=0, must-revalidate'
}

test('a font keeps its one-year cache, and a missing file in its folder never gets it, on the site and the Lab', t => {
  for (const fonts of [[appFont, landingFont], [landingFont]]) {
    const cacheOf = cacheRules(t, { fonts, immutable: [] })
    for (const { url } of fonts) assert.equal(cacheOf(url), YEAR, url)
    for (const path of ['/fonts/InterVariable.0123456789.woff2', '/fonts/Inter-OFL.txt']) assert.notEqual(cacheOf(path), YEAR, path)
  }
})

test('no folder of the site gives a missing file the one-year cache', async t => {
  const cacheOf = cacheRules(t, { fonts: [appFont, landingFont], immutable: ['/landing.1x2y3z45.js'] })
  const ASSETS = { fetch: async input => new Response('missing', { status: 404, headers: { 'cache-control': cacheOf(new URL(input instanceof Request ? input.url : input).pathname) } }) }
  for (const path of ['/fonts/InterVariable.0123456789.woff2', '/assets/app/index-DEADBEE1.js', '/assets/app/index-DEADBEE1.css', '/runner/0.2.60/runner.mjs', '/landing.DEADBEE1.js']) {
    const answer = await worker.fetch(new Request('https://legan.app' + path), { ASSETS })
    assert.equal(answer.status, 404, path)
    assert.notEqual(answer.headers.get('cache-control'), YEAR, path)
  }
})
