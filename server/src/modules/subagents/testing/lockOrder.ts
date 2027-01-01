import type { Bench } from './bench.ts'

const nameOf = (sql: string, values: unknown[] | undefined): string =>
  sql.includes("'workspace:'") ? 'workspace' : sql.includes("'subagents:' ||") ? 'main chat' : String(values?.[1]).startsWith('ask-') ? 'talk' : 'other'

export function lockOrder({ platform: { db }, files }: Pick<Bench, 'platform' | 'files'>): { sent(): string[] } {
  const { tx } = db
  const order: string[][] = []
  const orderOf = new WeakMap<object, string[]>()
  db.tx = ((work, ...more) => tx.call(db, async held => {
    const its: string[] = []
    order.push(its)
    orderOf.set(held, its)
    const query = held.query.bind(held)
    held.query = ((sql: string, values?: unknown[], ...rest: unknown[]) => {
      if (sql.includes('pg_advisory_xact_lock')) its.push(nameOf(sql, values))
      return (query as (...all: unknown[]) => unknown)(sql, values, ...rest)
    }) as typeof held.query
    try {
      return await work(held)
    } finally {
      held.query = query
    }
  }, ...more)) as typeof tx
  const { origins } = files
  files.origins = async (...asked) => {
    const found = await origins(...asked)
    if (asked[2]?.tx) orderOf.get(asked[2].tx)?.push('file')
    return found
  }
  return { sent: () => [...new Set(order.find(its => its.includes('talk') && its.includes('file')))].filter(one => one !== 'other') }
}
