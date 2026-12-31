import assert from 'node:assert/strict'
import type { RunSpec } from '../../machines/index.ts'
import { turnsIn } from '../../runs/testing/turns.ts'
import { asker, office, oldChat, refusal, send, wakesOf } from './asks.ts'
import type { Bench } from './bench.ts'

export const PRICES = 'chat-prices00'
export const TO = 'ses-prices00'
export const TASK = 'Write the offer'

export async function workplace(more: object = {}) {
  const s = await office()
  await oldChat(s, TO, undefined, more)
  return { s, main: await asker(s) }
}

const work = (s: Bench, main: RunSpec, message: string, chat: string) => send(s, main, 'message_chat', { messages: [{ chat, message, kind: 'work' }] })

export async function give(s: Bench, main: RunSpec, message = TASK, chat = PRICES): Promise<string> {
  const { text, isError } = await work(s, main, message, chat).told()
  assert.ok(!isError, text)
  return text
}

export const isRefused = (s: Bench, main: RunSpec, chat = PRICES, message = TASK): Promise<string> => refusal(work(s, main, message, chat))

export async function takeBack(s: Bench, main: RunSpec): Promise<{ text: string; isError: boolean }> {
  return send(s, main, 'stop_subagent', { chat: PRICES }).told()
}

export async function calm(s: Bench): Promise<void> {
  for (let i = 0; i < 3; i++) await s.drain()
}

export const turnsOf = async (s: Bench, session = TO) => turnsIn(s.platform.db, s.me, session)

export async function working(s: Bench, message = TASK, session = TO): Promise<RunSpec> {
  await calm(s)
  const last = (await turnsOf(s, session)).at(-1)
  assert.equal(last?.message, message)
  return s.works(last.id)
}

export async function news(s: Bench, main: RunSpec): Promise<string[]> {
  await calm(s)
  return (await wakesOf(s, main)).map(({ message, prompt }) => `${message}\n${prompt}`)
}

export async function newsTurn(s: Bench, main: RunSpec): Promise<RunSpec> {
  await calm(s)
  const wake = (await wakesOf(s, main)).at(-1)
  assert.ok(wake, 'no turn with news')
  const spec = await s.works(wake.id)
  await s.report(spec, [])
  return spec
}
