import type { Context, Hono } from 'hono'
import type { AccountId, Env, MachineId, Platform, Queryable, Tx } from '../../platform/index.ts'
import type { AgentId, AiKind, ComputerAudienceFacts, HubAction, HubPlanMissing, HubPlanPair, HubServes, WorkFailure } from '../../../../shared/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Report } from './poll.ts'
import type { Computer } from './store.ts'

export type MachineRef = { accountId: AccountId; machineId: MachineId; name: string; planned?: boolean; audience?: ComputerAudienceFacts['kind'] }
export type MachineChange = 'revoked' | 'paused' | 'resumed' | 'limit'
export type ChangeHandler = (tx: Tx, machine: MachineRef, change: MachineChange) => Promise<void>
export type AudienceHandler = (tx: Tx, workspace: AccountId, machine: MachineId, audience: ComputerAudienceFacts['kind']) => Promise<void>

export type Part = {
  reported?(tx: Tx, machine: MachineRef, report: Report, seenBefore: Date | null): Promise<void>
  replaced?(tx: Tx, before: MachineRef, after: MachineRef): Promise<void>
  returned?(tx: Tx, before: MachineRef, after: MachineRef): Promise<void>
  changed?: ChangeHandler
  settled?(tx: Tx, machine: MachineRef, turnOn: boolean): Promise<void>
  routes?(app: Hono<Env>): void
}

export type Joining = { accountId: AccountId; from: MachineId; to: MachineId; kept: ReadonlyMap<string, string> }
export type JoiningHandler = (tx: Tx, joining: Joining) => Promise<{ busy: boolean }>

export type HubMove = {
  accountId: AccountId
  plan: string
  from: MachineId
  to: MachineId
  back: boolean
  kept: unknown
  accounts: Readonly<Record<string, HubPlanPair>>
  waiting: readonly MachineId[]
  without: readonly AgentId[]
  paid: readonly AgentId[]
  unanswered: readonly AgentId[]
  lost: { work: readonly { agent: AgentId; paid: boolean }[]; accounts: readonly string[] }
  rest: unknown
  alike: readonly string[]
  only: readonly string[]
}

export type HubRest = { computers: readonly MachineId[]; runs: unknown }

export type HubNeed = { by: HubPlanMissing['by'][number]; agent: AgentId; account: string | null; signIn?: string; work?: AiKind[]; kept?: true; paid?: boolean }

export type HubFollowers = {
  needs(tx: Tx, move: HubMove): Promise<HubNeed[]>
  jobs(q: Queryable, move: Pick<HubMove, 'accountId' | 'from'>, guests: readonly { machine: MachineId; mark: string }[]): Promise<{ id: string; machine: string | null }[]>
  costs(kind: HubServes['kind'] | null): boolean
  follow(tx: Tx, move: HubMove): Promise<{ done: boolean; kept: unknown }>
  newWork(accountId: AccountId, agent: AgentId): Promise<AiKind[]>
  rest(tx: Tx, move: Pick<HubMove, 'accountId' | 'from' | 'only' | 'rest'>): Promise<unknown>
}

export const noFollowers: HubFollowers = { needs: async () => [], jobs: async () => [], costs: () => true, follow: async (_, { kept }) => ({ done: true, kept }), rest: async () => ({}), newWork: async () => [] }

const SOURCE_MOVED_TOPIC = 'machines.source.moved'

type Named = { id: string; version: number }

export async function sourceMoved(platform: Platform, tx: Tx, accountId: AccountId, before: Named, after: Named): Promise<void> {
  const [from, to] = [`${before.id}/${before.version}`, `${after.id}/${after.version}`]
  await platform.outbox.add(tx, SOURCE_MOVED_TOPIC, `${before.id}:${before.version}`, { accountId, from, to })
}

export const EARLIER_ENTRIES = `with recursive earlier as (
  select same_as as id, 1 as step from machines_computers where id = $1 and same_as is not null
  union all select c.same_as, earlier.step + 1 from machines_computers c join earlier on earlier.id = c.id where c.same_as is not null)`

export async function holdLater(tx: Tx, machineId: MachineId): Promise<MachineId[]> {
  const held = new Set<MachineId>()
  for (;;) {
    const { rows } = await tx.query<{ id: MachineId }>(
      `with recursive later as (
         select id from machines_computers where same_as = $1 and revoked_at is null
         union select c.id from machines_computers c join later on c.same_as = later.id where c.revoked_at is null)
       select id from later order by id`,
      [machineId],
    )
    const ids = rows.map(({ id }) => id)
    const more = ids.filter(id => !held.has(id))
    if (!more.length) return ids
    await tx.query('select id from machines_computers where id = any($1) order by id for no key update', [more])
    for (const id of more) held.add(id)
  }
}

export type WorkSwitch = (tx: Tx, accountId: AccountId) => Promise<{ reason: WorkFailure; error: string } | null>

export const neverOn: WorkSwitch = async () => ({ reason: 'factory_off', error: 'Nothing here can build work orders.' })

export type HubPress = { hub: MachineId; action: HubAction } | { computer: MachineId; hub: MachineId | null }

export type HubPressing = <T>(tx: Tx, accountId: AccountId, person: AccountId, computers: readonly MachineId[], run: () => Promise<{ result: T; press: HubPress | null }>) => Promise<T>

export type PartContext = {
  mayBuild: WorkSwitch
  platform: Platform
  records: WorkspaceHandle
  requireReader(c: Context<Env>): Promise<{ workspace: AccountId; person: AccountId }>
  confirmedLately(c: Context<Env>): Promise<boolean>
  requireMachine(c: Context<Env>): Promise<{ machineId: MachineId; accountId: AccountId }>
  computer(accountId: AccountId, machineId: MachineId, q?: Queryable): Promise<Computer | null>
}
