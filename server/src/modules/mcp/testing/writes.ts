import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { startModules, ToolRefused, type AccountId, type Module, type ModuleHandle, type Tx } from '../../../platform/index.ts'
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
import type { Call, Outcome, PartActor, WriteCall, WriteTool } from '../types.ts'

export const LATER: readonly Module[] = [files, machines, runs, decks, documents, factory, needs, bot, mcp]
export const EVERY_MODULE: readonly Module[] = [identity, workspace, grants, ...LATER]

export type Point = 'asked' | 'held' | 'written' | 'marked' | 'between' | 'refusing' | 'committing' | 'committed' | 'answering'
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

export function serverOn(platform: TestPlatform, { isNewer = false } = {}): Server {
  const handles = startModules(EVERY_MODULE, platform)
  const handleOf = <H extends object>(module: Module<H>) => handles[EVERY_MODULE.indexOf(module)] as H
  const [records, connected, work, { plan: planning }] = [handleOf(workspace), handleOf(grants), handleOf(runs), handleOf(factory)]
  const { db } = platform
  const at: Server['at'] = { reached: async () => {} }
  const labels = { title: 'Stand-in', words: 'Stands in.', app: 'office', level: 'act', writes: true, destructive: false, idempotent: true } as const

  const issueInput = {
    title: z.string(),
    project: z.string().default('launch'),
    labels: z.array(z.object({ name: z.string(), color: z.string().optional() })).default([]),
    marks: z.record(z.string(), z.string()).default({}),
    ...(isNewer && { priority: z.string().default('none') }),
  }
  const makeIssue = async (tx: Tx, call: WriteCall, title: string, project: string): Promise<Outcome['records']> => {
    const numbers = (await records.everyId(call.actor.workspace, 'issues', { tx })).map(one => Number(/^LEG-(\d+)$/.exec(one)?.[1] ?? 0))
    const id = `LEG-${Math.max(0, ...numbers) + 1}`
    const [result] = await records.mutate<string>(call.actor, 'browser', [{ mutationId: randomUUID(), collection: 'issues', id, op: 'put', data: { title, team: null, project } }], { tx })
    assert.equal(result?.status, 'applied')
    await at.reached('written')
    return [{ kind: 'issue', id, before: null, after: result.record.rev }]
  }
  const showIssue = async ({ records: [record] }: Outcome, call: Call) => {
    await at.reached('answering')
    const [row] = await db.tx(async tx => (await call.scopeIn(tx)).list('issues', { ids: [String(record?.id)] }))
    if (!row) throw new ToolRefused(MISSING)
    return { text: String(row.data?.['title']), data: { id: row.id } }
  }
  const issueTool = (name: string, outcomeOf: (made: Outcome['records'], title: string) => Outcome): WriteTool<typeof issueInput> => ({
    ...labels, name, input: issueInput, facts: { state: ['open', 'done'] },
    async write({ title, project }, call) {
      await at.reached('held')
      const done = await call.save((tx, scope) => scope.change({ projects: [project] }, async () => outcomeOf(await makeIssue(tx, call, title, project), title), ({ records: made }) => ({ issues: made.map(({ id }) => id) })))
      await at.reached('committed')
      return done
    },
    answer: showIssue,
  })
  const issue = issueTool('issue', made => ({ records: made, facts: { state: 'open' } }))
  const forgets: typeof issue = {
    ...issue, name: 'forgets',
    write: ({ title, project }, call) => call.save(async tx => void (await makeIssue(tx, call, title, project)) as unknown as Outcome),
  }

  const titleInput = { title: z.string() }
  type TitleTool = WriteTool<typeof titleInput>
  const acting = (name: string, app: TitleTool['app'], write: (title: string, call: WriteCall) => ReturnType<TitleTool['write']>): TitleTool => ({
    ...labels, name, app, input: titleInput,
    async write({ title }, call) {
      await at.reached('held')
      const done = await write(title, call)
      await at.reached('committed')
      return done
    },
    async answer(outcome) {
      await at.reached('answering')
      return told(outcome)
    },
  })
  const plan = (title: string) => async (actor: PartActor, key: string) => {
    const { id } = await planning.createRequirement(actor, { requestId: key, project: 'launch', title })
    await at.reached('between')
    return id
  }
  const markedLater = (part: (actor: PartActor, key: string) => Promise<Outcome['records']>) => async (actor: PartActor, key: string) => {
    const made = await part(actor, key)
    await at.reached('between')
    await db.tx(tx => actor.done(tx, made))
  }
  const later = (call: WriteCall, title: string) => markedLater(actor => db.tx(async tx => {
    await actor.still(tx)
    return makeIssue(tx, call, title, 'launch')
  }))
  const named = (title: string) => (actor: PartActor, key: string) => plan(title)({ ...actor, done: (tx, touched) => actor.done(tx, touched && touched.map(one => ({ ...one, kind: title }))) }, key)
  const acts = [
    acting('requirement', 'factory', (title, call) => call.act(plan(title))),
    acting('pair', 'factory', (title, call) => call.act(plan(title), plan(title))),
    acting('halfway', 'factory', (title, call) => call.act(plan(title), async (actor, key) => {
      await at.reached('refusing')
      await plan(title)(actor, key)
    })),
    acting('named', 'factory', (title, call) => call.act(named(title))),
    acting('early', 'factory', (title, call) => call.act(named(title), plan(title))),
    acting('run', 'office', (_title, call) => call.act(markedLater(async ({ workspace: place, person, still }, key) => {
      const { id } = await work.start(place, { requestId: key, sessionId: `session-${randomUUID()}`, agent: 'claude', message: 'Plan', startedBy: person }, { still })
      return [{ kind: 'run', id, before: null, after: null }]
    }))),
    acting('later', 'office', (title, call) => call.act(later(call, title))),
    acting('unmarked', 'factory', (title, call) => call.act(async () => {}, plan(title))),
    acting('doubled', 'factory', (title, call) => call.act(actor => db.tx(async tx => {
      for (const n of [1, 2]) await actor.done(tx, await makeIssue(tx, call, `${title} ${n}`, 'launch'))
    }), plan(title))),
    acting('twice', 'factory', (title, call) => call.act(async (actor, key) => {
      await plan(title)(actor, key)
      await plan(title)(actor, `${key}.again`)
    }, plan(title))),
  ]
  const again: typeof issue = {
    ...issue, name: 'again',
    async write(given, call) {
      await issue.write(given, call)
      return issue.write(given, call)
    },
  }
  const projectInput = { id: z.string() }
  const project: WriteTool<typeof projectInput> = {
    ...labels, name: 'project', input: projectInput,
    write: ({ id }, call) => call.save(async tx => {
      const [result] = await records.mutate<string>(call.actor, 'browser', [{ mutationId: randomUUID(), collection: 'projects', id, op: 'put', data: { name: 'Bridge', team: null, members: [] } }], { tx })
      if (result?.status !== 'applied') throw new ToolRefused(result?.status === 'refused' ? result.reason : 'duplicate')
      return { records: [{ kind: 'project', id, before: null, after: result.record.rev }], facts: {} }
    }),
    answer: told,
  }
  const tools = [again, project, issue, issueTool('titled', (made, title) => ({ records: made, facts: { state: title } })), forgets, ...acts]

  const jobs: Job[] = []
  const log = createActionLog({ ...platform, every: (ms, job) => void jobs.push({ ms, job }) })
  const looking = {
    hold: connected.hold,
    async look(...asked: Parameters<typeof connected.look>) {
      await at.reached('asked')
      return connected.look(...asked)
    },
  }
  const seen: typeof db = {
    ...db,
    tx: (inside, limits) => db.tx(async tx => {
      const made = await inside({
        ...tx,
        async query(sql, params) {
          const answer = await tx.query(sql, params)
          if (sql.includes('set outcome =')) await at.reached('marked')
          return answer as never
        },
      })
      await at.reached('committing')
      return made
    }, limits),
  }
  const calls = createCalls({ platform: { ...platform, db: seen }, records, runs: work, grants: looking, log }, tools)
  const made: Server['made'] = async (place, tool) => {
    if (tool === 'run') return (await work.latest(place)).length
    return (await records.list<string>(place, ['requirement', 'pair', 'halfway', 'twice'].includes(tool) ? 'requirements' : 'issues')).length
  }
  return { platform, handles, records, calls, jobs, at, made }
}
