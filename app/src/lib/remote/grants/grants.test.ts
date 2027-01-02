import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createGrantsApi } from './grants.ts'

test('each step is one JSON request of the page itself, and every way it can fail has a code', async () => {
  const sent: unknown[] = []
  let reply = () => Response.json({ ask: 'one' })
  const api = createGrantsApi(async (url, { method, headers, credentials, body }) => {
    sent.push([method, url, headers['content-type'], credentials, body])
    return reply()
  })
  assert.deepEqual(await api.ask('?client_id=app'), { ok: true, data: { ask: 'one' } })
  await api.open('one')
  await api.open('one', 'acct_1')
  await api.answer('one', null)
  assert.deepEqual(sent, [['ask', '{"query":"?client_id=app"}'], ['open', '{"ask":"one"}'], ['open', '{"ask":"one","workspace":"acct_1"}'], ['answer', '{"ask":"one","choice":null}']]
    .map(([step, body]) => ['POST', `/api/grants/${step}`, 'application/json', 'same-origin', body]))
  sent.length = 0
  await api.address()
  await api.connections()
  await api.actions('grant_1')
  await api.undo('grant_1', 'one')
  await api.change('grant_1/x', 'mark', { level: 'read', projects: ['portal'], repositories: 'all' })
  await api.disconnect('grant_1')
  assert.deepEqual(sent, [
    ['GET', '/api/grants', undefined, 'same-origin', undefined],
    ['GET', '/api/grants/connections?history=yes', undefined, 'same-origin', undefined],
    ['GET', '/api/grants/connections/grant_1/actions', undefined, 'same-origin', undefined],
    ['POST', '/api/grants/connections/grant_1/undo', 'application/json', 'same-origin', '{"target":"one"}'],
    ['PATCH', '/api/grants/connections/grant_1%2Fx', 'application/json', 'same-origin', '{"level":"read","projects":["portal"],"repositories":"all","seen":"mark"}'],
    ['DELETE', '/api/grants/connections/grant_1', 'application/json', 'same-origin', undefined],
  ])
  reply = () => Response.json({ error: { code: 'ask_gone', message: 'Gone.' } }, { status: 410 })
  assert.deepEqual(await api.open('one'), { ok: false, status: 410, code: 'ask_gone', message: 'Gone.' })
  reply = () => new Response('<h1>Bad gateway</h1>', { status: 502 })
  assert.deepEqual(await api.open('one'), { ok: false, status: 502, code: 'unknown', message: '' })
  reply = () => { throw new TypeError('Failed to fetch') }
  assert.deepEqual(await api.open('one'), { ok: false, status: 0, code: 'network', message: '' })
})
