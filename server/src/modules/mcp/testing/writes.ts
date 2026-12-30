import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { startModules, ToolRefused, type AccountId, type Module, type ModuleHandle } from '../../../platform/index.ts'
import type { TestPlatform } from '../../../platform/testing/index.ts'
import { bot } from '../../bot/index.ts'
import { decks } from '../../decks/index.ts'
import { documents } from '../../documents/index.ts'
import { factory } from '../../factory/index.ts'
import { files } from '../../files/index.ts'
import { grants } from '../../grants/index.ts'
import { identity } from '../../identity/index.ts'
import { machines } from '../../machines/index.ts'
import { needs } from '../../needs/index.ts'
import { runs } from '../../runs/index.ts'
import { workspace, type WorkspaceHandle } from '../../workspace/index.ts'
import { createCalls, type Calls } from '../call.ts'
import { mcp } from '../index.ts'
import { createActionLog } from '../log.ts'
import { MISSING } from '../scope.ts'
import type { Call, Outcome, WriteTool } from '../types.ts'

export const LATER: readonly Module[] = [files, machines, runs, decks, documents, factory, needs, bot, mcp]
export const EVERY_MODULE: readonly Module[] = [identity, workspace, grants, ...LATER]

export type Point = 'asked' | 'held' | 'written' | 'marked' | 'committed' | 'answering'
const told = async ({ records: [record] }: Outcome) => ({ text: String(record?.id), data: { id: record?.id } })
type Job = { ms: number; job: () => unknown }

export type Server = {
  platform: TestPlatform
  handles: ModuleHandle[]
  records: WorkspaceHandle
  calls: Calls
  jobs: readonly Job[]
  at: { reached(point: Point): Promise<void> }
  made(place: AccountId, tool: string): Promise<number>
}

export function serverOn(platform: TestPlatform): Server {
  const handles = startModules(EVERY_MODULE, platform)
  const handleOf = <H extends object>(module: Module<H>) => handles[EVERY_MODULE.indexOf(module)] as H
  const [records, connected, work, { plan }] = [handleOf(workspace), handleOf(grants), handleOf(runs), handleOf(factory)]
  const { db } = platform
  const at: Server['at'] = { reached: async () => {} }
  const labels = { title: 'Stand-in', words: 'Stands in.', app: 'office', level: 'act', writes: true, destructive: false, idempotent: true } as const

  const issueInput = {
    title: z.string(),
    project: z.string().default('launch'),
    labels: z.array(z.object({ name: z.string(), color: z.string().optional() })).default([]),
    marks: z.record(z.string(), z.string()).default({}),
    fact: z.string().default('word'),
  }
  const issueTool = (name: string, asks: boolean): WriteTool<typeof issueInput> => ({
    ...labels, name, input: issueInput,
    async write({ title, project, fact }, call) {
      await at.reached('held')
      const id = `issue-${randomUUID()}`
      const outcome = await db.tx(async tx => {
        const write = async () => {
          const [result] = await records.mutate<string>(call.actor, 'browser', [{ mutationId: randomUUID(), collection: 'issues', id, op: 'put', data: { title, team: null, project } }], { tx })
          assert.equal(result?.status, 'applied')
          return { records: [{ kind: 'issue', id, before: null, after: result.record.rev }], facts: { fact } }
        }
        const made = asks ? await (await call.scopeIn(tx)).change({ projects: [project] }, write, () => ({ issues: [id] })) : await write()
        await at.reached('written')
        await call.done(tx, made)
        await at.reached('marked')
        return made
      })
      await at.reached('committed')
      return outcome
    },
    async answer({ records: [record] }: Outcome, call: Call) {
      await at.reached('answering')
      const [row] = await db.tx(async tx => (await call.scopeIn(tx)).list('issues', { ids: [String(record?.id)] }))
      if (!row) throw new ToolRefused(MISSING)
      return { text: String(row.data?.['title']), data: { id: row.id } }
    },
  })

  const requirementInput = { title: z.string() }
  const requirement: WriteTool<typeof requirementInput> = {
    ...labels, name: 'requirement', app: 'factory', input: requirementInput,
    async write({ title }, call) {
      await at.reached('held')
      const { id } = await plan.createRequirement(call.actor, { requestId: call.key, project: 'launch', title })
      await at.reached('committed')
      return { records: [{ kind: 'requirement', id, before: null, after: 1 }], facts: {} }
    },
    async answer(outcome) {
      await at.reached('answering')
      return told(outcome)
    },
  }
  const run: WriteTool<typeof requirementInput> = {
    ...labels, name: 'run', input: requirementInput,
    async write(_given, call) {
      await at.reached('held')
      const { workspace: place, person, still } = call.actor
      const { id } = await work.start(place, { requestId: call.key, sessionId: `session-${randomUUID()}`, agent: 'claude', message: 'Plan', startedBy: person }, { still })
      await at.reached('committed')
      return { records: [{ kind: 'run', id, before: null, after: null }], facts: {} }
    },
    answer: requirement.answer,
  }

  const jobs: Job[] = []
  const log = createActionLog({ ...platform, every: (ms, job) => void jobs.push({ ms, job }) })
  const looking = {
    hold: connected.hold,
    async look(...asked: Parameters<typeof connected.look>) {
      await at.reached('asked')
      return connected.look(...asked)
    },
  }
  const calls = createCalls({ platform, records, runs: work, grants: looking, log }, [issueTool('issue', true), issueTool('unasked', false), requirement, run])
  const made: Server['made'] = async (place, tool) => {
    if (tool === 'run') return (await work.latest(place)).length
    return (await records.list<string>(place, tool === 'requirement' ? 'requirements' : 'issues')).length
  }
  return { platform, handles, records, calls, jobs, at, made }
}
