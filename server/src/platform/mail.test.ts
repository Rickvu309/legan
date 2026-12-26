import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { configuredMail, loadConfig, MailError, MAX_MAIL_ATTACHMENT_BYTES, Secret, unconfiguredMail } from './index.ts'
import { resendMail } from './mail.ts'

type Seen = { method: string; path: string; headers: IncomingHttpHeaders; body: Record<string, unknown> }

async function listener(t: test.TestContext, answer: (res: ServerResponse) => void) {
  const seen: Seen[] = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += String(chunk)
    seen.push({ method: req.method ?? '', path: req.url ?? '', headers: req.headers, body: JSON.parse(raw) as Record<string, unknown> })
    answer(res)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return { seen, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/emails` }
}

const json = (status: number, body: unknown) => (res: ServerResponse) => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

const message = { to: 'ada@example.com', subject: 'Sign in to Legan', text: 'plain', html: '<p>html</p>', replyTo: 'help@legan.app', idempotencyKey: 'signin_01' }

test('resendMail posts the message to Resend with the key and an idempotency key', async t => {
  const { seen, url } = await listener(t, json(200, { id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' }))
  const mail = resendMail({ apiKey: new Secret('re_test_key'), from: 'Legan <hello@legan.app>', url })
  await mail.send(message)
  assert.equal(seen.length, 1)
  const [request] = seen
  assert.equal(request?.method, 'POST')
  assert.equal(request?.path, '/emails')
  assert.equal(request?.headers.authorization, 'Bearer re_test_key')
  assert.equal(request?.headers['content-type'], 'application/json')
  assert.equal(request?.headers['idempotency-key'], 'signin_01')
  assert.deepEqual(request?.body, { from: 'Legan <hello@legan.app>', to: ['ada@example.com'], subject: 'Sign in to Legan', text: 'plain', html: '<p>html</p>', reply_to: 'help@legan.app' })
})

test('resendMail sends no idempotency key or optional fields it was not given', async t => {
  const { seen, url } = await listener(t, json(200, { id: 'x' }))
  await resendMail({ apiKey: new Secret('re_test_key'), from: 'hello@legan.app', url }).send({ to: 'b@example.com', subject: 's', text: 't' })
  assert.equal(seen[0]?.headers['idempotency-key'], undefined)
  assert.deepEqual(seen[0]?.body, { from: 'hello@legan.app', to: ['b@example.com'], subject: 's', text: 't' })
})

test('a refusal from Resend throws with its status and error name, and without the key', async t => {
  const { url } = await listener(t, json(403, { statusCode: 403, name: 'validation_error', message: 'The legan.app domain is not verified.' }))
  const mail = resendMail({ apiKey: new Secret('re_test_key'), from: 'hello@legan.app', url })
  await assert.rejects(mail.send(message), (error: unknown) => {
    assert.ok(error instanceof MailError)
    assert.equal(error.status, 403)
    assert.equal(error.reason, 'validation_error')
    assert.ok(!error.message.includes('re_test_key'))
    return true
  })
})

test('a Resend that does not answer in time fails the send', async t => {
  const { url } = await listener(t, () => {})
  const mail = resendMail({ apiKey: new Secret('re_test_key'), from: 'hello@legan.app', url, timeoutMs: 200 })
  await assert.rejects(mail.send(message), (error: unknown) => error instanceof MailError && error.status === null && /200 ms/.test(error.message))
})

const definite = async (send: Promise<void>) => send.then(() => null, (error: unknown) => error instanceof MailError && error.definite)

test('only an answer that says the mail was not taken is a definite refusal', async t => {
  for (const [status, expected] of [[400, true], [403, true], [408, false], [409, false], [422, true], [429, true], [500, false], [503, false]] as const) {
    const { url } = await listener(t, json(status, { name: 'x' }))
    assert.equal(await definite(resendMail({ apiKey: new Secret('re_test_key'), from: 'hello@legan.app', url }).send(message)), expected, String(status))
  }
  const unreachable = resendMail({ apiKey: new Secret('re_test_key'), from: 'hello@legan.app', url: 'http://127.0.0.1:9/emails' })
  assert.equal(await definite(unreachable.send(message)), false)
  assert.equal(await definite(unreachable.send({ ...message, attachments: [{ filename: 'x', content: new Uint8Array(MAX_MAIL_ATTACHMENT_BYTES) }] })), true)
})

test('only a named refusal of this one mail is lasting', async t => {
  for (const [status, name, why, expected] of [
    [400, 'validation_error', 'Invalid `to` field. The email address needs to follow the `email@example.com` or `Name <email@example.com>` format.', true],
    [422, 'validation_error', 'Invalid `to` field. The email address needs to follow the `email@example.com` or `Name <email@example.com>` format.', true],
    [422, 'validation_error', 'Invalid "subject" field.', true],
    [422, 'missing_required_field', 'Missing `html` or `text` field.', true],
    [422, 'missing_required_field', 'The request body is missing one or more required fields.', false],
    [422, 'missing_required_field', 'Missing `from` field.', false],
    [422, 'invalid_attachment', 'Attachment must have either a `content` or `path`.', true],
    [409, 'invalid_idempotent_request', 'This idempotency key has been used, but the request body was modified.', true],
    [422, 'invalid_attachment', undefined, true],
    [400, 'validation_error', 'API key is invalid', false],
    [422, 'validation_error', 'Invalid `from` field. The email address needs to follow the `email@example.com` or `Name <email@example.com>` format.', false],
    [422, 'validation_error', 'Invalid `reply_to` field. The email address needs to follow the `email@example.com` or `Name <email@example.com>` format.', false],
    [422, 'validation_error', 'Invalid `headers` field.', false],
    [400, 'validation_error', 'An error was found with one or more fields in the request.', false],
    [400, 'validation_error', 'Change the text or the address to send to.', false],
    [422, 'validation_error', 'Invalid `to\' field.', false],
    [400, 'validation_error', undefined, false],
    [401, 'validation_error', 'API key is invalid', false],
    [401, 'missing_api_key', 'Missing API Key', false],
    [403, 'validation_error', 'The legan.app domain is not verified.', false],
    [403, 'suspended_api_key', 'This API key is suspended', false],
    [408, 'timeout', 'Too slow.', false],
    [409, 'concurrent_idempotent_requests', 'In progress.', false],
    [422, 'something_new', 'New.', false],
    [422, 'constructor', 'New.', false],
    [429, 'daily_quota_exceeded', 'Daily quota.', false],
    [429, 'rate_limit_exceeded', 'Too many requests.', false],
    [500, 'application_error', 'Unexpected.', false],
    [503, 'validation_error', 'Unavailable.', false],
    [500, 'validation_error', 'Invalid `to` field.', false],
    [403, 'validation_error', 'Invalid `to` field.', false],
  ] as const) {
    const { url } = await listener(t, json(status, { name, message: why }))
    await assert.rejects(resendMail({ apiKey: new Secret('re_test_key'), from: 'hello@legan.app', url }).send(signIn), (error: unknown) => error instanceof MailError && error.lasting === expected && !error.message.includes(why ?? '-'), `${status} ${name} ${why}`)
  }
  const nobody = resendMail({ apiKey: new Secret('re_test_key'), from: 'hello@legan.app', url: 'http://127.0.0.1:9/emails' })
  await assert.rejects(nobody.send(message), (error: unknown) => error instanceof MailError && !error.lasting)
  await assert.rejects(nobody.send({ ...message, attachments: [{ filename: 'x', content: new Uint8Array(MAX_MAIL_ATTACHMENT_BYTES) }] }), (error: unknown) => error instanceof MailError && error.lasting)
})

