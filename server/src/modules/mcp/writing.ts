import { createHash } from 'node:crypto'
import type { Db, Tx } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'
import type { Run } from './log.ts'
import type { WriteScope } from './scope.ts'
import type { Outcome, Saved, WriteCall } from './types.ts'

type Records = Outcome['records']

function joined(earlier: Records, later: Records): Records {
  const all = new Map(earlier.map(record => [`${record.kind} ${record.id}`, record]))
  for (const record of later) {
    const key = `${record.kind} ${record.id}`
    all.set(key, { ...record, before: (all.get(key) ?? record).before })
  }
  return [...all.values()]
}

export function keysOf(connection: Grant['id'], requestId: string): Pick<WriteCall, 'key' | 'part'> {
  const key = `mcp:${createHash('sha256').update(JSON.stringify(['legan.mcp.key', 1, connection, requestId])).digest('base64url')}`
  return { key, part: n => `${key}.${n}` }
}

export function writingWith({ db, run, scopeIn, ...call }: Pick<WriteCall, 'actor' | 'signal' | 'key' | 'part'> & { db: Pick<Db, 'tx'>; run: Run; scopeIn(tx: Tx): Promise<WriteScope> }): WriteCall {
  return {
    ...call,
    async save(work) {
      let made: Outcome | undefined
      await db.tx(async tx => {
        made = await work(tx, await scopeIn(tx))
      })
      await db.tx(tx => run.done(tx, made!))
      return {} as Saved
    },
    async act(...parts) {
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
            const outcome = { records: joined(records, touched ?? []), facts: {} }
            if (at === parts.length - 1) await run.done(tx, outcome)
            else run.check(outcome)
            tx.afterCommit(() => {
              isMarked = true
              records = outcome.records
            })
          },
        }, call.part(at + 1))
        if (!isMarked) throw new Error('A part of a write ended without telling which records it changed.')
      }
      return {} as Saved
    },
  }
}
