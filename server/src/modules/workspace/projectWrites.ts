import { isDeepStrictEqual } from 'node:util'
import type { AccountId, Tx } from '../../platform/index.ts'
import type { Rule } from './documentWrites.ts'
import type { Mutation, Reader } from './index.ts'
import { recordTooLarge } from './limits.ts'
import { projectFiles } from './policy.ts'
import type { gateIn } from './visible.ts'

type Data = Readonly<Record<string, unknown>>
type Gate = Awaited<ReturnType<typeof gateIn>>
type Pending = Parameters<Rule>[1]['pending']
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

const plain = (files: unknown) => (Array.isArray(files) ? files.map((item: unknown) => (isData(item) ? Object.fromEntries(Object.entries(item).filter(([, value]) => value !== null && value !== undefined)) : item)) : files)
const same = (a: unknown, b: unknown) => isDeepStrictEqual(plain(a) ?? null, plain(b) ?? null)
const omitFiles = ({ files: _files, ...rest }: Data): Data => rest

export function projectFilesIn(tx: Tx, reader: Reader, gate: () => Promise<Gate>) {
  const shownTo = (id: string, stored: Data, rev: number) => async (files: unknown): Promise<unknown> => {
    if (!Array.isArray(files)) return files
    const [shown] = await (await gate())?.filter([{ collection: 'projects', id, data: { ...stored, files }, rev, deleted: false }]) ?? []
    return (shown?.record.data ?? projectFiles({ files }, NONE))['files']
  }
  const lastTexts = async (id: string, back: readonly Data[], pending: Pending): Promise<Data[]> => {
    const asked = new Set(back.map(fileOf))
    const recent = new Map(pending.flatMap(({ data }) => itemsOf(data).filter(hasText).filter(item => asked.has(fileOf(item))).map(item => [fileOf(item), item])))
    const older = back.filter(item => !recent.has(fileOf(item)))
    return [...recent.values(), ...(older.length ? await readLastTexts(tx, reader.workspace, id, older) : [])]
  }
  return {
    async seen(id: string, stored: Data, rev: number): Promise<Data> {
      return 'files' in stored ? { ...stored, files: await shownTo(id, stored, rev)(stored['files']) } : stored
    },
    async kept(m: Mutation, data: Data, stored: Data, row: { data: Data | null; rev: number }, pending: Pending): Promise<{ m: Mutation } | { conflict: true }> {
      const { from, fromLong } = m
      const shown = shownTo(m.id, stored, row.rev)
      const isLong = isData(fromLong) && 'files' in fromLong
      const hasStart = !!row.data && (isLong || (isData(from) && 'files' in from))
      const sent = await shown(data['files'])
      const isPlain = same(data['files'], sent)
      const start = hasStart && !isLong ? await shown(from?.['files']) : undefined
      const isUnchanged = hasStart && !isLong && isPlain && same(sent, start)
      if (hasStart && (m.op === 'put' || 'files' in data) && !isUnchanged) {
        const now = await shown(stored['files'])
        if ((isLong || !same(start, now)) && !(isPlain && same(sent, now))) return { conflict: true }
      }
      const change = { ...m, data, ...(isData(from) && { from: omitFiles(from) }), ...(isData(fromLong) && { fromLong: omitFiles(fromLong) }) } as Mutation
      if (!('files' in data)) return { m: change }
      if (isUnchanged) return { m: { ...change, data: { ...data, files: stored['files'] } } as Mutation }
      const kept = withHeld(data, heldBack(stored, projectFiles(stored, NONE)))
      const back = m.baseRev === undefined || m.baseRev === row.rev ? comingBack(kept, stored) : []
      const texts = back.length ? { files: await lastTexts(m.id, back, pending) } : null
      const whole = texts && withHeld(kept, heldBack(texts, projectFiles(texts, NONE)))
      const fits = whole && !recordTooLarge(m.op === 'patch' ? { ...stored, ...whole } : whole, row.data)
      return { m: { ...change, data: fits ? whole : kept } as Mutation }
    },
  }
}
