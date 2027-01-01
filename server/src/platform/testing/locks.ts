import type { Db } from '../db.ts'

export type LockKind = { kind: string; sql: RegExp; each?: boolean; rows?: string }
type Lock = { kind: string; key: string }
export type LocksTaken = { locks: Lock[]; sorted: Lock[]; kinds: string[] }[]

const idsOf = (rows: readonly object[]): string[] => rows.flatMap(row => ('id' in row && typeof row.id === 'string' ? [row.id] : []))

export function recordLocks(db: Db, order: readonly LockKind[]): () => LocksTaken {
  const real = db.tx
  const all: Lock[][] = []
  const tables = order.flatMap(({ rows }) => rows ?? [])
  db.tx = fn => real.call(db, async tx => {
    const locks: Lock[] = []
    let held = new Set<string>()
    const marks: { name: string; locks: number; held: Set<string> }[] = []
    all.push(locks)
    const query = async (sql: string, params: readonly unknown[] = []) => {
      const [, back, name] = /^\s*(rollback to |release )?savepoint (\w+)/.exec(sql) ?? []
      if (name) {
        const result = await tx.query(sql, params)
        const at = marks.findLastIndex(mark => mark.name === name)
        const mark = marks[at]
        if (!back || !mark) marks.push({ name, locks: locks.length, held: new Set(held) })
        else if (back.startsWith('release')) marks.splice(at)
        else {
          marks.splice(at + 1)
          locks.splice(mark.locks)
          held = new Set(mark.held)
        }
        return result
      }
      const [, changed = '', alias = changed] = /^\s*(?:update|insert into) (\w+)(?: (?!set\b)(\w+))?/.exec(sql) ?? []
      const result = await tx.query(tables.includes(changed) && !/returning/.test(sql) ? `${sql} returning ${alias}.id` : sql, params)
      const found = /skip locked/.test(sql) ? undefined : order.find(one => one.sql.test(sql))
      const named = idsOf(result.rows)
      const ids = named.length > 0 || !result.rowCount || !found?.rows ? named : [String(params[0])]
      const isHeld = ids.length > 0 ? ids.every(id => held.has(id)) : !result.rowCount || held.has(String(params[0]))
      const key = JSON.stringify(params)
      if (found && (found.rows ? !isHeld : !locks.some(lock => lock.kind === found.kind && (lock.key === key || !found.each)))) locks.push({ kind: found.kind, key })
      if (tables.some(table => sql.includes(table)) && /for (no key )?(share|update)|^\s*(insert|update)/.test(sql)) for (const id of ids) held.add(id)
      return result
    }
    return fn({ ...tx, query: query as typeof tx.query })
  }) as never
  return () => {
    db.tx = real
    return all.map(locks => ({ locks, sorted: inOrder(locks, order), kinds: [...new Set(locks.map(lock => lock.kind))] }))
  }
}

const inOrder = (locks: readonly Lock[], order: readonly LockKind[]): Lock[] => {
  const place = ({ kind }: Lock) => order.findIndex(one => one.kind === kind)
  return locks.toSorted((a, b) => place(a) - place(b) || (a.kind === b.kind && order[place(a)]?.each ? (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) : 0))
}
