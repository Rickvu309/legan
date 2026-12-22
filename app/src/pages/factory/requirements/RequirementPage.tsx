import { useEffect } from 'react'
import type { Requirement } from '../../../../../shared/index.ts'
import { ActivityItem, ActivityTimeline, Button, Callout, Icon, PropertyRow, PropertySection } from '../../../design-system/index.ts'
import { useDisplayPeople, useTime } from '../../../lib/presentation.ts'
import { navigate } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { whenText } from '../../../lib/when.ts'
import { blueprintState } from '../blueprints/state.ts'
import { useRequirements } from '../blueprints/useRequirements.ts'
import { compose, dialogs } from '../kit/compose.ts'
import { Criteria } from '../kit/Criteria.tsx'
import { listPath, recordPath } from '../kit/kinds.ts'
import { SpecMark, StageMark, stageOf } from '../kit/marks.tsx'
import { RecordBody, RecordNotFound, RecordPage, RefRow, Section, archiveRecord } from '../kit/RecordPage.tsx'
import { markOf, specState } from '../kit/spec.ts'
import { useEdits, useRecords } from '../kit/useEdits.ts'
import { eventsOf } from './events.ts'

export function RequirementPage({ params, query }: { params: Record<string, string>; query: Record<string, string> }) {
  const key = params['id'] ?? ''
  const requirement = useStore(s => s.requirements?.find(r => r.key === key))
  return requirement ? <Page key={requirement.id} requirement={requirement} asked={Number(query['revision']) || null} /> : <RecordNotFound kind="requirement" id={key} />
}

const NONE: never[] = []
const listed = new Intl.ListFormat('en', { type: 'conjunction' })

const Keys = ({ keys }: { keys: string[] }) => listed.formatToParts(keys).map((part, i) => part.type === 'element' ? <span key={i} className="fac-whole">{part.value}</span> : part.value)

function Page({ requirement: saved, asked }: { requirement: Requirement; asked: number | null }) {
  const edits = useEdits('requirements', saved)
  const requirement = edits.value
  const { id } = requirement
  const project = useStore(s => s.projects.find(p => p.id === requirement.project))
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const requirements = useRequirements(requirement.project)
  const blueprints = useRecords('blueprints', requirement.project).filter(b => b.requirements.includes(id))
  const workOrders = useRecords('workOrders', requirement.project).filter(o => o.pins?.requirements.some(p => p.id === id))
  const attempts = useStore(s => s.workAttempts) ?? NONE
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
    <RecordPage kind="requirement" record={requirement} edits={edits}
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
          <PropertyRow icon={<Icon name="project" className="iss-proj" />} label="Project" {...(project && { onClick: () => navigate(listPath('requirement', project.id)) })}>{project?.name ?? 'Deleted project'}</PropertyRow>
        </PropertySection>
      )}
      more={<>
        {(blueprints.length > 0 || newBlueprint) && (
          <PropertySection title="Blueprints" className={blueprints.length ? 'fac-side-only' : ''}>
            {blueprints.map(b => <PropertyRow key={b.id} icon={<SpecMark state={blueprintState(b, requirements, revisions).state} />} label="Blueprint" onClick={() => navigate(recordPath('blueprint', b.key))}>{`${b.key} ${b.title}`}</PropertyRow>)}
            {!blueprints.length && newBlueprint && <PropertyRow icon="plus" label="Blueprint" placeholder="Add blueprint" onClick={newBlueprint} />}
          </PropertySection>
        )}
        {workOrders.length > 0 && (
          <PropertySection title="Work orders">
            {workOrders.map(o => {
              const latest = attempts.find(a => a.id === o.latestAttempt)?.state
              return <PropertyRow key={o.id} icon={<StageMark stage={o.stage} latestAttempt={latest} />} label={stageOf(o.stage, latest).words} onClick={() => navigate(recordPath('workOrder', o.key))}>{`${o.key} ${o.title}`}</PropertyRow>
            })}
          </PropertySection>
        )}
      </>}>
      <RecordBody id={id} value={requirement.body} placeholder="What should it do, for whom, and why?" onChange={body => edits.edit({ body })} />
      <Criteria value={requirement.criteria} onChange={criteria => edits.edit({ criteria })} />
      {blueprints.length > 0 && (
        <Section title="Blueprints" count={blueprints.length}>
          <div className="fac-refs">
            {blueprints.map(b => {
              const state = blueprintState(b, requirements, revisions)
              return <RefRow key={b.id} kind="blueprint" record={b} mark={<SpecMark state={state.state} />} end={state.words} />
            })}
          </div>
        </Section>
      )}
      <div className="iss-rule" />
      <Activity requirement={saved} />
    </RecordPage>
  )
}

function Activity({ requirement }: { requirement: Requirement }) {
  const time = useTime()
  const me = useStore(s => s.session.me)
  const name = useDisplayPeople().find(p => p.id === me)?.name ?? 'You'
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const workOrders = useStore(s => s.workOrders) ?? NONE
  const proposals = useStore(s => s.specProposals) ?? NONE
  const attempts = useStore(s => s.workAttempts) ?? NONE
  return (
    <ActivityTimeline className="iss-activity">
      {eventsOf(requirement, { revisions, workOrders, proposals, attempts }).map(e => <ActivityItem key={e.id} actor={me} actorName={name} action={e.text} time={time(whenText(e.at))} />)}
    </ActivityTimeline>
  )
}
