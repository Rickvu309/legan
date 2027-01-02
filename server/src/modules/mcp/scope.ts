import { createHash } from 'node:crypto'
import { ToolRefused, type RunId, type Tx } from '../../platform/index.ts'
import type { Grant, Level } from '../grants/index.ts'
import { goesAlong, isLetGo } from './leaving.ts'
import { linksIn, shown, strangeFieldIn, type Collection, type Link, type Shown } from './links.ts'
import type { AgentTool, Parts } from './types.ts'

const FACTORY_KINDS = [
  'requirements', 'blueprints', 'workOrders', 'workAttempts', 'workReviews', 'workDeliveries', 'specProposals', 'guidanceNotes', 'factoryPhases', 'factoryComments', 'factorySuggestions',
  'testCases', 'testRuns', 'testResults', 'feedback', 'feedbackThemes',
] as const

type FactoryKind = (typeof FACTORY_KINDS)[number]
type Kind = Collection | 'runs' | 'files' | FactoryKind
type Listing = { ids?: readonly string[]; fields?: readonly string[]; issue?: string }
type Sources = Pick<Parts, 'records' | 'runs'>
type OpenSources = Parts['records']['openRunSources']
type Watch = Awaited<ReturnType<Parts['records']['watchWrites']>>
type Written = Awaited<ReturnType<Watch['written']>>[number]
type Tried = ReturnType<Watch['tried']>[number]

export type Named = Readonly<Partial<Record<Kind, readonly string[]>>>

export type NewId = <C extends string>(collection: C, ...place: C extends 'issues' ? [{ team: string | null }] : C extends 'projects' ? [{ name: string }] : []) => Promise<string>

type Decided = {
  grant: Grant
  keep<T>(items: readonly T[], named: (item: T) => Named): Promise<T[]>
}

export type Scope = Decided & {
  list<C extends Collection>(collection: C, options?: Listing): Promise<Shown<C>[]>
}

export type WriteScope = Decided & {
  require(before: Named): Promise<void>
  change<T>(before: Named, write: (newId: NewId) => Promise<T>): Promise<T>
}

export const MISSING = 'There is nothing like that here, or this connection can’t open it.'
const MADE_BEFORE = 'This request_id already made something, so nothing was changed. Look first whether it is already there. If it is not, call again with a new request_id.'
const CHANGED = 'Somebody changed this at the same moment, so nothing was changed. Read it again, then call again.'
const TOO_LARGE = 'This is too large to save, so nothing was changed. Split it in two.'
const NOT_ALLOWED = 'This change is not allowed here, so nothing was changed.'

const NO_REPOSITORY = 'This connection may not use this repository, so nothing was changed. A person can choose its repositories in Settings, under Connected agents.'

const LEVELS: Record<Level, number> = { read: 0, suggest: 1, act: 2, full: 3 }
const COLLECTIONS: readonly Collection[] = ['issues', 'documents', 'projects']
const PLACED: readonly Kind[] = [...COLLECTIONS, 'runs']
const KINDS: ReadonlySet<string> = new Set<Kind>([...PLACED, 'files', ...FACTORY_KINDS])
const HOLDERS = { issue: 'issues', project: 'projects', document: 'documents', feedback: 'feedback', testResult: 'testResults' } as const satisfies Record<string, Kind>
const ALONGSIDE = new Set(['agentRuns', 'agentSessions', 'documentVersions', 'inbox'])
const LETTERS = '0123456789abcdefghjkmnpqrstvwxyz'

export const isOffered = (tool: { app: AgentTool['app']; level: AgentTool['level'] }, grant: Grant): boolean => LEVELS[grant.level] >= LEVELS[tool.level] - (tool.level === 'full' ? 1 : 0) && (tool.app === 'office' || grant.workspace === grant.person || !!grant.factory)

export const mayUse = ({ repositories }: Pick<Grant, 'repositories'>, repository: string): boolean => repositories === 'all' || repositories.includes(repository)

export function requireRepository(grant: Pick<Grant, 'repositories'>, repository: string): void {
  if (!mayUse(grant, repository)) throw new ToolRefused(NO_REPOSITORY)
}