test('an unreachable Resend fails the send', async () => {
  const mail = resendMail({ apiKey: new Secret('re_test_key'), from: 'hello@legan.app', url: 'http://127.0.0.1:9/emails' })
  await assert.rejects(mail.send(message), (error: unknown) => error instanceof MailError && error.status === null)
})

test('config takes RESEND_API_KEY and MAIL_FROM together or not at all', () => {
  const base = { DATABASE_URL: 'postgres://x', SITE_ORIGIN: 'https://legan.app' }
  const none = loadConfig(base)
  assert.equal(none.resendApiKey, null)
  assert.equal(none.mailFrom, null)
  const both = loadConfig({ ...base, RESEND_API_KEY: 're_live', MAIL_FROM: 'Legan <hello@legan.app>' })
  assert.equal(both.resendApiKey?.reveal(), 're_live')
  assert.equal(String(both.resendApiKey), '[secret]')
  assert.equal(both.mailFrom, 'Legan <hello@legan.app>')
  assert.throws(() => loadConfig({ ...base, RESEND_API_KEY: 're_live' }), /MAIL_FROM/)
  assert.throws(() => loadConfig({ ...base, MAIL_FROM: 'hello@legan.app' }), /MAIL_FROM/)
})

test('resendMail sends a per-message sender, reply headers and base64 attachments', async t => {
  const { seen, url } = await listener(t, json(200, { id: 'x' }))
  await resendMail({ apiKey: new Secret('re_test_key'), from: 'Legan <sign-in@legan.app>', url }).send({
    to: 'an@example.com',
    from: 'Legan <task@in.legan.app>',
    subject: 'Re: Báo cáo',
    text: 't',
    replyTo: 'task+w-abcdefghijklmnop@in.legan.app',
    headers: { 'In-Reply-To': '<a@x>', References: '<root@x> <a@x>', 'Message-ID': '<legan.1@in.legan.app>' },
    attachments: [{ filename: 'Báo cáo.docx', content: new Uint8Array([1, 2, 3]), contentType: 'application/octet-stream' }, { filename: 'a.txt', content: new TextEncoder().encode('hi') }],
    idempotencyKey: 'channels:run_1:result',
  })
  assert.equal(seen[0]?.headers['idempotency-key'], 'channels:run_1:result')
  assert.deepEqual(seen[0]?.body, {
    from: 'Legan <task@in.legan.app>',
    to: ['an@example.com'],
    subject: 'Re: Báo cáo',
    text: 't',
    reply_to: 'task+w-abcdefghijklmnop@in.legan.app',
    headers: { 'In-Reply-To': '<a@x>', References: '<root@x> <a@x>', 'Message-ID': '<legan.1@in.legan.app>' },
    attachments: [{ filename: 'Báo cáo.docx', content: 'AQID', content_type: 'application/octet-stream' }, { filename: 'a.txt', content: 'aGk=' }],
  })
})

