import assert from 'node:assert/strict'
import type { RunId } from '../../../platform/index.ts'
import type { RunSpec } from '../../machines/index.ts'
import { turnsIn } from '../../runs/testing/turns.ts'
import { bench, PROGRAMS, type Bench } from './bench.ts'
import { isWake } from './turns.ts'

export const FORKS = PROGRAMS.map(program => ({ ...program, forks: true }))
const TRIES = 200

export async function office(options: Parameters<typeof bench>[0] = {}) {
  const s = await bench(options)
  await s.poll(s.desk, { agents: FORKS })
  return s
}

export async function oldChat(s: Bench, session: string, turns: readonly (readonly [string, string])[] = [['How much is it?', 'It costs 700.']], more: object = {}): Promise<RunSpec> {
  let last: RunSpec | null = null
  for (const [message, text] of turns) {
    s.platform.clock.advance(1)
    last = await s.main({ sessionId: session, message, ...more })
    await s.done(last, { text })
  }
  return last!
}

type Told = { text: string; isError: boolean }

export function send(s: Bench, spec: RunSpec, name: string, input: object) {
  assert.ok(spec.tools, 'this work got no tools')
  const { path, token } = spec.tools
  const response = Promise.resolve(s.call(path, token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } }))
  const told = async (): Promise<Told> => {
    const res = await response
    assert.equal(res.status, 200)
    const { result } = await res.json() as { result: { content: [{ text: string }]; isError?: boolean } }
    return { text: result.content[0].text, isError: result.isError === true }
  }
  return { response, told }
}

export async function askRun(s: Bench, not: readonly string[] = []): Promise<RunSpec> {
  for (let i = 0; i < TRIES; i++) {
    const spec = (await s.poll(s.desk)).find(one => one.sessionId.startsWith('ask-') && !not.includes(one.id))
    if (spec) return spec
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('No question came to the computer.')
}

export async function askRuns(s: Bench, count: number): Promise<RunSpec[]> {
  const found: RunSpec[] = []
  for (let i = 0; i < TRIES && found.length < count; i++) {
    found.push(...(await s.poll(s.desk)).filter(one => one.sessionId.startsWith('ask-')))
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.equal(found.length, count)
  return found
}

export const question = (s: Bench, main: RunSpec, chat: string, message = 'What did you find?') => send(s, main, 'message_chat', { messages: [{ chat, message, kind: 'ask' }] })

export async function leaves(sent: ReturnType<typeof question>): Promise<void> {
  await (await sent.response).body!.cancel()
}

export async function refusal(sent: ReturnType<typeof question>): Promise<string> {
  const { text, isError } = await sent.told()
  assert.ok(isError, text)
  return text
}

export async function answer(s: Bench, main: RunSpec, chat: string, message: string, text: string): Promise<{ copy: RunSpec; told: string }> {
  const sent = question(s, main, chat, message)
  const reply = sent.told()
  const copy = await Promise.race([askRun(s), reply.then(({ text: early }) => assert.fail(early))])
  await s.done(copy, { text })
  const { text: told, isError } = await reply
  assert.ok(!isError, told)
  return { copy, told }
}

export const wakesOf = async (s: Bench, main: RunSpec) => (await turnsIn(s.platform.db, s.me, main.sessionId)).filter(isWake)

export const asksOf = async (s: Bench, main: RunSpec) => (await s.platform.db.query<{ run: RunId; tries: number; stopped: string | null }>('select run_id as run, tries, stopped_by as stopped from subagents_asks where account_id = $1 and main_session = $2 order by n', [s.me, main.sessionId])).rows

export async function asker(s: Bench, more: Parameters<Bench['main']>[0] = {}): Promise<RunSpec> {
  const main = await s.main(more)
  await s.report(main, [])
  return main
}

export async function askedBefore(s: Bench, count: number): Promise<void> {
  await s.platform.db.query(`insert into subagents_asks (account_id, main_session, request_key, started_by, main_run, request_run, asked_session, talk, run_id, created_at)
    select account_id, main_session, 'k' || i, started_by, main_run, request_run, 'ses-else', 'ask-else', 'run_' || i, created_at from subagents_asks, generate_series(1, $2::int) i where account_id = $1`, [s.me, count])
}
