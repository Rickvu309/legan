import { useEffect } from 'react'
import type { Blueprint } from '../../../../../shared/index.ts'
import { ActivityItem, ActivityTimeline, Button, Callout, Icon, Menu, PropertyRow, PropertySection, SplitButton, toast, usePopover } from '../../../design-system/index.ts'
import { useDisplayPeople, useTime } from '../../../lib/presentation.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { whenText } from '../../../lib/when.ts'
import { compose } from '../kit/compose.ts'
import { dayText, listPath, recordPath } from '../kit/kinds.ts'
import { SpecMark, StageMark, stageOf } from '../kit/marks.tsx'
import { RecordBody, RecordNotFound, RecordPage, RefRow, Section, archiveRecord } from '../kit/RecordPage.tsx'
import { markOf } from '../kit/spec.ts'
import { useEdits, useRecords, type Edits } from '../kit/useEdits.ts'
import { useApprove } from './approve.ts'
import { eventsOf } from './events.ts'
import { openRevisions } from './Revisions.tsx'
import { MAX_LINKS, blueprintState, changedSentence, freezesSentence, marksOf, toggleLink, type BlueprintState, type LinkedRequirement } from './state.ts'
import { useRequirements } from './useRequirements.ts'

export function BlueprintPage({ params, query }: { params: Record<string, string>; query: Record<string, string> }) {
  const key = params['id'] ?? ''
  const blueprint = useStore(s => s.blueprints?.find(b => b.key === key))
  return blueprint ? <Page key={blueprint.id} blueprint={blueprint} asked={Number(query['revision']) || null} /> : <RecordNotFound kind="blueprint" id={key} />
}

const NONE: never[] = []
const OVER = new Set(['delivered', 'canceled'])

function Page({ blueprint: saved, asked }: { blueprint: Blueprint; asked: number | null }) {
  const edits = useEdits('blueprints', saved)
  const blueprint = edits.value
  const { id, key, approved } = blueprint
  const project = useStore(s => s.projects.find(p => p.id === blueprint.project))
  const requirements = useRequirements(blueprint.project)
  const savedRequirements = useStore(s => s.requirements) ?? NONE
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const attempts = useStore(s => s.workAttempts) ?? NONE
  const workOrders = useRecords('workOrders', blueprint.project).filter(o => o.pins?.blueprint.id === id)
  const state = blueprintState(blueprint, requirements, revisions)
  const newWorkOrder = compose.workOrder && project && !blueprint.archivedAt ? () => compose.workOrder!({ project: project.id, blueprint: id }) : null
  const { approving, approve } = useApprove(blueprint, newWorkOrder)
  const saving = edits.busy || state.linked.some(r => r.record && markOf(r.record) !== markOf(savedRequirements.find(one => one.id === r.id) ?? {}))
  const blocked = project ? state.blocked : 'Its project was deleted.'
  const using = workOrders.filter(o => o.pins?.blueprint.revision === approved?.revision && !OVER.has(o.stage)).length
  const seeRevisions = blueprint.revision ? () => openRevisions(blueprint) : null
  const [only] = state.moved
  const seeChanges = () => (!state.textChanged && state.moved.length === 1 && only?.record ? openRevisions(only.record, { against: only.revision! }) : openRevisions(blueprint))
  useEffect(() => {
    if (!asked) return
    navigate(recordPath('blueprint', saved.key), { replace: true })
    openRevisions(saved, { initial: asked })
  }, [asked, saved])
  const run = () => void approve(marksOf(blueprint, state.linked))
  const label = approved ? `Approve revision ${state.next}` : 'Approve'
  const stuck = !!blocked || saving

  return (
    <RecordPage kind="blueprint" record={blueprint} edits={edits}
      primary={blueprint.archivedAt ? null
        : state.state === 'approved' ? newWorkOrder && <Button kind="primary" icon="plus" onClick={newWorkOrder}>New work order</Button>
          : approved && newWorkOrder && !stuck && !approving
            ? <SplitButton onClick={run} menuLabel="More actions" menuItems={[{ id: 'work-order', label: 'New work order', icon: 'plus', onSelect: newWorkOrder }]}>{label}</SplitButton>
            : <Button kind="primary" loading={approving} disabled={stuck} title={saving && !blocked ? 'Saving your edits first' : undefined} onClick={run}>{label}</Button>}
      note={noteOf(blueprint, state, blocked, using)}
      menu={[
        { id: 'revisions', label: 'See revisions', icon: 'clock', disabled: !seeRevisions, onSelect: () => seeRevisions?.() },
        ...(state.state === 'edited' && newWorkOrder ? [{ id: 'work-order', label: `New work order from revision ${approved!.revision}`, icon: 'plus', onSelect: newWorkOrder }] : []),
        ...(blueprint.archivedAt ? [] : [{ separator: true }, { id: 'archive', label: 'Archive', icon: 'folder', onSelect: () => archiveRecord('blueprint', blueprint) }]),
      ]}
      callout={state.state === 'edited' && (
        <Callout tone="pending" size="sm" icon="pencil" title={state.words}>
          <p>{changedSentence(state, approved!.revision)}</p>
          <Button size="sm" onClick={seeChanges}>See changes</Button>
        </Callout>
      )}
      properties={(
        <PropertySection title="Properties">
          <PropertyRow icon={<SpecMark state={state.state} />} label="State" {...(seeRevisions && { onClick: seeRevisions })}>{state.words}</PropertyRow>
          <PropertyRow icon={<Icon name="project" className="iss-proj" />} label="Project" {...(project && { onClick: () => navigate(listPath('blueprint', project.id)) })}>{project?.name ?? 'Deleted project'}</PropertyRow>
        </PropertySection>
      )}>
      <Requirements blueprint={blueprint} edits={edits} linked={state.linked} all={requirements} />
      <RecordBody id={id} value={blueprint.body} placeholder="How will it be built? Name the parts, the data and the choices you made." onChange={body => edits.edit({ body })} />
      {workOrders.length > 0 && (
        <Section title="Work orders" count={workOrders.length}>
          <div className="fac-refs">
            {workOrders.map(o => {
              const latest = attempts.find(a => a.id === o.latestAttempt)?.state
              return <RefRow key={o.id} kind="workOrder" record={o} mark={<StageMark stage={o.stage} latestAttempt={latest} />} end={`${stageOf(o.stage, latest).words}, revision ${o.pins!.blueprint.revision}`} />
            })}
          </div>
        </Section>
      )}
      <div className="iss-rule" />
      <Activity blueprint={saved} />
      <span className="sr-only" role="status">{approving ? `Approving ${key}` : ''}</span>
    </RecordPage>
  )
}

