import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { AgentSignature } from '../../../../shared/index.ts'
import { ToolRefused, whole, type Clock, type Tx } from '../../platform/index.ts'
import { shortened } from '../../platform/whole.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'
import type { Dropped } from './markdown.ts'
import { blocksIn, markdownOf } from './markdownText.ts'
import { parseDocumentBody, type Block, type DocumentBody } from './model.ts'
import { DOCUMENTS_COLLECTION, notFound, notWritten, type DocState, type Store } from './store.ts'
import { withUnseen } from './unseen.ts'
import { documentScope } from './visibility.ts'

const MOST_BYTES = 200_000
const QUOTED = 80
const EMPTY: DocumentBody = [{ id: 'md1', type: 'p', text: '' }]

type LinkBlock = Extract<Block, { type: 'issue' | 'doc' }>
type Seen = { doc: DocState; body: DocumentBody; shown: DocumentBody }
type Asked = { title?: string | undefined; text?: string | undefined; edits?: readonly { find: string; replace: string }[] | undefined }
type TextAsked = Pick<Asked, 'text' | 'edits'> & { as: 'page' | 'record' }
type TextRead = { body: DocumentBody; links: { issues: string[]; documents: string[] }; dropped: readonly Dropped[] }
type Draft = TextRead & { title: string | undefined; wasOutside: boolean }
type Place = { project: string | null; issue: string | null; team: string | null }
type Saved = { change: 'created' | 'changed' | 'unchanged'; before: number | null; after: number; version: number | null }

export type AgentDocuments = {
  undo(tx: Tx, reader: Reader, id: string, change: Record<string, unknown>): Promise<number>
  open(tx: Tx, reader: Reader, id: string, revision: number, keepOpen: (links: readonly { type: 'issue' | 'doc'; ref: string }[]) => Promise<readonly object[]>): Promise<Seen>
  text(reader: Reader, seen: Pick<Seen, 'body' | 'shown'> | null, asked: TextAsked): Promise<TextRead>
  draft(reader: Reader, seen: Seen | null, asked: Asked): Promise<Draft>
  hold(tx: Tx, reader: Reader, id: string): Promise<void>
  change(tx: Tx, reader: Reader, agent: AgentSignature, seen: Seen, draft: Draft): Promise<Saved>
  placeOf(tx: Tx, reader: Reader, on: { project: string } | { issue: string }): Promise<Place>
  create(tx: Tx, reader: Reader, agent: AgentSignature, id: string, place: Place, draft: Draft): Promise<Saved>
}

const isLink = (block: Block): block is LinkBlock => block.type === 'issue' || block.type === 'doc'
const quoted = (text: string) => `“${shortened(text.replace(/\s+/g, ' ').trim(), QUOTED)}”`
const nameIn = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)

const moved = (now: number, read: number) => new ToolRefused(`This document has changed: it is at revision ${now} now, and you read revision ${read}. Nothing was saved. Read it again, then make your change in the text it has now.`)

function fitting(text: string): string {
  const bytes = Buffer.byteLength(text)
  if (bytes > MOST_BYTES * 1000) throw new ToolRefused(`This text is ${Math.ceil(bytes / 1_000)} KB. An agent can save at most ${MOST_BYTES / 1_000} KB of Markdown in one text, so nothing was saved. Split it in two.`)
  return text
}

const edited = (text: string, edits: NonNullable<Asked['edits']>): string => edits.reduce((now, { find, replace }) => {
  const at = now.indexOf(find)
  if (at < 0) throw new ToolRefused(`${quoted(find)} is not in the text, so nothing was saved. Copy it exactly as it was read, with its Markdown.`)
  if (now.indexOf(find, at + 1) >= 0) throw new ToolRefused(`${quoted(find)} occurs more than once, so nothing was saved. Add more of the text around it.`)
  return now.slice(0, at) + replace + now.slice(at + find.length)
}, text)

async function textIn({ workspace }: Reader, seen: Pick<Seen, 'body' | 'shown'> | null, { text, edits, as }: TextAsked): Promise<TextRead> {
  const previous = seen?.shown ?? []
  if (!parseDocumentBody(previous).ok) throw new ToolRefused('There is something in this text that Legan can’t read, so an agent can’t change it. Ask a person to change it on the page.')
  const markdown = fitting(edits ? edited((await markdownOf(workspace, [previous])).join(''), edits) : text ?? '')
  const read = await blocksIn(markdown, previous, { line: 'starts', account: workspace }, as === 'page')
  if (!read.ok) throw new ToolRefused(`This text can’t be saved: ${read.problems.map(problem => problem.replace(/^report\.md: /, '').replace(/^document /, 'it ')).join(' ')}`)
  const known = new Set(previous.map(({ id }) => id))
  const [lost] = read.lost
  if (lost && read.body.some(({ id }) => !known.has(id))) throw new ToolRefused(`${quoted(lost)} has formatting that Markdown can’t hold, and this change would lose it, so nothing was saved. Leave that part as it was. To replace it, first save the text without that part and with nothing new, then add your new words in a second save.`)
  const next = seen ? withUnseen(read.body, seen) : read.body
  const held = new Set(seen?.body)
  const added = next.filter(isLink).filter(block => !held.has(block))
  const refs = (type: LinkBlock['type']) => added.flatMap(block => (block.type === type ? [block.ref] : []))
  return { body: as === 'page' && !next.length && seen?.body.length !== 0 ? EMPTY : next, links: { issues: refs('issue'), documents: refs('doc') }, dropped: read.dropped }
}

