import { useRef } from 'react'
import { ActionMenu, Button, Dialog, openDialog, toast } from '../../../design-system/index.ts'
import { factoryApi } from '../api.ts'
import { stageIs } from '../kit/stages.ts'
import type { OrderRow } from '../work-orders/row.ts'
import { useOrderRows } from '../work-orders/rows.ts'
import { useSending } from './useSending.ts'
import { stoppedWords, stopWords } from './words.ts'
import './press.css'

const countsOf = (rows: readonly OrderRow[]) => ({ builds: rows.filter(row => stageIs(row.stage, 'beingBuilt')).length, waiting: rows.filter(row => row.order.line).length })

export function StopAll({ project, rows }: { project: string; rows: readonly OrderRow[] }) {
  const { builds, waiting } = countsOf(rows)
  if (!builds && !waiting) return null
  const ask = () => openDialog(close => <StopDialog project={project} onClose={close} />)
  return <ActionMenu kind="secondary" size="md" label="Work order list options" items={[{ id: 'stop-all', label: 'Stop all…', icon: 'close', danger: true, onSelect: ask }]} />
}

function StopDialog({ project, onClose }: { project: string; onClose: () => void }) {
  const { builds, waiting } = countsOf(useOrderRows(project))
  const keep = useRef<HTMLButtonElement>(null)
  const { state, error, send } = useSending('stop-all')
  const asked = useRef({ builds, waiting })
  if (state === 'idle') asked.current = { builds, waiting }
  const { title, body } = stopWords(asked.current.builds, asked.current.waiting)
  const stop = () => void send(requestId => factoryApi().stopAll(project, { requestId }), answer => {
    toast(stoppedWords(answer))
    onClose()
  })
  return (
    <Dialog title={title} role="alertdialog" width={440} onClose={onClose} className="press" initialFocus={keep} footer={<>
      <Button ref={keep} kind="ghost" onClick={onClose}>{state === 'idle' ? 'Keep building' : 'Close'}</Button>
      <Button kind="danger" loading={state !== 'idle'} onClick={stop}>Stop all</Button>
    </>}>
      <div className="dialog-body">
        <p>{body}</p>
        {state === 'lost' && <p role="status" className="press-note">No answer from Legan yet. It’s asked again by itself. Some builds may still run until it answers.</p>}
        {error && <p role="alert" className="press-error">{error}</p>}
      </div>
    </Dialog>
  )
}
