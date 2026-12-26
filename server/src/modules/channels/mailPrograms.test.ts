import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { runner, sendEmail, setup, signIn, type Setup } from './testing/support.ts'

const ME = 'an@studio.example'
const NAME = 'An Nguyen'
const TASK = 'task@in.legan.app'

type Answered = { id: string; earlier: string[] }
type Written = { to: string; subject: string; words: string; answers?: Answered }
type Program = { name: string; write: (mail: Written) => string[] }

const base64 = (text: string) => Buffer.from(text).toString('base64')
const arrived = (host: string, address: string) => [
  `Return-Path: <${ME}>`,
  `Received: from ${host} (${address})`,
  '        by mx.example.net with ESMTPS id 7f3a21c09b; Tue, 15 Dec 2026 02:12:04 +0000',
  `Authentication-Results: mx.cloudflare.net; dkim=pass header.d=studio.example header.s=s1; spf=pass smtp.mailfrom=${ME}; dmarc=pass header.from=studio.example`,
]
const signed = (label: string, names: string) => [`${label}: v=1; a=rsa-sha256; c=relaxed/relaxed;`, '        d=studio.example; s=s1; t=1797300724; x=1797905524;', `        h=${names};`, '        bh=aW52ZW50ZWQtYm9keS1oYXNo;', '        b=aW52ZW50ZWQtc2lnbmF0dXJl']
const both = (boundary: string, plain: string[], page: string[]) => [`--${boundary}`, ...plain, '', `--${boundary}`, ...page, '', `--${boundary}--`]

const wrote = 'On Tue, Dec 15, 2026 at 9:30 AM Legan <task@in.legan.app> wrote:'
const quoted = 'I read the lease.'

const gmail = (divided: string, page: string) => ({ to, subject, words, answers }: Written) => [
  ...arrived('mail-lj1-f181.example.com', '192.0.2.181'),
  'Received: by mail-lj1-f181.example.com with SMTP id 38308e7fff4ca-30761be8fa8so1.2',
  '        for <task@in.legan.app>; Mon, 14 Dec 2026 18:12:03 -0800 (PST)',
  ...signed('DKIM-Signature', 'to:subject:message-id:date:from:mime-version:from:to:cc:subject'),
  ...signed('X-Google-DKIM-Signature', 'to:subject:message-id:date:from:mime-version:x-gm-message-state'),
  'X-Gm-Message-State: AOJu0Yaaaabbbbccccddddeeeeffffgggghhhhiiiijjjjkkkkllllmmmmnnnn',
  'X-Google-Smtp-Source: AGHT+IGaaaabbbbccccddddeeeeffffgggghhhhiiiijjjjkkkkllllmmmm',
  'X-Received: by 2002:db8:651c:1541:: with SMTP id 38308e7fff4ca-30761be8fa8mr1.2.1797300723456;',
  '        Mon, 14 Dec 2026 18:12:03 -0800 (PST)',
  'MIME-Version: 1.0',
  ...(answers ? [`References: ${[...answers.earlier, answers.id].join(' ')}`, `In-Reply-To: ${answers.id}`] : []),
  `From: ${NAME} <${ME}>`,
  'Date: Tue, 15 Dec 2026 09:12:03 +0700',
  `Message-ID: <CAK${answers ? 'reply' : 'first'}Zp4s7Q@mail.example.com>`,
  `Subject: ${subject}`,
  `To: ${to}`,
  `Content-Type: multipart/alternative; boundary="${divided}"`,
  '',
  ...both(divided, ['Content-Type: text/plain; charset="UTF-8"', '', words, ...(answers ? ['', wrote, '', `> ${quoted}`] : [])], ['Content-Type: text/html; charset="UTF-8"', 'Content-Transfer-Encoding: quoted-printable', '', `<div dir=3D"${page}">${words}</div>${answers ? `<br><div class=3D"gmail_quote"><div dir=3D"ltr" class=3D"gmail_attr">${wrote.replace(/[<>]/g, '')}<br></div><blockquote class=3D"gmail_quote">${quoted}</blockquote></div>` : ''}`]),
]

