import { createHash } from 'node:crypto'
import type { Db, Tx } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'
import type { Run } from './log.ts'
import { joined } from './outcome.ts'
import { namedWith, namesNothing, type WriteScope } from './scope.ts'
import type { Outcome, WriteCall } from './types.ts'

type Records = Outcome['records']

export type Told = { records: Records; mark(tx: Tx): Promise<void> }

type Path = Pick<WriteCall, 'actor' | 'signal' | 'key'> & {
  name: string
  isFactory: boolean
  db: Pick<Db, 'tx'>
  run: Pick<Run, 'part' | 'done'>
  scopeIn(tx: Tx): Promise<WriteScope>
  tell(tx: Tx, word: Told): Promise<void>
}

export function keysOf(connection: Grant['id'], requestId: string): Pick<WriteCall, 'key'> {
  return { key: `mcp:${createHash('sha256').update(JSON.stringify(['legan.mcp.key', 1, connection, requestId])).digest('base64url')}` }
}

export function writingWith({ actor, signal, key, name, isFactory, db, run, scopeIn: open, tell }: Path): WriteCall {
  const holding = new Set<Tx>()
  const hold = (tx: Tx) => {
    if (holding.has(tx)) return
    holding.add(tx)
    tx.afterCommit(() => void holding.delete(tx))
  }
  const scopeIn: WriteCall['scopeIn'] = async tx => {
    if (isFactory) hold(tx)
    const scope = await open(tx)
    return {
      ...scope,
      async change(before, write) {
        hold(tx)
        return scope.change(before, write)
      },
    }
  }
  const done: WriteCall['done'] = (tx, outcome) => tell(tx, { records: outcome.records, mark: now => run.done(now, outcome) })
  const actorWith = (toldOf: (tx: Tx, records: Records) => Promise<void>): WriteCall['actorFor'] => before => {
    if (isFactory && namesNothing(before)) throw new Error(`The tool ${name} started an action of the Factory without naming the records it is about.`)
    return {
      ...actor,
      async still(tx, about = {}) {
        if ([...holding].some(one => one !== tx)) throw new Error(`The tool ${name} ran an action of a module inside a transaction of its own, so the two could wait for each other. Give the action a part of its own: call.act with the actor of actorFor.`)
        await (await open(tx)).require(namedWith(before, about))
      },
      done: (tx, touched) => toldOf(tx, touched ?? []),
    }
  }

  let isUsed = false
  const useOnce = () => {
    if (isUsed) throw new Error(`The tool ${name} saved twice in one call. Give each change a part of its own in one act.`)
    isUsed = true
  }

  return {
    actor,
    signal,
    key,
    scopeIn,
    done,
    actorFor: actorWith((tx, records) => done(tx, { records, facts: {} })),
    async save(work) {
      useOnce()
      await db.tx(async tx => done(tx, await work(tx, await scopeIn(tx))))
    },
    async act(...parts) {
      useOnce()
      let records: Records = []
      for (const [at, part] of parts.entries()) {
        let isTold = false
        const actorFor = actorWith(async (tx, touched) => {
          if (isTold) throw new Error(`One part of the tool ${name} made two changes. Give each change a part of its own.`)
          const all = joined(records, touched)
          await tell(tx, { records: touched, mark: now => (at === parts.length - 1 ? run.done(now, { records: all, facts: {} }) : run.part(now, at + 1, touched)) })
          tx.afterCommit(() => {
            isTold = true
            records = all
          })
        })
        await part({ actorFor, key: `${key}.${at + 1}` })
        if (!isTold) throw new Error(`A part of the tool ${name} ended without a word to the log about what it changed.`)
      }
    },
  }
}
