import { isDeepStrictEqual } from 'node:util'
import type { Computer as SharedComputer, ComputerSharing, SameComputer, ComputerAgent as PageAgent, MachineGitHub, MachineProxy, MachineRepository } from '../../../../shared/index.ts'
import type { AccountId, MachineId, Platform, Tx } from '../../platform/index.ts'
import { listed } from '../../platform/agents/agentList.ts'
import { gapAt, holdsFor } from '../../platform/holders/holders.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { freshness, OFFLINE_AFTER_MS, OLD_AFTER_MS } from './freshness.ts'
import { FEEDBACK_FROM, ISSUES_FROM, PULL_OPTIONS_FROM, isBehind, stillNotTaken, updateCommand } from './install.ts'
import { holdLater } from './parts.ts'

export const COLLECTION = 'computers'

export type ComputerAgent = Omit<PageAgent, 'version'> & { version: string | null; forks?: true; takesMessages?: true; messagesStay?: true }

export type Shown = Required<Omit<SharedComputer, keyof ComputerSharing | 'id' | 'pullOptions' | 'readsGithub' | 'readsIssues' | 'notTaken' | 'updateCommand' | 'sameAs' | 'agents'>> & { agents: ComputerAgent[] } & Pick<SharedComputer, 'pullOptions' | 'readsGithub' | 'readsIssues' | 'notTaken' | 'updateCommand' | 'sameAs'>

export type ComputerRow = {
  name: string
  os: string
  agents: ComputerAgent[]
  repos: MachineRepository[] | null
  commands: boolean | null
  shared_linux?: boolean | null
  proxy: MachineProxy | null
  github: MachineGitHub | null
  last_seen_at: Date | null
  looked_at: Date | null
  runner_version: string | null
  not_taken: SharedComputer['notTaken'] | null
  paused_at: Date | null
  at_once: number
}

export const COMPUTER_COLUMNS = 'name, os, agents, repos, commands, proxy, github, last_seen_at, looked_at, runner_version, not_taken, paused_at, at_once, shared_linux'

export const isInstalled = ({ version, problem }: ComputerAgent): boolean => version !== null || problem !== 'missing'

export const forPages = (agents: readonly ComputerAgent[]): PageAgent[] => agents.map(({ version, forks: _forks, takesMessages: _takesMessages, messagesStay: _messagesStay, ...agent }) => ({ ...agent, version: version ?? '' }))

export function shownComputer(row: ComputerRow, now: Date, siteOrigin: string): Shown {
  const seen = row.last_seen_at
  const updateAvailable = seen !== null && isBehind(row.runner_version)
  const notTaken = stillNotTaken(row.runner_version, row.not_taken)
  return {
    name: row.name,
    os: row.os,
    ...freshness(seen, now),
    lastSeenAt: seen?.toISOString() ?? null,
    lookedAt: row.looked_at?.toISOString() ?? null,
    pausedAt: row.paused_at?.toISOString() ?? null,
    atOnce: row.at_once,
    agents: row.agents.filter(isInstalled),
    repos: row.repos,
    commands: row.commands,
    proxy: row.proxy,
    github: row.github,
    runnerVersion: row.runner_version,
    ...(!isBehind(row.runner_version, PULL_OPTIONS_FROM) && { pullOptions: true }),
    ...(!isBehind(row.runner_version, FEEDBACK_FROM) && { readsGithub: true }),
    ...(!isBehind(row.runner_version, ISSUES_FROM) && { readsIssues: true }),
    updateAvailable,
    ...(notTaken && { notTaken }),
    ...(updateAvailable && (!notTaken || notTaken.why === 'needs_command') && { updateCommand: updateCommand(siteOrigin, row.os) }),
  }
}

const SHOWN: Record<keyof Shown, true> = {
  name: true, os: true, status: true, detailsOld: true, lastSeenAt: true, lookedAt: true, pausedAt: true, atOnce: true, agents: true, repos: true, commands: true, proxy: true, github: true, runnerVersion: true, pullOptions: true, readsGithub: true, readsIssues: true, updateAvailable: true, notTaken: true, updateCommand: true, sameAs: true,
}
export const SHOWN_FIELDS: readonly string[] = Object.keys(SHOWN)

type Row = ComputerRow & { owner: AccountId; account_id: AccountId; audience: string; audience_request: string | null; same_as: MachineId | null; revoked_at: Date | null; shown: Shown | null; shown_rev: number }

