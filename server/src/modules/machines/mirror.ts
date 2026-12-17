import type { AccountId, MachineId, Platform, Tx } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { isBehind } from './install.ts'

export const COLLECTION = 'computers'
export const SHOWN_FIELDS: readonly string[] = ['name', 'os', 'status', 'lastSeenAt', 'agents', 'runnerVersion', 'updateAvailable']

type Shown = {
  name: string
  os: string
  status: 'online' | 'offline'
  lastSeenAt: string | null
  agents: unknown[]
  runnerVersion: string | null
  updateAvailable: boolean
}

type Row = {
  account_id: AccountId
  name: string
  os: string
  agents: unknown[]
  last_seen_at: Date | null
  runner_version: string | null
  revoked_at: Date | null
  shown: Shown | null
  shown_rev: number
}

const same = (a: Shown | null, b: Shown | null) => {
  if (!a || !b) return a === b
  if (a.name !== b.name || a.os !== b.os || a.status !== b.status) return false
  if (a.runnerVersion !== b.runnerVersion || a.updateAvailable !== b.updateAvailable) return false
  if (JSON.stringify(a.agents) !== JSON.stringify(b.agents)) return false
  return a.status === 'online' || a.lastSeenAt === b.lastSeenAt
}

export type Mirror = {
  reconcile(tx: Tx, machineId: MachineId): Promise<void>
  sweep(): Promise<number>
}

export function createMirror(platform: Platform, workspace: WorkspaceHandle, offlineAfterMs: number): Mirror {
  const { db, clock, log } = platform

  async function reconcile(tx: Tx, machineId: MachineId) {
    const { rows } = await tx.query<Row>(
      'select account_id, name, os, agents, last_seen_at, runner_version, revoked_at, shown, shown_rev from machines_computers where id = $1 for update',
      [machineId],
    )
    const row = rows[0]
    if (!row) return
    const seen = row.last_seen_at
    const online = seen !== null && clock.now().getTime() - seen.getTime() < offlineAfterMs
    const next: Shown | null = row.revoked_at
      ? null
      : {
          name: row.name, os: row.os, status: online ? 'online' : 'offline', lastSeenAt: seen?.toISOString() ?? null, agents: row.agents,
          runnerVersion: row.runner_version ?? null, updateAvailable: seen !== null && isBehind(row.runner_version ?? null),
        }
    if (same(row.shown, next)) return
    const rev = row.shown_rev + 1
    const mutationId = `machines:${machineId}:${rev}`
    const [result] = await workspace.mutate(
      row.account_id,
      'server:machines',
      [next ? { mutationId, collection: COLLECTION, id: machineId, op: 'put', data: next } : { mutationId, collection: COLLECTION, id: machineId, op: 'delete' }],
      { tx },
    )
    if (result && result.status !== 'applied' && result.status !== 'duplicate' && !(result.status === 'refused' && !next)) {
      log.warn('machines.mirror_refused', { machineId, accountId: row.account_id, status: result.status })
    }
    await tx.query('update machines_computers set shown = $2, shown_rev = $3 where id = $1', [machineId, next ? JSON.stringify(next) : null, rev])
  }

  return {
    reconcile,
    async sweep() {
      const cutoff = new Date(clock.now().getTime() - offlineAfterMs)
      const { rows } = await db.query<{ id: MachineId }>(
        `select id from machines_computers where revoked_at is null and shown->>'status' = 'online' and last_seen_at <= $1`,
        [cutoff],
      )
      for (const { id } of rows) await db.tx(tx => reconcile(tx, id))
      return rows.length
    },
  }
}
