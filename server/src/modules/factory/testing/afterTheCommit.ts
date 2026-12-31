import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Platform } from '../../../platform/index.ts'

const inAct = new AsyncLocalStorage<{ isDown: boolean }>()

export async function afterTheCommit({ platform: { db } }: { platform: Pick<Platform, 'db'> }, work: () => Promise<unknown>, atTheEnd = () => {}): Promise<void> {
  const { tx } = db
  db.tx = async run => {
    const act = inAct.getStore()
    if (!act) return tx.call(db, run) as never
    if (act.isDown) throw new Error('down')
    const answer = await tx.call(db, async held => {
      const made = await run(held)
      inAct.exit(atTheEnd)
      return made
    })
    act.isDown = true
    return answer as never
  }
  const act = { isDown: false }
  try {
    await inAct.run(act, work)
  } finally {
    db.tx = tx
  }
  assert.ok(act.isDown)
}
