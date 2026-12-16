import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { loadConfig, MailError, resendMail, Secret } from './index.ts'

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

test('attachments over 40 MB after base64 are refused before anything is sent', async t => {
  const { seen, url } = await listener(t, json(200, { id: 'x' }))
  const big = new Uint8Array(31 * 1024 * 1024)
  await assert.rejects(resendMail({ apiKey: new Secret('re_test_key'), from: 'a@legan.app', url }).send({ to: 'b@example.com', subject: 's', text: 't', attachments: [{ filename: 'big.bin', content: big }] }), /40 MB/)
  assert.equal(seen.length, 0)
})
