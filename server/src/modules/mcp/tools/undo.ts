import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { ToolRefused, type Tx } from '../../../platform/index.ts'
import { WORKSPACE_LIMITS, type Mutation } from '../../workspace/index.ts'
import { MOST_MILESTONES, projectFits } from '../kinds/choosing.ts'
import { createNames } from '../kinds/names.ts'
import { linksIn, type Collection } from '../links.ts'
import { MISSING, type WriteScope } from '../scope.ts'
import type { AgentTool, Outcome, ToolParts, WriteTool } from '../types.ts'
import { LOGGED, LOST } from './remove.ts'

type Sources = Pick<ToolParts, 'records' | 'documents' | 'factory' | 'runs'>
type Touched = Outcome['records'][number]
type Values = Record<string, unknown>
type Action = { tool: string; outcome: Outcome; recent: boolean; undone_at: Date | null }

export const recent = "done_at > clock_timestamp() - interval '24 hours'"
const input = { target: z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/, 'must be 1 to 64 letters, digits or _ . : -').describe('The original request_id.') }
const collections: ReadonlyMap<string, Collection> = new Map([['save_issue', 'issues'], ['save_project', 'projects'], ['save_document', 'documents']])
const fields = {
  issues: ['title', 'description', 'priority', 'status', 'assignee', 'parent', 'project', 'labels', 'due', 'dueFull', 'dueDate', 'dueSort'],
  projects: ['name', 'summary', 'description', 'descriptionBody', 'team', 'lead', 'members', 'milestones', 'health', 'start', 'target', 'labels', 'priority', 'status'],
  documents: ['title', 'body'],
}
const label = (field: string) => field.startsWith('due') ? 'due' : field === 'descriptionBody' ? 'description' : field
const categories = {
  favorites: 'favorites', pins: 'pins', initiatives: 'initiatives', resources: 'resources', visibility: 'visibility', pinnedToTeam: 'team pins',
  activity: 'comments', agentSessions: 'threads', runs: 'chats', inbox: 'inbox', reviews: 'reviews', drafts: 'drafts', updates: 'updates',
  library: 'library', deletedDocuments: 'recently deleted',
}
const names = [...new Set([...Object.values(fields).flat().map(label), 'update', ...Object.keys(categories)])]
const shown = (name: string) => Object.hasOwn(categories, name) ? categories[name as keyof typeof categories] : name
const unavailableKey = (name: string) => 'unavailable_' + name
const reasons = (skipped: Set<string>, unavailable: Set<string>) =>
  Object.fromEntries([...skipped, ...[...unavailable].map(unavailableKey)].map(name => [name, true]))
const facts = Object.fromEntries([...names, ...names.map(unavailableKey), 'threads'].map(name => [name, 'boolean' as const]))
const later = 'There is new work here. Keep it and make any changes on the page.'

const onPage = 'Make a new change on the page instead.'
const finals: ReadonlyMap<string, { label: string; next: string }> = new Map([
  ['approve_blueprint', { label: 'Approved a blueprint', next: 'Revise the blueprint and ask for approval again.' }],
  ['review_work', { label: 'Reviewed a build', next: 'Ask for a new review.' }],
  ['deliver_work', { label: 'Delivered a pull request', next: 'Close the pull request on its page.' }],
  ['start_work', { label: 'Started work', next: 'Stop the work if it is still going.' }],
  ['run_checks', { label: 'Ran internet checks', next: 'Look at the results on the attempt’s page.' }],
  ['go_on', { label: 'Released a hold', next: 'Stop the builds that started if you don’t want them.' }],
  ['stop_work', { label: 'Stopped work', next: 'Start the work again if you still need it.' }],
  ['answer_question', { label: 'Answered a question', next: onPage }],
  ['save_record', { label: 'Saved a Factory record', next: onPage }],
  ['set_order', { label: 'Changed a work order', next: onPage }],
  ['suggest_text', { label: 'Suggested text', next: onPage }],
  ['suggest_record', { label: 'Suggested a change', next: onPage }],
  ['take_back', { label: 'Withdrew a suggestion', next: onPage }],
  ['comment', { label: 'Added a comment', next: onPage }],
  ['undo', { label: 'Undid a change', next: 'An undo is final. Make a new change.' }],
])

export const finalOf = (tool: string): { label: string; next: string } | null =>
  collections.has(tool) || tool === 'delete' ? null : finals.get(tool) ?? { label: 'Made a change', next: onPage }

export function summary({ records, facts: left }: Outcome) {
  const kept = names.filter(name => left[name]).map(shown)
  const unavailable = names.filter(name => left[unavailableKey(name)]).map(shown)
  const skipped = names.filter(name => left[name] || left[unavailableKey(name)]).map(shown)
  const changed = records.length
  const said = left['threads'] ? `Undone. ${LOST}` : changed ? 'Undone.' : 'Nothing changed.'
  const words = [said]
  if (kept.length) words.push(`Kept later changes to ${kept.join(', ')}.`)
  if (unavailable.length) words.push(`Left ${unavailable.join(', ')} unchanged because the old choice no longer fits.`)
  return { text: words.join(' '), data: { changed, skipped } }
}

