import { AGENT_IDS } from '../../platform/agents/agentList.ts'
import type { AccountId, MachineId, Tx } from '../../platform/index.ts'
import type { MachinesHandle } from '../machines/index.ts'
import { isMovingIn } from './moves.ts'

type Machines = MachinesHandle['departure']
type Placement = { session_id: string; claimed_by: MachineId | null; machine_id: MachineId | null; only: string | null }
const targets = (row: Placement) => [row.claimed_by, row.machine_id, row.only].filter(id => id !== null)
const changed = () => Object.assign(new Error('Run locks changed.'), { code: 'RUN_LOCKS_CHANGED' })

const affected = `account_id = $1 and (
  started_by = $2 or claimed_by = any($3) or machine_id = any($3) or bound->>'only' = any($3)
  or id = any($4) or split_part(sign_in, '/', 1) = any($5) or split_part(work->>'account', '/', 1) = any($5)
  or exists (select 1 from unnest(array[source, bound->>'source', work->>'account']) k
    where k = any($6) or split_part(k, '/', 1) = any($5))
) and (
  state in ('queued', 'running', 'stopping') or (state = 'lost' and lease_hash is not null) or ${isMovingIn('moving')}
  or late->>'lease' is not null
  or (state = 'waiting_input' and (lease_hash is not null or not exists (
    select 1 from runs_runs newer where newer.account_id = r.account_id and newer.session_id = r.session_id and newer.n > r.n)))
)`

async function scope(tx: Tx, machines: Machines, workspace: AccountId, person: AccountId) {
  const owned = await machines.computers(tx, person, workspace)
  const ids = owned.filter(row => !row.shared).map(row => row.id)
  const { accounts, sources, grants } = await machines.local(tx, workspace, ids)
  const marks = accounts.flatMap(({ agent, detected_mark, connected_mark }) => [detected_mark, connected_mark].flatMap(mark => mark ? [`${agent}/mark/${mark}`] : []))
  const shared = new Set(await machines.sharedMarks(tx, workspace, person, marks))
  const keys = [...ids.flatMap(id => AGENT_IDS.map(agent => `${agent}/hub/${id}`)), ...marks.filter(mark => !shared.has(mark))]
  const args = [workspace, person, ids, grants.map(row => row.run_id), [...accounts, ...sources].map(row => row.id), keys]
  const { rows } = await tx.query<Placement>(`select session_id, claimed_by, machine_id, bound->>'only' as only from runs_runs r where ${affected}`, args)
  return { args, computers: [...owned.map(row => row.id), ...rows.flatMap(targets)], sessions: new Set(rows.map(row => row.session_id)) }
}

async function checkUnrelated(tx: Tx, workspace: AccountId, affectedIds: readonly string[]) {
  const snapshot = async () => {
    const { rows } = await tx.query<{ state: string | null }>(
      `select md5(string_agg(md5(to_jsonb(r)::text), '' order by r.id)) as state
       from runs_runs r where r.account_id = $1 and not (r.id = any($2::text[]))`,
      [workspace, affectedIds],
    )
    return rows[0]!.state
  }
  const before = await snapshot()
  return async () => {
    if (await snapshot() !== before) throw new Error('Leaving changed unrelated runs in the workspace.')
  }
}

export function departure<Row extends Omit<Placement, 'only'> & { id: string; bound: { only: string | null } | null }>(
  machines: Machines,
  lockPlaces: (tx: Tx, ids: string[]) => Promise<void>,
  lockSessions: (tx: Tx, workspace: AccountId, sessions: string[]) => Promise<void>,
  columns: string,
  end: (tx: Tx, row: Row, person: AccountId) => Promise<void>,
  notify: (tx: Tx, workspace: AccountId, person: AccountId) => Promise<void>,
) {
  const pending = new WeakMap<Tx, ReadonlySet<string>>()
  return {
    async beforeMembers(tx: Tx, workspace: AccountId, person: AccountId) {
      await machines.pair(tx, [workspace])
      const { computers } = await scope(tx, machines, workspace, person)
      pending.set(tx, await machines.lock(tx, computers))
    },
    async beforeLeaving(tx: Tx, workspace: AccountId, person: AccountId, rehearse = false) {
      const held = pending.get(tx)
      pending.delete(tx)
      const { args, computers, sessions } = await scope(tx, machines, workspace, person)
      if (!held || computers.some(id => !held.has(id))) throw changed()
      await lockPlaces(tx, [...held])
      await lockSessions(tx, workspace, [...sessions])
      const { rows } = await tx.query<Row>(`select ${columns} from runs_runs r where ${affected} order by n for update`, args)
      for (const row of rows) {
        if (!sessions.has(row.session_id) || targets({ ...row, only: row.bound?.only ?? null }).some(id => !held.has(id))) throw changed()
      }
      await machines.lockLinks(tx, workspace, person)
      const check = rehearse ? await checkUnrelated(tx, workspace, rows.map(row => row.id)) : undefined
      for (const row of rows) await end(tx, row, person)
      await machines.removeOwn(tx, workspace, person)
      await notify(tx, workspace, person)
      return check
    },
  }
}
