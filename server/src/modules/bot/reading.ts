import type { AccountId, FileId, RunId, Tx } from '../../platform/index.ts'
import type { ActivityItem, AgentSession, Doc, Issue, Project } from '../../../../shared/index.ts'
import type { DecksHandle } from '../decks/index.ts'
import type { DocumentsHandle } from '../documents/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { mark } from './marks.ts'
import { folded, safeTitle, whole } from './words.ts'

const ROWS = 30
const COMMENTS = 30
const PART_CHARS = 12_000

export type Shown = { text: string; outside: boolean }

export type Reader = {
  find(accountId: AccountId, words: string): Promise<Shown>
  read(accountId: AccountId, id: string, ask: { file: string | null; from: number }): Promise<Shown | null>
  named(tx: Tx, accountId: AccountId, text: string): Promise<string[]>
}

export type ReaderDeps = { records: Pick<WorkspaceHandle, 'list' | 'isOutside'>; documents: Pick<DocumentsHandle, 'markdown'>; decks: Pick<DecksHandle, 'outline'>; files: Pick<FilesHandle, 'text'>; runs: Pick<RunsHandle, 'get'> }

type Row = { id: string; what: string; state: string; title: string; at: string; outside(): Promise<boolean> }
type Named = { id: string; name: string }
type Opened = { text: string; outside: boolean; files: Named[] }

const filesOf = (given: readonly unknown[] | undefined): Named[] =>
  (given ?? []).flatMap(file => (typeof file === 'object' && file !== null && 'fileId' in file && typeof file.fileId === 'string' ? [{ id: file.fileId, name: 'name' in file ? safeTitle(String(file.name)) : '' }] : []))

const fileLines = (files: readonly Named[]): string => files.map(file => `File ${file.id} | ${file.name}`).join('\n')

const text = (parts: readonly (string | null | undefined | false)[]): string => parts.filter(Boolean).join('\n\n')

function openProject(project: Project, marked: boolean): Opened {
  const attached = filesOf(project.files)
  const notes = (project.files ?? []).filter(file => file.text || file.excerpt?.length)
  return {
    outside: notes.length > 0 || marked,
    files: attached,
    text: text([`${project.id} | project | ${project.status}\n${project.name}`, project.summary, project.description, fileLines(attached), ...notes.map(file => `From ${safeTitle(file.name)}:\n${file.excerpt?.join('\n') ?? file.text}`)]),
  }
}