function reverted(collection: Collection, { earlier, written, current, later: changed }: Record<'earlier' | 'written' | 'current', Values> & { later: string[] }, skipped: Set<string>) {
  const data: Values = {}
  const groups = Map.groupBy(fields[collection], label)
  for (const [name, group] of groups) {
    if (group.every(field => isDeepStrictEqual(earlier[field], written[field]))) continue
    if (group.some(field => changed.includes(field) || !isDeepStrictEqual(current[field], written[field]))) skipped.add(name)
    else for (const field of group) if (!isDeepStrictEqual(earlier[field], written[field])) data[field] = earlier[field]
  }
  return data
}

async function keepValid(records: Sources['records'], tx: Tx, scope: WriteScope, id: string, team: unknown, data: Values, skipped: Set<string>) {
  const keep = (field: string) => {
    delete data[field]
    skipped.add(field)
  }
  const { grant } = scope
  const { project, parent, labels, milestones } = data
  if (typeof project === 'string') {
    const open = await scope.keep([project], ref => ({ projects: [ref] }))
    const row = open.length && await records.get(grant.workspace, 'projects', project, { tx })
    if (!row || !projectFits(team, row.data?.team)) keep('project')
  }
  if (typeof parent === 'string' && (!(await scope.keep([parent], ref => ({ issues: [ref] }))).length || await records.forAgents.isAtOrUnder(tx, grant.workspace, parent, id))) keep('parent')
  if (Array.isArray(labels) && labels.length) {
    const known = await createNames(records).namesIn(tx, grant, 'labels')
    if (labels.some(ref => !known.has(ref))) keep('labels')
  }
  if (Array.isArray(milestones) && milestones.length > MOST_MILESTONES) keep('milestones')
}

const places = new Map(Object.entries(LOGGED).map(([place, kind]) => [kind, place]))
const isPlace = (place: string): place is Collection => place === 'issues' || place === 'projects' || place === 'documents'

async function restore({ records, factory }: Sources, tx: Tx, scope: WriteScope, key: string, outcome: Outcome): Promise<Outcome> {
  const { grant } = scope
  const first = outcome.records[0]
  if (!first || grant.level !== 'full' || (first.kind === 'project' && grant.projects !== 'all')) throw new ToolRefused(MISSING)
  if (first.kind === 'project') await factory.lock(tx, grant.workspace)
  const changes = outcome.records.map(({ kind, id, before, after }) => {
    const collection = places.get(kind)
    if (!collection || !after) throw new ToolRefused(MISSING)
    return { collection, id, before, after }
  })
  const returning = await records.forAgents.returning(tx, grant, changes, key)
  if (!returning) throw new ToolRefused('This deletion no longer matches the record or its history.')
  const { batch } = returning
  const named = { issues: new Set<string>(), documents: new Set<string>(), projects: new Set<string>(), files: new Set<string>() }
  const root = batch[0]!
  for (const { collection, id, data } of batch) {
    if (isPlace(collection)) {
      named[collection].add(id)
      for (const [kind, link] of linksIn(collection, data ?? null)) named[kind].add(link)
    }
    for (const file of records.filesIn(collection, data ?? null)) named.files.add(file)
    if (collection === 'projects') for (const file of records.filesIn('documents', { body: data?.['descriptionBody'] })) named.files.add(file)
  }
  const before = Object.fromEntries(Object.entries(named).map(([kind, ids]) => [kind, [...ids].filter(id => kind !== root.collection || id !== root.id)]))
  return scope.change(before, async () => {
    const size = WORKSPACE_LIMITS.mutationsPerBatch
    for (let at = 0; at < batch.length; at += size) {
      const saved = await records.mutate<string>(grant, 'browser', batch.slice(at, at + size), { tx, restoring: true })
      if (saved.some(one => one.status !== 'applied')) throw new ToolRefused(MISSING)
    }
    const touched = (await returning.restored()).map(({ collection, ...one }) => ({ kind: LOGGED[collection]!, ...one }))
    await scope.require({ [root.collection]: [root.id] })
    return { records: touched, facts: { threads: !!outcome.facts['threads'], ...reasons(returning.skipped, returning.unavailable) } }
  })
}

