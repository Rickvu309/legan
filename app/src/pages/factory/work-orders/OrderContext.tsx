import type { SpecPin, WorkOrder } from '../../../../../shared/index.ts'
import { IconButton, PropertyRow, PropertySection, usePopover } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { recordPath } from '../kit/kinds.ts'
import { StepName } from '../kit/Step.tsx'
import { approvalStepOf, stepOf } from '../kit/steps.ts'
import { useShortList } from '../kit/ShortList.tsx'
import { markOf } from '../kit/spec.ts'
import { revisionPath } from './links.ts'
import { OrderLink } from './OrderLink.tsx'
import { BlueprintPicker } from './OrderPicker.tsx'
import { settled } from './rows.ts'
import { slots } from './slots.ts'

const NONE: never[] = []
const FIRST = 8

export const canPickBlueprint = ({ attempts, stage, pins }: WorkOrder): boolean => stage !== 'canceled' && !attempts || !pins

export function OrderContext({ order }: { order: WorkOrder }) {
  const menu = usePopover<HTMLButtonElement>()
  const first = usePopover<HTMLElement>()
  const { pins } = order
  const cases = (useStore(s => s.testCases) ?? NONE).filter(one => !one.archivedAt && !!one.requirement && pins?.requirements.some(pin => pin.id === one.requirement))
  const { shown, more } = useShortList(cases, { first: FIRST })
  const { CustomerVoice } = slots
  const nothing = settled(order) && !pins
  if (nothing && !CustomerVoice) return null
  return (
    <PropertySection {...(!nothing && { title: 'Context' })} className="wo-group" action={pins && canPickBlueprint(order) && (
      <IconButton ref={menu.ref} size="sm" icon="pencil" label="Change blueprint" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle} />
    )}>
      {pins ? <>
        <ul className="wo-links">
          <Source kind="blueprint" pin={pins.blueprint} />
          {pins.requirements.map(pin => <Source key={pin.id} kind="requirement" pin={pin} />)}
          {shown.map(one => <OrderLink key={one.id} to={recordPath('testCase', one.key)} name={one.title} icon="checkCircle" meta={`${one.key}, test case`} />)}
        </ul>
        {more}
      </> : !nothing && <PropertyRow ref={first.ref} icon="plus" placeholder="Choose blueprint" aria-haspopup="menu" aria-expanded={first.open} onClick={first.toggle} />}
      {CustomerVoice && <CustomerVoice kind="workOrder" id={order.id} project={order.project} />}
      {menu.open && <BlueprintPicker order={order} anchor={menu.anchor} onClose={menu.close} align="end" />}
      {first.open && <BlueprintPicker order={order} anchor={first.anchor} onClose={first.close} align="end" />}
    </PropertySection>
  )
}

function Source({ kind, pin }: { kind: 'blueprint' | 'requirement'; pin: SpecPin }) {
  const record = useStore(s => (kind === 'blueprint' ? s.blueprints : s.requirements)?.find(one => one.id === pin.id))
  const revision = useStore(s => s.factoryRevisions?.find(one => one.of === pin.id && one.n === pin.revision))
  const key = record?.key ?? revision?.key ?? pin.id
  const approval = kind === 'blueprint' && revision ? approvalStepOf(revision) : undefined
  const step = approval && stepOf(approval)
  const edited = !!record && !!revision && markOf(record) !== revision.mark
  return (
    <OrderLink button to={revisionPath(kind, key, pin.revision)} name={revision?.title ?? record?.title ?? key} icon={kind === 'blueprint' ? 'facBlueprints' : 'facRequirements'}
      meta={<><span>{`${key}, revision ${pin.revision}`}</span>{edited && <span className="wo-edited">Edited since</span>}{false && <span>Approved by <StepName step={step} /></span>}</>} />
  )
}
