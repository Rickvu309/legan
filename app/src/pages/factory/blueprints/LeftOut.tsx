import { useRef } from 'react'
import { Button, Dialog, openDialog } from '../../../design-system/index.ts'
import { leftStep } from '../docs/nextStep.ts'
import { RefRow } from '../kit/RecordPage.tsx'
import type { LeftOut } from './leftOut.ts'

type Start = (criteria: string[]) => void

export function LeftOutLine({ left, start }: { left: readonly LeftOut[] | null; start: Start }) {
  const line = useRef<HTMLButtonElement>(null)
  const words = leftStep(left)
  if (!left || !words) return null
  const open = () => openDialog(close => (
    <LeftOutDialog left={left} close={close} start={criteria => {
      close()
      line.current?.focus({ preventScroll: true })
      start(criteria)
    }} />
  ))
  return <Button ref={line} kind="ghost" size="sm" className="doc-note-line" aria-haspopup="dialog" onClick={open}>{words}</Button>
}

function LeftOutDialog({ left, start, close }: { left: readonly LeftOut[]; start: Start; close: () => void }) {
  const first = useRef<HTMLButtonElement>(null)
  const requirements = [...new Map(left.map(one => [one.requirement.id, one.requirement])).values()]
  return (
    <Dialog width={600} title="Criteria in no work order" onClose={close} initialFocus={first} footer={<>
      <Button onClick={close}>Close</Button>
      <Button ref={first} kind="primary" icon="plus" onClick={() => start(left.map(one => one.id))}>New work order</Button>
    </>}>
      <div className="dialog-body">
        <p className="fac-hint">You approved these, but no work order has them yet. A new work order starts with all of them, and you can remove some there.</p>
        {requirements.map(requirement => (
          <section key={requirement.id} className="fac-left" aria-label={`${requirement.key} ${requirement.title}`}>
            <div className="fac-refs"><RefRow kind="requirement" record={requirement} onClick={close} /></div>
            <ul className="fac-crit-list">
              {left.filter(one => one.requirement.id === requirement.id).map(one => (
                <li key={one.id} className="fac-crit"><p className="fac-crit-text">{one.text}{one.before && <span className="fac-hint fac-left-before">Changed after {one.before}</span>}</p></li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  )
}