const isCollection = (name: string): name is Collection => COLLECTIONS.some(one => one === name)
const keyOf = (collection: string, id: unknown) => `${collection}\0${String(id)}`
export const namesNothing = (names: Named) => Object.values(names).every(ids => !ids.length)

export function namedWith(before: Named, about: Readonly<Record<string, readonly string[]>>): Named {
  const unknown = Object.keys(about).find(kind => !KINDS.has(kind))
  if (unknown !== undefined) throw new Error(`An action asked about ${unknown}, about which a connection can’t be asked.`)
  const kinds = new Set([...Object.keys(before), ...Object.keys(about)] as Kind[])
  return Object.fromEntries([...kinds].map(kind => [kind, [...before[kind] ?? [], ...about[kind] ?? []]]))
}

const markOf = ({ collection, id, rev }: Written) => `${keyOf(collection, id)}\0${rev}`

const keysOf = (names: Named) => Object.entries(names).flatMap(([kind, ids]) => ids.map(id => keyOf(kind, id)))
const unnamedWrite = (collection: string) => new Error(`A change of an agent wrote to ${collection} without naming the record first or taking its new id from the path.`)

function newLinks(collection: Collection, data: Written['data'], before: Written['data']): Link[] {
  const earlier = new Set(linksIn(collection, before).map(link => keyOf(...link)))
  return linksIn(collection, data).filter(link => !earlier.has(keyOf(...link)))
}

export function createNewIds(grant: Pick<Grant, 'id'>, requestId: string): (collection: string) => string {
  const made = new Map<string, number>()
  return collection => {
    const n = made.get(collection) ?? 0
    made.set(collection, n + 1)
    const bytes = createHash('sha256').update(JSON.stringify(['legan.mcp.record', 1, grant.id, requestId, collection, n])).digest()
    return `new_${[...bytes.subarray(0, 26)].map(byte => LETTERS[byte % 32]).join('')}`
  }
}

async function projectsOf(records: Sources['records'], tx: Tx, workspace: Grant['workspace'], orders: readonly unknown[]): Promise<ReadonlyMap<string, unknown>> {
  const ids = orders.filter(id => typeof id === 'string')
  const rows = ids.length ? await records.list<string>(workspace, 'workOrders', { ids, fields: ['project'], tx }) : []
  return new Map(rows.map(({ id, data }) => [id, data?.['project']]))
}

function refusalOf({ outcome }: Tried): string | null {
  if (outcome.status === 'applied') return null
  if (outcome.status === 'conflict') return CHANGED
  if (outcome.reason === 'too_large') return TOO_LARGE
  return outcome.reason === 'not_found' || outcome.reason === 'deleted' ? MISSING : NOT_ALLOWED
}

