import { useEffect, useMemo } from 'react'
import type { Blueprint, Requirement } from '../../../../../shared/index.ts'
import { Button, Callout, Icon, Menu, PropertyRow, PropertySection, SplitButton, toast, usePopover } from '../../../design-system/index.ts'
import { ReasonButton } from '../kit/ReasonButton.tsx'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { DocPage } from '../docs/DocPage.tsx'
import { History } from '../docs/History.tsx'
import { orderStep } from '../docs/nextStep.ts'
import { SECTIONS } from '../docs/tree/sections.ts'
import { useBlueprintRelations } from '../docs/useRelations.tsx'
import { compose } from '../kit/compose.ts'
import { blueprintSection } from '../kit/fields.ts'
import { useNameOf } from '../kit/Step.tsx'
import { AuthorRow } from '../docs/AuthorRow.tsx'
import { byline } from '../../../lib/byline/byline.tsx'
import { dayText, recordPath } from '../kit/kinds.ts'
import { SpecMark } from '../kit/marks.tsx'
import { RecordNotFound, RefRow, Section } from '../kit/RecordPage.tsx'
import { stageIs } from '../kit/stages.ts'
import { useArriving } from '../kit/useArriving.ts'
import { recordSaved, useEdits, useEvery, useRecords, type Edits } from '../kit/useEdits.ts'
import { NamedFiles } from './NamedFiles.tsx'
import { useApprove } from './approve.ts'
import { eventsOf } from './events.ts'
import { LeftOutLine } from './LeftOut.tsx'
import { leftOut } from './leftOut.ts'
import { openRevisions } from './Revisions.tsx'
import { MAX_LINKS, blueprintState, changedSentence, freezesSentence, marksOf, toggleLink, type BlueprintState, type LinkedRequirement } from './state.ts'

export function BlueprintPage({ params, query }: { params: Record<string, string>; query: Record<string, string> }) {
  const key = params['id'] ?? ''
  const blueprint = useStore(s => s.blueprints?.find(b => b.key === key))
  return blueprint ? <Page key={blueprint.id} blueprint={blueprint} asked={Number(query['revision']) || null} isNew={query['new'] === '1'} /> : <RecordNotFound kind="blueprint" id={key} />
}

const NONE: never[] = []

function Page({ blueprint: saved, asked, isNew }: { blueprint: Blueprint; asked: number | null; isNew: boolean }) {
  const edits = useEdits('blueprints', saved)
  const blueprint = edits.value
  const { id, key, approved } = blueprint
  const project = useStore(s => s.projects.find(p => p.id === blueprint.project))
  const requirements = useEvery('requirements', blueprint.project)
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const everyOrder = useRecords('workOrders', blueprint.project)
  const workOrders = everyOrder.filter(o => o.pins?.blueprint.id === id)
  const state = blueprintState(blueprint, requirements, revisions)
  const allOrders = useStore(s => s.workOrders) ?? NONE
  const relations = useBlueprintRelations(blueprint, state.linked)
  const newWorkOrder = compose.workOrder && project && !blueprint.archivedAt ? () => compose.workOrder!({ project: project.id, blueprint: id }) : null
  const arriving = useArriving()
  const nameOf = useNameOf()
  const left = useMemo(() => (arriving || state.state !== 'approved' ? null : leftOut({ id, approved }, everyOrder, revisions)), [arriving, state.state, id, approved, everyOrder, revisions])
  const { approving, approve } = useApprove(blueprint, () => Promise.all([edits.saved(), ...state.linked.map(one => recordSaved('requirements', one.id))]), newWorkOrder)
  const orders = orderStep((relations.find(group => group.label === 'Work orders')?.rows ?? []).flatMap(({ key: order, group }) => (group ? [{ key: order, group }] : [])))
  const blocked = project ? state.blocked : 'Its project was deleted.'
  const using = workOrders.filter(o => o.pins?.blueprint.revision === approved?.revision && !stageIs(o.stage, 'over')).length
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

  return (
    <DocPage kind="blueprint" record={blueprint} edits={edits} isNew={isNew} placeholder="How will it be built? Name the parts, the data and the choices you made." relations={relations}
      history={<History record={blueprint} events={eventsOf(saved, { revisions, workOrders: allOrders })} />}
      primary={blueprint.archivedAt ? null
        : state.state === 'approved' && orders.open ? <Button kind="primary" icon="arrowRight" to={recordPath('workOrder', orders.open)}>{`Open ${orders.open}`}</Button>
        : state.state === 'approved' ? newWorkOrder && <Button kind="primary" icon="plus" onClick={newWorkOrder}>New work order</Button>
          : approved && newWorkOrder && !blocked && !approving
            ? <SplitButton onClick={run} menuLabel="More actions" menuItems={[{ id: 'work-order', label: 'New work order', icon: 'plus', onSelect: newWorkOrder }]}>{label}</SplitButton>
            : <ReasonButton kind="primary" loading={approving} reason={blocked} onClick={run}>{label}</ReasonButton>}
      hint={state.state === 'approved' ? null : hintOf(blueprint, state, blocked, using)}
      note={state.state === 'approved' && <>
        {approvedWords(approved!, nameOf) + (orders.words ? `. ${orders.words}.` : '')}
        {project && newWorkOrder && <LeftOutLine left={left} start={criteria => compose.workOrder!({ project: project.id, blueprint: id, criteria })} />}
      </>}
      menu={[
        ...(state.state === 'approved' && orders.open && newWorkOrder ? [{ id: 'work-order', label: 'New work order', icon: 'plus', onSelect: newWorkOrder }] : []),
        ...(state.state === 'edited' && newWorkOrder ? [{ id: 'work-order', label: `New work order from revision ${approved!.revision}`, icon: 'plus', onSelect: newWorkOrder }] : []),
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
          <AuthorRow textBy={blueprint.textBy} />
          <PropertyRow icon="folder" label="Section" className="doc-only-beside">{SECTIONS.blueprint.find(one => one.id === blueprintSection(blueprint))?.label}</PropertyRow>
        </PropertySection>
      )}
      after={<>
        {(project?.repository || blueprint.read) && <NamedFiles body={blueprint.body} read={blueprint.read}>{(list, count) => <Section title="Files it names" count={count}>{list}</Section>}</NamedFiles>}
        <Requirements blueprint={blueprint} edits={edits} linked={state.linked} all={requirements} />
        <span className="sr-only" role="status">{approving ? `Approving ${key}` : ''}</span>
      </>} />
  )
}

function approvedWords({ revision, by, agent, at }: NonNullable<Blueprint['approved']>, nameOf: (id: string) => string): string {
  return `Approved revision ${revision}${agent ? ` by ${byline(nameOf(by), agent)}` : ''}, ${dayText(at)}`
}

function hintOf({ approved }: Blueprint, state: BlueprintState, blocked: string | null, using: number): string {
  if (blocked) return blocked
  if (approved && using) return `Approved revision ${approved.revision} is still used by ${using} ${using === 1 ? 'work order' : 'work orders'}.`
  return freezesSentence(state.linked)
}

type RequirementsProps = { blueprint: Blueprint; edits: Edits<'blueprints'>; linked: readonly LinkedRequirement[]; all: readonly Requirement[] }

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
