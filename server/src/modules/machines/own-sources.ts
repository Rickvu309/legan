import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Context } from 'hono'
import { z } from 'zod'
import { credentialKind, mayUseComputerCredential, PERSONAL_PLAN, type CredentialKind } from './credential.ts'
import { AGENT_IDS, can, nameOf } from '../../platform/agents/agentList.ts'
import type { AgentId, AiSource, SourcePlace, SourceState, TargetAnswer, TargetAsk, WorkAvailability, WorkBlock, WorkFailure, WorkTargets } from '../../../../shared/index.ts'
import { HttpError, newId, parseId, type AccountId, type Env, type Id, type MachineId, type Queryable, type Tx } from '../../platform/index.ts'
import { howItUpdates, needsCommand } from '../../platform/updates/updates.ts'
import { agentBlock, buildBlock, computerBlock, needingNoSignIn, notForBuilds, warningFor } from './availability.ts'
import { isBehind, SOURCES_FROM } from './install.ts'
import { modelName } from './model-name.ts'
import { EARLIER_ENTRIES, holdLater, sourceMoved, type Part, type PartContext } from './parts.ts'
import { commandAt, computerState, uncheckedAt } from './sources.ts'
import { computerOwner, ownComputer, type Computer } from './store.ts'
import { sharedComputer, sharedWorkBlock } from './shared.ts'

const COLLECTION = 'aiSources'
const MOST = 20

type OwnSourceId = Id<'asrc'>

export type OwnSource = {
  id: OwnSourceId
  account_id: AccountId
  machine_id: MachineId
  local_id: string
  agent: AgentId
  name: string
  kind: 'key' | 'local'
  host: string
  model: string | null
  rev: number
  refused_rev: number | null
  version: number
  problem: 'company_settings' | null
  is_on: boolean
  held: boolean
  gone_at: Date | null
  shown: Omit<AiSource, 'id'> | null
}

const UNREADABLE = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u

const sourceSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]{4,40}$/i),
  agent: z.enum(AGENT_IDS),
  name: z.string().trim().min(1).max(60).refine(name => name.isWellFormed() && !UNREADABLE.test(name)),
  kind: z.enum(['key', 'local']),
  host: z.string().regex(/^[\p{L}\p{N}._\-:[\]]{1,260}$/u),
  model: modelName.nullable().catch(null),
  rev: z.number().int().min(1).max(2_147_483_647),
  problem: z.literal('company_settings').nullable().catch(null),
})

export type ReportedSource = z.output<typeof sourceSchema>

const usesAddresses = ({ agent }: Pick<OwnSource, 'agent'>): boolean => can(agent, 'addresses')

export function readableSources(value: unknown): ReportedSource[] | null {
  if (!Array.isArray(value)) return null
  const found = new Map<string, ReportedSource>()
  for (const item of value.slice(0, MOST)) {
    const source = sourceSchema.safeParse(item)
    if (source.success && usesAddresses(source.data) && !found.has(source.data.id)) found.set(source.data.id, source.data)
  }
  return [...found.values()]
}

const keyOf = ({ id, version }: Pick<OwnSource, 'id' | 'version'>) => `${id}/${version}`
const usedOf = (row: Pick<OwnSource, 'id' | 'version' | 'rev'>) => `${keyOf(row)}/${row.rev}`

export const ownSourceId = (source: string | null | undefined): OwnSourceId | null => parseId('asrc', source?.split('/')[0] ?? '')

const refused = ({ refused_rev, rev }: OwnSource) => refused_rev !== null && refused_rev >= rev

const stateOf = (row: OwnSource): AiSource['state'] => (!row.is_on ? 'off' : row.problem ?? (refused(row) ? 'key_refused' : 'ready'))

const NOT_READY: Record<Exclude<AiSource['state'], 'ready'>, SourceState> = { off: 'source_off', key_refused: 'key_refused', company_settings: 'company_settings' }

function placeState(row: OwnSource, computer: Computer, inUse: boolean): SourceState {
  if (!inUse) return 'sources_off'
  if (row.gone_at) return 'source_removed'
  const at = computerState(computer)
  if (at !== 'ready') return at
  if (isBehind(computer.runnerVersion ?? null, SOURCES_FROM)) return 'runner_outdated'
  const program = computer.agents.find(a => a.id === row.agent)
  if (!program) return 'agent_missing'
  if (program.problem === 'outdated') return 'agent_outdated'
  if (program.problem && program.problem !== 'signed_out') return 'agent_not_ready'
  const state = stateOf(row)
  return state === 'ready' ? 'ready' : NOT_READY[state]
}

