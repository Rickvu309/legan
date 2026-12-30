import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import type { AccountId, FileId } from '../../../platform/index.ts'
import { decks } from '../../decks/index.ts'
import { documents, type DocumentsHandle } from '../../documents/index.ts'
import { files, type FilesHandle } from '../../files/index.ts'
import { workspace } from '../../workspace/index.ts'
import type { Sent } from '../answers.ts'
import { officeKinds } from '../kinds/office.ts'
import { findTools } from '../tools/find.ts'
import type { RecordKind } from '../types.ts'
import { bench } from './bench.ts'

type Data = Record<string, unknown>
export type Shown = Data & { id: string; rev: number; parts: (Data & { part: string; id?: string; text: string; outside: boolean })[]; from?: string }

export const factOf = (sent: Sent): Data => {
  assert.equal(sent.isError, undefined, sent.content[0].text)
  return sent.structuredContent ?? {}
}
export const itemsOf = (sent: Sent): Data[] => factOf(sent)['items'] as Data[]
export const idsOf = (sent: Sent): unknown[] => itemsOf(sent).map(({ id }) => id)
export const readsOf = (sent: Sent): Shown[] => factOf(sent)['records'] as Shown[]
export const partsOf = (sent: Sent, part: string) => readsOf(sent).flatMap(({ parts }) => parts.filter(one => one.part === part))

type Stand = { kinds?: readonly RecordKind[]; markdown?: DocumentsHandle['markdown']; whileReading?: () => Promise<unknown> }

export async function office(t: TestContext, { kinds = [], markdown, whileReading }: Stand = {}) {
  let stored: FilesHandle | undefined
  const b = await bench(t, {
    modules: [decks, documents],
    tools(platform, use) {
      const handle = use(files)
      stored = handle
      const text: FilesHandle['text'] = async (...asked) => {
        const read = await handle.text(...asked)
        await whileReading?.()
        return read
      }
      return findTools({ kinds: [...officeKinds({ platform, records: use(workspace), files: { ...handle, text }, documents: { ...use(documents), ...(markdown && { markdown }) }, decks: use(decks) }), ...kinds] })
    },
  })
  assert.ok(stored)
  const handle = stored
  let n = 0
  type Said = { issue: string; who: string | null; text: string } & Data
  const say = async (place: AccountId, id: string, said: Said) => {
    n += 1
    const entry = { kind: 'comment' as const, at: new Date(Date.UTC(2026, 11, 1) + n * 1_000).toISOString(), attach: [], ...said }
    if (said.who === 'mv') return b.put(place, [['activity', id, entry]])
    const { status } = await b.records.addActivity(place, 'server:test', { mutationId: `test:say-${n}`, id, entry })
    assert.equal(status, 'applied')
  }
  const patch = async (place: AccountId, collection: string, id: string, data: Data) => {
    const [result] = await b.records.mutate<string>(place, 'browser', [{ mutationId: `patch-${++n}`, op: 'patch', collection, id, data }])
    assert.equal(result?.status, 'applied')
  }
  const upload = async (place: AccountId, name: string, text: string): Promise<FileId> => {
    const { id } = await handle.put(place, { name, body: new TextEncoder().encode(text), source: 'upload', uploader: place })
    return id
  }
  const { db } = b.c.platform
  const { query, tx } = { query: db.query.bind(db), tx: db.tx.bind(db) }
  const queriesOf = async (work: () => Promise<unknown>): Promise<number> => {
    let count = 0
    const rounds: number[] = []
    const counted = (ask: typeof db.query): typeof db.query => (...given) => {
      count += 1
      return ask(...given)
    }
    db.query = counted(query)
    db.tx = (run, ...rest) => tx(inside => {
      inside.query = counted(inside.query.bind(inside))
      return run(inside)
    }, ...rest)
    try {
      for (let round = 0; round < 4; round++) {
        count = 0
        await work()
        rounds.push(count)
      }
    } finally {
      Object.assign(db, { query, tx })
    }
    return Math.min(...rounds)
  }
  return { ...b, say, patch, upload, queriesOf }
}
