import type { SpecPin, WorkAttempt, WorkOrder, WorkOrderStage } from '../../../../../shared/index.ts'
import { ActivityItem, ActivityTimeline, Button, Icon, Menu, PropertyRow, PropertySection, Textarea, Tooltip, confirmDialog, usePopover } from '../../../design-system/index.ts'
import { useDisplayPeople, useTime } from '../../../lib/presentation.ts'
import { newRequestId } from '../../../lib/remote/index.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { whenText } from '../../../lib/when.ts'
import { factoryApi } from '../api.ts'
import { Criteria } from '../kit/Criteria.tsx'
import { listPath } from '../kit/kinds.ts'
import { SpecMark, StageMark, stageOf } from '../kit/marks.tsx'
import { RecordBody, RecordNotFound, RecordPage, Section } from '../kit/RecordPage.tsx'
import { repositoryName } from '../kit/repository.ts'
import { markOf } from '../kit/spec.ts'
import { useEdits } from '../kit/useEdits.ts'
import { eventsOf } from './events.ts'
import { revisionPath } from './links.ts'
import { missingOf } from './missing.ts'
import { NewerCallout } from './Newer.tsx'
import { newerRevision } from './newer.ts'
import { useRepositories } from './repositories.ts'
import { repositoryItems } from './repositoryMenu.ts'
import { slots, type Step } from './slots.ts'
import { refusalOf, useOrderAction } from './useOrderAction.ts'
import './work-orders.css'

type RouteProps = { params: Record<string, string>; query: Record<string, string> }

export function WorkOrderPage({ params, query }: RouteProps) {
  const key = params['id'] ?? ''
  const order = useStore(s => s.workOrders?.find(one => one.key === key))
  return order ? <Page key={order.id} order={order} open={Number(query['attempt']) || null} /> : <RecordNotFound kind="workOrder" id={key} />
}

const NONE: never[] = []
const BUILDING: ReadonlySet<WorkOrderStage> = new Set(['queued', 'running', 'needs_input'])
const CAN_MOVE: ReadonlySet<WorkOrderStage> = new Set(['draft', 'ready', 'failed', 'review', 'changes_requested', ...BUILDING])
const CAN_CANCEL = (stage: WorkOrderStage) => stage !== 'delivering' && stage !== 'delivered' && stage !== 'canceled'

function Page({ order: saved, open }: { order: WorkOrder; open: number | null }) {
  const edits = useEdits('workOrders', saved)
  const order = edits.value
  const { id, key, stage } = order
  const project = useStore(s => s.projects.find(one => one.id === order.project))
  const blueprints = useStore(s => s.blueprints) ?? NONE
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const attempts = (useStore(s => s.workAttempts) ?? NONE).filter(one => one.order === id).toSorted((a, b) => a.n - b.n)
  const latest = attempts.find(one => one.id === order.latestAttempt)
  const { words } = stageOf(stage, latest?.state)
  const newer = CAN_MOVE.has(stage) ? newerRevision(order, { blueprints, revisions }) : null
  const action = useOrderAction(saved)
  const build = slots.useBuild(order, attempts, edits.busy)
  const review = slots.useReview(order, attempts, edits.busy)
  const delivery = slots.useDelivery(order, attempts, edits.busy)
  const step = ownStep(order, edits.busy, action) ?? delivery ?? review ?? build
  const { AttemptsSlot, DeliverySlot, TargetSlot } = slots
  const cancel = () => void confirmDialog({
    title: `Cancel ${key}?`, body: 'It stays in the list with its attempts and reviews. A build that is running stops.', confirm: 'Cancel work order', cancel: 'Keep it', danger: true,
    onConfirm: () => factoryApi().changeWorkOrder(id, 'cancel', { requestId: newRequestId('cancel') }).catch(error => { throw new Error(refusalOf(error), { cause: error }) }),
  })
  return (
    <RecordPage kind="workOrder" record={order} edits={edits}
      primary={step?.primary}
      note={step?.note ?? build?.note}
      menu={[
        ...(stage === 'ready' ? [{ id: 'draft', label: 'Move back to draft', icon: 'back', onSelect: () => void action.change('draft') }] : []),
        ...(stage === 'canceled' ? [{ id: 'reopen', label: 'Reopen work order', icon: 'back', onSelect: () => void action.change('reopen') }] : []),
        ...(CAN_CANCEL(stage) ? [{ separator: true }, { id: 'cancel', label: 'Cancel work order…', icon: 'close', onSelect: cancel }] : []),
      ]}
      callout={<>
        {DeliverySlot && <DeliverySlot order={order} attempts={attempts} {...(build?.buildAgain && { onBuildAgain: build.buildAgain })} />}
        {AttemptsSlot && <AttemptsSlot order={order} attempts={attempts} open={open} />}
        {newer && <NewerCallout order={order} newer={newer} building={BUILDING.has(stage) ? order.attempts : null} saving={edits.busy} />}
      </>}
      properties={<>
        {TargetSlot && <TargetSlot order={order} attempts={attempts} />}
        <PropertySection title="Properties">
          <PropertyRow icon={<span className="wo-stage"><StageMark stage={stage} latestAttempt={latest?.state} /></span>} label="Stage">{words}</PropertyRow>
          <PropertyRow icon={<Icon name="project" className="iss-proj" />} label="Project" {...(project && { onClick: () => navigate(listPath('workOrder', project.id)) })}>{project?.name ?? 'Deleted project'}</PropertyRow>
          <RepositoryRow value={order.repository} onPick={repository => edits.edit({ repository })} />
        </PropertySection>
      </>}
      more={order.pins && (
        <PropertySection title="Built from">
          <SourceRow kind="blueprint" pin={order.pins.blueprint} />
          {order.pins.requirements.map(pin => <SourceRow key={pin.id} kind="requirement" pin={pin} />)}
        </PropertySection>
      )}>
      <RecordBody id={id} value={order.body} placeholder="What should the agent build?" onChange={body => edits.edit({ body })} />
      <Section title="Out of scope">
        <Textarea bare autoSize rows={1} className="wo-scope type-reading" aria-label="Out of scope" placeholder="What should the agent leave alone?" value={order.outOfScope} onChange={e => edits.edit({ outOfScope: e.target.value })} />
      </Section>
      <Criteria value={order.criteria} onChange={criteria => edits.edit({ criteria })} />
      <div className="iss-rule" />
      <Activity order={saved} attempts={attempts} />
    </RecordPage>
  )
}

