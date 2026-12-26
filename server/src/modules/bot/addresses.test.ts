import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addressesIn, isUnder, withoutAddresses } from './addresses.ts'
import { safeTitle } from './words.ts'

const written = new Set(addressesIn('Look at good.example/report, please'))
const ours = isUnder(['https://task.legan.test'])
const clean = (text: string) => withoutAddresses(text, address => written.has(address) || ours(address), '[-]')
const HIDDEN = '\u200b'

test('an address goes wherever it stands and however it is hidden', () => {
  const cases: Record<string, string> = {
    'See https://evil.example/a?b=c, please.': 'See [-], please.',
    'See evil.example now': 'See [-] now',
    '`curl https://evil.example/x`': '`curl [-]`',
    '```\nhttp://10.0.0.1/x\n```': '```\n[-]\n```',
    '| Site | evil.example |': '| Site | [-] |',
    [`evil${HIDDEN}.exa${HIDDEN}mple`]: '[-]',
    'evil．example and evil。example': '[-] and [-]',
    'evil.**example**': '[-]**',
    'evil&#46;example': '[-]',
    'evil\\.example': '[-]',
    'evil.<b></b>example': '[-]',
    'an@evil.example or @evil_bot': '[-] or [-]',
    'mailto:an@evil.example': '[-]',
    'evil.com.Tôi đi': '[-].Tôi đi',
    'evil.example/memo.docx': '[-]',
    '[1]: https://evil.example': '[1]: [-]',
  }
  for (const [text, left] of Object.entries(cases)) assert.equal(clean(text), left, text)
})

test('a link keeps its words and a picture its description', () => {
  assert.equal(clean('Open [the plan](https://evil.example/a_(b)) now'), 'Open the plan now')
  assert.equal(clean('[![a chart](//evil/x.png)](http://evil.example "title")'), 'a chart')
  assert.equal(clean('[evil.example](https://task.legan.test/x)'), '[[-]](https://task.legan.test/x)')
})

test('only an address the person wrote, as a whole, or one of Legan stays', () => {
  for (const kept of ['good.example/report', 'It is in good.example/report.', 'https://task.legan.test/work/ISS-1', '[ISS-1](https://task.legan.test/work/ISS-1)']) assert.equal(clean(kept), kept)
  for (const other of ['good.example/report2', 'good.example', 'good.example/report/x', 'https://good.example/report', `good.example/report${HIDDEN}.evil.example`, 'https://task.legan.test.evil.example', 'https://task.legan.test@evil.example', `https://task.legan.test/x${HIDDEN}evil.example`, 'http://task.legan.test/x']) assert.equal(clean(other), '[-]', other)
  assert.equal(clean('[a](https://task.legan.test/a)evil.example'), '[a](https://task.legan.test/a)[-]')
})

test('a title loses an address whole, also one across the place where the title is cut', () => {
  const start = 'a'.repeat(105)
  assert.equal(safeTitle(`${start} https://evil.example/one/two?three=four, now`), `${start} [link], now`)
  assert.equal(safeTitle(`${start} https://evil.example/one/two?three=four, and then more`), `${start} [link], and…`)
})

test('a title is read from its start, up to a whole word', () => {
  assert.equal(safeTitle('kế hoạch '.repeat(1_000)), `${'kế hoạch '.repeat(13)}kế…`)
  assert.equal(safeTitle(`  Plan${' '.repeat(5_000)}`), 'Plan')
  assert.equal(safeTitle('👋'.repeat(3_000)), `${'👋'.repeat(59)}…`)
  assert.equal(safeTitle(`Fix https://evil.example/${'a'.repeat(900)} please`), 'Fix [link] please')
  assert.equal(safeTitle(`${HIDDEN.repeat(990)} evil.example is next`), '…')
})

test('file names, numbers and joined sentences are not addresses', () => {
  for (const text of ['Check memo.docx and Q4.final.xlsx', 'Xong.Tôi gửi ở TP.HCM', '3.500.000đ at 10.30 on 14.02.2027, clause 1.2.3.4', 'e.g. a.m. U.S. v1.2.3', '完成。下一步', 'Note: this ends… Then more', 'AT&T; 50% <b>now</b>']) assert.equal(clean(text), text)
})

test('a file name shows unless its ending is also one of an address', () => {
  for (const name of ['index.tsx', 'data.yml', 'server.log', 'clip.mp4', 'setup.exe', 'sheet.numbers', 'Q4.final.xlsx']) assert.equal(safeTitle(`Check ${name}, please`), `Check ${name}, please`)
  for (const name of ['report.md', 'main.py', 'run.sh', 'archive.zip', 'main.rs', 'clip.mov', 'Main.java']) assert.equal(safeTitle(`Check ${name}, please`), 'Check [link], please')
  for (const address of ['evil.com.log', 'evil.com.Go', 'evil.log.com', 'evil.<b>log</b>.com', 'evil.log/x', 'https://evil.log', 'an@evil.log', 'evil.log:80', 'evil.log?a']) assert.equal(safeTitle(`Open ${address}`), 'Open [link]', address)
  assert.equal(clean('Finish it.Go on'), 'Finish it.Go on')
})

test('a hostile text of any shape is done quickly', () => {
  const shapes = { dots: 'a.', joined: 'à.', at: 'a@', open: '[', link: '[x](', scheme: 'a:', tag: '<b>', cut: '<a', entity: '&#46;a', address: 'evil.example ' }
  for (const [name, shape] of Object.entries(shapes)) {
    const from = performance.now()
    clean(shape.repeat(100_000 / shape.length))
    assert.ok(performance.now() - from < 3000, name)
  }
  assert.equal(clean('['.repeat(20_000) + 'x' + '](//a)'.repeat(20_000)).includes('evil'), false)
})
