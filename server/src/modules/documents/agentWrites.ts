import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { AgentSignature } from '../../../../shared/index.ts'
import { ToolRefused, whole, type Clock, type Tx } from '../../platform/index.ts'
import { shortened } from '../../platform/whole.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'
import { blocksIn, markdownOf } from './markdownText.ts'
import { parseDocumentBody, type Block, type DocumentBody } from './model.ts'
import { DOCUMENTS_COLLECTION, notFound, notWritten, type DocState, type Store } from './store.ts'
import { documentScope } from './visibility.ts'

const MOST_BYTES = 200_000
const QUOTED = 80
const EMPTY: DocumentBody = [{ id: 'md1', type: 'p', text: '' }]
const BESIDE_MARKDOWN = /<(?!(?:\/?(?:b|strong|i|em|u|ins|s|strike|del|code|kbd|tt|samp|br)\s*\/?|a\s+href="[^"]*"\s*|\/a\s*)>)/i

type LinkBlock = Extract<Block, { type: 'issue' | 'doc' }>
type Seen = { doc: DocState; body: DocumentBody; shown: DocumentBody }
type Asked = { title?: string | undefined; text?: string | undefined; edits?: readonly { find: string; replace: string }[] | undefined }
type Draft = { title: string | undefined; body: DocumentBody; wasOutside: boolean; links: { issues: string[]; documents: string[] } }
type Place = { project: string | null; issue: string | null; team: string | null }
type Saved = { change: 'created' | 'changed' | 'unchanged'; before: number | null; after: number; version: number | null }

export type AgentDocuments = {
  open(tx: Tx, reader: Reader, id: string, revision: number, keepOpen: (links: readonly { type: 'issue' | 'doc'; ref: string }[]) => Promise<readonly object[]>): Promise<Seen>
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
  if (bytes > MOST_BYTES) throw new ToolRefused(`This text is ${Math.ceil(bytes / 1_000)} KB. A document can take at most ${MOST_BYTES / 1_000} KB of Markdown from an agent, so nothing was saved. Split it into two documents.`)
  return text
}

const edited = (text: string, edits: NonNullable<Asked['edits']>): string => edits.reduce((now, { find, replace }) => {
  const at = now.indexOf(find)
  if (at < 0) throw new ToolRefused(`${quoted(find)} is not in the text, so nothing was saved. Copy it exactly as the document was read, with its Markdown.`)
  if (now.indexOf(find, at + 1) >= 0) throw new ToolRefused(`${quoted(find)} occurs more than once, so nothing was saved. Add more of the text around it.`)
  return now.slice(0, at) + replace + now.slice(at + find.length)
}, text)

function withUnseen(read: DocumentBody, { body, shown }: Seen): DocumentBody {
  const seen = new Set(shown)
  const taken = new Set([...body, ...read].map(({ id }) => id))
  const unseen = new Set(body.flatMap(block => (seen.has(block) ? [] : [block.id])))
  let made = 0
  const next = read.map(block => {
    if (!unseen.has(block.id)) return block
    while (taken.has(`md${++made}`)) continue
    return { ...block, id: `md${made}` }
  })
  const left = new Set(next.map(({ id }) => id))
  const after = new Map<string | null, DocumentBody>()
  let last: string | null = null
  for (const block of body) {
    if (!seen.has(block)) after.set(last, [...after.get(last) ?? [], block])
    else if (left.has(block.id)) last = block.id
  }
  return [...after.get(null) ?? [], ...next.flatMap(block => [block, ...after.get(block.id) ?? []])]
}

const holdsMore = (block: Block): boolean => {
  const html = block.type === 'table' ? block.cellHtml?.flat() ?? [] : 'html' in block ? [block.html] : []
  return html.some(one => !!one && BESIDE_MARKDOWN.test(one))
}

function keepsAll(next: DocumentBody, { shown }: Seen) {
  const left = new Map(next.map(({ id }, at) => [id, at]))
  const known = new Set(shown.map(({ id }) => id))
  for (const [at, block] of shown.entries()) {
    if (left.has(block.id) || !holdsMore(block)) continue
    const from = left.get(shown.slice(0, at).findLast(({ id }) => left.has(id))?.id ?? '') ?? -1
    const to = left.get(shown.slice(at + 1).find(({ id }) => left.has(id))?.id ?? '') ?? next.length
    if (!next.slice(from + 1, Math.max(to, from + 1)).some(({ id }) => !known.has(id))) continue
    const words = 'text' in block && block.text ? block.text : block.type === 'table' ? block.rows.flat().join(' ') : ''
    throw new ToolRefused(`${quoted(words)} has formatting that Markdown can’t hold, and this change would lose it, so nothing was saved. Leave that part as it was, or ask a person to change it on the page.`)
  }
}

export function agentDocuments(store: Store, records: WorkspaceHandle, clock: Clock): AgentDocuments {
  return {
    async open(tx, reader, id, revision, keepOpen) {
      const doc = await store.read(reader.workspace, id, { tx })
      if (!doc) throw notFound()
      if (!('body' in doc.content)) throw new ToolRefused('This is a deck. Only the text of a document can be changed here, so nothing was saved.')
      if (doc.rev !== revision) throw moved(doc.rev, revision)
      const { body } = doc.content
      const links = body.filter(isLink)
      const open = new Set<object>(links.length ? await keepOpen(links) : [])
      return { doc, body, shown: body.filter(block => !isLink(block) || open.has(block)) }
    },

    async draft({ workspace }, seen, { title: sent, text, edits }) {
      const title = sent === undefined ? undefined : records.fittedTitle(whole(sent), seen?.doc.title)
      const wasOutside = seen !== null && (seen.doc.outside || (await store.outside(workspace, seen.doc.content)))
      if (seen && text === undefined && !edits) return { title, body: seen.body, wasOutside, links: { issues: [], documents: [] } }
      const previous = seen?.shown ?? []
      if (!parseDocumentBody(previous).ok) throw new ToolRefused('This document holds something Legan can’t read as text, so an agent can’t change it. Ask a person to change it on the page.')
      const markdown = fitting(edits ? edited((await markdownOf(workspace, [previous])).join(''), edits) : text ?? '')
      const read = await blocksIn(markdown, previous, { line: 'starts', account: workspace }, true)
      if (!read.ok) throw new ToolRefused(`This text can’t be saved: ${read.problems.map(problem => problem.replace(/^report\.md: /, '')).join(' ')}`)
      if (seen) keepsAll(read.body, seen)
      const next = seen ? withUnseen(read.body, seen) : read.body
      const known = new Set(seen?.body)
      const added = next.filter(isLink).filter(block => !known.has(block))
      const refs = (type: LinkBlock['type']) => added.flatMap(block => (block.type === type ? [block.ref] : []))
      return { title, wasOutside, body: next.length ? next : EMPTY, links: { issues: refs('issue'), documents: refs('doc') } }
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
