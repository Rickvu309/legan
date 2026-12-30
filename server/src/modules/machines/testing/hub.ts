import type { AgentId } from '../../../../../shared/index.ts'
import { newId, type AccountId, type MachineId, type Queryable } from '../../../platform/index.ts'

export async function joinedHub(db: Queryable, { account, hub, caller, kinds }: { account: AccountId; hub: MachineId; caller: MachineId; kinds: readonly ('key' | 'local')[] }): Promise<void> {
  const report = { address: '100.64.0.9:47820', version: '9.9.9', accounts: kinds.map((kind, i) => ({ id: `a${i}`, label: kind, kind, form: 'anthropic', on: true })), callers: [] }
  await db.query("insert into machines_hubs (machine_id, account_id, answering, report, let_in) values ($1, $2, true, $3, '{}')", [hub, account, JSON.stringify(report)])
  await db.query("insert into machines_hub_joins (id, account_id, caller_id, hub_id, state, hash, address) values ($1, $2, $3, $4, 'joined', $5, '100.64.0.7')", [newId('join'), account, caller, hub, 'a'.repeat(64)])
}

export async function signInAt(db: Queryable, machine: string, agent: AgentId): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>('select id from machines_accounts where machine_id = $1 and agent = $2', [machine, agent])
  return rows[0]?.id ?? null
}
