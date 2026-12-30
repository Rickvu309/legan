import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testApp } from '../../platform/testing/index.ts'
import { identity } from './index.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

async function setup(t: test.TestContext) {
  const { app, platform } = await testApp([identity])
  t.after(() => platform.close())
  const post = (path: string, body: unknown, ip = '') => app.request(`/api/auth/${path}`, {
    method: 'POST',
    headers: { origin: platform.config.siteOrigin, 'content-type': 'application/json', 'x-legan-client-ip': ip },
    body: JSON.stringify(body),
  })
  const start = (email: string, ip?: string) => post('start', { email }, ip)
  return { platform, start, post }
}

test('ten unused codes in a day give an address one code an hour until sign-in by code or link', async t => {
  const { platform, start, post } = await setup(t)
  for (const method of ['code', 'link']) {
    const email = `${method}@example.com`
    for (let i = 0; i < 10; i++) {
      if (i) platform.clock.advance(i === 5 ? HOUR : MINUTE)
      assert.equal((await start(email)).status, 204)
    }
    const wait = await start(email)
    assert.equal(wait.status, 429)
    assert.equal(platform.logs.findLast(line => line['event'] === 'identity.sign_in_limited')?.['limit'], 'email')
    assert.equal(wait.headers.get('retry-after'), '3600')
    assert.equal((await start(`other-${email}`)).status, 204)
    platform.clock.advance(HOUR)
    const pair = await Promise.all([start(email), start(email)])
    assert.deepEqual(pair.map(response => response.status).toSorted(), [204, 429])
    platform.clock.advance(MINUTE)
    assert.equal((await start(email)).headers.get('retry-after'), '3540')
    const text = platform.mail.sent.at(-1)?.text ?? ''
    const code = /^(\d{6})$/m.exec(text)?.[1]
    const token = /#token=(\S+)/.exec(text)?.[1]
    assert.equal((await post('verify', method === 'code' ? { email, code } : { token })).status, 200)
    assert.equal((await start(email)).status, 204)
    platform.clock.advance(MINUTE)
    assert.equal((await start(email)).status, 204)
  }
})

test('only sent codes in the last 24 hours count toward the ten', async t => {
  const { platform, start } = await setup(t)
  const email = 'day@example.com'
  const send = platform.mail.send
  platform.mail.send = async () => { throw new Error('offline') }
  assert.equal((await start(email)).status, 503)
  platform.mail.send = send
  for (let i = 0; i < 10; i++) {
    platform.clock.advance(i === 4 || i === 8 ? HOUR : MINUTE)
    assert.equal((await start(email)).status, 204)
  }
  platform.clock.advance(MINUTE)
  assert.equal((await start(email)).headers.get('retry-after'), '3540')
  platform.clock.advance(24 * HOUR)
  assert.equal((await start(email)).status, 204)
  platform.clock.advance(MINUTE)
  assert.equal((await start(email)).status, 204)
})

test('one IPv6 prefix or one IPv4 address in either notation shares a minute limit', async t => {
  const { start, platform } = await setup(t)
  for (const [first, same, other] of [
    ['2001:db8:0:1::1', '2001:0DB8:0000:0001:abcd::2', '2001:db8:0:2::1'],
    ['192.0.2.1', '::ffff:192.0.2.1', '::ffff:c000:202'],
    ['unreadable', 'unreadable', 'other'],
  ] as const) {
    for (let i = 0; i < 10; i++) assert.equal((await start(`p${i}-${first.length}@example.com`, first)).status, 204)
    const email = `next${first.length}@example.com`
    assert.equal((await start(email, same)).status, 429)
    assert.equal(platform.logs.findLast(line => line['event'] === 'identity.sign_in_limited')?.['limit'], 'network')
    assert.equal((await start(email, other)).status, 204)
  }
})

test('at 50 sign-in mails in 24 hours the daily warning carries only the count', async t => {
  const { platform, start } = await setup(t)
  const warnings = () => platform.logs.filter(line => line['event'] === 'identity.sign_in_volume')
  const seed = async (offset: number) => platform.db.query(
    `insert into identity_sign_ins (id, email, code_hash, token_hash, created_at, expires_at)
     select i::text, 'volume@example.com', 'code', i::text::bytea, $1, $1 from generate_series(1 + $2::int, 48 + $2::int) i`,
    [platform.clock.now(), offset],
  )
  await seed(0)
  assert.equal((await start('first@example.com')).status, 204)
  assert.deepEqual(warnings(), [])
  assert.equal((await start('second@example.com')).status, 204)
  assert.equal((await start('third@example.com')).status, 204)
  assert.deepEqual(warnings().map(line => line['count']), [50])
  assert.deepEqual(Object.keys(warnings()[0] ?? {}).toSorted(), ['count', 'event', 'level', 'time'])
  platform.clock.advance(23 * HOUR)
  assert.equal((await start('fourth@example.com')).status, 204)
  assert.equal(warnings().length, 1)
  platform.clock.advance(HOUR)
  assert.equal((await start('fifth@example.com')).status, 204)
  assert.equal(warnings().length, 1)
  await seed(48)
  assert.equal((await start('sixth@example.com')).status, 204)
  assert.deepEqual(warnings().map(line => line['count']), [50, 51])
})
