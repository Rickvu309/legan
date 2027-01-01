import { z } from 'zod'
import type { WorkSpec } from '../../../../shared/index.ts'
import { HttpError, newId, parseId, type AccountId, type Tx } from '../../platform/index.ts'
import { mayUseComputer, sharedRuns } from '../machines/index.ts'
import { requireFactory } from './access.ts'
import type { Factory, Lane } from './context.ts'
import { createSwitch, requireOn } from './switch.ts'

const ask = z.object({
  repository: z.string().max(300).regex(/^github\.com\/[a-z0-9][a-z0-9-]*\/(?!\.{1,2}$)[a-z0-9._-]+$/i),
  query: z.string().trim().min(1).max(500),
})

export function issueQuery(repository: string, input: string): number | string {
  const link = /^https:\/\/(github\.com\/[^/]+\/[^/]+)\/issues\/(\d+)\/?(?:[?#].*)?$/i.exec(input)
  if (link && link[1]?.toLowerCase() !== repository.toLowerCase()) throw new HttpError(422, 'other_repository', 'Choose the repository in this link first.')
  const digits = link?.[2] ?? /^#?(\d+)$/.exec(input)?.[1]
  if (digits && Number(digits) > 0 && Number(digits) <= 2147483647) return Number(digits)
  if (!digits && /^[\p{L}\p{N} _.-]{1,120}$/u.test(input)) return input
  throw new HttpError(422, 'invalid_issue', 'Enter an issue number, a GitHub issue link or up to 120 characters of search words.')
}

export async function issueResult({ runs, records }: Factory, account: AccountId, person: AccountId, id: string, tx: Tx) {
  const runId = parseId('run', id)
  const run = runId && !(await records.factoryWorkEnded.has(tx, account, [runId])).has(runId) && await runs.issueRead(account, person, runId, tx)
  if (!run) throw new HttpError(404, 'unknown_read', 'Read this issue again.')
  if (run.state === 'queued' || run.state === 'running') return null
  if (run.state !== 'done' || !run.result) throw new HttpError(422, 'issue_unavailable', run.error || 'Legan couldn’t read this issue. Try again.')
  return run.result
}

export function createIssueReads(factory: Factory): Lane {
  const { requireReader, machines, runs } = factory
  const off = createSwitch(factory.records)
  return {
    routes(app) {
      app.post('/factory/github-issues', async c => {
        const reader = await requireReader(c)
        const { workspace, person } = reader
        const { repository, query } = ask.parse(await c.req.json())
        const work: WorkSpec = { action: 'issues', order: null, key: null, attempt: null, repository, query: issueQuery(repository, query) }
        const run = await factory.platform.db.tx(async tx => {
          await factory.store.lock(tx, workspace)
          await requireOn(off, tx, workspace)
          await requireFactory(factory.records, tx, reader, [])
          const withRepo = (await machines.list(workspace, tx)).filter(one => one.repos?.some(repo => repo.key === repository && !repo.problem))
          const added = withRepo.filter(one => one.owner === person && !sharedRuns.sharedComputer(one))
          if (!added.length) {
            const usableShared = withRepo.some(one => sharedRuns.sharedComputer(one) && ((one.planPerson ?? one.owner) === person || mayUseComputer(one, person)))
            if (usableShared) throw new HttpError(422, 'shared_work', 'A shared computer runs builds, checks without the internet, and deliveries only. Add this repository on one of your own computers to read GitHub issues.')
            throw new HttpError(422, 'repo_missing', 'Add this repository on one of your computers first.')
          }
          const online = added.filter(one => one.status === 'online' && !one.pausedAt)
          if (!online.length) throw new HttpError(409, 'offline', 'Bring a computer with this repository online and resume it, then try again.')
          const computer = online.find(one => !machines.tooOldFor(one, work, [], []))
          if (!computer) throw new HttpError(409, 'runner_outdated', 'Update Legan on the computer with this repository, then try again.')
          return runs.start(workspace, { startedBy: person, sessionId: newId('ses'), requestId: newId('req'), message: 'Read GitHub issues', machineId: computer.id, work }, { tx })
        })
        return c.json({ id: run.id })
      })
      app.get('/factory/github-issues/:run', async c => {
        const reader = await requireReader(c)
        const { workspace, person } = reader
        const result = await factory.store.forAction(reader, {}, async tx => {
          await requireOn(off, tx, workspace)
          return issueResult(factory, workspace, person, c.req.param('run'), tx)
        })
        return c.json({ result })
      })
    },
  }
}
