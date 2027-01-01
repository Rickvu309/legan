import type { AccountId, Queryable } from '../../platform/index.ts'
import type { Doc, Issue } from '../../../../shared/index.ts'
import type { DocumentsHandle } from '../documents/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { hiddenAmong } from './hidden.ts'
import { safeTitle } from './words.ts'

const NAMED = 2

export type Links = { issue?: string | undefined; documents?: readonly { id: string; kind: string; title: string }[] | undefined }

export type Readable = { doc: Doc & { id: string }; outside: boolean }

type Deps = { records: Pick<WorkspaceHandle, 'list' | 'isOutside' | 'closedIssues' | 'closedDocuments'>; documents: Pick<DocumentsHandle, 'unjudged'> }

export const LINK_FIELDS = ['title', 'kind', 'issue', 'createdAt', 'updatedAt', 'source', 'outside', 'sample']

export async function readableDocuments({ records, documents }: Deps, q: Queryable, accountId: AccountId, ids: readonly string[], { fields, tx }: { fields?: string[] | undefined; tx?: Queryable | undefined } = {}): Promise<Readable[]> {
  const inside = tx ? { tx } : {}
  const hidden = await hiddenAmong(records, accountId, ids, tx)
  const readable = ids.filter(id => !hidden.has(id))
  if (!readable.length) return []
  const unjudged = new Set(await documents.unjudged(q, accountId, readable))
  return (await records.list(accountId, 'documents', { ids: readable, ...(fields && { fields }), ...inside }))
    .flatMap(({ id, data }) => (data ? [{ doc: { ...(data as unknown as Doc), id }, outside: records.isOutside(data) || unjudged.has(id) }] : []))
}

export const madeAt = (doc: Doc): string => doc.createdAt ?? doc.updatedAt ?? ''

type Holder = { id: string; document?: Issue['document'] }

export type DocumentLinks = { documents: Links['documents']; given: string[]; outside: boolean }

export const issueOf = (doc: Readable['doc'], issues: readonly Holder[]): string | undefined => (issues.find(issue => issue.id === doc.issue) ?? issues.find(issue => issue.document === doc.id))?.id

function formatDocuments(documents: readonly Readable[]): DocumentLinks {
  const named = documents.slice(0, NAMED)
  return { documents: documents.map(({ doc }) => ({ id: doc.id, kind: doc.kind ?? 'document', title: doc.title })), given: named.map(({ doc }) => doc.id), outside: named.some(({ outside }) => outside) }
}

export function documentsOf(all: readonly Readable[], issue: Holder): DocumentLinks {
  const documents = all.filter(({ doc }) => (doc.issue === issue.id || doc.id === issue.document) && !doc.sample).toSorted((a, b) => madeAt(b.doc).localeCompare(madeAt(a.doc)))
  return formatDocuments(documents)
}

export function createLinkIndex(all: readonly Readable[], issues: readonly Holder[]) {
  const docsByIssue = new Map<string, { item: Readable; pos: number }[]>()
  const nonSampleById = new Map<string, { item: Readable; pos: number }>()
  for (let pos = 0; pos < all.length; pos++) {
    const item = all[pos]!
    if (item.doc.sample) continue
    const tagged = { item, pos }
    nonSampleById.set(item.doc.id, tagged)
    if (item.doc.issue) {
      const bucket = docsByIssue.get(item.doc.issue)
      if (bucket) bucket.push(tagged)
      else docsByIssue.set(item.doc.issue, [tagged])
    }
  }
  const issueIds = new Set<string>()
  const firstIssueByDoc = new Map<string, string>()
  for (const issue of issues) {
    issueIds.add(issue.id)
    if (issue.document && !firstIssueByDoc.has(issue.document)) firstIssueByDoc.set(issue.document, issue.id)
  }
  return {
    issueOf(doc: Readable['doc']): string | undefined {
      if (doc.issue && issueIds.has(doc.issue)) return doc.issue
      return firstIssueByDoc.get(doc.id)
    },
    documentsOf(issue: Holder): DocumentLinks {
      const linked = docsByIssue.get(issue.id)
      const direct = issue.document ? nonSampleById.get(issue.document) : undefined
      const matches = direct && direct.item.doc.issue !== issue.id
        ? [...(linked ?? []), direct]
        : linked ? [...linked] : []
      if (matches.length > 1) matches.sort((a, b) => madeAt(b.item.doc).localeCompare(madeAt(a.item.doc)) || a.pos - b.pos)
      return formatDocuments(matches.map(({ item }) => item))
    },
  }
}

function linkWords({ issue, documents = [] }: Links): string | null {
  if (issue) return `belongs to ${issue}`
  const named = documents.slice(0, NAMED).map(({ id, kind, title }) => `${safeTitle(kind)} ${id} “${safeTitle(title ?? '')}”`)
  return named.length ? `has ${named.join(', ')}${documents.length > NAMED ? ` and ${documents.length - NAMED} more` : ''}` : null
}

export const workLine = (parts: readonly string[], links: Links = {}): string => [...parts, linkWords(links)].filter(part => part !== null && part !== '').join(' | ')
