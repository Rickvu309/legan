import type { AgentId, AiKind, HubAccount, HubAsk } from '../../../../shared/index.ts'
import { isAgent } from '../../platform/agents/agentList.ts'
import type { AccountId, Db, MachineId, Queryable, Tx } from '../../platform/index.ts'
import type { SignInNow } from './accounts.ts'
import { mayCost } from './hubCosts.ts'
import type { Hubs } from './hubs.ts'
import type { HubFollowers } from './parts.ts'

export const ASKED_OF = 'array(select a.agent from machines_hub_asks a where a.hub_id = j.hub_id and j.id <> all(a.already))'

export async function openAsks(q: Queryable, hub: MachineId): Promise<AgentId[]> {
  const { rows } = await q.query<{ agent: string }>('select agent from machines_hub_asks where hub_id = $1', [hub])
  return rows.flatMap(({ agent }) => (isAgent(agent) ? [agent] : []))
}

export async function shownAsks(q: Queryable, hub: MachineId, accounts: readonly HubAccount[], costs: HubFollowers['costs']): Promise<HubAsk[]> {
  const { rows } = await q.query<{ agent: string; work: AiKind[] }>(
    `select a.agent, a.work from machines_hub_asks a where a.hub_id = $1 and a.work <> '{}' and exists (select 1 from machines_hub_joins j where j.hub_id = a.hub_id and j.place = 'current' and j.id <> all(a.already)) order by a.agent`,
    [hub],
  )
  return rows.flatMap(({ agent, work }) => {
    const could = isAgent(agent) ? mayCost(accounts, agent, costs) : []
    return isAgent(agent) && could.length ? [{ agent, accounts: could.map(({ id, label }) => ({ account: id, label })), work }] : []
  })
}

export async function keepAsks(tx: Tx, { plan, hub, accountId, asks, now }: { plan: string; hub: MachineId; accountId: AccountId; asks: readonly { agent: AgentId; work: readonly AiKind[] }[]; now: Date }): Promise<boolean> {
  if (!asks.length) return false
  const { rowCount } = await tx.query(
    `insert into machines_hub_asks (hub_id, agent, account_id, since, work, already)
     select $1, one.agent, $2, $3, one.work, array(select j.id from machines_hub_joins j where j.hub_id = $1 and j.place = 'current'
       and not exists (select 1 from machines_hub_plan_computers e where e.plan_id = $4 and e.machine_id = j.caller_id and e.moved) order by 1)
     from jsonb_to_recordset($5) one (agent text, work text[]) on conflict do nothing`,
    [hub, accountId, now, plan, JSON.stringify(asks)],
  )
  return rowCount > 0
}

export async function movedAsks(tx: Tx, from: MachineId, to: MachineId): Promise<void> {
  await tx.query('update machines_hub_asks a set hub_id = $2 where hub_id = $1 and not exists (select 1 from machines_hub_asks own where own.hub_id = $2 and own.agent = a.agent)', [from, to])
}

export async function answerAsks(tx: Tx, hub: MachineId, agents: readonly AgentId[]): Promise<boolean> {
  if (!agents.length) return false
  const { rowCount } = await tx.query('delete from machines_hub_asks where hub_id = $1 and agent = any($2)', [hub, agents])
  return rowCount > 0
}

export const lacksOwn = (machines: readonly MachineId[], agent: AgentId, signIns: readonly Pick<SignInNow, 'machine' | 'agent' | 'refusal'>[]): boolean =>
  machines.some(id => !signIns.some(one => one.machine === id && one.agent === agent && one.refusal !== 'account_disconnected'))

export async function lookAgain(db: Db, hubs: Pick<Hubs, 'lock' | 'reconcile'>, { signIns, newWork }: { signIns(q: Queryable, owner: AccountId, machineId: null): Promise<SignInNow[]>; newWork: HubFollowers['newWork'] }): Promise<void> {
  const { rows } = await db.query<{ account_id: AccountId; hub_id: MachineId; agent: string; work: AiKind[]; moved: MachineId[] }>(
    `select account_id, hub_id, agent, work, array(select j.caller_id from machines_hub_joins j where j.hub_id = a.hub_id and j.place = 'current' and j.id <> all(a.already)) as moved from machines_hub_asks a order by hub_id, agent`,
  )
  for (const { account_id, hub_id, agent, work, moved } of rows) {
    if (!isAgent(agent)) continue
    const now = lacksOwn(moved, agent, await signIns(db, account_id, null)) ? await newWork(account_id, agent) : []
    if (now.join() === work.join()) continue
    await db.tx(async tx => {
      await hubs.lock(tx, [hub_id])
      const { rowCount } = await tx.query('update machines_hub_asks set work = $4 where hub_id = $1 and agent = $2 and work = $3', [hub_id, agent, work, now])
      if (rowCount) await hubs.reconcile(tx, hub_id)
    })
  }
}
