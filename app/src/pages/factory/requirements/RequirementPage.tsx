import { useEffect } from 'react'
import type { Requirement } from '../../../../../shared/index.ts'
import { Button, Callout, Icon, PropertyRow, PropertySection } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { blueprintState } from '../blueprints/state.ts'
import { DocPage } from '../docs/DocPage.tsx'
import { History } from '../docs/History.tsx'
import { blueprintStep } from '../docs/nextStep.ts'
import { SECTIONS } from '../docs/tree/sections.ts'
import { useRequirementRelations } from '../docs/useRelations.tsx'
import { compose, dialogs } from '../kit/compose.ts'
import { requirementSection } from '../kit/fields.ts'
import { recordPath } from '../kit/kinds.ts'
import { SpecMark } from '../kit/marks.tsx'
import { RecordNotFound } from '../kit/RecordPage.tsx'
import { markOf, specState } from '../kit/spec.ts'
import { useEdits, useEvery, useRecords } from '../kit/useEdits.ts'
import { eventsOf } from './events.ts'

export function RequirementPage({ params, query }: { params: Record<string, string>; query: Record<string, string> }) {
  const key = params['id'] ?? ''
  const requirement = useStore(s => s.requirements?.find(r => r.key === key))
  return requirement ? <Page key={requirement.id} requirement={requirement} asked={Number(query['revision']) || null} isNew={query['new'] === '1'} /> : <RecordNotFound kind="requirement" id={key} />
}

const NONE: never[] = []
const listed = new Intl.ListFormat('en', { type: 'conjunction' })

const MOST_NAMED = 3
const shortened = (keys: string[]) => keys.length > MOST_NAMED ? [...keys.slice(0, MOST_NAMED), `${keys.length - MOST_NAMED} more`] : keys

const Keys = ({ keys }: { keys: string[] }) => listed.formatToParts(keys).map((part, i) => part.type === 'element' ? <span key={i} className="fac-whole">{part.value}</span> : part.value)

function Page({ requirement: saved, asked, isNew }: { requirement: Requirement; asked: number | null; isNew: boolean }) {
  const edits = useEdits('requirements', saved)
  const requirement = edits.value
  const { id } = requirement
  const project = useStore(s => s.projects.find(p => p.id === requirement.project))
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const blueprints = useRecords('blueprints', requirement.project).filter(b => b.requirements.includes(id))
  const requirements = useEvery('requirements', requirement.project)
  const attempts = useStore(s => s.workAttempts) ?? NONE
  const proposals = useStore(s => s.specProposals) ?? NONE
  const allOrders = useStore(s => s.workOrders) ?? NONE
  const relations = useRequirementRelations(requirement)
  const spec = specState(requirement)
  const mark = markOf(requirement)
  const pinnedBy = blueprints.flatMap(b => {
    const pin = b.approved?.requirements.find(p => p.id === id)
    return pin ? [{ key: b.key, revision: pin.revision }] : []
  })
  const older = pinnedBy.filter(pin => {
    const kept = pin.revision === requirement.revision ? requirement.revisionMark : revisions.find(r => r.id === `${id}:${pin.revision}`)?.mark
    return kept != null && kept !== mark
  })
  const newBlueprint = compose.blueprint && project ? () => compose.blueprint!({ project: project.id, requirements: [id] }) : null
  const next = blueprintStep(blueprints.map(b => ({ key: b.key, title: b.title, createdAt: b.createdAt, state: blueprintState(b, requirements, revisions).state })))
  const seeRevisions = dialogs.revisions && requirement.revision ? () => dialogs.revisions!(requirement) : null
  useEffect(() => {
    if (!asked) return
    navigate(recordPath('requirement', saved.key), { replace: true })
    dialogs.revisions?.(saved, asked)
  }, [asked, saved])
  const pins = older.map(o => o.key)
  const only = older.length === 1 ? older[0] : null
  return (
    <DocPage kind="requirement" record={requirement} edits={edits} isNew={isNew} placeholder="What should it do, for whom, and why?" relations={relations}
      history={<History record={requirement} events={eventsOf(saved, { revisions, workOrders: allOrders, proposals, attempts })} />}
      primary={next ? <Button icon="arrowRight" to={recordPath('blueprint', next.key)}>{`Open ${next.key}`}</Button> : newBlueprint && <Button icon="plus" onClick={newBlueprint}>New blueprint</Button>}
      note={next?.words}
      menu={[
        ...(dialogs.revisions ? [{ id: 'revisions', label: 'See revisions', icon: 'clock', disabled: !seeRevisions, onSelect: () => seeRevisions?.() }] : []),
        ...(next && newBlueprint ? [{ id: 'blueprint', label: 'New blueprint', icon: 'plus', onSelect: newBlueprint }] : []),
      ]}
      callout={older.length > 0 && (
        <Callout tone="pending" size="sm" icon="pencil" title={only ? `${only.key} was approved with revision ${only.revision}` : `${listed.format(shortened(pins))} were approved with earlier text`}>
          {pins.length > MOST_NAMED ? <p>Your later edits aren’t in them. Work orders use the approved text until you approve them again.</p> : <p>Your later edits aren’t part of {only ? 'it' : 'them'}. Work orders keep using {only ? `revision ${only.revision}` : 'the approved revisions'} until you approve <Keys keys={pins} /> again.</p>}
          {seeRevisions && <Button size="sm" onClick={seeRevisions}>See changes</Button>}
        </Callout>
      )}
      properties={(
        <PropertySection title="Properties">
          <PropertyRow icon={<SpecMark state={spec.state} frozen={<Icon name="docRow" />} />} label="Revision" {...(seeRevisions && { onClick: seeRevisions })}>{spec.words}</PropertyRow>
          <PropertyRow icon="folder" label="Section" className="doc-only-beside">{SECTIONS.requirement.find(one => one.id === requirementSection(requirement))?.label}</PropertyRow>
          <PropertyRow icon="checkCircle" label="Acceptance criteria" placeholder="No criteria yet">{requirement.criteria.length > 0 && (requirement.criteria.length === 1 ? '1 criterion' : `${requirement.criteria.length} criteria`)}</PropertyRow>
        </PropertySection>
      )} />
  )
}
