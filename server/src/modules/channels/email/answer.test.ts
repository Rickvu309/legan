import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answerLength, mayHide } from './answer.ts'
import { headerFields, parseEmail, questionAddress, recipient, withoutQuestionPart } from './email.ts'
import { stripQuoted } from '../text.ts'

const DOMAIN = 'in.legan.app'
const ASKED = { subject: 'Re: Client memo', text: 'Legan has a question about ABC-12 (Client memo):\n\nI can shorten the history or drop the annex.\n\nWhich one do you want?\n\nReply to this message with your answer.' }
const QUOTE = `\n\nOn Tue, Dec 15, 2026 at 1:40 PM Legan <task@in.legan.app> wrote:\n${ASKED.text.split('\n').map(line => `> ${line}`).join('\n')}`

type Mail = { subject?: string; headers?: string[]; text?: string | null; html?: string; more?: string[] }

async function answerOf({ subject = 'Re: Client memo', headers = ['In-Reply-To: <0100-a@email.amazonses.com>'], text = `Drop the annex.${QUOTE}`, html, more = [] }: Mail): Promise<string> {
  const shown = [...(text === null ? [] : [`Content-Type: text/plain; charset=utf-8\n\n${text}`]), ...(html === undefined ? [] : [`Content-Type: text/html; charset=utf-8\n\n${html}`])]
  const parts = [`Content-Type: multipart/alternative; boundary=a\n\n${shown.map(part => `--a\n${part}\n`).join('')}--a--`, ...more]
  const raw = Buffer.from([`From: An <an@khachhang.vn>\nTo: x@${DOMAIN}\nSubject: ${subject}\nMessage-ID: <1@khachhang.vn>`, ...headers, `MIME-Version: 1.0\nContent-Type: multipart/mixed; boundary=b\n\n${parts.map(part => `--b\n${part}\n`).join('')}--b--\n`].join('\n').replace(/\n/g, '\r\n'))
  const mail = await parseEmail(raw, headerFields(raw))
  const said = stripQuoted(mail.text)
  return said.slice(0, await answerLength(mail, raw, said, ASKED, DOMAIN))
}

const page = (own: string) => `<html><body><div dir="ltr">${own}</div><br><div class="gmail_quote"><div class="gmail_attr">On Tue, Dec 15, 2026 at 1:40 PM Legan &lt;task@in.legan.app&gt; wrote:</div><blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204)">${ASKED.text.replace(/\n/g, '<br>')}</blockquote></div></body></html>`

test('what stands above the quoted question is the answer', async () => {
  assert.equal(await answerOf({}), 'Drop the annex.')
  assert.equal(await answerOf({ text: 'Drop the annex.' }), 'Drop the annex.', 'also when the person deleted the quote')
  assert.equal(await answerOf({ text: `Drop the annex.\n\nThe history stays.${QUOTE}` }), 'Drop the annex.\n\nThe history stays.')
  assert.equal(await answerOf({ html: page('Drop the <b>annex</b>.') }), 'Drop the annex.')
  assert.equal(await answerOf({ text: null, html: page('Drop the annex. ❤️') }), 'Drop the annex. ❤️')
  const outlook = `<html><head><style type="text/css" style="display:none;"> P {margin-top:0;margin-bottom:0;} </style><style><!-- /* Font Definitions */ @font-face {font-family:"Cambria Math";} p.MsoNormal {margin:0in; font-size:11.0pt;} --></style></head><body lang=EN-US><div class=WordSection1><p class=MsoNormal><span style='font-size:11.0pt;color:#1F497D'>Drop the annex.<o:p></o:p></span></p><div style='border:none;border-top:solid #E1E1E1 1.0pt;padding:3.0pt 0in 0in 0in'><p class=MsoNormal><b>From:</b> Legan &lt;task@in.legan.app&gt;<br><b>Sent:</b> Tuesday, December 15, 2026 1:40 PM<br><b>To:</b> An<br><b>Subject:</b> Re: Client memo<o:p></o:p></p></div><p class=MsoNormal>Which one do you want?</p></div></body></html>`
  assert.equal(await answerOf({ text: null, html: outlook }), 'Drop the annex.')
})

test('the subject may gain reply prefixes in any language, and nothing else', async () => {
  for (const subject of ['Re: Re: Client memo', 'AW: Client memo', 'SV: Re: Client memo', 'Trả lời: Re: Client memo', '回复：Client memo', 'Re[2]: Client memo', 'client memo'.replace('c', 'C')]) assert.equal(await answerOf({ subject }), 'Drop the annex.', subject)
  for (const subject of ['Fwd: Re: Client memo', 'FW: Client memo', 'WG: Client memo', 'TR: Client memo', 'Re: Client mem', 'Re: Client memo and more', 'Automatic reply: Client memo', '']) assert.equal(await answerOf({ subject }), '', subject)
})

test('a mail that a program sent, or that names no mail, is not an answer', async () => {
  const cites = 'In-Reply-To: <0100-a@email.amazonses.com>'
  assert.equal(await answerOf({ headers: [cites, 'Auto-Submitted: no'] }), 'Drop the annex.')
  for (const header of ['Auto-Submitted: auto-replied', 'Auto-Submitted: auto-generated', 'Precedence: bulk', 'Precedence: junk', 'Precedence: auto_reply', 'X-Autoreply: yes', 'X-Autorespond: yes', 'X-Auto-Response-Suppress: All', 'List-Id: <a.b>', 'List-Unsubscribe: <https://a.example>', 'Return-Path: <>']) assert.equal(await answerOf({ headers: [cites, header] }), '', header)
  assert.equal(await answerOf({ headers: [] }), '')
  assert.equal(await answerOf({ headers: ['References: <0100-a@email.amazonses.com>'] }), '', 'References do not count')
})

