import assert from 'node:assert/strict'
import test from 'node:test'
import siteWorker from '../../../site/worker/index.js'
import { startSite } from './site.mjs'

const worker = { fetch: async (request, env) => Response.json({ host: new URL(request.url).host, task: env.TASK_ORIGIN ?? null, move: env.TASK_MOVE ?? null, ...(env.NEXT_ADDRESS && { next: env.NEXT_ADDRESS }) }) }
const read = origin => fetch(origin).then(answer => answer.json())

test('one address is the default, and its Worker gets no setting of the move', async t => {
  const site = await startSite({ worker })
  t.after(site.close)
  assert.equal(site.origin, `http://localhost:${site.port}`)
  assert.equal(site.computers, site.origin)
  assert.equal(site.apps, undefined)
  assert.deepEqual(await read(site.origin), { host: `localhost:${site.port}`, task: null, move: null })
})

test('answers of /kept can be held back while everything else goes on', async t => {
  const site = await startSite({ worker, twoAddresses: true })
  t.after(site.close)
  site.holdKept(true)
  let answered = false
  const kept = fetch(`${site.computers}/kept`).then(() => (answered = true))
  await read(site.computers)
  assert.equal(answered, false)
  site.holdKept(false)
  await kept
})

test('two addresses reach one Worker, and the move turns on and off while it runs', async t => {
  const site = await startSite({ worker, twoAddresses: true })
  t.after(site.close)
  const now = () => read(site.computers)
  assert.equal(site.origin, `http://legan.localhost:${site.port}`)
  assert.equal(site.apps.task, `http://task.legan.localhost:${site.port}`)
  assert.deepEqual(await now(), { host: `localhost:${site.port}`, task: site.apps.task, move: null })
  assert.equal(site.move('off'), 'never', 'turning off a move that never was leaves no trace')
  assert.equal((await now()).move, null)
  site.move('on')
  assert.equal((await now()).move, 'on')
  site.move('split')
  assert.equal((await now()).move, 'split')
  assert.equal(site.apps.office, `http://office.legan.localhost:${site.port}`)
  for (const next of ['on', 'back']) {
    site.moveNext(next)
    assert.deepEqual([(await now()).move, (await now()).next], ['split', next])
  }
  site.move('off')
  assert.equal((await now()).move, 'back')
})

test('a product is open, ready or in no page the real Worker serves, while the stack runs', async t => {
  const assets = { fetch: async () => new Response('<!doctype html><html><head></head><script src="/assets/app/kept.js"></script></html>', { headers: { 'content-type': 'text/html' } }) }
  const site = await startSite({ worker: siteWorker, assets, twoAddresses: true })
  t.after(site.close)
  t.after(() => site.show('factory', 'open'))
  site.move('split')
  const kept = async () => (await fetch(`${site.origin}/kept`)).text()
  const leads = async () => (await fetch(`${site.apps.factory}/acme/factory`, { redirect: 'manual' })).headers.get('location')
  const seen = {}
  for (const state of ['open', 'ready', 'hide', 'open']) {
    site.show('factory', state)
    const text = await kept()
    seen[state] = [text.includes(`factory=${site.apps.factory}`), text.includes(site.apps.factory), await leads()]
  }
  const officeAt = origin => `${origin}/acme/factory`
  assert.deepEqual([seen.open.slice(0, 2), seen.ready, seen.hide.slice(0, 2)], [[true, true], [false, true, officeAt(site.apps.task)], [false, false]])
  assert.ok(seen.open[2].startsWith('/login') || seen.open[2].startsWith(site.apps.factory))
  site.moveNext('on')
  site.show('factory', 'ready')
  assert.equal(await leads(), officeAt(site.apps.office), 'a ready address leads to the address Office has now')
})
