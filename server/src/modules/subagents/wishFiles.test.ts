import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId } from '../../platform/index.ts'
import { valueOf } from './shownFiles.ts'
import { askedWith, mark, roundWith, sendWith } from './testing/askFiles.ts'
import { refusal } from './testing/asks.ts'
import { agreeing } from './testing/consent.ts'
import { lockOrder } from './testing/lockOrder.ts'
import { makes } from './testing/makes.ts'
import { copyOf, points } from './testing/reviews.ts'
import { beside } from './testing/sideBySide.ts'

const WAITS = /The person has to agree first/
const CHANGED = { state: 'open', refused: { reason: 'changed', text: 'This changed. Look at it again, then send it.' } }
const GONE = { state: 'gone', refused: { reason: 'file_closed', text: 'A file of this message was deleted or is private now, so it wasn’t sent.' } }

async function scene(names: readonly string[] = ['plan.md']) {
  const t = await agreeing()
  const ids: FileId[] = []
  for (const name of names) ids.push(await makes(t.s, t.main, name, `Text of ${name}`) as FileId)
  const ask = async (files: readonly string[] = names, kind: 'ask' | 'review' = 'ask', message?: string) => (await sendWith(t.s, t.main, files, kind, message).told()).text
  const sent = async () => (await askedWith(t.s, t.main)).map(row => row.names)
  const kept = async () => (await t.s.platform.db.query<{ state: string; files: { name: string; outside: boolean }[] }>('select state, files from subagents_wishes order by n')).rows.map(({ state, files }) => [state, files.map(({ name, outside }) => (outside ? `${name}!` : name))])
  return { ...t, ids, ask, sent, kept }
}

test('the person sees every name, and the yes sends these files', async () => {
  const names = Array.from({ length: 10 }, (_, i) => `part-${i}.md`)
  const t = await scene(names)
  assert.match(await t.ask(), WAITS)
  const [wish] = await t.open()
  const files = names.map((name, i) => ({ id: t.ids[i]!, name, outside: false }))
  assert.deepEqual([wish!.files, wish!.shows, wish!.outside], [files, valueOf(files), false])
  assert.deepEqual(await t.sent(), [])
  assert.deepEqual(await t.press('yes'), { state: 'sent' })
  const copy = await copyOf(t.s)
  for (const name of names) assert.ok(copy.prompt.includes(`Text of ${name}`))
  assert.deepEqual([await t.sent(), await t.kept()], [[names], [['sent', names]]])
})

test('a request without files looks and works as before', async () => {
  const t = await scene([])
  await t.write(t.main, 'ask')
  const [wish] = await t.open()
  assert.deepEqual(['files' in wish!, 'shows' in wish!], [false, false])
  assert.deepEqual(await t.press('yes', t.s, wish!.id, null), { state: 'sent' })
})

test('a yes without the value, or with an old one, sends nothing, and the request stays', async () => {
  const t = await scene()
  await t.ask()
  const [before] = await t.open()
  for (const shows of [null, 'something']) assert.deepEqual(await t.press('yes', t.s, before!.id, shows), CHANGED)
  await mark(t.s, { fileId: t.ids[0]!, path: 'plan.md' })
  assert.deepEqual(await t.press('yes', t.s, before!.id, before!.shows), CHANGED)
  const [now] = await t.open()
  assert.deepEqual([now!.files, now!.outside], [[{ id: t.ids[0], name: 'plan.md', outside: true }], true])
  assert.deepEqual([await t.sent(), await t.states()], [[], ['ask open']])
  assert.deepEqual(await t.press('yes'), { state: 'sent' })
  assert.deepEqual(await t.kept(), [['sent', ['plan.md!']]])
})

test('a mark that comes while the message is prepared keeps it from being sent', async () => {
  const t = await scene()
  await t.ask()
  const { text } = t.s.files
  t.s.files.text = async (...asked) => {
    const found = await text(...asked)
    await mark(t.s, { fileId: t.ids[0]!, path: 'plan.md' })
    return found
  }
  assert.deepEqual(await t.press('yes'), CHANGED)
  assert.deepEqual([await t.sent(), await t.states()], [[], ['ask open']])
})

test('a file that is closed before the yes has no name on the page, and the press ends the request and tells the agent', async () => {
  const t = await scene(['plan.md', 'prices.md'])
  await t.ask()
  await t.s.files.remove(t.s.me, t.ids[1]!)
  const [wish] = await t.open()
  assert.deepEqual(wish!.files, [{ id: t.ids[0], name: 'plan.md', outside: false }, { closed: true }])
  assert.deepEqual(await t.press('yes'), GONE)
  assert.deepEqual([await t.sent(), await t.kept()], [[], [['gone', []]]])
  await t.s.done(t.main)
  const [wake] = await t.woken()
  assert.match(wake!.prompt, /didn’t get your request, because one of its files was deleted or is private now/)
})

test('a file that is closed while the message is prepared ends the request with the same reason', async () => {
  const t = await scene()
  await t.ask()
  const { text } = t.s.files
  t.s.files.text = async (...asked) => {
    const found = await text(...asked)
    await t.s.files.remove(t.s.me, t.ids[0]!)
    return found
  }
  assert.deepEqual(await t.press('yes'), GONE)
  assert.deepEqual(await t.sent(), [])
})

