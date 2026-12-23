import { useEffect } from 'react'
import type { Requirement } from '../../../../../shared/index.ts'
import { Button, Callout, Icon, PropertyRow, PropertySection } from '../../../design-system/index.ts'
import { hrefTo, navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { blueprintState } from '../blueprints/state.ts'
import { useRequirements } from '../blueprints/useRequirements.ts'
import { DocPage } from '../docs/DocPage.tsx'
import { History } from '../docs/History.tsx'
import { SECTIONS } from '../docs/tree/sections.ts'
import { useRequirementRelations } from '../docs/useRelations.tsx'
import { compose, dialogs } from '../kit/compose.ts'
import { requirementSection } from '../kit/fields.ts'
import { recordPath } from '../kit/kinds.ts'
import { SpecMark, StageMark, stageOf } from '../kit/marks.tsx'
import { RecordNotFound, archiveRecord } from '../kit/RecordPage.tsx'
import { markOf, specState } from '../kit/spec.ts'
import { useEdits, useRecords } from '../kit/useEdits.ts'
import { eventsOf } from './events.ts'

export function RequirementPage({ params, query }: { params: Record<string, string>; query: Record<string, string> }) {
  const key = params['id'] ?? ''
  const requirement = useStore(s => s.requirements?.find(r => r.key === key))
  return requirement ? <Page key={requirement.id} requirement={requirement} asked={Number(query['revision']) || null} isNew={query['new'] === '1'} /> : <RecordNotFound kind="requirement" id={key} />
}

const NONE: never[] = []
const listed = new Intl.ListFormat('en', { type: 'conjunction' })

const Keys = ({ keys }: { keys: string[] }) => listed.formatToParts(keys).map((part, i) => part.type === 'element' ? <span key={i} className="fac-whole">{part.value}</span> : part.value)

function Page({ requirement: saved, asked, isNew }: { requirement: Requirement; asked: number | null; isNew: boolean }) {
  const edits = useEdits('requirements', saved)
  const requirement = edits.value
  const { id } = requirement
  const project = useStore(s => s.projects.find(p => p.id === requirement.project))
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const requirements = useRequirements(requirement.project)
  const blueprints = useRecords('blueprints', requirement.project).filter(b => b.requirements.includes(id))
  const workOrders = useRecords('workOrders', requirement.project).filter(o => o.pins?.requirements.some(p => p.id === id))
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
      primary={newBlueprint && <Button icon="plus" onClick={newBlueprint}>New blueprint</Button>}
      menu={[
        ...(dialogs.revisions ? [{ id: 'revisions', label: 'See revisions', icon: 'clock', disabled: !seeRevisions, onSelect: () => seeRevisions?.() }] : []),
        ...(requirement.archivedAt ? [] : [{ separator: true }, { id: 'archive', label: 'Archive', icon: 'folder', onSelect: () => archiveRecord('requirement', requirement) }]),
      ]}
      callout={older.length > 0 && (
        <Callout tone="pending" size="sm" icon="pencil" title={only ? `${only.key} was approved with revision ${only.revision}` : `${listed.format(pins)} were approved with earlier text`}>
          <p>Your later edits aren’t part of {only ? 'it' : 'them'}. Work orders keep using {only ? `revision ${only.revision}` : 'the approved revisions'} until you approve <Keys keys={pins} /> again.</p>
          {seeRevisions && <Button size="sm" onClick={seeRevisions}>See changes</Button>}
        </Callout>
      )}
      properties={(
        <PropertySection title="Properties">
          <PropertyRow icon={<SpecMark state={spec.state} frozen={<Icon name="docRow" />} />} label="Revision" {...(seeRevisions && { onClick: seeRevisions })}>{spec.words}</PropertyRow>
          <PropertyRow icon="folder" label="Section" className="doc-only-beside">{SECTIONS.requirement.find(one => one.id === requirementSection(requirement))?.label}</PropertyRow>
          <PropertyRow icon="checkCircle" label="Acceptance criteria" placeholder="No criteria yet">{requirement.criteria.length > 0 && (requirement.criteria.length === 1 ? '1 criterion' : `${requirement.criteria.length} criteria`)}</PropertyRow>
        </PropertySection>
      )}
      more={<>
        {(blueprints.length > 0 || newBlueprint) && (
          <PropertySection title="Blueprints">
            {blueprints.map(b => <PropertyRow key={b.id} icon={<SpecMark state={blueprintState(b, requirements, revisions).state} />} label="Blueprint" href={hrefTo(recordPath('blueprint', b.key))}>{b.title}</PropertyRow>)}
            {!blueprints.length && newBlueprint && <PropertyRow icon="plus" label="Blueprint" placeholder="Add blueprint" onClick={newBlueprint} />}
          </PropertySection>
        )}
        {workOrders.length > 0 && (
          <PropertySection title="Work orders">
            {workOrders.map(o => {
              const latest = attempts.find(a => a.id === o.latestAttempt)?.state
              return <PropertyRow key={o.id} icon={<StageMark stage={o.stage} latestAttempt={latest} />} label={stageOf(o.stage, latest).words} href={hrefTo(recordPath('workOrder', o.key))}>{o.title}</PropertyRow>
            })}
          </PropertySection>
        )}
      </>} />
  )
}
