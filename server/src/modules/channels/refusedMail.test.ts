import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import { configuredMail, Secret } from '../../platform/index.ts'
import { history, settleAll } from './testing/chatting.ts'
import { fixture, runner, sendEmail, setup, signIn, type Setup } from './testing/support.ts'
import { atWork } from './testing/working.ts'

type Answer = { status: number; name?: string; message?: string }

async function mailService(t: TestContext, s: Setup) {
  const tried: Array<{ key: string; to: string }> = []
  const service = { tried, answer: (): Answer => ({ status: 200 }) }
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += String(chunk)
    tried.push({ key: String(req.headers['idempotency-key']), to: String((JSON.parse(raw) as { to: string[] }).to[0]) })
    const { status, ...body } = service.answer()
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(status === 200 ? { id: 'mail-1' } : { statusCode: status, ...body }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const { send } = configuredMail({ ...s.platform.config, resendApiKey: new Secret('re_test_key'), mailFrom: 'Legan <hello@legan.test>' }, `http://127.0.0.1:${(server.address() as AddressInfo).port}/emails`)
  s.platform.mail.send = send
  const hours = async (n: number) => {
    for (let i = 0; i < n * 6; i++) {
      s.platform.clock.advance(10 * 60_000 + 1)
      await s.platform.outbox.drain()
    }
  }
  return { service, hours }
}

const NEVER: Answer = { status: 422, name: 'validation_error', message: 'Invalid `to` field. An address like an@khachhang.vn is needed.' }
const TAKEN: Answer = { status: 200 }

async function byMail(t: TestContext) {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, fixture('1-new-request.eml'))
  await settleAll(s)
  const [work] = await computer.claim()
  assert.ok(work)
  const { service, hours } = await mailService(t, s)
  const ends = async () => {
    await computer.finish(work, 'The rent is nine.')
    await s.platform.outbox.drain()
  }
  const held = async () => (await history(s, headers)).filter(one => one.author === 'legan').at(-1)?.heldBack
  const told = async () => (await s.records.list(accountId, 'activity')).flatMap(({ data }) => ((data as { delivery?: { what: string } } | null)?.delivery?.what === 'result' ? [(data as { text: string }).text] : []))
  return { s, accountId, headers, service, hours, ends, held, told }
}

const refusals = (s: Setup) => s.platform.logs.filter(line => line['event'] === 'channels.email_send_refused')

test('a result mail that can never be taken is tried once, and the person sees that it was not sent', async t => {
  const { s, service, hours, ends, held, told } = await byMail(t)
  service.answer = () => NEVER
  await ends()
  await hours(24)
  assert.equal(service.tried.length, 1)
  assert.equal(await held(), 'refused')
  assert.deepEqual(await told(), ['Could not send the result by email because Email refused it.'])
  const [line] = refusals(s)
  assert.deepEqual([line?.['status'], line?.['reason']], [422, 'validation_error'])
  assert.doesNotMatch(JSON.stringify(refusals(s)), /khachhang|rent|Invalid/i)
})

for (const [what, answer] of [
  ['a limit', { status: 429, name: 'daily_quota_exceeded', message: 'Daily quota.' }],
  ['a wrong key', { status: 401, name: 'validation_error', message: 'API key is invalid' }],
  ['a sender that is not set up', { status: 403, name: 'validation_error', message: 'The domain is not verified.' }],
  ['a request in progress', { status: 409, name: 'concurrent_idempotent_requests', message: 'In progress.' }],
  ['a fault', { status: 500, name: 'application_error', message: 'Unexpected.' }],
  ['an answer Legan does not know', { status: 422, name: 'something_new', message: 'New.' }],
] as const) test(`a mail is tried again after ${what}, and only until it is taken`, async t => {
  const { s, service, hours, ends, held, told } = await byMail(t)
  service.answer = () => answer
  await ends()
  await hours(1)
  const before = service.tried.length
  assert.ok(before > 3, String(before))
  service.answer = () => TAKEN
  await hours(24)
  assert.equal(service.tried.length, before + 1)
  assert.equal(new Set(service.tried.map(one => one.key)).size, 1)
  assert.deepEqual([await held(), await told(), refusals(s)], [null, ['Sent the result by email.'], []])
})

test('a mail that may have arrived before it was refused is not called unsent', async t => {
  for (const answers of [[{ status: 500, name: 'application_error', message: 'Unexpected.' }, NEVER], [{ status: 409, name: 'invalid_idempotent_request', message: 'The request body was modified.' }]]) {
    const { service, hours, ends, held, told } = await byMail(t)
    const next = [...answers]
    service.answer = () => next.shift() ?? TAKEN
    await ends()
    await hours(24)
    assert.equal(service.tried.length, answers.length)
    assert.equal(await held(), 'lost_contact')
    assert.deepEqual(await told(), ['Legan lost contact with Email while sending the result, so it may not have arrived.'])
  }
})

test('a notice by mail that can never be taken is tried once and shows as not sent', async t => {
  const { s, patch, begins, claimed, computer, drain, notices } = await atWork(t, { telegram: false })
  assert.equal((await patch({ destination: 'email' })).status, 200)
  const { service, hours } = await mailService(t, s)
  service.answer = () => NEVER
  await begins()
  await computer.fail(await claimed(), 'The disk is full.')
  await drain()
  await hours(24)
  assert.equal(service.tried.length, 1)
  assert.deepEqual((await notices()).map(one => [one.channel, one.heldBack]), [['email', 'refused']])
})

test('an answer to a mail that can never be taken is tried once and shows as not sent', async t => {
  const { s, service, hours, held } = await byMail(t)
  service.answer = () => NEVER
  await sendEmail(s, fixture('1-new-request.eml').replace(/^Message-ID: .*$/im, 'Message-ID: <thanks@mail.khachhang.vn>'), { to: 'task+n@in.legan.app' })
  await settleAll(s)
  await hours(24)
  assert.equal(service.tried.length, 1)
  assert.equal(await held(), 'refused')
})

test('the answer to an address Legan does not know is tried once when it can never be taken', async t => {
  const { s, service, hours } = await byMail(t)
  service.answer = () => NEVER
  await sendEmail(s, fixture('1-new-request.eml').replace('<CAF1a2b3c4d5@', '<x@').replace('<an@khachhang.vn>', '<stranger@khachhang.vn>'))
  await hours(24)
  assert.deepEqual(service.tried.map(one => one.to), ['stranger@khachhang.vn'])
  assert.deepEqual([refusals(s).length, s.platform.logs.some(line => line['event'] === 'channels.stranger_replied')], [1, false])
  assert.doesNotMatch(JSON.stringify(refusals(s)), /khachhang/)
})

test('a sign-in code is mailed once for each time it is asked for, taken or refused', async t => {
  const { s, service, hours } = await byMail(t)
  const asks = async () => (await s.app.request('/api/auth/start', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://legan.test' }, body: JSON.stringify({ email: 'mai@khachhang.vn' }) })).status
  service.answer = () => NEVER
  assert.equal(await asks(), 503)
  await hours(24)
  assert.equal(service.tried.length, 1)
  service.answer = () => TAKEN
  assert.equal(await asks(), 204)
  await hours(24)
  assert.equal(service.tried.length, 2)
})
