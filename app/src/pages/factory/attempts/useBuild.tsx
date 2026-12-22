import { useEffect, useRef, type ReactNode } from 'react'
import type { WorkAttempt, WorkOrder, WorkOrderStage } from '../../../../../shared/index.ts'
import { Button, Tooltip, toast } from '../../../design-system/index.ts'
import { factoryApi } from '../api.ts'
import { TargetNote } from '../target/BuildWith.tsx'
import { useTarget } from '../target/useTarget.ts'
import type { Step } from '../work-orders/slots.ts'
import { refusalOf } from '../work-orders/useOrderAction.ts'
import { focusAnswer, useReviewOf, useRuns, useStop } from './useAttempt.ts'
import { useSend } from './useSend.ts'
import { buildNote } from './words.ts'

const SAVING = 'Saving your edits first'
const SAFE_AFTER_MS = 600

function useSettled(stage: WorkOrderStage): () => boolean {
  const seen = useRef({ stage, at: 0 })
  useEffect(() => { if (seen.current.stage !== stage) seen.current = { stage, at: Date.now() } }, [stage])
  return () => Date.now() - seen.current.at > SAFE_AFTER_MS
}

const step = (note: ReactNode, button: ReactNode, tip = ''): Step => ({ note, primary: <Tooltip label={tip}><span>{button}</span></Tooltip> })

export function useBuild(order: WorkOrder, attempts: readonly WorkAttempt[], saving: boolean): Step | null {
  const { stage } = order
  const latest = attempts.find(one => one.id === order.latestAttempt) ?? null
  const review = useReviewOf(latest)
  const runs = useRuns(latest)
  const target = useTarget(order)
  const { stopping, stop } = useStop(latest, runs)
  const { busy, send } = useSend(`${stage}:${order.attempts}`)
  const settled = useSettled(stage)
  const { choice: { machine, account, model }, state: { blocked, sends, warning, computer } } = target
  const n = order.attempts + 1

  const start = () => {
    if (!target.ready || saving || !machine || !account) return void toast(saving ? 'Your edits are still being saved. Try again in a moment.' : blocked?.says ?? 'Legan is still checking your computers. Try again in a moment.', { tone: 'error' })
    send(`build:${order.id}:${n}`, requestId => factoryApi().startAttempt(order.id, { requestId, machine, account, model }), error => toast(refusalOf(error), { tone: 'error' }))
  }
  const targetNote = blocked || sends || warning ? <TargetNote target={target} /> : null
  const build = (label: string): Step => step(
    <>
      {!blocked && <span className="fac-at-starts">{buildNote(n, latest, computer?.computer.name ?? 'your computer', stage === 'changes_requested' ? review : null)}</span>}
      {targetNote}
    </>,
    <Button kind="primary" loading={busy} disabled={!target.ready || saving} onClick={start}>{label}</Button>,
    saving && target.ready ? SAVING : '',
  )
  const stopButton = <Button loading={stopping} onClick={() => { if (settled()) stop() }}>{latest?.state === 'stopping' ? 'Stopping' : 'Stop'}</Button>
  const name = latest?.target.machineName ?? 'your computer'

  switch (stage) {
    case 'ready': return build('Build')
    case 'failed': return build('Build again')
    case 'changes_requested': return build(`Build attempt ${n}`)
    case 'queued': return step(runs.at(-1)?.queuedReason ? `Waiting for ${name}.` : `Waiting for ${name}. The build starts when it’s free.`, stopButton)
    case 'running': return step(latest?.state === 'stopping' ? `Stopping on ${name}.` : `Building on ${name}. You can leave this page.`, stopButton)
    case 'needs_input': return step('The build is waiting for you.', <Button kind="primary" onClick={() => latest && focusAnswer(latest.id)}>Answer</Button>)
    case 'delivery_failed': return { primary: null, note: targetNote, buildAgain: start }
    default: return null
  }
}