test('a mail whose quote cannot be told apart is not an answer', async () => {
  for (const [name, text] of [
    ['only a quote', QUOTE],
    ['words below the quote', `${QUOTE}\n\nDrop the annex.`],
    ['no sign before the quoted lines', `Drop the annex.\n\n${ASKED.text}`],
    ['a header in a language nobody knows', `Drop the annex.\n\nQvx: Legan\nWqr: An\n\n${ASKED.text}`],
    ['another sign before the quoted lines', `Drop the annex.\n\n${ASKED.text.split('\n').map(line => `| ${line}`).join('\n')}`],
    ['the address of Legan', 'Drop the annex.\n\nLegan <task@in.legan.app>'],
    ['the words of the question', 'I can shorten the history myself, so drop the annex.'],
    ['only a signature', `-- \nAn${QUOTE}`],
  ] as const) assert.equal(await answerOf({ text }), '', name)
})

test('the text of an answer is compared with the page of the mail', async () => {
  const styled = (style: string) => page(`Drop the annex. <span style="${style}">Keep the logo.</span>`)
  for (const style of ['display:none', 'display : none !important', 'visibility:hidden', 'opacity:0', 'font-size:0', 'font-size:0px;', 'font-size:1px', 'font-size:0.5pt', 'max-height:0;overflow:hidden', 'width:0px', 'mso-hide:all', 'color:#fff', 'color:#FFFFFF', 'color:white', 'color:rgb(255, 255, 255)', 'color:rgba(0,0,0,0.01)', 'color:transparent', 'text-indent:-9999px', 'position:absolute;left:-9999px', 'clip:rect(0 0 0 0)', 'transform:scale(0)', 'd\\69splay:none', 'display&#58;none', 'dis/**/play:none']) {
    assert.equal(await answerOf({ text: `Drop the annex. Keep the logo.${QUOTE}`, html: styled(style) }), '', style)
    assert.equal(await answerOf({ text: null, html: styled(style) }), '', `${style}, with no plain text`)
  }
  for (const html of [page('Drop the annex. <span hidden>Keep the logo.</span>'), page('Drop the annex. <font color="white">Keep the logo.</font>'), `<style>.a{display:none}</style>${page('Drop the annex. <span class="a">Keep the logo.</span>')}`, page('Drop the annex. <noscript>Keep the logo.</noscript>')]) {
    assert.equal(await answerOf({ text: `Drop the annex. Keep the logo.${QUOTE}`, html }), '')
  }
  assert.equal(await answerOf({ text: `Drop the annex. Keep the logo.${QUOTE}`, html: page('Drop the annex.') }), '', 'the page a person sees decides')
  for (const style of ['color:#1F497D;font-size:11.0pt', 'color:rgb(34,34,34);border-width:0', 'line-height:1.5;font-size:0.9em', 'background-color:white', 'opacity:1;width:100%;height:0.5in']) assert.equal(mayHide(styled(style)), false, style)
  assert.equal(await answerOf({ text: `Drop the annex.\u{E0041}\u{E0042}${QUOTE}` }), '')
  assert.equal(await answerOf({ text: `Drop the\u200b annex.${QUOTE}` }), '')
})

test('a file or a forwarded mail in the mail is not part of the answer', async () => {
  const file = 'Content-Type: text/csv; name="a.csv"\nContent-Disposition: attachment; filename="a.csv"\n\nKeep the logo.'
  assert.equal(await answerOf({ more: [file] }), 'Drop the annex.')
  assert.equal(await answerOf({ more: ['Content-Type: text/plain; charset=utf-8\n\nKeep the logo.'] }), '')
  assert.equal(await answerOf({ more: ['Content-Type: message/rfc822\n\nSubject: Logo\n\nKeep the logo.'] }), '')
})

test('a question has a reply address of its own that fits in a mail, and its work is found with or without that part', () => {
  const work = `task+w-${'a'.repeat(16)}@${DOMAIN}`
  const one = questionAddress(work)
  assert.match(one, /^task\+w-a{16}-[a-z2-7]{32}@in\.legan\.app$/)
  assert.ok(one.indexOf('@') <= 64)
  assert.notEqual(questionAddress(work), one)
  for (const address of [`task@${DOMAIN}`, `task+n@${DOMAIN}`, `task+v-${'a'.repeat(16)}@${DOMAIN}`, one]) assert.equal(questionAddress(address), address, 'only the address of work gets a part')
  for (const address of [work, one, one.toUpperCase(), work.replace('@', '-@'), work.replace('@', '-x_9@')]) assert.deepEqual(recipient(address, DOMAIN), { kind: 'reply', token: 'a'.repeat(16) }, address)
  for (const address of [`task+w-short-${'b'.repeat(32)}@${DOMAIN}`, `task+v-${'a'.repeat(16)}-b@${DOMAIN}`, one.replace(DOMAIN, 'legan.app')]) assert.deepEqual(recipient(address, DOMAIN), { kind: 'other' }, address)
  assert.equal(withoutQuestionPart(`To: ${one}, ${one.toUpperCase()}.`, DOMAIN), `To: ${work}, TASK+W-${'A'.repeat(16)}@IN.LEGAN.APP.`)
})
