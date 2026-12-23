import { useRef } from 'react'
import type { WorkOrder } from '../../../../../shared/index.ts'
import { Button, Menu, usePopover } from '../../../design-system/index.ts'
import { recordPath } from '../kit/kinds.ts'
import type { Edits } from '../kit/useEdits.ts'
import { useFixSource } from '../tests/useFixSource.ts'
import { MISSING, type MissingPart } from './missing.ts'
import { BlueprintPicker } from './OrderPicker.tsx'
import { useRepositories } from './repositories.ts'
import { repositoryItems } from './repositoryMenu.ts'

type Edit = Edits<'workOrders'>['edit']

const FIELD: Partial<Record<MissingPart, string>> = { text: '.wo-text [contenteditable=true]', criterion: '.fac-crit.is-new textarea' }

export function OrderMissing({ order, parts, edit }: { order: WorkOrder; parts: readonly MissingPart[]; edit: Edit }) {
  const list = useRef<HTMLUListElement>(null)
  const go = (part: MissingPart) => {
    const field = list.current?.closest('.wo-record')?.querySelector<HTMLElement>(FIELD[part]!)
    field?.scrollIntoView({ block: 'center' })
    field?.focus({ preventScroll: true })
  }
  return (
    <>
      <p id="wo-missing">Before it’s ready:</p>
      <ul ref={list} className="wo-missing" aria-labelledby="wo-missing">
        {parts.map(part => <li key={part}>{part === 'blueprint' || part === 'repository' ? <Pick part={part} order={order} edit={edit} /> : <Button kind="ghost" size="sm" className="wo-missing-part" onClick={() => go(part)}>{MISSING[part]}</Button>}</li>)}
      </ul>
    </>
  )
}

function Pick({ part, order, edit }: { part: 'blueprint' | 'repository'; order: WorkOrder; edit: Edit }) {
  const menu = usePopover<HTMLButtonElement>()
  const repositories = useRepositories(order.repository)
  const source = useFixSource(order)
  if (part === 'blueprint' && source && !source.blueprints.length) {
    const { key } = source.requirement
    return <Button kind="ghost" size="sm" className="wo-missing-part" to={recordPath('requirement', key)}>Approve a blueprint for {key}</Button>
  }
  return (
    <>
      <Button ref={menu.ref} kind="ghost" size="sm" className="wo-missing-part" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>{MISSING[part]}</Button>
      {menu.open && (part === 'blueprint' ? <BlueprintPicker order={order} anchor={menu.anchor} onClose={menu.close} />
        : <Menu anchor={menu.anchor} onClose={menu.close} label="Repository" width={320} search={repositories.length > 8} items={repositoryItems(repositories, order.repository, repository => edit({ repository }), order.project)} />)}
    </>
  )
}
