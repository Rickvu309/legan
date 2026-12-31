import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { waitFor } from '../../platform/testing/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { ADDRESS, ALL, asked, call, doorway, heard, overHttp } from './testing/doorway.ts'

type Door = Awaited<ReturnType<typeof doorway>>
type Told = { isError?: boolean; content: [{ text: string }]; structuredContent?: Record<string, unknown> }
const lines: string[] = []
const say = (...words: unknown[]) => void lines.push(words.map(one => typeof one === 'string' ? one : JSON.stringify(one)).join(' '))
const says = async (d: Door, token: string, name: string, given: Record<string, unknown> = {}) => (await heard(await d.post(token, call(name, given)))).result as unknown as Told
const cursorOf = async (d: Door, token: string, id?: string) => (await says(d, token, 'wait', id ? { id } : {})).structuredContent?.['cursor']
const listeners = (d: Door, count: number) => waitFor(`${count} listeners`, () => d.records.listenerCount() === count, { timeoutMs: 15_000 })
const start = async (d: Door, place: AccountId, by: AccountId, session = 'ses-one') => (await d.runs.start(place, { sessionId: session, agent: 'claude', message: 'Plan', startedBy: by })).id

test('J a whole wait through the door in real time', { timeout: 120_000 }, async t => {
  const d = await doorway(t)
  const who = await d.person()
  const id = await start(d, who.accountId as AccountId, who.accountId as AccountId)
  const { token } = await d.connect(who)
  const cursor = await cursorOf(d, token, id)
  const at = performance.now()
  const told = await says(d, token, 'wait', { id, cursor })
  say('J', Math.round(performance.now() - at), 'ms', told.isError ?? false, told.content[0].text)
})

test('K a member who is removed during the wait', { timeout: 60_000 }, async t => {
  const d = await doorway(t)
  const [owner, member] = [await d.person(), await d.person()]
  const place = owner.accountId as AccountId
  await d.join(place, member.accountId as AccountId)
  const id = await start(d, place, member.accountId as AccountId)
  const { token } = await d.connect(member, ALL, place)
  const cursor = await cursorOf(d, token, id)
  const sent = asked(says(d, token, 'wait', { id, cursor }))
  await listeners(d, 1)
  const at = performance.now()
  await membersFor(d.platform.db, place).leave(member.accountId as AccountId)
  const { content } = await sent
  say('K', Math.round(performance.now() - at), 'ms', content[0].text)
  await listeners(d, 0)
  say('K next call', (await d.post(token, call('wait', { id, cursor }))).status)
})

test('L a caller that hangs up and calls again at once', { timeout: 60_000 }, async t => {
  const d = await doorway(t)
  const who = await d.person()
  const id = await start(d, who.accountId as AccountId, who.accountId as AccountId)
  const { token } = await d.connect(who)
  const cursor = await cursorOf(d, token, id)
  const fetch = await overHttp(t, d.app)
  const gone = new AbortController()
  for (let n = 0; n < 4; n++) await fetch(ADDRESS, { method: 'POST', signal: gone.signal, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` }, body: JSON.stringify(call('wait', { id, cursor })) })
  await listeners(d, 4)
  await new Promise(r => setTimeout(r, 700))
  gone.abort()
  const at = performance.now()
  const refused: number[] = []
  for (;;) {
    const told = await says(d, token, 'wait', { id })
    if (!told.isError) break
    refused.push(Math.round(performance.now() - at))
    await new Promise(r => setTimeout(r, 20))
  }
  say('L refused', refused.length, 'times, free after', Math.round(performance.now() - at), 'ms')
})


test('Z report', () => assert.fail(`REPORT\n${lines.join('\n')}\nEND`))
