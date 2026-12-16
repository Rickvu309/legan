import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BOT_NAME, fixture, postUpdate, privateMessage, sendEmail, setup, signIn, type Setup } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')

const call = (s: Setup, path: string, headers: Record<string, string>, method = 'GET', body?: unknown) =>
  s.app.request(`/api/channels${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })

test('browser routes need a session', async t => {
  const s = await setup(t)
  assert.equal((await s.app.request('/api/channels')).status, 401)
})

test('the sign-in address is allowed from the start, and stays removed once removed', async t => {
  const s = await setup(t)
  const { headers } = await signIn(s, 'an@khachhang.vn')
  const res = await call(s, '', headers)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), {
    email: { available: true, address: 'task@in.legan.app', senders: [{ address: 'an@khachhang.vn', status: 'allowed' }] },
    telegram: { available: true, botName: BOT_NAME, linked: null },
  })
  assert.equal((await call(s, '/email/senders/an%40khachhang.vn', headers, 'DELETE')).status, 204)
  assert.deepEqual(((await (await call(s, '', headers)).json()) as { email: { senders: unknown[] } }).email.senders, [])
  const held = await sendEmail(s, NEW)
  assert.deepEqual(await held.json(), { ok: true, duplicate: false, status: 'held', reason: 'unknown_sender' })
})

test('the first email from a sign-in address is trusted without opening settings', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  assert.equal((await sendEmail(s, NEW)).status, 202)
  assert.equal((await s.handle.claimNextInbound())?.accountId, accountId)
})

test('adding an address shows its verify address once, and another account cannot touch it', async t => {
  const s = await setup(t)
  const a = await signIn(s, 'a@example.com')
  const b = await signIn(s, 'b@example.com')
  const added = await call(s, '/email/senders', a.headers, 'POST', { address: 'Work@Example.com' })
  assert.equal(added.status, 201)
  const { sender } = (await added.json()) as { sender: { address: string; status: string; verifyAddress: string } }
  assert.equal(sender.address, 'work@example.com')
  assert.equal(sender.status, 'pending')
  assert.match(sender.verifyAddress, /^task\+v-[a-z2-7]{16}@in\.legan\.app$/)
  const listed = (await (await call(s, '', a.headers)).json()) as { email: { senders: Array<Record<string, string>> } }
  assert.equal(listed.email.senders.find(x => x['address'] === 'work@example.com')?.['verifyAddress'], undefined)

  const bView = (await (await call(s, '', b.headers)).json()) as { email: { senders: Array<{ address: string }> } }
  assert.deepEqual(bView.email.senders.map(x => x.address), ['b@example.com'])
  const foreign = await call(s, '/email/senders/work%40example.com', b.headers, 'DELETE')
  assert.equal(foreign.status, 404)
  assert.equal(((await foreign.json()) as { error: { code: string } }).error.code, 'not_found')

  const bad = await call(s, '/email/senders', a.headers, 'POST', { address: 'two@a.com, three@b.com' })
  assert.equal(bad.status, 400)
  assert.equal((await call(s, '/email/senders', { ...a.headers, origin: 'https://evil.example' }, 'POST', { address: 'x@example.com' })).status, 403)
})

test('a Telegram link code from the browser links the chat, and unlinking answers 404 the second time', async t => {
  const s = await setup(t)
  const a = await signIn(s, 'a@example.com')
  const made = await call(s, '/telegram/link', a.headers, 'POST', {})
  assert.equal(made.status, 201)
  const { url } = (await made.json()) as { url: string; expiresAt: string }
  const code = new URL(url).searchParams.get('start')
  await postUpdate(s, privateMessage({ id: 42, username: 'an' }, { text: `/start ${code}` }))
  const state = (await (await call(s, '', a.headers)).json()) as { telegram: { linked: { username: string } | null } }
  assert.equal(state.telegram.linked?.username, 'an')
  assert.equal((await call(s, '/telegram/link', a.headers, 'DELETE')).status, 204)
  assert.equal((await call(s, '/telegram/link', a.headers, 'DELETE')).status, 404)
})

test('with no channel settings the browser sees both channels as not available', async t => {
  const s = await setup(t, { email: false, telegram: false })
  const a = await signIn(s, 'a@example.com')
  assert.deepEqual(await (await call(s, '', a.headers)).json(), { email: { available: false }, telegram: { available: false } })
  const add = await call(s, '/email/senders', a.headers, 'POST', { address: 'x@example.com' })
  assert.equal(add.status, 404)
  assert.equal(((await add.json()) as { error: { code: string } }).error.code, 'channel_unavailable')
  assert.equal((await call(s, '/telegram/link', a.headers, 'POST', {})).status, 404)
})