const outlookHead = (sent: string) => ['', '', '________________________________', 'From: Legan <task@in.legan.app>', `Sent: ${sent}`, `To: ${NAME} <${ME}>`, 'Subject: Lease', '', quoted]

const outlookDesktop = ({ to, subject, words, answers }: Written) => [
  ...arrived('smtp.studio.example', '198.51.100.7'),
  `From: "${NAME}" <${ME}>`,
  `To: <${to}>`,
  ...(answers ? [`References: ${[...answers.earlier, answers.id].join(' ')}`, `In-Reply-To: ${answers.id}`] : []),
  `Subject: ${subject}`,
  'Date: Tue, 15 Dec 2026 09:12:03 +0700',
  `Message-ID: <00${answers ? '2' : '1'}a01dc6d6f$5c3f1b10$14b55130$@studio.example>`,
  'MIME-Version: 1.0',
  'Content-Type: multipart/alternative;',
  '\tboundary="----=_NextPart_000_000B_01DC6D6F.5C3F1B10"',
  'X-Mailer: Microsoft Outlook 16.0',
  'Thread-Index: AQHcbW9jAAAAAAAAAAAAAAAAAAAAAA==',
  'Content-Language: en-us',
  '',
  'This is a multipart message in MIME format.',
  '',
  ...both('----=_NextPart_000_000B_01DC6D6F.5C3F1B10', ['Content-Type: text/plain;', '\tcharset="utf-8"', 'Content-Transfer-Encoding: base64', '', base64([words, ...(answers ? outlookHead('Tuesday, December 15, 2026 9:30 AM') : [])].join('\r\n'))], ['Content-Type: text/html;', '\tcharset="utf-8"', 'Content-Transfer-Encoding: base64', '', base64(`<html xmlns:o="urn:schemas-microsoft-com:office:office"><body lang=EN-US><div class=WordSection1><p class=MsoNormal>${words}<o:p></o:p></p></div></body></html>`)]),
]

const OUTER = '_004_SY4PR01MB6789AAAABBBBCCCCDDDDEEEESY4PR01MB6789ausp_'
const INNER = '_000_SY4PR01MB6789AAAABBBBCCCCDDDDEEEESY4PR01MB6789ausp_'

const outlookWeb = ({ to, subject, words, answers }: Written) => {
  const body = both(INNER, ['Content-Type: text/plain; charset="iso-8859-1"', 'Content-Transfer-Encoding: quoted-printable', '', words, ...(answers ? outlookHead('Tuesday, December 15, 2026 9:30 AM') : [])], ['Content-Type: text/html; charset="iso-8859-1"', 'Content-Transfer-Encoding: quoted-printable', '', `<html><body dir=3D"ltr"><div class=3D"elementToProof">${words}</div></body></html>`])
  return [
    ...arrived('mail-australiaeast.example.com', '203.0.113.27'),
    ...signed('DKIM-Signature', 'From:Date:Subject:Message-ID:Content-Type:MIME-Version:X-MS-Exchange-SenderADCheck'),
    'Received: from SY4PR01MB6789.prod.example.com (2001:db8:10:1b1::9)',
    ' by SY4PR01MB1234.prod.example.com (2001:db8:10:1b2::8) with Microsoft SMTP',
    ' Server; Tue, 15 Dec 2026 02:12:03 +0000',
    `From: ${NAME} <${ME}>`,
    `To: ${to.startsWith('task@') ? `"${to}" <${to}>` : `Legan <${to}>`}`,
    `Subject: ${subject}`,
    'Thread-Topic: Lease',
    'Thread-Index: AQHcbW9jAAAAAAAAAAAAAAAAAAAAAA==',
    'Date: Tue, 15 Dec 2026 02:12:03 +0000',
    'Message-ID:',
    ` <SY4PR01MB6789${answers ? 'REPLY' : 'FIRST'}AAAA@SY4PR01MB6789.prod.example.com>`,
    ...(answers ? [`References: ${[...answers.earlier, answers.id].join('\r\n ')}`, `In-Reply-To: ${answers.id}`] : []),
    'Accept-Language: en-US',
    'Content-Language: en-US',
    `X-MS-Has-Attach: ${answers ? '' : 'yes'}`,
    'X-MS-TNEF-Correlator:',
    'x-ms-publictraffictype: Email',
    'x-ms-traffictypediagnostic: SY4PR01MB6789:EE_|SY4PR01MB1234:EE_',
    ...(answers
      ? ['Content-Type: multipart/alternative;', `\tboundary="${INNER}"`, 'MIME-Version: 1.0', '', ...body]
      : [
          'Content-Type: multipart/mixed;',
          `\tboundary="${OUTER}"`,
          'MIME-Version: 1.0',
          '',
          `--${OUTER}`,
          'Content-Type: multipart/alternative;',
          `\tboundary="${INNER}"`,
          '',
          ...body,
          '',
          `--${OUTER}`,
          'Content-Type: text/plain; name="lease.txt"',
          'Content-Description: lease.txt',
          'Content-Disposition: attachment; filename="lease.txt"; size=22;',
          '\tcreation-date="Tue, 15 Dec 2026 02:11:06 GMT";',
          '\tmodification-date="Tue, 15 Dec 2026 02:11:28 GMT"',
          'Content-Transfer-Encoding: base64',
          '',
          base64('Clause 4: sixty days.\n'),
          '',
          `--${OUTER}--`,
        ]),
  ]
}