export function ownPlaces(computers: readonly Computer[], rows: readonly OwnSource[], inUse: boolean): SourcePlace[] {
  return rows.flatMap((row): SourcePlace[] => {
    const computer = computers.find(c => c.id === row.machine_id)
    if (!computer) return []
    const state = placeState(row, computer, inUse)
    const blocked = state === 'ready' ? agentBlock(row.agent, needingNoSignIn(computer))?.reason : null
    const buildState = blocked === 'agent_outdated' ? blocked : blocked === 'runner_outdated_for_agent' ? 'runner_outdated' : blocked === 'sandbox_unavailable' || blocked === 'agent_not_for_builds' ? 'agent_not_ready' : state
    const old = buildState === 'agent_outdated' && { version: computer.agents.find(a => a.id === row.agent)?.version ?? null }
    return [{ source: keyOf(row), own: keyOf(row), agent: row.agent, label: row.name, machine: computer.id, machineName: computer.name, owner: computer.owner, ...(computer.audience && { audience: computer.audience }), state, buildState, on: inUse && row.is_on && !row.gone_at, ...old, ...uncheckedAt(computer, row.agent), ...commandAt(computer), shares: false, custom: { kind: row.kind, model: row.model }, rev: row.rev }]
  })
}

const SAYS: Partial<Record<SourceState, (name: string, computer: string, program: string, command: boolean) => { reason: WorkFailure; text: string }>> = {
  sources_off: name => ({ reason: 'source_missing', text: `Legan isn’t using AI addresses of your own at the moment, so “${name}” can’t be used. Choose another AI.` }),
  source_removed: (name, computer) => ({ reason: 'source_missing', text: `“${name}” is no longer on ${computer}. Choose another AI, or add it there again.` }),
  source_off: (name, computer) => ({ reason: 'source_missing', text: `“${name}” is off. Turn it on in Settings, Computers, ${computer}.` }),
  key_refused: (name, computer) => ({ reason: 'source_refused', text: `“${name}” refused its key. Change the key on ${computer}.` }),
  company_settings: (name, computer, program) => ({ reason: 'source_managed', text: `Company settings on ${computer} decide which AI ${program} uses, so “${name}” can’t be used there.` }),
  runner_outdated: (name, computer, _program, command) => ({ reason: 'runner_outdated', text: `Legan on ${computer} is too old for “${name}”. ${howItUpdates('not_working', command)}` }),
  agent_missing: (_name, computer, program) => ({ reason: 'agent_missing', text: `${program} isn’t installed on ${computer}. Install it there.` }),
  agent_outdated: (_name, computer, program) => ({ reason: 'agent_outdated', text: `${program} on ${computer} is too old to build. Update it there.` }),
  agent_not_ready: (_name, computer, program) => ({ reason: 'sandbox_unavailable', text: `${program} can’t run a build on ${computer} yet. Settings, Computers says what to fix there.` }),
}

function addressBlock(row: OwnSource, computer: Computer, inUse: boolean): WorkBlock | null {
  const shared = sharedWorkBlock(computer, { kind: 'build', addresses: inUse, source: { agent: row.agent, credential: credentialKind(row.agent, null, row.kind), ready: stateOf(row) === 'ready' && !row.gone_at } })
  if (shared) return shared
  const unable = notForBuilds(row.agent)
  if (unable) return unable
  const place = ownPlaces([computer], [row], inUse)[0]
  const program = place?.state === 'ready' ? agentBlock(row.agent, needingNoSignIn(computer)) : null
  if (program?.reason === 'runner_outdated_for_agent') return program
  const at = place?.buildState ?? place?.state ?? 'source_removed'
  if (at === 'ready') return null
  const says = SAYS[at]?.(row.name, computer.name, nameOf(row.agent), needsCommand(computer)) ?? { reason: 'source_missing' as const, text: `“${row.name}” can’t be used now.` }
  return { ...says, about: 'account' }
}

const available = (block: WorkBlock | null, warning: string | null = null): WorkAvailability => ({ block, warning: block ? null : warning })

