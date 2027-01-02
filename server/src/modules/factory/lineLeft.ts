import type { AccountId, Tx } from '../../platform/index.ts'
import type { Actor } from './actor.ts'

export async function keepLeft(tx: Tx, { workspace, person, agent }: Actor, press: string, order: string, at: Date): Promise<void> {
  if (agent) return
  await tx.query('insert into factory_line_left (account_id, press, work_order, left_by, at) values ($1, $2, $3, $4, $5) on conflict do nothing', [workspace, press, order, person, at])
}

export async function leftBy(tx: Tx, accountId: AccountId, presses: readonly string[]): Promise<(press: string, order: string) => AccountId | null> {
  const { rows } = presses.length ? await tx.query<{ press: string; order: string; by: AccountId }>('select press, work_order as "order", left_by as by from factory_line_left where account_id = $1 and press = any($2)', [accountId, presses]) : { rows: [] }
  return (press, order) => rows.find(one => one.press === press && one.order === order)?.by ?? null
}
