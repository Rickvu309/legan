import { turnsIn } from '../../runs/testing/turns.ts'
import type { RunSpec } from '../../machines/index.ts'
import { CALL } from '../calls.ts'
import { office, send } from './asks.ts'
import type { Bench } from './bench.ts'
import type { Other } from './sideBySide.ts'
import { family } from './turns.ts'
import { calm } from './work.ts'

export async function scene(count = 1, more: object = {}) {
  const s = await office()
  const { main, session, subs, specs, turns, wakes, write } = await family(s, count, more)
  const sub = subs[0]!
  const says = (message: string, chat = 'A1', from: RunSpec = main) => send(s, from, 'message_chat', { messages: [{ chat, message }] }).told()
  const check = async (from: RunSpec = main) => (await send(s, from, 'check_subagents', {}).told()).text
  const own = () => turnsIn(s.platform.db, s.me, sub.session)
  const newest = async () => s.works((await own()).at(-1)!.id)
  const line = async () => (await s.runs.line.of(s.platform.db, s.me, session)).map(({ state, reason }) => (reason ? `${state}: ${reason}` : state))
  const ends = async () => {
    await s.done(main)
    await calm(s)
  }
  return { s, main, session, sub, spec: specs[0]!, specs, turns, wakes, write, says, check, own, newest, line, ends }
}

export async function lose(s: Bench): Promise<void> {
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await calm(s)
}
export const answered = (s: Bench, spec: RunSpec, text: string) => s.done(spec, { text })

export async function sayAs(s: Pick<Other, 'app'>, { tools }: RunSpec, id: string, name: string, input: object): Promise<string> {
  const response = await s.app.request(tools!.path, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tools!.token}`, [CALL]: id.repeat(32) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } }),
  })
  return (await response.json() as { result: { content: [{ text: string }] } }).result.content[0].text
}

export const messageAs = (s: Pick<Other, 'app'>, main: RunSpec, id: string, message: string): Promise<string> => sayAs(s, main, id, 'message_chat', { messages: [{ chat: 'A1', message }] })

export function asOlder({ platform: { db } }: Pick<Other, 'platform'>): void {
  const { tx } = db
  db.tx = <R>(...[work, ...more]: Parameters<typeof tx<R>>) => tx<R>(held => {
    const query = held.query.bind(held)
    held.query = (async (sql: string, values?: unknown[]) => (/update runs_waiting set state = 'stopped', reason = \$4/.test(sql) ? { rows: [], rowCount: 0 } : query(sql, values))) as typeof held.query
    return work(held)
  }, ...more)
}
