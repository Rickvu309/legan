import type { Context } from 'hono'
import { z } from 'zod'
import { beatUntil, HttpError, newId, parseId, takesUpTo, within, type AccountId, type Env, type FileId, type MachineId, type Module, type Platform, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import type { AgentAccount, AgentId, ComputerAudienceFacts, PlansLeft, SourceFacts, TargetAnswer, TargetAsk, WorkBlock, WorkKind, WorkSpec, WorkTargets } from '../../../../shared/index.ts'
import { AGENT_IDS, isAgent, listed, nameOf } from '../../platform/agents/agentList.ts'
import { pageAgents, withKnownAgents, type PageAgents } from '../../platform/pageAgents/pageAgents.ts'
import { departure } from './departure.ts'
import { identity } from '../identity/index.ts'
import { workspace, type WorkspaceRecord } from '../workspace/index.ts'
import { createAccounts, type AccountNow, type SignInNow } from './accounts.ts'
import { sourceFacts } from './sources.ts'
import { mayUseComputerCredential, PERSONAL_PLAN } from './credential.ts'
export * as computerCredential from './credential.ts'
import { createAddressing, type AddressAsk } from './addresses.ts'
import { REMOVED, checksBlock, hubTargetFor, sharedWorkTargets, targetFor, tooOldFor, tooOldToFollow, workTargets, type Asker, type TooOld } from './availability.ts'
import { createConnecting, type ConnectionAsk } from './connections.ts'
import { buildEntries, followed, idsIn, type Named } from './entries.ts'
import { createCodeGrants, type CodeGrants } from './code.ts'
import { createGrants, type Grants } from './grants.ts'
import { POLL_BEAT_HEADER, POLL_STREAM_HEADERS } from './hold.ts'
import { createHubAccounts } from './hub-accounts.ts'
import { createHubPlaces, hubIn, isHubKey, type HubPlaces } from './hubPlaces.ts'
import { createHubs } from './hubs.ts'
import { createHubHours, type ReadJobHours } from './hub-hours.ts'
import { createHubPlans, type HubPlans } from './hub-plan.ts'
import { createHubsOff, type HubsOff } from './hub-off.ts'
import { createHubRequests, type HubAsk } from './hub-requests.ts'
import { createRests, noLimitEnds, type ReadLimitEnds, type Rests } from './rests.ts'
import { createHubUses } from './hub-uses.ts'
import { createTailscaleSignIns } from './tailscale-sign-in.ts'
import { createHubUsage } from './hub-usage.ts'
import { CONNECT_FROM, HUB_REQUESTS_FROM, isBehind, LATEST_RUNNER_VERSION, SHARED_FROM } from './install.ts'
import { createLeft, createPlansLeft, fullUntil, limits } from './left.ts'
import { createOwnSources, ownSourceId, type Addresses } from './own-sources.ts'
import { COLLECTION, createMirror, forPages, isInstalled, SHOWN_FIELDS, type ComputerAgent } from './mirror.ts'
import { modelName } from './model-name.ts'
import { createNetworks } from './network.ts'
import { createOnTimes } from './on-times.ts'
import { createStaysOn } from './stays-on.ts'
import { neverOn, noFollowers, type AudienceHandler, type ChangeHandler, type HubFollowers, type HubPressing, type JoiningHandler, type MachineChange, type MachineRef, type Part, type PartContext, type WorkSwitch } from './parts.ts'
import { withMinimum } from './minimum.ts'
import { createNewestPoll } from './newestPoll.ts'
import { pollBody, text, type Report } from './poll.ts'
import { costsMoney } from './costs.ts'
import { accountsKey, holds as holdsSource } from './sources.ts'
import { audienceFactsSql, detailsBelongTo, mayUseComputer, workView } from './audience.ts'
import { gone, managedColumns, managementView, type PageRow } from './management.ts'
import { CHECK, createStore, isToken, LOOK, ownComputer, REVOKED_CHANNEL, usableComputer, type Computer, type PairingCode } from './store.ts'
import { sharedComputer, sharedWorkBlock } from './shared.ts'

export type { Computer, ComputerAgent, MachineChange, MachineRef }
export { isHubKey, LATEST_RUNNER_VERSION, mayUseComputer, modelName }
export * as sharedRuns from './shared.ts'

const PAIRED_AGAIN = 'It was connected again after you opened this page. To remove it, open it from the list of computers.'
const TEAM_RENAMED = 'machines.team_renamed'
type TeamRename = { accountId: AccountId; teams: readonly string[]; computers: MachineId[] }

export type RunSpec = {
  id: RunId
  leaseToken: string
  sessionId: string
  agent: AgentId
  model: string | null
  prompt: string
  resumeSessionId?: string
  folder: string
  inputs: Array<{ fileId: FileId; path: string; sha256?: string; size?: number }>
  streams: Array<'textDelta' | 'writeDelta'>
  tools?: { path: string; token: string; allow: readonly string[]; search?: string }
  signIn?: { method: string; fingerprint: string | null; mark: string | null; address?: string | null }
  closed?: true
  read?: { repository: string }
  mode?: 'chat' | 'outside' | 'work'
  web?: boolean
  source?: string
  work?: WorkSpec & { shared?: { starter: string }; requestedBy?: string }
  checkFactoryAccess?: true
  ask?: 'fork' | 'again'
  noSkills: string[] | false
  hub?: { join: string; name: string; account?: string; kind: WorkKind }
  opens?: true
}

export type RunnerCommand = { type: 'run'; run: RunSpec } | { type: 'stop'; runId: RunId } | { type: 'say'; runId: RunId; message: string; text: string } | { type: 'unsay'; runId: RunId; message: string } | { type: 'look' } | AddressAsk | ConnectionAsk | HubAsk

export type PollRequest = {
  machineId: MachineId
  accountId: AccountId
  agents: ComputerAgent[]
  version: string | null
  running: RunId[]
  stopping: RunId[] | null
  signal: AbortSignal
  replaced: AbortSignal
  closes: boolean
}

type PollHandler = (poll: PollRequest) => Promise<RunnerCommand[]>

export type MachinesHandle = {
  departure: typeof departure & {
    withRuns(): void
    removeOwn(tx: Tx, workspace: AccountId, person: AccountId): Promise<void>
  }
  requireMachine(c: Context<Env>): Promise<{ machineId: MachineId; accountId: AccountId; os: string; shared: boolean }>
  onPoll(handler: PollHandler): void
  list(accountId: AccountId, q?: Queryable): Promise<Computer[]>
  affectedAudiences: ReturnType<typeof createStore>['affectedAudiences']
  get(accountId: AccountId, machineId: MachineId, q?: Queryable): Promise<Computer | null>
  createPairingCode(accountId: AccountId, owner?: AccountId): Promise<PairingCode>
  revoke(accountId: AccountId, machineId: MachineId): Promise<boolean>
  setPaused(accountId: AccountId, machineId: MachineId, paused: boolean): Promise<Computer | null>
  setAudience: ReturnType<typeof createStore>['setAudience']
  mayClaim: ReturnType<typeof createStore>['mayClaim']
  holdAll(tx: Tx, accountId: AccountId, machineIds: readonly string[] | null): Promise<void>
  behind(account: string, signIns: readonly SignInNow[]): string | null
  followed<T extends Named>(q: Queryable, accountId: AccountId, person: AccountId, asked: T, known?: readonly Computer[]): Promise<T>
  holdsStill(tx: Tx, accountId: AccountId, asked: readonly Named[], known: readonly Computer[]): Promise<boolean>
  buildEntries: typeof buildEntries
  removed: WorkBlock
  usableComputer(tx: Tx, accountId: AccountId, person: AccountId, asked: string): Promise<MachineId | null>
  target(tx: Tx, accountId: AccountId, person: AccountId, ask: TargetAsk, entries?: ReturnType<typeof buildEntries>): Promise<TargetAnswer>
  checksBlock(tx: Tx, accountId: AccountId, person: AccountId, ask: { machine: string; repository: string; built?: boolean }): Promise<WorkBlock | null>
  tooOldFor(asker: Asker, work: WorkSpec, computers: readonly Computer[], signIns: readonly SignInNow[]): TooOld | null
  tooOldToFollow: typeof tooOldToFollow
  onChange(handler: ChangeHandler): void
  onAudienceChange(handler: AudienceHandler): void
  onReplaced(handler: NonNullable<Part['replaced']>): void
  onJoining(handler: JoiningHandler): void
  hubFollowers(read: HubFollowers): void
  workSwitch(read: WorkSwitch): void
  buildGate(read: WorkSwitch): void
  switchedOff: WorkSwitch
  jobHours(read: ReadJobHours): void
  limitEnds(read: ReadLimitEnds): void
  rests(q: Queryable, accountId: AccountId, person: AccountId): Promise<Rests>
  signIns(q: Queryable, owner: AccountId, machineId?: MachineId): Promise<SignInNow[]>
  holdsSource(signIn: SignInNow, source: string): boolean
  costsMoney(place: Parameters<typeof costsMoney>[0], signIns: readonly SignInNow[]): boolean
  sources(computers: readonly Computer[], signIns: readonly SignInNow[]): SourceFacts
  hubs: HubPlaces
  hubsOff: HubsOff
  addresses: Addresses
  left(accountId: AccountId, person: AccountId): Promise<PlansLeft>
  fullUntil: typeof fullUntil
  limits: typeof limits
  account(tx: Tx, owner: AccountId, id: string): Promise<AccountNow | null>
  grants: Grants
  code: CodeGrants
  sweep(): Promise<number>
}

const MAX_POLL_BODY = 8_000_000
const POLL_HOLD_MS = 25_000
const POLL_BEAT_MS = 3_000
const SWEEP_EVERY_MS = 5_000
const FORGET_EVERY_MS = 60_000
const LOOK_WAITS_MS = 30_000
const REPLACED = { commands: [], replaced: true }

const holds = new WeakMap<Platform, { holdMs: number; beatMs: number }>()

export function setPollHold(platform: Platform, holdMs: number, beatMs = POLL_BEAT_MS): void {
  holds.set(platform, { holdMs, beatMs })
}

const pairBody = z.object({ code: z.string().max(32), name: text(100), os: text(100), previousToken: z.string().max(200).optional() })

const pauseBody = z.object({ paused: z.boolean() })
const sameBody = z.object({ earlier: z.string(), same: z.boolean() })
const atOnceBody = z.object({ atOnce: z.number().int().min(1).max(4) })
const audienceBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('person') }),
  z.object({ kind: z.literal('workspace') }),
  z.object({ kind: z.literal('team'), team: text(128) }),
])
const answerBody = z.object({ yes: z.boolean(), requestedAt: z.iso.datetime() })