test('resendMail preserves the content ID of an image embedded in the HTML', async t => {
  const { seen, url } = await listener(t, json(200, { id: 'x' }))
  const html = '<img src="cid:envelope" alt="">'
  const attachments = [{ filename: 'letter.png', content: new Uint8Array([1, 2, 3]), contentType: 'image/png', contentId: 'envelope' }]
  await resendMail({ apiKey: new Secret('re_test_key'), from: 'hello@legan.app', url }).send({ ...message, html, attachments })
  assert.equal(seen[0]?.body['html'], html)
  assert.deepEqual(seen[0]?.body['attachments'], [{ filename: 'letter.png', content: 'AQID', content_type: 'image/png', content_id: 'envelope' }])
})

test('attachments over 40 MB after base64 are refused before anything is sent', async t => {
  const { seen, url } = await listener(t, json(200, { id: 'x' }))
  const big = new Uint8Array(31 * 1024 * 1024)
  await assert.rejects(resendMail({ apiKey: new Secret('re_test_key'), from: 'a@legan.app', url }).send({ to: 'b@example.com', subject: 's', text: 't', attachments: [{ filename: 'big.bin', content: big }] }), /40 MB/)
  assert.equal(seen.length, 0)
})

const live = { DATABASE_URL: 'postgres://x', SITE_ORIGIN: 'https://legan.app', RESEND_API_KEY: 're_sign_in', MAIL_FROM: 'Legan <sign-in@legan.app>', TASK_EMAIL_FROM: 'Legan <task@in.legan.app>' }
const reply = { to: 'an@example.com', from: 'Legan <task@in.legan.app>', subject: 'Re: Báo cáo', text: 't', idempotencyKey: 'channels:reply:run_1' }
const signIn = { to: 'ada@example.com', subject: 'Sign in to Legan', text: 'code', idempotencyKey: 'signin_01' }

test('with TASK_RESEND_API_KEY set, replies to task email use it and sign-in mail keeps RESEND_API_KEY', async t => {
  const { seen, url } = await listener(t, json(200, { id: 'x' }))
  const mail = configuredMail(loadConfig({ ...live, TASK_RESEND_API_KEY: 're_task' }), url)
  await mail.send(signIn)
  await mail.send(reply)
  await mail.send({ ...signIn, from: 'Legan <sign-in@legan.app>' })
  assert.deepEqual(
    seen.map(r => [r.body['from'], r.headers.authorization]),
    [
      ['Legan <sign-in@legan.app>', 'Bearer re_sign_in'],
      ['Legan <task@in.legan.app>', 'Bearer re_task'],
      ['Legan <sign-in@legan.app>', 'Bearer re_sign_in'],
    ],
  )
})

test('without TASK_RESEND_API_KEY, replies to task email fall back to RESEND_API_KEY', async t => {
  const { seen, url } = await listener(t, json(200, { id: 'x' }))
  const mail = configuredMail(loadConfig(live), url)
  await mail.send(reply)
  await mail.send(signIn)
  assert.deepEqual(seen.map(r => r.headers.authorization), ['Bearer re_sign_in', 'Bearer re_sign_in'])
})

test('a refusal under the task key names neither key', async t => {
  const { url } = await listener(t, json(403, { statusCode: 403, name: 'validation_error', message: 'The in.legan.app domain is not verified.' }))
  const mail = configuredMail(loadConfig({ ...live, TASK_RESEND_API_KEY: 're_task' }), url)
  await assert.rejects(mail.send(reply), (error: unknown) => {
    assert.ok(error instanceof MailError)
    assert.equal(error.status, 403)
    assert.ok(!/re_task|re_sign_in/.test(`${error.message} ${error.stack}`))
    return true
  })
})

test('config refuses TASK_RESEND_API_KEY without TASK_EMAIL_FROM and keeps it secret', () => {
  const { TASK_EMAIL_FROM: _, ...withoutTaskFrom } = live
  assert.throws(
    () => loadConfig({ ...withoutTaskFrom, TASK_RESEND_API_KEY: 're_task' }),
    (error: unknown) => error instanceof Error && /TASK_RESEND_API_KEY: needs TASK_EMAIL_FROM/.test(error.message) && !error.message.includes('re_task'),
  )
  const config = loadConfig({ ...live, TASK_RESEND_API_KEY: 're_task' })
  assert.equal(config.taskResendApiKey?.reveal(), 're_task')
  assert.equal(String(config.taskResendApiKey), '[secret]')
  assert.ok(!JSON.stringify(config).includes('re_task'))
  assert.equal(loadConfig(live).taskResendApiKey, null)
  assert.equal(configuredMail(loadConfig({ DATABASE_URL: 'postgres://x', SITE_ORIGIN: 'https://legan.app' })), unconfiguredMail)
})
