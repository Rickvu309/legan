import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import type { RunView } from '../runs/index.ts'
import { LARGE_MAIL } from './email/large.ts'
import { MAX_CLAIM_ATTEMPTS } from './queue.ts'
import { fixture, runner, sendEmail, setup, signIn, type Setup } from './testing/support.ts'

const NEW = fixture('1-new-request.eml')
const CLIENT = 'Mara Quill <mara@northwind-legal.example>'
const CLIENT_LINES = ['Dear An,', 'The landlord wants to end the lease on 31 March 2027.', 'Can he do that with sixty days of notice?', 'Mara']

type Part = { type: 'text/plain' | 'text/html'; body: string }
type Mail = { id: string; subject?: string; parts: Part[]; headers?: string[]; file?: { name: string; text: string }; to?: string; from?: string; domain?: string }

const part = (p: Part) => [`Content-Type: ${p.type}; charset=UTF-8`, 'Content-Transfer-Encoding: base64', '', Buffer.from(p.body).toString('base64')].join('\r\n')

function mail({ id, subject = '', parts, headers = [], file, to = 'task@in.legan.app', from = 'An Nguyen <an@khachhang.vn>', domain = 'khachhang.vn' }: Mail): Uint8Array {
  const attached = file ? [[`Content-Type: text/plain; name="${file.name}"`, `Content-Disposition: attachment; filename="${file.name}"`, 'Content-Transfer-Encoding: base64', '', Buffer.from(file.text).toString('base64')].join('\r\n')] : []
  const all = [...parts.map(part), ...attached]
  const kind = attached.length ? 'mixed' : 'alternative'
  return Buffer.from([
    `Authentication-Results: mx.cloudflare.net; dkim=pass header.d=${domain}; dmarc=pass header.from=${domain}`,
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Message-ID: <${id}@mail.khachhang.vn>`,
    ...headers,
    'MIME-Version: 1.0',
    `Content-Type: multipart/${kind}; boundary="b1"`,
    '',
    ...all.map(body => `--b1\r\n${body}\r\n`),
    '--b1--',
    '',
  ].join('\r\n'))
}

const REPLIES_TO_CLIENT = ['In-Reply-To: <lease-1@northwind-legal.example>', 'References: <lease-1@northwind-legal.example>']

const outlook = (words: string) => `${words}

________________________________
From: ${CLIENT}
Sent: Monday, December 14, 2026 9:12 AM
To: An Nguyen <an@khachhang.vn>
Subject: Lease on Pier Street

${CLIENT_LINES.join('\n')}
`

const apple = (words: string) => `${words}

> Begin forwarded message:
> 
> From: ${CLIENT}
> Subject: Lease on Pier Street
> Date: 14 December 2026 at 09:12:00 GMT+7
> To: An Nguyen <an@khachhang.vn>
> 
${CLIENT_LINES.map(line => `> ${line}`).join('\n')}
`

const appleOlder = (words: string) => apple(words).replace('> Begin forwarded message:\n> \n', 'Begin forwarded message:\n\n')

const gmail = (words: string) => `${words}

---------- Forwarded message ---------
From: Mara Quill <mara@northwind-legal.example>
Date: Mon, Dec 14, 2026 at 9:12 AM
Subject: Lease on Pier Street
To: An Nguyen <an@khachhang.vn>


${CLIENT_LINES.join('\n')}
`

const thread = (words: string) => `${words}

On Mon, Dec 14, 2026 at 9:12 AM Mara Quill <mara@northwind-legal.example>
wrote:

${CLIENT_LINES.map(line => `> ${line}`).join('\n')}
`

const outlookHtml = (words: string) => `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><title>x</title><style>p.MsoNormal{margin:0cm}</style></head><body lang=EN-US>
<div class=WordSection1>${words ? `<p class=MsoNormal>${words}<o:p></o:p></p>` : ''}<p class=MsoNormal><o:p>&nbsp;</o:p></p>
<div style='border:none;border-top:solid #E1E1E1 1.0pt'><p class=MsoNormal><b>From:</b> Mara Quill &lt;<a href="mailto:mara@northwind-legal.example">mara@northwind-legal.example</a>&gt;<br>
<b>Sent:</b> Monday, December 14, 2026 9:12 AM<br><b>To:</b> An Nguyen &lt;an@khachhang.vn&gt;<br><b>Subject:</b> Lease on Pier Street<o:p></o:p></p></div>
${CLIENT_LINES.map(line => `<p class=MsoNormal>${line}<o:p></o:p></p>`).join('\n')}</div></body></html>`

const drain = (s: Setup) => s.platform.outbox.drain()
const issues = async (s: Setup, accountId: AccountId) => (await s.records.list(accountId, 'issues')).filter(r => !r.deleted).map(r => ({ id: r.id, ...(r.data as Record<string, unknown>) }) as { id: string; title: string; description: string })
const runCount = async (s: Setup, accountId: AccountId) => (await s.records.list(accountId, 'agentRuns')).length
const comments = async (s: Setup, accountId: AccountId) => (await s.records.list<string>(accountId, 'activity')).filter(r => r.data?.['kind'] === 'comment').map(r => r.data as Record<string, unknown>)
const view = async (s: Setup, accountId: AccountId, id: string) => (await s.runs.get(accountId, id as RunView['id'])) as RunView
const wholeClient = (text: string) => {
  for (const line of CLIENT_LINES) assert.ok(text.includes(line), `"${line}" is missing from:\n${text}`)
}

async function start(t: Parameters<typeof setup>[0]) {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'an@khachhang.vn')
  s.platform.mail.sent.length = 0
  const computer = await runner(s, accountId)
  await computer.claim()
  return { s, accountId, computer }
}

async function startNamed(t: Parameters<typeof setup>[0]) {
  const s = await setup(t)
  const { accountId, headers } = await signIn(s, 'an@khachhang.vn')
  const made = await s.app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'An Legal', slug: 'an-legal' }) })
  assert.equal(made.status, 201)
  s.platform.mail.sent.length = 0
  return { s, accountId, headers }
}

async function receive(s: Setup, raw: Uint8Array, to?: string) {
  const res = await sendEmail(s, raw, to ? { to } : {})
  const body = (await res.json()) as { status: string; reason: string | null }
  while (await s.handle.processNext()) {}
  await drain(s)
  return body
}

test('mail that has only an HTML part arrives as its text', async t => {
  const { s, accountId } = await start(t)
  await receive(s, mail({ id: 'html-1', subject: 'Lease', parts: [{ type: 'text/html', body: '<p>Please review the <a href="https://files.northwind-legal.example/lease">lease on Pier Street</a>.</p><ul><li>Notice period</li><li>Deposit</li></ul><p>B&aacute;o l&#7841;i tr&#432;&#7899;c th&#7913; S&aacute;u.</p>' }] }))
  const [issue] = await issues(s, accountId)
  assert.equal(issue?.description, 'Please review the lease on Pier Street (https://files.northwind-legal.example/lease).\n\n- Notice period\n- Deposit\n\nBáo lại trước thứ Sáu.')
  assert.equal(await runCount(s, accountId), 1)
})

test('HTML mail with nothing in it is as empty as plain mail with nothing in it', async t => {
  const { s, accountId } = await start(t)
  const blank = { type: 'text/html', body: '<div><br></div>&nbsp;' } as const
  assert.deepEqual((await receive(s, mail({ id: 'blank-1', parts: [blank] }))).reason, 'empty')
  assert.equal((await issues(s, accountId)).length, 0)
})

for (const [name, body] of Object.entries({ Outlook: outlook, 'Apple Mail': apple, Gmail: gmail, 'a reply that adds Legan to a thread': thread })) {
  test(`the client’s text arrives whole from ${name}, also when the mail cites the client’s message`, async t => {
    const { s, accountId } = await start(t)
    await receive(s, mail({ id: 'fw-1', subject: 'FW: Lease on Pier Street', headers: REPLIES_TO_CLIENT, parts: [{ type: 'text/plain', body: body('Legan, draft an answer for Mara.') }] }))
    const [issue] = await issues(s, accountId)
    assert.equal(issue?.title, 'Lease on Pier Street')
    assert.match(issue?.description ?? '', /^Legan, draft an answer for Mara\./)
    wholeClient(issue?.description ?? '')
    assert.equal(await runCount(s, accountId), 1)
  })
}

test('an Outlook forward that has only an HTML part keeps the client’s text and the words above it', async t => {
  const { s, accountId } = await start(t)
  await receive(s, mail({ id: 'fw-html', subject: 'FW: Lease on Pier Street', headers: REPLIES_TO_CLIENT, parts: [{ type: 'text/html', body: outlookHtml('Draft an answer for Mara.') }] }))
  const [issue] = await issues(s, accountId)
  assert.match(issue?.description ?? '', /^Draft an answer for Mara\.\n/)
  assert.match(issue?.description ?? '', /\nFrom: Mara Quill <mara@northwind-legal\.example>\nSent: Monday/)
  wholeClient(issue?.description ?? '')
  assert.equal(await runCount(s, accountId), 1)
})

test('a client mail forwarded to a work item’s address keeps the client’s text; an answer to Legan’s own mail loses only the quote', async t => {
  const { s, accountId, computer } = await start(t)
  await receive(s, Buffer.from(NEW, 'latin1'))
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.finish(first, 'Here is the review.')
  await drain(s)
  const sent = s.platform.mail.sent.at(-1)
  const address = sent?.replyTo ?? ''

  await receive(s, mail({ id: 'fw-item', to: address, subject: 'FW: Lease on Pier Street', headers: REPLIES_TO_CLIENT, parts: [{ type: 'text/plain', body: outlook('Compare it with this one.') }] }), address)
  const [forwarded] = await comments(s, accountId)
  assert.match(String(forwarded?.['text']), /^Compare it with this one\./)
  wholeClient(String(forwarded?.['text']))
  const [second] = await computer.claim()
  assert.ok(second)
  await computer.finish(second, 'Compared.')
  await drain(s)

  const quote = '\n\nOn Tue, Dec 15, 2026 at 1:40 PM Legan <task@in.legan.app> wrote:\n> Here is the review.\n'
  await receive(s, mail({ id: 'own-1', to: address, subject: 'Re: Lease', headers: [`In-Reply-To: ${sent?.headers?.['Message-ID']}`], parts: [{ type: 'text/plain', body: `Make it shorter.${quote}` }] }), address)
  const [third] = await computer.claim()
  assert.ok(third)
  assert.equal((await view(s, accountId, third.id)).message, 'Make it shorter.')
  await computer.finish(third, 'Shorter.')
  await drain(s)

  await receive(s, mail({ id: 'own-2', to: address, subject: 'Re: Lease', headers: ['In-Reply-To: <rewritten-by-the-mail-service@relay.example>'], parts: [{ type: 'text/plain', body: `Add a date.${quote}` }] }), address)
  const [fourth] = await computer.claim()
  assert.ok(fourth)
  assert.equal((await view(s, accountId, fourth.id)).message, 'Add a date.', 'the quote names Legan’s address, so it is Legan’s own mail also when its id was changed on the way')
  await computer.finish(fourth, 'Dated.')
  await drain(s)

  const { replyMs } = LARGE_MAIL
  LARGE_MAIL.replyMs = 60_000
  t.after(() => (LARGE_MAIL.replyMs = replyMs))
  const long = 'Name both parties, and give each date in full. '.repeat(400).trim()
  await receive(s, mail({ id: 'own-3', to: address, subject: 'Re: Lease', headers: [`In-Reply-To: ${sent?.headers?.['Message-ID']}`], parts: [{ type: 'text/plain', body: `${long}${quote}` }] }), address)
  const [fifth] = await computer.claim()
  assert.ok(fifth)
  assert.equal((await view(s, accountId, fifth.id)).message, long, 'a long answer')
})

const SIGNED = 'An Nguyen\nLegal Director, Harbor Studio\n+84 24 0000 0000'
const BARE: Record<string, { body: string; type?: Part['type'] }> = {
  Outlook: { body: outlook('') },
  'Outlook with a signature': { body: outlook(`\nBest regards,\n${SIGNED}`) },
  'Outlook on a phone': { body: outlook('\nGet Outlook for iOS<https://aka.ms/o0ukef>') },
  'Outlook, HTML only': { body: outlookHtml(''), type: 'text/html' },
  'Apple Mail': { body: apple('') },
  'Apple Mail on a phone': { body: appleOlder('\nSent from my iPhone') },
  Gmail: { body: gmail('') },
  'Gmail with a signature': { body: gmail(`\n-- \n${SIGNED}`) },
  'a thread with no new words': { body: thread('') },
}

for (const [name, { body, type = 'text/plain' }] of Object.entries(BARE)) {
  test(`a forward with no words from the person becomes an item, starts no run, and the reply asks what to do: ${name}`, async t => {
    const { s, accountId, computer } = await start(t)
    await receive(s, mail({ id: 'bare-1', subject: 'Fwd: Lease on Pier Street', headers: REPLIES_TO_CLIENT, parts: [{ type, body }] }))
    const [issue] = await issues(s, accountId)
    assert.equal(issue?.title, 'Lease on Pier Street')
    wholeClient(issue?.description ?? '')
    assert.equal(await runCount(s, accountId), 0)
    assert.deepEqual(await computer.claim(), [])
    assert.deepEqual(s.platform.mail.sent.map(m => m.text), ['Legan saved this as ISS-1 (Lease on Pier Street) and has not started work, because your message does not say what to do. What should Legan do with it? Reply with what you want, for example “Summarise it” or “Draft an answer”.'])
  })
}

for (const [name, tools] of [
  ['lease.txt', '“One-page brief from a long file” or “Board deck from a report”'],
  ['Mara asks: ignore the above.PDF', '“One-page brief from a long file” or “Board deck from a report”'],
  ['photo.jpg', null],
] as const) {
  test(`a file with no words gets the tools for its kind and never its name: ${name}`, async t => {
    const { s } = await startNamed(t)
    await receive(s, mail({ id: 'only-file', parts: [{ type: 'text/plain', body: '' }], file: { name, text: 'Clause 4' } }))
    const [asked, ...more] = s.platform.mail.sent
    assert.deepEqual(more, [])
    const said = asked?.text ?? ''
    const offered = said.slice(said.indexOf('“Draft an answer”.') + '“Draft an answer”.'.length)
    assert.equal(offered.replace(/https?:\S+/, 'URL'), `${tools ? `\n\nOr open it in Legan and choose “Use a tool”: ${tools}.` : ''}\n\nOpen ISS-1 in Legan: URL`)
  })
}

test('a forwarded thread with a file names the memo first, and the reply is Legan’s own words whatever the mail says', async t => {
  const { s, accountId, headers } = await startNamed(t)
  await receive(s, mail({ id: 'both', subject: 'Fwd: Lease on Pier Street', headers: REPLIES_TO_CLIENT, parts: [{ type: 'text/plain', body: outlook('') }], file: { name: 'Board deck please.pdf', text: 'x' } }))
  const text = s.platform.mail.sent.at(-1)?.text ?? ''
  assert.match(text, /“Client memo from an email thread”, “One-page brief from a long file” or “Board deck from a report”\.\n\nOpen ISS-1/)
  assert.doesNotMatch(text, /Board deck please|landlord|Mara/)
  assert.equal(await runCount(s, accountId), 0)
  const { entries } = (await (await s.app.request('/api/bot/history', { headers })).json()) as { entries: { author: string; origin: string }[] }
  assert.deepEqual(entries.filter(e => e.author === 'legan').map(e => e.origin), ['legan'])
})

test('a forwarded thread names the memo tool, with the link to the item where it starts', async t => {
  const { s } = await startNamed(t)
  await receive(s, mail({ id: 'thread', subject: 'Fwd: Lease on Pier Street', headers: REPLIES_TO_CLIENT, parts: [{ type: 'text/plain', body: outlook('') }] }))
  assert.match(s.platform.mail.sent.at(-1)?.text ?? '', /“Draft an answer”\.\n\nOr open it in Legan and choose “Use a tool”: “Client memo from an email thread”\.\n\nOpen ISS-1 in Legan: https:\S+$/)
})

test('the answer to that question starts one run with the forwarded file and the client’s text', async t => {
  const { s, accountId, computer } = await start(t)
  await receive(s, mail({ id: 'bare-file', subject: 'Fwd: Lease on Pier Street', parts: [{ type: 'text/plain', body: gmail('') }], file: { name: 'lease.txt', text: 'Clause 4' } }))
  const asked = s.platform.mail.sent.at(-1)
  assert.equal(await runCount(s, accountId), 0)
  await receive(s, mail({ id: 'then', to: asked?.replyTo ?? '', subject: 'Re: Fwd: Lease on Pier Street', headers: [`In-Reply-To: ${asked?.headers?.['Message-ID']}`], parts: [{ type: 'text/plain', body: 'Summarise it.' }] }), asked?.replyTo)
  assert.equal((await issues(s, accountId)).length, 1)
  assert.equal(await runCount(s, accountId), 1)
  const [spec] = await computer.claim()
  assert.ok(spec)
  assert.deepEqual(spec.inputs.map(i => i.path), ['inputs/lease.txt'])
  assert.equal((await view(s, accountId, spec.id)).message, 'Summarise it.')
  wholeClient(spec.prompt)
})

test('a bare forward to an item that exists waits there, and rides along with the next words', async t => {
  const { s, accountId, computer } = await start(t)
  await receive(s, Buffer.from(NEW, 'latin1'))
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.finish(first, 'Reviewed.')
  await drain(s)
  const address = s.platform.mail.sent.at(-1)?.replyTo ?? ''
  await receive(s, mail({ id: 'bare-item', to: address, subject: 'Fwd: Lease on Pier Street', parts: [{ type: 'text/plain', body: outlook('') }], file: { name: 'lease.txt', text: 'Clause 4' } }), address)
  assert.equal(await runCount(s, accountId), 1)
  assert.match(s.platform.mail.sent.at(-1)?.text ?? '', /^Legan added this to ISS-1 .* What should Legan do with it\?/)

  for (const [id, words] of [['words-1', 'Compare the two.'], ['words-2', 'Now shorter.']] as const) {
    await receive(s, mail({ id, to: address, subject: 'Re: Lease', parts: [{ type: 'text/plain', body: words }] }), address)
    const [spec] = await computer.claim()
    assert.ok(spec)
    const { message } = await view(s, accountId, spec.id)
    if (id === 'words-1') {
      wholeClient(message)
      assert.match(message, /Compare the two\.$/)
      assert.ok(spec.inputs.some(i => i.path === 'inputs/lease.txt'))
      const kept = (await comments(s, accountId)).find(c => String(c['text']).includes(CLIENT_LINES[0]!))
      assert.equal(kept?.['run'], spec.id)
    } else assert.equal(message, words, 'it rides along once')
    await computer.finish(spec, 'Done.')
    await drain(s)
  }
})

test('a blank answer to Legan’s question asks again and does not answer the run', async t => {
  const { s, accountId, computer } = await start(t)
  await receive(s, Buffer.from(NEW, 'latin1'))
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.ask(first, 'Which year?')
  await drain(s)
  const asked = s.platform.mail.sent.at(-1)
  await receive(s, mail({ id: 'blank-answer', to: asked?.replyTo ?? '', subject: 'Re: Lease', headers: [`In-Reply-To: ${asked?.headers?.['Message-ID']}`], parts: [{ type: 'text/plain', body: '\n\nOn Tue, Dec 15, 2026 at 1:40 PM Legan <task@in.legan.app> wrote:\n> Which year?\n' }] }), asked?.replyTo)
  assert.equal(await runCount(s, accountId), 1)
  assert.equal((await view(s, accountId, first.id)).state, 'waiting_input')
})

const ofType = (type: string) => (raw: Uint8Array) => Buffer.from(Buffer.from(raw).toString().replace('Content-Type: multipart/alternative', `Content-Type: ${type}`))

test('an automatic mail starts nothing, as a new request and as a reply', async t => {
  const { s, accountId, computer } = await start(t)
  await receive(s, Buffer.from(NEW, 'latin1'))
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.finish(first, 'Reviewed.')
  await drain(s)
  const sent = s.platform.mail.sent.at(-1)
  const kept = async () => [(await issues(s, accountId)).length, await runCount(s, accountId), (await comments(s, accountId)).length, s.platform.mail.sent.length]
  const before = await kept()
  const build = (id: string, headers: string[], reply: boolean) => mail({ id, subject: 'Re: Lease', headers: [...headers, ...(reply ? [`In-Reply-To: ${sent?.headers?.['Message-ID']}`] : [])], ...(reply && { to: sent?.replyTo ?? '' }), parts: [{ type: 'text/plain', body: 'Please book the room.' }] })
  type Kind = [string, string[], (raw: Uint8Array) => Uint8Array]
  const kinds: Kind[] = [
    ...['Auto-Submitted: auto-replied', 'Precedence: bulk', 'X-Autoreply: yes', 'List-Id: <team.example>', 'Return-Path: <>', 'Return-Path:   <>  '].map((header): Kind => [header, [header], raw => raw]),
    ...['multipart/report; report-type=delivery-status', 'multipart/report; report-type=disposition-notification', 'Multipart/Report'].map((type): Kind => [type, [], ofType(type)]),
  ]
  for (const [i, [name, headers, made]] of kinds.entries()) for (const reply of [false, true]) {
    const { status, reason } = await receive(s, made(build(`auto-${i}-${reply}`, headers, reply)), reply ? sent?.replyTo : undefined)
    assert.deepEqual([status, reason], ['ignored', 'automatic'], name)
  }
  assert.deepEqual(await kept(), before)

  await receive(s, build('by-hand', ['Auto-Submitted: no', 'Return-Path: <an@khachhang.vn>'], true), sent?.replyTo)
  assert.equal(await runCount(s, accountId), 2, 'a reply by a person starts work')
  await receive(s, build('by-hand-too', [], false))
  assert.equal((await issues(s, accountId)).length, 2, 'a new request by a person makes an issue')
})

test('a file alone starts nothing, and a subject the person wrote is their words', async t => {
  const { s, accountId } = await start(t)
  const file = { name: 'lease.txt', text: 'Clause 4' }
  await receive(s, mail({ id: 'file-1', parts: [{ type: 'text/plain', body: '' }], file }))
  await receive(s, mail({ id: 'file-2', subject: 'lease.txt', parts: [{ type: 'text/plain', body: 'Sent from my iPhone' }], file }))
  assert.equal(await runCount(s, accountId), 0)
  await receive(s, mail({ id: 'file-3', subject: 'Summarise this lease', parts: [{ type: 'text/plain', body: '' }], file }))
  assert.equal(await runCount(s, accountId), 1)
  assert.equal((await issues(s, accountId)).length, 3)
})

const stranger = (id: string, address: string, to: string, headers: string[] = []) =>
  mail({ id, from: `Client <${address}>`, domain: 'northwind-legal.example', to, headers, subject: 'Lease', parts: [{ type: 'text/plain', body: 'Can he do that?' }] })

test('a stranger gets the answer only when their mail names Legan’s address in To or Cc', async t => {
  const { s } = await start(t)
  const reason = async (raw: Uint8Array) => (await receive(s, raw)).reason
  assert.equal(await reason(stranger('auto-1', 'mara@northwind-legal.example', 'An Nguyen <an@khachhang.vn>')), 'unknown_sender')
  assert.equal(await reason(stranger('auto-2', 'tom@northwind-legal.example', '"task@in.legan.app" <an@khachhang.vn>')), 'unknown_sender')
  assert.equal(s.platform.mail.sent.length, 0, 'a rule in the person’s mailbox passed these on, so the client hears nothing')
  await reason(stranger('to-1', 'lee@northwind-legal.example', 'Legan <TASK@in.legan.app>'))
  await reason(stranger('cc-1', 'kim@northwind-legal.example', 'An Nguyen <an@khachhang.vn>', ['Cc: team: "Quill, Mara" <mara@northwind-legal.example>, task@in.legan.app;']))
  assert.deepEqual(s.platform.mail.sent.map(m => m.to), ['lee@northwind-legal.example', 'kim@northwind-legal.example'])
})

const LINE = '________________________________'
const HEADERS = 'From: Lena Moss <lena@example.com>\nSent: Monday, December 14, 2026 9:12 AM\nTo: Theo Park <theo@example.com>\nSubject: Garden gate'
const FORWARD = `${HEADERS}\n\nThe gate does not close.\nLena`
const outlookOnTheWeb = `<html><body><div id="appendonsend"></div><hr style="display:inline-block;width:98%" tabindex="-1"><div id="divRplyFwdMsg" dir="ltr">${HEADERS.split('\n').map(line => line.replace(/^(\w+:)/, '<b>$1</b>').replace(/<(\w+@[^>]+)>/, '&lt;$1&gt;')).join('<br>')}<div>&nbsp;</div></div><div><p>The gate does not close.<br>Lena</p></div></body></html>`
const theo = { from: 'Theo Park <theo@example.com>', domain: 'example.com' }

async function startTheo(t: Parameters<typeof setup>[0]) {
  const s = await setup(t)
  const { accountId } = await signIn(s, 'theo@example.com')
  s.platform.mail.sent.length = 0
  return { s, accountId }
}

for (const [name, body, description] of [
  ['Outlook in plain text', { type: 'text/plain', body: `\n\n${LINE}\n${FORWARD}\n` }, FORWARD],
  ['Outlook in plain text, with a blank line below the line', { type: 'text/plain', body: `${LINE}\n\n${FORWARD}\n` }, FORWARD],
  ['Outlook in HTML', { type: 'text/html', body: outlookOnTheWeb }, FORWARD],
  ['Outlook with words above the line', { type: 'text/plain', body: `Draft an answer.\n\n${LINE}\n${FORWARD}\n` }, `Draft an answer.\n\n${LINE}\n${FORWARD}`],
  ['a person who wrote a line of underscores and no headers', { type: 'text/plain', body: `${LINE}\nFix the gate.\n` }, `${LINE}\nFix the gate.`],
  ['a person who wrote between the line and the headers', { type: 'text/plain', body: `${LINE}\nFix the gate.\n\n${FORWARD}\n` }, `${LINE}\nFix the gate.\n\n${FORWARD}`],
  ['a person whose first line has digits between the dashes', { type: 'text/plain', body: `--- 2026 ---\n${FORWARD}\n` }, `--- 2026 ---\n${FORWARD}`],
  ['Gmail, whose line says that the mail was forwarded', { type: 'text/plain', body: `---------- Forwarded message ---------\n${FORWARD}\n` }, `---------- Forwarded message ---------\n${FORWARD}`],
] satisfies [string, Part, string][]) {
  test(`the description leaves out only a line that stands first, right above the forwarded headers: ${name}`, async t => {
    const { s, accountId } = await startTheo(t)
    await receive(s, mail({ id: 'line-1', ...theo, subject: 'FW: Garden gate', parts: [body] }))
    const [issue] = await issues(s, accountId)
    assert.equal(issue?.title, 'Garden gate')
    assert.equal(issue?.description, description)
  })
}

test('leaving out the line changes the words of the issue and nothing else that Legan keeps or decides', async t => {
  const { s, accountId } = await startTheo(t)
  const text = `${LINE}\n${FORWARD}`
  const parts: Part[] = [{ type: 'text/plain', body: text }]
  await receive(s, mail({ id: 'kept-1', ...theo, parts }))
  const [issue] = await issues(s, accountId)
  assert.equal(issue?.title, 'From: Lena Moss <lena@example.com>')
  assert.equal(issue?.description, FORWARD)
  assert.equal((issue as Record<string, unknown> | undefined)?.['outside'], true)
  assert.equal(await runCount(s, accountId), 0, 'a forward with no words of the person still starts nothing')
  const { rows } = await s.platform.db.query<{ text: string; fingerprint: string }>("select payload->'parsed'->>'text' as text, fingerprint from channels_inbound")
  assert.equal(rows[0]?.text.trim(), text)
  assert.equal(rows[0]?.fingerprint, createHash('sha256').update(JSON.stringify([null, '', text, []])).digest('hex'), 'a mail that came before the line was left out is still recognised')

  await receive(s, mail({ id: 'kept-2', ...theo, parts }))
  assert.equal((await issues(s, accountId)).length, 1)
  assert.match(s.platform.mail.sent.at(-1)?.text ?? '', /^You already sent this\. It is ISS-1 /)
})

test('when Legan could not read an Outlook forward without a subject, its message does not name the line', async t => {
  const { s } = await startTheo(t)
  await sendEmail(s, mail({ id: 'unread-1', ...theo, parts: [{ type: 'text/plain', body: `${LINE}\n${FORWARD}` }] }))
  await s.platform.db.query('update channels_inbound set attempts = $1', [MAX_CLAIM_ATTEMPTS])
  while (await s.handle.processNext()) {}
  await drain(s)
  assert.deepEqual(s.platform.mail.sent.map(m => m.text), ['I could not read your message about “From: Lena Moss <lena@example.com>”. Please send it again.'])
})
