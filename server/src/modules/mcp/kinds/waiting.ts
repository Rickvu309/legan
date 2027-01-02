import type { Need } from '../../../../../shared/index.ts'
import type { Named } from '../scope.ts'
import type { Found, Kinds, Parts } from '../types.ts'
import { createNames } from './names.ts'

const namedBy = ({ project, issue, run }: Need): Named => ({ ...(project && { projects: [project] }), ...(issue && { issues: [issue] }), ...(run && { runs: [run] }) })

const isOfChat = ({ product, key, run }: Need): boolean => !!run && (product === 'office' || !key)

export const waitingKinds: Kinds = ({ records, needs, runs }: Pick<Parts, 'records' | 'needs' | 'runs'>) => {
  const { openProjects, filterFor } = createNames(records)

  return [{
    kind: 'waiting',
    app: 'office',
    async find(asked, { workspace, person }) {
      if (asked.kind !== 'waiting') return async () => []
      const all = await needs.list(workspace, null, { workspace, person })
      return async (scope, tx) => {
        const chatsClosed = await runs.search.onlyNamed(tx, workspace)
        const projects = await openProjects(tx, scope)
        const isAsked = await filterFor(tx, scope, { ...asked, assignee: asked.assignee === 'me' ? null : asked.assignee }, projects)
        const open = await scope.keep(all.filter(need => !chatsClosed || !isOfChat(need)), namedBy)
        return open.flatMap(({ id, since, reason, title, key, project, step, count, issue, session, run }): Found[] => {
          const at = new Date(since)
          if (!isAsked({ id, title, status: reason, project, texts: [step, key ?? '', issue ?? ''] }) || (asked.changedSince && at < asked.changedSince)) return []
          return [{
            kind: 'waiting', id, title, status: reason, project, changedAt: at.toISOString(), change: at.getTime(), rev: null, outside: true,
            facts: { step, ...(key && { about: { own: key } }), ...(issue && { issue: { own: issue } }), ...(run && !chatsClosed && { run: { own: run } }), ...(session && !chatsClosed && { chat: { own: session } }), ...(count > 1 && { count }) },
          }]
        })
      }
    },
  }]
}
