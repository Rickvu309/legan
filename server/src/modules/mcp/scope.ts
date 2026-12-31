import { createHash } from 'node:crypto'
import { ToolRefused, type RunId, type Tx } from '../../platform/index.ts'
import type { Grant, Level } from '../grants/index.ts'
import { linksIn, shown, type Collection, type Link, type Shown } from './links.ts'
import type { AgentTool, Parts } from './types.ts'

type Kind = Collection | 'runs'
type Listing = { ids?: readonly string[]; fields?: readonly string[]; issue?: string }
type Sources = Pick<Parts, 'records' | 'runs'>
type OpenSources = Parts['records']['openRunSources']
type Written = Awaited<ReturnType<Awaited<ReturnType<Parts['records']['watchWrites']>>>>[number]

export type Named = Readonly<Partial<Record<Kind, readonly string[]>>>

export type NewId = <C extends string>(collection: C, ...place: C extends 'issues' ? [{ team: string | null }] : []) => Promise<string>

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
const MADE_BEFORE = 'This request_id already made something, so nothing was changed. Choose a new request_id for a new call.'

const LEVELS: Record<Level, number> = { read: 0, suggest: 1, act: 2, full: 3 }
const COLLECTIONS: readonly Collection[] = ['issues', 'documents', 'projects']
const KINDS: readonly Kind[] = [...COLLECTIONS, 'runs']
const ALONGSIDE = new Set(['agentRuns', 'agentSessions', 'documentVersions', 'inbox'])
const LETTERS = '0123456789abcdefghjkmnpqrstvwxyz'

export const isOffered = (tool: AgentTool, grant: Grant): boolean => LEVELS[grant.level] >= LEVELS[tool.level] && (tool.app === 'office' || grant.workspace === grant.person)

const isCollection = (name: string): name is Collection => COLLECTIONS.some(one => one === name)
const keyOf = (collection: string, id: unknown) => `${collection}\0${String(id)}`
const markOf = ({ collection, id, rev }: Written) => `${keyOf(collection, id)}\0${rev}`

export function createNewIds(grant: Pick<Grant, 'id'>, requestId: string): (collection: string) => string {
  const made = new Map<string, number>()
  return collection => {
    const n = made.get(collection) ?? 0
    made.set(collection, n + 1)
    const bytes = createHash('sha256').update(JSON.stringify(['legan.mcp.record', 1, grant.id, requestId, collection, n])).digest()
    return `new_${[...bytes.subarray(0, 26)].map(byte => LETTERS[byte % 32]).join('')}`
  }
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
      documents: new Set(documents.filter(id => isReadable(id, 'documents') && !privateDocuments.has(id) && placedDocuments.has(id))),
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

  async function openOf(names: readonly Named[]): Promise<Record<Kind, ReadonlySet<string>>> {
    const all = (kind: Kind) => [...new Set(names.flatMap(one => one[kind] ?? []))]
    const { open } = await lookAt({ issues: all('issues'), documents: all('documents'), projects: all('projects') })
    return { ...open, runs: await openRuns(all('runs')) }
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
  const written = await records.watchWrites(tx, workspace)
  const allNamed = new Set<string>()
  const judged = new Set<string>()
  const numbered: string[] = []

  const require = async (names: readonly Named[]) => {
    if (names.length && (await keep(names, one => one)).length < names.length) throw new ToolRefused(MISSING)
  }

  async function projectsOf(orders: readonly string[]): Promise<ReadonlyMap<string, unknown>> {
    const rows = orders.length ? await records.list<string>(workspace, 'workOrders', { ids: orders, fields: ['project'], tx }) : []
    return new Map(rows.map(({ id, data }) => [id, data?.['project']]))
  }

  async function numberIn(team: string | null): Promise<string> {
    const [place] = team === null ? [] : await records.list<string>(grant, 'teams', { ids: [team], tx })
    const isOpen = team === null || (!!place?.data && !place.data['archived'] && await records.canReadProposedIssue(tx, grant, { team, project: null }))
    if (!isOpen) throw new ToolRefused(MISSING)
    const id = await records.nextIssueId(tx, workspace, team, numbered)
    numbered.push(id)
    return id
  }

  async function judge(named: ReadonlySet<string>): Promise<boolean> {
    const changes = await written()
    const rest = changes.filter(one => !judged.has(markOf(one)))
    const gone = new Set(changes.filter(({ deleted }) => deleted).map(({ collection, id }) => keyOf(collection, id)))
    const states = rest.flatMap(({ collection, data, before }) => [data, before].flatMap(state => (state ? [{ collection, state }] : [])))
    const orders = await projectsOf(states.flatMap(({ state }) => (typeof state['order'] === 'string' ? [state['order']] : [])))
    const placeOf = (collection: string, state: Readonly<Record<string, unknown>>): Named => {
      const idIn = (field: string) => (typeof state[field] === 'string' ? [state[field]] : [])
      if (collection === 'activity') return { issues: idIn('issue'), documents: idIn('document'), runs: idIn('run') }
      const project = state['project'] ?? orders.get(String(state['order']))
      if (typeof project !== 'string') throw new Error(`A change of an agent wrote to ${collection}, which has no place that a connection could be asked about.`)
      return { projects: [project] }
    }
    const names: Named[] = [...named].flatMap(key => {
      const [kind, id] = key.split('\0') as [Kind, string]
      return !KINDS.includes(kind) || gone.has(key) ? [] : [{ [kind]: [id] }]
    })
    const links: Link[] = []
    for (const { collection, id, data, before, isNew, byPerson, deleted } of rest) {
      const isWork = isCollection(collection)
      const isNamed = allNamed.has(keyOf(collection, id))
      if (isWork && !isNamed && (byPerson || !isNew)) throw new Error(`A change of an agent wrote to ${collection} without naming the record first or taking its new id from the path.`)
      if (isWork) {
        if (!deleted && !named.has(keyOf(collection, id))) names.push({ [collection]: [id] })
        const earlier = new Set(linksIn(collection, before).map(link => keyOf(...link)))
        const added = linksIn(collection, data).filter(link => !earlier.has(keyOf(...link)))
        const unnamed = byPerson && added.find(link => !allNamed.has(keyOf(...link)))
        if (unnamed) throw new Error(`A change of an agent linked ${collection} to ${unnamed[0]} without naming that record first, so a link to a missing one could be answered in other words.`)
        links.push(...added)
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
    require: before => require([before]),
    async change(before, write) {
      await records.mutate(workspace, 'server:mcp', [], { tx })
      const named = new Set(Object.entries(before).flatMap(([kind, ids]) => ids.map(id => keyOf(kind, id))))
      if (named.size) await require([before])
      const earlier = judged.size
      const made = await write(async (collection: string, place?: { team: string | null }) => {
        const id = place ? await numberIn(place.team) : nextId(collection)
        if (!(await records.isFree(tx, workspace, collection, id))) throw new ToolRefused(MADE_BEFORE)
        for (const names of [named, allNamed]) names.add(keyOf(collection, id))
        return id
      })
      for (const key of named) allNamed.add(key)
      await judge(named)
      if (!named.size && judged.size === earlier) throw new Error('A change of an agent named nothing and wrote nothing that could be asked about.')
      return made
    },
  }
  return { scope, judgeRest: (runs = []) => judge(new Set(runs.map(id => keyOf('runs', id)))) }
}