const appleMac = ({ to, subject, words, answers }: Written) => [
  ...arrived('smtpclient.studio.example', '198.51.100.8'),
  `From: ${NAME} <${ME}>`,
  ...(answers ? ['Content-Type: multipart/alternative;', '\tboundary="Apple-Mail=_7E0C4B52-1111-4A9B-8C1F-000000000001"'] : ['Content-Type: text/plain;', '\tcharset=utf-8', 'Content-Transfer-Encoding: quoted-printable']),
  'Mime-Version: 1.0 (Mac OS X Mail 16.0 \\(3826.400.131.1.6\\))',
  `Subject: ${subject}`,
  'Date: Tue, 15 Dec 2026 09:12:03 +0700',
  ...(answers ? [`References: ${[...answers.earlier, answers.id].join('\r\n ')}`] : []),
  `To: ${to}`,
  ...(answers ? [`In-Reply-To: ${answers.id}`] : []),
  `Message-Id: <${answers ? 'B' : 'A'}7E0C4B5-2222-4A9B-8C1F-000000000002@studio.example>`,
  'X-Mailer: Apple Mail (2.3826.400.131.1.6)',
  '',
  ...(answers
    ? ['', ...both('Apple-Mail=_7E0C4B52-1111-4A9B-8C1F-000000000001', ['Content-Transfer-Encoding: 7bit', 'Content-Type: text/plain;', '\tcharset=us-ascii', '', words, '', '> On 15 Dec 2026, at 9:30 AM, Legan <task@in.legan.app> wrote:', '> ', `> ${quoted}`], ['Content-Transfer-Encoding: 7bit', 'Content-Type: text/html;', '\tcharset=us-ascii', '', `<html aria-label="message body"><head></head><body>${words}<br><div><br><blockquote type="cite"><div>On 15 Dec 2026, at 9:30 AM, Legan &lt;task@in.legan.app&gt; wrote:</div><br><div>${quoted}</div></blockquote></div></body></html>`])]
    : [words]),
]

const appleIphone = ({ to, subject, words, answers }: Written) => [
  ...arrived('smtpclient.studio.example', '198.51.100.9'),
  'Content-Type: text/plain; charset=us-ascii',
  'Content-Transfer-Encoding: quoted-printable',
  `From: ${NAME} <${ME}>`,
  'Mime-Version: 1.0 (1.0)',
  `Subject: ${subject}`,
  'Date: Tue, 15 Dec 2026 09:12:03 +0700',
  `Message-Id: <${answers ? 'D' : 'C'}7E0C4B5-3333-4A9B-8C1F-000000000003@studio.example>`,
  ...(answers ? [`References: ${answers.id}`, `In-Reply-To: ${answers.id}`] : []),
  `To: ${to}`,
  'X-Mailer: iPhone Mail (23B85)',
  '',
  words,
  '',
  'Sent from my iPhone',
  ...(answers ? ['', '> On 15 Dec 2026, at 9:30 AM, Legan <task@in.legan.app> wrote:', '> ', `> ${quoted}`] : []),
]

