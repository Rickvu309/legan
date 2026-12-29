import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { VersionCheck } from '../../../../shared/index.ts'
import { HttpError, type AccountId } from '../../platform/index.ts'
import type { RunSpec } from '../machines/index.ts'
import type { RunView } from '../runs/index.ts'
import { checkList } from './checkList.ts'
import { DOCUMENT_WAIT_ATTEMPTS } from './reply.ts'
import { TELEGRAM_TEXT_LIMIT } from './text.ts'
import { fixture, linkBot, neverSaves, postUpdate, privateMessage, runner, sendEmail, setup, signIn, type Runner, type Setup, type TelegramUser } from './testing/support.ts'

const an: TelegramUser = { id: 7000000001, username: 'an_vn' }
const check = (says: string, more: Partial<VersionCheck> = {}): VersionCheck => ({ says, where: '', source: 'Mai, 12 Jan', quote: '', ...more })
const POINT = check('Confirm the 6 March handover.', { where: 'Next steps', quote: 'We can deliver by 6 March.' })
const LISTED = 'Check before sending:\n- Confirm the 6 March handover.\n  Next steps: Mai, 12 Jan'
const TEMPLATE = {
  name: 'Client proposal', guidelines: [], fields: [{ id: 'client', label: 'Client name' }],
  blocks: [{ type: 'p', id: 'b', text: 'Invoices are due in 30 days.' }],
}
const LETTER = { name: 'Công văn', guidelines: [], fields: [{ id: 'recipient', label: 'To' }], blocks: [{ type: 'p', id: 'b', text: 'Trân trọng cảm ơn./.' }] }
const TOOLS = [
  { tool: { id: 'client-memo' }, file: 'Lease.docx' },
  { tool: { id: 'one-page-brief' }, file: 'Lease.docx' },
  { tool: { id: 'proposal', template: 'dt-offer' }, file: 'Lease.docx' },
  { tool: { id: 'board-deck' }, file: 'Lease.pptx' },
  { tool: { id: 'cong-van' }, file: 'Lease.docx' },
  { tool: { id: 'meeting-record' }, file: 'Lease.docx' },
] as const

const drain = (s: Setup) => s.platform.outbox.drain()
const mails = (s: Setup) => s.platform.mail.sent
const chat = (s: Setup) => s.telegramCalls.filter(c => c.method === 'sendMessage').map(c => String(c.body['text']))
const sentFiles = (s: Setup) => s.telegramCalls.filter(c => c.method === 'sendDocument').map(c => /filename="([^"]+)"/.exec(c.raw.toString('utf8'))?.[1])

async function work(s: Setup) {
  while (await s.handle.processNext()) {}
  await drain(s)
}

async function say(s: Setup, accountId: AccountId, channel: 'email' | 'telegram', text: string) {
  if (channel === 'telegram') return postUpdate(s, privateMessage(an, { text }))
  const to = await s.handle.replyAddress(accountId, 'ISS-1')
  return sendEmail(s, `Authentication-Results: mx.cloudflare.net; dkim=pass header.d=khachhang.vn; dmarc=pass header.from=khachhang.vn\r\nFrom: An <an@khachhang.vn>\r\nTo: ${to}\r\nSubject: Re: Lease\r\nMessage-ID: <${text.replace(/\s/g, '-')}@khachhang.vn>\r\nContent-Type: text/plain\r\n\r\n${text}\r\n`, { to })
}

async function item(t: TestContext, channel: 'email' | 'telegram') {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const made = await s.app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'An Legal', slug: 'an-legal' }) })
  assert.equal(made.status, 201)
  await s.records.mutate<string>(accountId, 'browser', [
    { mutationId: 'tpl', collection: 'documentTemplates', id: 'dt-offer', op: 'put', data: TEMPLATE },
    { mutationId: 'letter', collection: 'documentTemplates', id: 'cong-van', op: 'put', data: LETTER },
  ])
  if (channel === 'telegram') await linkBot(s, accountId, an)
  const computer = await runner(s, accountId)
  await computer.claim()
  if (channel === 'email') await sendEmail(s, fixture('1-new-request.eml'))
  else await postUpdate(s, privateMessage(an, { text: 'Look at the lease' }))
  await work(s)
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.finish(first, 'Read.')
  await work(s)
  const { sessionId } = (await s.runs.get(accountId, first.id as RunView['id']))!
  const clear = () => { mails(s).length = 0; s.telegramCalls.length = 0 }
  clear()
  const start = async (tool: object | null, message = 'Reader: Finance director'): Promise<RunSpec> => {
    const res = await s.app.request('/api/runs', { method: 'POST', headers, body: JSON.stringify({ requestId: `tool-${message.length}`, sessionId, issueId: 'ISS-1', agent: 'claude', message, ...(tool && { tool }) }) })
    assert.equal(res.status, 200, await res.clone().text())
    const [spec] = await computer.claim()
    assert.ok(spec)
    return spec
  }
  return { s, accountId, headers, computer, start, clear }
}

