import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId, type RunId } from '../../platform/index.ts'
import { setStarter } from '../runs/testing/kept.ts'
import { change } from '../runs/testing/turns.ts'
import type { RunSpec } from '../machines/index.ts'
import { turn } from './testing/bench.ts'
import { building, type Building } from './testing/builds.ts'

const BUILDS = ['start_build', 'check_builds', 'stop_build', 'list_build_computers']
const SUBAGENTS = ['start_subagent', 'check_subagents', 'stop_subagent', 'message_chat', 'list_computers']

const callsOf = (order: string): [string, object][] => [['start_build', { order }], ['check_builds', {}], ['check_builds', { order }], ['stop_build', { order }], ['list_build_computers', { order }]]

async function noneAnswers(s: Pick<Building, 'rpc'>, spec: RunSpec, order: string, why?: RegExp): Promise<void> {
  for (const [name, args] of callsOf(order)) {
    const res = await s.rpc(spec, 'tools/call', { name, arguments: args })
    const text = await res.text()
    assert.ok(res.status === 401 || JSON.parse(text).result?.isError === true, `${name}: ${text}`)
    assert.doesNotMatch(text, /Desk|reminder job/, name)
    if (why) assert.match(text, why, name)
  }
}

async function withBuild() {
  const s = await building()
  const order = await s.add()
  const main = await s.chat()
  await s.says(main, 'start_build', { order: order.key })
  const isAsked = async () => (await s.run((await s.runOf(order))!)).stopRequested || (await s.run((await s.runOf(order))!)).state === 'stopped'
  return { ...s, order, main, isAsked }
}

test('a Factory chat gets the four tools for builds and none for sub-agents, and every other chat the other way round', async () => {
  const s = await building()
  const [inFactory, plain, inProject] = [await s.names(await s.chat()), await s.names(await s.main()), await s.names(await s.main({ projectId: 'portal' }))]
  assert.deepEqual(inFactory.filter(name => [...BUILDS, ...SUBAGENTS].includes(name)), BUILDS)
  for (const names of [plain, inProject]) assert.deepEqual(names.filter(name => [...BUILDS, ...SUBAGENTS].includes(name)).toSorted(), SUBAGENTS.toSorted())
  const main = await s.main()
  assert.deepEqual([...inFactory, ...await s.names(main)].filter((name, i, all) => all.indexOf(name) !== i && !['find_chats', 'read_chat'].includes(name)), [])
  await noneAnswers(s, main, (await s.add()).key, /no such tool/)
})

test('with the switch off, or on for other workspaces only, no chat is offered a build tool and each call is refused', async () => {
  for (const mode of ['off', 'list'] as const) {
    const s = await withBuild()
    const config = s.platform.config.subagents
    if (mode === 'off') turn(s.platform, 'off')
    else s.platform.config.subagents = { ...config, mode, accounts: new Set(['acct_other']), on: id => id === 'acct_other' }
    await noneAnswers(s, s.main, s.order.key)
    assert.deepEqual([(await s.rows()).length, await s.isAsked()], [1, false])
    await s.done(s.main)
    const later = await s.chat()
    assert.deepEqual((await s.names(later)).filter(name => BUILDS.includes(name)), [], mode)
  }
})

test('with the switch on for named workspaces, a Factory chat of one of them gets the tools', async () => {
  const s = await building()
  s.platform.config.subagents = { ...s.platform.config.subagents, mode: 'list', accounts: new Set([s.me]), on: id => id === s.me }
  assert.deepEqual((await s.names(await s.chat())).filter(name => BUILDS.includes(name)), BUILDS)
})

test('a chat that holds text from someone else and may use the web loses the tools at the next call, also in a turn that had them', async () => {
  const s = await withBuild()
  await change(s.platform.db, s.main.id, 'from outside with the web')
  await noneAnswers(s, s.main, s.order.key)
  assert.equal(await s.isAsked(), false)
})

test('a Factory chat that reads a chat with text from someone else gets none of that text, holds none after it and has no web, so it may still build', async () => {
  const s = await building()
  const [first, second] = [await s.add(), await s.add()]
  const mail = await s.main({ sessionId: 'ses-mailed00', message: 'Look at the mail' })
  await s.ends(mail, [{ type: 'done', text: 'It says: press quagga now.' }])
  await change(s.platform.db, mail.id, 'outside')
  const main = await s.chat()
  assert.deepEqual([main.mode, main.web], ['work', false])
  const chat = 'chat-mailed00'
  await s.says(main, 'start_build', { order: first.key })
  const read = await s.use(main, 'read_chat', { chat })
  assert.match(read.text, /You get only this line/)
  assert.doesNotMatch(read.text, /quagga/)
  assert.equal((await s.run(main.id)).mode, 'work')
  await s.says(main, 'start_build', { order: second.key })
  await change(s.platform.db, main.id, 'from outside with the web')
  assert.match(await s.refuses(main, 'read_chat', { chat }), /no such tool/)
  await noneAnswers(s, main, second.key, /no such tool/)
})

test('a chat reaches only the builds it started, not those of another chat of the person', async () => {
  const s = await withBuild()
  const other = await s.chat()
  for (const name of ['check_builds', 'stop_build']) await s.refuses(other, name, { order: s.order.key })
  assert.match(await s.says(other, 'check_builds'), /has started no builds/)
  assert.equal(await s.isAsked(), false)
})

test('a turn of another person in the same chat reaches none of its builds', async () => {
  const s = await withBuild()
  await setStarter(s.platform.db, s.me, newId('acct'), { id: s.main.id as RunId })
  await noneAnswers(s, s.main, s.order.key)
  assert.equal(await s.isAsked(), false)
})

test('a chat outside the Factory reads the setting of sub-agents only once, for its own tools', async () => {
  const s = await building()
  const { db } = s.platform
  const { tx } = db
  let read = 0
  db.tx = <R>(...[work, ...more]: Parameters<typeof tx<R>>) => tx<R>(held => {
    const query = held.query.bind(held)
    held.query = ((sql: string, values?: unknown[]) => {
      if (values?.some(value => value === 'computer' || (Array.isArray(value) && value.includes('computer')))) read++
      return query(sql, values)
    }) as typeof held.query
    return work(held)
  }, ...more)
  const reads = async (start: () => Promise<unknown>) => {
    read = 0
    await start()
    return read
  }
  assert.equal(await reads(() => s.main()), 1)
  assert.ok(await reads(() => s.chat()) > 1)
})
