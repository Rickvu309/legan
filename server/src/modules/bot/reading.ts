import { cut, parseId, type AccountId, type Db, type FileId, type Queryable, type RunId, type Tx } from '../../platform/index.ts'
import { folded } from '../../platform/whole.ts'
import type { ActivityItem, Doc, Issue, Project } from '../../../../shared/index.ts'
import type { DecksHandle } from '../decks/index.ts'
import type { DocumentsHandle } from '../documents/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Reader as FileReader, WorkspaceHandle } from '../workspace/index.ts'
import { closedParts, hiddenAmong, type Written } from './hidden.ts'
import { createLinkIndex, LINK_FIELDS, madeAt, readableDocuments, workLine, type Links } from './links.ts'
import { mark } from './marks.ts'
import { endedText, HAS_ENDED, reasonOf } from './noticeWords.ts'
import { behindNeeds, closedAmong } from './needs.ts'
import { idsIn, safeTitle } from './words.ts'

const ROWS = 30
const COMMENTS = 30
const PART_CHARS = 12_000
const SAMPLES = 'A sample is an example that came with Legan and stands last. It is not the person’s work: mean it only when the person asks for it.'
const LEGAN = 'legan'
const NEWEST = 'The newest work on it'
const MAY_BE = 'The work that a reply points at may still be what the person means.'

export type Shown = { text: string; outside: boolean; ownOnly?: boolean; usedWeb?: boolean; given?: string[]; opened?: string[] }

export type Reader = {
  find(accountId: AccountId, words: string): Promise<Shown>
  read(reader: FileReader, id: string, ask: { file: string | null; from: number }): Promise<Shown | null>
  named(tx: Queryable, accountId: AccountId, text: string): Promise<string[]>
  readonly unknownOrigin: string
  closedParts<W extends Written>(accountId: AccountId, written: readonly W[]): Promise<(one: W, id: string) => boolean>
}

export type ReaderDeps = { db: Pick<Db, 'query' | 'tx'>; records: Pick<WorkspaceHandle, 'projectSource' | 'list' | 'isOutside' | 'leganMayRead' | 'closedIssues' | 'closedDocuments' | 'closedRefs' | 'unknownOrigin' | 'oldLinks' | 'madeAgainAt'>; documents: Pick<DocumentsHandle, 'markdown' | 'unjudged' | 'usedWeb' | 'markedProposal'>; decks: Pick<DecksHandle, 'outline'>; files: Pick<FilesHandle, 'text' | 'limits' | 'openIn'>; work: Pick<RunsHandle, 'cleanSessions' | 'closedRuns' | 'givenTo' | 'latest' | 'newestOn' | 'usedWeb'> }

type Row = { id: string; what: string; state: string; title: string; at: string; outside: boolean; sample: boolean; links?: Links; given?: string[] }
type Named = { id: string; name: string }
type Opened = { text: string; outside: boolean; files: Named[]; hasAttached: boolean; runs?: string[]; description?: boolean; given: string[]; document?: string }

const filesOf = (given: readonly unknown[] | undefined): Named[] =>
  (given ?? []).flatMap(file => (typeof file === 'object' && file !== null && 'fileId' in file && typeof file.fileId === 'string' ? [{ id: file.fileId, name: 'name' in file ? safeTitle(String(file.name)) : '' }] : []))

const kindOf = (doc: Doc): string => `${doc.sample ? 'sample ' : ''}${doc.kind ?? 'document'}`

const fileLines = (files: readonly Named[]): string => files.map(file => `File ${file.id} | ${file.name}`).join('\n')

const text = (parts: readonly (string | null | undefined | false)[]): string => parts.filter(Boolean).join('\n\n')

function openProject(project: Project, source: string, marked: boolean): Opened {
  const attached = filesOf(project.files)
  const listed = project.files ?? []
  return {
    given: [source],
    outside: listed.some(file => file.text || file.excerpt?.length) || marked,
    files: attached,
    hasAttached: attached.length > 0,
    text: text([`${project.id} | project | ${project.status}\n${project.name}`, project.summary, project.description, fileLines(attached), ...listed.map(file => !!file.excerpt?.length && `From ${safeTitle(file.name)}:\n${file.excerpt.join('\n')}`)]),
  }
}

