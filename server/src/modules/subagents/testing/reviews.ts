import assert from 'node:assert/strict'
import type { RunSpec } from '../../machines/index.ts'
import { askRun, send } from './asks.ts'
import type { Bench } from './bench.ts'
import { PRICES } from './work.ts'

export const TEXT = 'The offer: 700, on 3 May.'
export const points = (...numbers: readonly number[]) => `I read it.\n\nOpen points:\n${numbers.map(number => `${number}. Point number ${number}`).join('\n')}`

export const review = (s: Bench, main: RunSpec, message = TEXT, chat = PRICES) => send(s, main, 'message_chat', { messages: [{ chat, message, kind: 'review' }] })

const seen = new WeakMap<Bench, string[]>()

export async function copyOf(s: Bench): Promise<RunSpec> {
  const known = seen.get(s) ?? []
  const copy = await askRun(s, known)
  seen.set(s, [...known, copy.id])
  return copy
}

export async function round(s: Bench, main: RunSpec, message: string, text: string, chat = PRICES): Promise<{ copy: RunSpec; told: string }> {
  const reply = review(s, main, message, chat).told()
  const copy = await Promise.race([copyOf(s), reply.then(({ text: early }) => assert.fail(early))])
  await s.done(copy, { text })
  const { text: told, isError } = await reply
  assert.ok(!isError, told)
  return { copy, told }
}

export const reviewsOf = async (s: Pick<Bench, 'platform'>, session: string) =>
  (await s.platform.db.query<{ id: string; stopped: boolean }>('select id, stopped_at is not null as stopped from subagents_reviews where main_session = $1 or asked_session = $1 order by created_at', [session])).rows
