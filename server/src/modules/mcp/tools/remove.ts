import { z } from 'zod'
import { parseId, ToolRefused } from '../../../platform/index.ts'
import { MISSING, type Named } from '../scope.ts'
import type { AgentTool, Outcome, ToolParts, WriteTool } from '../types.ts'

const KINDS = ['issue', 'project', 'document'] as const
const PLACES = { issue: 'issues', project: 'projects', document: 'documents' } as const
export const LOGGED: Readonly<Record<string, string>> = {
  issues: 'issue', projects: 'project', documents: 'document', activity: 'comment', updates: 'update', agentSessions: 'thread', runs: 'chat', inbox: 'notice', reviews: 'review',
  initiatives: 'initiative', drafts: 'draft', library: 'library_item', deletedDocuments: 'bin_entry', storeValues: 'personal_list',
}
const MOST_TOUCHED = 2_000

const SOME_PROJECTS = 'This connection only reaches some projects, so it can’t delete a project: what is in it would go out of its reach. Nothing was deleted.'
const IS_FILE = 'This is a file, and no tool deletes a file. Nothing was deleted.'
const IS_SAMPLE = 'This is a sample, which would be deleted for good. Only a person can do that, on its page. Nothing was deleted.'
const WORKS = 'Work is still going on here, so nothing was deleted. Stop it or wait until it has ended, then call again.'
const OUT_OF_SIGHT = 'This connection can’t open everything that would change with it, so nothing was deleted. A person can delete it in Legan.'
const TOO_MANY = `More than ${MOST_TOUCHED.toLocaleString('en-US')} records would change with it, which is more than one call can do, so nothing was deleted. A person can delete it in Legan.`
const IN_BIN = 'A person can restore it for 30 days under Recently deleted, in Documents.'
const NO_BIN = 'It is not in a bin. For 24 hours, undo can bring it back: give it the request_id of this call.'
export const LOST = 'Messages that still waited in its threads are gone for good.'

const input = {
  kind: z.enum(KINDS),
  id: z.string().min(1).max(128),
  revision: z.int().min(1).describe('From read. Refused if it changed.'),
}
const facts = { kind: KINDS, others: 'number', bin: 'boolean', threads: 'boolean' } as const

export function removeTools({ records: { forAgents }, runs, factory }: Pick<ToolParts, 'records' | 'runs' | 'factory'>): readonly AgentTool[] {
  const remove: WriteTool<typeof input> = {
    name: 'delete', title: 'Delete', app: 'office', level: 'full', writes: true, destructive: true, idempotent: true, input, facts,
    words: 'Delete one issue, project or document, as on its page. An issue takes its comments and threads along. Refused while work goes on there.',
    write: ({ kind, id, revision }, call) => call.save(async (tx, scope) => {
      const { grant } = scope
      const { workspace } = grant
      const named: Named = { [PLACES[kind]]: [id] }
      if (kind === 'project' && grant.projects !== 'all') throw new ToolRefused(SOME_PROJECTS)
      if (kind === 'document' && parseId('file', id)) throw new ToolRefused(IS_FILE)
      if (kind === 'project') await factory.lock(tx, workspace)
      await scope.require(named)
      const leaving = await forAgents.leaving(tx, grant, PLACES[kind], id)
      if (!leaving) throw new ToolRefused(MISSING)
      const runsHere = kind === 'document' ? [] : await runs.workOn(tx, workspace, kind === 'issue' ? { issue: id } : { project: id })
      const builds = kind === 'project' ? await factory.buildsIn(tx, workspace, id) : []
      const work = [...runsHere.map(({ id: run, order }): Named => (order ? { workOrders: [order] } : { runs: [run] })), ...builds.map((order): Named => ({ workOrders: [order] }))]
      const asked = [leaving.named, ...work]
      if ((await scope.keep(asked, one => one)).length < asked.length) throw new ToolRefused(OUT_OF_SIGHT)
      if (leaving.rev !== revision) throw new ToolRefused(`This ${kind} is at revision ${leaving.rev} now, not ${revision}, so nothing was deleted. Read it again before you decide.`)
      if (leaving.isSample) throw new ToolRefused(IS_SAMPLE)
      if (work.length) throw new ToolRefused(WORKS)
      if (leaving.changes.length > MOST_TOUCHED) throw new ToolRefused(TOO_MANY)
      const touched = await scope.change(leaving.named, () => forAgents.remove(tx, grant, call.actor.agent, call.key, leaving))
      const outcome: Outcome = {
        records: touched.map(({ collection, ...one }) => ({ kind: LOGGED[collection] ?? collection, ...one })),
        facts: { kind, others: touched.length - 1, bin: leaving.isKept, threads: touched.some(({ collection }) => collection === 'agentSessions') },
      }
      return outcome
    }),
    answer: async ({ records: [record], facts: { kind, others, bin, threads } }) => ({
      text: [`Deleted ${String(kind)} ${record?.id}. Other records that changed or went with it: ${others}.`, bin ? IN_BIN : NO_BIN, ...(threads ? [LOST] : [])].join(' '),
      data: { kind, id: record?.id, others, in_bin: bin },
    }),
  }
  return [remove]
}
