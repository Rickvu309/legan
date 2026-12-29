import type { AccountId, Tx } from '../../platform/index.ts'
import type { Rule } from './documentWrites.ts'
import type { Mutation, Reader } from './index.ts'
import { recordTooLarge } from './limits.ts'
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

const fieldsWithout = (item: Data) => Object.keys(itemsOf(projectFiles({ files: [item] }, NONE))[0] ?? {}).length
const hasText = (item: unknown): item is Data => {
  if (!isData(item)) return false
  const told = Object.fromEntries(Object.entries(item).filter(([, value]) => value !== null && value !== undefined))
  return fieldsWithout(told) < Object.keys(told).length
}

function comingBack(data: Data, stored: Data): Data[] {
  const listed = new Set(itemsOf(stored).filter(isData).map(fileOf))
  return itemsOf(data).filter((item): item is Data => isData(item) && item['id'] !== undefined && !hasText(item) && !listed.has(fileOf(item)))
}

async function readLastTexts(tx: Tx, workspace: AccountId, project: string, files: readonly Data[]): Promise<Data[]> {
  const { rows } = await tx.query<{ item: Data }>(
    `with own as materialized (
       select seq, data -> 'files' as files from workspace_changes
       where account_id = $1 and collection = 'projects' and id = $2 and jsonb_typeof(data -> 'files') = 'array'
     )
     select distinct on (asked.id, asked.file) one.item
     from own cross join lateral jsonb_array_elements(own.files) as one(item)
     join unnest($3::jsonb[], $4::jsonb[]) as asked(id, file) on one.item -> 'id' = asked.id and coalesce(one.item -> 'fileId', 'null') = asked.file
     where coalesce(one.item -> 'text', 'null') <> 'null' or coalesce(one.item -> 'excerpt', 'null') <> 'null'
     order by asked.id, asked.file, own.seq desc`,
    [workspace, project, files.map(item => JSON.stringify(item['id'])), files.map(item => JSON.stringify(item['fileId'] ?? null))],
  )
  return rows.map(row => row.item)
}

export function projectWritesIn(tx: Tx, reader: Reader, membership: Membership): Rule {
  const shownOf = async (id: string, data: Data, rev: number) => {
    const gate = await gateIn(tx, reader, async () => membership)
    return (await gate?.filter([{ collection: 'projects', id, data, rev, deleted: false }]))?.[0]?.record.data
  }
  const lastTexts = async (id: string, back: readonly Data[], pending: Parameters<Rule>[1]['pending']): Promise<Data[]> => {
    const asked = new Set(back.map(fileOf))
    const recent = new Map(pending.flatMap(({ data }) => itemsOf(data).filter(hasText).filter(item => asked.has(fileOf(item))).map(item => [fileOf(item), item])))
    const older = back.filter(item => !recent.has(fileOf(item)))
    return [...recent.values(), ...(older.length ? await readLastTexts(tx, reader.workspace, id, older) : [])]
  }
  return async (m, { row, last, pending }) => {
    const stored = row?.deleted ? await last() : row?.data
    if (!row || !stored || !isData(m.data)) return { m }
    const { from } = m
    const kept = withHeld(m.data, heldBack(stored, projectFiles(stored, NONE)))
    const back = comingBack(kept, stored)
    const texts = back.length ? { files: await lastTexts(m.id, back, pending) } : null
    const whole = texts && withHeld(kept, heldBack(texts, projectFiles(texts, NONE)))
    const fits = whole && !recordTooLarge(m.op === 'patch' ? { ...stored, ...whole } : whole, row.data)
    return { m: {
      ...m,
      data: fits ? whole : kept,
      ...(isData(from) && { from: withHeld(from, heldBack(stored, await shownOf(m.id, stored, row.rev))) }),
    } as Mutation }
  }
}
