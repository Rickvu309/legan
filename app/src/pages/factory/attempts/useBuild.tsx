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
import { accessReason, NOT_OPEN } from '../target/notOpen.ts'
import { CheckSetup } from '../target/ReadyDialog.tsx'
import { TryOffer } from '../target/Tries.tsx'
import { sentPick } from '../target/clicks.ts'
import { useTarget } from '../target/useTarget.ts'
import { askAnyway } from '../work-orders/OrderBlocked.tsx'
import type { Before, Step } from '../work-orders/slots.ts'
import { refusalOf } from '../kit/refusal.ts'
import { HELD, holdOf } from './held.ts'
import { CHECKING, useHold } from './hold.ts'
import { dropAnswer, focusAnswer, unsentAnswer, useReviewOf, useRuns, useStop } from './useAttempt.ts'
import { useSend } from './useSend.ts'
import { buildNote } from './words.ts'
import { nowMs } from '../kit/clock.ts'

export const SAFE_AFTER_MS = 600

function useSettled(stage: WorkOrderStage): () => boolean {
  const seen = useRef({ stage, at: 0 })
  useEffect(() => { if (seen.current.stage !== stage) seen.current = { stage, at: nowMs() } }, [stage])
  return () => nowMs() - seen.current.at > SAFE_AFTER_MS
}

const useShut = ({ key, project, archivedAt }: WorkOrder): string | null => {
  const deleted = useStore(s => !s.projects.some(one => one.id === project))
  if (archivedAt) return `${key} is archived. Restore it before you build it.`
  return deleted ? 'This project was deleted, so nothing can be built in it.' : null
}

const step = (note: ReactNode, primary: ReactNode): Step => ({ note, primary })

export function useBuild(order: WorkOrder, attempts: readonly WorkAttempt[], saved: () => Promise<void>, before: Before = go => go(), picks = true): Step | null {
  const { stage } = order
  const latest = attempts.find(one => one.id === order.latestAttempt) ?? null
  const review = useReviewOf(latest)
  const runs = useRuns(latest)
  const target = useTarget(order, picks)
  const access = useBuildAccess()
  const closed = accessReason(access.mayBuild)
  const { stopping, stop } = useStop(latest, runs)
  const { busy, send } = useSend(`${stage}:${order.attempts}`)
  const settled = useSettled(stage)
  const { choice: { machine, account, model }, mayWait, state: { blocked, price, sends, warning, computer, account: shown } } = target
  const n = order.attempts + 1
  const shut = useShut(order)

  const refuse = (text: string) => void toast(text, { tone: 'error' })

  const start = () => {
    if (shut) return void toast(shut, { tone: 'error' })
    if (closed) return void toast(closed, { tone: 'error' })
    if (blocked && blocked.reason !== 'no_repository') {
      const { action } = blocked.fix
      return action ? target.act(action.does, target.about, action.at) : target.open(machine ? 'account' : 'computer')
    }
    if (!target.ready || !machine || !account) return void toast(blocked?.says ?? CHECKING, { tone: 'error' })
    const source = target.touched && shown?.account.source
    const answer = unsentAnswer(latest)
    const build = (anyway?: true): void => send(`build:${order.id}:${n}`, async requestId => {
      await saved()
      await factoryApi().startAttempt(order.id, { requestId, machine, account, model, ...(source && { pick: sentPick(source, { machine, model }, target.clicked) }), ...(answer && { answer }), ...(anyway && { anyway }) })
      if (latest && answer) dropAnswer(latest.id, answer)
    }, error => {
      if (error instanceof ApiError && error.code === 'work_order_waits') return askAnyway(order.key, error.message, () => build(true))
      toast(refusalOf(error), { tone: 'error' })
      if (error instanceof ApiError && error.code === 'agent_not_chosen') target.act('choose_account')
    })
    before(build)
  }
  const { held, press: wait } = useHold(JSON.stringify([order.id, n, stage, order.repository, machine, account, model]), target.checking, () => {
    if (blocked && !closed && !shut) refuse(blocked.says)
    else start()
  }, refuse)
  const waiting = busy || held
  const press = () => {
    if (waiting) return
    if (mayWait && !closed && !shut) wait()
    else start()
  }
  const targetNote = blocked || price || sends || warning ? <TargetNote target={target} /> : null
  const build = (label: string): Step => {
    if (shut) return step(shut, <ReasonButton reason={shut}>{label}</ReasonButton>)
    const button = <ReasonButton kind={access.mayBuild === false ? 'secondary' : 'primary'} loading={waiting} reason={closed ?? (target.ready || mayWait ? null : blocked?.says ?? 'Legan is still checking your computers.')} onClick={press}>{label}</ReasonButton>
    const note = (
      <>
        <AccessUnknown access={access} />
        {!blocked && <span className="fac-at-starts">{buildNote(n, latest, computer?.computer.name ?? 'your computer', stage === 'changes_requested' ? review : null)}</span>}
        {targetNote}
        {n === 1 && computer && !computer.blocked && order.repository && <TryOffer computer={computer.computer} repository={order.repository} project={order.project} />}
      </>
    )
    return step(access.mayBuild === false ? NOT_OPEN : note, <>{button}<CheckSetup order={order} target={target} access={access} build={button} /></>)
  }
  const stopButton = <Button loading={stopping} onClick={() => { if (settled()) stop() }}>{latest?.state === 'stopping' ? 'Stopping' : 'Stop'}</Button>
  const name = latest?.target.machineName ?? 'your computer'

  switch (stage) {
    case 'ready': return build('Build')
    case 'closed':
    case 'failed': return build('Build again')
    case 'changes_requested': return build(`Build attempt ${n}`)
    case 'queued': return step(latest && holdOf(latest, runs.at(-1)) ? `${HELD}.` : runs.at(-1)?.queuedReason ? `Waiting for ${name}.` : `Waiting for ${name}. The build starts when it’s free.`, stopButton)
    case 'running': return step(latest?.state === 'stopping' ? `Stopping on ${name}.` : `Building on ${name}. You can leave this page.`, stopButton)
    case 'needs_input': return step('The build is waiting for you.', <Button kind="primary" onClick={() => latest && focusAnswer(latest.id)}>Answer</Button>)
    case 'delivery_failed': return { primary: null, note: targetNote, buildAgain: { press, busy: waiting } }
    default: return null
  }
}
