import assert from 'node:assert/strict'
import type { AgentSession, WaitingAnswer, WaitingItem, WaitingText } from '../../../../../shared/index.ts'
import type { RunSpec } from '../../machines/index.ts'
import { turnsIn } from '../../runs/testing/turns.ts'
import { asker } from './asks.ts'
import { bench } from './bench.ts'
import type { Other } from './sideBySide.ts'

export const CHAT = 'ses-own-line'
export type Said = { status: number; run?: { id: string; state: string }; waiting?: WaitingAnswer; error?: { code: string; message: string } }

export async function own(options: Parameters<typeof bench>[0] = {}) {
  const s = await bench(options)
  let n = 0
  const request = async <T>(path: string, body?: object, on: Pick<Other, 'app'> = s, headers: Record<string, string> = s.person.headers): Promise<T & { status: number }> => {
    const res = await on.app.request(path, { headers, ...(body && { method: 'POST', body: JSON.stringify(body) }) })
    return { status: res.status, ...await res.json() as T }
  }
  const send = (message: string, more: object = {}, on?: Pick<Other, 'app'>) => request<Said>('/api/runs', { sessionId: CHAT, requestId: `page-${++n}`, message, waits: true, ...more }, on)
  const waits = async (message: string, more: object = {}): Promise<WaitingAnswer> => {
    const { waiting, ...said } = await send(message, more)
    assert.ok(waiting, JSON.stringify(said))
    return waiting
  }
  const press = (what: 'send' | 'remove', id: string, on?: Pick<Other, 'app'>) => request<WaitingText & Pick<Said, 'error'>>(`/api/runs/waiting/${id}/${what}`, {}, on)
  const read = (id: string) => request<WaitingText & Pick<Said, 'error'>>(`/api/runs/waiting/${id}`)
  const line = async (): Promise<WaitingItem[]> => ((await s.records.get(s.me, 'agentSessions', CHAT))?.data as unknown as AgentSession | undefined)?.line ?? []
  const states = async () => (await line()).map(({ state }) => state)
  const messages = async () => (await turnsIn(s.platform.db, s.me, CHAT)).map(({ message }) => message)
  const working = async (message = 'Go'): Promise<RunSpec> => asker(s, { sessionId: CHAT, message })
  const newest = async () => s.works((await turnsIn(s.platform.db, s.me, CHAT)).at(-1)!.id)
  const ends = async () => {
    await s.done(await newest())
    await s.drain()
  }
  const tidy = async () => { for (let i = 0; i < 5; i++) await s.runs.sweep() }
  const kept = async () => JSON.stringify((await s.platform.db.query('select message, sent, said from runs_waiting where from_session is null order by n')).rows)
  const inbox = async () => (await s.records.list(s.me, 'inbox')).map(({ data }) => JSON.stringify(data))
  return { ...s, request, send, waits, press, read, line, states, messages, working, newest, ends, kept, inbox, tidy }
}
export type Own = Awaited<ReturnType<typeof own>>