export function createReader({ db, records, documents, decks, files, work }: ReaderDeps): Reader {
  const openFiles = (reader: FileReader, ids: string[]) => ids.length ? db.tx(tx => files.openIn(tx, reader, ids as FileId[])) : new Set<FileId>()
  const isOutside = (record: object): boolean => records.isOutside(record as Record<string, unknown>)
  const own = async <T>(accountId: AccountId, collection: string, options: { ids?: string[]; fields?: string[]; issue?: string; tx?: Tx } = {}): Promise<(T & { id: string })[]> =>
    (await records.list(accountId, collection, options)).flatMap(({ id, data }) => (data ? [{ ...(data as T), id }] : []))

  const issuesOf = async (accountId: AccountId, options: { ids?: string[]; fields?: string[]; tx?: Tx } = {}): Promise<(Issue & { id: string })[]> =>
    (await own<Issue>(accountId, 'issues', { ...options, ...(options.fields && { fields: [...options.fields, 'importedPrivate', 'project'] }) })).filter(issue => records.leganMayRead(issue as unknown as Record<string, unknown>))

  const ownDocuments = (accountId: AccountId, ids: string[], fields?: string[]) => readableDocuments({ records, documents }, db, accountId, ids, { fields })

  async function wordsOfDocument(accountId: AccountId, doc: Doc): Promise<string> {
    if (doc.design) return (await decks.outline(accountId, doc.design as Parameters<DecksHandle['outline']>[1])).map(({ title, texts, notes }, i) => text([`Slide ${i + 1}: ${title}`, ...texts, notes && `Notes: ${notes}`])).join('\n\n')
    if (doc.slides) return doc.slides.map(({ title, body, notes, columns, table }, i) => text([`Slide ${i + 1}: ${title}`, body, ...(columns ?? []).map(column => `${column.heading}\n${column.text}`), table && [table.columns, ...table.rows].map(row => row.join(' | ')).join('\n'), notes && `Notes: ${notes}`])).join('\n\n')
    return (await documents.markdown(accountId, [doc.body ?? []])).join('')
  }

  async function endOf(accountId: AccountId, issue: string): Promise<{ text: string; outside: boolean; run?: string; given: string[] } | null> {
    const [run, madeAgain] = await Promise.all([work.newestOn(accountId, issue), records.madeAgainAt(accountId, [issue]).then(again => again.get(issue))])
    if (!run || !HAS_ENDED.has(run.state) || (madeAgain && Date.parse(run.createdAt) < madeAgain.getTime())) return null
    const about = (await behindNeeds(records, work, accountId, [{ id: run.id, issue, session: run.sessionId, run: run.id, project: null }]))(run.id)
    const [given, isClosed] = await Promise.all([work.givenTo(accountId, [run.id]), closedAmong(records, work, accountId, [about])])
    if (isClosed(about)) return { text: `${NEWEST} has stopped.`, outside: false, given: [] }
    return { run: run.id, text: `${NEWEST} ${endedText(run)}`, outside: reasonOf(run) !== '', given: [...about.issues, ...about.documents, ...given] }
  }

  async function openIssue(reader: FileReader, issue: Issue): Promise<Opened> {
    const accountId = reader.workspace
    const placed = (await own<ActivityItem>(accountId, 'activity', { issue: issue.id, fields: ['issue', 'kind', 'who', 'at', 'document', 'run'] })).filter(entry => entry.issue === issue.id && entry.kind === 'comment')
    const hidden = await hiddenAmong(records, accountId, [issue.document ?? [], placed.flatMap(entry => entry.document ?? [])].flat())
    const [old, closed, end] = await Promise.all([
      records.oldLinks(accountId, 'activity', placed.map(entry => ({ id: entry.id, issue: issue.id }))),
      work.closedRuns(accountId, placed.flatMap(entry => entry.run ?? [])),
      endOf(accountId, issue.id),
    ])
    const unread = new Set([...old].map(({ id }) => id))
    const isMadeFromOpen = ({ run }: ActivityItem) => !!run && !closed.has(run)
    const readable = placed.filter(entry => !unread.has(entry.id) && !(entry.document && hidden.has(entry.document)) && (entry.who !== LEGAN || isMadeFromOpen(entry))).map(entry => entry.id)
    const comments = readable.length ? (await own<ActivityItem>(accountId, 'activity', { ids: readable })).toSorted((a, b) => (a.at ?? '').localeCompare(b.at ?? '')).map(comment => (isMadeFromOpen(comment) ? comment : { ...comment, replies: comment.replies?.filter(({ who }) => who !== LEGAN) })) : []
    const shown = comments.slice(-COMMENTS)
    const listed = [...filesOf(issue.files), ...shown.flatMap(comment => [comment, ...(comment.replies ?? [])]).flatMap(said => filesOf(said.attach))]
    const made = shown.filter(comment => comment.who === LEGAN && isMadeFromOpen(comment) && comment.attach?.length)
    const clean = await work.cleanSessions(accountId, made.flatMap(comment => comment.session ?? []))
    const document = issue.document && !hidden.has(issue.document) ? [issue.document] : []
    const ran = shown.flatMap(comment => (isMadeFromOpen(comment) ? comment.run ?? [] : []))
    const given = [issue.id, ...document, ...shown.flatMap(comment => comment.document ?? []), ...(ran.length ? await work.givenTo(accountId, ran) : []), ...(end?.given ?? [])]
    const allowed = await openFiles(reader, listed.map(file => file.id))
    const isOpen = (file: Named) => allowed.has(file.id as FileId)
    const attached = listed.filter(isOpen)
    const results = made.flatMap(comment => (comment.session && clean.has(comment.session) ? filesOf(comment.attach).filter(isOpen) : []))
    return {
      description: !!issue.description?.trim(),
      runs: [...new Set([...ran, ...(end?.run ? [end.run] : [])])],
      given,
      outside: isOutside(issue) || comments.some(isOutside) || end?.outside === true,
      files: attached,
      hasAttached: attached.length > results.length,
      text: text([
        `${issue.id} | item | ${issue.status}${issue.dueDate ? ` | due ${issue.dueDate}` : ''}\n${issue.title}`,
        issue.project && `Project: ${issue.project}`,
        issue.document && !hidden.has(issue.document) && `Document: ${issue.document}`,
        end?.text,
        issue.description,
        fileLines(attached),
        comments.length > shown.length && `[${comments.length - shown.length} older comments are left out.]`,
        ...shown.map(comment => [`${isOutside(comment) ? 'Someone outside' : comment.source || comment.who === accountId ? 'The person' : comment.who ?? 'Someone'}, ${comment.at ?? ''}:`, comment.text, ...(comment.replies ?? []).map(reply => `Reply: ${reply.text}`)].join('\n')),
      ]),
    }
  }

  async function open(reader: FileReader, id: string): Promise<Opened | null> {
    const accountId = reader.workspace
    const [issue] = await issuesOf(accountId, { ids: [id] })
    if (issue) return openIssue(reader, issue)
    const [found] = await ownDocuments(accountId, [id])
    if (found) return { document: found.doc.id, given: [found.doc.id], files: [], hasAttached: false, outside: found.outside, text: text([`${found.doc.id} | ${found.doc.sample ? 'sample document' : 'document'}\n${found.doc.title}`, await wordsOfDocument(accountId, found.doc)]) }
    const [project] = await own<Project>(accountId, 'projects', { ids: [id] })
    if (!project) return null
    const listed = (project.files ?? []).map(file => ({ file, fileId: file.fileId ?? parseId('file', file.id) }))
    const allowed = await openFiles(reader, listed.flatMap(({ fileId }) => fileId ?? []))
    const visible = listed.flatMap(({ file, fileId }) => (fileId === null || allowed.has(fileId as FileId) ? [file] : []))
    return openProject({ ...project, files: visible }, records.projectSource(project.id), isOutside(project))
  }

  return {
    unknownOrigin: records.unknownOrigin,
    closedParts: (accountId, written) => closedParts(records, accountId, written),

    async find(accountId, words) {
      const wanted = folded(words).split(/\s+/).filter(Boolean)
      const [issues, docs, projects] = await Promise.all([
        issuesOf(accountId, { fields: ['title', 'status', 'dueDate', 'createdAt', 'source', 'outside', 'document'] }),
        records.list(accountId, 'documents', { fields: [] }).then(all => ownDocuments(accountId, all.map(({ id }) => id), LINK_FIELDS)),
        own<Project>(accountId, 'projects', { fields: ['name', 'status', 'start', 'source', 'outside'] }),
      ])
      const links = createLinkIndex(docs, issues)
      const rows: Row[] = [
        ...issues.map(issue => ({ issue, has: links.documentsOf(issue) })).map(({ issue, has }) => ({ id: issue.id, what: 'item', state: [issue.status, issue.dueDate && `due ${issue.dueDate}`].filter(Boolean).join(', '), title: issue.title, at: issue.createdAt ?? '', outside: isOutside(issue) || has.outside, sample: false, links: { documents: has.documents }, given: has.given })),
        ...docs.map(({ doc, outside }) => ({ doc, outside, issue: links.issueOf(doc) })).map(({ doc, outside, issue }) => ({ id: doc.id, what: kindOf(doc), state: '', title: doc.title, at: madeAt(doc), outside, sample: doc.sample === true, ...(issue && { links: { issue }, given: [issue] }) })),
        ...projects.map(project => ({ id: project.id, what: 'project', state: project.status, title: project.name, at: project.start ?? '', outside: isOutside(project), sample: false })),
      ]
      const found = rows.filter(row => wanted.every(word => folded(`${row.id} ${row.title}`).includes(word))).toSorted((a, b) => Number(a.sample) - Number(b.sample) || b.at.localeCompare(a.at))
      if (!found.length) return { text: `Nothing has all these words in its title or id. ${MAY_BE} Or try fewer or other words.`, outside: false }
      const shown = found.slice(0, ROWS)
      const lines = shown.map(row => workLine([row.id, row.what, row.state, safeTitle(row.title ?? '')], row.links))
      const onlySamples = wanted.length > 0 && found.every(row => row.sample)
      return { text: `${onlySamples ? `Nothing of the person’s own has all these words in its title or id. ${MAY_BE} Only samples have them. ` : ''}${found.length > ROWS ? `${found.length} found. These are the first ${ROWS}, newest first.` : `${found.length} found, newest first.`}${shown.some(row => row.sample) ? ` ${SAMPLES}` : ''}\n${mark('the person’s work', lines.join('\n'))}`, outside: shown.some(row => row.outside), given: [...new Set(shown.flatMap(row => [row.id, ...(row.given ?? [])]))] }
    },

    async read(reader, id, { file, from }) {
      const opened = await open(reader, id)
      if (!opened) return null
      let { text: words, outside } = opened
      let isDamaged = false
      if (file !== null) {
        const read = opened.files.some(one => one.id === file) ? await files.text(reader.workspace, file as FileId, { until: AbortSignal.timeout(files.limits.answerMs) }) : null
        if (!read || !(await openFiles(reader, [file])).has(file as FileId)) return null
        const waits = read.reading ? 'Legan is still reading this file. Open it again in a moment.' : 'Legan could not read this file right now. It will try again.'
        const none = read.status === 'waiting' ? waits : 'No text could be read from this file.'
        words = read.lines.map(line => line.text).join('\n') || none
        if (read.truncated) words += '\n[The end of this file could not be kept.]'
        isDamaged = !!read.damaged && read.status !== 'failed'
        outside = true
      }
      const part = cut(words.slice(from), PART_CHARS)
      const next = from + part.length
      const usedWeb = opened.document
        ? (await documents.usedWeb(reader.workspace, [opened.document])).get(opened.document) === true
        : (file === null && opened.description && await documents.markedProposal(reader.workspace, id)) ||
          (!!opened.runs?.length && [...(await work.usedWeb(reader.workspace, opened.runs as RunId[])).values()].includes(true))
      return { text: [isDamaged && '[A part of this file could not be read, so this text is not complete.]', mark(`${id}${file === null ? '' : ` ${file}`}`, part), next < words.length && `[Cut here, after ${next} of ${words.length} characters. Ask again with from ${next} for more.]`].filter(Boolean).join('\n'), outside, usedWeb, ownOnly: !outside && !opened.hasAttached, given: opened.given, ...(opened.document && { opened: [opened.document] }) }
    },

    async named(tx, accountId, said) {
      const tokens = idsIn(said)
      if (!tokens.length) return []
      const ids = new Set<string>()
      for (const collection of ['issues', 'documents', 'projects']) for (const record of await records.list(accountId, collection, { ids: tokens, fields: [], tx })) ids.add(record.id)
      const named = tokens.filter(token => ids.has(token))
      const hidden = await hiddenAmong(records, accountId, named, tx)
      return named.filter(id => !hidden.has(id))
    },
  }
}