export function createReader({ records, documents, decks, files, runs }: ReaderDeps): Reader {
  const isOutside = (record: object): boolean => records.isOutside(record as Record<string, unknown>)
  const own = async <T>(accountId: AccountId, collection: string, options: { ids?: string[]; fields?: string[] } = {}): Promise<(T & { id: string })[]> =>
    (await records.list(accountId, collection, options)).flatMap(({ id, data }) => (data ? [{ ...(data as T), id }] : []))

  const sessionsOf = (accountId: AccountId) => own<AgentSession>(accountId, 'agentSessions', { fields: ['issue', 'document', 'documents', 'runs'] })

  async function documentOutside(accountId: AccountId, doc: Doc, sessions: readonly AgentSession[]): Promise<boolean> {
    if ('outside' in doc && typeof doc.outside === 'boolean') return doc.outside
    const from = sessions.filter(session => session.document === doc.id || session.documents?.includes(doc.id))
    const ids = [...new Set([doc.issue, ...from.map(session => session.issue)].filter(id => typeof id === 'string'))]
    const issues = ids.length ? await own<Issue>(accountId, 'issues', { ids, fields: ['source', 'outside'] }) : []
    if (issues.length < ids.length || issues.some(isOutside)) return true
    const made = from.flatMap(session => session.runs ?? [])
    for (const { id } of made) if ((await runs.get(accountId, id as RunId))?.mode !== 'work') return true
    return made.length === 0 && doc.createdBy !== accountId
  }

  async function wordsOfDocument(doc: Doc): Promise<string> {
    if (doc.design) return (await decks.outline(doc.design as Parameters<DecksHandle['outline']>[0])).map(({ title, texts, notes }, i) => text([`Slide ${i + 1}: ${title}`, ...texts, notes && `Notes: ${notes}`])).join('\n\n')
    if (doc.slides) return doc.slides.map(({ title, body, notes, columns, table }, i) => text([`Slide ${i + 1}: ${title}`, body, ...(columns ?? []).map(column => `${column.heading}\n${column.text}`), table && [table.columns, ...table.rows].map(row => row.join(' | ')).join('\n'), notes && `Notes: ${notes}`])).join('\n\n')
    return documents.markdown(doc.body ?? [])
  }

  async function openIssue(accountId: AccountId, issue: Issue): Promise<Opened> {
    const placed = (await own<ActivityItem>(accountId, 'activity', { fields: ['issue', 'kind'] })).filter(entry => entry.issue === issue.id && entry.kind === 'comment')
    const comments = placed.length ? (await own<ActivityItem>(accountId, 'activity', { ids: placed.map(entry => entry.id) })).toSorted((a, b) => (a.at ?? '').localeCompare(b.at ?? '')) : []
    const shown = comments.slice(-COMMENTS)
    const attached = [...filesOf(issue.files), ...shown.flatMap(comment => [comment, ...(comment.replies ?? [])]).flatMap(said => filesOf(said.attach))]
    return {
      outside: isOutside(issue) || comments.some(isOutside),
      files: attached,
      text: text([
        `${issue.id} | item | ${issue.status}${issue.dueDate ? ` | due ${issue.dueDate}` : ''}\n${issue.title}`,
        issue.project && `Project: ${issue.project}`,
        issue.document && `Document: ${issue.document}`,
        issue.description,
        fileLines(attached),
        comments.length > shown.length && `[${comments.length - shown.length} older comments are left out.]`,
        ...shown.map(comment => [`${isOutside(comment) ? 'Someone outside' : comment.source || comment.who === accountId ? 'The person' : comment.who ?? 'Someone'}, ${comment.at ?? ''}:`, comment.text, ...(comment.replies ?? []).map(reply => `Reply: ${reply.text}`)].join('\n')),
      ]),
    }
  }

  async function open(accountId: AccountId, id: string): Promise<Opened | null> {
    const [issue] = await own<Issue>(accountId, 'issues', { ids: [id] })
    if (issue) return openIssue(accountId, issue)
    const [doc] = await own<Doc>(accountId, 'documents', { ids: [id] })
    if (doc) return { files: [], outside: await documentOutside(accountId, doc, await sessionsOf(accountId)), text: text([`${doc.id} | document\n${doc.title}`, await wordsOfDocument(doc)]) }
    const [project] = await own<Project>(accountId, 'projects', { ids: [id] })
    return project ? openProject(project, isOutside(project)) : null
  }

  return {
    async find(accountId, words) {
      const wanted = folded(words).split(/\s+/).filter(Boolean)
      const [issues, docs, projects] = await Promise.all([
        own<Issue>(accountId, 'issues', { fields: ['title', 'status', 'dueDate', 'createdAt', 'source', 'outside'] }),
        own<Doc>(accountId, 'documents', { fields: ['title', 'kind', 'issue', 'createdBy', 'createdAt', 'updatedAt', 'outside'] }),
        own<Project>(accountId, 'projects', { fields: ['name', 'status', 'start'] }),
      ])
      let sessions: Promise<AgentSession[]> | undefined
      const rows: Row[] = [
        ...issues.map(issue => ({ id: issue.id, what: 'item', state: [issue.status, issue.dueDate && `due ${issue.dueDate}`].filter(Boolean).join(', '), title: issue.title, at: issue.createdAt ?? '', outside: async () => isOutside(issue) })),
        ...docs.map(doc => ({ id: doc.id, what: doc.kind ?? 'document', state: '', title: doc.title, at: doc.createdAt ?? doc.updatedAt ?? '', outside: async () => documentOutside(accountId, doc, await (sessions ??= sessionsOf(accountId))) })),
        ...projects.map(project => ({ id: project.id, what: 'project', state: project.status, title: project.name, at: project.start ?? '', outside: async () => false })),
      ]
      const found = rows.filter(row => wanted.every(word => folded(`${row.id} ${row.title}`).includes(word))).toSorted((a, b) => b.at.localeCompare(a.at))
      if (!found.length) return { text: 'Nothing has all these words in its title or id. Try fewer or other words.', outside: false }
      const shown = found.slice(0, ROWS)
      const outside = await Promise.all(shown.map(row => row.outside()))
      const lines = shown.map(row => [row.id, row.what, row.state, safeTitle(row.title ?? '')].filter(Boolean).join(' | '))
      return { text: `${found.length > ROWS ? `${found.length} found. These are the newest ${ROWS}.` : `${found.length} found, newest first.`}\n${mark('the person’s work', lines.join('\n'))}`, outside: outside.includes(true) }
    },

    async read(accountId, id, { file, from }) {
      const opened = await open(accountId, id)
      if (!opened) return null
      let { text: words, outside } = opened
      if (file !== null) {
        const read = opened.files.some(one => one.id === file) ? await files.text(accountId, file as FileId) : null
        if (!read) return null
        words = read.lines.map(line => line.text).join('\n') || 'No text could be read from this file.'
        if (read.truncated) words += '\n[The end of this file could not be kept.]'
        outside = true
      }
      const part = whole(words.slice(from, from + PART_CHARS))
      const next = from + part.length
      return { text: [mark(`${id}${file === null ? '' : ` ${file}`}`, part), next < words.length && `[Cut here, after ${next} of ${words.length} characters. Ask again with from ${next} for more.]`].filter(Boolean).join('\n'), outside }
    },

    async named(tx, accountId, said) {
      const tokens = [...new Set(said.match(/[\p{L}\p{N}][\p{L}\p{N}_-]*/gu) ?? [])].filter(token => /[\d-]/.test(token)).slice(0, 500)
      if (!tokens.length) return []
      const known = await Promise.all(['issues', 'documents', 'projects'].map(collection => records.list(accountId, collection, { ids: tokens, fields: [], tx })))
      const ids = new Set(known.flat().map(record => record.id))
      return tokens.filter(token => ids.has(token)).slice(0, 20)
    },
  }
}
