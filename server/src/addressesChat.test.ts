import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import { Secret } from './platform/index.ts'
import { eachForItsOwn, holdsNone, listening, secretsOf, settled, twoAccounts, way, type Person } from './testing/addresses.ts'
import { standInComputer } from './testing/standInComputer.ts'

type Entry = { id: string; at: string; seq: number | string; kind: string; text: string | null; content: Record<string, unknown> }

const MARKED = { fact: 'Heronsgate', chat: 'Kittiwake', issue: 'Marshwood', file: 'Saltmarsh', key: 'KIT' }
const OTHER = { fact: 'Plain fact', chat: 'Plain talk', issue: 'Plain task', file: 'Plain notes', key: 'PLN' }
const WORDS = Object.values(MARKED)
const EMAIL_SECRET = 'email-secret-0123456789-abcdefghijklmnop'
const TOKENS: Readonly<Record<string, string>> = { first: '7000123456:AAH-first_token-abcdefghijklmnopqrstu', second: '7000999999:AAH-second_token-abcdefghijklmnopqrst' }

const hooks = new Map<string, string>()
const telegram = createServer(async (req, res) => {
  const parts: Buffer[] = []
  for await (const part of req) parts.push(part as Buffer)
  const [, id = '', method = ''] = /^\/bot(\d+):[^/]+\/(\w+)/.exec(req.url ?? '') ?? []
  const body = Buffer.concat(parts).toString('utf8')
  if (method === 'setWebhook') hooks.set(id, String((JSON.parse(body) as { url: string }).url))
  if (method === 'deleteWebhook') hooks.delete(id)
  const results: Record<string, unknown> = { getMe: { id: Number(id), is_bot: true, first_name: 'Test', username: `Bot${id}` }, getWebhookInfo: { url: hooks.get(id) ?? '' } }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ ok: true, result: results[method] ?? true }))
})
telegram.listen(0, '127.0.0.1')
await once(telegram, 'listening')
after(() => {
  telegram.closeAllConnections()
  telegram.close()
})

const two = await twoAccounts({
  channels: {
    emailSecret: new Secret(EMAIL_SECRET), tokenKey: new Secret(new Uint8Array(Buffer.alloc(32, 9))), taskEmailFrom: 'Legan <task@in.legan.app>', telegramButtons: true,
    telegramApiUrl: `http://127.0.0.1:${(telegram.address() as AddressInfo).port}`,
  },
})
const { platform, fresh, first, second, send, bot, channels } = two

const settle = async () => {
  platform.clock.advance(2100)
  while (await channels.processNext()) {}
  await platform.outbox.drain()
}
const historyOf = async (who: Person) => (await who.ok<{ entries: Entry[] }>('GET', '/bot/history')).entries
const say = async (who: Person, text: string, more: object = {}) => {
  platform.clock.advance(1000)
  const [newest] = await historyOf(who)
  await who.ok('POST', '/channels/app/messages', { id: `message-${fresh()}`, text, seen: newest?.id ?? null, ...more })
  await settle()
}

async function mail(from: string, to: string, subject: string) {
  const domain = from.split('@')[1]
  const raw = [`From: <${from}>`, `To: ${to}`, `Subject: ${subject}`, `Message-ID: <${fresh()}@${domain}>`, `Authentication-Results: mx.cloudflare.net; dkim=pass header.d=${domain}; dmarc=pass header.from=${domain}`, 'Content-Type: text/plain', '', 'Hello.', ''].join('\r\n')
  const timestamp = String(Math.floor(platform.clock.now().getTime() / 1000))
  const size = Buffer.byteLength(raw)
  const signature = createHmac('sha256', EMAIL_SECRET).update(`v1\n${timestamp}\n${from}\n${to}\n${size}\n${createHash('sha256').update(raw).digest('hex')}`).digest('hex')
  const { status, text } = await send('POST', {
    path: '/channels/email/inbound', body: raw,
    headers: { 'content-type': 'message/rfc822', 'x-legan-envelope-from': from, 'x-legan-envelope-to': to, 'x-legan-raw-size': String(size), 'x-legan-timestamp': timestamp, 'x-legan-signature': `v1=${signature}` },
  })
  assert.ok(status < 300, text)
}

