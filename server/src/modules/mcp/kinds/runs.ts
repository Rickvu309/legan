import { parseId, ToolRefused } from '../../../platform/index.ts'
import type { Named, Scope } from '../scope.ts'
import type { Find, Found, Kinds, Parts } from '../types.ts'
import type { Fact } from './facts.ts'
import { NO_CASES } from './factory.ts'
import { createNames } from './names.ts'
import { pieceOf } from './pieces.ts'

const MOST_CHATS = 50
const UNTITLED = 'Untitled chat'
const ONLY_NAMED = 'The person keeps their other chats closed to agents. They can change this in Settings, under AI & agents, “Your other chats”.'
const NO_TEXT = 'The text of this run can’t be opened here.'

const inScope = (scope: Scope, ids: readonly string[]) => scope.keep([...new Set(ids)], (id): Named => ({ projects: id ? ['launch'] : [] }))

const mayAsk = ({ project, assignee }: Find) => project === null && assignee === null

export const runKinds: Kinds = ({ platform: { db }, records, runs, factory: { read: { knowsCases } } }: Pick<Parts, 'platform' | 'records' | 'runs' | 'factory'>) => {
  const { filterFor } = createNames(records)

  return [{
    kind: 'run',
    app: 'office',
    async find(asked, actor) {
      const words = asked.words.trim()
      const hits = mayAsk(asked) ? await runs.search.look(actor, words, null, MOST_CHATS) : []
      return async (scope, tx) => {
        if (await runs.search.onlyNamed(tx, actor.workspace)) {
          if (asked.kind === 'run') throw new ToolRefused(ONLY_NAMED)
          return []
        }
        const byTitle = new Set(hits.flatMap(hit => (hit.kind === 'title' ? hit.sessionId : [])))
        const chats = await runs.search.glance(tx, scope.grant, hits)
        const open = new Set(await inScope(scope, chats.flatMap(({ titleFrom, hit, last }) => [titleFrom, hit?.runId, last?.runId].flatMap(id => id ?? []))))
        const changed = await records.lastChanges(tx, actor.workspace, 'agentSessions', chats.map(({ sessionId }) => sessionId))
        const isAsked = await filterFor(tx, scope, { ...asked, words: '' }, new Map())
        return chats.flatMap(({ sessionId, title: named, titleFrom, titleOutside, hit, last }): Found[] => {
          const run = hit ?? last
          const change = changed.get(sessionId)
          const title = titleFrom && open.has(titleFrom) ? named : null
          if (!run || !change || !open.has(run.runId) || (words && !hit && !(byTitle.has(sessionId) && title !== null))) return []
          if (!isAsked({ id: run.runId, title: '', status: run.state, project: null }) || (asked.changedSince && change.at < asked.changedSince)) return []
          return [{ kind: 'run', id: run.runId, title: title ?? UNTITLED, status: run.state, project: null, changedAt: change.at.toISOString(), change: change.seq, rev: null, outside: title !== null && titleOutside }]
        })
      }
    },
    async read(asked, call, from) {
      const id = parseId('run', asked)
      if (!id) return null
      const { workspace, person } = call.actor
      const found = await db.tx(async tx => {
        const scope = await call.scopeIn(tx)
        if (await runs.search.onlyNamed(tx, workspace)) return 'closed'
        const run = (await inScope(scope, [id])).length ? await runs.get(workspace, id, { tx }) : null
        if (!run) return null
        const [chat] = await runs.search.glance(tx, scope.grant, [{ sessionId: run.sessionId, runId: id }])
        const isTitled = !!chat?.titleFrom && (await inScope(scope, [chat.titleFrom])).length > 0
        const about: { name: string; id: string; named: Named }[] = [
          ...(run.issueId ? [{ name: 'issue', id: run.issueId, named: { issues: [run.issueId] } }] : []),
          ...(run.documentId ? [{ name: 'document', id: run.documentId, named: { documents: [run.documentId] } }] : []),
          ...(run.projectId ? [{ name: 'project', id: run.projectId, named: { projects: [run.projectId] } }] : []),
        ]
        const links = (await scope.keep(about, ({ named }) => named)).map(({ name, id: linked }): [string, Fact] => [name, { id: linked }])
        const tellsCases = workspace === person && await knowsCases(tx, call.actor, run.sessionId)
        return { run, links, title: (isTitled && chat.title) || null, titleOutside: !!chat?.titleOutside, text: chat?.hit?.answer ?? null, tellsCases }
      })
      if (found === 'closed') return { rev: null, outside: false, text: `${asked}: ${ONLY_NAMED}`, data: { refused: ONLY_NAMED } }
      if (!found) return null
      const { run, links, title, titleOutside, text, tellsCases } = found
      const note = tellsCases ? NO_CASES : text === null ? NO_TEXT : null
      return pieceOf({
        kind: 'run', id: asked, title: title ?? UNTITLED, status: run.state, rev: null, outside: title !== null && titleOutside,
        facts: { agent: { own: run.agent }, started: run.createdAt, ...(run.endedAt && { ended: run.endedAt }), ...Object.fromEntries(links), ...(note && { note: { own: note } }) },
        parts: text && !tellsCases ? [{ key: 'result', line: run.state === 'waiting_input' ? 'Question' : 'Result', text, outside: true, data: { part: 'result' } }] : [],
      }, from)
    },
  }]
}