export function withAddresses(answer: WorkTargets, computers: readonly Computer[], rows: readonly OwnSource[]): WorkTargets {
  const held = rows.flatMap(row => {
    const home = computers.find(c => c.id === row.machine_id)
    return home && !row.gone_at ? [{ row, home, block: computerBlock(home, 'account') ?? addressBlock(row, home, true) }] : []
  })
  const elsewhere = ({ name }: OwnSource, home: Computer): WorkBlock => ({ reason: 'source_missing', about: 'account', text: `“${name}” is on ${home.name}, and only work on ${home.name} can use it.` })
  return {
    ...answer,
    computers: answer.computers.map(computer => ({
      ...computer,
      accounts: { ...computer.accounts, ...Object.fromEntries(held.map(({ row, home, block }) => [row.id, available(computer.block ?? (home.id === computer.id ? block : elsewhere(row, home)), warningFor(home, home))])) },
    })),
    accounts: { ...answer.accounts, ...Object.fromEntries(held.map(({ row, block }) => [row.id, available(block)])) },
  }
}

const missing = () => new HttpError(404, 'not_found', 'Nothing is here.')
const onBody = z.object({ on: z.boolean() })

const rowsOf = async (q: Queryable, machineId: MachineId) => (await q.query<OwnSource>('select * from machines_sources where machine_id = $1 order by id for update', [machineId])).rows

const list = async (q: Queryable, owner: AccountId): Promise<OwnSource[]> => (await q.query<OwnSource>('select * from machines_sources where account_id = $1 order by id', [owner])).rows.filter(usesAddresses)

export type Addresses = Pick<ReturnType<typeof createOwnSources>, 'places' | 'held' | 'keyRefused' | 'inUse' | 'sharedAddress'>

