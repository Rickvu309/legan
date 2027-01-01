import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import type { RunSpec } from '../../machines/index.ts'
import { turnsIn } from '../../runs/testing/turns.ts'
import { asker, office, wakesOf } from './asks.ts'
import type { Bench } from './bench.ts'
import type { Other } from './sideBySide.ts'
import { sayAs } from './waiting.ts'
import { calm } from './work.ts'

export const TO_START = { subagents: [{ key: 'price', title: 'price', task: 'Do price' }], wait: true }
const STILL = Symbol('still waits')
export const soon = (told: Promise<string>): Promise<string | typeof STILL> => Promise.race([told, sleep(600, STILL)])
export const waits = async (told: Promise<string>): Promise<void> => assert.equal(await soon(told), STILL)
export const count = (text: string, words: string): number => text.split(words).length - 1

export async function arrives(s: Bench, main: RunSpec): Promise<void> {
  for (let i = 0; i < 1_000; i++) {
    if ((await s.runs.line.of(s.platform.db, s.me, main.sessionId)).some(({ state }) => state === 'waiting' || state === 'handed')) return
    await sleep(10)
  }
  throw new Error('The message did not reach the sub-agent.')
}

type Server = Pick<Other, 'app'>
type Saying = { wait?: boolean; each?: boolean; on?: Server }

export async function staying(options: Parameters<typeof office>[0] = {}, more: Parameters<Bench['main']>[0] = {}) {
  const s = await office(options)
  const main = await asker(s, more)
  const subs = new Map<string, RunSpec>()
  let ids = 0
  const begins = (names: readonly string[], { wait = true, each = false, on = s }: Saying = {}, id = (++ids).toString(16), from = main) =>
    sayAs(on, from, id, 'start_subagent', { subagents: names.map(key => ({ key, title: key, task: `Do ${key}` })), ...(wait && { wait }), ...(each && { each }) })
  const tells = (message: string, { wait = true, on = s, chat = 'A1' }: Saying & { chat?: string } = {}, id = (++ids).toString(16), from = main) =>
    sayAs(on, from, id, 'message_chat', { messages: [{ chat, message }], ...(wait && { wait }) })
  const work = async (known: readonly string[] = [...subs.keys()]): Promise<RunSpec> => {
    for (let i = 0; i < 300; i++) {
      for (const spec of await s.poll(s.desk)) if (spec.sessionId.startsWith('sub-')) subs.set(spec.id, spec)
      const found = [...subs.values()].find(({ id }) => !known.includes(id))
      if (found) return found
      await sleep(10)
    }
    throw new Error('No sub-agent came to the computer.')
  }
  const works = async (many: number): Promise<RunSpec[]> => {
    const found: RunSpec[] = []
    const before = [...subs.keys()]
    for (let i = 0; i < many; i++) found.push(await work([...before, ...found.map(({ id }) => id)]))
    return found.toSorted((a, b) => a.prompt.localeCompare(b.prompt))
  }
  const ends = async (from = main) => {
    await s.done(from)
    await calm(s)
  }
  const turns = () => turnsIn(s.platform.db, s.me, main.sessionId)
  const wakes = async () => (await wakesOf(s, main)).map(({ prompt }) => prompt)
  const next = async (message = 'And now?') => (await s.main({ sessionId: main.sessionId, message })).prompt
  const later = async (words: string): Promise<number> => {
    const brought = (await wakes()).reduce((sum, prompt) => sum + count(prompt, words), 0)
    return brought || count(await next(), words)
  }
  return { s, main, begins, tells, work, works, ends, turns, wakes, next, later }
}
export type Staying = Awaited<ReturnType<typeof staying>>
