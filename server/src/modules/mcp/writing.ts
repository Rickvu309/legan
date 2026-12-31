import { createHash } from 'node:crypto'
import type { Db, Tx } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'
import type { Run } from './log.ts'
import { joined } from './outcome.ts'
import type { WriteScope } from './scope.ts'
import type { Outcome, Saved, WriteCall } from './types.ts'

type Records = Outcome['records']

export function keysOf(connection: Grant['id'], requestId: string): Pick<WriteCall, 'key' | 'part'> {
  const key = `mcp:${createHash('sha256').update(JSON.stringify(['legan.mcp.key', 1, connection, requestId])).digest('base64url')}`
  return { key, part: n => `${key}.${n}` }
}

export function writingWith({ db, run, scopeIn, ...call }: Pick<WriteCall, 'actor' | 'signal' | 'key' | 'part'> & { db: Pick<Db, 'tx'>; run: Run; scopeIn(tx: Tx): Promise<WriteScope> }): WriteCall {
  let isUsed = false
  const useOnce = () => {
    if (isUsed) throw new Error('A write tool saved twice in one call. Give each change a part of its own in one act.')
    isUsed = true
  }
  return {
    ...call,
    async save(work) {
      useOnce()
      await db.tx(async tx => {
        const outcome = await work(tx, await scopeIn(tx))
        await run.done(tx, outcome)
      })
      return {} as Saved
    },
    async act(...parts) {
      useOnce()
      let records: Records = []
      for (const [at, part] of parts.entries()) {
        let isMarked = false
        const marking = new WeakSet<Tx>()
        await part({
          ...call.actor,
          still: async tx => void (await scopeIn(tx)),
          async done(tx, touched) {
            if (isMarked || marking.has(tx)) throw new Error('One part of a write was marked twice. Give each change a part of its own.')
            marking.add(tx)
            const all = joined(records, touched ?? [])
            if (at === parts.length - 1) await run.done(tx, { records: all, facts: {} })
            else await run.part(tx, at + 1, touched ?? [])
            tx.afterCommit(() => {
              isMarked = true
              records = all
            })
          },
        }, call.part(at + 1))
        if (!isMarked) throw new Error('A part of a write ended without telling which records it changed.')
      }
      return {} as Saved
    },
  }
}