const same = (a: Shown | null, b: Shown | null) => {
  if (!a || !b) return a === b
  const saved: Shown = JSON.parse(JSON.stringify(b))
  return (Object.keys(SHOWN) as Array<keyof Shown>).every(key => (key === 'lastSeenAt' && b.status === 'online') || isDeepStrictEqual(a[key], saved[key]))
}

export type Mirror = {
  reconcile(tx: Tx, machineId: MachineId, audienceChanged?: boolean): Promise<void>
  sweep(): Promise<number>
}

export function createMirror(platform: Platform, workspace: WorkspaceHandle): Mirror {
  const { db, clock, log } = platform

  async function sameAs(tx: Tx, machineId: MachineId, earlier: MachineId): Promise<SameComputer | null> {
    const { rows: [found] } = await tx.query<{ last_seen_at: Date; holds: boolean; hub: boolean }>(
      `select last_seen_at,
         exists (select 1 from machines_accounts where machine_id = $1 and held) or exists (select 1 from machines_sources where machine_id = $1 and held and gone_at is null) as holds,
         exists (select 1 from machines_hub_joins where caller_id = $2 or hub_id = $2) as hub
       from machines_computers where id = $2 and revoked_at is null and last_seen_at is not null`,
      [machineId, earlier],
    )
    if (!found || freshness(found.last_seen_at, clock.now()).status === 'online') return null
    return { id: earlier, lastSeenAt: found.last_seen_at.toISOString(), holds: found.holds, hub: found.hub }
  }

  async function reconcile(tx: Tx, machineId: MachineId, audienceChanged = false): Promise<void> {
    const { rows } = await tx.query<Row>(
      `select account_id, coalesce(owner_id, account_id) as owner, audience, audience_request, same_as, revoked_at, shown, shown_rev, ${COMPUTER_COLUMNS} from machines_computers where id = $1 for no key update`,
      [machineId],
    )
    const row = rows[0]
    if (!row) return
    const asked = row.same_as && !row.revoked_at ? await sameAs(tx, machineId, row.same_as) : null
    const holds = holdsFor(platform.config, row.account_id)
    const isOpen = ({ id, version }: PageAgent) => !!listed(id)?.outsideFrom && holds(id) && !gapAt(id, { os: row.os, runnerVersion: row.runner_version, version })
    const next = row.revoked_at ? null : { ...shownComputer(row, clock.now(), platform.config.siteOrigin), agents: forPages(row.agents).map(agent => ({ ...agent, ...(isOpen(agent) && { outside: true as const }) })), ...(asked && { sameAs: asked }) }
    if (!audienceChanged && same(row.shown, next)) return
    const isTurning = row.shown?.status !== next?.status
    if (isTurning) await holdLater(tx, machineId)
    const rev = row.shown_rev + 1
    const mutationId = `machines:${machineId}:${rev}`
    const personal = row.audience === 'person' && row.audience_request === null
    const data = next && (personal ? next : { ...next, sharedComputer: true })
    const [result] = await workspace.mutate(
      row.account_id,
      'server:machines',
      [data ? { mutationId, collection: COLLECTION, id: machineId, op: 'put', person: personal ? row.owner : null, data } : { mutationId, collection: COLLECTION, id: machineId, op: 'delete' }],
      { tx },
    )
    if (result && result.status !== 'applied' && result.status !== 'duplicate' && !(result.status === 'refused' && !next)) {
      log.warn('machines.mirror_refused', { machineId, accountId: row.account_id, status: result.status })
      await tx.query('update machines_computers set shown_rev = $2 where id = $1', [machineId, rev])
      return
    }
    await tx.query('update machines_computers set shown = $2, shown_rev = $3 where id = $1', [machineId, next ? JSON.stringify(next) : null, rev])
    if (!isTurning) return
    const { rows: later } = await tx.query<{ id: MachineId }>('select id from machines_computers where same_as = $1 and revoked_at is null order by id', [machineId])
    for (const { id } of later) await reconcile(tx, id)
  }

  return {
    reconcile,
    async sweep() {
      const now = clock.now().getTime()
      const { rows } = await db.query<{ id: MachineId }>(
        `select id from machines_computers where revoked_at is null
           and ((shown->>'status' = 'online' and last_seen_at <= $1) or (coalesce(shown->>'detailsOld', 'false') = 'false' and last_seen_at <= $2))`,
        [new Date(now - OFFLINE_AFTER_MS), new Date(now - OLD_AFTER_MS)],
      )
      for (const { id } of rows) await db.tx(tx => reconcile(tx, id))
      return rows.length
    },
  }
}
