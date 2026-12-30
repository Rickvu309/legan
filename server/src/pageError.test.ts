import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testSignIn } from './modules/identity/index.ts'
import { twoAccounts } from './testing/addresses.ts'

const { app, first, second, send, platform } = await twoAccounts()
const report = { page: 'issue', whole: false, kind: 'TypeError', build: 'Aa2b_cd3', file: 'index-Abc12_34.js', line: 1, column: 200 }
const post = async (body: unknown, headers = first.headers) => (await send('POST', { path: '/needs/page-error', body, headers })).status

const warnings = () => platform.logs.filter(line => line['event'] === 'page.error')

test('only a signed-in page from our origin can report a page error', async () => {
  const start = warnings().length
  assert.equal(await post(report, {}), 401)
  assert.equal(await post(report, { ...first.headers, origin: 'https://elsewhere.example' }), 403)
  assert.deepEqual(warnings().slice(start), [])
})

test('page error reports accept only the seven bounded fields', async () => {
  const start = warnings().length
  for (const changed of [{ message: 'private' }, { page: 'issue/123' }, { whole: 1 }, { kind: 'Error' }, { build: 'private' }, { build: undefined }, { file: '/app/index-Abc12_34.js' }, { file: 'private.js' }, { line: -1 }, { line: 1.5 }, { column: 10000001 }, { file: null }]) {
    assert.equal(await post({ ...report, ...changed }), 400)
  }
  assert.equal(await post('bad json'), 400)
  assert.equal(await post(' '.repeat(513)), 413)
  assert.deepEqual(warnings().slice(start), [])
})

test('an account writes at most three plain page warnings in a minute across sign-ins', async () => {
  platform.clock.advance(61000)
  const again = await testSignIn(app, platform, first.name + '@kestrel.example')
  assert.equal(again.accountId, first.accountId)
  const before = platform.logs.length
  const start = warnings().length
  const warning = { time: platform.clock.now().toISOString(), level: 'warn', event: 'page.error', ...report }
  for (let n = 0; n < 4; n++) assert.equal(await post(report), 204)
  assert.equal(await post(report, again.headers), 204)
  assert.equal(platform.logs.slice(before).filter(line => line['event'] === 'http.request').length, 5)
  assert.deepEqual(warnings().slice(start), [warning, warning, warning])
  const unknown = { page: 'other', whole: true, kind: 'other', build: null, file: null, line: null, column: null }
  assert.equal(await post(unknown, second.headers), 204)
  assert.deepEqual(warnings().slice(start + 3), [{ ...warning, ...unknown }])
  platform.clock.advance(60000)
  assert.equal(await post(report), 204)
  assert.deepEqual(warnings().slice(start + 4), [{ ...warning, time: platform.clock.now().toISOString() }])
})
