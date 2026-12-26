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
    const held = new Set<string>()
    all.push(locks)
    const query = async (sql: string, params: readonly unknown[] = []) => {
      const writes = tables.some(table => sql.trimStart().startsWith(`update ${table}`))
      const result = await tx.query(writes && !/returning/.test(sql) ? `${sql} returning id` : sql, params)
      const found = /skip locked/.test(sql) ? undefined : order.find(one => one.sql.test(sql))
      const ids = idsOf(result.rows)
      const isHeld = ids.length > 0 ? ids.every(id => held.has(id)) : result.rowCount === 0 || held.has(String(params[0]))
      const key = JSON.stringify(params)
      if (found && (found.rows ? !isHeld : !locks.some(lock => lock.kind === found.kind && (lock.key === key || !found.each)))) locks.push({ kind: found.kind, key })
      if (tables.some(table => sql.includes(table)) && /for update|^\s*(insert|update)/.test(sql)) for (const id of ids) held.add(id)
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