function deciderIn({ records, runs }: Sources, tx: Tx, grant: Grant) {
  const { workspace, projects } = grant
  const isChosen = projects !== 'all'

  async function lookAt({ issues, documents, projects: asked }: Record<Collection, readonly string[]>) {
    const listed = isChosen ? projects : asked
    const isReadable = await records.openRunSources(tx, grant, [...new Set([...issues, ...documents, ...asked, ...listed])])
    const places = new Set(listed.filter(id => isReadable(id, 'projects')))
    const [privateIssues, privateDocuments] = [await records.closedIssues(workspace, issues, { tx }), await records.closedDocuments(workspace, documents, { tx })]
    const inPlace = async (collection: 'issues' | 'documents', ids: readonly string[]) => {
      if (!isChosen || !ids.length) return new Set(ids)
      const rows = await records.list<string>(workspace, collection, { ids, fields: ['project'], tx })
      return new Set(rows.flatMap(({ id, data }) => (places.has(String(data?.['project'])) ? [id] : [])))
    }
    const [placedIssues, placedDocuments] = [await inPlace('issues', issues), await inPlace('documents', documents)]
    const open: Record<Collection, ReadonlySet<string>> = {
      issues: new Set(issues.filter(id => isReadable(id, 'issues') && !privateIssues.has(id) && placedIssues.has(id))),
      documents: new Set(documents.filter(id => isReadable(id, 'documents') && placedDocuments.has(id))),
      projects: places,
    }
    return { isReadable, open }
  }

  const sourcesInside: OpenSources = async (_tx, _reader, sources) => {
    const mark = records.projectSource('')
    const idOf = (source: string) => (source.startsWith(mark) ? source.slice(mark.length) : source)
    const ids = [...new Set(sources.map(idOf))]
    const { isReadable, open } = await lookAt({ issues: ids, documents: ids, projects: ids })
    return (source, ...as) => {
      const id = idOf(source)
      const kinds = id === source ? as : (['projects'] as const)
      return isReadable(id, ...kinds) && (kinds.length ? kinds : COLLECTIONS).every(kind => !isReadable(id, kind) || open[kind].has(id))
    }
  }

  async function openRuns(asked: readonly string[]) {
    const ids = asked as readonly RunId[]
    if (!ids.length) return new Set<string>()
    const [readable, closed] = [await runs.openRuns(tx, grant, ids, isChosen ? sourcesInside : undefined), await runs.closedRuns(workspace, ids, { tx })]
    return new Set<string>(ids.filter(id => readable.has(id) && !closed.has(id)))
  }

  async function projectsBehind(asked: (kind: FactoryKind) => readonly string[]): Promise<ReadonlyMap<string, unknown>> {
    const found = new Map<string, unknown>()
    const orders = new Map<string, unknown>()
    for (const kind of FACTORY_KINDS) {
      const ids = asked(kind)
      if (!ids.length) continue
      for (const { id, data } of await records.list<string>(workspace, kind, { ids, fields: ['project', 'order'], tx })) {
        if (typeof data?.['project'] === 'string') found.set(keyOf(kind, id), data['project'])
        else orders.set(keyOf(kind, id), data?.['order'])
      }
    }
    const placed = await projectsOf(records, tx, workspace, [...orders.values()])
    for (const [key, order] of orders) found.set(key, placed.get(String(order)))
    return found
  }

  async function openOf(names: readonly Named[]): Promise<Record<Kind, ReadonlySet<string>>> {
    const all = (kind: Kind) => [...new Set(names.flatMap(one => one[kind] ?? []))]
    const files = all('files')
    const holders = files.length ? await records.fileHolders(tx, grant, files) : new Map<string, []>()
    const held = [...holders].flatMap(([file, on]) => on.map(({ kind, id }) => ({ file, kind: HOLDERS[kind], id })))
    const asked = (kind: Kind) => [...new Set([...all(kind), ...held.flatMap(one => (one.kind === kind ? [one.id] : []))])]
    const behind = await projectsBehind(asked)
    const { open } = await lookAt({ issues: asked('issues'), documents: asked('documents'), projects: [...new Set([...asked('projects'), ...[...behind.values()].filter(id => typeof id === 'string')])] })
    const visible = new Set([...behind.values()].filter((id): id is string => typeof id === 'string' && open.projects.has(id)))
    if (visible.size && grant.person !== workspace && !await records.mayUseFactory(tx, grant, [...visible])) {
      for (const id of visible) if (!await records.mayUseFactory(tx, grant, [id])) visible.delete(id)
    }
    const drafts = Object.fromEntries(FACTORY_KINDS.map(kind => [kind, new Set(asked(kind).filter(id => visible.has(String(behind.get(keyOf(kind, id))))))])) as unknown as Record<FactoryKind, ReadonlySet<string>>
    const known = { ...open, ...drafts, runs: await openRuns(all('runs')) }
    return { ...known, files: new Set(held.flatMap(({ file, kind, id }) => (known[kind].has(id) ? [file] : []))) }
  }

  async function keep<T>(items: readonly T[], named: (item: T) => Named): Promise<T[]> {
    const asked = items.map(item => ({ item, names: named(item) }))
    const open = await openOf(asked.map(({ names }) => names))
    const kinds = Object.keys(open) as Kind[]
    return asked.flatMap(({ item, names }) => {
      const isPlaced = !isChosen || kinds.some(kind => names[kind]?.length)
      return isPlaced && kinds.every(kind => (names[kind] ?? []).every(id => open[kind].has(id))) ? [item] : []
    })
  }

  async function linksOpen(links: readonly Link[]): Promise<(link: Link) => boolean> {
    const idsOf = (collection: Collection) => links.flatMap(([kind, id]) => (kind === collection ? [id] : []))
    const open = await openOf([{ issues: idsOf('issues'), documents: idsOf('documents'), projects: idsOf('projects') }])
    return ([kind, id]) => open[kind].has(id)
  }

  return { keep, linksOpen }
}

