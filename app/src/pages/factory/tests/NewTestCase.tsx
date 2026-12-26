import type { ProofKind, TestStep } from '../../../../../shared/index.ts'
import { Textarea, toast } from '../../../design-system/index.ts'
import { getState } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { factoryApi } from '../api.ts'
import { proofOf } from '../caseLinks.ts'
import { projectHere } from '../kit/compose.ts'
import { ComposerChip, NewRecord, openComposer, useNewRecord } from '../kit/NewRecord.tsx'
import { useRecords } from '../kit/useEdits.ts'
import { PROOF, criterionItems, criterionText, proofItems, requirementItems, useLabelItems } from './pickers.tsx'
import { StepsEditor } from './CaseSteps.tsx'
import './tests.css'

type Extra = { preconditions: string; steps: TestStep[]; requirement: string | null; criterion: string | null; proof: ProofKind; labels: string[] }

type From = { project?: string | null; requirements?: string[]; criterion?: string | null }

export function openNewTestCase({ project = projectHere(), requirements, criterion = null }: From = {}): void {
  if (!getState().projects.length) {
    toast('A test case belongs to a project. Create a project first.', { action: 'New project', onAction: () => actions.newProject?.() })
    return
  }
  const requirement = requirements?.[0]
  openComposer(close => <NewTestCase project={project} chosen={requirement ? { requirement, criterion } : {}} close={close} />)
}

function NewTestCase({ project, chosen, close }: { project: string | null; chosen: Partial<Extra>; close: () => void }) {
  const form = useNewRecord<Extra>({
    kind: 'testCase', project, extra: { preconditions: '', steps: [], requirement: null, criterion: null, proof: 'person', labels: [] }, chosen, close,
    send: (input, extra) => factoryApi().createTestCase({ ...input, ...extra }),
  })
  const { draft: { project: here, extra }, setExtra } = form
  const requirements = useRecords('requirements', here ?? '')
  const requirement = requirements.find(one => one.id === extra.requirement)
  const criterion = criterionText(requirement?.criteria ?? [], extra.criterion)
  const proof = proofOf(extra)
  const labels = getState().labels.filter(one => extra.labels.includes(one.id)).map(one => one.name)
  return (
    <NewRecord form={form} placeholder="Why this is worth testing" chips={<>
      <ComposerChip icon="facRequirements" label={requirement?.title ?? 'Requirement'} on={!!requirement} menuLabel="Requirement" search width={340} items={requirementItems(requirements, extra.requirement, ({ requirement: id }) => setExtra({ requirement: id, criterion: null }))} />
      {!!requirement?.criteria.length && <ComposerChip icon="check" label={criterion ?? 'Criterion'} on={!!criterion} menuLabel="Criterion" width={380} items={criterionItems(requirement, extra.criterion, id => setExtra({ criterion: id }))} />}
      <ComposerChip icon="checkCircle" label={proof === 'person' ? 'Proof' : PROOF[proof]} on={proof !== 'person'} menuLabel="Proof" items={proofItems(proof, next => setExtra({ proof: next }))} />
      <ComposerChip icon="tag" label={labels.join(', ') || 'Labels'} on={labels.length > 0} menuLabel="Labels" search items={useLabelItems(extra.labels, next => setExtra({ labels: next }))} />
    </>}>
      <h2 className="tst-field">Steps</h2>
      <StepsEditor value={extra.steps} onChange={steps => setExtra({ steps })} />
      <h2 className="tst-field">Before you start</h2>
      <Textarea bare autoSize rows={1} className="tst-before" aria-label="Before you start" placeholder="Accounts, data and settings a tester needs" value={extra.preconditions} onChange={e => setExtra({ preconditions: e.target.value })} />
    </NewRecord>
  )
}
