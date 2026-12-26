import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Tx } from '../../platform/index.ts'
import { TEST_SITE_ORIGIN, testApp } from '../../platform/testing/index.ts'
import { identity } from './index.ts'

const TO = 'an@example.com'
type Fault = 'saved' | 'not saved'

async function setup(t: TestContext) {
  const { app, platform } = await testApp([identity])
  t.after(() => platform.close())
  const post = async (path: string, body: object) =>
    (await app.request(`/api/auth/${path}`, { method: 'POST', headers: { origin: TEST_SITE_ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) })).status
  const ask = () => post('start', { email: TO })
  const codes = () => platform.mail.sent.map(({ text }) => /^(\d{6})$/m.exec(text)?.[1])
  const enter = (code: string | undefined) => post('verify', { email: TO, code })
  const states = async () => (await platform.db.query<{ state: string }>("select coalesce(closed_reason, 'open') as state from identity_sign_ins order by created_at, id")).rows.map(({ state }) => state)
  const faults = (planned: Fault[], before: () => Promise<unknown> = async () => {}) => {
    const { db } = platform
    const { tx } = db
    let seen = 0
    db.tx = (async (fn: (tx: Tx) => Promise<unknown>) => {
      const fault = seen++ > 0 ? planned.shift() : undefined
      if (!fault) return tx(fn)
      if (!planned.length) db.tx = tx
      await tx(async inner => {
        await fn(inner)
        if (fault === 'not saved') throw new Error('The connection was lost.')
      }).catch(() => {})
      await before()
      throw new Error('The answer was lost.')
    }) as typeof tx
  }
  return { platform, ask, codes, enter, states, faults }
}

for (const fault of ['saved', 'not saved'] as const) {
  test(`the code of a mail that was sent works when opening it is repeated, first time ${fault}`, async t => {
    const s = await setup(t)
    s.faults([fault])
    assert.equal(await s.ask(), 204)
    assert.deepEqual(await s.states(), ['open'])
    assert.equal(s.codes().length, 1)
    assert.equal(await s.enter(s.codes()[0]), 200)
  })
}

test('opening is repeated once only, and then the person is told', async t => {
  const s = await setup(t)
  s.faults(['not saved', 'not saved'])
  assert.equal(await s.ask(), 500)
  assert.deepEqual(await s.states(), ['unsent'])
  assert.equal(await s.enter(s.codes()[0]), 400)
  s.platform.clock.advance(60_000)
  assert.equal(await s.ask(), 204)
  assert.equal(await s.enter(s.codes()[1]), 200)
})

for (const fault of ['saved', 'not saved'] as const) {
  test(`a repeat never takes the place of a newer mail, first time ${fault}`, async t => {
    const s = await setup(t)
    s.faults([fault], async () => {
      s.platform.clock.advance(60_000)
      assert.equal(await s.ask(), 204)
    })
    assert.equal(await s.ask(), 204)
    assert.deepEqual(await s.states(), [fault === 'saved' ? 'replaced' : 'unsent', 'open'])
    const [older, newer] = s.codes()
    assert.notEqual(older, newer)
    assert.equal(await s.enter(older), 400)
    assert.equal(await s.enter(newer), 200)
  })
}

test('the log says why opening was repeated, and never names the address', async t => {
  const s = await setup(t)
  const { db } = s.platform
  const { tx } = db
  let seen = 0
  db.tx = (async (fn: (tx: Tx) => Promise<unknown>) => {
    if (++seen !== 2) return tx(fn)
    throw Object.assign(new Error(`Key (email)=(${TO}) is locked.`), { code: '55P03', detail: `Key (email)=(${TO})` })
  }) as typeof tx
  assert.equal(await s.ask(), 204)
  const [line] = s.platform.logs.filter(({ event }) => event === 'identity.open_repeated')
  assert.equal(line?.['reason'], '55P03')
  assert.equal(JSON.stringify(s.platform.logs).includes(TO), false)
})
