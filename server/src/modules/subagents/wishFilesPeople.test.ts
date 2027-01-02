import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FileId } from '../../platform/index.ts'
import { testSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { askedWith, mark, roundWith, sendWith } from './testing/askFiles.ts'
import { refusal } from './testing/asks.ts'
import { agreeing } from './testing/consent.ts'
import { makes } from './testing/makes.ts'
import { copyOf, points } from './testing/reviews.ts'
import { pageOf } from './testing/talks.ts'

const NAMES = ['plan.md', 'prices.md']

async function scene(isShared: boolean) {
  const t = await agreeing()
  const { s, main } = t
  const other = await testSignIn(s.app, s.platform)
  if (isShared) {
    assert.equal((await s.app.request('/api/auth/workspace', { method: 'POST', headers: s.person.headers, body: JSON.stringify({ name: 'Studio' }) })).status, 201)
    const members = membersFor(s.platform.db, s.me)
    await members.allowSeveral()
    await members.join(other.accountId, 'Member')
  }
  const ids: FileId[] = []
  for (const name of NAMES) ids.push(await makes(s, main, name, `Text of ${name}`) as FileId)
  const at = (path: string, method = 'GET', body?: object, who: { headers: Record<string, string> } = s.person) =>
    s.app.request(`/api${path}`, { method, headers: { ...who.headers, 'x-legan-workspace': s.me }, ...(body && { body: JSON.stringify(body) }) })
  const isOpenTo = async (file: string, who?: { headers: Record<string, string> }) => (await at(`/files/${file}`, 'GET', undefined, who)).status
  return { ...t, ids, other, at, isOpenTo }
}

for (const isShared of [false, true]) {
  const where = isShared ? 'in a workspace with two members' : 'alone in a workspace'

  test(`${where} the person sees the files, opens them, sends them and finds them in the talk`, async () => {
    const t = await scene(isShared)
    const { s, main, ids } = t
    assert.match((await sendWith(s, main, NAMES).told()).text, /has to agree first/)
    const [wish] = await t.open()
    const shown = NAMES.map((name, i) => ({ id: ids[i], name, outside: false }))
    assert.deepEqual(wish!.files, shown)
    assert.deepEqual(await Promise.all(ids.map(id => t.isOpenTo(id))), [200, 200])
    assert.deepEqual(await t.press('yes'), { state: 'sent' })
    await s.done(await copyOf(s), { text: 'Fine.' })
    const page = pageOf(s)
    const { id } = await page.talk(main.sessionId)
    const filesIn = async () => (await page.text(id)).messages.map(({ files }) => files)
    assert.deepEqual(await filesIn(), [shown, undefined])
    assert.deepEqual((await page.text(id)).messages.map(({ filesState }) => filesState), ['went', undefined])
    await mark(s, { fileId: ids[0]!, path: NAMES[0]! })
    await s.files.remove(s.me, ids[1]!)
    assert.deepEqual(await filesIn(), [[{ id: ids[0], name: 'plan.md', outside: true }, { closed: true }], undefined])
  })
}

test('once something behind the message is private, neither the request nor the talk shows the names of its files', async () => {
  const t = await scene(false)
  const { s, main } = t
  const { closedRuns } = s.runs
  const isClosed = (is: boolean) => { s.runs.closedRuns = is ? async (_account, runs) => new Set(runs.filter(run => run === main.id)) : closedRuns }
  await sendWith(s, main, NAMES).told()
  isClosed(true)
  const [wish] = await t.open()
  assert.deepEqual([wish!.text, wish!.files, wish!.shows], [null, undefined, undefined])
  isClosed(false)
  await t.press('yes')
  const page = pageOf(s)
  const { id } = await page.talk(main.sessionId)
  const asks = async () => (await page.text(id)).messages.find(({ side }) => side === 'asks')!
  assert.equal((await asks()).files!.length, 2)
  isClosed(true)
  const { text, missing, files, filesState } = await asks()
  assert.deepEqual([text, missing, files, filesState], [null, 'closed', undefined, undefined])
})

test('the other member gets neither the request, nor its files, nor the talk, and can’t answer for the person', async () => {
  const t = await scene(true)
  const { s, main, ids, other, at } = t
  await sendWith(s, main, NAMES).told()
  const [wish] = await t.open()
  const chat = `/subagents/chats/${main.sessionId}`
  const asOther = async (path: string, method?: string, body?: object) => {
    const res = await at(path, method, body, other)
    return [res.status, /plan\.md|prices\.md|shows/.test(await res.text())]
  }
  assert.deepEqual(await asOther(chat), [404, false])
  for (const answer of ['yes', 'no']) assert.deepEqual(await asOther(`${chat}/wishes/${wish!.id}/${answer}`, 'POST', { shows: wish!.shows }), [404, false])
  assert.deepEqual(await asOther(`/files/${ids[0]}`), [404, false])
  assert.deepEqual([await t.states(), await askedWith(s, main)], [['ask open'], []])
  await t.press('yes')
  await s.done(await copyOf(s), { text: 'Fine.' })
  const { id } = await pageOf(s).talk(main.sessionId)
  assert.deepEqual(await asOther(`/subagents/talks/${id}`), [404, false])
  assert.deepEqual(await asOther(`/files/${ids[0]}`), [404, false])
})

for (const isShared of [false, true]) test(`sub-agents off, on, and on with “Ask me first”, ${isShared ? 'with two members' : 'alone'}: no file goes, it goes at once, it waits for the yes`, async () => {
  const { s, main, ...t } = await scene(isShared)
  await s.settings({ on: false }, { otherChats: 'ask' })
  assert.match(await refusal(sendWith(s, main, NAMES)), /turned off/)
  assert.deepEqual([await t.open(), await askedWith(s, main)], [[], []])
  await s.settings({})
  await roundWith(s, main, NAMES, 'Fine.', 'ask')
  assert.deepEqual([await t.states(), (await askedWith(s, main)).map(({ names }) => names)], [[], [NAMES]])
  await s.settings({}, { otherChats: 'ask' })
  assert.match((await sendWith(s, main, NAMES, 'ask', 'And now?').told()).text, /has to agree first/)
  const [wish] = await t.open()
  await s.settings({ on: false }, { otherChats: 'ask' })
  const said = await t.press('yes', s, wish!.id, wish!.shows)
  assert.deepEqual([said.state, said.refused?.reason, (await askedWith(s, main)).length], ['gone', 'off', 1])
})

test('the talk shows with each round the files that went with that round', async () => {
  const { s, main } = await scene(false)
  await s.settings({})
  await roundWith(s, main, ['plan.md'], points(1), 'review', 'Round one')
  await roundWith(s, main, ['prices.md'], points(2), 'review', 'Round two')
  await roundWith(s, main, [], 'Agreed', 'review', 'Round three')
  const page = pageOf(s)
  const { messages } = await page.text((await page.talk(main.sessionId)).id)
  assert.deepEqual(messages.filter(({ side }) => side === 'asks').map(({ files }) => files?.map(file => ('name' in file ? file.name : null))), [['plan.md'], ['prices.md'], undefined])
  assert.deepEqual((await askedWith(s, main)).map(({ names }) => names.length), [1, 2, 2])
})
