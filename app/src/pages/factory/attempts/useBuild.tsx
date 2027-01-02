import { useEffect, useRef, type ReactNode } from 'react'
import type { WorkAttempt, WorkOrder, WorkOrderStage } from '../../../../../shared/index.ts'
import { Button, toast } from '../../../design-system/index.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { useStore } from '../../../lib/store.ts'
import { ReasonButton } from '../kit/ReasonButton.tsx'
import { factoryApi } from '../api.ts'
import { TargetNote } from '../target/BuildWith.tsx'
import { AccessUnknown } from '../target/AccessUnknown.tsx'
import { useBuildAccess } from '../target/mayBuild.ts'
import { NOT_OPEN } from '../target/notOpen.ts'
import { CheckSetup } from '../target/ReadyDialog.tsx'
import { TryOffer } from '../target/Tries.tsx'
import { isDefaultModel, sentPick } from '../target/clicks.ts'
import { useTarget, type Target } from '../target/useTarget.ts'
import { askAnyway } from '../work-orders/OrderBlocked.tsx'
import { missingParts } from '../work-orders/missing.ts'
import type { Before, Step } from '../work-orders/slots.ts'
import { refusalOf } from '../kit/refusal.ts'
import { HELD, holdOf } from './held.ts'
import { buildGate, CHECKING, useHold } from './hold.ts'
import { dropAnswer, focusAnswer, showBuild, unsentAnswer, useReviewOf, useRuns, useStarting, useStop } from './useAttempt.ts'
import { STARTING } from './starting.ts'
import { choiceNote, goesOnFrom, isStuck, leftOutNote, startsWhere } from './unfinished.ts'
import { isOnTheMove, moveNote } from './move.ts'
import { MoveActs, MoveBuild } from './MoveBuild.tsx'
import { useSend } from './useSend.ts'
import { buildNote } from './words.ts'
import { nowMs } from '../kit/clock.ts'

export const SAFE_AFTER_MS = 600

function useSettled(stage: WorkOrderStage): () => boolean {
  const seen = useRef({ stage, at: 0 })
  useEffect(() => { if (seen.current.stage !== stage) seen.current = { stage, at: nowMs() } }, [stage])
  return () => nowMs() - seen.current.at > SAFE_AFTER_MS
}

export const useShut = ({ key, project, archivedAt }: WorkOrder): string | null => {
  const deleted = useStore(s => !s.projects.some(one => one.id === project))
  if (archivedAt) return `${key} is archived. Restore it before you build it.`
  return deleted ? 'This project was deleted, so nothing can be built in it.' : null
}

const NO_COMPUTERS: readonly { id: string }[] = []

export function askedTarget({ choice: { machine, account, model }, touched, clicked, modelClicked, state: { account: shown } }: Target, defaults: Parameters<typeof isDefaultModel>[2]) {
  if (!machine || !account) return null
  const source = touched && shown?.account.source
  return { machine, account, model, ...(source && { pick: sentPick(source, { machine, model }, clicked, !modelClicked && isDefaultModel(model, shown?.account.agent, defaults)) }) }
}

const step = (note: ReactNode, primary: ReactNode): Step => ({ note, primary })

