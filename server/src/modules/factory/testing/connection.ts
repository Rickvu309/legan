import type { TestContext } from 'node:test'
import type { WorkEvidence } from '../../../../../shared/index.ts'
import { HttpError, type RunId, type Tx } from '../../../platform/index.ts'
import type { TestPlatformOptions } from '../../../platform/testing/index.ts'
import type { RunSpec } from '../../machines/index.ts'
import type { AgentBuilder, Builder } from '../actor.ts'
import { BUILD_ENDED_TOPIC, type BuildEnded } from '../buildEnded.ts'
import { evidence } from './builds.ts'
import { withHandle } from './handle.ts'
import { setupPresses } from './presses.ts'

const refuse = (code: string): never => {
  throw new HttpError(403, code, 'For the agent only.')
}

export async function setupConnection(t: TestContext, options: Pick<TestPlatformOptions, 'limitHold'> = {}) {
  const s = await withHandle(t, () => setupPresses(options))
  const { db, outbox } = s.platform
  const { accountId } = s.person
  await db.query('create table connection (id text primary key, open boolean not null, barred text[] not null)')
  const { rows: [first] } = await db.query<{ id: string }>(`insert into connection values ('one', true, '{}'), ('two', true, '{}') returning id`)
  const agentOf = (id = first!.id): AgentBuilder & Builder => ({
    workspace: accountId, person: accountId, agent: { id, name: 'Claude Code' },
    still: async tx => {
      const { rows } = await tx.query<{ open: boolean }>('select open from connection where id = $1 for share', [id])
      if (!rows[0]?.open) refuse('connection_ended')
    },
    mayBuild: async (tx, { order, repository }) => {
      const { rows } = await tx.query('select 1 from connection where id = $1 and barred && $2', [id, [order, repository]])
      if (rows.length) refuse('not_in_scope')
    },
  })
  const register = (more: Partial<AgentBuilder> = {}) => s.handle.builds.connections(async (who, _order, work) => {
    const { rows } = await db.query('select 1 from connection where id = $1 and open', [who.agent.id])
    return work(rows.length ? { ...agentOf(who.agent.id), ...more } : null)
  })
  const disconnect = (id = 'one', q: Pick<Tx, 'query'> = db) => q.query('update connection set open = false where id = $1', [id])
  const bar = (what: string, id = 'one') => db.query('update connection set barred = array[$2] where id = $1', [id, what])
  const chat = async (sessionId: string): Promise<RunId> => {
    const run = await s.runs.start(accountId, { startedBy: accountId, sessionId, requestId: `${sessionId}-asks`, message: 'Build it', agent: 'claude', machineId: s.desk.machineId })
    await s.stop(run.id)
    return run.id
  }
  const page: Builder = { workspace: accountId, person: accountId }
  const ended: BuildEnded[] = []
  outbox.on<BuildEnded>(BUILD_ENDED_TOPIC, async ({ payload }) => void ended.push(payload))
  const events = async () => {
    await outbox.drain()
    return ended.splice(0).map(({ workOrder, attempt, askedBy, state, reason, isFinal }) => ({ workOrder, attempt, askedBy, state, reason, isFinal }))
  }
  const doneWith = (spec: RunSpec, more: Partial<WorkEvidence>) => s.desk.report(spec, [{ seq: 1, type: 'done', text: 'Done.', evidence: evidence({ branch: spec.work?.action === 'build' ? spec.work.branch ?? '' : '', ...more }) }])
  const runOf = async (order: string, n = 1) => s.runs.get(accountId, (await s.attemptOf(order, n))!.run as RunId)
  return { ...s, accountId, builds: s.handle.builds, agentOf, agent: agentOf(), page, register, disconnect, bar, chat, events, doneWith, runOf }
}
