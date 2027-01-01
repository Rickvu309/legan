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
import { MISSING, type WriteScope } from '../scope.ts'
import { workTools } from '../tools/work.ts'
import { issueTargets } from '../work/issue.ts'
import type { Call, JudgedActor, NamedPart, Outcome, WriteCall, WritePart, WriteTool } from '../types.ts'

export const LATER: readonly Module[] = [files, machines, runs, decks, documents, factory, needs, bot, mcp]
export const EVERY_MODULE: readonly Module[] = [identity, workspace, grants, ...LATER]

export type Point = 'asked' | 'held' | 'written' | 'marked' | 'between' | 'refusing' | 'committed' | 'answering'
const told = async ({ records: [record] }: Outcome) => ({ text: String(record?.id), data: { id: record?.id } })
type Job = { ms: number; job: () => unknown }

export type Server = {
  platform: TestPlatform
  handles: ModuleHandle[]
  records: WorkspaceHandle
  calls: Calls
  jobs: readonly Job[]
  at: { reached(point: Point): Promise<void>; parts: readonly string[] }
  made(place: AccountId, tool: string): Promise<number>
}

const called = (about: string, write: NamedPart['write']): NamedPart => ({ about, write })

export function serverOn(platform: TestPlatform, { isNewer = false } = {}): Server {
  const handles = startModules(EVERY_MODULE, platform)
  const handleOf = <H extends object>(module: Module<H>) => handles[EVERY_MODULE.indexOf(module)] as H
  const [records, connected, work, { plan: planning }] = [handleOf(workspace), handleOf(grants), handleOf(runs), handleOf(factory)]
  const { db } = platform
  const at: Server['at'] = { reached: async () => {}, parts: ['one', 'two'] }
  const labels = { title: 'Stand-in', words: 'Stands in.', app: 'office', level: 'act', writes: true, destructive: false, idempotent: true } as const

  const issueInput = {
    title: z.string(),
    project: z.string().default('launch'),
    labels: z.array(z.object({ name: z.string(), color: z.string().optional() })).default([]),
    marks: z.record(z.string(), z.string()).default({}),
    ...(isNewer && { priority: z.string().default('none') }),
  }
  const makeIssue = async (tx: Tx, scope: WriteScope, title: string, project: string): Promise<Outcome['records']> => {
    const made = await scope.change({ projects: [project] }, async newId => {
      const id = await newId('issues', { team: 'main' })
      const [result] = await records.mutate<string>(scope.grant, 'browser', [{ mutationId: randomUUID(), collection: 'issues', id, op: 'put', data: { title, team: 'main', project } }], { tx })
      assert.equal(result?.status, 'applied')
      return { kind: 'issue', id, before: null, after: result.record.rev }
    })
    await at.reached('written')
    return [made]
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
      await call.save(async (tx, scope) => outcomeOf(await makeIssue(tx, scope, title, project), title))
      await at.reached('committed')
    },
    answer: showIssue,
  })
  const issue = issueTool('issue', made => ({ records: made, facts: { state: 'open' } }))
  const forgets: typeof issue = {
    ...issue, name: 'forgets',
    write: ({ title, project }, call) => call.save(async (tx, scope) => void (await makeIssue(tx, scope, title, project)) as unknown as Outcome),
  }

  const titleInput = { title: z.string() }
  type TitleTool = WriteTool<typeof titleInput>
  const acting = (name: string, app: TitleTool['app'], write: (title: string, call: WriteCall) => ReturnType<TitleTool['write']>): TitleTool => ({
    ...labels, name, app, input: titleInput,
    async write({ title }, call) {
      await at.reached('held')
      await write(title, call)
      await at.reached('committed')
    },
    async answer(outcome) {
      await at.reached('answering')
      return told(outcome)
    },
  })
  const planAs = (title: string, as: (actor: JudgedActor) => JudgedActor = actor => actor) => async ({ actorFor, key }: Pick<WritePart, 'actorFor' | 'key'>) => {
    await planning.createRequirement(as(actorFor({ projects: ['launch'] })), { requestId: key, project: 'launch', title })
    await at.reached('between')
  }
  const plan = (title: string) => planAs(title)
  const named = (title: string) => planAs(title, actor => ({ ...actor, done: (tx, touched) => actor.done(tx, touched && touched.map(one => ({ ...one, kind: title }))) }))
  const makePaper = async (tx: Tx, scope: WriteScope, title: string, project: string, key: string): Promise<Outcome['records']> => scope.change({ projects: [project] }, async newId => {
    const id = await newId('documents')
    const [result] = await records.mutate<string>(scope.grant, 'browser', [{ mutationId: key, collection: 'documents', id, op: 'put', data: { title, owner: scope.grant.person, visibility: 'Workspace', project } }], { tx })
    assert.equal(result?.status, 'applied')
    return [{ kind: 'document', id, before: null, after: result.record.rev }]
  })
  const partOf = (call: WriteCall, name: string, make: typeof makePaper): NamedPart => called(name, async ({ actorFor, key }) => {
    await at.reached('refusing')
    await db.tx(async tx => actorFor({ projects: ['launch'] }).done(tx, await make(tx, await call.scopeIn(tx), name, 'launch', key)))
    await at.reached('between')
  })
  const acts = [
    acting('requirement', 'factory', (title, call) => call.act(plan(title))),
    acting('pair', 'factory', (title, call) => call.act(called('one', plan(title)), called('two', plan(title)))),
    acting('halfway', 'factory', (title, call) => call.act(called('one', plan(title)), called('two', async part => {
      await at.reached('refusing')
      await plan(title)(part)
    }))),
    acting('several', 'office', (_title, call) => call.act(...at.parts.map(name => partOf(call, name, makeIssue)))),
    acting('papers', 'office', (_title, call) => call.act(...at.parts.map(name => partOf(call, name, makePaper)))),
    acting('named', 'factory', (title, call) => call.act(named(title))),
    acting('early', 'factory', (title, call) => call.act(called('one', named(title)), called('two', plan(title)))),
    acting('run', 'office', (_title, call) => call.act(async ({ actorFor, key }) => {
      const { workspace: place, person, still, done } = actorFor({})
      await work.start(place, { requestId: key, sessionId: `session-${randomUUID()}`, agent: 'claude', message: 'Plan', startedBy: person }, { still, done })
    })),
    acting('silent', 'office', (title, call) => call.act(async () => {
      await db.tx(async tx => makeIssue(tx, await call.scopeIn(tx), title, 'launch'))
    })),
    acting('returns', 'office', async () => ({ records: [{ kind: 'issue', id: 'LEG-1', before: null, after: 1 }], facts: {} })),
    acting('unmarked', 'factory', (title, call) => call.act(called('one', async () => {}), called('two', plan(title)))),
    acting('doubled', 'factory', (title, call) => call.act(called('one', ({ actorFor }) => db.tx(async tx => {
      const scope = await call.scopeIn(tx)
      for (const n of [1, 2]) await actorFor({ projects: ['launch'] }).done(tx, await makeIssue(tx, scope, `${title} ${n}`, 'launch'))
    })), called('two', plan(title)))),
    acting('twice', 'factory', (title, call) => call.act(called('one', async ({ actorFor, key }) => {
      await plan(title)({ actorFor, key })
      await plan(title)({ actorFor, key: `${key}.again` })
    }), called('two', plan(title)))),
  ]
  const again: typeof issue = {
    ...issue, name: 'again',
    async write(given, call) {
      await issue.write(given, call)
      await issue.write(given, call)
    },
  }
  const projectInput = { id: z.string() }
  const project: WriteTool<typeof projectInput> = {
    ...labels, name: 'project', input: projectInput,
    write: ({ id }, call) => call.save((tx, scope) => scope.change({ projects: [id] }, async () => {
      const [result] = await records.mutate<string>(scope.grant, 'browser', [{ mutationId: randomUUID(), collection: 'projects', id, op: 'patch', data: { name: 'Bridge' } }], { tx })
      assert.equal(result?.status, 'applied')
      return { records: [{ kind: 'project', id, before: result.record.rev - 1, after: result.record.rev }], facts: {} }
    })),
    answer: told,
  }
  const stopping: typeof work = {
    ...work,
    async start(...asked) {
      const run = await work.start(...asked)
      await at.reached('between')
      return run
    },
  }
  const working = workTools({ targets: issueTargets({ platform, records, machines: handleOf(machines), runs: stopping }), identity: handleOf(identity), runs: work })
  const tools = [...working, again, project, issue, issueTool('titled', (made, title) => ({ records: made, facts: { state: title } })), forgets, ...acts]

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
    during: (beforeCommit, inside) => db.during(async tx => {
      await beforeCommit(tx)
      const { rowCount } = await tx.query("select 1 from mcp_actions where outcome is not null and xmin = pg_current_xact_id()::xid")
      if (rowCount) await at.reached('marked')
    }, inside),
  }
  const calls = createCalls({ platform: { ...platform, db: seen }, records, runs: work, grants: looking, identity: handleOf(identity), factory: handleOf(factory), log }, tools)
  const made: Server['made'] = async (place, tool) => {
    if (tool === 'run') return (await work.latest(place)).length
    if (tool === 'papers') return (await records.list<string>(place, 'documents')).filter(({ data }) => data?.['project'] === 'launch').length
    return (await records.list<string>(place, ['requirement', 'pair', 'halfway', 'twice'].includes(tool) ? 'requirements' : 'issues')).length
  }
  return { platform, handles, records, calls, jobs, at, made }
}
