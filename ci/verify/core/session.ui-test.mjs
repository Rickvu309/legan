import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { addressesOf, nameOf, readList } from '../../products.mjs'
import { openBrowser } from './browser.mjs'
import { cookieHeader, FAMILY_COOKIE, familyTag, SESSION_COOKIE } from './session.mjs'

const TOKEN = 'a1B2'.repeat(10) + 'xyz'
const parts = header => (header ?? '').split('; ').filter(Boolean).sort()

test('a stored session is sent with the tag of its family to each address it was set at, and the tag alone to every other name', { timeout: 60_000 }, async t => {
  const seen = []
  const server = createServer((req, res) => {
    if (req.url === '/') seen.push([req.headers.host.split(':')[0], parts(req.headers.cookie)])
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Fake Legan</title><main>Notes</main>')
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const at = name => `http://${name}:${server.address().port}`
  const page = await openBrowser()
  t.after(async () => {
    await page.close()
    server.closeAllConnections()
    server.close()
  })
  const named = readList(join(import.meta.dirname, '../../..')).products.flatMap(addressesOf).map(nameOf)
  const apps = ['legan.localhost', ...new Set(['task', 'factory', 'office', ...named].map(name => `${name}.legan.localhost`))]
  for (const name of apps) await page.setSession(at(name), TOKEN)
  for (const name of [...apps, 'docs.legan.localhost']) await page.go(at(name) + '/')
  const both = parts(cookieHeader(TOKEN))
  assert.deepEqual(seen, [...apps.map(name => [name, both]), ['docs.legan.localhost', [`${FAMILY_COOKIE}=${familyTag(TOKEN)}`]]])
  assert.equal(await page.session(at('task.legan.localhost')), `${TOKEN}; ${FAMILY_COOKIE}=${familyTag(TOKEN)}`)
  await page.setSession(at('localhost'), TOKEN)
  await page.go(at('localhost') + '/')
  assert.deepEqual(seen.at(-1), ['localhost', [`${SESSION_COOKIE}=${TOKEN}`]])
})
