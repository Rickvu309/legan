import type { Blueprint, SourcePick, WorkOrder } from '../../../../../shared/index.ts'
import type { MachineId } from '../../../platform/index.ts'
import { testPlatform, type TestPlatform, type TestPlatformOptions } from '../../../platform/testing/index.ts'
import type { TestSignIn } from '../../identity/index.ts'
import type { RunSpec } from '../../machines/index.ts'
import type { WorkspaceHandle } from '../../workspace/index.ts'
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
  runOf(order: string): Promise<{ state: string; stopRequested: boolean } | null>
}

export async function builtFrom(options: Pick<TestPlatformOptions, 'mcp'>): Promise<Built> {
  const { person, records, blueprint, desk, pick, add, post, sync, record, orderOf, marks, runs, inTx, platform: first } = await setupPresses()
  const platform = await testPlatform({ ...options, database: first.database, start: first.clock.now() })
  platform.mayBuild(person.accountId)
  return {
    person, records, platform, blueprint, desk, pick, sync, orderOf, marks,
    add: () => add(),
    async make(path, body) {
      const { status, body: answer } = await post<Record<string, { id: string }>>(path, body)
      const [made] = Object.values(answer)
      if (status !== 200 || !made || !('id' in made)) throw new Error(`${path} made nothing.`)
      return made.id
    },
    record: (collection, id) => record(person, collection, id),
    runOf: order => inTx(tx => runs.buildOf(tx, person.accountId, { order, attempt: 1 })),
  }
}
