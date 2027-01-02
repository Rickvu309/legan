import { useEffect, useState } from 'react'
import type { AgentRun, WorkAttempt, WorkDelivery, WorkOrder } from '../../../../../shared/index.ts'
import { Button, toast } from '../../../design-system/index.ts'
import { api, newRequestId, remote } from '../../../lib/remote/index.ts'
import { useTime } from '../../../lib/presentation.ts'
import { mayDeliver } from '../kit/mayDeliver.ts'
import { ReasonButton } from '../kit/ReasonButton.tsx'
import { useStore } from '../../../lib/store.ts'
import { onGitHub, repositoryName } from '../kit/repository.ts'
import { stageIs } from '../kit/stages.ts'
import type { Step } from '../work-orders/slots.ts'
import { refusalOf } from '../kit/refusal.ts'
import { factoryApi } from '../api.ts'
import { lastFinished } from '../review/lastFinished.ts'
import { reviewPath } from '../review/paths.ts'
import { useBuildAnswer } from '../target/mayBuild.ts'
import { usePullOptions } from './PullOptions.tsx'
import { createAskIds, deliveryState } from './askIds.ts'
import { useReviewOf } from '../attempts/useAttempt.ts'
import { NOT_ADDED, ONLY_STARTER, REVIEW_FIRST, branchPlace, changesFirst, failureWords, newComments, notAdded, refusedWords, reviewsFirst, waitingWords, type Reader } from './words.ts'
import { whenText } from '../kit/clock.ts'

export type Delivering = { attempt: WorkAttempt; delivery: WorkDelivery | null; run: AgentRun | null }

export function useDelivering(order: WorkOrder, attempts: readonly WorkAttempt[]): Delivering | null {
  const attempt = attempts.find(one => one.id === order.acceptedAttempt)
  const delivery = useStore(s => s.workDeliveries?.find(one => one.id === order.latestDelivery)) ?? null
  const run = useStore(s => s.agentRuns?.find(one => one.id === delivery?.run)) ?? null
  if (!attempt || !stageIs(order.stage, 'delivery')) return null
  return delivery?.attempt === attempt.id ? { attempt, delivery, run } : { attempt, delivery: null, run: null }
}

export function useShownDelivery(order: WorkOrder, attempts: readonly WorkAttempt[]): Delivering | null {
  const current = useDelivering(order, attempts)
  const deliveries = useStore(s => s.workDeliveries)
  const runs = useStore(s => s.agentRuns)
  if (order.stage === 'canceled') return null
  if (current?.delivery) return current
  const found = (deliveries ?? []).filter(one => one.order === order.id && one.pullRequest).toSorted((a, b) => b.n - a.n)[0]
  if (!found) return current
  const attempt = attempts.find(one => one.id === found.attempt)
  if (!attempt) return current
  return { attempt, delivery: found, run: runs?.find(one => one.id === found.run) ?? null }
}

const ARRIVES_WITHIN_MS = 4000

export function useAsk(prefix: string, done: unknown) {
  const [busy, setBusy] = useState(false)
  const [ids] = useState(() => createAskIds(() => newRequestId(prefix)))
  useEffect(() => setBusy(false), [done])
  const ask = async <T,>(send: (input: { requestId: string }) => Promise<T>): Promise<T | null> => {
    if (busy) return null
    setBusy(true)
    try {
      const answer = await send({ requestId: ids.idFor(done) })
      ids.answered()
      setTimeout(() => setBusy(false), ARRIVES_WITHIN_MS)
      return answer
    } catch (error) {
      setBusy(false)
      toast(refusedWords(error) ?? refusalOf(error), { tone: 'error' })
      return null
    }
  }
  return { busy, ask }
}

export function useReader({ project }: Pick<WorkOrder, 'project'>): Reader {
  const role = useStore(s => s.workspace.role)
  const computers = useStore(s => s.computers)
  const known = useStore(s => s.projects.some(one => one.id === project))
  const open = useBuildAnswer() === true && known
  return { role, computers, open }
}

const stopDelivery = async (run: string): Promise<void> => {
  if (remote()) await api().runs.stop(run)
}

