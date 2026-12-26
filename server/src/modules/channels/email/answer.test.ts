import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answerLength } from './answer.ts'
import { headerFields, parseEmail, questionAddress, recipient, withoutQuestionPart } from './email.ts'
import { mayHide } from './page.ts'
import { REPLIES } from '../testing/replies.ts'
import { stripQuoted } from '../text.ts'
import { saysSomething } from './words.ts'

const DOMAIN = 'in.legan.app'
const ASKED = { subject: 'Re: Client memo', text: 'Legan has a question about ABC-12 (Client memo):\n\nI can shorten the history or drop the annex.\n\nWhich one do you want?\n\nReply to this message with your answer.' }
const QUOTE = `\n\nOn Tue, Dec 15, 2026 at 1:40 PM Legan <task@in.legan.app> wrote:\n${ASKED.text.split('\n').map(line => `> ${line}`).join('\n')}`

type Mail = { subject?: string; headers?: string[]; text?: string | null; html?: string; more?: string[] }

async function answerOf({ subject = 'Re: Client memo', headers = ['In-Reply-To: <0100-a@email.amazonses.com>'], text = `Drop the annex.${QUOTE}`, html, more = [] }: Mail): Promise<string> {
  const shown = [...(text === null ? [] : [`Content-Type: text/plain; charset=utf-8\n\n${text}`]), ...(html === undefined ? [] : [`Content-Type: text/html; charset=utf-8\n\n${html}`])]
  const parts = [...(shown.length ? [`Content-Type: multipart/alternative; boundary=a\n\n${shown.map(part => `--a\n${part}\n`).join('')}--a--`] : []), ...more]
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
  for (const subject of ['Re: Re: Client memo', 'AW: Client memo', 'SV: Re: Client memo', 'Trả lời: Re: Client memo', '回复：Client memo', 'Re[2]: Client memo', 'TL: Client memo', '[EXT] Re: Client memo', 'client memo'.replace('c', 'C')]) assert.equal(await answerOf({ subject }), 'Drop the annex.', subject)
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

test('the lines of a quoted mail are told apart in many languages', async () => {
  for (const from of ['From', 'Từ', 'Von', 'Van', 'De', 'Da', 'Från', 'Fra', 'Od', 'От', 'Lähettäjä', '差出人', '发件人', '寄件者', '보낸 사람', 'Feladó', 'De la', 'Expeditor', 'Από', 'Dari', 'จาก', 'من', 'Kimden', 'Gönderen', 'מאת', 'Від', 'Šalje', 'Nuo', 'Saatja', '寄件人', '发送人', 'Odesílatel', 'Odosielateľ', 'Absender', 'Avsender']) {
    assert.equal(await answerOf({ text: `Drop the annex.\n\n${from}: Mai\nWqr: An\nQvx: 15.12.\n\nKeep the logo.` }), 'Drop the annex.', from)
    assert.equal(await answerOf({ text: `${from}: jutra\nDrop the annex.${QUOTE}` }), `${from}: jutra\nDrop the annex.`, `${from} as the first line of an answer`)
    assert.equal(await answerOf({ text: `${from}: Jakarta\nKe: Bali\nTanggal: 5 Mei` }), '', `${from} in an answer that is a form`)
  }
})

test('a reply that is only a form is still a message', () => {
  for (const from of ['Dari', 'Kimden', 'Expeditor', 'Absender', '寄件人']) assert.equal(saysSomething({ text: `${from}: Jakarta\nKe: Bali\nTanggal: 5 Mei`, subject: 'Re: Client memo', name: 'An', files: [] }), true, from)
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
  for (const style of ['color:#1F497D;font-size:11.0pt', 'color:rgb(34,34,34);border-width:0', 'line-height:1.5;font-size:0.9em', 'background-color:white', 'opacity:1;width:auto']) assert.equal(mayHide(styled(style)), false, style)
  assert.equal(await answerOf({ text: `Drop the annex.\u{E0041}\u{E0042}${QUOTE}` }), '')
  assert.equal(await answerOf({ text: `Drop the\u200b annex.${QUOTE}` }), '')
})

test('a file or a forwarded mail in the mail is not part of the answer', async () => {
  const said = 'Content-Type: text/plain; charset=utf-8\n\nDrop the annex.'
  for (const type of ['plain', 'html']) {
    for (const head of [`text/${type}; name="a.txt"`, `text/${type}; name*0=a; name*1=.txt`, `text/${type}\nContent-Disposition: inline`, `text/${type}\nContent-Disposition: inline; filename="a.txt"`, `text/${type}\nContent-Disposition: inline; filename*=utf-8''a.txt`, `text/${type}; name="a.txt"\nContent-Disposition: inline`, `text/${type}; name="a.txt"\nContent-Disposition: attachment`, `text/${type}\nContent-Disposition: attachment`, `text/${type}\nContent-Description: a.txt`, `(a) text/${type}`]) {
      const part = `Content-Type: ${head}\n\nKeep the logo.`
      assert.equal(await answerOf({ text: 'Drop the annex.', more: [part] }), '', head)
      assert.equal(await answerOf({ text: null, html: '<p>Drop the annex.</p>', more: [part] }), '', `${head}, beside a page`)
      assert.equal(await answerOf({ text: null, more: [said, part] }), '', `${head}, beside a single text`)
    }
    assert.equal(await answerOf({ text: null, more: [`Content-Type: text/${type}; name="a.txt"\n\nKeep the logo.`] }), '', 'a file and nothing else')
  }
  assert.equal(await answerOf({ text: 'Drop the annex.', more: ['X-Part: 1\n\nKeep the logo.'] }), '', 'a part that names no type is text')
  assert.equal(await answerOf({ text: null, more: [said, 'Content-Type: text/html\n\n<p>Drop the annex.</p>'] }), '', 'a text and a page that are not two forms of one body')
  assert.equal(await answerOf({ text: null, more: [said] }), 'Drop the annex.')
  const picture = 'Content-Type: image/png; name="a.png"\nContent-Disposition: inline; filename="a.png"\nContent-Transfer-Encoding: base64\n\niVBORw0KGgo='
  assert.equal(await answerOf({ html: page('Drop the annex.'), more: [picture] }), 'Drop the annex.')
  const file = 'Content-Type: text/csv; name="a.csv"\nContent-Disposition: attachment; filename="a.csv"\n\nKeep the logo.'
  assert.equal(await answerOf({ more: [file] }), 'Drop the annex.')
  assert.equal(await answerOf({ more: ['Content-Type: text/plain; charset=utf-8\n\nKeep the logo.'] }), '')
  assert.equal(await answerOf({ more: ['Content-Type: message/rfc822\n\nSubject: Logo\n\nKeep the logo.'] }), '')
})

const alternatives = (...parts: string[]) => `Content-Type: multipart/alternative; boundary=c\n\n${parts.map(part => `--c\n${part}\n`).join('')}--c--`

test('a mail with more than one body, or whose one body is a file, has no answer', async () => {
  const words = 'Drop the annex.'
  for (const head of ['Content-Disposition: inline; filename="a.txt"', 'Content-Disposition: attachment', 'Content-Description: a.txt']) assert.equal(await answerOf({ text: null, more: [`Content-Type: text/plain\n${head}\n\n${words}`] }), '', head)
  assert.equal(await answerOf({ text: null, more: [`Content-Type: text/plain\nContent-Disposition: inline\n\n${words}`] }), words)
  assert.equal(await answerOf({ text: null, more: [`Content-Type: message/rfc822\nContent-Disposition: inline\n\nSubject: Logo\n\n${words}`] }), '', 'a forwarded mail')
  const text = `Content-Type: text/plain\n\n${words}`
  const shown = `Content-Type: text/html\n\n<p>${words}</p><p>${words}</p>`
  assert.equal(await answerOf({ text: null, more: [alternatives(text, shown)] }), words)
  assert.equal(await answerOf({ text: null, more: [alternatives(text, shown, text)] }), '', 'three')
  assert.equal(await answerOf({ text: null, more: [alternatives(text, text)] }), '', 'two texts')
  assert.equal(await answerOf({ text: null, more: [alternatives(`Content-Type: multipart/mixed; boundary=d\n\n--d\n${text}\n--d\n${shown}\n--d--`)] }), '', 'a text and a page in one form')
})

test('a character that no mail can show changes no answer', async () => {
  assert.equal(await answerOf({ text: `Drop\0 the an\0nex.\0${QUOTE}` }), 'Drop the annex.')
  assert.equal(await answerOf({ text: `Drop the annex.\n\0\nOn Tue, Dec 15, 2026 at 1:40 PM Legan <task@in.legan.app> wrote:\n\0> Keep the logo.` }), 'Drop the annex.')
  assert.equal(await answerOf({ text: 'Drop the annex.', html: '<p>Drop the\0 annex.</p>' }), '', 'such a page is not looked at')
})

test('signs without letters are compared with the page too', async () => {
  assert.equal(await answerOf({ text: '👍', html: '<p>👍</p>' }), '👍')
  for (const [text, shown] of [['👎', '👍'], ['Yes 👎', 'Yes 👍'], ['+', '-'], ['Take 1', 'Take 10']] as const) assert.equal(await answerOf({ text, html: `<p>${shown}</p>` }), '', text)
})

test('a page may hide text in its styles, tags and attributes', () => {
  const hides = [
    ...['font:0/0 a', 'font-size:2px', 'font-size:1%', 'font-size:1e-3em', 'opacity:0.01', 'opacity:2%', 'left:9999px', 'left:-90em', 'top:-99cqh', 'zoom:0', 'margin:0 0 0 -9999px', 'line-height:0.01', 'letter-spacing:-1em', 'filter:opacity(0)', 'clip-path:inset(100%)', 'content-visibility:hidden', 'color:#0000', 'color:#fffffe', 'color:rgb(100% 100% 100%)', 'color:color(srgb 1 1 1)', 'color:ivory', '-webkit-text-fill-color:white', 'color:#123;background:#123', 'color:red;background-color:red', 'display:var(--a)', 'width:calc(1px - 1px)', 'unicode-bidi:bidi-override', 'display/**/:none', '*display:none', '/*;*/display:none', 'x:&quot;/*&quot;;display:none;y:&quot;*/&quot;', 'display:none /*'].map(style => `<p><span style="${style}">a</span></p>`),
    '<span style=display:none>a</span>', "<span title='>' style='display:none'>a</span>", '<span\nstyle\n=\n"display:none">a</span>', '<b/style="display:none">a</b>', '<b title="a"style="display:none">a</b>', '<SPAN STYLE="DISPLAY:NONE">a</SPAN>',
    '<!-- <b title=" --!><i style="display:none">a</i><i title="a" -->', '<!--><i style="display:none">a</i> -->', '<title><b title="</title><i style="display:none">a</i>', '<style><b title="</style><i style="display:none">a</i>', '<title></titles>a</title>', '<!--[if mso]><style>.a{display:none}</style><![endif]-->', '<![if !mso]>a<![endif]>',
    '<style>@media screen{.a{color:red;display:none}}</style>', '<style>.a{d\\69splay:none}</style>', '<style>@import "a.css"</style>', '<link rel=stylesheet href=a>', '<div hidden>a</div>', '<div popover>a</div>', '<dialog>a</dialog>', '<font color=white>a</font>', '<body text=white>', '<table height=0><tr><td>a</table>', '<b title="a', '<!-- a', '<style>a', '<!a', '<a ',
  ]
  for (const html of hides) assert.equal(mayHide(html), true, html)
  const shows = [
    '<html><head><meta charset=utf-8><style><!-- /* Font Definitions */ @font-face {font-family:"Cambria Math"; panose-1:2 4 5 3 5 4 6 3 2 4;} @font-face {font-family:"\\@SimSun";} /* Style Definitions */ p.MsoNormal, li.MsoNormal {margin:0in; font-size:11.0pt; font-family:"Calibri",sans-serif; mso-ligatures:standardcontextual;} a:link, span.MsoHyperlink {mso-style-priority:99; color:#0563C1; text-decoration:underline;} span.EmailStyle17 {mso-style-type:personal-compose; color:windowtext;} @page WordSection1 {size:8.5in 11.0in; margin:1.0in 1.0in 1.0in 1.0in;} /* List Definitions */ @list l0:level1 {mso-level-text:\\F0B7; text-indent:-.25in; font-family:Symbol;} ol {margin-bottom:0in;} --></style><!--[if !mso]><style>v\\:* {behavior:url(#default#VML);}</style><![endif]--><!--[if gte mso 9]><xml><o:shapedefaults v:ext="edit" spidmax="1026" /></xml><![endif]--></head><body lang=EN-US link="#0563C1" vlink="#954F72" style=\'word-wrap:break-word\'><p class=MsoListParagraph style=\'margin-left:.5in;text-indent:-.25in;mso-list:l0 level1 lfo1\'><![if !supportLists]><span style=\'font-family:Symbol\'><span style=\'mso-list:Ignore\'>·<span style=\'font:7.0pt "Times New Roman"\'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>Drop the annex<o:p></o:p></p></body></html>',
    '<html><head></head><body style="overflow-wrap: break-word; -webkit-nbsp-mode: space; line-break: after-white-space;"><div><font color="#000000"><span style="caret-color: rgb(0, 0, 0); color: rgba(0, 0, 0, 0.85); font-family: Helvetica; font-size: 12px; letter-spacing: normal; text-indent: 0px; background-color: rgb(255, 255, 255); display: inline !important; float: none;">Drop the annex</span></font></div><br class="Apple-interchange-newline"></body></html>',
    page('Drop the annex'), '<p>2 < 3 and <3</p>', '<img width=0 height=0 src=a>', '<b style="font-family:&quot;Segoe UI&quot;;color:#1F497D">a</b>',
  ]
  for (const html of shows) assert.equal(mayHide(html), false, html)
})

const inStyle = (style: string) => `<p>Drop the annex. <span style="${style}">Keep the logo.</span></p>`

test('only styling that is known to show text counts as shown', () => {
  const unknown = [
    ...['background:#000;color:#000', 'background:#000', 'background:#333', 'background:rgba(0,0,0,0.9)', 'background:url(a.png)', 'background:linear-gradient(#000,#000)', 'color:#ddd', 'mso-themecolor:background1'].map(inStyle),
    '<div style="background:#111"><span style="color:#111">a</span></div>', '<div style="background-color:black"><p>a</p></div>', '<div bgcolor=black><span style="color:#000">a</span></div>', '<table><tr><td bgcolor="#000000">a</td></tr></table>', '<table><tr bgcolor=#000><td>a</table>', '<body bgcolor=black>a', '<body background=a.png>a', '<style>.a{background:#000}</style><p class=a>a</p>', '<meta name=color-scheme content=dark>a',
    '<td style="background:#000"><p>a</p></td>', '<td style="background:#000"><table><td></td></table>a</td>', '<div style="background:#000"><br></p>a</div>',
    ...['block-size:0;overflow:hidden', 'inline-size:0;overflow:hidden', 'block-size:0', 'inline-size:0', 'height:1px;overflow:hidden', 'width:1px;overflow:hidden', 'overflow:hidden', 'overflow:clip', 'overflow:auto;height:3px', 'position:relative;z-index:-1', 'z-index:-1', 'position:absolute', 'position:fixed', 'padding-left:9999px', 'padding:0 0 0 400em', 'padding-top:5000px', 'margin-left:9999px', 'width:99999px;text-align:right', 'min-width:99999px', 'letter-spacing:900px', 'vertical-align:-9999px', 'opacity:0.5', 'line-height:4px', 'font:12px/0 a', 'text-decoration:line-through 30px black', 'outline:20px solid black', 'box-shadow:inset 0 0 0 99px black', 'mso-font-width:1%', 'a-later-property:1px', 'width', 'color:red}.a{color:red'].map(inStyle),
    `${'<small>'.repeat(8)}a`, `${'<span style="font-size:.7em">'.repeat(4)}a`, `${'<div style="margin-left:-7px">'.repeat(5)}a`,
    ...['.a{font-size:.8em}', '.a{margin-left:-7px}', '.a::before{content:"x"}', '@font-face{font-family:A;src:url(a)}', '@container (a){.b{color:red}}', '.a{font-family:"{";display:none}', '.a{font-family:a\\;b;display:none}', '.a{color:red;.b{display:none}}', '.a{background:url("{font-family:a")}'].map(css => `<style>${css}</style><p class=a>a</p>`),
    '<button>a</button>', '<later>a</later>', '<p inert>a</p>', '<p later=1>a</p>', '<a@b.example hidden>a',
  ]
  for (const html of unknown) assert.equal(mayHide(html), true, html)
  const known = [
    ...['', 'color:#767676', 'background:#ff0;color:#000', 'background:white none repeat scroll 0% 0%', 'background-image:initial', 'border-top:3px double rgb(1, 2, 3)', 'font:inherit', 'font:bold 12px/1.5 Arial, sans-serif', 'margin:0px auto', 'a-later-property:initial', '--own:0'].map(inStyle),
    '<td style="background:#000">&nbsp;</td><td>a</td>', '<base target=_blank>a', '1<sup>st</sup>, 2<sup>nd</sup>, 3<sup>rd</sup>, 4<sup>th</sup>, 5<sup>th</sup>, 6<sup>th</sup>',
  ]
  for (const html of known) assert.equal(mayHide(html), false, html)
})

const listed = (marker: string, { tag = 'p', style = 'text-indent:-.25in;mso-list:l0 level1 lfo1', after = '' } = {}) => `<${tag} style="${style}"><![if !supportLists]><span style="mso-list:Ignore">${marker}</span><![endif]>No. Keep the logo.${after}</${tag}>`
const filled = `·${'&nbsp;'.repeat(9)}`
const largePicture = '<img src="cid:a" width=600 height=60>'
const wide = 'padding-right:300px;background:#fff'

test('words that something else on the page may cover do not count as shown', () => {
  const covered = [
    ...['text-decoration-line:line-through;text-decoration-thickness:20px;text-decoration-color:#fff', 'text-decoration-thickness:20px', 'text-decoration-color:#fff', 'white-space:pre;tab-size:9999', 'width:1px;white-space:nowrap', 'max-height:1px', 'height:1px', 'height:inherit', 'block-size:inherit', 'max-width:1px', 'display:inline-block', 'display:flex', 'position:relative', 'top:1px', 'z-index:1', 'margin-top:-8px', 'margin-left:-1px', 'margin:0 0 -1px', 'float:left', 'direction:rtl', 'line-height:0.9', 'letter-spacing:-1px', 'vertical-align:8px', 'table-layout:fixed', 'all:initial', 'padding:4px', 'padding-top:60px', 'padding:inherit', 'padding-block:inherit', 'border-top:20px solid #fff', 'border-width:inherit'].map(inStyle),
    `<div style="height:1px">a</div><div>${largePicture}</div>`, '<p style="width:1px">a</p>', '<table style="max-width:1px"><tr><td>a</table>', '<style>.a{max-width:100%}</style>a', `<table><tr><td style="display:block;height:1px">a</td></tr></table>${largePicture}`, '<table><tr><td style="display:inline">a</table>',
    `<img style="margin-top:-8px" src="cid:a">`, `<img style="position:relative" src="cid:a">`,
    '<div style="font-size:12px;line-height:14px">a</div><div style="position:relative;z-index:1;margin-top:-8px;top:-8px;background:#fff">&nbsp;<br>&nbsp;</div>',
    `<div>a</div><div style="display:inline;padding-top:60px;${wide}">&nbsp;</div>`, `<table><tr><td style="padding-top:80px">a<br><span style="padding:inherit;${wide}">&nbsp;</span></td></tr></table>`,
    ...['<span style="font-size:48px;background:#fff">&nbsp;</span>', '<font size=7 style="background:#fff">&nbsp;</font>', '<font size="+4">&nbsp;</font>', '<span style="font-size:3em">&nbsp;</span>', '<span style="font:48px a">&nbsp;</span>', `${'<big>'.repeat(4)}&nbsp;`, '<h1>&nbsp;</h1>'].map(large => `<div style="line-height:12px">a<br>${large}</div>`),
    '<div style="font-size:7px;line-height:100%">a<br><span style="font-size:16px;background:#fff">&nbsp;</span></div>',
    '<div style="font-size:6px;text-indent:-24px;margin-left:-8px;position:relative;left:-8px">a</div>', '<div style="font-size:6px;text-indent:-24px">a</div>', '<p style="text-indent:-25px">a</p>', '<div dir=rtl>a</div>',
    `<v:shape style="display:block;height:1px">a</v:shape>${largePicture}`, `<div>a</div><v:shape style="padding-top:30px;${wide}">&nbsp;</v:shape>`, `<!--[if mso]><v:shape></v:shape><![endif]-->a`,
    ...['\u200f', '&rlm;', '&#8207;', '&#x200F', '&#x0000000000200f;', '\u05d0', '\u0627', '&#1575;', '\u{1e900}', '\u061c', '\u202e', '\u2067'].map(turned => `<div dir=auto style="white-space:pre">${turned}${'&nbsp;'.repeat(150)}a</div>`),
    '<p style="text-indent:-.25in">No. Keep the logo.</p>', '<p style="text-indent:-.25in;mso-list:l0 level1 lfo1">No. Keep the logo.</p>', listed(''), listed('·'), listed('No. '), listed(`N&#111;.${'&nbsp;'.repeat(9)}`), listed(`No.${'&nbsp;'.repeat(9)}`), listed(`·${' '.repeat(40)}`), listed(`<!--a>${filled}<!--b-->`), listed(`<title>${filled}</title>`), listed(`<span title="a>${filled}<b">`), listed(`<span title="${filled}`), listed(`<b title="a">${filled}</b>`), listed(`<span title="a>b">${filled}</span>`), listed(filled, { tag: 'div' }), listed(filled, { style: 'text-indent:-.25in' }), listed(filled, { after: '<span style="display:block">No. Keep the logo.</span>' }), listed(filled, { after: '<table><tr><td>No. Keep the logo.</td></tr></table>' }),
    ...['.a{text-indent:-24px}', '.a{text-indent:-24px;mso-list:l0 level1 lfo1}', '.a,.b\\{\\@list l0{text-indent:-24px}', '\\@list l0,.a{text-indent:-24px}'].map(css => `<style>${css}</style><p class=a>a</p>`),
    ...['font-size:100px', 'font-size:60px;font-weight:bold'].map(large => `<div style="line-height:1;font-size:9px">a<br><span style="${large};background:#fff">&nbsp;</span></div>`), '<div style="font:9px/1 a">a<br><span style="font-size:100px">█</span></div>',
    ...['.a{height:1px}', '.a{width:1px}', '.a{padding-top:60px}', '.a{border:20px solid #fff}', 'td{display:block}', '.a{display:inline}', '.a{margin-top:-1px}', '.a{font-size:2em}'].map(css => `<style>${css}</style><p class=a>a</p>`),
  ]
  for (const html of covered) assert.equal(mayHide(html), true, html)
  const seen = [
    '<table height=1 style="height:1px"><tr style="height:1px"><td width=1 height=1 style="height:1px;width:1px">a</td><td style="background:#fff">&nbsp;</td></tr></table>', '<hr style="display:inline-block;width:98%">', '<img style="max-width:100%;height:auto" src="cid:a">', '<img style="display:block;width:64px;height:64px;padding:8px" src="cid:a">', '<ul style="list-style-type:disc"><li style="display:list-item">a</li></ul>',
    listed('·&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; '), listed(`&#183;${'&nbsp;'.repeat(8)} `), listed(`<span style='font:7.0pt "Times New Roman"' dir=LTR>·</span ><span lang="EN-US" >${'&nbsp;'.repeat(8)} </span>`), listed('1.&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; '), listed('10.&nbsp; '), listed('iii.&nbsp;&nbsp;&nbsp; '), '<style>@list l0:level1 {text-indent:-.25in}</style>a', `<!--[if gte vml 1]><v:shape style="width:48pt;height:48pt"></v:shape><![endif]-->a`, '<div style="line-height:1.2;font-size:13px">a<br><span style="font-size:20px">b</span></div>', '<div style="line-height:15pt"><span style="font-size:14pt;background:#ff0">a</span></div>', '<h1 style="line-height:1.2">a</h1>', '<div style="border:20px solid #fff;padding:100px">a</div>', '<span style="padding:3px;border:3px solid #fff">a</span>', '<p dir=auto style="direction:ltr;tab-size:initial">a</p>',
  ]
  for (const html of seen) assert.equal(mayHide(html), false, html)
})

const pictured = (alt: string) => `<div>Drop the annex.</div><img width=20 height=20 src="cid:a" alt="${alt}">`
const repliedWith = (rest: string, html: string) => answerOf({ text: `Drop the annex.\n${rest}${QUOTE}`, html })

test('the words of a picture count only where the plain text has them in square brackets', async () => {
  for (const alt of ['Keep the logo.', 'Keep the\u00ad logo.', '\ue000Keep the logo.', '] Keep the logo.', '&#75;eep the logo.']) assert.equal(await repliedWith('Keep the logo.', pictured(alt)), '', alt)
  assert.equal(await repliedWith('(1)', pictured('⑴')), '')
  assert.equal(await repliedWith('\ue000Keep \ue000the \ue000logo.', pictured('Keep the logo.')), '')
  assert.equal(await repliedWith('aKeep athe alogo.', '<div>Drop the annex.</div><div>Keep the logo.</div>'), '')
  assert.equal(await repliedWith('[Keep] the logo.', pictured('Keep the logo.')), '')
  assert.equal(await repliedWith('[Harbor Studio]', pictured('Harbor Studio')), 'Drop the annex.\n[Harbor Studio]')
  assert.equal(await repliedWith('[1] Keep the logo.', '<div>Drop the annex.</div><div>[1] Keep the logo.</div>'), 'Drop the annex.\n[1] Keep the logo.')
})

const linked = (href: string, text = '.') => `<div>Drop the annex.</div><div><a href="${href}">${text}</a></div>`

test('the address of a link counts only where the plain text has it as an address in brackets', async () => {
  for (const rest of ['Keep the logo.', '(Keep the logo.)', '<Keep the logo.>', '[Keep the logo.]', '<mailto:Keep the logo.>', '\ue001Keep \ue001the \ue001logo.']) assert.equal(await repliedWith(rest, linked('mailto:Keep the logo.')), '', rest)
  for (const rest of ['https Keep the logo', '(https Keep the logo)', '[https://keep.example/the/logo]', 'https keep example the logo']) assert.equal(await repliedWith(rest, linked('https://keep.example/the/logo')), '', rest)
  assert.equal(await repliedWith('(keep@the) logo.', linked('mailto:keep@the logo.')), '')
  assert.equal(await repliedWith('An <an@studio.example> Keep the logo.', linked('mailto:an@studio.example', 'An')), '')
  assert.equal(await repliedWith('an@studio.example <bo@studio.example>', linked('mailto:an@studio.example', 'an@studio.example')), '')
})

test('a capital I with a dot changes nothing in how links and pictures are compared', async () => {
  assert.equal(await repliedWith('(i@xi) keep (i@xi) the (i@xi) logo', linked('mailto:İ xİkeep İ xİthe İ xİlogo')), '')
  assert.equal(await repliedWith('[i] keep [i] the [i] logo', pictured('İkeep İthe İlogo')), '')
  assert.equal(await repliedWith('[İzmir Studio]', pictured('İzmir Studio')), 'Drop the annex.\n[İzmir Studio]')
  assert.equal(await repliedWith('İzmir <https://studio.example/İzmir>', linked('https://studio.example/İzmir', 'İzmir')), 'Drop the annex.\nİzmir <https://studio.example/İzmir>')
})

test('a signature with an address behind a link is part of the answer', async () => {
  const signatures: Array<[href: string, text: string, written: string[]]> = [
    ['mailto:an@studio.example', 'An Nguyen', ['An Nguyen (an@studio.example)', 'An Nguyen <an@studio.example>', 'An Nguyen <mailto:an@studio.example>']],
    ['mailto:an@studio.example', 'an@studio.example', ['an@studio.example', 'an@studio.example<mailto:an@studio.example>', 'an@studio.example <an@studio.example>']],
    ['mailto:an@studio.example', 'Mail an@studio.example', ['Mail an@studio.example <an@studio.example>']],
    ['https://studio.example/a_(b)?c=d', 'Harbor Studio', ['Harbor Studio (https://studio.example/a_(b)?c=d)', 'Harbor Studio <https://studio.example/a_(b)?c=d>', 'Harbor Studio<https://studio.example/a_(b)?c=d>']],
    ['http://www.studio.example/', 'www.studio.example', ['www.studio.example', 'www.studio.example<http://www.studio.example/>']],
  ]
  for (const [href, text, written] of signatures) for (const one of written) assert.equal(await repliedWith(`${one}\nHanoi`, `${linked(href, text)}<div>Hanoi</div>`), `Drop the annex.\n${one}\nHanoi`, one)
  assert.equal(await repliedWith('(yes) <maybe> Hanoi', '<div>Drop the annex.</div><div>(yes) &lt;maybe&gt; Hanoi</div>'), 'Drop the annex.\n(yes) <maybe> Hanoi')
})

test('a table at the left or in the middle shows its words', () => {
  const cell = '<tr><td align=right>a</td></tr>'
  for (const given of ['', 'align=left', 'align="LEFT"', 'align=center width=1500']) assert.equal(mayHide(`<table ${given}>${cell}</table>`), false, given)
  for (const html of ['<p align=right>a</p>', '<div align=right>a</div>', '<img align=right width=90 height=20 src=a>a']) assert.equal(mayHide(html), false, html)
})

test('an ordinary reply from each mail program is an answer', async () => {
  for (const { program, form, text, html, own } of REPLIES) {
    const said = await answerOf({ text, html })
    assert.equal(mayHide(html), false, `${program}, ${form}`)
    assert.ok(said && own.startsWith(said), `${program}, ${form}: ${said}`)
  }
})

const timed = async (name: string, act: () => unknown) => {
  const started = performance.now()
  await act()
  const took = performance.now() - started
  assert.ok(took < 3000, `${name}: ${Math.round(took)} ms`)
}

const FILLS = ['<p style="text-indent:-9px;mso-list:a"><![if !supportLists]>', '@list ', '@list a{text-indent:-', '&#0', '&rlm', '<small>', '<b style="font-size:.9em">', '<td style="background:#000">&nbsp;', '<td style="background:#000"><p>', '@media a{', '.a ', '--a:', '<', '<a ', '<style ', '<style>', '<style></style>', '<title>', '</', '<!', '<!--', '<!-->', '<!--[if', '<![if !vml]>', '<a b="', "<a b='", '<a b=" ">', '<a b=', '<a style="', '<a style="a:b">', '<a style=":', '<ul><li>', '<td>a', '<img alt="a">', '(', '(a@', '(https://a', '(https://a()', '<a@b>', 'a@b<a@b>', ' ', '\n', '=', '/', '"', '&', '/*', '/**/', '\\', '{', ';', ':', '!', 'color:rgb(', 'color:', 'font:0 ', 'font-size:0', 'background:a ', 'a']

test('a long mail is read in bounded time', async () => {
  const size = 256 * 1024
  const fill = (piece: string, length = size) => piece.repeat(Math.ceil(length / piece.length)).slice(0, length)
  for (const piece of FILLS) {
    await timed(piece, () => mayHide(fill(piece)))
    await timed(`${piece} and an end`, () => mayHide(`${fill(piece)}--></style></title>"'*/>`))
    await timed(`${piece} in a style`, () => mayHide(`<style>${fill(piece)}</style><b style='${fill(piece)}'>`))
    await timed(`${piece} before a rule`, () => mayHide(`<style>${fill(piece)}<{color:red}</style>`))
    await timed(`${piece} in the text`, () => answerOf({ text: `${fill(`Yes ${piece}`, 99_000)}` }))
    await timed(`${piece} in the page`, () => answerOf({ text: 'Drop the annex.', html: `Drop the annex. ${fill(piece, size - 100)}` }))
    await timed(`${piece} in the subject`, () => answerOf({ subject: fill(piece.replace(/\s/g, ' '), 900) }))
  }
  await timed('many words', () => answerOf({ text: fill('a b ', 99_000) }))
  assert.equal(await answerOf({ text: 'Drop the annex.', html: `<p>Drop the annex.</p>${fill('<br>', size - 100)}` }), 'Drop the annex.')
  assert.equal(await answerOf({ text: 'Drop the annex.', html: `<p>Drop the annex.</p>${fill('<br>', size)}` }), '', 'a longer page is not looked at')
  assert.equal(await answerOf({ text: fill('Drop it. ', 101_000) }), '', 'nor is a longer text')
  const picture = (length: number) => `Content-Type: image/png; name="a.png"\nContent-Transfer-Encoding: base64\n\n${fill(`${'A'.repeat(76)}\n`, length)}`
  assert.equal(await answerOf({ more: [picture(1_000_000)] }), 'Drop the annex.')
  assert.equal(await answerOf({ more: [picture(1_050_000)] }), '', 'nor is a larger mail')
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
