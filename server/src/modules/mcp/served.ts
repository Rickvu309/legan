import type { ModuleHandle, Platform, Tx } from '../../platform/index.ts'
import type { Grant, GrantsHandle } from '../grants/index.ts'
import type { Actor } from './types.ts'

export type Span = { sign: string; starts: number; ends: number; total: number }

type About = { what: 'patch' | 'results' | 'text'; record: string; version: string }

export type Shown = About & Span

export type Served = {
  note(actor: Actor, shown: readonly Shown[]): Promise<void>
  wereWholePatchAndTheseResultsSentTo(tx: Tx, connection: Grant['id'], attempt: { id: string; patch: string | null; results: string }, missing?: (page: number) => void): Promise<boolean>
  wasWholeTextWithThisMarkSentTo(tx: Tx, connection: Grant['id'], record: { id: string; textMark: string }): Promise<boolean>
  sweep(): Promise<void>
}

const KEPT = "interval '24 hours'"

function firstMissing(spans: readonly Span[]): number {
  let end = 0
  for (const { starts, ends } of spans.toSorted((a, b) => a.starts - b.starts)) if (starts <= end) end = Math.max(end, ends)
  return end === spans[0]?.total ? 0 : end + 1
}

async function wasSent(tx: Tx, connection: string, { what, record, version }: About, missing?: (page: number) => void): Promise<boolean> {
  const { rows } = await tx.query<Span>(
    `select sign, starts, ends, total from mcp_served where grant_id = $1 and what = $2 and record_id = $3 and version = $4 and served_at > clock_timestamp() - ${KEPT}`,
    [connection, what, record, version],
  )
  const pages = [...Map.groupBy(rows, ({ sign }) => sign).values()].map(firstMissing)
  if (pages.includes(0)) return true
  missing?.(Math.max(1, ...pages))
  return false
}

export function createServed({ db }: Pick<Platform, 'db'>, grants: Pick<GrantsHandle, 'isOpenIn' | 'look'>): Served {
  return {
    note: ({ workspace, person, agent }, shown) => db.tx(async tx => {
      if (!(await grants.look(tx, agent.id))) return
      for (const { what, record, version, sign, starts, ends, total } of shown) {
        await tx.query(
          `insert into mcp_served (grant_id, account_id, person_id, what, record_id, version, sign, starts, ends, total) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           on conflict (grant_id, what, record_id, version, sign, starts, ends) do update set served_at = excluded.served_at`,
          [agent.id, workspace, person, what, record, version, sign, starts, ends, total],
        )
      }
    }),

    async wereWholePatchAndTheseResultsSentTo(tx, connection, { id, patch, results }, missing) {
      return (patch === null || await wasSent(tx, connection, { what: 'patch', record: id, version: patch }, missing)) && wasSent(tx, connection, { what: 'results', record: id, version: results })
    },

    wasWholeTextWithThisMarkSentTo: (tx, connection, { id, textMark }) => wasSent(tx, connection, { what: 'text', record: id, version: textMark }),

    async sweep() {
      await db.query(`delete from mcp_served where served_at <= clock_timestamp() - ${KEPT}`)
      const { rows } = await db.query<{ grant_id: Grant['id']; account_id: Grant['workspace'] }>('select distinct grant_id, account_id from mcp_served')
      for (const { grant_id: connection, account_id: workspace } of rows) if (grants.isOpenIn(workspace)) {
        await db.tx(async tx => {
          if (!(await grants.look(tx, connection))) await tx.query('delete from mcp_served where grant_id = $1', [connection])
        })
      }
    },
  }
}

export const eraseServed: NonNullable<ModuleHandle['erase']> = { personal: { mcp_served: { person: 'person_id' } } }
