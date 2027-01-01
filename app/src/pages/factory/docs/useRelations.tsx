import type { Blueprint, Requirement } from '../../../../../shared/index.ts'
import { Icon } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { blueprintState, type LinkedRequirement } from '../blueprints/state.ts'
import { CustomerVoice, useCustomerVoice } from '../feedback/CustomerVoice.tsx'
import { MODULES } from '../frame/modules.ts'
import { useOffered } from '../frame/offered.ts'
import type { ModuleId } from '../frame/paths.ts'
import { SpecMark, StageMark, stageOf, useOrderWords } from '../kit/marks.tsx'
import { useEvery, useRecords } from '../kit/useEdits.ts'
import { latestState } from './latestState.ts'
import type { Relation, RelationGroup } from './Relations.tsx'
import { byUrgency } from './urgency.ts'

const NONE: never[] = []

const useHas = (id: ModuleId): boolean => useOffered(MODULES).some(module => module.id === id)

const plain = (icon: string) => <span className="fac-mark" aria-hidden="true"><Icon name={icon} /></span>

const FEEDBACK = { new: 'New', planned: 'Planned', done: 'Done', dismissed: 'Dismissed' }

function useWorkOrders(project: string, belongs: (pins: { blueprint: { id: string }; requirements: { id: string }[] }) => boolean): Relation[] {
  const orderWords = useOrderWords()
  const attempts = useStore(s => s.workAttempts) ?? NONE
  return useRecords('workOrders', project).filter(order => order.pins && belongs(order.pins)).map(order => {
    const latest = latestState(order, attempts)
    const { words, group } = stageOf(order.stage, latest)
    const relation: Relation = { id: order.id, kind: 'workOrder', key: order.key, title: order.title, mark: <StageMark stage={order.stage} latestAttempt={latest} />, words: orderWords(order, words), group }
    return { group, at: order.updatedAt ?? order.createdAt, relation }
  }).toSorted(byUrgency).map(one => one.relation)
}

function useVoices({ id, project }: Requirement): RelationGroup[] {
  const voices = useCustomerVoice('requirement', id, project)
  return useHas('feedback') ? [{
    label: 'From customers', icon: 'facFeedback', content: <CustomerVoice kind="requirement" id={id} project={project} />,
    rows: voices.map(({ kind, record }): Relation => ({ id: record.id, kind, key: record.key, title: record.title, mark: plain('facFeedback'), words: FEEDBACK[record.status] })),
  }] : []
}

function useTests(project: string, requirements: readonly string[]): RelationGroup[] {
  const cases = useRecords('testCases', project).filter(one => one.requirement && requirements.includes(one.requirement))
  return useHas('tests') ? [{ label: 'Tests', icon: 'facTests', rows: cases.map((one): Relation => ({ id: one.id, kind: 'testCase', key: one.key, title: one.title, mark: plain('facTests'), words: one.criterion ? 'Checks a criterion' : 'Checks the requirement' })) }] : []
}

function useThemes(project: string, requirements: readonly string[]): RelationGroup[] {
  const themes = useRecords('feedbackThemes', project).filter(one => one.requirements.some(id => requirements.includes(id)))
  return useHas('feedback') ? [{ label: 'Feedback', icon: 'facFeedback', rows: themes.map((one): Relation => ({ id: one.id, kind: 'theme', key: one.key, title: one.title, mark: plain('facFeedback'), words: FEEDBACK[one.status] })) }] : []
}

export function useRequirementRelations(requirement: Requirement): RelationGroup[] {
  const { id, project } = requirement
  const requirements = useEvery('requirements', project)
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const blueprints = useRecords('blueprints', project).filter(one => one.requirements.includes(id))
  const orders = useWorkOrders(project, pins => pins.requirements.some(pin => pin.id === id))
  const tests = useTests(project, [id])
  const voices = useVoices(requirement)
  return [
    ...voices,
    { label: 'Blueprints', icon: 'facBlueprints', beside: true, rows: blueprints.map(one => {
      const { state, words } = blueprintState(one, requirements, revisions)
      return { id: one.id, kind: 'blueprint', key: one.key, title: one.title, mark: <SpecMark state={state} />, words }
    }) },
    { label: 'Work orders', icon: 'facWorkOrders', beside: true, rows: orders },
    ...tests,
  ]
}

export function useBlueprintRelations({ id, project }: Blueprint, linked: readonly LinkedRequirement[]): RelationGroup[] {
  const orders = useWorkOrders(project, pins => pins.blueprint.id === id)
  const ids = linked.map(one => one.id)
  const proof = [...useTests(project, ids), ...useThemes(project, ids)]
  return [
    { label: 'Requirements', icon: 'facRequirements', rows: linked.flatMap(({ record, changed, words }) => record
      ? [{ id: record.id, kind: 'requirement' as const, key: record.key, title: record.title, mark: <SpecMark state={changed ? 'edited' : 'frozen'} frozen={<Icon name="docRow" />} />, words }] : []) },
    { label: 'Work orders', icon: 'facWorkOrders', beside: true, rows: orders },
    ...proof,
  ]
}