function bearer(c: Context<Env>): string | null {
  return /^Bearer\s+(\S+)$/i.exec(c.req.header('authorization') ?? '')?.[1] ?? null
}

const unauthorized = () => new HttpError(401, 'device_unauthorized', 'This computer is not linked to Legan, or it was removed. Pair it again with a new code.')

const runIds = (ids: string[]): RunId[] => ids.flatMap(id => parseId('run', id) ?? [])

const accountOf = ({ id, data, deleted }: WorkspaceRecord<'agentAccounts'>): AgentAccount | null => (data && !deleted ? { ...data, id } : null)

const forPage = ({ owner: _owner, audience: _audience, missing = [], ...shown }: Computer, page: PageAgents) => withKnownAgents({ ...shown, agents: forPages([...shown.agents, ...missing]) }, page)

function forReader(computer: Computer, page: PageAgents, person: AccountId, control = false) {
  if (detailsBelongTo(computer, person)) return forPage(computer, page)
  const scope = computer.management
  const { agents, ...work } = workView(computer, scope && { kind: scope.audience, teamName: scope.audience_team_name })
  return { ...work, id: computer.id, agents: agents.filter(({ id }) => page.knows(id)), ...(control && { pausedAt: computer.pausedAt, atOnce: computer.atOnce }) }
}
type Told = z.output<ReturnType<typeof pollBody>>

