import assert from 'node:assert/strict'
import type { AgentRun, AgentSession, WaitingAnswer } from '../../../../../shared/index.ts'
import type { RunnerCommand, RunSpec } from '../../machines/index.ts'
import { insideOf } from '../../runs/testing/turns.ts'
import { PROGRAMS, type Computer } from './bench.ts'
import { CHAT, own, type Said } from './ownLine.ts'
import type { Other } from './sideBySide.ts'

export const TAKING = PROGRAMS.map(program => ({ ...program, takesMessages: true }))
const about = (id: string, state: string) => ({ type: 'message', id, state })
type Server = Pick<Other, 'app'>

export async function open({ on = true, agents = TAKING as object[] } = {}) {
  const s = await own()
  s.platform.config.messagesNow = on
  await s.poll(s.desk, { agents })
  const seqs = new Map<string, number>()
  const post = (path: string, token: string, body: object, server: Server = s) => server.app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
  const tell = (spec: RunSpec, events: object[], server?: Server, at: Computer = s.desk) => {
    const seq = seqs.get(spec.id) ?? 0
    seqs.set(spec.id, seq + events.length)
    return post(`/api/runner/runs/${spec.id}/events`, at.token, { leaseToken: spec.leaseToken, events: events.map((event, i) => ({ seq: seq + i + 1, ...event })) }, server)
  }
  const says = async (spec: RunSpec, ...events: object[]) => {
    s.platform.clock.advance(1000)
    const res = await tell(spec, events)
    assert.equal(res.status, 200, await res.text())
  }
  const begin = async (message = 'Go') => {
    const spec = await s.main({ sessionId: CHAT, message })
    await says(spec, { type: 'started', sessionId: `agent-${spec.id.replace('_', '-')}`, opens: true })
    return spec
  }
  let accounts: object[] = []
  const signsIn = (...now: object[]) => { accounts = now }
  const polls = async (running: readonly string[], server?: Server, at: Computer = s.desk): Promise<RunnerCommand[]> => {
    s.platform.clock.advance(1000)
    const res = await post('/api/runner/poll', at.token, { agents, running, accounts, version: '99.0.0', commands: true, closes: true }, server)
    assert.equal(res.status, 200)
    return (await res.json() as { commands: RunnerCommand[] }).commands
  }
  const gets = async (spec: RunSpec, server?: Server) => (await polls([spec.id], server)).flatMap(command => (command.type === 'say' ? [`say ${command.text}`] : command.type === 'unsay' ? ['unsay'] : command.type === 'stop' ? ['stop'] : []))
  const writes = async (message: string, more: object = {}, server?: Server): Promise<WaitingAnswer> => {
    s.platform.clock.advance(1000)
    const { waiting, ...said } = await s.send(message, { now: true, ...more }, server)
    assert.ok(waiting, JSON.stringify(said))
    return waiting
  }
  const presses = (id: string, server?: Server) => s.request<WaitingAnswer & Pick<Said, 'error'>>(`/api/runs/waiting/${id}/now`, {}, server)
  const handed = async (spec: RunSpec, ...messages: string[]): Promise<string[]> => {
    const ids: string[] = []
    for (const message of messages) {
      const { id, state, run } = await writes(message)
      assert.deepEqual([state, run], ['handed', spec.id])
      ids.push(id)
    }
    assert.deepEqual(await gets(spec), messages.map(message => `say ${message}`))
    return ids
  }
  const rows = async () => (await insideOf(s.platform.db)).map(({ message, state }) => `${message || '-'} ${state}`)
  const shown = async () => ((await s.records.get(s.me, 'agentSessions', CHAT))!.data as unknown as AgentSession).activities.map(({ type, body, inside }) => `${type}${inside ? ' inside' : ''}: ${body}`)
  const record = async (id: string) => (await s.records.get(s.me, 'agentRuns', id))!.data as unknown as AgentRun
  const loses = async () => {
    s.platform.clock.advance(61_000)
    await s.runs.sweep()
  }
  return { ...s, tell, says, about, begin, signsIn, polls, gets, writes, presses, handed, rows, shown, record, loses }
}
export type Now = Awaited<ReturnType<typeof open>>