export function useDelivery(order: WorkOrder, attempts: readonly WorkAttempt[], saved: () => Promise<void>): Step | null {
  const time = useTime()
  const reader = useReader(order)
  const delivering = useDelivering(order, attempts)
  const shown = useShownDelivery(order, attempts)
  const found = order.stage === 'delivered' ? shown : delivering
  const review = useReviewOf(found?.attempt)
  const { busy, ask } = useAsk('deliver', deliveryState(order))
  const { options, panel, invalid } = usePullOptions(found?.attempt, found?.delivery, busy, order.githubIssue?.repository.toLowerCase() === found?.attempt.repository.toLowerCase() ? order.githubIssue?.number : undefined)
  const stopping = useAsk('stop', deliveryState(order))
  if (!found || order.stage === 'closed') return null
  const { attempt, delivery, run } = found
  const { machineName } = attempt.target
  if (!onGitHub(attempt.repository)) return { primary: null, note: branchPlace(attempt.evidence?.branch, machineName) }
  if (delivery?.pullRequest?.lost) return null
  if (!mayDeliver(attempt)) {
    if (order.stage === 'accepted') {
      const changes = reviewsFirst(order, delivery?.pullRequest, reader, !!lastFinished(attempt, attempts).newer)
      return { primary: null, note: <><p>{ONLY_STARTER}</p>{changes && <p>{REVIEW_FIRST}</p>}</> }
    }
    if (order.stage === 'delivery_failed') return null
  }
  const deliver = (words: string) => (
    <Button kind="primary" loading={busy} disabled={invalid} onClick={() => void ask(input => saved().then(() => factoryApi().deliverAttempt(attempt.id, options ? { ...input, options } : input)))}>{words}</Button>
  )
  if (order.stage === 'accepted') {
    const onto = attempt.onto
    return {
      primary: deliver(onto ? 'Update pull request' : 'Deliver'),
      note: onto ? `Adds one commit to pull request #${onto.number}. Legan doesn’t merge it.` : <><p>{`Opens a pull request in ${repositoryName(attempt.repository)} from attempt ${attempt.n}. Legan doesn’t merge it.`}</p>{panel}</>,
    }
  }
  if (order.stage === 'delivery_failed') {
    if (delivery?.pullRequest && delivery.pullRequest.state !== 'open') return null
    const { act } = failureWords(delivery ?? { reason: null, error: null }, { computer: machineName, os: '', repository: attempt.repository })
    if (act === 'build') return null
    return { primary: act === 'none' ? null : deliver('Deliver again'), note: act === 'none' ? null : panel }
  }
  if (order.stage === 'delivered') {
    const { pullRequest, endedAt } = delivery ?? {}
    const ask = !!pullRequest && pullRequest.state === 'open' && !pullRequest.lost
    const conflicts = ask && pullRequest.merge === 'conflicts'
    const news = !ask ? null : newComments(pullRequest) ? 'Read GitHub comments' : pullRequest.checks?.state === 'failed' ? 'Read failed checks' : null
    const suggested = ask && !conflicts && (!!news || changesFirst(pullRequest))
    const changes = ask && <Button kind={suggested ? 'primary' : 'secondary'} to={reviewPath(order.key, attempt.n, news ? 'github' : 'changes')}>{news ?? 'Request changes'}</Button>
    const open = pullRequest && <Button kind={suggested || conflicts ? 'secondary' : 'primary'} icon="openOut" href={pullRequest.url} target="_blank" rel="noreferrer">Open pull request</Button>
    const quiet = notAdded(order.stage, delivery, attempts, review)
    return {
      primary: pullRequest ? <>{suggested ? changes : open}{suggested ? open : changes}</> : null,
      note: quiet ? NOT_ADDED : endedAt ? `Delivered ${time(whenText(endedAt, { mid: true }))}` : null,
    }
  }
  const waiting = waitingWords(run, machineName, 'The delivery starts when it’s back.')
  return {
    primary: waiting
      ? <Button loading={stopping.busy} onClick={() => void stopping.ask(() => stopDelivery(run!.id))}>Stop delivery</Button>
      : <><Button kind="primary" loading>Open pull request</Button><ReasonButton reason="The pull request isn’t open yet.">Request changes</ReasonButton></>,
    note: <span role="status">{waiting ?? (attempt.onto ? `Adding one commit to pull request #${attempt.onto.number}.` : 'Opening the pull request.')}</span>,
  }
}
