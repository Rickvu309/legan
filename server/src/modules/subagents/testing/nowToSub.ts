import assert from 'node:assert/strict'
import type { AgentSession } from '../../../../../shared/index.ts'
import type { RunnerCommand, RunSpec } from '../../machines/index.ts'
import { insideOf, turnsIn } from '../../runs/testing/turns.ts'
import { FORKS, office, send } from './asks.ts'
import type { Bench } from './bench.ts'
import type { Other } from './sideBySide.ts'
import { family } from './turns.ts'
import { calm } from './work.ts'

type Options = { on?: boolean; stays?: boolean; count?: number; more?: object; agents?: object[]; opens?: boolean; document?: string; before?: (s: Bench) => Promise<unknown> }

export function talk(s: Bench, agents: readonly object[]) {
  const seqs = new Map<string, number>()
  const post = (path: string, body: object, server: Pick<Other, 'app'> = s) => server.app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.desk.token}` }, body: JSON.stringify(body) })
  const tell = (spec: RunSpec, events: object[], server?: Pick<Other, 'app'>) => {
    const seq = seqs.get(spec.id) ?? 0
    seqs.set(spec.id, seq + events.length)
    return post(`/api/runner/runs/${spec.id}/events`, { leaseToken: spec.leaseToken, events: events.map((event, i) => ({ seq: seq + i + 1, ...event })) }, server)
  }
  const reports = async (spec: RunSpec, ...events: object[]) => {
    s.platform.clock.advance(1000)
    const res = await tell(spec, events)
    assert.equal(res.status, 200, await res.text())
    await calm(s)
  }
  const alive = new Set<string>()
  const specs = new Map<string, RunSpec>()
  const polls = async (running: readonly string[], server?: Pick<Other, 'app'>): Promise<RunnerCommand[]> => {
    s.platform.clock.advance(1000)
    const res = await post('/api/runner/poll', { agents, running: [...new Set([...alive, ...running])], accounts: [], version: '99.0.0', commands: true, closes: true }, server)
    assert.equal(res.status, 200)
    const { commands } = await res.json() as { commands: RunnerCommand[] }
    for (const command of commands) if (command.type === 'run') specs.set(command.run.id, command.run)
    return commands
  }
  const works = async (id: string): Promise<RunSpec> => {
    for (let i = 0; i < 20 && !specs.has(id); i++) await polls([])
    const spec = specs.get(id)
    assert.ok(spec, 'the computer has the turn')
    alive.add(id)
    return spec
  }
  const opens = async (id: string): Promise<RunSpec> => {
    const spec = await works(id)
    await reports(spec, { type: 'started', sessionId: `agent-${id.replace('_', '-')}`, opens: true })
    return spec
  }
  const gets = async (spec: RunSpec, server?: Pick<Other, 'app'>) => (await polls([spec.id], server)).flatMap(command => (command.type === 'say' ? [command.text] : command.type === 'run' ? [] : [command.type]))
  return { tell, reports, polls, gets, alive, works, opens }
}

export async function nowScene({ on = true, stays = false, count = 1, more = {}, agents = FORKS.map(program => ({ ...program, takesMessages: true, ...(stays && { messagesStay: true }) })), opens = true, document, before }: Options = {}) {
  const s = await office()
  s.platform.config.messagesNow = on
  await s.poll(s.desk, { agents })
  if (document) await s.write('documents', document, { title: document, body: 'x' })
  await before?.(s)
  const its = await family(s, count, more)
  const { main, session, subs, specs } = its
  const sub = subs[0]!
  const spec = specs[0]!
  const lines = talk(s, agents)
  for (const one of specs) await lines.reports(one, { type: 'started', sessionId: `agent-${one.id.replace('_', '-')}`, ...(opens && { opens: true }) })
  for (const { id } of [main, ...specs]) lines.alive.add(id)
  const says = (message: string, from: RunSpec = main, chat = 'A1') => send(s, from, 'message_chat', { messages: [{ chat, message }] }).told()
  const check = async (from: RunSpec = main) => (await send(s, from, 'check_subagents', {}).told()).text
  const stops = async (from: RunSpec = main) => (await send(s, from, 'stop_subagent', { chat: 'A1' }).told()).text
  const states = async () => (await insideOf(s.platform.db)).map(({ state, reason }) => (reason ? `${state}: ${reason}` : state))
  const own = () => turnsIn(s.platform.db, s.me, sub.session)
  const ids = async () => (await s.runs.line.of(s.platform.db, s.me, session)).map(({ id }) => id)
  const ends = async (events: object, by: RunSpec = spec) => {
    lines.alive.delete(by.id)
    await lines.reports(by, { type: 'done', text: 'So.', ...events })
  }
  const shown = async () => ((await s.records.get(s.me, 'agentSessions', sub.session))!.data as unknown as AgentSession).activities
  const wake = async () => {
    await s.done(main)
    lines.alive.delete(main.id)
    await calm(s)
    return (await its.wakes()).map(({ prompt }) => prompt)
  }
  const nextTurn = async (extra: object = {}) => {
    await s.done(main)
    lines.alive.delete(main.id)
    await calm(s)
    return lines.works((await its.write('And now?', extra)).id)
  }
  return { ...lines, nextTurn, s, main, session, sub, spec, specs, subs, turns: its.turns, wakes: its.wakes, write: its.write, says, check, stops, states, own, ids, ends, shown, wake }
}
export type NowScene = Awaited<ReturnType<typeof nowScene>>

export const heard = (ids: Partial<Record<'read' | 'unread' | 'unclear', readonly string[]>> = {}) => ({ messages: { read: [], unread: [], unclear: [], ...ids } })
