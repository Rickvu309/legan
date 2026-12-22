import { useState } from 'react'
import type { WorkOrder } from '../../../../../shared/index.ts'
import { Button, Callout, Checkbox, Dialog, openDialog, toast } from '../../../design-system/index.ts'
import { newRequestId } from '../../../lib/remote/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { getState } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { dayText } from '../kit/kinds.ts'
import { takeCriteria, type CriterionChange, type NewerRevision } from './newer.ts'
import { revisionPath } from './links.ts'
import { refusalOf } from './useOrderAction.ts'

const WORDS: Record<CriterionChange['change'], string> = { added: 'New', changed: 'Changed', removed: 'Removed' }

async function move(order: WorkOrder, newer: NewerRevision, saved: () => Promise<void>, taken: ReadonlySet<string>): Promise<void> {
  await saved()
  const own = getState().workOrders?.find(one => one.id === order.id)?.criteria ?? order.criteria
  await factoryApi().moveWorkOrder(order.id, {
    requestId: newRequestId('pins'), revision: newer.blueprint.to, ...(taken.size > 0 && { criteria: takeCriteria(own, newer.criteria, taken) }),
  })
  toast(`${order.key} builds from revision ${newer.blueprint.to} now`)
}

export function NewerCallout({ order, newer, building, saved }: { order: WorkOrder; newer: NewerRevision; building: number | null; saved: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const { key, from, to, at } = newer.blueprint
  const review = () => openDialog(close => <NewerDialog order={order} newer={newer} locked={building !== null} saved={saved} close={close} />)
  const use = async () => {
    if (newer.criteria.length) return review()
    setBusy(true)
    try {
      await move(order, newer, saved, new Set())
    } catch (error) {
      toast(refusalOf(error), { tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Callout size="sm" title={`${key} has a newer approved revision`}>
      <p>This work order builds from revision {from}. Revision {to} was approved {dayText(at)}.{building !== null && ` Wait for attempt ${building} to finish.`}</p>
      <div className="fac-callout-acts">
        <Button size="sm" loading={busy} disabled={building !== null} onClick={() => void use()}>Use revision {to}</Button>
        <Button size="sm" onClick={review}>See changes</Button>
      </div>
    </Callout>
  )
}

function NewerDialog({ order, newer, locked, saved, close }: { order: WorkOrder; newer: NewerRevision; locked: boolean; saved: () => Promise<void>; close: () => void }) {
  const untouched = ({ id, change, before }: CriterionChange) => change === 'added' || order.criteria.some(one => one.id === id && one.text === before)
  const [taken, setTaken] = useState<ReadonlySet<string>>(() => new Set(newer.criteria.filter(untouched).map(one => one.id)))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const { blueprint, requirements, criteria } = newer
  const toggle = (id: string, on: boolean) => setTaken(ids => new Set(on ? [...ids, id] : [...ids].filter(one => one !== id)))
  const use = async () => {
    setBusy(true)
    setProblem(null)
    try {
      await move(order, newer, saved, taken)
      close()
    } catch (error) {
      setBusy(false)
      setProblem(refusalOf(error))
    }
  }
  const sources = [{ kind: 'blueprint' as const, key: blueprint.key, from: blueprint.from, to: blueprint.to }, ...requirements.map(one => ({ kind: 'requirement' as const, ...one }))]
  return (
    <Dialog width={600} title={`What revision ${blueprint.to} changes in ${order.key}`} onClose={close} footer={<>
      <Button onClick={close}>{locked ? 'Close' : 'Cancel'}</Button>
      {!locked && <Button kind="primary" loading={busy} onClick={() => void use()}>Use revision {blueprint.to}</Button>}
    </>}>
      <div className="dialog-body">
        <ul className="wo-sources">
          {sources.map(one => (
            <li key={one.key}>
              <a href={hrefTo(one.to === null ? revisionPath(one.kind, one.key, one.from) : revisionPath(one.kind, one.key, one.to))} onClick={close}><span className="type-id">{one.key}</span></a>
              <span>{one.from === null ? `added, revision ${one.to}` : one.to === null ? 'no longer part of the blueprint' : `revision ${one.from} to revision ${one.to}`}</span>
            </li>
          ))}
        </ul>
        {criteria.length ? (
          <section aria-label="Acceptance criteria that changed">
            <h3 className="fac-head">Acceptance criteria that changed</h3>
            <p className="fac-hint">The ones you tick replace what {order.key} has. The rest of its criteria stay as they are.</p>
            <ul className="wo-changes">
              {criteria.map(one => (
                <li key={one.id} className="wo-change">
                  <Checkbox checked={taken.has(one.id)} disabled={locked} label={`${WORDS[one.change]}: ${one.after ?? one.before}`} onChange={on => toggle(one.id, on)} />
                  <div className="wo-change-text">
                    {one.before !== null && <del>{one.before}</del>}
                    {one.after !== null && <p>{one.after}</p>}
                  </div>
                  <span className="wo-change-end">{WORDS[one.change]}, <span className="type-id">{one.requirement}</span></span>
                </li>
              ))}
            </ul>
          </section>
        ) : <p className="fac-hint">No acceptance criteria changed.</p>}
        {problem && <p className="wo-problem" role="alert">{problem}</p>}
      </div>
    </Dialog>
  )
}