test('“Don’t send” works also when a file is closed, and no name stays', async () => {
  const t = await scene()
  await t.ask()
  await t.s.files.remove(t.s.me, t.ids[0]!)
  assert.deepEqual(await t.press('no', t.s, undefined, null), { state: 'no' })
  assert.deepEqual(await t.kept(), [['no', []]])
  assert.match(await t.ask([]), /said no/)
})

test('a yes covers the names that the person saw, and newer versions of them; a new name or a new mark asks again', async () => {
  const t = await scene(['plan.md', 'prices.md'])
  await t.ask(['plan.md'])
  await t.press('yes')
  await t.s.done(await copyOf(t.s), { text: 'Fine.' })
  const next = await makes(t.s, t.main, 'plan.md', 'The newer plan') as FileId
  const { copy } = await roundWith(t.s, t.main, ['plan.md'], 'Fine too.', 'ask', 'And this one?')
  assert.match(copy.prompt, /The newer plan/)
  assert.match(await t.ask(['plan.md', 'prices.md'], 'ask', 'Both?'), WAITS)
  assert.deepEqual((await t.open())[0]!.files!.map(file => 'name' in file && file.name), ['plan.md', 'prices.md'])
  assert.deepEqual(await t.press('no'), { state: 'no' })
  await mark(t.s, { fileId: next, path: 'plan.md' })
  assert.deepEqual(await t.sent(), [['plan.md'], ['plan.md']])
})

test('a file that the person agreed to, and that holds text from someone else since, asks again', async () => {
  const t = await scene()
  await t.ask()
  await t.press('yes')
  await t.s.done(await copyOf(t.s), { text: 'Fine.' })
  await mark(t.s, { fileId: t.ids[0]!, path: 'plan.md' })
  assert.match(await t.ask(['plan.md'], 'ask', 'And now?'), WAITS)
  assert.deepEqual((await t.open())[0]!.files, [{ id: t.ids[0], name: 'plan.md', outside: true }])
  await t.press('yes')
  const copy = await copyOf(t.s)
  assert.equal(copy.mode, 'outside')
})

test('the same message again is the same request, and with other files it waits behind it', async () => {
  const t = await scene(['plan.md', 'prices.md'])
  const first = await t.ask(['plan.md'])
  assert.equal(await t.ask(['plan.md']), first)
  assert.match(await refusal(sendWith(t.s, t.main, ['prices.md'])), /hasn’t answered your earlier request/)
  assert.deepEqual(await t.states(), ['ask open'])
})

test('a review shows all files that go along, and the same round is sent once', async () => {
  const t = await scene(['plan.md', 'prices.md'])
  await t.ask(['plan.md'], 'review', 'Round one')
  await t.press('yes')
  const copy = await copyOf(t.s)
  const again = sendWith(t.s, t.main, ['plan.md'], 'review', 'Round one').told()
  await t.s.done(copy, { text: points(1) })
  assert.match((await again).text, /Point number 1/)
  assert.deepEqual(await t.sent(), [['plan.md']])
  assert.match(await t.ask(['prices.md'], 'review', 'Round two'), WAITS)
  const [wish] = await t.open()
  assert.deepEqual([wish!.review, wish!.files!.map(file => 'name' in file && file.name)], [true, ['plan.md', 'prices.md']])
  await t.press('yes')
  const second = await copyOf(t.s)
  const told = sendWith(t.s, t.main, ['prices.md'], 'review', 'Round two').told()
  await t.s.done(second, { text: points(2) })
  await told
  assert.deepEqual(await t.sent(), [['plan.md'], ['plan.md', 'prices.md']])
  const { copy: third } = await roundWith(t.s, t.main, [], points(3), 'review', 'Round three')
  assert.match(third.prompt, /plan\.md/)
  assert.equal((await t.sent()).length, 3)
})

test('two presses on two servers send the files once', async test_ => {
  const t = await scene()
  const other = await beside(t.s)
  test_.after(() => other.platform.close())
  await t.ask()
  const [wish] = await t.open()
  const said = await Promise.all([t.s, other, t.s, other].map(on => t.press('yes', on, wish!.id, wish!.shows)))
  assert.deepEqual(said.map(({ state }) => state), ['sent', 'sent', 'sent', 'sent'])
  assert.deepEqual([await t.sent(), await t.states()], [[['plan.md']], ['ask sent']])
})

test('a yes with files takes the chat, the talk and the workspace before the files', async () => {
  const t = await scene()
  await t.ask()
  const locks = lockOrder(t.s)
  assert.deepEqual(await t.press('yes'), { state: 'sent' })
  assert.deepEqual(locks.sent(), ['main chat', 'talk', 'workspace', 'file'])
})

test('work still takes no files', async () => {
  const t = await scene()
  assert.match(await refusal(sendWith(t.s, t.main, ['plan.md'], 'work')), /Files go along only with a question or a review/)
  assert.deepEqual(await t.states(), [])
})