async function sample(who: Person, words: typeof MARKED) {
  const { name, ids, ok, all, put, at } = who
  await ok('POST', '/auth/workspace', { name: `${name} office`, slug: `${name}-office` })
  await put('teams', `${name}-team`, { id: `${name}-team`, name: `${name} team`, key: words.key })
  const computer = await standInComputer(two, who, `${name} desk`)
  await computer.connect()
  await ok('PUT', `/machines/${computer.machineId}/at-once`, { atOnce: 4 })
  const turn = async () => {
    platform.clock.advance(1500)
    const early = await computer.claim()
    await bot.look()
    const run = [...early, ...(await computer.claim())].find(({ mode }) => mode === 'chat')
    assert.ok(run, 'no answer was started')
    return run
  }
  const form = new FormData()
  form.set('file', new Blob([words.file], { type: 'text/plain' }), `${words.file}.txt`)
  ids['file'] = (await ok<{ id: string }>('POST', '/files', form)).id

  await say(who, `Remember: ${words.fact} is blue`)
  const { facts } = await ok<{ facts: Array<{ id: string }> }>('GET', '/bot/facts')
  ids['fact'] = facts[0]?.id ?? ''

  await say(who, words.issue, { id: `${name}-message` })
  ids['said'] = `${name}-message`
  const typed = (await historyOf(who)).find(({ text }) => text === words.issue)
  assert.ok(typed)
  ids['message'] = typed.id
  ids['place'] = `${Date.parse(typed.at)}-${typed.seq}`
  const thinks = await turn()
  const { status, text } = await send('POST', { path: (thinks.tools?.path ?? '').replace(/^\/api/, ''), headers: { 'content-type': 'application/json', authorization: `Bearer ${thinks.tools?.token}` }, body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'start_work', arguments: { messages: [at('message')] } } } })
  assert.match(text, /Noted\./, `${status} ${text}`)
  await computer.report(thinks, { type: 'started' }, { type: 'done', text: words.chat, files: [] })
  await settle()
  ids['undo'] = (await historyOf(who)).find(({ content }) => content['undo'])?.id ?? ''

  const work = await computer.next(({ mode }) => mode !== 'chat')
  await computer.report(work, { type: 'started' }, { type: 'done', text: words.chat, files: [] })
  await settle()
  await ok('POST', '/runs', { requestId: fresh(), sessionId: `${name}-session`, message: words.issue, agent: 'claude', model: 'haiku', machineId: computer.machineId })
  const fails = await computer.next()
  platform.clock.advance(1000)
  await computer.report(fails, { type: 'started' }, { type: 'failed', error: `${words.issue} stopped.` })
  platform.clock.advance(30_000)
  await bot.lookAtNotices()
  await settle()
  ids['notice'] = (await historyOf(who)).find(({ kind }) => kind === 'notice')?.id ?? ''
  const [issue] = await all('issues')
  assert.ok(issue)
  await mail(`stranger@${name}.example`, await channels.replyAddress(who.accountId, issue.id), `${words.issue} letter`)
  await settle()
  const { held } = await ok<{ held: Array<{ id: string }> }>('GET', '/channels/email/held')
  ids['held'] = held[0]?.id ?? ''
  ids['sender'] = `${name}@kestrel.example`
  ids['helper'] = `helper@${name}.example`
  await ok('POST', '/channels/email/senders', { address: at('helper') })
  await ok('POST', '/channels/telegram/bot', { token: TOKENS[name] })

  await say(who, words.file, { files: [at('file')] })
  for (const { id } of await all('issues')) ids[`task ${id}`] = id
  assert.ok(at(`task ${words.key}-1`))
  ids['withFile'] = (await historyOf(who)).find(entry => entry.text === words.file)?.id ?? ''
  await say(who, `${words.chat} question`)
  await turn()
  const { answering } = await ok<{ answering: { turn: string } | null }>('GET', '/bot/state')
  ids['turn'] = answering?.turn ?? ''
}

await bot.lookAtNotices()
await sample(first, MARKED)
await sample(second, OTHER)

const DAY = platform.clock.now().toISOString().slice(0, 10)
const writes = (more: object) => ({ path: '/channels/app/messages', body: { id: `message-${fresh()}`, text: 'Hello', ...more } })

