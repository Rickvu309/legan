import type { Db } from '../../../platform/index.ts'

export function historyFixture(db: Db, sql: string, params?: readonly unknown[]) {
  return db.tx(async tx => {
    await tx.query("set local legan.history_fixture = 'on'")
    return tx.query(sql, params)
  })
}
