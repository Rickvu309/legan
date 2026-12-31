import { HttpError, parseId, type AccountId, type FileId, type Tx } from '../../../platform/index.ts'
import type { ActivityItem, Block, Doc, Issue, Project } from '../../../../../shared/index.ts'
import type { DecksHandle } from '../../decks/index.ts'
import type { Named, Scope } from '../scope.ts'
import type { Call, Find, Found, Parts, RecordKind } from '../types.ts'
import { isNamed, matcher } from './matching.ts'
import { oneLine } from '../names.ts'
import { isFree, lineOf, shownFact, type Marked } from './facts.ts'
import { pieceOf, type Part, type Whole } from './pieces.ts'

type Collection = 'issues' | 'documents' | 'projects'
type Row<T> = { id: string; rev: number; data: T }
type Names = ReadonlyMap<string, Marked>
type File = { id: string; name: string }

const LEGAN = 'legan'
const LONGEST_TITLE = 2_000
const OUTSIDE_FIELDS = ['outside', 'source']

const filesOf = (given: readonly unknown[] | undefined): File[] =>
  (given ?? []).flatMap(file => (typeof file === 'object' && file !== null && 'fileId' in file && typeof file.fileId === 'string' ? [{ id: file.fileId, name: 'name' in file ? String(file.name) : '' }] : []))

const linesOf = (lines: readonly (string | false | null | undefined)[], between = '\n'): string => lines.filter(Boolean).join(between)

const LABELS_ROOM = 4_000
const FENCE_ROOM = 100

function labelsOf(labels: readonly Marked[]): { facts: { labels: readonly Marked[]; labels_left?: number }; parts: Part[] } {
  let room = LABELS_ROOM
  const end = labels.findIndex(label => (room -= JSON.stringify(label).length + (label.outside ? FENCE_ROOM : 0)) < 0)
  if (end < 0) return { facts: { labels }, parts: [] }
  return { facts: { labels: labels.slice(0, end), labels_left: labels.length - end }, parts: [{ key: 'labels', line: 'All labels', text: labels.map(({ name }) => oneLine(name)).join('\n'), outside: labels.some(({ outside }) => outside), data: { part: 'labels' } }] }
}

const textOf = (value: unknown): string | null => (value === null || value === undefined || value === '' ? null : typeof value === 'string' ? value : JSON.stringify(value))

const fileParts = (listed: readonly (File & { on?: string; outside: boolean })[], open: ReadonlySet<string>): Part[] =>
  listed.filter(({ id }) => open.has(id)).map(({ id, name, on, outside }) => ({ key: `file ${on ?? ''} ${id}`, line: lineOf(`File ${id}`, on ? { own: `on ${on}` } : null), text: oneLine(name, LONGEST_TITLE), outside, data: { part: 'file', id, ...(on && { on }) } }))

const attachedTo = ({ data }: Row<ActivityItem>): File[] => [...filesOf(data.attach), ...(data.replies ?? []).flatMap(({ attach }) => filesOf(attach))]

const linkPart = (part: string, { id, status, title, outside }: { id: string; status: string | null; title: string; outside: boolean }): Part =>
  ({ key: `${part} ${id}`, line: lineOf(`${part[0]?.toUpperCase()}${part.slice(1)} ${id}`, status), text: oneLine(title, LONGEST_TITLE), outside, data: { part, id, status: shownFact(status) } })

async function textIn<T>(make: () => Promise<T>, none: T): Promise<{ made: T; note?: string }> {
  try {
    return { made: await make() }
  } catch (error) {
    if (error instanceof HttpError) return { made: none, note: error.message }
    throw error
  }
}

