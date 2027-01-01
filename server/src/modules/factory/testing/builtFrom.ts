import type { Blueprint, SourcePick, WorkOrder } from '../../../../../shared/index.ts'
import type { MachineId } from '../../../platform/index.ts'
import { testPlatform, type TestPlatform, type TestPlatformOptions } from '../../../platform/testing/index.ts'
import type { TestSignIn } from '../../identity/index.ts'
import type { RunSpec } from '../../machines/index.ts'
import type { WorkspaceHandle } from '../../workspace/index.ts'
import { evidence } from './builds.ts'
import { pullRequest } from './deliveries.ts'
import { setupPresses } from './presses.ts'

type Data = Record<string, unknown>

export type Built = {
  person: TestSignIn
  records: WorkspaceHandle
  platform: TestPlatform
  blueprint: Blueprint
  desk: { machineId: MachineId; claim(): Promise<RunSpec[]>; report(run: RunSpec, events: unknown[]): Promise<number> }
  pick: SourcePick
  add(): Promise<string>
  make(path: string, body: Data): Promise<string>
  sync(who: TestSignIn, mutation: Data): Promise<unknown>
  record(collection: string, id: string): Promise<{ rev: number; data: Data | null } | undefined>
  orderOf(id: string): Promise<{ data: WorkOrder }>
  marks(who: TestSignIn, blueprint: string): Promise<Record<string, string>>
  built(run: RunSpec): Promise<number>
  opened(run: RunSpec, state: 'open' | 'merged'): Promise<number>
  decided(id: string, suggestion: string): Promise<unknown>
  decisions(): Promise<string[]>
  runOf(order: string): Promise<{ state: string; stopRequested: boolean } | null>
}

export async function builtFrom(options: Pick<TestPlatformOptions, 'mcp'>): Promise<Built> {
  const { person, records, blueprint, desk, pick, add, post, sync, record, orderOf, marks, runs, inTx, platform: first } = await setupPresses()
  const platform = await testPlatform({ ...options, database: first.database, start: first.clock.now() })
  platform.mayBuild(person.accountId)
  return {
    person, records, platform: { ...platform, files: first.files }, blueprint, desk, pick, sync, orderOf, marks,
    add: () => add(),
    async make(path, body) {
      const { status, body: answer } = await post<Record<string, { id: string }>>(path, body)
      const [made] = Object.values(answer)
      if (status !== 200 || !made || !('id' in made)) throw new Error(`${path} made nothing.`)
      return made.id
    },
    async built(run) {
      const patch = await desk.upload(run, 'change.patch', '+one\n')
      return desk.report(run, [{ seq: 1, type: 'done', text: 'Done.', evidence: evidence({ patch, ...(run.work?.action === 'build' && run.work.branch && { branch: run.work.branch }) }) }])
    },
    opened: (run, state) => desk.report(run, [{ seq: 1, type: 'done', text: 'Open.', pullRequest: pullRequest({ state, seenAt: first.clock.now().toISOString(), ...(run.work?.action === 'deliver' && { branch: run.work.branch }) }) }]),
    decided: (id, suggestion) => platform.db.query('insert into factory_decisions (account_id, id, undo, created_at) values ($1, $2, $3, $4)', [person.accountId, id, JSON.stringify({ texts: [], made: [], settled: [{ id: suggestion, changes: null }] }), platform.clock.now()]),
    decisions: async () => (await platform.db.query<{ id: string }>('select id from factory_decisions where account_id = $1', [person.accountId])).rows.map(row => row.id),
    record: (collection, id) => record(person, collection, id),
    runOf: order => inTx(tx => runs.buildOf(tx, person.accountId, { order, attempt: 1 })),
  }
}