export function createOwnSources({ platform, records, requireReader }: Pick<PartContext, 'platform' | 'records' | 'requireReader'>) {
  const { config } = platform
  const everybody = () => config.router && config.ownSourcesFor.mode === 'on'
  const listed = () => (config.router && config.ownSourcesFor.mode === 'list' ? config.ownSourcesFor.accounts : new Set<string>())
  const inUse = (accountId: AccountId): boolean => everybody() || listed().has(accountId)

  async function mirror(tx: Tx, row: OwnSource, gone = row.gone_at !== null) {
    const { machine_id: machine, agent, name, kind, host, model } = row
    const next = gone || !inUse(row.account_id) ? null : { machine, agent, name, kind, host, model, source: keyOf(row), state: stateOf(row) }
    if (isDeepStrictEqual(next, row.shown)) return
    const target = { mutationId: `machines:source:${row.id}:${randomUUID()}`, collection: COLLECTION, id: row.id } as const
    const [result] = await records.mutate(row.account_id, 'server:machines', [next ? { ...target, op: 'put', person: await computerOwner(tx, row.account_id, machine), data: next } : { ...target, op: 'delete' }], { tx })
    if (result && result.status !== 'applied' && result.status !== 'duplicate') platform.log.warn('machines.source_mirror_refused', { machineId: machine, status: result.status })
    if (row.shown || next) await tx.query('update machines_sources set shown = $2 where id = $1', [row.id, next && JSON.stringify(next)])
  }

  const part: Part = {
    async reported(tx, { accountId, machineId }, body) {
      const { sources, open } = body
      if (!sources || !inUse(accountId)) return
      const now = platform.clock.now()
      const known = await rowsOf(tx, machineId)
      const follows = (source: Pick<OwnSource, 'agent'>) => usesAddresses(source) && open(source.agent)
      for (const { id: local, agent, name, kind, host, model, rev, problem } of sources) {
        const row = known.find(r => r.local_id === local)
        if (!follows({ agent }) || (row && !follows(row))) continue
        if (row && !row.gone_at && row.name === name && row.agent === agent && row.kind === kind && row.host === host && row.model === model && row.rev === rev && row.problem === problem) continue
        const { rows } = await tx.query<OwnSource>(
          `${EARLIER_ENTRIES} insert into machines_sources (id, account_id, machine_id, local_id, agent, name, kind, host, model, rev, problem, is_on, held)
           select $2, $3, $1, $4, $5, $6, $7, $8, $9, $10, $11, not off, off
           from (select coalesce((select not s.is_on from earlier join machines_sources s on s.machine_id = earlier.id and s.local_id = $4 order by earlier.step limit 1), false) as off) nearest
           on conflict (machine_id, local_id) do update set agent = excluded.agent, name = excluded.name, kind = excluded.kind, host = excluded.host, model = excluded.model, rev = excluded.rev, problem = excluded.problem, gone_at = null,
             refused_rev = case when excluded.rev >= machines_sources.rev then machines_sources.refused_rev end,
             version = machines_sources.version + case when machines_sources.host <> excluded.host or machines_sources.kind <> excluded.kind or machines_sources.agent <> excluded.agent then 1 else 0 end returning *`,
          [machineId, newId('asrc', now.getTime()), accountId, local, agent, name, kind, host, model, rev, problem],
        )
        if (rows[0]) await mirror(tx, rows[0])
      }
      for (const row of known.filter(r => follows(r) && !r.gone_at && !sources.some(s => s.id === r.local_id))) {
        await tx.query('update machines_sources set gone_at = $2 where id = $1', [row.id, now])
        await mirror(tx, { ...row, gone_at: now })
      }
    },
    async replaced(tx, before, after) {
      const own = await rowsOf(tx, after.machineId)
      for (const row of await rowsOf(tx, before.machineId)) {
        const newer = own.find(one => one.local_id === row.local_id)
        if (newer) {
          await mirror(tx, newer, true)
          await tx.query('delete from machines_sources where id = $1', [newer.id])
        }
        const { agent, name, kind, host, model, rev, refused_rev, problem, gone_at } = newer ?? row
        const version = row.version + (row.host !== host || row.kind !== kind || row.agent !== agent ? 1 : 0)
        const [is_on, held] = !newer || newer.held ? [row.is_on, row.held] : [newer.is_on, false]
        const { rows } = await tx.query<OwnSource>(
          `update machines_sources set machine_id = $2, agent = $3, name = $4, kind = $5, host = $6, model = $7, rev = $8, refused_rev = $9, problem = $10, gone_at = $11, version = $12, is_on = $13, held = $14
           where id = $1 returning *`,
          [row.id, after.machineId, agent, name, kind, host, model, rev, refused_rev, problem, gone_at, version, is_on, held],
        )
        if (rows[0]) await mirror(tx, rows[0])
        if (newer) await sourceMoved(platform, tx, before.accountId, newer, { id: row.id, version })
      }
    },
    async changed(tx, { machineId }, change) {
      if (change !== 'revoked') return
      const rows = await rowsOf(tx, machineId)
      for (const row of rows) await mirror(tx, row, true)
      await tx.query('delete from machines_sources where machine_id = $1', [machineId])
    },
    async settled(tx, { machineId }, turnOn) {
      const { rows } = await tx.query<OwnSource>(
        `${EARLIER_ENTRIES} update machines_sources own set held = false, is_on = own.is_on or $2 where own.machine_id = $1 and own.held
           and not coalesce((select not s.is_on from earlier join machines_sources s on s.machine_id = earlier.id and s.local_id = own.local_id order by earlier.step limit 1), false) returning own.*`,
        [machineId, turnOn],
      )
      for (const row of rows) await mirror(tx, row)
    },
    routes(app) {
      app.put('/machines/:id/sources/:sourceId', async (c: Context<Env>) => {
        const { workspace: accountId, person } = await requireReader(c)
        const { on } = onBody.parse(await c.req.json())
        const sourceId = parseId('asrc', c.req.param('sourceId'))
        const machineId = await ownComputer(platform.db, accountId, person, c.req.param('id') ?? '')
        if (!inUse(accountId) || !machineId || !sourceId) throw missing()
        await platform.db.tx(async tx => {
          await tx.query('select 1 from machines_computers where id = $1 and account_id = $2 for no key update', [machineId, accountId])
          const later = on ? [] : await holdLater(tx, machineId)
          const { rows } = await tx.query<OwnSource>('update machines_sources set is_on = $4, held = false where id = $1 and machine_id = $2 and account_id = $3 and gone_at is null returning *', [sourceId, machineId, accountId, on])
          if (!rows[0]) throw missing()
          await mirror(tx, rows[0])
          if (!later.length) return
          const { rows: followed } = await tx.query<OwnSource>('update machines_sources set is_on = false, held = true where machine_id = any($1) and local_id = $2 and is_on returning *', [later, rows[0].local_id])
          for (const row of followed) await mirror(tx, row)
        })
        return c.body(null, 204)
      })
    },
  }

  return {
    part,
    inUse,
    async sharedAddress(q: Queryable, machine: MachineId, source: string | null) {
      const id = ownSourceId(source)
      if (!id) return null
      const { rows } = await q.query<OwnSource>('select * from machines_sources where id = $1 and machine_id = $2 and gone_at is null', [id, machine])
      const row = rows[0]
      if (!row || (source?.includes('/') && keyOf(row) !== source)) return null
      return { source: keyOf(row), agent: row.agent, credential: credentialKind(row.agent, null, row.kind), ready: inUse(row.account_id) && stateOf(row) === 'ready' }
    },
    async sharing(q: Queryable, owner: AccountId, computer: Computer): Promise<WorkBlock | null> {
      const addresses = inUse(owner)
      const asked = { kind: 'sharing' as const, addresses }
      const base = sharedWorkBlock(computer, asked)
      if (base?.reason !== 'shared_account') return base
      const rows = (await list(q, owner)).filter(row => row.machine_id === computer.id && !row.gone_at && stateOf(row) === 'ready')
      return rows.some(row => !sharedWorkBlock(computer, { ...asked, source: { agent: row.agent, credential: credentialKind(row.agent, null, row.kind), ready: true } })) ? null : base
    },
    places: async (q: Queryable, owner: AccountId, computers: readonly Computer[]): Promise<SourcePlace[]> => ownPlaces(computers, await list(q, owner), inUse(owner)),
    async targets(q: Queryable, owner: AccountId, person: AccountId, computers: readonly Computer[], answer: WorkTargets, knows: (agent: string) => boolean): Promise<WorkTargets> {
      if (!inUse(owner)) return answer
      const rows = (await list(q, owner)).filter(({ agent }) => knows(agent)).map(row => {
        const home = computers.find(computer => computer.id === row.machine_id)
        return home && sharedComputer(home) && home.owner !== person ? { ...row, name: row.kind === 'local' ? 'Local model' : 'API key', host: '' } : row
      })
      const sharedSources = rows.flatMap((row): AiSource[] => {
        const home = computers.find(computer => computer.id === row.machine_id)
        if (!home || !sharedComputer(home) || home.owner === person || row.gone_at) return []
        return [{ id: row.id, machine: row.machine_id, agent: row.agent, name: row.name, kind: row.kind, model: row.model, source: keyOf(row), state: stateOf(row), host: row.host }]
      })
      return { ...withAddresses(answer, computers, rows), ...(sharedSources.length && { sharedSources }) }
    },
    async held(q: Queryable, { machineId, version }: { machineId: MachineId; version: string | null }, source: string | null): Promise<{ local: string; used: string; credential: CredentialKind } | null> {
      if (isBehind(version, SOURCES_FROM)) return null
      const { rows } = await q.query<OwnSource>('select * from machines_sources where id = $1 and machine_id = $2 and gone_at is null', [ownSourceId(source), machineId])
      const row = rows[0]
      return row && usesAddresses(row) && inUse(row.account_id) && keyOf(row) === source && stateOf(row) === 'ready' ? { local: row.local_id, used: usedOf(row), credential: credentialKind(row.agent, null, row.kind) } : null
    },
    async keyRefused(tx: Tx, machineId: MachineId, used: string | null): Promise<void> {
      const { rows } = await tx.query<OwnSource>('update machines_sources set refused_rev = rev where machine_id = $1 and id || \'/\' || version || \'/\' || rev = $2 returning *', [machineId, used])
      if (rows[0]) await mirror(tx, rows[0])
    },
    async sweep(): Promise<number> {
      const { rows } = await platform.db.query<Pick<OwnSource, 'machine_id'>>('select distinct machine_id from machines_sources where (shown is not null) <> (gone_at is null and ($1 or account_id = any($2)))', [everybody(), [...listed()]])
      for (const { machine_id } of rows) await platform.db.tx(async tx => { for (const row of await rowsOf(tx, machine_id)) await mirror(tx, row) })
      return rows.length
    },
    async target(tx: Tx, owner: AccountId, person: AccountId, ask: TargetAsk, computers: readonly Computer[]): Promise<TargetAnswer> {
      const computer = computers.find(c => c.id === ask.machine)
      const row = (await list(tx, owner)).find(r => r.id === ownSourceId(ask.account))
      if (!computer || row?.machine_id !== computer.id) return { target: null, block: { reason: 'source_missing', about: 'account', text: 'The AI chosen for this work is not on this computer. Choose another one.' } }
      if (!sharedComputer(computer) && !mayUseComputerCredential(computer, person, credentialKind(row.agent, null, row.kind))) return { target: null, block: { reason: PERSONAL_PLAN.reason, about: 'account', text: PERSONAL_PLAN.error } }
      const here = computerBlock(computer, 'computer') ?? buildBlock(computer, ask.repository)
      if (here) return { target: null, block: here }
      const block = addressBlock(row, computer, inUse(owner))
      if (block) return { target: null, block }
      return {
        target: { machine: computer.id, machineName: computer.name, account: row.id, accountLabel: row.name, accountMachine: computer.id, accountMachineName: computer.name, agent: row.agent, model: row.model },
        warning: warningFor(computer, computer),
      }
    },
  }
}