function noteOf({ approved }: Blueprint, state: BlueprintState, blocked: string | null, using: number): string {
  if (state.state === 'approved') return `Approved revision ${approved!.revision}, ${dayText(approved!.at)}`
  if (blocked) return blocked
  if (approved && using) return `Approved revision ${approved.revision} is still used by ${using} ${using === 1 ? 'work order' : 'work orders'}.`
  return freezesSentence(state.linked)
}

type RequirementsProps = { blueprint: Blueprint; edits: Edits<'blueprints'>; linked: readonly LinkedRequirement[]; all: ReturnType<typeof useRequirements> }

function Requirements({ blueprint, edits, linked, all }: RequirementsProps) {
  const menu = usePopover<HTMLElement>()
  const toggle = (id: string) => {
    const requirements = toggleLink(edits.value, id, all)
    if (requirements.length > MAX_LINKS) toast(`A blueprint covers at most ${MAX_LINKS} requirements.`, { tone: 'error' })
    else edits.edit({ requirements })
  }
  const checked = new Set(linked.map(r => r.id))
  const offered = all.filter(r => !r.archivedAt || checked.has(r.id))
  const items = [
    ...linked.filter(r => !r.record).map(r => ({ id: r.id, label: 'A requirement that is gone', checked: true, keepOpen: true, onSelect: () => toggle(r.id) })),
    ...offered.map(r => ({ id: r.id, label: `${r.key} ${r.title}`, checked: checked.has(r.id), keepOpen: true, ...(r.archivedAt && { trail: 'Archived' }), onSelect: () => toggle(r.id) })),
  ]
  const write = () => compose.requirement?.({ project: blueprint.project })
  return (
    <Section title="Requirements" count={linked.length}
      action={<Button ref={menu.ref} kind="ghost" size="sm" icon="plus" aria-haspopup="menu" aria-expanded={menu.open} onClick={items.length ? menu.toggle : write}>{items.length ? 'Add requirement' : 'New requirement'}</Button>}>
      {linked.length ? (
        <div className="fac-refs">
          {linked.map(r => r.record
            ? <RefRow key={r.id} kind="requirement" record={r.record} mark={<SpecMark state={r.changed ? 'edited' : 'frozen'} frozen={<Icon name="docRow" />} />} end={r.words} />
            : <p key={r.id} className="fac-note">A linked requirement is gone. Remove the link with Add requirement.</p>)}
        </div>
      ) : <p className="fac-note">A blueprint is written for one or more requirements.</p>}
      {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} align="end" search width={340} label="Requirements" placeholder="Add requirement…" items={items} />}
    </Section>
  )
}

function Activity({ blueprint }: { blueprint: Blueprint }) {
  const time = useTime()
  const me = useStore(s => s.session.me)
  const name = useDisplayPeople().find(p => p.id === me)?.name ?? 'You'
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const workOrders = useStore(s => s.workOrders) ?? NONE
  return (
    <ActivityTimeline className="iss-activity">
      {eventsOf(blueprint, { revisions, workOrders }).map(e => <ActivityItem key={e.id} actor={me} actorName={name} action={e.text} time={time(whenText(e.at))} />)}
    </ActivityTimeline>
  )
}