export async function reverse(parts: Sources, tx: Tx, scope: WriteScope, key: string, target: string): Promise<Outcome> {
  const { grant } = scope
  const { records, documents, factory, runs } = parts
  const { workspace, person } = grant
  const { rows: [action] } = await tx.query<Action>(
    `select tool, outcome, ${recent} recent, undone_at from mcp_actions
     where grant_id = $1 and request_id = $2 and account_id = $3 and person_id = $4 and done_at is not null for update`,
    [grant.id, target, workspace, person],
  )
  if (!action) throw new ToolRefused(MISSING)
  const { tool, outcome } = action
  const finish = async (result: Outcome) => {
    const { rowCount } = await tx.query(`update mcp_actions set undone_at = clock_timestamp() where grant_id = $1 and request_id = $2 and ${recent}`, [grant.id, target])
    if (!rowCount) throw new ToolRefused(MISSING)
    return result
  }
  if (tool === 'delete') {
    if (!action.recent || action.undone_at) throw new ToolRefused(MISSING)
    return finish(await restore(parts, tx, scope, key, outcome))
  }
  const collection = collections.get(tool)
  const [first] = outcome.records
  if (!collection || !first) throw new ToolRefused(finalOf(tool)?.next ?? MISSING)
  const changes = outcome.records.filter(one => one.kind === first.kind)
  const ids = changes.map(one => one.id)
  const named = { [collection]: ids }
  await scope.require(named)
  if (!action.recent) throw new ToolRefused('More than 24 hours have passed. Make a new change instead.')
  if (action.undone_at) throw new ToolRefused('Already undone.')
  if (first.before === null) await factory.lock(tx, workspace)
  if (collection === 'documents') await documents.forAgents.hold(tx, grant, first.id)
  const result = await scope.change(named, async () => {
    const touched: Touched[] = []
    const skipped = new Set<string>()
    const unavailable = new Set<string>()
    const batch: Mutation[] = []
    const add = (mutation: { collection: string; id: string; op: 'patch' | 'delete'; baseRev: number; data?: Values }) => {
      batch.push({ ...mutation, mutationId: `${key}:${batch.length}` })
    }
    if (first.before === null) {
      if (collection === 'issues' && (await runs.workOn(tx, workspace, { issue: first.id })).length) throw new ToolRefused(later)
      if (collection === 'projects' && ((await runs.workOn(tx, workspace, { project: first.id })).length || (await factory.buildsIn(tx, workspace, first.id)).length)) throw new ToolRefused(later)
      const record = await records.get(workspace, collection, first.id, { tx })
      if (!record || record.rev !== first.after || await records.forAgents.hasWork(tx, workspace, collection, first.id)) throw new ToolRefused(later)
      if (collection === 'issues') {
        const entries = await records.list<string>(workspace, 'activity', { issue: first.id, tx })
        const [entry] = entries
        if (entries.length !== 1 || !entry || entry.rev !== 1 || entry.data?.['kind'] !== 'event' || entry.data['text'] !== 'created the issue') throw new ToolRefused(later)
        add({ collection: 'activity', id: entry.id, op: 'delete', baseRev: entry.rev })
      }
      add({ collection, id: first.id, op: 'delete', baseRev: record.rev })
    } else {
      const history = await records.forAgents.compareAt(tx, workspace, collection, changes, fields[collection])
      if (history.length !== changes.length) throw new ToolRefused(MISSING)
      for (const past of history) {
        const data = reverted(collection, past, skipped)
        await keepValid(records, tx, scope, past.id, past.current['team'], data, unavailable)
        if (!Object.keys(data).length) continue
        const { id, rev } = past
        const links = linksIn(collection, data)
        const files = records.filesIn(collection === 'projects' ? 'documents' : collection, collection === 'projects' ? { body: data['descriptionBody'] } : data)
        if (links.length || files.length) await scope.require({
          issues: links.flatMap(([kind, ref]) => kind === 'issues' ? [ref] : []),
          documents: links.flatMap(([kind, ref]) => kind === 'documents' ? [ref] : []),
          projects: links.flatMap(([kind, ref]) => kind === 'projects' ? [ref] : []), files,
        })
        if (collection === 'documents') touched.push({ kind: first.kind, id, before: Number(rev), after: await documents.forAgents.undo(tx, grant, id, data) })
        else add({ collection, id, op: 'patch', baseRev: Number(rev), data })
      }
      const update = outcome.records.find(one => one.kind === 'update')
      if (update) {
        const current = await records.get(workspace, 'updates', update.id, { tx })
        if (current && current.rev === update.after) add({ collection: 'updates', id: current.id, op: 'delete', baseRev: current.rev })
        else skipped.add('update')
      }
    }
    const size = WORKSPACE_LIMITS.mutationsPerBatch
    for (let at = 0; at < batch.length; at += size) {
      const results = await records.mutate<string>(grant, 'browser', batch.slice(at, at + size), { tx, restoring: true })
      for (const saved of results) {
        if (saved.status !== 'applied') throw new ToolRefused(MISSING)
        const { id, collection: place, rev } = saved.record
        if (place !== 'activity') touched.push({ kind: place === 'updates' ? 'update' : first.kind, id, before: rev - 1, after: rev })
      }
    }
    return { records: touched, facts: reasons(skipped, unavailable) }
  })
  return finish(result)
}

export function undoTools(parts: Sources): readonly AgentTool[] {
  const undo: WriteTool<typeof input> = {
    name: 'undo', title: 'Undo a change', words: 'Undo your issue, project or document change from the last 24 hours. Later edits stay.',
    app: 'office', level: 'act', writes: true, destructive: true, idempotent: true, input, facts,
    write: ({ target }, call) => call.save((tx, scope) => reverse(parts, tx, scope, call.key, target)),
    answer: async outcome => summary(outcome),
  }
  return [undo]
}
