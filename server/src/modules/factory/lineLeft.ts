import type { AccountId, Tx } from '../../platform/index.ts'
import type { LineReason } from '../../../../shared/index.ts'
import type { Actor } from './actor.ts'

type Left = { by: AccountId | null; why: LineReason | null }

const keep = async (tx: Tx, accountId: AccountId, press: string, order: string, at: Date, { by, why }: Left): Promise<void> =>
  void await tx.query('insert into factory_line_left (account_id, press, work_order, left_by, why, at) values ($1, $2, $3, $4, $5, $6) on conflict do nothing', [accountId, press, order, by, why && JSON.stringify(why), at])

export async function keepLeft(tx: Tx, { workspace, person, agent }: Actor, press: string, order: string, at: Date): Promise<void> {
  if (!agent) await keep(tx, workspace, press, order, at, { by: person, why: null })
}

export const keepWhy = (tx: Tx, accountId: AccountId, press: string, order: string, at: Date, why: LineReason): Promise<void> => keep(tx, accountId, press, order, at, { by: null, why })

export async function howLeft(tx: Tx, accountId: AccountId, presses: readonly string[]): Promise<(press: string, order: string) => Left> {
  const { rows } = presses.length ? await tx.query<Left & { press: string; order: string }>('select press, work_order as "order", left_by as by, why from factory_line_left where account_id = $1 and press = any($2)', [accountId, presses]) : { rows: [] }
  return (press, order) => rows.find(one => one.press === press && one.order === order) ?? { by: null, why: null }
}