export function officeKinds({ platform: { db }, records, files, documents, runs, decks }: Pick<Parts, 'platform' | 'records' | 'files' | 'documents' | 'runs' | 'decks'>): readonly RecordKind[] {
  const rowsIn = async <T>(tx: Tx, workspace: AccountId, collection: string, options: { ids?: readonly string[]; fields?: readonly string[]; issue?: string } = {}): Promise<Row<T>[]> =>
    (await records.list(workspace, collection, { ...options, tx })).flatMap(({ id, rev, data }) => (data ? [{ id, rev, data: data as T }] : []))

  const isOutside = (data: object): boolean => records.isOutside(data as Record<string, unknown>)

  async function namesIn(tx: Tx, { grant }: Scope, collection: 'people' | 'labels'): Promise<Names> {
    const rows = await records.list<string>(grant, collection, { fields: ['name', ...OUTSIDE_FIELDS], tx })
    return new Map(rows.map(({ id, data }) => [id, { id, name: String(data?.['name'] ?? id), outside: isOutside(data ?? {}) }]))
  }

  async function openProjects(tx: Tx, scope: Scope): Promise<Names> {
    const rows = await rowsIn<Pick<Project, 'name'>>(tx, scope.grant.workspace, 'projects', { fields: ['name', ...OUTSIDE_FIELDS] })
    return new Map((await scope.keep(rows, ({ id }) => ({ projects: [id] }))).map(({ id, data }) => [id, { id, name: oneLine(data.name), outside: isOutside(data) }]))
  }

  async function openFiles(tx: Tx, { grant }: Scope, listed: readonly File[]): Promise<ReadonlySet<string>> {
    return listed.length ? files.openIn(tx, grant, [...new Set(listed.map(({ id }) => id as FileId))]) : new Set<string>()
  }

  async function withOrigins(workspace: AccountId, parts: readonly Part[]): Promise<Part[]> {
    const listed = parts.flatMap(({ data, text }) => (data['part'] === 'file' ? [{ fileId: data['id'] as FileId, path: text }] : []))
    const outside: ReadonlySet<unknown> = listed.length ? await runs.outsideFiles(workspace, listed) : new Set()
    return parts.map(part => (part.data['part'] === 'file' && outside.has(part.data['id']) ? { ...part, outside: true } : part))
  }

  type Seen = Pick<Found, 'title' | 'status' | 'outside'> & { project: string | null; assignee?: string | null; texts?: readonly string[] }
  type Fields<T> = { fields: readonly string[]; seen(row: Row<T>, about: { labels: Names }): Seen; unjudged?(tx: Tx, workspace: AccountId, ids: readonly string[]): Promise<string[]> }

  const finder = <T>(kind: string, collection: Collection, { fields, seen, unjudged }: Fields<T>) => async (asked: Find, scope: Scope, tx: Tx): Promise<Found[]> => {
    const { workspace } = scope.grant
    const projects = await openProjects(tx, scope)
    const about = { labels: await namesIn(tx, scope, 'labels') }
    const people = asked.assignee === null ? new Map<string, Marked>() : await namesIn(tx, scope, 'people')
    const me = records.storedPerson(scope.grant)
    const matches = matcher(asked.words)
    const { status, project, assignee, changedSince } = asked
    const rows = (await rowsIn<T>(tx, workspace, collection, { fields: [...fields, ...OUTSIDE_FIELDS] })).map(row => ({ ...row, ...seen(row, about) }))
    const matched = rows.filter(row =>
      matches(row.id, [row.title, ...(row.texts ?? [])]) &&
      (status === null || isNamed(status, row.status)) &&
      (project === null || (row.project !== null && projects.has(row.project) && isNamed(project, row.project, projects.get(row.project)?.name))) &&
      (assignee === null || (!!row.assignee && (assignee === 'me' ? row.assignee === me : isNamed(assignee, row.assignee, people.get(row.assignee)?.name)))))
    const kept = await scope.keep(matched, ({ id }) => ({ [collection]: [id] }))
    const ids = kept.map(({ id }) => id)
    const changed = await records.lastChanges(tx, workspace, collection, ids)
    const outside = new Set(await unjudged?.(tx, workspace, ids))
    return kept
      .filter(({ id }) => changedSince === null || (changed.get(id)?.at.getTime() ?? 0) >= changedSince.getTime())
      .map(row => ({ kind, id: row.id, title: row.title, status: row.status, project: row.project !== null && projects.has(row.project) ? row.project : null, changedAt: changed.get(row.id)?.at.toISOString() ?? '', change: changed.get(row.id)?.seq ?? 0, rev: row.rev, outside: row.outside || outside.has(row.id) }))
  }

  async function commentsIn(tx: Tx, scope: Scope, issue: string): Promise<Row<ActivityItem>[]> {
    const { workspace } = scope.grant
    const placed = (await rowsIn<ActivityItem>(tx, workspace, 'activity', { issue, fields: ['kind', 'who', 'document', 'run'] })).filter(({ data }) => data.kind === 'comment')
    const ran = await scope.keep(placed.filter(({ data }) => data.run), ({ data }): Named => ({ runs: [String(data.run)] }))
    const isFromOpenRun = new Set(ran.map(({ id }) => id))
    const open = (await scope.keep(placed, ({ data }): Named => ({ issues: [issue], ...(data.document && { documents: [data.document] }) }))).filter(({ id, data }) => data.who !== LEGAN || isFromOpenRun.has(id))
    const old = new Set([...(await records.oldLinks(workspace, 'activity', open.map(({ id }) => ({ id, issue })), { tx }))].map(({ id }) => id))
    const ids = open.flatMap(({ id }) => (old.has(id) ? [] : [id]))
    const rows = ids.length ? await rowsIn<ActivityItem>(tx, workspace, 'activity', { ids }) : []
    return rows
      .map(row => (isFromOpenRun.has(row.id) ? row : { ...row, data: { ...row.data, replies: (row.data.replies ?? []).filter(({ who }) => who !== LEGAN) } }))
      .toSorted((one, other) => (one.data.at ?? '').localeCompare(other.data.at ?? '') || one.id.localeCompare(other.id))
  }

  function commentParts(comment: Row<ActivityItem>, people: Names, open: ReadonlySet<string>): Part[] {
    const { id, rev, data } = comment
    const outside = isOutside(data)
    const nobody = outside ? 'someone outside' : 'someone'
    const nameOf = (who: string | null) => (who === LEGAN ? 'Legan' : who ? oneLine(people.get(who)?.name ?? who) : nobody)
    const said = (part: string, key: string, { who, agent, at, text = '' }: Pick<ActivityItem, 'who' | 'agent' | 'at' | 'text'>, more: object, from: string | null = null): Part => {
      const by = agent ? `${oneLine(agent.name)} for ${nameOf(who)}` : nameOf(who)
      return { key, outside, text, from, line: lineOf(`${part[0]?.toUpperCase()}${part.slice(1)} ${key}`, textOf(at), { own: `by ${by}` }), data: { part, id: key, by, at: shownFact(textOf(at)), ...(from && { from }), ...more } }
    }
    const sender = data.source ? oneLine(data.source.name ?? data.source.from) : null
    const listed = attachedTo(comment).map(file => ({ ...file, on: id, outside }))
    return [
      said(data.who === LEGAN ? 'result' : 'comment', id, data, { rev }, sender),
      ...(data.replies ?? []).map(reply => said('reply', reply.id, reply, { to: id })),
      ...fileParts(listed, open),
    ]
  }

  const issue: RecordKind = {
    kind: 'issue',
    app: 'office',
    find: finder<Issue>('issue', 'issues', {
      fields: ['title', 'status', 'project', 'assignee', 'labels'],
      seen: ({ data }, { labels }) => ({ title: data.title, status: textOf(data.status), project: data.project ?? null, assignee: data.assignee, outside: isOutside(data), texts: (data.labels ?? []).flatMap(id => labels.get(id)?.name ?? []) }),
    }),
    async read(id, call, from) {
      const found = await db.tx(async (tx): Promise<{ workspace: AccountId; whole: Whole } | null> => {
        const scope = await call.scopeIn(tx)
        const { workspace } = scope.grant
        const [row] = await scope.list('issues', { ids: [id] })
        if (!row?.data) return null
        const data = row.data as unknown as Issue
        const [people, labels, projects] = [await namesIn(tx, scope, 'people'), await namesIn(tx, scope, 'labels'), await openProjects(tx, scope)]
        const near = (await rowsIn<Issue>(tx, workspace, 'issues', { fields: ['parent', 'title', 'status', ...OUTSIDE_FIELDS] })).filter(other => other.id !== id && (other.id === data.parent || other.data.parent === id))
        const pages = (await rowsIn<Doc>(tx, workspace, 'documents', { fields: ['title', 'issue', 'sample', ...OUTSIDE_FIELDS] })).filter(page => page.id === data.document || (page.data.issue === id && !page.data.sample))
        const linked = await scope.keep([
          ...near.map(other => ({ part: other.id === data.parent ? 'parent' : 'child', named: { issues: [other.id] }, id: other.id, status: textOf(other.data.status), title: other.data.title, outside: isOutside(other.data) })),
          ...pages.map(page => ({ part: 'document', named: { documents: [page.id] }, id: page.id, status: null, title: page.data.title, outside: isOutside(page.data) })),
        ], ({ named }): Named => named)
        const unjudged = new Set(await documents.unjudged(tx, workspace, linked.flatMap(link => (link.part === 'document' ? [link.id] : []))))
        const comments = await commentsIn(tx, scope, id)
        const open = await openFiles(tx, scope, [...filesOf(data.files), ...comments.flatMap(attachedTo)])
        const outside = isOutside(data)
        const inProject = projects.get(data.project ?? '')
        const labelled = labelsOf((data.labels ?? []).flatMap(label => labels.get(label) ?? []))
        return { workspace, whole: {
          kind: 'issue', id, title: data.title, status: textOf(data.status), rev: row.rev, outside,
          facts: {
            priority: textOf(data.priority) ?? 'none',
            assignee: data.assignee ? { id: data.assignee, name: oneLine(people.get(data.assignee)?.name ?? data.assignee) } : null,
            ...labelled.facts,
            ...(inProject && { project: inProject }),
            ...(data.dueDate && { due: textOf(data.dueDate) }),
            ...(data.createdAt && { created: textOf(data.createdAt) }),
          },
          parts: [
            ...(data.description?.trim() ? [{ key: 'description', line: 'Description', text: data.description, outside, data: { part: 'description' } }] : []),
            ...labelled.parts,
            ...linked.map(link => linkPart(link.part, { ...link, outside: link.outside || (link.part === 'document' && unjudged.has(link.id)) })),
            ...fileParts(filesOf(data.files).map(file => ({ ...file, outside })), open),
            ...comments.flatMap(comment => commentParts(comment, people, open)),
          ],
        } }
      })
      return found && pieceOf({ ...found.whole, parts: await withOrigins(found.workspace, found.whole.parts) }, from)
    },
  }

  const project: RecordKind = {
    kind: 'project',
    app: 'office',
    find: finder<Project>('project', 'projects', {
      fields: ['name', 'status'],
      seen: ({ data }) => ({ title: data.name, status: textOf(data.status), project: null, outside: isOutside(data) }),
    }),
    async read(id, call, from) {
      const found = await db.tx(async tx => {
        const scope = await call.scopeIn(tx)
        const { workspace } = scope.grant
        const [row] = await scope.list('projects', { ids: [id] })
        if (!row?.data) return null
        const data = row.data as unknown as Project
        const inside = (await rowsIn<Issue>(tx, workspace, 'issues', { fields: ['project', 'status'] })).filter(other => other.data.project === id)
        const issues = Object.fromEntries([...Map.groupBy(await scope.keep(inside, other => ({ issues: [other.id] })), ({ data: { status } }) => (isFree(textOf(status) ?? '') ? 'other' : status))].map(([status, all]) => [status, all.length]))
        const listed = projectFiles(data)
        return { workspace, data, rev: row.rev, issues, listed, open: await openFiles(tx, scope, listed), people: await namesIn(tx, scope, 'people') }
      })
      if (!found) return null
      const { workspace, data, rev, issues, listed, open, people } = found
      const outside = isOutside(data)
      const { made: [body = ''], note } = await textIn(async () => (data.descriptionBody?.length ? documents.markdown(workspace, [data.descriptionBody as Block[]]) : [data.description ?? '']), [data.description ?? ''])
      const said = (part: string, text: string, isLabelled = outside): Part[] => (text.trim() ? [{ key: part, line: `${part[0]?.toUpperCase()}${part.slice(1)}`, text, outside: isLabelled, data: { part } }] : [])
      const dated = (part: string, value: unknown) => said(part, textOf(value) ?? '', outside || isFree(textOf(value) ?? ''))
      return pieceOf({
        kind: 'project', id, title: data.name, status: textOf(data.status), rev, outside,
        facts: { ...(data.lead && { lead: { id: data.lead, name: oneLine(people.get(data.lead)?.name ?? data.lead) } }), issues: { counts: issues }, ...(note && { note: { own: note } }) },
        parts: [...dated('start', data.start), ...dated('target', data.target), ...said('summary', data.summary ?? ''), ...said('description', body), ...fileParts(listed.map(file => ({ ...file, outside: true })), open)],
      }, from)
    },
  }

  async function partsOf(workspace: AccountId, { body, design, slides }: Doc, outside: boolean): Promise<Part[]> {
    const texts = design
      ? (await decks.outline(workspace, design as Parameters<DecksHandle['outline']>[1])).map(({ title, texts: said, notes }) => linesOf([title, ...said, notes && `Notes: ${notes}`], '\n\n'))
      : slides?.map(slide => linesOf([slide.title, documents.slideWords(slide)], '\n\n'))
    if (texts) return texts.map((text, n) => ({ key: `slide ${n + 1}`, line: `Slide ${n + 1}`, text, outside, data: { part: 'slide', n: n + 1 } }))
    const [text = ''] = body?.length ? await documents.markdown(workspace, [body]) : []
    return text.trim() ? [{ key: 'text', line: 'Text', text, outside, data: { part: 'text' } }] : []
  }

  const document: RecordKind = {
    kind: 'document',
    app: 'office',
    find: finder<Doc>('document', 'documents', {
      fields: ['title', 'project', 'draft', 'sample'],
      seen: ({ data }) => ({ title: data.title, status: data.sample ? 'sample' : data.draft ? 'draft' : null, project: data.project ?? null, outside: isOutside(data) }),
      unjudged: documents.unjudged,
    }),
    async read(id, call, from) {
      const found = await db.tx(async tx => {
        const scope = await call.scopeIn(tx)
        const { workspace } = scope.grant
        const [row] = await scope.list('documents', { ids: [id] })
        if (!row?.data) return null
        const data = row.data as unknown as Doc
        const places = await scope.keep([
          ...(data.project ? [{ named: { projects: [data.project] }, place: { project: { own: data.project } } }] : []),
          ...(data.issue ? [{ named: { issues: [data.issue] }, place: { issue: { own: data.issue } } }] : []),
        ], ({ named }): Named => named)
        const outside = isOutside(data) || (await documents.unjudged(tx, workspace, [id])).length > 0
        return { workspace, data, rev: row.rev, outside, places: Object.assign({}, ...places.map(({ place }) => place)) as Record<string, { own: string }> }
      })
      if (!found) return null
      const { workspace, data, rev, outside, places } = found
      const { made: parts, note } = await textIn(() => partsOf(workspace, data, outside), [])
      return pieceOf({ kind: 'document', id, title: data.title, status: data.sample ? 'sample' : data.draft ? 'draft' : null, rev, outside, facts: { form: { own: data.kind === 'deck' ? 'deck' : 'text' }, ...places, ...(note && { note: { own: note } }) }, parts }, from)
    },
  }

  const fileOnPage = (tx: Tx, scope: Scope, id: string) => async (holder: Holder): Promise<File | undefined> => {
    const [row] = await scope.list(holder.kind === 'issue' ? 'issues' : 'projects', { ids: [holder.id] })
    if (!row?.data) return undefined
    const isAsked = (file: File) => file.id === id
    if (holder.kind === 'project') return projectFiles(row.data as unknown as Project).find(isAsked)
    return filesOf((row.data as unknown as Issue).files).find(isAsked) ?? (await commentsIn(tx, scope, holder.id)).flatMap(attachedTo).find(isAsked)
  }

  const shownFile = (id: FileId, call: Call): Promise<{ workspace: AccountId; name: string } | null> => db.tx(async tx => {
    const scope = await call.scopeIn(tx)
    if (!(await files.openIn(tx, scope.grant, [id])).has(id)) return null
    const holders = ((await records.fileHolders(tx, scope.grant, [id])).get(id) ?? []).filter((one): one is Holder => one.isOpen && (one.kind === 'issue' || one.kind === 'project'))
    const find = fileOnPage(tx, scope, id)
    for (const holder of holders) {
      const file = await find(holder)
      if (file) return { workspace: scope.grant.workspace, name: file.name }
    }
    return null
  })

  const file: RecordKind = {
    kind: 'file',
    app: 'office',
    async read(asked, call, from) {
      const id = parseId('file', asked)
      const before = id && (await shownFile(id, call))
      if (!before) return null
      const read = await files.text(before.workspace, id, { until: AbortSignal.any([call.signal, AbortSignal.timeout(files.limits.answerMs)]) })
      if (!read || !(await shownFile(id, call))) return null
      const text = read.lines.map(line => line.text).join('\n')
      const isWaiting = read.status === 'waiting'
      const note = isWaiting ? 'Legan is still reading this file. Read it again in a moment.' : !text.trim() ? 'This file has no text that Legan can read.' : read.damaged || read.truncated ? 'Legan could keep only a part of the text of this file.' : null
      return pieceOf({
        kind: 'file', id, title: before.name, status: null, rev: null, outside: true, facts: { ...(note && { note: { own: note } }) },
        parts: text.trim() ? [{ key: 'text', line: 'Text', text, outside: true, data: { part: 'text' } }] : [],
      }, from)
    },
  }

  return [issue, project, document, file]
}

type Holder = { kind: 'issue' | 'project'; id: string; isOpen: boolean }

const projectFiles = ({ files }: Project): File[] =>
  (files ?? []).flatMap(({ id, fileId, name, usedByLegan, closed }) => {
    const file = fileId ?? parseId('file', id)
    return file && usedByLegan !== false && !closed ? [{ id: file, name }] : []
  })
