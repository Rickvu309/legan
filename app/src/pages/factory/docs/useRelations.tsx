import type { Blueprint, Requirement } from '../../../../../shared/index.ts'
import { Icon } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { blueprintState, type LinkedRequirement } from '../blueprints/state.ts'
import { useRequirements } from '../blueprints/useRequirements.ts'
import { MODULES } from '../frame/modules.ts'
import type { ModuleId } from '../frame/paths.ts'
import { SpecMark, StageMark, stageOf } from '../kit/marks.tsx'
import { useRecords } from '../kit/useEdits.ts'
import type { Relation, RelationGroup } from './Relations.tsx'

const NONE: never[] = []

const has = (id: ModuleId): boolean => MODULES.some(module => module.id === id)

const plain = (icon: string) => <span className="fac-mark" aria-hidden="true"><Icon name={icon} /></span>

const FEEDBACK = { new: 'New', planned: 'Planned', done: 'Done', dismissed: 'Dismissed' }

function useWorkOrders(project: string, belongs: (pins: { blueprint: { id: string }; requirements: { id: string }[] }) => boolean): Relation[] {
  const attempts = useStore(s => s.workAttempts) ?? NONE
  return useRecords('workOrders', project).filter(order => order.pins && belongs(order.pins)).map(order => {
    const latest = attempts.find(one => one.id === order.latestAttempt)?.state
    return { id: order.id, kind: 'workOrder', key: order.key, title: order.title, mark: <StageMark stage={order.stage} latestAttempt={latest} />, words: stageOf(order.stage, latest).words }
  })
}

function useProof(project: string, requirements: readonly string[]): RelationGroup[] {
  const cases = useRecords('testCases', project).filter(one => one.requirement && requirements.includes(one.requirement))
  const themes = useRecords('feedbackThemes', project).filter(one => one.requirements.some(id => requirements.includes(id)))
  return [
    ...(has('tests') ? [{ label: 'Tests', icon: 'facTests', rows: cases.map((one): Relation => ({ id: one.id, kind: 'testCase', key: one.key, title: one.title, mark: plain('facTests'), words: one.criterion ? 'Checks a criterion' : 'Checks the requirement' })) }] : []),
    ...(has('feedback') ? [{ label: 'Feedback', icon: 'facFeedback', rows: themes.map((one): Relation => ({ id: one.id, kind: 'theme', key: one.key, title: one.title, mark: plain('facFeedback'), words: FEEDBACK[one.status] })) }] : []),
  ]
}

export function useRequirementRelations({ id, project }: Requirement): RelationGroup[] {
  const requirements = useRequirements(project)
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const blueprints = useRecords('blueprints', project).filter(one => one.requirements.includes(id))
  const orders = useWorkOrders(project, pins => pins.requirements.some(pin => pin.id === id))
  const proof = useProof(project, [id])
  return [
    { label: 'Blueprints', icon: 'facBlueprints', rows: blueprints.map(one => {
      const { state, words } = blueprintState(one, requirements, revisions)
      return { id: one.id, kind: 'blueprint', key: one.key, title: one.title, mark: <SpecMark state={state} />, words }
    }) },
    { label: 'Work orders', icon: 'facWorkOrders', rows: orders },
    ...proof,
  ]
}

export function useBlueprintRelations({ id, project }: Blueprint, linked: readonly LinkedRequirement[]): RelationGroup[] {
  const orders = useWorkOrders(project, pins => pins.blueprint.id === id)
  const proof = useProof(project, linked.map(one => one.id))
  return [
    { label: 'Requirements', icon: 'facRequirements', rows: linked.flatMap(({ record, changed, words }) => record
      ? [{ id: record.id, kind: 'requirement' as const, key: record.key, title: record.title, mark: <SpecMark state={changed ? 'edited' : 'frozen'} frozen={<Icon name="docRow" />} />, words }] : []) },
    { label: 'Work orders', icon: 'facWorkOrders', rows: orders },
    ...proof,
  ]
}