const notByChoice = (agent: string): boolean => !listed(agent)?.byChoice

const namesByChoice = ({ agents, agentsHeld = [], accounts, sources, left }: Told, stored: readonly string[]): boolean =>
  ![...stored, ...agents.map(({ id }) => id), ...agentsHeld, ...[...accounts ?? [], ...sources ?? [], ...left].map(({ agent }) => agent)].every(notByChoice)

function reportFor({ agents, accounts, sources, left }: Told, os: string, open: Report['open']): Pick<Report, 'agents' | 'missing' | 'accounts' | 'sources' | 'left' | 'open'> {
  const shown = agents.filter(({ id }) => open(id))
  const isOpen = ({ agent }: { agent: string }) => open(agent)
  return {
    agents: shown.filter(isInstalled).map(agent => withMinimum(agent, os)),
    missing: shown.filter(agent => !isInstalled(agent)),
    accounts: accounts?.filter(isOpen) ?? null,
    sources: sources?.filter(isOpen) ?? null,
    left: left.filter(isOpen),
    open,
  }
}

const noJobHours: ReadJobHours = async () => []

export const machines: Module<MachinesHandle> = {
  name: 'machines',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const accounts = use(identity)
    const records = use(workspace)
    records.policy(COLLECTION, {
      owner: 'machines', reads: { by: 'person' }, serverOwned: true, serverOwnedFields: SHOWN_FIELDS,
      async whenRead(tx, reader, rows) {
        const visible = new Map()
        const shared = rows.filter(row => row.deleted || row.data?.['sharedComputer'] === true)
        if (reader.person === reader.workspace) {
          for (const row of rows) if (!row.deleted && row.data && row.data['sharedComputer'] !== true) visible.set(row, row.data)
        }
        if (!shared.length) return visible
        const { rows: computers } = await tx.query<PageRow & { id: string; audience_facts: ComputerAudienceFacts; shared_linux: boolean | null; agents: ComputerAgent[]; runner_version: string | null; os: string; commands: boolean | null }>(
          `select id, coalesce(owner_id, account_id) as owner, ${audienceFactsSql('c', '$1')}, ${managedColumns('$1', '$3', 'true')},
                  shared_linux, runner_version, os, agents, commands
           from machines_computers c where account_id = $1 and id = any($2)`,
          [reader.workspace, [...new Set(shared.map(row => row.id))], reader.person],
        )
        const known = new Map(computers.map(computer => [computer.id, computer]))
        for (const row of shared) {
          const computer = known.get(row.id)
          if (!computer) continue
          const { sharedComputer: _shared, ...data } = row.data ?? {}
          const manages = managementView(computer, {
            ...computer, audience: computer.audience_facts, runnerVersion: computer.runner_version, sharedLinux: computer.shared_linux,
            ...('pausedAt' in data && { pausedAt: data['pausedAt'] }), ...('atOnce' in data && { atOnce: data['atOnce'] }),
          }, reader.person, ownSources.inUse(reader.workspace))
          if (detailsBelongTo({ owner: computer.owner, planPerson: computer.plan_person_id }, reader.person)) visible.set(row, { ...data, ...(!row.deleted && manages) })
          else if (manages || mayUseComputer({ owner: computer.owner, audience: computer.audience_facts }, reader.person)) {
            const scope = { kind: computer.audience, teamName: computer.audience_team_name }
            visible.set(row, row.deleted ? {} : { ...workView(data, scope), ...manages })
          }
        }
        return visible
      },
    })
    records.policy('agentAccounts', { owner: 'machines', reads: { by: 'person' }, serverOwned: true })
    records.policy('hubs', { owner: 'machines', reads: { by: 'person' }, serverOwned: true })
    records.policy('aiSources', { owner: 'machines', reads: { by: 'person' }, serverOwned: true })
    records.policy('hubUses', { owner: 'machines', reads: { by: 'person' }, serverOwned: true })
    records.policy('hubPlans', { owner: 'machines', reads: { by: 'person' }, serverOwned: true })
    const mirror = createMirror(platform, records)
    records.onTeamRenameNotice(async (tx, accountId, teams, channel) => {
      const { rows: [found] } = await tx.query<{ computers: MachineId[] }>(
        `select pg_notify($1, $2), array(select id from machines_computers
           where account_id = $2 and revoked_at is null and audience_team = any($3) order by id) as computers`,
        [channel, accountId, teams],
      )
      if (found?.computers.length) {
        await platform.outbox.add(tx, TEAM_RENAMED, newId('req'), { accountId, teams, computers: found.computers } satisfies TeamRename)
      }
    })
    platform.outbox.on<TeamRename>(TEAM_RENAMED, ({ payload: { accountId, teams, computers } }) => platform.db.tx(async tx => {
      const { rows } = await tx.query<{ id: MachineId }>(
        `select id from machines_computers where account_id = $1 and id = any($2) and revoked_at is null
           and audience_team = any($3) order by id for no key update`,
        [accountId, computers, teams],
      )
      for (const { id } of rows) await mirror.reconcile(tx, id, true)
    }))
    const changeHandlers: ChangeHandler[] = []
    const audienceHandlers: AudienceHandler[] = []
    const replacedHandlers: NonNullable<Part['replaced']>[] = []
    const joiningHandlers: JoiningHandler[] = []
    let followers = noFollowers
    let switchedOff = neverOn
    let buildGate = neverOn
    let jobHours = noJobHours
    let limitEnds = noLimitEnds
    const context: PartContext = {
      mayBuild: async (tx, accountId) => (await switchedOff(tx, accountId)) ?? buildGate(tx, accountId),
      platform,
      records,
      requireReader: accounts.requireReader,
      confirmedLately: accounts.confirmedLately,
      requireMachine,
      computer: (accountId, machineId, q) => store.get(accountId, machineId, q),
    }
    const pageFor = async (c: Context<Env>, reader: { workspace: AccountId; person: AccountId }): Promise<PageAgents> => {
      const page = pageAgents(c)
      return page.key === null ? page : page.open(await accounts.openAgents(reader))
    }

    const signIns = createAccounts(context)
    const ownSources = createOwnSources(context)
    const permits = createGrants(context, signIns.now)
    const codeGrants = createCodeGrants(context)
    const pressing: HubPressing = (tx, accountId, person, computers, run) => hubPlans.pressing(tx, accountId, person, computers, run)
    const hubs = createHubs(context, pressing, () => followers.costs)
    const hubHours = createHubHours(context, hubs, (accountId, ask) => jobHours(accountId, ask))
    const hubPlaces = createHubPlaces(hubs.open, platform.clock)
    const addressing = createAddressing(context, ownSources.inUse)
    const networks = createNetworks(context, hubs.open, ownSources.inUse)
    const connecting = createConnecting(context, networks.others)
    const plansLeft = createPlansLeft(platform)
    const rests = createRests(platform.clock, plansLeft, (q, accountId, since) => limitEnds(q, accountId, since))
    const hubRequests = createHubRequests(context, hubs, pressing)
    const hubPlans: HubPlans = createHubPlans(context, hubs, hubRequests, { signIns: signIns.list, followers: () => followers })
    const tailscaleSignIns = createTailscaleSignIns(context, hubs, hubRequests)
    const parts: Part[] = [hubs.part, createHubUsage(context, hubs, hubHours.save), hubHours.part, createHubUses(context, hubs), createOnTimes(context), signIns.part, ownSources.part, createLeft(context, plansLeft, pageFor), createHubAccounts(context, hubs, plansLeft, rests, pageFor), permits.part, codeGrants.part, networks.part, createStaysOn(context, hubs.open), addressing.part, connecting.part, hubRequests.part, tailscaleSignIns.part, hubPlans.part]
    const sweep = async () => (await mirror.sweep()) + (await signIns.sweep()) + (await hubs.sweep()) + (await hubPlans.sweep()) + (await ownSources.sweep()) + (await tailscaleSignIns.sweep())
    const store = createStore(
      platform,
      mirror,
      (tx, machineId) => hubPlans.lock(tx, machineId),
      async (tx, machine, change) => {
        if (change !== 'limit') await hubPlans.lock(tx, machine.machineId)
        for (const handler of changeHandlers) await handler(tx, machine, change)
        for (const part of parts) await part.changed?.(tx, machine, change)
      },
      async (tx, machine, report, seenBefore) => {
        for (const part of parts) await part.reported?.(tx, machine, report, seenBefore)
      },
      async (tx, before, after) => {
        await hubPlans.lock(tx, before.machineId)
        for (const handler of replacedHandlers) await handler(tx, before, after)
        for (const part of parts) await part.replaced?.(tx, before, after)
      },
      async (tx, before, after) => {
        await hubPlans.lock(tx, before.machineId)
        for (const part of parts) await part.returned?.(tx, before, after)
      },
      async (tx, machine, turnOn) => {
        for (const part of parts) await part.settled?.(tx, machine, turnOn)
      },
      async (tx, joining) => {
        await hubPlans.lock(tx, joining.from)
        for (const handler of joiningHandlers) if ((await handler(tx, joining)).busy) return { busy: true }
        return { busy: false }
      },
      async (tx, workspaceId) => {
        const people = await accounts.membersIn(tx, workspaceId)
        if (people.length) await accounts.advanceReaders(tx, workspaceId, people.map(({ person }) => person))
        await records.wakeReaders(tx, workspaceId)
      },
      ownSources.sharing,
      async (...args) => { for (const handler of audienceHandlers) await handler(...args) },
      {
        lock: (tx, accountId) => records.mutate(accountId, 'server:machines', [], { tx }),
        async role(tx, accountId, person) {
          return (await accounts.membershipIn(tx, { workspace: accountId, person }, { forUpload: true }))?.role ?? null
        },
        async team(tx, accountId, team) {
          const found = await records.get(accountId, 'teams', team, { tx })
          return found && !found.deleted ? found.data : null
        },
      },
    )
    platform.every(SWEEP_EVERY_MS, () => {
      sweep().catch(error => platform.log.warn('machines.sweep_failed', { error }))
    })
    const forget = () => store.forgetPairFailures().catch((error: unknown) => platform.log.warn('machines.forget_failed', { error }))
    platform.every(FORGET_EVERY_MS, forget)
    const held = new Map<MachineId, Set<AbortController>>()
    const looking = new Map<MachineId, Set<AbortController>>()
    const nudged = new Map<MachineId, Set<AbortController>>()
    const hurried = new Set<MachineId>()
    const newest = createNewestPoll()
    const asked = new Map<MachineId, { at: number; given: boolean }>()
    let handler: PollHandler | null = null
    let listening: Promise<unknown> | null = null

    const endHeld = (machineId: MachineId) => {
      hurried.delete(machineId)
      for (const hold of held.get(machineId) ?? []) hold.abort(unauthorized())
    }

    const look = (machineId: MachineId) => {
      const waiting = looking.get(machineId)
      const now = platform.clock.now().getTime()
      for (const [id, { at }] of asked) if (now - at > LOOK_WAITS_MS) asked.delete(id)
      asked.set(machineId, { at: now, given: !!waiting })
      waiting?.forEach(one => one.abort())
    }

    const shouldLook = (machineId: MachineId, { stopping, looking: heard, looked }: Report): boolean => {
      const ask = asked.get(machineId)
      if (!ask) return false
      const since = platform.clock.now().getTime() - ask.at
      const answered = heard || (looked && looked.agoMs <= since)
      const again = since <= LOOK_WAITS_MS && (stopping ? !answered : !ask.given)
      if (!again || !stopping) asked.delete(machineId)
      return again
    }

    const hurriesFor = (machineId: MachineId, { agentsHeld, open }: Report): boolean => {
      if (!agentsHeld?.length) hurried.delete(machineId)
      if (hurried.has(machineId) || !agentsHeld?.some(agent => isAgent(agent) && open(agent))) return false
      hurried.add(machineId)
      return true
    }

    const recheck = async () => {
      hubs.heard(null)
      for (const machineId of await store.revokedAmong([...held.keys()])) endHeld(machineId)
    }

    const listen = () => {
      listening ??= platform.db
        .listen(REVOKED_CHANNEL, payload => {
          const toLook = payload?.startsWith(LOOK) ? parseId('mach', payload.slice(LOOK.length)) : null
          const toCheck = payload?.startsWith(CHECK) ? parseId('mach', payload.slice(CHECK.length)) : null
          const machineId = parseId('mach', payload)
          if (toLook) look(toLook)
          else if (toCheck) nudged.get(toCheck)?.forEach(one => one.abort())
          else if (machineId) endHeld(machineId)
          else if (payload !== null) hubs.heard(payload)
          else recheck().catch(error => platform.log.warn('machines.recheck_failed', { error }))
        })
        .then(() => recheck())
        .catch(error => {
          listening = null
          platform.log.warn('machines.listen_failed', { error })
        })
      return listening
    }

    async function requireMachine(c: Context<Env>) {
      const token = bearer(c)
      if (!token) throw unauthorized()
      if (c.req.header('origin') !== undefined || c.req.header('cookie') !== undefined) {
        throw new HttpError(403, 'origin_refused', 'A device token is only accepted from the Legan runner.')
      }
      const machine = await store.byToken(token)
      if (!machine) throw unauthorized()
      return { machineId: machine.machineId, accountId: machine.accountId, owner: machine.owner, os: machine.os, stored: machine.stored, shared: machine.shared }
    }

    async function poll(c: Context<Env>) {
      const { machineId, accountId, owner, os, stored } = await requireMachine(c)
      const told = pollBody(platform.config.loopbackProxies).parse(await c.req.json())
      const body = { ...told, ...reportFor(told, os, namesByChoice(told, stored) ? await accounts.openAgents({ workspace: accountId, person: owner }) : notByChoice) }
      const turn = newest.begin(machineId, body.sender)
      if (!turn) return c.json(REPLACED)
      let over: Promise<unknown> | undefined
      try {
        return await serve(c, { machineId, accountId, body, replaced: turn.replaced }, waiting => { over = waiting })
      } finally {
        void Promise.allSettled([over]).then(turn.end)
      }
    }

    type Asking = { machineId: MachineId; accountId: AccountId; body: Report; replaced: AbortSignal }
    async function serve(c: Context<Env>, { machineId, accountId, body, replaced }: Asking, waits: (waiting: Promise<unknown>) => void) {
      await listen()
      const hub = hubs.hold(machineId, accountId, body)
      const alive = await store.heartbeat(machineId, body).catch(error => {
        hub.end()
        throw error
      })
      if (!alive) {
        hub.end()
        throw unauthorized()
      }
      const revoked = new AbortController()
      const set = held.get(machineId) ?? new Set()
      held.set(machineId, set.add(revoked))
      const left = new AbortController()
      const looks = new AbortController()
      const lookers = looking.get(machineId) ?? new Set()
      looking.set(machineId, lookers.add(looks))
      if (shouldLook(machineId, body)) looks.abort()
      const nudge = new AbortController()
      const nudges = nudged.get(machineId) ?? new Set()
      nudged.set(machineId, nudges.add(nudge))
      const asks = async (addresses: boolean): Promise<RunnerCommand[]> => {
        const settled = await Promise.allSettled([
          addresses ? addressing.asks({ machineId, accountId }, body.checking) : [],
          isBehind(body.version ?? null, CONNECT_FROM) ? [] : connecting.asks(machineId, body.checking),
          isBehind(body.version ?? null, HUB_REQUESTS_FROM) ? [] : hubRequests.asks(machineId, body.checking),
        ])
        return settled.flatMap<RunnerCommand>(one => {
          if (one.status === 'fulfilled') return one.value
          platform.log.warn('machines.asks_failed', { machineId, error: one.reason })
          return []
        })
      }
      if ((await asks(!!body.sources?.length)).length || hurriesFor(machineId, body)) nudge.abort()
      const { holdMs, beatMs } = holds.get(platform) ?? { holdMs: POLL_HOLD_MS, beatMs: POLL_BEAT_MS }
      const signal = AbortSignal.any([AbortSignal.timeout(holdMs), c.req.raw.signal, platform.shutdown, revoked.signal, left.signal, looks.signal, nudge.signal, hub.signal, replaced])
      const wait = async (): Promise<RunnerCommand[]> => {
        try {
          if (replaced.aborted) return []
          if (handler) return await handler({ machineId, accountId, agents: body.agents, version: body.version ?? null, running: runIds(body.running), stopping: body.stopping ? runIds(body.stopping) : null, signal, replaced, closes: body.closes })
          if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
          return []
        } catch (error) {
          if (replaced.aborted) return []
          throw error
        } finally {
          hub.end()
          set.delete(revoked)
          if (!set.size) held.delete(machineId)
          lookers.delete(looks)
          if (!lookers.size) looking.delete(machineId)
          nudges.delete(nudge)
          if (!nudges.size) nudged.delete(machineId)
        }
      }
      const { runnerHost } = platform.config
      const hint = { ...(body.version && isBehind(body.version) && { newestRunner: LATEST_RUNNER_VERSION }), ...(runnerHost?.told && !c.get('atRunnerHost') && { runnerAddress: `https://${runnerHost.name}` }) }
      const answerOf = (commands: RunnerCommand[]) => {
        if (replaced.aborted) return REPLACED
        const offered = commands.find(command => command.type === 'run')
        const shared = offered ? !!offered.run.work?.shared : alive !== 'person'
        const mode = !isBehind(body.version ?? null, SHARED_FROM) && (shared || alive !== 'person' || body.sharedComputer) ? { computerMode: shared ? 'shared' : 'personal' } : {}
        return { commands: looks.signal.aborted ? [...commands, { type: 'look' as const }] : commands, ...mode, ...hint, ...((body.sourcesHeld || body.sources?.length) && { sources: ownSources.inUse(accountId) }), ...(body.agentsHeld?.length && { agents: AGENT_IDS.filter(body.open) }), ...hub.news() }
      }
      const waiting = wait().then(async commands => (nudge.signal.aborted && !revoked.signal.aborted && !replaced.aborted ? [...commands, ...(await asks(true))] : commands))
      waits(waiting)
      const soon = await within(waiting, beatMs)
      if (soon && revoked.signal.aborted) throw unauthorized()
      c.header(POLL_BEAT_HEADER, String(beatMs))
      if (soon) return c.json(answerOf(soon.value))
      const answer = waiting.then(
        commands => answerOf(revoked.signal.aborted ? [] : commands),
        error => {
          c.get('log').error('machines.poll_failed', { machineId, error })
          throw error
        },
      )
      return c.body(beatUntil(answer, beatMs, () => left.abort()), 200, POLL_STREAM_HEADERS)
    }


    let runsPresent = false
    async function removeOwn(tx: Tx, left: AccountId, person: AccountId) {
      if (left === person) throw new Error('The Owner’s computers stay with their workspace.')
      const owned = await departure.computers(tx, person, left)
      const removed: MachineId[] = []
      for (const { id: machineId, name, revoked_at, shared } of owned) {
        if (shared) {
          await tx.query('update machines_computers set owner_id = $2, plan_person_id = coalesce(plan_person_id, $3) where id = $1', [machineId, left, person])
          await mirror.reconcile(tx, machineId, true)
          continue
        }
        removed.push(machineId)
        if (revoked_at) continue
        await store.drop(tx, { accountId: left, machineId, name }, () => endHeld(machineId))
      }
      await tx.query('delete from machines_grants where account_id = $1 and (caller_id = any($2) or holder_id = any($2))', [left, removed])
      await tx.query('delete from machines_pairing_codes where account_id = $1 and coalesce(owner_id, account_id) = $2', [left, person])
      await tx.query('delete from machines_computers where account_id = $1 and coalesce(owner_id, account_id) = $2', [left, person])
    }
    accounts.departures({
      async beforeMembers(tx, left, person) {
        if (runsPresent) return
        await departure.pair(tx, [left])
        await departure.lock(tx, (await departure.computers(tx, person, left)).map(row => row.id))
      },
      async beforeLeaving(tx, left, person) {
        if (runsPresent) return
        await departure.lockLinks(tx, left, person)
        await removeOwn(tx, left, person)
      },
    })

    return {
      departure: {
        ...departure,
        withRuns() { runsPresent = true },
        removeOwn,
      },
      erase: {
        lockFirst: [
          "select pg_advisory_xact_lock(hashtextextended('machines:pair:' || (select id from erasing), 0))",
          'select 1 from machines_computers where account_id = (select id from erasing) order by id for no key update',
        ],
        async stop(accountId) {
          for (const { id: machineId } of await store.list(accountId)) await store.revoke(accountId, machineId, () => endHeld(machineId))
        },
        rows: {
          machines_networks: 'machine_id in (select id from machines_computers where account_id = (select id from erasing))',
          machines_stays_on: 'machine_id in (select id from machines_computers where account_id = (select id from erasing))',
          machines_address_checks: 'source_id in (select id from machines_sources where account_id = (select id from erasing))',
        },
        keeps: { machines_pair_failures: 'network addresses that gave a wrong code, without an account, deleted after ten minutes' },
      },
      requireMachine,
      deviceKnown: async token => isToken(token) && (await store.byToken(token)) !== null,
      onPoll(next) {
        if (handler) throw new Error('machines.onPoll already has a handler. Only one module may answer runner polls.')
        handler = next
      },
      list: (accountId, q) => store.list(accountId, q),
      affectedAudiences: store.affectedAudiences,
      get: (accountId, machineId, q) => store.get(accountId, machineId, q),
      createPairingCode: (accountId, owner) => store.createPairingCode(accountId, owner),
      signIns: signIns.list,
      holdsSource,
      costsMoney,
      sources: sourceFacts,
      hubs: hubPlaces,
      hubsOff: createHubsOff(platform, hubs),
      addresses: ownSources,
      left: (accountId, person) => plansLeft(accountId, person),
      fullUntil,
      limits,
      account: signIns.now,
      grants: permits.grants,
      code: codeGrants.code,
      sweep,
      setPaused: (accountId, machineId, paused) => store.setPaused(accountId, machineId, paused),
      setAudience: store.setAudience,
      mayClaim: (tx, machineId) => store.mayClaim(tx, machineId),
      buildEntries,
      followed,
      async holdsStill(tx, accountId, picks, known) {
        const named = new Set(picks.flatMap(idsIn))
        const ids = known.flatMap(({ id }) => (named.has(id) ? [id] : []))
        if (!ids.length) return true
        const { rowCount } = await tx.query('select 1 from machines_computers where account_id = $1 and id = any($2) and revoked_at is null order by id for key share', [accountId, ids])
        return rowCount === ids.length
      },
      behind: (account, known) => hubIn(account) ?? known.find(one => one.id === account.split('/')[0])?.machine ?? null,
      async holdAll(tx, accountId, machineIds) {
        await store.hold(tx, accountId, 'account', machineIds)
        await hubPlaces.holdAll(tx, accountId, machineIds)
      },
      removed: REMOVED,
      usableComputer,
      async target(tx, accountId, person, requested, entries) {
        const named = { machine: requested.machine, source: requested.account }
        const { machine: on, source } = entries ? entries.follow(named) : await followed(tx, accountId, person, named)
        const ask = { ...requested, machine: on, account: source }
        if (isHubKey(ask.account)) {
          const computers = await store.hold(tx, accountId, person, [ask.machine, hubIn(ask.account) ?? ''], parseId('mach', hubIn(ask.account) ?? ''))
          const caller = computers.find(c => c.id === ask.machine)
          const blocked = caller && sharedWorkBlock(caller, { kind: 'build', addresses: ownSources.inUse(accountId) })
          if (blocked) return { target: null, block: blocked }
          const join = caller ? await hubPlaces.hold(tx, accountId, caller.id) : null
          return hubTargetFor(ask, computers, await hubPlaces.places(tx, accountId, computers), join?.hub === hubIn(ask.account) ? join : null)
        }
        if (ownSourceId(ask.account)) {
          const computers = await store.hold(tx, accountId, person, [ask.machine])
          const answer = await ownSources.target(tx, accountId, person, ask, computers)
          return answer.target && computers[0]?.owner !== person ? { ...answer, target: { ...answer.target, accountLabel: nameOf(answer.target.agent) } } : answer
        }
        const found = await records.get(accountId, 'agentAccounts', ask.account, { tx })
        const machine = found?.data?.machine
        const computers = await store.hold(tx, accountId, person, machine ? [ask.machine, machine] : [ask.machine])
        const now = await records.get(accountId, 'agentAccounts', ask.account, { tx })
        const detected = now ? accountOf(now) : null
        const holder = computers.find(c => c.id === detected?.machine)
        const own = holder?.owner === person
        const caller = computers.find(c => c.id === ask.machine)
        const blocked = caller && sharedWorkBlock(caller, { kind: 'build', addresses: ownSources.inUse(accountId) })
        if (blocked) return { target: null, block: blocked }
        const mayBorrow = own && caller?.owner === person
        const account = detected && (mayBorrow || caller && caller.id === holder?.id) ? own ? detected : { ...detected, label: nameOf(detected.agent) } : null
        if (account && holder && !own) {
          const current = await signIns.now(tx, accountId, ask.account)
          if (!mayUseComputerCredential(holder, person, current?.credential ?? 'personal')) return { target: null, block: { reason: PERSONAL_PLAN.reason, about: 'account', text: PERSONAL_PLAN.error } }
        }
        if (account && !notByChoice(account.agent) && computers.some(({ id }) => id === account.machine) && !(await accounts.openAgents({ workspace: accountId, person }, tx))(account.agent)) {
          const closed = accounts.agentClosed(account.agent)
          throw new HttpError(409, closed.reason, closed.text)
        }
        return targetFor(ask, computers, account)
      },
      async checksBlock(tx, accountId, person, { machine, repository, built = false }) {
        const [computer] = await store.hold(tx, accountId, person, [machine])
        const blocked = computer && sharedWorkBlock(computer, { kind: 'checks', addresses: ownSources.inUse(accountId), online: true, install: !built })
        if (blocked) return blocked
        return checksBlock(computer ?? null, repository, built)
      },
      tooOldFor,
      tooOldToFollow,
      onChange: changed => void changeHandlers.push(changed),
      onAudienceChange: changed => void audienceHandlers.push(changed),
      onReplaced: replaced => void replacedHandlers.push(replaced),
      onJoining: joining => void joiningHandlers.push(joining),
      hubFollowers(read) {
        followers = read
      },
      workSwitch(read) {
        switchedOff = read
      },
      jobHours(read) {
        jobHours = read
      },
      limitEnds(read) {
        limitEnds = read
      },
      rests: (q, accountId, person) => rests(q, accountId, person),
      buildGate(read) {
        buildGate = read
      },
      switchedOff: (tx, accountId) => switchedOff(tx, accountId),
      revoke: async (accountId, machineId) => (await store.revoke(accountId, machineId, () => endHeld(machineId))) !== null,
      routes(app) {
        app.post('/machines/pairing', async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          return c.json(await store.createPairingCode(accountId, person))
        })
        app.get('/machines', async c => {
          const reader = await accounts.requireReader(c)
          const page = await pageFor(c, reader)
          const computers = await store.listFor(reader.workspace, reader.person, true)
          const shown = computers.map(computer => ({
            ...forReader(computer, page, reader.person),
            ...(computer.management && managementView(computer.management, computer, reader.person, ownSources.inUse(reader.workspace))),
          }))
          return c.json({ computers: shown, hubs: hubs.open(reader.workspace) })
        })
        app.get('/machines/targets', async c => {
          const reader = await accounts.requireReader(c)
          const page = await pageFor(c, reader)
          const repository = c.req.query('repository')?.slice(0, 200) || null
          const [computers, connected] = await Promise.all([store.listFor(reader.workspace, reader.person), records.list(reader.workspace, 'agentAccounts')])
          const owned = computers.filter(computer => computer.owner === reader.person && !sharedComputer(computer))
          const mine = new Set<string>(owned.map(({ id }) => id))
          const hubsOfMine = (await hubPlaces.places(platform.db, reader.workspace, owned)).filter(({ owner }) => owner === reader.person)
          const answer = workTargets(owned, connected.flatMap(record => accountOf(record) ?? []).filter(({ machine, agent }) => mine.has(machine) && page.knows(agent)), repository, hubsOfMine)
          const desks = computers.filter(sharedComputer)
          const sharing = new Map<string, WorkBlock | null>(await Promise.all(desks.map(async computer => [computer.id, await ownSources.sharing(platform.db, reader.workspace, computer)] as const)))
          const shared = sharedWorkTargets(desks, repository, reader.person).map(computer => ({ ...computer, block: sharing.get(computer.id) ?? computer.block }))
          const targets = new Map([...answer.computers, ...shared].map(computer => [computer.id, computer]))
          const ordered = computers.flatMap(({ id }) => targets.get(id) ?? [])
          return c.json(await ownSources.targets(platform.db, reader.workspace, reader.person, computers, { ...answer, computers: ordered }, page.knows) satisfies WorkTargets)
        })
        app.delete('/machines/:id', async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          const machineId = parseId('mach', c.req.param('id'))
          const revoked = machineId && (await store.revoke(accountId, machineId, () => endHeld(machineId), person))
          if (!revoked) throw gone()
          if (revoked.pairedAgain) throw new HttpError(409, 'computer_paired_again', PAIRED_AGAIN)
          return c.body(null, 204)
        })
        app.put('/machines/:id/paused', async c => {
          const reader = await accounts.requireReader(c)
          const { paused } = pauseBody.parse(await c.req.json())
          const machineId = parseId('mach', c.req.param('id'))
          const computer = machineId && (await store.setPaused(reader.workspace, machineId, paused, reader.person))
          if (!computer) throw gone()
          return c.json({ computer: forReader(computer, await pageFor(c, reader), reader.person, true) })
        })
        app.put('/machines/:id/audience', async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          const choice = audienceBody.parse(await c.req.json())
          const machineId = parseId('mach', c.req.param('id'))
          if (!machineId) throw gone()
          await store.changeAudience(accountId, machineId, person, { kind: choice.kind, team: 'team' in choice ? choice.team : null })
          return c.json({})
        })
        app.post('/machines/:id/audience/answer', async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          const decision = answerBody.parse(await c.req.json())
          const machineId = parseId('mach', c.req.param('id'))
          if (!machineId) throw gone()
          await store.changeAudience(accountId, machineId, person, decision)
          return c.json({})
        })
        app.post('/machines/:id/same', async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          const { earlier, same } = sameBody.parse(await c.req.json())
          const machineId = await ownComputer(platform.db, accountId, person, c.req.param('id'))
          const earlierId = await ownComputer(platform.db, accountId, person, earlier)
          const answer = !machineId || !earlierId ? 'gone' : same ? await store.joins(accountId, machineId, earlierId, endHeld) : (await store.differs(accountId, machineId, earlierId)) ? 'differs' : 'gone'
          if (answer === 'gone') throw new HttpError(404, 'not_found', 'Nothing is here.')
          if (answer === 'busy') throw new HttpError(409, 'computer_busy', 'A job is using this computer’s accounts or waiting for them. Answer again when it has ended.')
          return c.body(null, 204)
        })
        app.post('/machines/:id/look', async c => {
          const { workspace: accountId, person } = await accounts.requireReader(c)
          const machineId = await ownComputer(platform.db, accountId, person, c.req.param('id'))
          if (!machineId || !(await store.askToLook(accountId, machineId))) throw new HttpError(404, 'not_found', 'Nothing is here.')
          return c.body(null, 202)
        })
        app.put('/machines/:id/at-once', async c => {
          const reader = await accounts.requireReader(c)
          const { atOnce } = atOnceBody.parse(await c.req.json())
          const machineId = parseId('mach', c.req.param('id'))
          const computer = machineId && (await store.setAtOnce(reader.workspace, machineId, atOnce, reader.person))
          if (!computer) throw gone()
          return c.json({ computer: forReader(computer, await pageFor(c, reader), reader.person, true) })
        })
        app.post('/runner/pair', async c => {
          const body = pairBody.parse(await c.req.json())
          const client = (c.req.header('x-legan-client-ip') ?? '').trim().slice(0, 64) || 'unknown'
          return c.json(await store.pair(client, body, endHeld))
        })
        app.get('/runner/me', async c => {
          const { machineId, accountId } = await requireMachine(c)
          return c.json({ machineId, accountsKey: await accountsKey(platform.db, accountId), hub: hubs.open(accountId), sources: ownSources.inUse(accountId) })
        })
        app.delete('/runner/me', async c => {
          const { machineId, accountId } = await requireMachine(c)
          await store.revoke(accountId, machineId, () => endHeld(machineId))
          return c.body(null, 204)
        })
        app.post('/runner/poll', takesUpTo(MAX_POLL_BODY), c => poll(c))
        for (const part of parts) part.routes?.(app)
      },
    }
  },
}
