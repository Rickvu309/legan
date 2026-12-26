import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { text } from 'node:stream/consumers'
import { setImmediate as turn } from 'node:timers/promises'
import test from 'node:test'
import { startOf } from '../family.mjs'
import { helperOf, takeReceipt, withHelper, writeReceipt } from '../inside.mjs'

const UNIX = { skip: process.platform === 'win32' && 'No helper starts on Windows' }
const [KEEPER, HELPER, OURS, OTHER] = [1, 2, 3, 4].map(number => 2 ** 30 + number)
const PROVED = `helper ${HELPER} 0 1 71 126`

async function madeUp(first, answer = () => null, asRoot = true) {
  const [orders, answers] = [new PassThrough(), new PassThrough()]
  const heard = []
  orders.setEncoding('utf8').on('data', line => {
    heard.push(line.trim())
    const said = answer(line.trim())
    if (said !== null) answers.write(`${said}\n`)
  }).on('end', () => answers.destroy())
  const helper = helperOf(orders, answers, KEEPER, asRoot)
  if (first) answers.write(`${first}\n`)
  await turn()
  return { helper, heard, answers }
}

test('a proved helper is asked about itself, the keeper and each number, and names what it reaches', async () => {
  const { helper, heard } = await madeUp(PROVED, () => `did ${HELPER} ${OURS}`)
  await helper.ready(1000)
  assert.deepEqual([...await helper.reaches([OURS, OTHER], 1000)], [OURS])
  assert.deepEqual(heard, [`0 ${HELPER} ${KEEPER} ${OURS} ${OTHER}`])
  await helper.signal([OURS], 'SIGSTOP', 1000)
  assert.equal(heard[1], `STOP ${OURS}`)
  assert.deepEqual([await helper.over(1000), helper.sure], [true, true])
})

for (const [what, first] of [
  ['does not reach itself', `helper ${HELPER} 1 1 71 126`],
  ['reaches the keeper', `helper ${HELPER} 0 0 71 126`],
  ['gets a second sandbox', `helper ${HELPER} 0 1 0 126`],
  ['finds no sandbox program', `helper ${HELPER} 0 1 127 126`],
  ['says something else', 'hello'],
]) test(`a helper that ${what} before the command is never given an order`, async () => {
  const { helper, heard } = await madeUp(first)
  await helper.ready(1000)
  assert.equal((await helper.reaches([OURS], 1000)).size, 0)
  await helper.signal([OURS], 'SIGKILL', 1000)
  assert.deepEqual([heard, helper.sure], [[], false])
})

for (const [what, answer] of [
  ['reaches the keeper at the end', `did ${HELPER} ${KEEPER} ${OURS}`],
  ['no longer reaches itself', `did ${OURS}`],
  ['says something else at the end', 'hello'],
]) test(`a helper that ${what} is not believed`, async () => {
  const { helper, heard } = await madeUp(PROVED, () => answer)
  await helper.ready(1000)
  assert.equal((await helper.reaches([OURS], 1000)).size, 0)
  await helper.signal([OURS], 'SIGKILL', 1000)
  assert.deepEqual([heard.length, helper.sure], [1, false])
})

for (const [what, first, asRoot, oneUser] of [
  ['refused, and it runs as root', PROVED, true, true],
  ['refused, and it does not run as root', PROVED, false, false],
  ['not refused', `helper ${HELPER} 0 1 71 0`, true, false],
  ['refused where the helper is not proved', `helper ${HELPER} 0 0 71 126`, true, false],
]) test(`a sandbox ${oneUser ? 'keeps to one user' : 'is not said to keep to one user'} when a program was ${what}`, async () => {
  const { helper } = await madeUp(first, undefined, asRoot)
  await helper.ready(1000)
  assert.equal(helper.oneUser, oneUser)
})

test('a helper that is silent, or gone before its order, leaves the end unsure', async () => {
  const silent = await madeUp(PROVED)
  await silent.helper.ready(1000)
  await silent.helper.reaches([OURS], 20)
  assert.equal(silent.helper.sure, false)

  const gone = await madeUp(PROVED, () => `did ${HELPER}`)
  await gone.helper.ready(1000)
  gone.answers.destroy()
  await once(gone.answers, 'close')
  await gone.helper.over(20)
  assert.equal(gone.helper.sure, false)

  const late = await madeUp(null)
  await late.helper.ready(20)
  assert.equal(late.helper.sure, false)
})

test('a command that never began leaves nothing to be unsure about', async () => {
  const { helper, answers } = await madeUp(null)
  answers.destroy()
  await helper.ready(1000)
  assert.equal((await helper.reaches([OURS], 1000)).size, 0)
  assert.deepEqual([await helper.over(1000), helper.sure, helper.pid], [true, true, null])
})

test('a receipt counts once, only for its own run, and only whole', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-receipt-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'ends', 'one')
  const written = receipt => { writeReceipt(file, receipt); return file }
  assert.equal(takeReceipt(written({ mark: 'one', left: 0 }), 'one'), 0)
  assert.equal(takeReceipt(file, 'one'), null)
  assert.equal(takeReceipt(written({ mark: 'one', left: 2 }), 'one'), 2)
  assert.equal(takeReceipt(written({ mark: 'two', left: 0 }), 'one'), null)
  for (const left of [-1, '0', null]) assert.equal(takeReceipt(written({ mark: 'one', left }), 'one'), null)
  writeFileSync(file, '{"mark":"one","le')
  assert.equal(takeReceipt(file, 'one'), null)
  assert.equal(takeReceipt(undefined, 'one'), null)

  const lost = join(dir, 'gone', 'ends', 'one')
  writeReceipt(lost, { mark: 'one', left: 0 })
  assert.equal(existsSync(join(dir, 'gone')), false)
})

test('the helper runs apart from the command, which keeps its words, its end and none of the helper’s pipes', UNIX, async t => {
  const [, , ...args] = withHelper(['-p', '', '/bin/sh', '-c', 'echo "$1"; (echo x >&3) 2>/dev/null || (echo x >&4) 2>/dev/null || echo none; wait; exit 7', 'sh', 'two words'])
  const child = spawn(args[0], args.slice(1), { stdio: ['ignore', 'pipe', 'ignore', 'pipe', 'pipe'] })
  const other = spawn('sleep', ['30'], { stdio: 'ignore' })
  const ended = once(other, 'exit')
  const [orders, answers] = [child.stdio[3], child.stdio[4]]
  t.after(() => { for (const one of [child, other]) one.kill('SIGKILL'); for (const pipe of [orders, answers]) pipe.destroy() })
  const lines = answers.setEncoding('utf8')[Symbol.asyncIterator]()
  const first = lines.next()
  const [[code], said] = await Promise.all([once(child, 'exit'), text(child.stdout)])
  assert.deepEqual([code, said], [7, 'two words\nnone\n'])

  const [, number, itself, keeper, second] = (await first).value.match(/^helper (\d+) (\d+) (\d+) (\d+) (\d+)\n$/)
  assert.deepEqual([itself, keeper], ['0', '0'])
  assert.notEqual(second, '71')
  assert.ok(startOf(Number(number)))

  orders.write(`0 ${number} ${other.pid} 1\n`)
  assert.equal((await lines.next()).value, `did ${number} ${other.pid}\n`)
  orders.write(`KILL ${other.pid}\n`)
  assert.equal((await lines.next()).value, `did ${other.pid}\n`)
  assert.equal((await ended)[1], 'SIGKILL')
  orders.end()
  assert.equal((await lines.next()).done, true)
})
