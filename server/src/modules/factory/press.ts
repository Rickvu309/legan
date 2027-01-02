import { recordScope } from './access.ts'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { HttpError, type AccountId, type MachineId, type Tx } from '../../platform/index.ts'
import { pageAgents } from '../../platform/pageAgents/pageAgents.ts'
import type { CheckPress, CheckedCommit, ShownChecks, WorkAttempt, WorkEvidence } from '../../../../shared/index.ts'
import type { RunView } from '../runs/index.ts'
import { forPage } from './attemptWords.ts'
import { requestId } from './content.ts'
import { attemptFor } from './attempts.ts'
import type { Factory, Lane } from './context.ts'
import { attemptsOf, factIn } from './feedback.ts'
import { idIn, notFound } from './store.ts'
import { requireOn } from './switch.ts'
import { triedOf } from './tries.ts'
import { isLastFinished, stopPresses } from './unwanted.ts'

const pressBody = z.object({ requestId, install: z.string().min(1).max(2000).nullable().default(null) })

export const BUILD_REMOVED = 'The computer this build ran on was removed from Legan. Build again on another computer, or try again once that computer is connected to your account.'

const TOO_LATE = { reason: 'too_late', error: 'You decided before the results came, so they don’t count.' }

const sessionOf = (attempt: string): string => `press-${createHash('sha256').update(attempt).digest('hex').slice(0, 24)}`

function withResults(evidence: WorkEvidence, { checks, install }: CheckedCommit, at: string): WorkEvidence {
  const first = install ? 0 : evidence.checks.findIndex(check => check.online)
  return { ...evidence, checks: [...evidence.checks.slice(0, first < 0 ? undefined : first), ...checks], again: { at, install } }
}

const shownBy = ({ checks }: WorkEvidence, install: string | null): ShownChecks => ({ checks: checks.map(({ command, online }) => ({ command, online: !!online })), install })

const changedSince = ({ target }: WorkAttempt): string => `The checks of this repository changed on ${target.machineName} since this build. Build again to use the new ones.`

function nothingToRun({ evidence }: WorkAttempt, install: string | null): string | null {
  if (!evidence?.checks.length) return 'This build has no checks to run.'
  if (install) return evidence.packages ? null : 'This build changed no file that lists packages, so there is nothing to install again.'
  return evidence.checks.some(check => check.online) ? null : 'No check of this build needs the internet, so there is nothing to run.'
}

export function createPresses(factory: Factory): Lane {
  const { requireReader, platform, records, machines, runs, store, orders, buildGate } = factory

  const start = async (tx: Tx, accountId: AccountId, person: AccountId, id: string, { requestId: request, install }: z.output<typeof pressBody>): Promise<WorkAttempt> => {
    await requireOn(buildGate, tx, accountId)
    const named = await factIn(records, tx, accountId, 'workAttempts', id)
    if (!named) throw notFound()
    const order = await orders.lock(tx, accountId, named.order)
    const attempt = await factIn(records, tx, accountId, 'workAttempts', id) ?? named
    const { evidence, repository } = attempt
    if (order.canceledAt) throw new HttpError(409, 'work_order_canceled', `${order.key} is canceled. Reopen it first.`)
    if (attempt.review) throw new HttpError(409, 'attempt_decided', `You already decided about attempt ${attempt.n}, so its checks stay as they were.`)
    if (attempt.state !== 'done' || !evidence?.head) throw new HttpError(409, 'attempt_not_finished', `Attempt ${attempt.n} didn’t finish, so there is nothing to check.`)
    if (!isLastFinished(attempt, await attemptsOf(records, tx, accountId, order, ['order', 'n', 'state']))) throw new HttpError(409, 'attempt_superseded', `Attempt ${order.attempts} is newer. Check that one.`)
    if (attempt.press?.state === 'running') return attempt
    const nothing = nothingToRun(attempt, install)
    if (nothing) throw new HttpError(409, 'no_checks', nothing)
    if (!install && evidence.again?.install?.status === 'passed') throw new HttpError(409, 'install_again', 'These results are from newly installed packages. Install again and run every check.')
    const { machine } = await machines.followed(tx, accountId, person, attempt.target)
    const block = await machines.checksBlock(tx, accountId, person, { machine, repository, built: true })
    if (block) throw new HttpError(409, block.reason, block.reason === machines.removed.reason ? BUILD_REMOVED : block.text)
    const started = await runs.start(accountId, {
      startedBy: person,
      projectId: order.project, sessionId: sessionOf(id), requestId: `press:${id}:${request}`, message: install ? 'Install again and run the checks' : 'Run the online checks', machineId: machine as MachineId,
      work: { action: 'checks', order: order.id, key: order.key, attempt: attempt.n, repository, commit: evidence.head, install: !!install, online: true, shown: shownBy(evidence, install) },
    }, { tx })
    const { state, reason, error } = triedOf(started)
    const pressed: WorkAttempt = { ...attempt, press: { run: started.id, at: started.createdAt, state, install: !!install, reason, error } }
    await orders.record(tx, accountId, { attempt: pressed })
    return pressed
  }

  const follow = async (tx: Tx, accountId: AccountId, run: RunView, orderId: string, n: number): Promise<boolean> => {
    const order = await orders.lock(tx, accountId, orderId)
    const attempt = await factIn(records, tx, accountId, 'workAttempts', `${orderId}:${n}`)
    if (!attempt?.press || attempt.press.run !== run.id) return false
    const { state, reason, error } = triedOf(run)
    const unwanted = !!attempt.review || !!order.canceledAt
    if (state === 'running' && attempt.press.state === 'running') return unwanted
    const press: CheckPress = { ...attempt.press, state, reason, error: reason === 'checks_changed' ? changedSince(attempt) : error, ...(unwanted && state === 'done' && { state: 'failed', ...TOO_LATE }) }
    const evidence = press.state === 'done' && attempt.evidence && run.checked ? withResults(attempt.evidence, run.checked, press.at) : attempt.evidence
    await orders.record(tx, accountId, { attempt: { ...attempt, press, evidence } })
    return unwanted && state === 'running'
  }

  return {
    async changed(accountId, run) {
      const { work } = run
      if (work?.action !== 'checks' || work.order === null || work.attempt === null) return
      const { order, attempt } = work
      const unwanted = await platform.db.tx(tx => follow(tx, accountId, run, order, attempt)).catch(error => {
        if (error instanceof HttpError && error.status === 404) return false
        throw error
      })
      if (unwanted) await stopPresses(factory, accountId, order)
    },
    routes(app) {
      app.post('/factory/attempts/:id/checks', async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const id = idIn(c)
        const asked = pressBody.parse(await c.req.json())
        const request = records.replayKey(reader, asked.requestId)
        const attempt = await store.onceFor(reader, recordScope('workAttempts', id), `press:${id}:${request}`, async tx => attemptFor(runs, tx, reader, await start(tx, accountId, reader.person, id, { ...asked, requestId: request })))
        return c.json({ attempt: forPage(attempt, pageAgents(c)) })
      })
    },
  }
}