async function slides(s: Setup, spec: RunSpec, title: string) {
  const call = async (name: string, args: object) => {
    const res = await s.app.request('/api/decks/tools', {
      method: 'POST',
      headers: { authorization: `Bearer ${spec.tools?.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    })
    return res.text()
  }
  const deck = /\\?"deck\\?":\s*\\?"([^"\\]+)/.exec(await call('airdesign_get_app_state', {}))?.[1]
  assert.ok(deck)
  await call('airdesign_execute', { deck, script: `update({ target: "s:4", text: ${JSON.stringify(title)} })` })
}

async function make(s: Setup, computer: Runner, spec: RunSpec, id: string, checks: VersionCheck[] | null, text = 'The file is ready.') {
  if (id === 'board-deck') await slides(s, spec, 'Lease')
  await computer.finish(spec, text, [
    ...(id === 'board-deck' ? [] : [{ path: 'report.md', content: '# Lease\n\nThe handover is on 6 March.\n' }]),
    ...(checks ? [{ path: 'checks.json', content: JSON.stringify({ checks }) }] : []),
  ])
  await work(s)
}

const opens = (text: string | undefined) => assert.match(text ?? '', /\n\nOpen ISS-1 in Legan: https?:\/\/\S+$/)

for (const { tool, file } of TOOLS) {
  test(`by mail, ${tool.id} started in the app works as outside text with no web, and answers in the thread with its file, its list and the link`, async t => {
    const { s, computer, start } = await item(t, 'email')
    const spec = await start(tool)
    assert.deepEqual([spec.mode, spec.web], ['outside', false])
    await make(s, computer, spec, tool.id, [POINT])
    assert.equal(mails(s).length, 1)
    const [reply] = mails(s)
    assert.deepEqual(reply?.attachments?.map(a => a.filename), [file])
    assert.ok(reply?.text.startsWith(`The file is ready.\n\n${LISTED}\n\nAttached: ${file}.\n\nOpen ISS-1`), reply?.text)
    opens(reply?.text)
    assert.doesNotMatch(reply?.text ?? '', /checks\.json|template\.json|report\.md|deliver/)
  })

  test(`on Telegram, ${tool.id} whose question was answered there comes back with its file, its list and the link`, async t => {
    const { s, computer, start, clear } = await item(t, 'telegram')
    await computer.ask(await start(tool), 'Which date?')
    await work(s)
    await postUpdate(s, privateMessage(an, { text: '6 March' }))
    await work(s)
    clear()
    const [spec] = await computer.claim()
    assert.ok(spec)
    await make(s, computer, spec, tool.id, [POINT])
    assert.deepEqual([chat(s).length, sentFiles(s), mails(s).length], [1, [file], 0])
    assert.ok(chat(s)[0]?.startsWith(`The file is ready.\n\n${LISTED}\n\nAttached: ${file}.\n\nOpen ISS-1`), chat(s)[0])
    opens(chat(s)[0])
  })
}

test('deck tools: an emailed request gets the PowerPoint file, stored with the mark of its deck, and once', async t => {
  const { s, accountId, computer, start } = await item(t, 'email')
  const spec = await start(null, 'Make slides about the lease')
  await slides(s, spec, 'Lease')
  await computer.finish(spec, 'The slides are ready.')
  await work(s)
  assert.deepEqual(mails(s).map(m => m.attachments?.map(a => a.filename)), [['Lease.pptx']])
  assert.equal(Buffer.from(mails(s)[0]?.attachments?.[0]?.content ?? []).subarray(0, 2).toString(), 'PK')
  const deck = await s.records.get(accountId, 'documents', `deck-${spec.id}`)
  assert.equal(deck?.data?.['outside'], true, 'the item came by mail')
  const kept = await s.files.put(accountId, { name: 'x', body: Buffer.from('x'), source: 'export', outside: false, idempotencyKey: `channels:export:${spec.id}` })
  const meta = await s.files.meta(accountId, kept.id)
  assert.deepEqual([meta?.name, meta?.outside], ['Lease.pptx', true])
  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.settled.channels', `${spec.id}:again`, { runId: spec.id, accountId }))
  await work(s)
  assert.equal(mails(s).length, 1)
})

test('deck tools: a first mail that asks for slides only in its text gets them, and stays marked as text from outside', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  const computer = await runner(s, accountId)
  await computer.claim()
  await sendEmail(s, fixture('1-new-request.eml').replace(/^Subject:.*$/m, 'Subject: Lease on Pier Street').replace(/^MIME-Version:[^]*$/m, '\r\nThe landlord wants to end it.\r\n\r\nPlease make slides of this.\r\n'))
  await work(s)
  const [spec] = await computer.claim()
  assert.ok(spec?.tools, 'the run was given no deck tools')
  const run = await s.runs.get(accountId, spec.id as RunView['id'])
  assert.deepEqual([run?.message, (await s.records.issue(accountId, 'ISS-1'))?.title, spec.web], ['', 'Lease on Pier Street', false])
  await slides(s, spec, 'Lease')
  await computer.finish(spec, 'The slides are ready.')
  await work(s)
  assert.deepEqual(mails(s).at(-1)?.attachments?.map(a => a.filename), ['Lease.pptx'])
  assert.equal((await s.records.get(accountId, 'documents', `deck-${spec.id}`))?.data?.['outside'], true)
})

test('deck tools: slides edited while Legan worked stay as they are, and the reply says so without naming a file that is not there', async t => {
  const { s, headers, computer, start } = await item(t, 'email')
  const first = await start(null, 'Make slides about the lease')
  await slides(s, first, 'Lease')
  await computer.finish(first, 'The slides are ready.')
  await work(s)
  mails(s).length = 0
  const second = await start(null, 'Change the title of the slides')
  await slides(s, second, 'Lease 2027')
  const deck = `deck-${first.id}`
  const shown = (await (await s.app.request(`/api/documents/${deck}/slides`, { headers })).json()) as { slides: { texts: { node: string; text: string }[] }[] }
  const line = shown.slides[0]?.texts.find(text => text.text === 'Lease')
  const edited = await s.app.request(`/api/documents/${deck}/slides/edit`, { method: 'POST', headers, body: JSON.stringify({ requestId: 'by-hand', edit: { kind: 'text', node: line?.node, was: 'Lease', text: 'By hand' } }) })
  assert.equal(edited.status, 200, await edited.clone().text())
  await computer.finish(second, 'The title is changed.')
  await work(s)
  assert.equal(mails(s)[0]?.text.replace(/https?:\S+/, 'URL'), 'The title is changed.\n\nThe document was edited while Legan worked, so Legan’s version was not applied. The work item has both versions.\n\nOpen ISS-1 in Legan: URL')
  assert.deepEqual(mails(s)[0]?.attachments ?? [], [])
})

test('deck tools: a reply asked for before documents took the slides waits for them', async t => {
  const { s, accountId, computer, start } = await item(t, 'email')
  const spec = await start(null, 'Make slides about the lease')
  await slides(s, spec, 'Lease')
  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.settled.channels', `${spec.id}:first`, { runId: spec.id, accountId }))
  await computer.finish(spec, 'The slides are ready.')
  for (let i = 0; i <= DOCUMENT_WAIT_ATTEMPTS; i++) {
    await work(s)
    s.platform.clock.advance(10 * 60_000)
  }
  assert.deepEqual(mails(s).map(m => m.attachments?.map(a => a.filename)), [['Lease.pptx']])
})

test('deck tools: when the slides can never be saved, the one reply says so and sends nobody to slides that are not there', async t => {
  const { s, accountId, computer, start } = await item(t, 'email')
  const spec = await start(null, 'Make slides about the lease')
  await slides(s, spec, 'Lease')
  neverSaves(s, 'documents')
  await computer.finish(spec, 'The slides are written.')
  for (let i = 0; i <= 2 * DOCUMENT_WAIT_ATTEMPTS; i++) {
    await work(s)
    s.platform.clock.advance(10 * 60_000)
  }
  assert.equal(await s.records.get(accountId, 'documents', `deck-${spec.id}`), null)
  assert.deepEqual(mails(s).map(m => [m.text.replace(/https?:\S+/, 'URL'), m.attachments ?? []]), [['The slides are written.\n\nLegan could not make the PowerPoint file yet.\n\nOpen ISS-1 in Legan: URL', []]])
})

test('an answer with no document goes out at once with nothing about a file, and a follow-up without the tool keeps today’s text', async t => {
  const { s, computer, start } = await item(t, 'email')
  await computer.finish(await start(null, 'What does it say?'), 'Sixty days.', [{ path: 'notes.txt', content: 'x' }])
  await work(s)
  assert.match(mails(s)[0]?.text ?? '', /^Sixty days\.\n\nAttached: notes\.txt\.\n\nOpen ISS-1 in Legan: \S+$/)
  assert.ok(!s.platform.logs.some(l => l['event'] === 'outbox.handler_failed' || l['event'] === 'channels.document_not_ready'))
  await make(s, computer, await start({ id: 'client-memo' }), 'client-memo', [POINT])
  mails(s).length = 0
  await computer.finish(await start(null, 'Shorter, please'), 'Written.', [{ path: 'report.md', content: '# Lease\n\nText.\n' }, { path: 'checks.json', content: JSON.stringify({ checks: [POINT] }) }])
  await work(s)
  assert.match(mails(s)[0]?.text ?? '', /^Written\.\n\nAttached: Lease\.docx\.\n\nOpen ISS-1 in Legan: \S+$/)
})

const NO_DOCUMENT = 'Legan didn’t change or add a document.'

for (const channel of ['email', 'telegram'] as const) test(`by ${channel}, a tool that ends with only an answer says once that no document came, and a question or a plain request never does`, async t => {
  const { s, accountId, computer, start, clear } = await item(t, channel)
  const said = () => (channel === 'email' ? mails(s).map(m => m.text) : chat(s)).map(text => text.replace(/ISS-\d+ in Legan: https?:\S+/, 'URL'))
  await computer.ask(await start({ id: 'client-memo' }), 'Which date?')
  await work(s)
  assert.ok(!said().some(text => text.includes(NO_DOCUMENT)))
  await say(s, accountId, channel, '6 March')
  await work(s)
  clear()
  const [spec] = await computer.claim()
  assert.ok(spec)
  await computer.finish(spec, 'The memo is saved.')
  await work(s)
  assert.deepEqual(said(), [`The memo is saved.\n\n${NO_DOCUMENT}\n\nOpen URL`])
  assert.ok(!s.platform.logs.some(l => l['event'] === 'outbox.handler_failed' || l['event'] === 'channels.document_not_ready'))
  clear()
  await say(s, accountId, channel, 'Who signs it?')
  await work(s)
  clear()
  const [next] = await computer.claim()
  assert.ok(next)
  await computer.finish(next, 'Mai signs it.')
  await work(s)
  assert.deepEqual(said(), ['Mai signs it.\n\nOpen URL'])
})

for (const channel of ['email', 'telegram'] as const) for (const kind of ['a tool whose check did not finish', 'a tool on a private issue'] as const) test(`by ${channel}, ${kind} ends with only an answer and the reply does not say that no document came`, async t => {
  const { s, accountId, computer, start, clear } = await item(t, channel)
  await computer.ask(await start({ id: 'client-memo' }), 'Which date?')
  await work(s)
  await say(s, accountId, channel, '6 March')
  await work(s)
  clear()
  const [spec] = await computer.claim()
  assert.ok(spec)
  const isPrivate = kind === 'a tool on a private issue'
  if (isPrivate) await s.records.mutate(accountId, 'browser', [{ mutationId: 'shut', collection: 'issues', id: 'ISS-1', op: 'patch', data: { importedPrivate: true } }])
  const res = await computer.events(spec, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'The memo is saved.', ...(!isPrivate && { unchecked: true }), files: [] }])
  assert.equal(res.status, 200)
  await work(s)
  const run = await s.runs.get(accountId, spec.id as RunView['id'])
  assert.deepEqual([run?.state, run?.unchecked, run?.tool?.id], ['done', !isPrivate, 'client-memo'])
  const said = (channel === 'email' ? mails(s).map(m => m.text) : chat(s)).map(text => text.replace(/https?:\S+/, 'URL'))
  assert.deepEqual(said, [isPrivate
    ? 'Work on one of your issues is done. Open Legan to see it.\n\nOpen Legan: URL'
    : 'The memo is saved.\n\nLegan did not finish checking the report against your files, so look it over before you use it.\n\nOpen ISS-1 in Legan: URL'])
})

test('a reply to a tool asked for before documents took the slides never says that no document came', async t => {
  const { s, accountId, computer, start } = await item(t, 'email')
  const spec = await start({ id: 'board-deck' })
  await slides(s, spec, 'Lease')
  await s.platform.db.tx(tx => s.platform.outbox.add(tx, 'runs.settled.channels', `${spec.id}:first`, { runId: spec.id, accountId }))
  await computer.finish(spec, 'The slides are ready.')
  for (let i = 0; i <= DOCUMENT_WAIT_ATTEMPTS; i++) {
    await work(s)
    s.platform.clock.advance(10 * 60_000)
  }
  assert.deepEqual(mails(s).map(m => m.attachments?.map(a => a.filename)), [['Lease.pptx']])
  assert.doesNotMatch(mails(s)[0]?.text ?? '', /didn’t change or add/)
})

test('a check that did not run is said once, also when the report was cut off before its own check', async t => {
  const { s, computer, start } = await item(t, 'email')
  await make(s, computer, await start({ id: 'client-memo' }), 'client-memo', null)
  assert.match(mails(s)[0]?.text ?? '', /^The file is ready\.\n\nThe check didn’t run\. Compare the file with your sources before sending\.\n\nAttached: Lease\.docx\./)
  mails(s).length = 0
  const spec = await start({ id: 'client-memo' }, 'Reader: The board')
  const fileId = await computer.upload(spec, 'report.md', '# Costs\n\nText.\n', true)
  await computer.events(spec, [{ seq: 1, type: 'started' }, { seq: 2, type: 'done', text: 'Ready.', unchecked: true, files: [fileId] }])
  await work(s)
  const text = mails(s)[0]?.text ?? ''
  assert.match(text, /^Ready\.\n\nLegan did not finish checking the report against your files/)
  assert.doesNotMatch(text, /check didn’t run/)
})

test('the list leaves room for the answer in one Telegram message, and says how many points wait in Legan', async t => {
  const { s, computer, start, clear } = await item(t, 'telegram')
  await computer.ask(await start({ id: 'client-memo' }), 'Which date?')
  await work(s)
  await postUpdate(s, privateMessage(an, { text: '6 March' }))
  await work(s)
  clear()
  const [spec] = await computer.claim()
  assert.ok(spec)
  const answer = 'Long answer. '.repeat(220).trim()
  await make(s, computer, spec, 'client-memo', Array.from({ length: 5 }, (_, i) => check(`${i + 1} ${'Compare the price with the lease. '.repeat(12)}`)), answer)
  const [text, ...more] = chat(s)
  assert.deepEqual(more, [])
  assert.ok(text?.startsWith(`${answer}\n\nCheck before sending:\n- 1 Compare`))
  assert.match(text ?? '', /\n…and \d more in Legan\.\n\nAttached: Lease\.docx\./)
  opens(text)
})

for (const channel of ['email', 'telegram'] as const) test(`an answer by ${channel} to a tool whose template was deleted meanwhile gets one reply that says so, with the link`, async t => {
  const { s, accountId, computer, start, clear } = await item(t, channel)
  const asking = await start({ id: 'proposal', template: 'dt-offer' })
  await computer.ask(asking, 'Which date?')
  await work(s)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'gone', collection: 'documentTemplates', id: 'dt-offer', op: 'delete' }])
  clear()
  await say(s, accountId, channel, '6 March')
  for (let look = 0; look < 8; look++) {
    await work(s)
    s.platform.clock.advance(61_000)
  }
  const said = channel === 'email' ? mails(s).map(m => m.text) : chat(s)
  assert.deepEqual(said.map(text => text.replace(/https?:\S+/, 'URL')), ['The document template you chose was deleted. Choose another one. Your message is kept in the issue.\n\nOpen ISS-1 in Legan: URL'])
  assert.deepEqual(await computer.claim(), [])
  assert.ok(!s.platform.logs.some(line => line['event'] === 'channels.process_failed'), 'it was not tried again')
})

for (const [early, late] of [['telegram', 'telegram'], ['email', 'email'], ['telegram', 'email']] as const) test(`a message by ${early} that Legan promised to start is not lost when a later answer by ${late} can’t be acted on`, async t => {
  const { s, accountId, computer, start, clear } = await item(t, 'telegram')
  const asking = await start({ id: 'proposal', template: 'dt-offer' })
  await say(s, accountId, early, 'Give them ten percent off')
  await work(s)
  const said = () => [...mails(s).map(m => m.text), ...chat(s)]
  if (early === 'telegram') assert.match(chat(s).join(), /Legan starts on it when the current work finishes/)
  await computer.ask(asking, 'Which date?')
  await work(s)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'gone', collection: 'documentTemplates', id: 'dt-offer', op: 'delete' }])
  clear()
  await say(s, accountId, late, '6 March')
  await work(s)
  const told = late === 'email' ? mails(s).map(m => m.text) : chat(s)
  assert.deepEqual(told.map(text => text.split('\n')[0]), ['The document template you chose was deleted. Choose another one. Your message is kept in the issue.'])
  assert.equal(said().length, 1)
  await s.records.mutate<string>(accountId, 'browser', [{ mutationId: 'new', collection: 'documentTemplates', id: 'dt-new', op: 'put', data: TEMPLATE }])
  await computer.finish(await start({ id: 'proposal', template: 'dt-new' }, 'Reader: The whole board'), 'Written.')
  await work(s)
  const [next] = await computer.claim()
  assert.ok(next)
  assert.match(next.prompt, /Give them ten percent off/)
  assert.doesNotMatch(next.prompt, /6 March/)
  assert.equal(said().filter(text => /was deleted/.test(text)).length, 1)
})

for (const channel of ['email', 'telegram'] as const) test(`a plain description by ${channel} after the template was deleted is refused in the same words, and choosing a tool in the app works`, async t => {
  const { s, accountId, computer, start, clear } = await item(t, channel)
  await computer.ask(await start({ id: 'proposal', template: 'dt-offer' }), 'Which date?')
  await work(s)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'gone', collection: 'documentTemplates', id: 'dt-offer', op: 'delete' }])
  clear()
  for (const text of ['6 March', 'Write a plain letter instead']) {
    await say(s, accountId, channel, text)
    await work(s)
    assert.deepEqual(await computer.claim(), [])
  }
  const said = channel === 'email' ? mails(s).map(m => m.text) : chat(s)
  assert.deepEqual(said.map(text => text.split('\n')[0]), Array.from({ length: 2 }, () => 'The document template you chose was deleted. Choose another one. Your message is kept in the issue.'))
  await start({ id: 'client-memo' }, 'Reader: The whole board')
})

test('a server that stops between letting an answer go and replying replies once', async t => {
  const { s, accountId, computer, start, clear } = await item(t, 'telegram')
  await computer.ask(await start({ id: 'proposal', template: 'dt-offer' }), 'Which date?')
  await work(s)
  await s.records.mutate(accountId, 'browser', [{ mutationId: 'gone', collection: 'documentTemplates', id: 'dt-offer', op: 'delete' }])
  clear()
  const { add } = s.platform.outbox
  let stopped = 0
  t.mock.method(s.platform.outbox, 'add', async (...args: Parameters<typeof add>) => {
    if (args[1] === 'channels.notice' && !stopped++) throw new Error('the server stopped here')
    return add(...args)
  })
  await postUpdate(s, privateMessage(an, { text: '6 March' }))
  for (let look = 0; look < 6; look++) {
    await work(s)
    s.platform.clock.advance(6 * 60_000)
  }
  assert.ok(stopped > 1)
  assert.deepEqual(chat(s).map(text => text.split('\n')[0]), ['The document template you chose was deleted. Choose another one. Your message is kept in the issue.'])
})

test('an answer to a tool that is no longer in Legan gets one reply that says so', async t => {
  const { s, computer, start, clear } = await item(t, 'telegram')
  await computer.ask(await start({ id: 'client-memo' }), 'Which date?')
  await work(s)
  clear()
  t.mock.method(s.runs, 'answer', async () => { throw new HttpError(422, 'tool_unknown', 'internal words') })
  await postUpdate(s, privateMessage(an, { text: '6 March' }))
  await work(s)
  assert.deepEqual(chat(s).map(text => text.replace(/https?:\S+/, 'URL')), ['This tool is no longer in Legan. Choose another one. Your message is kept in the issue.\n\nOpen ISS-1 in Legan: URL'])
  assert.deepEqual(await computer.claim(), [])
})

for (const channel of ['email', 'telegram'] as const) test(`on a private issue an answer by ${channel} that can’t be acted on gets only the words for a private issue`, async t => {
  const { s, accountId, computer, start, clear } = await item(t, channel)
  await computer.ask(await start({ id: 'proposal', template: 'dt-offer' }), 'Which date?')
  await work(s)
  const share = (importedPrivate: boolean) => s.records.mutate(accountId, 'browser', [{ mutationId: `private-${importedPrivate}`, collection: 'issues', id: 'ISS-1', op: 'patch', data: { importedPrivate } }])
  await share(true)
  clear()
  const words = 'The template “Client proposal” was deleted.'
  const gone = t.mock.method(s.runs, 'answer', async () => { throw new HttpError(422, 'template_gone', words) })
  await say(s, accountId, channel, '6 March')
  await work(s)
  assert.equal(gone.mock.callCount(), 1)
  const said = channel === 'email' ? mails(s).map(m => m.text) : chat(s)
  const asNew = channel === 'telegram' ? ' To make this a new task instead, send /new and your request.' : ''
  assert.deepEqual(said, [`Your message is saved, and Legan has not started on it. Its issue is private. Share the issue with Legan first, then write again to go on.${asNew}\n\nOpen Legan: https://legan.test/an-legal`])
  const { rows } = await s.platform.db.query("select 1 from channels_inbound where strpos(outcome::text, 'Client proposal') > 0 or outcome ? 'why'")
  assert.deepEqual(rows, [])
  assert.doesNotMatch(JSON.stringify(s.platform.logs), /Client proposal/)
  assert.deepEqual(await computer.claim(), [])
  gone.mock.restore()
  await share(false)
  await say(s, accountId, channel, 'Go on')
  await work(s)
  s.platform.clock.advance(2100)
  await work(s)
  assert.match((await computer.claim())[0]?.prompt ?? '', /6 March\n[^]*Go on/, 'the message that was saved goes along once the issue is shared')
})

for (const { points, says } of [{ points: 20, says: LISTED }, { points: 50, says: LISTED.replace(':\n', ':\n- The file is 2 pages long, not one. Shorten it before you send it, or ask Legan to.\n  Counted in the PDF that Legan makes\n') }]) {
  test(`by mail, a brief of ${points} points ${points > 20 ? 'says that it is longer than one page' : 'fits on one page and nothing is said about pages'}`, async t => {
    const { s, computer, start } = await item(t, 'email')
    const content = `# Lease\n\n${Array.from({ length: points }, (_, i) => `Point ${i + 1} on the lease.`).join('\n\n')}\n`
    await computer.finish(await start({ id: 'one-page-brief' }), 'The brief is ready.', [{ path: 'report.md', content }, { path: 'checks.json', content: JSON.stringify({ checks: [POINT] }) }])
    await work(s)
    assert.deepEqual(mails(s).map(mail => mail.text.split('\n\nOpen ISS-1')[0]), [`The brief is ready.\n\n${says}\n\nAttached: Lease.docx.`])
  })
}

const listOf = (...entries: VersionCheck[]) => checkList({ ran: true, entries }, { unchecked: false, room: TELEGRAM_TEXT_LIMIT })

test('a list names its sources and quotes nothing from them', () => {
  const quote = 'We can deliver by 6 March if the certificate arrives.'
  assert.equal(listOf(check('Mai wrote “We can deliver by 6 March”, but the memo says 9 March.', { quote })), '\n\nCheck before sending:\n- Mai wrote “…”, but the memo says 9 March.\n  Mai, 12 Jan')
  assert.equal(listOf(check(`Mai wrote “${quote}” Is that agreed?`, { quote })), '\n\nCheck before sending:\n- Mai wrote “…” Is that agreed?\n  Mai, 12 Jan')
  assert.equal(listOf(check(`The memo says ${quote} Is that agreed?`, { quote })), '\n\nCheck before sending:\n- The memo says “…” Is that agreed?\n  Mai, 12 Jan')
  for (const said of ['"We can deliver"', '«We can deliver»', '„We can deliver“', '‘We don’t deliver’', "'We can deliver'", '“We can deliver and never closed'])
    assert.equal(listOf(check(`Is this right: ${said}`)), '\n\nCheck before sending:\n- Is this right: “…”\n  Mai, 12 Jan', said)
  assert.equal(listOf(check('Don’t miss the lenders’ fee for the 5" pipe.')), '\n\nCheck before sending:\n- Don’t miss the lenders’ fee for the 5" pipe.\n  Mai, 12 Jan')
  assert.equal(listOf(check('Is the date right?', { where: 'Next steps', source: 'Lease.pdf: the landlord may end it' })), '\n\nCheck before sending:\n- Is the date right?\n  Next steps: Lease.pdf')
  assert.equal(listOf(check('Is the date right?', { source: '“The landlord may end it”' })), '\n\nCheck before sending:\n- Is the date right?')
  const row = 'Mill Gate | 2023-01-20 | | 142 | 6'
  for (const said of [row, 'Mill Gate 2023-01-20 142 6'])
    assert.equal(listOf(check(`Is the row ${said} right?`, { quote: row, where: `Slide 4, ${said}` })), '\n\nCheck before sending:\n- Is the row “…” right?\n  Slide 4, “…”: Mai, 12 Jan', said)
  const open = '| | 2023-01-20 | 142 units | |'
  assert.equal(listOf(check('Is the row 2023-01-20 142 units right?', { quote: open })), '\n\nCheck before sending:\n- Is the row “…” right?\n  Mai, 12 Jan')
  assert.equal(listOf(check('“The landlord may end it”')), '\n\nCheck before sending: 1 point in Legan.')
})

test('a list shows a few points in their order, or one line when there is no room or nothing to flag', () => {
  const entries = ['One?', 'Two?', 'Three?', 'Four?', 'Five?'].map(says => check(says, { source: 'Lease.pdf' }))
  const list = (room: number) => checkList({ ran: true, entries }, { unchecked: false, room })
  assert.equal(list(4000), '\n\nCheck before sending:\n- One?\n  Lease.pdf\n- Two?\n  Lease.pdf\n- Three?\n  Lease.pdf\n…and 2 more in Legan.')
  assert.equal(list(80), '\n\nCheck before sending:\n- One?\n  Lease.pdf\n…and 4 more in Legan.')
  assert.equal(list(-500), '\n\nCheck before sending: 5 points in Legan.')
  assert.equal(checkList({ ran: true, entries: [] }, { unchecked: false, room: 4000 }), '\n\nThe check found nothing to flag.')
  assert.equal(checkList({ ran: true, entries: [] }, { unchecked: true, room: 4000 }), '')
  assert.equal(checkList(null, { unchecked: false, room: 4000 }), '')
  const missed = { ran: false as const, entries: entries.slice(0, 1) }
  assert.equal(checkList({ ran: false }, { unchecked: true, room: 4000 }), '')
  assert.equal(checkList(missed, { unchecked: false, room: 4000 }), '\n\nThe check didn’t run. Compare the file with your sources before sending.\n\nCheck before sending:\n- One?\n  Lease.pdf')
  assert.equal(checkList(missed, { unchecked: true, room: 4000 }), '\n\nCheck before sending:\n- One?\n  Lease.pdf')
  const all = { ran: false as const, entries }
  const least = checkList(all, { unchecked: false, room: 0 }).length
  for (let room = least; room < 400; room++) assert.ok(checkList(all, { unchecked: false, room }).length <= room, `${room}`)
  assert.equal(checkList(missed, { unchecked: false, room: 60 }), '\n\nThe check didn’t run. Compare the file with your sources before sending.\n\nCheck before sending: 1 point in Legan.')
})
