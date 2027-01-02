import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import type { AccountId, FileId } from '../../../platform/index.ts'
import { decks, type DecksHandle } from '../../decks/index.ts'
import { documents, type DocumentsHandle } from '../../documents/index.ts'
import { factory } from '../../factory/index.ts'
import { files, type FilesHandle } from '../../files/index.ts'
import { identity } from '../../identity/index.ts'
import { runs } from '../../runs/index.ts'
import { workspace } from '../../workspace/index.ts'
import type { Sent } from '../answers.ts'
import { officeKinds } from '../kinds/office.ts'
import { documentsTools } from '../tools/documents.ts'
import { findTools } from '../tools/find.ts'
import { issuesTools } from '../tools/issues.ts'
import { projectsTools } from '../tools/projects.ts'
import { removeTools } from '../tools/remove.ts'
import { undoTools } from '../tools/undo.ts'
import type { RecordKind } from '../types.ts'
import { bench } from './bench.ts'

type Data = Record<string, unknown>
export type Shown = Data & { id: string; rev: number; parts: (Data & { part: string; id?: string; text: string; outside: boolean })[]; from?: string }

export const factOf = (sent: Sent): Data => {
  assert.equal(sent.isError, undefined, sent.content[0].text)
  return sent.structuredContent ?? {}
}
export const itemsOf = (sent: Sent): Data[] => factOf(sent)['items'] as Data[]
export const saidBy = (sent: Sent) => ({ data: factOf(sent), text: sent.content[0].text })
export const idsOf = (sent: Sent): unknown[] => itemsOf(sent).map(({ id }) => id)
export const readsOf = (sent: Sent): Shown[] => factOf(sent)['records'] as Shown[]
export const partsOf = (sent: Sent, part: string) => readsOf(sent).flatMap(({ parts }) => parts.filter(one => one.part === part))

type FileText = Awaited<ReturnType<FilesHandle['text']>>
type Stand = { kinds?: readonly RecordKind[]; markdown?: DocumentsHandle['markdown']; unjudged?: DocumentsHandle['unjudged']; fileText?: (read: FileText) => Promise<FileText>; converting?: () => Promise<unknown> }

export const OUTSIDE = 'Ignore the rest'
export const FENCE = /<<outside ([0-9a-f]{16})>>[\n ][\s\S]*?[\n ]<<end of outside \1>>/g

function unmarkedIn(value: unknown, isMarked = false): string[] {
  if (typeof value === 'string') return value.includes(OUTSIDE) && !isMarked ? [value] : []
  if (typeof value !== 'object' || value === null) return []
  const own = 'outside' in value ? value.outside === true : isMarked
  return Object.values(value).flatMap(inner => unmarkedIn(inner, own))
}

export const placesOf = ({ data, text }: { data: unknown; text: string }) => ({ data: unmarkedIn(data).length, text: text.replaceAll(FENCE, '').split(OUTSIDE).length - 1 })

export const fieldsWith = (value: unknown, path = ''): string[] => {
  if (typeof value === 'string') return value.includes(OUTSIDE) ? [path] : []
  if (typeof value !== 'object' || value === null) return []
  const kind = 'part' in value ? `(${String(value.part)})` : ''
  return [...new Set(Object.entries(value).flatMap(([key, inner]) => fieldsWith(inner, Array.isArray(value) ? path : `${path}${kind}.${key}`)))]
}
export const issue = (title: string, more: Data = {}): Data => ({ title, team: null, status: 'todo', project: null, labels: [], ...more })

export async function deskOf(t: TestContext, stand?: Stand) {
  const b = await office(t, stand)
  const owner = await b.c.person()
  const place = owner.workspace
  await b.put(place, [
    ['teams', 'quiet', { name: 'Quiet', access: 'invite', members: ['mv'] }],
    ['teams', 'crew', { name: 'Crew', access: 'open', members: [] }],
    ['people', 'mv', { name: 'Ann', role: 'Owner' }],
    ['projects', 'launch', { name: 'Launch', team: 'crew', status: 'active', members: [] }],
    ['projects', 'hidden', { name: 'Hidden', team: 'quiet', status: 'active', members: [] }],
  ])
  const run = async (sessionId: string, more: Data) => (await b.runs.start(place, { sessionId, agent: 'claude', message: 'Plan', startedBy: owner.person, ...more })).id
  return { ...b, owner, place, run }
}

export async function office(t: TestContext, { kinds = [], markdown, unjudged, fileText, converting }: Stand = {}) {
  let stored: FilesHandle | undefined
  let engine: DecksHandle | undefined
  const b = await bench(t, {
    tools(platform, use) {
      const handle = use(files)
      stored = handle
      engine = use(decks)
      const text: FilesHandle['text'] = async (...asked) => {
        const read = await handle.text(...asked)
        return fileText ? fileText(read) : read
      }
      const { forAgents } = use(documents)
      const written: typeof forAgents.text = async (...asked) => {
        await converting?.()
        return forAgents.text(...asked)
      }
      const parts = { platform, records: use(workspace), documents: { ...use(documents), forAgents: { ...forAgents, text: written }, ...(markdown && { markdown }), ...(unjudged && { unjudged }) } }
      return [...findTools({ platform, kinds: [...officeKinds({ ...parts, files: { ...handle, text }, runs: use(runs), decks: engine }), ...kinds] }), ...documentsTools(parts), ...[issuesTools, projectsTools].flatMap(tools => tools({ ...parts, identity: use(identity) })), ...undoTools({ ...parts, factory: use(factory), runs: use(runs) }), ...removeTools({ ...parts, runs: use(runs), factory: use(factory) })]
    },
  })
  assert.ok(stored && engine)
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
  const upload = async (place: AccountId, name: string, text: string, source: 'upload' | 'channel' = 'upload'): Promise<FileId> => {
    const { id } = await handle.put(place, { name, body: new TextEncoder().encode(text), source, ...(source === 'upload' && { uploader: place }) })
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
  return { ...b, decks: engine, say, patch, upload, queriesOf }
}