const mailService = ({ to, subject, words, answers }: Written) => [
  'Received: from a8-31.smtp-out.example.com (192.0.2.31)',
  '        by mx.example.net with ESMTPS id 5d1c90e47a; Tue, 15 Dec 2026 02:12:04 +0000',
  'ARC-Seal: i=1; a=rsa-sha256; s=arc1; d=example.net; cv=none; b=aW52ZW50ZWQtc2VhbA==',
  ...signed('ARC-Message-Signature', 'from:to:subject:message-id:date:mime-version:content-type').map((line, i) => (i ? line : line.replace('v=1', 'i=1'))),
  'ARC-Authentication-Results: i=1; mx.example.net; dkim=pass header.d=studio.example header.s=s1; spf=pass smtp.mailfrom=bounce@send.studio.example; dmarc=pass header.from=studio.example',
  'Received-SPF: pass (mx.example.net: domain of bounce@send.studio.example designates 192.0.2.31 as permitted sender)',
  'Authentication-Results: mx.cloudflare.net; dkim=pass header.d=studio.example header.s=s1; dkim=pass header.d=example.com header.s=s2; spf=pass smtp.mailfrom=bounce@send.studio.example; dmarc=pass header.from=studio.example',
  'X-CF-SpamH-Score: 0',
  ...signed('DKIM-Signature', 'From:To:Subject:Message-ID:Content-Transfer-Encoding:Date:MIME-Version:Content-Type'),
  ...signed('DKIM-Signature', 'From:To:Subject:Message-ID:Content-Transfer-Encoding:Date:MIME-Version:Content-Type:Feedback-ID').map(line => line.replace('d=studio.example; s=s1', 'd=example.com; s=s2')),
  `From: ${NAME} <${ME}>`,
  `To: ${to}`,
  `Subject: ${subject}`,
  `Message-ID: <0100${answers ? 'reply' : 'first'}-4444-4a9b-8c1f-000000000004-000000@mail.example.com>`,
  ...(answers ? [`In-Reply-To: ${answers.id}`, `References: ${[...answers.earlier, answers.id].join(' ')}`] : []),
  'Content-Transfer-Encoding: 7bit',
  'Date: Tue, 15 Dec 2026 02:12:03 +0000',
  'MIME-Version: 1.0',
  'Content-Type: text/plain; charset=utf-8',
  'Feedback-ID: 1.example.invented:MailService',
  'X-SES-Outgoing: 2026.12.15-192.0.2.31',
  '',
  words,
  ...(answers ? ['', wrote, '', `> ${quoted}`] : []),
]

const PROGRAMS: Program[] = [
  { name: 'Gmail in the browser', write: gmail('0000000000008b3c4d0605f4b2e7', 'ltr') },
  { name: 'Gmail on a phone', write: gmail('000000000000c7d2a10605f4a1b9', 'auto') },
  { name: 'Outlook on the desktop', write: outlookDesktop },
  { name: 'Outlook on the web', write: outlookWeb },
  { name: 'Apple Mail on a Mac', write: appleMac },
  { name: 'Apple Mail on an iPhone', write: appleIphone },
  { name: 'a program that sends through a mail service', write: mailService },
]

const issues = async (s: Setup, accountId: AccountId) => (await s.records.list(accountId, 'issues')).filter(r => !r.deleted).map(r => r.data as { title: string; description: string })

async function receive(s: Setup, lines: string[], to: string) {
  const res = await sendEmail(s, Buffer.from([...lines, ''].join('\r\n')), { to, from: ME })
  const body = (await res.json()) as { status: string; reason: string | null }
  while (await s.handle.processNext()) {}
  await s.platform.outbox.drain()
  return [body.status, body.reason]
}

