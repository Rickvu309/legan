import { createHash } from 'node:crypto'
import type { Db, Tx } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'
import type { Run } from './log.ts'
import { joined } from './outcome.ts'
import { namedWith, namesNothing, requireRepository, type WriteScope } from './scope.ts'
import type { Facts, NamedPart, Outcome, WriteCall, WritePart } from './types.ts'

type Records = Outcome['records']

export type Told = { records: Records; mark(tx: Tx): Promise<void> }

type Path = Pick<WriteCall, 'actor' | 'signal' | 'key'> & {
  name: string
  isFactory: boolean
  db: Pick<Db, 'tx'>
  run: Pick<Run, 'finished' | 'part' | 'done'>
  begin(part: string): void
  scopeIn(tx: Tx): Promise<WriteScope>
  tell(tx: Tx, word: Told): Promise<void>
}

const digestOf = (...of: readonly (string | number)[]) => `mcp:${createHash('sha256').update(JSON.stringify(of)).digest('base64url')}`

export const partKey = (key: string, about: string): string => digestOf('legan.mcp.part', 1, key, about)

export function keysOf(connection: Grant['id'], requestId: string): Pick<WriteCall, 'key'> {
  return { key: digestOf('legan.mcp.key', 1, connection, requestId) }
}

export function writingWith({ actor, signal, key, name, isFactory, db, run, begin, scopeIn: open, tell }: Path): WriteCall {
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
  const actorWith = (toldOf: (tx: Tx, records: Records, facts: Facts) => Promise<void>): WritePart['actorFor'] => (before, facts = {}) => {
    if (isFactory && namesNothing(before)) throw new Error(`The tool ${name} started an action of the Factory without naming the records it is about.`)
    return {
      ...actor,
      async still(tx, about = {}) {
        if ([...holding].some(one => one !== tx)) throw new Error(`The tool ${name} ran an action of a module inside a transaction of its own, so the two could wait for each other. Give the action a part of its own: call.act with the actor of actorFor.`)
        await (await open(tx)).require(namedWith(before, about))
      },
      async mayBuild(tx, { repository }) {
        requireRepository({ ...(await open(tx)).grant, repositories: 'all' }, repository)
      },
      done: (tx, touched) => toldOf(tx, touched ?? [], facts),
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
    actorFor: actorWith((tx, records, facts) => done(tx, { records, facts })),
    async save(work) {
      useOnce()
      await db.tx(async tx => done(tx, await work(tx, await scopeIn(tx))))
    },
    async act(...given: readonly (NamedPart | NamedPart['write'])[]) {
      useOnce()
      const parts = given.map(part => (typeof part === 'function' ? { about: '', write: part } : part)).map(({ about, write }) => ({ write, key: partKey(key, about) }))
      if (new Set(parts.map(part => part.key)).size < parts.length) throw new Error(`Two parts of the tool ${name} have the same name. Name each part after the one change it makes.`)
      const finished = new Set(run.finished.map(({ part }) => part))
      const left = parts.filter(part => !finished.has(part.key))
      let records = run.finished.reduce<Records>((all, one) => joined(all, one.records), [])
      if (finished.size && !left.length) {
        await db.tx(async tx => {
          await scopeIn(tx)
          await tell(tx, { records: [], mark: now => run.done(now, { records, facts: {} }) })
        })
      }
      for (const [at, part] of left.entries()) {
        let isTold = false
        const actorFor = actorWith(async (tx, touched, facts) => {
          if (at < left.length - 1 && Object.keys(facts).length) throw new Error(`The tool ${name} gave facts with a part that is not its last one, and they would be lost.`)
          if (isTold) throw new Error(`One part of the tool ${name} made two changes. Give each change a part of its own.`)
          const all = joined(records, touched)
          await tell(tx, { records: touched, mark: now => (at === left.length - 1 ? run.done(now, { records: all, facts }) : run.part(now, part.key, touched)) })
          tx.afterCommit(() => {
            isTold = true
            records = all
          })
        })
        begin(part.key)
        await part.write({ actorFor, key: part.key, earlier: records })
        if (!isTold) throw new Error(`A part of the tool ${name} ended without a word to the log about what it changed.`)
      }
    },
  }
}
