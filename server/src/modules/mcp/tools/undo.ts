import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { ToolRefused, type Tx } from '../../../platform/index.ts'
import { WORKSPACE_LIMITS, type Mutation } from '../../workspace/index.ts'
import { linksIn, type Collection } from '../links.ts'
import { MISSING, type WriteScope } from '../scope.ts'
import type { AgentTool, Outcome, ToolParts, WriteTool } from '../types.ts'

type Sources = Pick<ToolParts, 'records' | 'documents' | 'factory'>
type Touched = Outcome['records'][number]
type Values = Record<string, unknown>
type Action = { tool: string; outcome: Outcome; recent: boolean; undone_at: Date | null }

export const recent = "done_at > clock_timestamp() - interval '24 hours'"
const input = { target: z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/).describe('The original request_id.') }
const collections: ReadonlyMap<string, Collection> = new Map([['save_issue', 'issues'], ['save_project', 'projects'], ['save_document', 'documents']])
const fields = {
  issues: ['title', 'description', 'priority', 'status', 'assignee', 'parent', 'project', 'labels', 'due', 'dueFull', 'dueDate', 'dueSort'],
  projects: ['name', 'summary', 'description', 'descriptionBody', 'team', 'lead', 'members', 'milestones', 'health', 'start', 'target', 'labels', 'priority', 'status'],
  documents: ['title', 'body'],
}
const label = (field: string) => field.startsWith('due') ? 'due' : field === 'descriptionBody' ? 'description' : field
const names = [...new Set([...Object.values(fields).flat().map(label), 'update'])]
const facts = Object.fromEntries(names.map(name => [name, 'boolean' as const]))
const later = 'There is new work here. Keep it and make any changes on the page.'

export function instead(tool: string): string | null {
  if (collections.has(tool)) return null
  if (tool === 'undo') return 'An undo is final. Make a new change.'
  if (tool.includes('deliver')) return 'Close the pull request on its page.'
  if (tool.includes('review')) return 'Ask for a new review.'
  if (tool.includes('approve')) return 'Revise the blueprint and ask for approval again.'
  if (tool.includes('build')) return 'Stop the build if it is still running.'
  if (tool.includes('run') || tool === 'start_work') return 'Stop the run if it is still going.'
  return 'Make a new change on the page instead.'
}

export function summary({ records, facts: left }: Outcome) {
  const skipped = names.filter(name => left[name])
  const changed = records.length
  const said = changed ? 'Undone.' : 'Nothing changed.'
  return { text: skipped.length ? `${said} Kept later changes to ${skipped.join(', ')}.` : said, data: { changed, skipped } }
}

function reverted(collection: Collection, { earlier, written, current }: Record<'earlier' | 'written' | 'current', Values>, skipped: Set<string>) {
  const data: Values = {}
  const groups = Map.groupBy(fields[collection], label)
  for (const [name, group] of groups) {
    if (group.every(field => isDeepStrictEqual(earlier[field], written[field]))) continue
    if (group.some(field => !isDeepStrictEqual(current[field], written[field]))) skipped.add(name)
    else for (const field of group) if (!isDeepStrictEqual(earlier[field], written[field])) data[field] = earlier[field]
  }
  return data
}

export async function reverse({ records, documents, factory }: Sources, tx: Tx, scope: WriteScope, key: string, target: string): Promise<Outcome> {
  const { grant } = scope
  const { workspace, person } = grant
  const { rows: [action] } = await tx.query<Action>(
    `select tool, outcome, ${recent} recent, undone_at from mcp_actions
     where grant_id = $1 and request_id = $2 and account_id = $3 and person_id = $4 and done_at is not null for update`,
    [grant.id, target, workspace, person],
  )
  if (!action) throw new ToolRefused(MISSING)
  const { tool, outcome } = action
  const collection = collections.get(tool)
  const [first] = outcome.records
  if (!collection || !first) throw new ToolRefused(instead(tool) ?? MISSING)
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
    const batch: Mutation[] = []
    const add = (mutation: Omit<Mutation, 'mutationId' | 'op'> & { op: 'patch' | 'delete'; baseRev: number }) => {
      batch.push({ ...mutation, mutationId: `${key}:${batch.length}` })
    }
    if (first.before === null) {
      const record = await records.get(workspace, collection, first.id, { tx })
      if (!record || record.rev !== first.after || await records.forAgents.hasWork(tx, workspace, collection, first.id)) throw new ToolRefused(later)
      if (collection === 'issues') {
        const entries = await records.list(workspace, 'activity', { issue: first.id, tx })
        const [entry] = entries
        if (entries.length !== 1 || !entry || entry.rev !== 1 || entry.data?.kind !== 'event' || entry.data.text !== 'created the issue') throw new ToolRefused(later)
        add({ collection: 'activity', id: entry.id, op: 'delete', baseRev: entry.rev })
      }
      add({ collection, id: first.id, op: 'delete', baseRev: record.rev })
    } else {
      const history = await records.forAgents.compareAt(tx, workspace, collection, changes, fields[collection])
      if (history.length !== changes.length) throw new ToolRefused(MISSING)
      for (const past of history) {
        const data = reverted(collection, past, skipped)
        if (!Object.keys(data).length) continue
        const { id, rev } = past
        const links = linksIn(collection, data)
        const files = records.filesIn(collection === 'projects' ? 'documents' : collection, collection === 'projects' ? { body: data['descriptionBody'] } : data)
        if (links.length || files.length) await scope.require({
          issues: links.flatMap(([kind, ref]) => kind === 'issues' ? [ref] : []),
          documents: links.flatMap(([kind, ref]) => kind === 'documents' ? [ref] : []),
          projects: links.flatMap(([kind, ref]) => kind === 'projects' ? [ref] : []), files,
        })
        if (typeof data['parent'] === 'string' && await records.forAgents.isAtOrUnder(tx, workspace, data['parent'], id)) throw new ToolRefused(later)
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
      const results = await records.mutate<string>(grant, 'browser', batch.slice(at, at + size), { tx })
      for (const saved of results) {
        if (saved.status !== 'applied') throw new ToolRefused(MISSING)
        const { id, collection: place, rev } = saved.record
        if (place !== 'activity') touched.push({ kind: place === 'updates' ? 'update' : first.kind, id, before: rev - 1, after: rev })
      }
    }
    return { records: touched, facts: Object.fromEntries([...skipped].map(name => [name, true])) }
  })
  const { rowCount } = await tx.query(`update mcp_actions set undone_at = clock_timestamp() where grant_id = $1 and request_id = $2 and ${recent}`, [grant.id, target])
  if (!rowCount) throw new ToolRefused(MISSING)
  return result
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