export function agentDocuments(store: Store, records: WorkspaceHandle, clock: Clock): AgentDocuments {
  return {
    async undo(tx, reader, id, change) {
      await store.requireWriter(tx, reader, id, 'write')
      const doc = await store.read(reader.workspace, id, { tx })
      if (!doc || !('body' in doc.content)) throw notFound()
      const content = 'body' in change ? { body: change['body'] as DocumentBody } : doc.content
      const title = 'title' in change ? String(change['title'] ?? '') : doc.title
      const done = await store.commit(tx, reader.workspace, doc, content, { seen: doc, origin: 'browser', by: reader.person, undoBy: reader, reason: 'saved', title, kept: true })
      if (done.status === 'conflict') throw moved(done.rev, doc.rev)
      return done.rev
    },

    async open(tx, reader, id, revision, keepOpen) {
      const doc = await store.read(reader.workspace, id, { tx })
      if (!doc) throw notFound()
      if (!('body' in doc.content)) throw new ToolRefused('This is a deck. Only the text of a document can be changed here, so nothing was saved.')
      if (doc.rev !== revision && revision < 0) throw moved(doc.rev, revision)
      const { body } = doc.content
      const links = body.filter(isLink)
      const open = new Set<object>(links.length ? await keepOpen(links) : [])
      return { doc, body, shown: body.filter(block => !isLink(block) || open.has(block)) }
    },

    text: textIn,

    async draft(reader, seen, { title: sent, text, edits }) {
      const title = sent === undefined ? undefined : records.fittedTitle(whole(sent), seen?.doc.title)
      const wasOutside = seen !== null && (seen.doc.outside || (await store.outside(reader.workspace, seen.doc.content)))
      if (seen && text === undefined && !edits) return { title, body: seen.body, wasOutside, links: { issues: [], documents: [] }, dropped: [] }
      return { title, wasOutside, ...(await textIn(reader, seen, { text, edits, as: 'page' })) }
    },

    hold: (tx, { workspace }, id) => store.hold(tx, workspace, id),

    async change(tx, reader, agent, { doc: read }, { title, body, wasOutside }) {
      await store.requireWriter(tx, reader, read.id, 'write')
      const doc = await store.read(reader.workspace, read.id, { tx })
      if (!doc) throw notFound()
      if (doc.rev !== read.rev) throw moved(doc.rev, read.rev)
      if ((title === undefined || title === doc.title) && isDeepStrictEqual({ body }, doc.content)) return { change: 'unchanged', before: doc.rev, after: doc.rev, version: null }
      const done = await store.commit(tx, reader.workspace, doc, { body }, { seen: { ...read, outside: wasOutside }, origin: 'browser', by: reader.person, agent: { reader, signature: agent }, reason: 'saved', title, kept: true, outside: true })
      if (done.status === 'conflict') throw moved(done.rev, read.rev)
      return { change: 'changed', before: read.rev, after: done.rev, version: done.version.n }
    },

    async placeOf(tx, { workspace }, on) {
      const issue = 'issue' in on ? await records.get<string>(workspace, 'issues', on.issue, { tx }) : null
      if ('issue' in on && !issue?.data) throw notFound()
      const project = 'issue' in on ? nameIn(issue?.data?.['project']) : on.project
      const around = project ? (await records.get<string>(workspace, 'projects', project, { tx }))?.data : issue?.data
      return { issue: issue?.id ?? null, project, team: nameIn(around?.['team']) }
    },

    async create(tx, reader, agent, id, { project, issue, team }, { title = '', body }) {
      const scope = await documentScope(records, reader, { project, team }, { tx })
      const place = { ...(project && { project, team }), ...(issue && { issue }), ...scope, draft: scope.visibility === 'Only you' }
      const content = { body }
      const [made] = await records.mutate(reader, 'browser', [{
        mutationId: `documents:${randomUUID()}`, collection: DOCUMENTS_COLLECTION, id, op: 'put',
        data: { title, owner: records.storedPerson(reader), pinned: false, ...place, ...content, updatedAt: clock.now().toISOString(), updatedBy: reader.person },
      }], { tx, agent })
      if (made?.status !== 'applied') throw notWritten(made)
      const version = await store.versions.add(tx, reader.workspace, id, { kind: 'document', reason: 'saved', by: reader.person, agent: records.signatureOf(agent), rev: made.record.rev, title, content, kept: true, outside: true })
      return { change: 'created', before: null, after: made.record.rev, version: version.n }
    },
  }
}
