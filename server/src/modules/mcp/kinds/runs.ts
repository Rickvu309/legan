import { parseId, ToolRefused, type Tx } from '../../../platform/index.ts'
import type { Named, Scope } from '../scope.ts'
import type { Actor, Found, Kinds, Parts } from '../types.ts'
import type { Fact } from './facts.ts'
import { leftOut } from './cases.ts'
import { createNames } from './names.ts'
import { pieceOf } from './pieces.ts'

const UNTITLED = 'Untitled chat'
const ONLY_NAMED = 'The person keeps their other chats closed to agents. They can change this in Settings, under AI & agents, “Your other chats”.'
const NO_TEXT = 'The text of this run can’t be opened here.'

const inScope = (scope: Scope, ids: readonly string[]) => scope.keep([...new Set(ids)], (id): Named => ({ runs: [id] }))

export const runKinds: Kinds = ({ platform: { db }, records, runs, factory: { read: { chatsWithSteps } } }: Pick<Parts, 'platform' | 'records' | 'runs' | 'factory'>) => {
  const { rowsIn, openProjects, filterFor } = createNames(records)

  const heldIn = async (tx: Tx, actor: Actor, sessions: readonly string[]): Promise<ReadonlySet<string>> => (actor.workspace === actor.person ? chatsWithSteps(tx, actor, sessions) : new Set())

  async function placesOf(tx: Tx, { workspace }: Actor, asked: readonly { issueId: string | null; documentId: string | null }[]): Promise<ReadonlyMap<string, string | null>> {
    const places = new Map<string, string | null>()
    for (const [collection, ids] of [['issues', asked.flatMap(run => run.issueId ?? [])], ['documents', asked.flatMap(run => run.documentId ?? [])]] as const) {
      if (ids.length) for (const { id, data } of await rowsIn<{ project?: string | null }>(tx, workspace, collection, { ids: [...new Set(ids)], fields: ['project'] })) places.set(id, data.project ?? null)
    }
    return places
  }

  return [{
    kind: 'run',
    app: 'office',
    find: async (asked, actor) => async (scope, tx) => {
      if (await runs.search.onlyNamed(tx, actor.workspace)) {
        if (asked.kind === 'run') throw new ToolRefused(ONLY_NAMED)
        return []
      }
      const { words, chats } = await runs.search.matching(tx, scope.grant, asked.words)
      const open = new Set(await inScope(scope, chats.flatMap(({ titleFrom, runs: here }) => [...(titleFrom ? [titleFrom] : []), ...here.map(run => run.runId)])))
      const held = await heldIn(tx, actor, chats.map(({ sessionId }) => sessionId))
      const found = chats.flatMap(({ sessionId, titleFrom, title: isTitled || named ? named : null, titleOutside, inTitle, runs: here }) => {
        const isTitled = !!titleFrom && open.has(titleFrom)
        const run = here.findLast(({ runId, inText }) => open.has(runId) && new Set([...(isTitled ? inTitle : []), ...(held.has(sessionId) && runId !== asked.words.trim() ? [] : inText)]).size === words)
        return run ? [{ ...run, sessionId, title: isTitled || named ? named : null, titleOutside }] : []
      })
      const projects = await openProjects(tx, scope)
      const places = await placesOf(tx, actor, found)
      const isAsked = await filterFor(tx, scope, { ...asked, words: '' }, projects)
      const changed = await records.lastChanges(tx, actor.workspace, 'agentSessions', found.map(({ sessionId }) => sessionId))
      return found.flatMap(({ runId, sessionId, state, title, titleOutside, projectId, issueId, documentId }): Found[] => {
        const change = changed.get(sessionId)
        const place = projectId ?? places.get(issueId ?? documentId ?? '') ?? null
        const project = place !== null && projects.has(place) ? place : null
        if (!change || !isAsked({ id: runId, title: '', status: state, project }) || (asked.changedSince && change.at < asked.changedSince)) return []
        return [{ kind: 'run', id: runId, title: title ?? UNTITLED, status: state, project, changedAt: change.at.toISOString(), change: change.seq, rev: null, outside: title !== null && titleOutside }]
      })
    },
    async read(asked, call, from) {
      const id = parseId('run', asked)
      if (!id) return null
      const { workspace } = call.actor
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
        const isHeld = (await heldIn(tx, call.actor, [run.sessionId])).has(run.sessionId)
        return { run, links, title: ((isTitled || chat) && chat?.title) || null, titleOutside: !!chat?.titleOutside, text: chat?.hit?.answer ?? null, isHeld }
      })
      if (found === 'closed') return { rev: null, outside: false, text: `${asked}: ${ONLY_NAMED}`, data: { refused: ONLY_NAMED } }
      if (!found) return null
      const { run, links, title, titleOutside, text, isHeld } = found
      const note = isHeld ? leftOut('the question and the result of this run') : text === null ? NO_TEXT : null
      return pieceOf({
        kind: 'run', id: asked, title: title ?? UNTITLED, status: run.state, rev: null, outside: title !== null && titleOutside,
        facts: { agent: { own: run.agent }, started: run.createdAt, ...(run.endedAt && { ended: run.endedAt }), ...Object.fromEntries(links), ...(note && { note: { own: note } }) },
        parts: text && !isHeld ? [{ key: 'result', line: run.state === 'waiting_input' ? 'Question' : 'Result', text, outside: true, data: { part: 'result' } }] : [],
      }, from)
    },
  }]
}