for (const { name, write } of PROGRAMS) test(`a mail written in ${name} makes an item, and a reply written there goes on with it`, async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, ME)
  s.platform.mail.sent.length = 0
  const computer = await runner(s, accountId)
  await computer.claim()

  assert.deepEqual(await receive(s, write({ to: TASK, subject: 'Lease', words: 'Please read the lease.' }), TASK), ['accepted', null])
  const [item, ...more] = await issues(s, accountId)
  assert.equal(item?.title, 'Lease')
  assert.ok(item.description.includes('Please read the lease.'))
  assert.equal(more.length, 0)
  const [first] = await computer.claim()
  assert.ok(first)
  await computer.finish(first, quoted)
  await s.platform.outbox.drain()

  const sent = s.platform.mail.sent.at(-1)
  assert.ok(sent?.replyTo && sent.headers?.['Message-ID'])
  const answers = { id: sent.headers['Message-ID'], earlier: (sent.headers['References'] ?? '').split(' ').filter(Boolean) }
  assert.deepEqual(await receive(s, write({ to: sent.replyTo, subject: 'Re: Lease', words: 'Please add the dates.', answers }), sent.replyTo), ['accepted', null])
  const [second] = await computer.claim()
  assert.ok(second, 'the reply starts the next run')
  assert.notEqual(second.id, first.id)
  assert.equal((await issues(s, accountId)).length, 1)
  assert.equal((await s.records.list(accountId, 'agentRuns')).length, 2)
})

const plain = (words: string) => ['', words]
const parts = (words: string) => ['', ...both('b1', [TYPE, '', words], ['Content-Type: text/html; charset=utf-8', '', `<p>${words}</p>`])]
const RETURN = `Return-Path: <${ME}>`
const TYPE = 'Content-Type: text/plain; charset=utf-8'

const HEADERS: [string, string[], typeof plain?][] = [
  ['no Return-Path', [TYPE, 'Subject: Lease']],
  ['an empty Return-Path', ['Return-Path:', TYPE, 'Subject: Lease']],
  ['a Return-Path of spaces', ['Return-Path:   ', TYPE, 'Subject: Lease']],
  ['a Return-Path without brackets', [`Return-Path: ${ME}`, TYPE, 'Subject: Lease']],
  ['a Return-Path with a name', [`Return-Path: ${NAME} <${ME}>`, TYPE, 'Subject: Lease']],
  ['two Return-Path lines', [RETURN, 'Return-Path: <an@office.example>', TYPE, 'Subject: Lease']],
  ['two Return-Path lines, the second without an address', [RETURN, 'Return-Path: <>', TYPE, 'Subject: Lease']],
  ['a Return-Path that is a word', ['Return-Path: unknown', TYPE, 'Subject: Lease']],
  ['no Content-Type', [RETURN, 'Subject: Lease']],
  ['an empty Content-Type', [RETURN, 'Content-Type:', 'Subject: Lease']],
  ['a multipart type nobody knows', [RETURN, 'Content-Type: multipart/bundle; boundary="b1"', 'Subject: Lease'], parts],
  ['a multipart type without its second word', [RETURN, 'Content-Type: multipart/; boundary="b1"', 'Subject: Lease'], parts],
  ['a multipart/reported type', [RETURN, 'Content-Type: multipart/reported; boundary="b1"', 'Subject: Lease'], parts],
  ['a multipart/report-x type', [RETURN, 'Content-Type: multipart/report-x; boundary="b1"', 'Subject: Lease'], parts],
  ['a multipart/reports type', [RETURN, 'Content-Type: multipart/reports; boundary="b1"', 'Subject: Lease'], parts],
  ['a Content-Type that is no type', [RETURN, 'Content-Type: letter', 'Subject: Lease']],
  ['no subject', [RETURN, TYPE]],
  ['an empty subject', [RETURN, TYPE, 'Subject:']],
]

test('a mail with a missing, an empty or an unusual header makes an item', async t => {
  const s = await setup(t)
  const { accountId } = await signIn(s, ME)
  for (const [i, [name, headers, body = plain]] of HEADERS.entries()) {
    const raw = ['Authentication-Results: mx.cloudflare.net; dkim=pass header.d=studio.example; dmarc=pass header.from=studio.example', `From: ${NAME} <${ME}>`, `To: ${TASK}`, 'Date: Tue, 15 Dec 2026 09:12:03 +0700', `Message-ID: <header-${i}@studio.example>`, 'MIME-Version: 1.0', ...headers, ...body(`Please read lease ${i + 1}.`)]
    assert.deepEqual(await receive(s, raw, TASK), ['accepted', null], name)
    assert.equal((await issues(s, accountId)).length, i + 1, name)
  }
})