const WAYS = [
  way('GET /api/subagents', () => ({ path: '/subagents' })),
  way('GET /api/bot/state', () => ({ path: '/bot/state' })),
  way('GET /api/bot/history', () => ({ path: '/bot/history' })),
  way('GET /api/bot/history', at => ({ path: `/bot/history?around=${at('message')}` })),
  way('GET /api/bot/history', at => ({ path: `/bot/history?after=${at('place')}` })),
  way('GET /api/bot/history', at => ({ path: `/bot/history?before=${at('place')}` })),
  ...(['', '/text'] as const).flatMap(part => [
    way(`GET /api/bot/entries/:entry/files/:id${part}`, at => ({ path: `/bot/entries/${at('withFile')}/files/${at('file')}${part}` })),
    way(`GET /api/bot/entries/:entry/files/:id${part}`, (at, own) => ({ path: `/bot/entries/${own('withFile')}/files/${at('file')}${part}` })),
    way(`GET /api/bot/entries/:entry/files/:id${part}`, (at, own) => ({ path: `/bot/entries/${at('withFile')}/files/${own('file')}${part}` })),
  ]),
  way('GET /api/bot/days/:day', () => ({ path: `/bot/days/${DAY}?zone=UTC` })),
  way('POST /api/bot/search', () => ({ path: '/bot/search', body: { words: 'plain' } })),
  ...WORDS.map(word => way('POST /api/bot/search', () => ({ path: '/bot/search', body: { words: word } }))),
  way('GET /api/bot/export', () => ({ path: '/bot/export' })),
  way('GET /api/bot/facts', () => ({ path: '/bot/facts' })),
  way('GET /api/bot/notices', () => ({ path: '/bot/notices' })),
  way('GET /api/channels', () => ({ path: '/channels' })),
  way('GET /api/channels/email/held', () => ({ path: '/channels/email/held' })),
  way('GET /api/channels/telegram/bot/points', () => ({ path: '/channels/telegram/bot/points' })),
  way('PATCH /api/bot/notices', () => ({ path: '/bot/notices', body: { zone: 'UTC' } })),
  way('POST /api/bot/facts/:id/correct', at => ({ path: `/bot/facts/${at('fact')}/correct`, body: { id: `message-${fresh()}`, text: 'It is green.' } })),
  way('POST /api/bot/turns/:id/stop', at => ({ path: `/bot/turns/${at('turn')}/stop` })),
  way('POST /api/bot/entries/:id/undo', at => ({ path: `/bot/entries/${at('undo')}/undo`, body: {} })),
  way('POST /api/bot/notices/:entryId/less', at => ({ path: `/bot/notices/${at('notice')}/less` })),
  way('POST /api/bot/notices/:entryId/again', at => ({ path: `/bot/notices/${at('notice')}/again` })),
  way('POST /api/channels/app/messages', at => writes({ files: [at('file')] })),
  way('POST /api/channels/app/messages', at => writes({ seen: at('message') })),
  way('POST /api/channels/app/messages', at => writes({ answer: { to: at('message'), is: 'yes' } })),
  way('POST /api/channels/app/messages', at => writes({ id: at('said') })),
  way('POST /api/channels/email/senders', at => ({ path: '/channels/email/senders', body: { address: at('sender') } })),
  way('POST /api/channels/email/held/:id/allow', at => ({ path: `/channels/email/held/${at('held')}/allow` })),
  way('DELETE /api/channels/email/senders/:address', at => ({ path: `/channels/email/senders/${encodeURIComponent(at('helper'))}` })),
  way('POST /api/channels/telegram/bot', (_at, own) => ({ path: '/channels/telegram/bot', body: { token: TOKENS[own('sender').split('@')[0] ?? ''] } })),
  way('DELETE /api/channels/telegram/bot', () => ({ path: '/channels/telegram/bot' })),
  way('PUT /api/bot/facts/pause', () => ({ path: '/bot/facts/pause', body: { on: true } })),
  way('DELETE /api/bot/facts/:id', at => ({ path: `/bot/facts/${at('fact')}` })),
  way('DELETE /api/bot/entries/:id', at => ({ path: `/bot/entries/${at('message')}` })),
  way('DELETE /api/bot/days/:day', () => ({ path: `/bot/days/${DAY}?zone=UTC` })),
  way('DELETE /api/bot/entries', () => ({ path: '/bot/entries' })),
]

test('a Telegram bot is one account’s, and another account is told only that it is taken', async () => {
  const { status, text } = await send('POST', { path: '/channels/telegram/bot', headers: second.headers, body: { token: TOKENS['first'] } })
  assert.equal(status, 409)
  assert.deepEqual(JSON.parse(text), { error: { code: 'bot_taken', message: 'This bot is connected to another Legan account. Disconnect it there, or create a new bot with BotFather.' } })
  holdsNone(text, secretsOf(first, WORDS), 'POST /channels/telegram/bot')
})

test('a correction is the account’s own', async () => {
  await say(first, `${MARKED.chat} aside`, { id: 'other-message' })
  const before = await historyOf(first)
  const said: string[] = []
  for (const id of ['other-message', 'nobody-message']) {
    await say(second, 'Remember: the door is open')
    const { facts } = await second.ok<{ facts: Array<{ id: string; text: string }> }>('GET', '/bot/facts')
    const fact = facts.find(({ text }) => text.includes('the door is open'))
    assert.ok(fact)
    const { status, text } = await second.ask('POST', { path: `/bot/facts/${fact.id}/correct`, body: { id, text: 'The door is shut.' } })
    assert.equal(status, 201, text)
    said.push(settled(text.replaceAll(id, '<asked>')).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<time>'))
  }
  assert.equal(said[0], said[1])
  holdsNone(said.join(), secretsOf(first, WORDS), 'POST /bot/facts/:id/correct')
  assert.deepEqual(await historyOf(first), before)
})

test('the stream of messages brings each account its own messages', async () => {
  const said = await listening(two, second, '/bot/stream', async () => {
    await say(first, `${MARKED.chat} once more`)
    await say(second, 'Plain once more')
  }, 'Plain once more')
  holdsNone(said, secretsOf(first, WORDS), 'GET /bot/stream')
})

test('each chat address answers for its own account', () => eachForItsOwn(two, 'chat', WAYS, { words: WORDS, heard: ['GET /api/bot/stream'] }))