export function readScope(sources: Sources, tx: Tx, grant: Grant): Scope {
  const { keep, linksOpen } = deciderIn(sources, tx, grant)
  return {
    grant,
    keep,
    async list(collection, options = {}) {
      const rows = await keep(await sources.records.list(grant, collection, { ...options, tx }), ({ id }) => ({ [collection]: [id] }))
      const isOpen = await linksOpen(rows.flatMap(({ data }) => linksIn(collection, data)))
      return rows.map(row => shown(row, isOpen))
    },
  }
}

export async function writeScope(sources: Sources, tx: Tx, grant: Grant, nextId: (collection: string) => string): Promise<{ scope: WriteScope; judgeRest(runs?: readonly string[]): Promise<boolean> }> {
  const { records } = sources
  const { workspace } = grant
  const { keep, linksOpen } = deciderIn(sources, tx, grant)
  if (await records.hasWritten(tx, workspace)) throw new Error('A change of an agent wrote something before it asked for its scope.')
  const { written, tried } = await records.watchWrites(tx, workspace)
  const allNamed = new Set<string>()
  const judged = new Set<string>()
  const openTeams = new Set<string>()

  const require = async (names: readonly Named[]) => {
    if (names.length && (await keep(names, one => one)).length < names.length) throw new ToolRefused(MISSING)
  }

  const filesIn = (collection: string, data: Readonly<Record<string, unknown>> | null) =>
    [...records.filesIn(collection, data), ...(collection === 'projects' ? records.filesIn('documents', { body: data?.['descriptionBody'] }) : [])]

  function requireNamed(collection: string, data: Written['data'], before: Written['data'], byPerson: boolean) {
    if (byPerson && isCollection(collection)) {
      const unnamed = newLinks(collection, data, before).find(link => !allNamed.has(keyOf(...link)))
      if (unnamed) throw new Error(`A change of an agent linked ${collection} to ${unnamed[0]} without naming that record first, so a link to a missing one could be answered in other words.`)
    }
    const held = new Set(filesIn(collection, before))
    if (filesIn(collection, data).some(file => !held.has(file) && !allNamed.has(keyOf('files', file)))) throw new Error(`A change of an agent put a file into ${collection} without naming that file first.`)
  }

  function refuse(tries: readonly Tried[]) {
    for (const one of tries) {
      const refusal = refusalOf(one)
      if (!refusal) continue
      const place = 'record' in one.outcome ? one.outcome.record?.data ?? null : null
      const isNamed = [[one.collection, one.id], ['issues', place?.['issue']], ['documents', place?.['document']]].some(([kind, id]) => allNamed.has(keyOf(String(kind), id)))
      if (!isNamed && (isCollection(one.collection) || (one.byPerson && one.collection !== 'activity'))) throw unnamedWrite(one.collection)
      if (one.byPerson) requireNamed(one.collection, one.data, place, true)
      throw new ToolRefused(isNamed || !one.byPerson || refusal === TOO_LARGE ? refusal : MISSING)
    }
  }

  async function numberIn(team: string | null): Promise<string> {
    if (team !== null && !openTeams.has(team)) {
      const place = await records.openTeam(tx, grant, team)
      if (!place?.data || place.data['archived'] || !(await records.canReadProposedIssue(tx, grant, { team, project: null }))) throw new ToolRefused(MISSING)
      openTeams.add(team)
    }
    return records.nextIssueId(tx, workspace, team)
  }

  async function judge(named: ReadonlySet<string>): Promise<boolean> {
    const changes = await written()
    const rest = changes.filter(one => !judged.has(markOf(one)))
    const gone = new Set(changes.filter(({ deleted }) => deleted).map(({ collection, id }) => keyOf(collection, id)))
    const returned = new Set(rest.filter(one => !one.before && !one.isNew && one.data && isCollection(one.collection)).map(one => keyOf(one.collection, one.id)))
    const states = rest.flatMap(({ collection, data, before }) => [data, before].flatMap(state => (state ? [{ collection, state }] : [])))
    const orders = await projectsOf(records, tx, workspace, states.map(({ state }) => state['order']))
    const placeOf = (collection: string, state: Readonly<Record<string, unknown>>): Named => {
      const idIn = (field: string) => (typeof state[field] === 'string' ? [state[field]] : [])
      if (collection === 'activity') return { issues: idIn('issue'), documents: idIn('document'), runs: idIn('run') }
      const project = state['project'] ?? (collection === 'updates' && state['kind'] === 'project' ? state['target'] : undefined) ?? orders.get(String(state['order']))
      if (typeof project !== 'string') throw new Error(`A change of an agent wrote to ${collection}, which has no place that a connection could be asked about.`)
      return { projects: [project] }
    }
    const letGo = new Set(rest.flatMap(one => (isLetGo(one, gone) ? [keyOf(one.collection, one.id)] : [])))
    const names: Named[] = [...named].flatMap(key => {
      const [kind, id] = key.split('\0') as [Kind, string]
      return !PLACED.includes(kind) || gone.has(key) || letGo.has(key) ? [] : [{ [kind]: [id] }]
    })
    const links: Link[] = []
    for (const { collection, id, data, before, isNew, byPerson, deleted } of rest) {
      const isWork = isCollection(collection)
      const comesBack = returned.size && (goesAlong({ collection, id, data: before, before: data }, returned) ||
        (!before && ['activity', 'agentSessions', 'runs', 'reviews', 'inbox'].includes(collection) && returned.has(keyOf('issues', data?.['issue']))))
      if (comesBack) continue
      const strange = isWork || byPerson ? strangeFieldIn(collection, data, before) : undefined
      if (strange) throw new Error(`A change of an agent wrote the field ${strange} of ${collection}, about which a connection can’t be asked.`)
      if (byPerson || isWork || collection === 'activity') requireNamed(collection, data, before, byPerson)
      const isNamed = allNamed.has(keyOf(collection, id))
      if (isWork && !isNamed && (byPerson || !isNew)) throw unnamedWrite(collection)
      if (isWork) {
        if (!deleted && !named.has(keyOf(collection, id))) names.push({ [collection]: [id] })
        links.push(...newLinks(collection, data, before))
      } else if (goesAlong({ collection, id, data, before }, gone)) {
        continue
      } else if (ALONGSIDE.has(collection) && !byPerson) {
        if (collection === 'agentRuns' && isNew) names.push({ runs: [id] })
      } else {
        if (isNew && byPerson && !isNamed) throw new ToolRefused(MISSING)
        for (const state of [data, before]) if (state && !gone.has(keyOf('issues', state['issue']))) names.push(placeOf(collection, state))
      }
    }
    await require(names)
    if (links.length && !links.every(await linksOpen(links))) throw new ToolRefused(MISSING)
    for (const one of rest) judged.add(markOf(one))
    return changes.length > 0
  }

  const scope: WriteScope = {
    grant,
    keep,
    async require(before) {
      await require(namesNothing(before) ? [] : [before])
      for (const key of keysOf(before)) allNamed.add(key)
    },
    async change(before, write) {
      await records.mutate(workspace, 'server:mcp', [], { tx })
      const named = new Set(keysOf(before))
      if (named.size) await require([before])
      const earlier = judged.size
      const made = await write(async (collection: string, place?: { team: string | null } | { name: string }) => {
        const id = !place ? nextId(collection) : 'team' in place ? await numberIn(place.team) : await records.forAgents.nextProjectId(tx, workspace, place.name)
        if (!place && !(await records.isFree(tx, workspace, collection, id))) throw new ToolRefused(MADE_BEFORE)
        for (const names of [named, allNamed]) names.add(keyOf(collection, id))
        return id
      })
      for (const key of named) allNamed.add(key)
      refuse(tried())
      await judge(named)
      if (!named.size && judged.size === earlier) throw new Error('A change of an agent named nothing and wrote nothing that could be asked about.')
      return made
    },
  }
  return {
    scope,
    async judgeRest(runs = []) {
      refuse(tried().filter(({ byPerson }) => byPerson))
      return judge(new Set(runs.map(id => keyOf('runs', id))))
    },
  }
}
