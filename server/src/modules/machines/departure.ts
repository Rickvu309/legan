import type { AccountId, MachineId, Tx } from '../../platform/index.ts'

type Link = { id: string; caller_id: MachineId; hub_id: MachineId }
type SignIn = { id: string; machine_id: MachineId; agent: string; version: number; detected_mark: string | null; connected_mark: string | null }

async function local(tx: Tx, workspace: AccountId, ids: readonly MachineId[]) {
  const args = [workspace, ids]
  const accounts = await tx.query<SignIn>(`select id, machine_id, agent, version, detected->>'mark' as detected_mark,
       connected->>'mark' as connected_mark
from machines_accounts where account_id = $1 and machine_id = any($2::text[]) order by id`, args)
  const sources = await tx.query<Omit<SignIn, 'detected_mark' | 'connected_mark'>>(`select id, machine_id, agent, version from machines_sources
where account_id = $1 and machine_id = any($2::text[]) order by id`, args)
  const grants = await tx.query<{ run_id: string; holder_id: MachineId; sign_in_id: string }>(`select distinct run_id, holder_id, sign_in_id from machines_grants
where account_id = $1 and holder_id = any($2::text[])`, args)
  return { accounts: accounts.rows, sources: sources.rows, grants: grants.rows }
}

const changed = () => Object.assign(new Error('Run locks changed.'), { code: 'RUN_LOCKS_CHANGED' })

async function lock(tx: Tx, ids: readonly string[]) {
  const links = await tx.query<Link>('select id, caller_id, hub_id from machines_hub_joins where caller_id = any($1::text[]) or hub_id = any($1::text[])', [ids])
  const all = [...new Set([...ids, ...links.rows.flatMap(row => [row.caller_id, row.hub_id])])]
  await tx.query('select id from machines_computers where id = any($1::text[]) order by id for update', [all])
  const held = new Set<string>(all)
  const joins = await tx.query<Link>('select id, caller_id, hub_id from machines_hub_joins where caller_id = any($1::text[]) or hub_id = any($1::text[]) order by id for update', [ids])
  if (joins.rows.some(row => !held.has(row.caller_id) || !held.has(row.hub_id))) throw changed()
  await tx.query('select machine_id from machines_hubs where machine_id = any($1::text[]) order by machine_id for update', [all])
  await tx.query('select machine_id from machines_hub_uses where machine_id = any($1::text[]) order by machine_id for update', [all])
  return held
}

async function pair(tx: Tx, workspaces: readonly AccountId[]) {
  await tx.query(`select pg_advisory_xact_lock(key) from (
  select distinct hashtextextended('machines:pair:' || id, 0) as key from unnest($1::text[]) as named(id) order by key) ordered`, [workspaces])
}

async function computers(tx: Tx, person: AccountId, workspace: AccountId) {
  return (await tx.query<{ id: MachineId; name: string; revoked_at: Date | null; shared: boolean }>(
    "select id, name, revoked_at, (audience <> 'person' and revoked_at is null) as shared from machines_computers where coalesce(owner_id, account_id) = $1 and account_id = $2 order by id",
    [person, workspace],
  )).rows
}

async function sharedMarks(tx: Tx, workspace: AccountId, person: AccountId, keys: readonly string[]) {
  return (await tx.query<{ key: string }>(`select distinct k.key from unnest($3::text[]) as k(key)
join machines_accounts a on a.account_id = $1 and k.key in (a.agent || '/mark/' || (a.detected->>'mark'), a.agent || '/mark/' || (a.connected->>'mark'))
join machines_computers c on c.id = a.machine_id and (coalesce(c.owner_id, c.account_id) <> $2 or (c.audience <> 'person' and c.revoked_at is null)) order by k.key`, [workspace, person, keys])).rows.map(row => row.key)
}

async function lockLinks(tx: Tx, workspace: AccountId, person: AccountId) {
  await tx.query(`select g.id from machines_grants g where g.account_id = $1 and exists (
  select 1 from machines_computers c where c.id in (g.caller_id, g.holder_id) and c.account_id = $1 and coalesce(c.owner_id, c.account_id) = $2)
order by g.id for update of g`, [workspace, person])
  await tx.query(`select k.id from machines_connection_checks k where exists (
  select 1 from machines_computers c where c.id in (k.caller_id, k.holder_id) and c.account_id = $1 and coalesce(c.owner_id, c.account_id) = $2)
order by k.id for update of k`, [workspace, person])
  await tx.query(`select s.id from machines_sources s join machines_computers c on c.id = s.machine_id
where c.account_id = $1 and coalesce(c.owner_id, c.account_id) = $2 order by s.id for update of s`, [workspace, person])
}

export const departure = { computers, lockLinks, sharedMarks, local, lock, pair }