export function useBuild(order: WorkOrder, attempts: readonly WorkAttempt[], saved: () => Promise<void>, before: Before = go => go(), picks = true): Step | null {
  const { stage } = order
  const latest = attempts.find(one => one.id === order.latestAttempt) ?? null
  const review = useReviewOf(latest)
  const runs = useRuns(latest)
  const starting = useStarting(latest)
  const target = useTarget(order, picks)
  const access = useBuildAccess()
  const gate = buildGate(access, target)
  const { closed } = gate
  const { stopping, stop } = useStop(latest, runs)
  const { busy, send } = useSend(`${stage === 'draft' ? 'ready' : stage}:${order.attempts}`)
  const settled = useSettled(stage)
  const { choice: { machine, account, model }, state: { blocked, price, sends, warning, computer } } = target
  const defaults = useStore(s => s.computer?.models)
  const n = order.attempts + 1
  const known = useStore(s => s.workDeliveries?.find(one => one.id === order.latestDelivery)) ?? null
  const pull = known?.pullRequest ?? null
  const followed = pull && (stage === 'changes_requested' || latest?.onto?.number === pull.number || known?.state === 'delivered') ? pull : null
  const openFollow = followed?.state === 'open' ? followed : null
  const resolve = stage === 'delivered' && openFollow?.merge === 'conflicts' && !openFollow.lost
  const shut = useShut(order)
  const kept = goesOnFrom(order, attempts, useStore(s => s.computers) ?? NO_COMPUTERS)
  const unfinished = kept && startsWhere(kept, openFollow) ? kept : null
  const fresh = isStuck(latest) ? 'default_branch' as const : null
  const from = useRef<'unfinished' | 'default_branch' | null>(null)

  const refuse = (text: string) => void toast(text, { tone: 'error' })

  const start = () => {
    if (shut) return void toast(shut, { tone: 'error' })
    if (closed) return void toast(closed, { tone: 'error' })
    const asked = askedTarget(target, defaults)
    if (!target.ready || !asked) return void toast(blocked?.says ?? CHECKING, { tone: 'error' })
    const answer = unsentAnswer(latest)
    const chosen = from.current
    const build = (anyway?: true): void => send(`build:${order.id}:${n}${chosen ? `:${chosen}` : ''}`, async requestId => {
      await saved()
      if (order.stage === 'draft') await factoryApi().changeWorkOrder(order.id, 'ready', { requestId: `${requestId}.ready` })
      await factoryApi().startAttempt(order.id, { requestId, ...asked, ...(resolve && { resolve: true }), ...(answer && { answer }), ...(anyway && { anyway }), ...(chosen && { from: chosen }) })
      if (latest && answer) dropAnswer(latest.id, answer)
      showBuild(order.id, n)
    }, error => {
      if (error instanceof ApiError && error.code === 'work_order_waits') return askAnyway(order.key, error.message, () => build(true))
      toast(refusalOf(error), { tone: 'error' })
      if (error instanceof ApiError && error.code === 'agent_not_chosen') target.act('choose_account')
    })
    before(build)
  }
  const { held, press: wait } = useHold(JSON.stringify([order.id, n, stage, order.repository, machine, account, model]), gate, () => {
    if (blocked && !closed && !shut) refuse(blocked.says)
    else start()
  }, refuse)
  const waiting = busy || held
  const press = (chosen: typeof from.current = null) => {
    if (waiting) return
    from.current = chosen
    if (gate.waits && !shut) wait()
    else start()
  }
  const targetNote = blocked || price || sends || warning ? <TargetNote target={target} /> : null
  const reason = shut ?? gate.reason
  const accessNote = access.mayBuild === false ? NOT_OPEN : <AccessUnknown access={access} />
  const build = (label: string, choices = false, also: ReactNode = null): Step => {
    if (shut) return step(shut, <ReasonButton reason={shut}>{label}</ReasonButton>)
    const kind = access.mayBuild === false || (stage === 'draft' && reason) ? 'secondary' : 'primary'
    const on = choices ? unfinished : null
    const first = on ? 'unfinished' as const : null
    const choice = choices ? choiceNote(latest, on) : null
    const button = (
      <>
        <ReasonButton kind={kind} loading={waiting && (!choice || from.current === first)} reason={reason} onClick={() => press(first)}>{on ? 'Go on from the unfinished code' : label}</ReasonButton>
        {choice && <ReasonButton loading={waiting && from.current !== first} reason={reason} onClick={() => press(fresh)}>Start fresh</ReasonButton>}
      </>
    )
    const note = access.mayBuild === false ? accessNote : (
      <>
        {accessNote}
        {!blocked && <span className="fac-at-starts">{resolve ? 'Review the result before you update the pull request.' : choice ?? buildNote(n, latest, computer?.computer.name ?? 'your computer', stage === 'changes_requested' ? review : null, openFollow?.number)}</span>}
        {choices && kept && !unfinished && <span>{leftOutNote(kept)}</span>}
        {targetNote}
        {n === 1 && computer && !computer.blocked && order.repository && <TryOffer computer={computer.computer} repository={order.repository} project={order.project} />}
      </>
    )
    const setup = <CheckSetup order={order} target={target} access={access} build={button} />
    const draft = stage === 'draft'
    return { ...step(note, draft ? button : <>{button}{setup}{also}</>), ...(!reason && { main: () => press(first) }), ...(draft && reason && { setup }) }
  }
  const stopButton = <Button loading={stopping} onClick={() => { if (settled()) stop() }}>{latest?.state === 'stopping' && !isOnTheMove(latest) ? 'Stopping' : 'Stop'}</Button>
  const live = latest && <>{stopButton}{isOnTheMove(latest) ? <MoveActs attempt={latest} /> : <MoveBuild order={order} attempt={latest} />}</>
  const name = latest?.target.machineName ?? 'your computer'
  const startsOn = `${STARTING} on ${name}. You can leave this page.`

  switch (stage) {
    case 'draft': return missingParts(order).length ? null : build('Build')
    case 'delivered': return resolve ? build('Resolve conflicts') : null
    case 'ready': return build('Build')
    case 'closed':
    case 'failed': return build('Build again', true, latest?.state === 'lost' && <MoveBuild order={order} attempt={latest} />)
    case 'changes_requested': return build(`Build attempt ${n}`)
    case 'queued': return step(latest && holdOf(latest, runs.at(-1)) ? `${HELD}.` : runs.at(-1)?.queuedReason ? `Waiting for ${name}.` : starting ? startsOn : `Waiting for ${name}. The build starts when it’s free.`, live)
    case 'running': return step(latest && isOnTheMove(latest) ? moveNote(latest) : latest?.state === 'stopping' ? `Stopping on ${name}.` : starting ? startsOn : latest?.onto?.resolve ? `Resolving conflicts on pull request #${latest.onto.number}.` : `Building on ${name}. You can leave this page.`, live)
    case 'needs_input': return step('The build is waiting for you.', <Button kind="primary" onClick={() => latest && focusAnswer(latest.id)}>Answer</Button>)
    case 'delivery_failed': return {
      primary: null,
      note: null,
      buildAgain: { press: () => press(), busy: waiting, reason, note: shut ?? (closed ? accessNote : targetNote) },
    }
    default: return null
  }
}
