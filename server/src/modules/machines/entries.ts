import type { AccountId, MachineId, Queryable, Tx } from '../../platform/index.ts'
import { hubIn } from './names.ts'

const MAX_PAIRED_AGAIN = 20

export type Named = { machine?: string | null; source?: string | null }

type Known = readonly { id: string }[]

export async function presentEntry(q: Queryable, accountId: AccountId, person: AccountId, asked: string, lock: '' | 'for no key update' = ''): Promise<MachineId | null> {
  let id = asked
  for (let step = 0; step <= MAX_PAIRED_AGAIN; step++) {
    const { rows: [present] } = await q.query<{ id: MachineId }>(`select id from machines_computers where account_id = $1 and coalesce(owner_id, account_id) = $2 and id = $3 and revoked_at is null ${lock}`, [accountId, person, id])
    if (present) return present.id
    const { rows: [entry] } = await q.query<{ replaced_by: MachineId | null }>('select replaced_by from machines_computers where account_id = $1 and coalesce(owner_id, account_id) = $2 and id = $3', [accountId, person, id])
    if (!entry?.replaced_by) return null
    id = entry.replaced_by
  }
  return null
}

export const heldEntry = (tx: Tx, accountId: AccountId, person: AccountId, asked: MachineId): Promise<MachineId | null> => presentEntry(tx, accountId, person, asked, 'for no key update')

export const idsIn = ({ machine, source }: Named): string[] => [machine, hubIn(source ?? '')].flatMap(id => id ?? [])

export async function followed<T extends Named>(q: Queryable, accountId: AccountId, person: AccountId, asked: T, known: Known = []): Promise<T> {
  const now = async (id: string) => (known.some(one => one.id === id) ? id : await presentEntry(q, accountId, person, id) ?? id)
  const { machine, source } = asked
  const hub = hubIn(source ?? '')
  return { ...asked, ...(machine && { machine: await now(machine) }), ...(source && hub && { source: source.replace(hub, await now(hub)) }) }
}

export function buildEntries(tx: Tx, accountId: AccountId, person: AccountId) {
  const entries = new Map<string, string>()
  async function read(picks: readonly Named[], known: Known) {
    const current = new Set(known.map(one => one.id))
    const missing = [...new Set(picks.flatMap(idsIn))].filter(id => !current.has(entries.get(id) ?? id))
    if (!missing.length) return
    const { rows } = await tx.query<{ asked: string; id: string }>(
      `with recursive paired as (
         select id as asked, id, replaced_by, revoked_at, 0 as depth from machines_computers
         where account_id = $1 and coalesce(owner_id, account_id) = $4 and id = any($2)
         union all
         select p.asked, c.id, c.replaced_by, c.revoked_at, p.depth + 1 from paired p join machines_computers c on c.id = p.replaced_by
         where c.account_id = $1 and coalesce(c.owner_id, c.account_id) = $4 and p.revoked_at is not null and p.depth < $3
       ) select asked, id from paired where revoked_at is null`,
      [accountId, missing, MAX_PAIRED_AGAIN, person],
    )
    for (const id of missing) entries.delete(id)
    for (const { asked, id } of rows) entries.set(asked, id)
  }
  function follow<T extends Named>(asked: T): T {
    const { machine, source } = asked
    const hub = hubIn(source ?? '')
    return { ...asked, ...(machine && { machine: entries.get(machine) ?? machine }), ...(source && hub && { source: source.replace(hub, entries.get(hub) ?? hub) }) }
  }
  return { read, follow }
}
