import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import { waitFor } from '../../platform/testing/index.ts'
import { asked, call, doorway, heard } from './testing/doorway.ts'

type Door = Awaited<ReturnType<typeof doorway>>
type Told = { isError?: boolean; content: [{ text: string }]; structuredContent?: Record<string, unknown> }
const lines: string[] = []
const say = (...words: unknown[]) => void lines.push(words.map(one => typeof one === 'string' ? one : JSON.stringify(one)).join(' '))
const says = async (d: Door, token: string, name: string, given: Record<string, unknown> = {}) => (await heard(await d.post(token, call(name, given)))).result as unknown as Told
const cursorOf = async (d: Door, token: string) => (await says(d, token, 'wait')).structuredContent?.['cursor']
const listeners = (d: Door, count: number) => waitFor(`${count} listeners`, () => d.records.listenerCount() === count, { timeoutMs: 15_000 })

test('M sixty waits for anything that needs the person, thirty changes for each person, a pool of ten', { timeout: 180_000 }, async t => {
  const before = process.env['LEGAN_PG_POOL_MAX']
  process.env['LEGAN_PG_POOL_MAX'] = '10'
  const d = await doorway(t)
  if (before === undefined) delete process.env['LEGAN_PG_POOL_MAX']
  else process.env['LEGAN_PG_POOL_MAX'] = before
  const people: { who: Awaited<ReturnType<Door['person']>>; tokens: string[] }[] = []
  for (let n = 0; n < 5; n++) {
    const who = await d.person()
    people.push({ who, tokens: [(await d.connect(who)).token, (await d.connect(who)).token, (await d.connect(who)).token] })
  }
  const other = await d.connect(await d.person())
  const round = async (name: string, change: boolean) => {
    const times: number[] = []
    const changes = change ? Promise.all(people.map(async ({ who }) => {
      for (let n = 0; n < 30; n++) { await d.put(who.accountId as AccountId, 'issues', `${name}-${n}`, { title: 'x', team: null, status: 'todo', project: null, labels: [] }); await new Promise(r => setTimeout(r, 200)) }
    })) : null
    for (let n = 0; n < 25; n++) { const at = performance.now(); const told = await says(d, other.token, 'status'); if (told.isError) say('M status', told.content[0].text); times.push(performance.now() - at) }
    await changes
    const sorted = times.toSorted((a, b) => a - b)
    say('M', name, 'status median', Math.round(sorted[12]!), 'worst', Math.round(sorted.at(-1)!))
  }
  await round('quiet', true)
  const waits: Promise<Told>[] = []
  for (const { tokens } of people) for (const token of tokens) {
    const cursor = await cursorOf(d, token)
    for (let n = 0; n < 4; n++) waits.push(asked(says(d, token, 'wait', { cursor })))
  }
  await listeners(d, 60)
  await round('resting', false)
  await round('busy', true)
  say('M still waiting', d.records.listenerCount())
  const at = performance.now()
  for (const { who } of people) await d.put(who.accountId as AccountId, 'issues', 'due', { title: 'x', team: null, status: 'todo', project: null, labels: [], dueDate: '2020-01-01' })
  const kinds = new Map<string, number>()
  for (const one of await Promise.all(waits)) { const said = one.isError ? one.content[0].text : `changed ${String(one.structuredContent?.['changed'])}`; kinds.set(said, (kinds.get(said) ?? 0) + 1) }
  say('M answers', Object.fromEntries(kinds), Math.round(performance.now() - at), 'ms')
  await listeners(d, 0)
})

test('Z report', () => assert.fail(`REPORT\n${lines.join('\n')}\nEND`))