function ownStep(order: WorkOrder, saving: boolean, { busy, change }: ReturnType<typeof useOrderAction>): Step | null {
  if (order.stage === 'canceled') return { primary: null, note: 'You canceled this work order.' }
  if (order.stage !== 'draft') return null
  const missing = missingOf(order)
  return {
    note: missing ?? 'Says the text is finished. Nothing is built until you press Build.',
    primary: (
      <Tooltip label={!missing && saving ? 'Saving your edits first' : ''}>
        <span><Button kind="primary" loading={busy} disabled={!!missing || saving} onClick={() => void change('ready')}>Mark ready</Button></span>
      </Tooltip>
    ),
  }
}

function RepositoryRow({ value, onPick }: { value: string | null; onPick: (key: string) => void }) {
  const menu = usePopover<HTMLElement>()
  const choices = useRepositories(value)
  return (
    <>
      <PropertyRow ref={menu.ref} icon="folder" label="Repository" placeholder="Choose repository" aria-expanded={menu.open} onClick={menu.toggle}>{value && repositoryName(value)}</PropertyRow>
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} label="Repository" width={320} search={choices.length > 8} items={repositoryItems(choices, value, onPick)} />}
    </>
  )
}

function SourceRow({ kind, pin }: { kind: 'blueprint' | 'requirement'; pin: SpecPin }) {
  const record = useStore(s => (kind === 'blueprint' ? s.blueprints : s.requirements)?.find(one => one.id === pin.id))
  const revision = useStore(s => s.factoryRevisions?.find(one => one.of === pin.id && one.n === pin.revision))
  const key = record?.key ?? revision?.key ?? pin.id
  const edited = !!record && !!revision && markOf(record) !== revision.mark
  return (
    <PropertyRow icon={kind === 'blueprint' ? <SpecMark state="approved" /> : 'docRow'} label={kind === 'blueprint' ? 'Blueprint' : 'Requirement'} tip={revision?.title ?? record?.title ?? ''}
      trailing={edited && 'Edited since'} onClick={() => navigate(revisionPath(kind, key, pin.revision))}>
      {`${key}, revision ${pin.revision}`}
    </PropertyRow>
  )
}

function Activity({ order, attempts }: { order: WorkOrder; attempts: readonly WorkAttempt[] }) {
  const time = useTime()
  const me = useStore(s => s.session.me)
  const name = useDisplayPeople().find(one => one.id === me)?.name ?? 'You'
  const reviews = useStore(s => s.workReviews) ?? NONE
  const deliveries = useStore(s => s.workDeliveries) ?? NONE
  const { AttemptLine } = slots
  return (
    <ActivityTimeline className="iss-activity">
      {eventsOf(order, { attempts, reviews, deliveries }).map(({ id, at, text, attempt }) => attempt && AttemptLine
        ? <AttemptLine key={id} order={order} attempts={attempts} attempt={attempt} />
        : <ActivityItem key={id} actor={me} actorName={name} action={text} time={time(whenText(at))} />)}
    </ActivityTimeline>
  )
}
