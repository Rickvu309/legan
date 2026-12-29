import type { Tx } from '../../platform/index.ts'
import type { Rule } from './documentWrites.ts'
import type { Mutation, Reader } from './index.ts'
import { projectFiles } from './policy.ts'
import { gateIn } from './visible.ts'

type Data = Readonly<Record<string, unknown>>
type Membership = NonNullable<Awaited<ReturnType<Parameters<typeof gateIn>[2]>>>
type Held = ReadonlyMap<string, Data>

const NONE: ReadonlySet<string> = new Set()

const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value)
const itemsOf = (data: unknown): readonly unknown[] => (isData(data) && Array.isArray(data['files']) ? data['files'] : [])
const fileOf = (item: Data) => JSON.stringify([item['id'], item['fileId'] ?? null])

function heldBack(stored: Data, shown: unknown): Held {
  const seen = itemsOf(shown)
  return new Map(itemsOf(stored).flatMap((item, at) => {
    const known = seen[at]
    return isData(item) ? [[fileOf(item), Object.fromEntries(Object.entries(item).filter(([field]) => !(isData(known) && field in known)))]] : []
  }))
}

function withHeld(data: Data, held: Held): Data {
  if (!Array.isArray(data['files'])) return data
  const files = itemsOf(data).map(item => {
    if (!isData(item)) return item
    return { ...item, ...Object.fromEntries(Object.entries(held.get(fileOf(item)) ?? {}).filter(([field]) => (item[field] ?? null) === null)) }
  })
  return { ...data, files }
}

export function projectWritesIn(tx: Tx, reader: Reader, membership: Membership): Rule {
  const shownOf = async (id: string, data: Data, rev: number) => {
    const gate = await gateIn(tx, reader, async () => membership)
    return (await gate?.filter([{ collection: 'projects', id, data, rev, deleted: false }]))?.[0]?.record.data
  }
  return async (m, { row, last }) => {
    const stored = row?.deleted ? await last() : row?.data
    if (!row || !stored || !isData(m.data)) return { m }
    const { from } = m
    return { m: {
      ...m,
      data: withHeld(m.data, heldBack(stored, projectFiles(stored, NONE))),
      ...(isData(from) && { from: withHeld(from, heldBack(stored, await shownOf(m.id, stored, row.rev))) }),
    } as Mutation }
  }
}
