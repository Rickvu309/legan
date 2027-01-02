import type { FeedbackStatus, RunState, WorkOrderStage } from '../../../../../shared/index.ts'
import { factoryOn } from '../../../lib/available.ts'
import { navigate } from '../../../lib/router.ts'
import type { AppState } from '../../../lib/store.ts'
import type { actions } from '../../../shell/actions.ts'
import { blueprintState } from '../blueprints/state.ts'
import { dayText, KINDS, recordPath, type DraftCollection, type DraftOf, type RecordKind } from '../kit/kinds.ts'
import { specState } from '../kit/spec.ts'
import { heldLabel, stageIs } from '../kit/stages.ts'
import type { FactoryModule } from './modules.ts'
import { moduleOrder } from './moduleOrder.ts'
import { offered } from './offered.ts'
import { visits } from './recent.ts'
import { createIn, isOpen, modulePath, resultsPath, spoken, type ModuleId } from './paths.ts'

type Finder = NonNullable<typeof actions.finding>
type Finding = NonNullable<ReturnType<Finder>>
type Found = Finding['records'][number]
type Listed = Pick<FactoryModule, 'id' | 'label' | 'icon' | 'key' | 'create' | 'sections'>
type StageWords = (stage: WorkOrderStage, latestAttempt?: RunState) => string

const KIND_IDS = Object.keys(KINDS) as RecordKind[]
const ENDED = new Set(['done', 'dismissed'])
const FEEDBACK_WORDS: Record<FeedbackStatus, string> = { new: 'New', planned: 'Planned', done: 'Done', dismissed: 'Dismissed' }

const LIST_KEYS: Finding['shortcuts'] = [
  { label: 'New, in the open part', keys: 'C' },
  { label: 'Next in the list', keys: 'J' },
  { label: 'Previous in the list', keys: 'K' },
  { label: 'Open', keys: '↵' },
  { label: 'Back to the list', keys: 'Esc' },
  { label: 'Back to the main menu, from the sidebar', keys: 'Esc' },
  { label: 'Open command menu', keys: '⌘ K' },
  { label: 'Toggle left sidebar', keys: '⌘ .' },
]

type Place = { project: AppState['projects'][number]; module: ModuleId | null; section: string | null }

function placeOf(state: AppState, path: string): Place | null {
  const [, area, id, module, section = null] = path.split('/')
  const kind = KIND_IDS.find(one => KINDS[one].path === area)
  const projectId = kind ? state[KINDS[kind].collection]?.find(one => one.key === id)?.project : area === 'factory' || area === 'project' ? id : null
  const project = state.projects.find(one => one.id === projectId)
  if (!project) return null
  return { project, module: kind ? KINDS[kind].module : area === 'factory' ? (module as ModuleId | undefined) ?? 'home' : null, section: kind ? KINDS[kind].section ?? null : section }
}

type AnyRecord = DraftOf<DraftCollection>

function wordsOf(one: AnyRecord, state: AppState, stageWords: StageWords): string {
  if ('stage' in one) return heldLabel(one, state) ?? stageWords(one.stage, state.workAttempts?.find(attempt => attempt.id === one.latestAttempt)?.state)
  if ('approved' in one) return blueprintState(one, state.requirements ?? [], state.factoryRevisions ?? []).words
  if ('revisionMark' in one) return specState(one).words
  if ('cases' in one) return one.completedAt ? 'Completed' : 'In progress'
  return 'status' in one ? FEEDBACK_WORDS[one.status] : ''
}

function recordsOf(state: AppState, modules: readonly Listed[], stageWords: StageWords): Found[] {
  const places = new Map(state.projects.map(one => [one.id, one.name]))
  return KIND_IDS.flatMap(kind => {
    const module = modules.find(one => one.id === KINDS[kind].module)
    if (!module) return []
    const records: readonly AnyRecord[] = state[KINDS[kind].collection] ?? []
    return records.filter(one => !one.archivedAt && places.has(one.project)).map(one => ({
      id: one.id,
      kind: KINDS[kind].name,
      key: one.key,
      title: one.title.trim() || `Untitled ${KINDS[kind].name.toLowerCase()}`,
      to: recordPath(kind, one.key),
      icon: module.icon,
      words: () => wordsOf(one, state, stageWords),
      lines: () => 'body' in one && Array.isArray(one.body) ? one.body.flatMap(block => block.type === 'picture' ? [block.alt] : 'text' in block && typeof block.text === 'string' ? [block.text] : []) : [],
      when: () => dayText(one.updatedAt ?? one.createdAt),
      project: one.project,
      place: places.get(one.project)!,
      done: 'stage' in one ? stageIs(one.stage, 'over') : 'status' in one && ENDED.has(one.status),
      lead: 'assignee' in one ? one.assignee ?? null : null,
      created: one.createdAt,
      updated: one.updatedAt ?? one.createdAt,
    }))
  })
}

function commandsOf(state: AppState, modules: readonly Listed[], { project, module, section }: Place, off: ReadonlySet<string>): Finding['commands'] {
  if (!module) return [{ id: 'factory-open', group: 'Projects', label: `Open ${project.name} in the Factory`, icon: 'project', onSelect: () => navigate(modulePath(project.id)) }]
  const made = createIn(modules, module, section)
  const others = state.projects.filter(one => one.id !== project.id && isOpen(one))
  return [
    ...modules.map(one => ({ id: `factory-${one.id}`, label: `Go to ${one.label}`, icon: one.icon, ...(!off.has(one.id) && { shortcut: spoken(one.key) }), onSelect: () => navigate(modulePath(project.id, one.id)) })),
    ...modules.flatMap(({ id, icon, create }) => create ? [{ id: `factory-new-${id}`, label: create.label, icon, shortcut: create === made ? 'C' : spoken(create.shortcut), onSelect: () => create.run(project.id) }] : []),
    ...modules.flatMap(({ id, icon, sections = {} }) => Object.entries(sections).map(([name, create]) => ({ id: `factory-new-${id}-${name}`, label: create.label, icon, ...(create === made && { shortcut: 'C' }), onSelect: () => create.run(project.id) }))),
    ...(others.length ? [{
      id: 'factory-switch', label: 'Switch project…', icon: 'projects', placeholder: 'Search projects…',
      children: others.map(one => ({ id: one.id, label: one.name, icon: 'project', onSelect: () => navigate(modulePath(one.id, module)) })),
    }] : []),
  ].map(command => ({ ...command, group: 'Factory' }))
}

export const finding = (all: readonly Listed[], stageWords: StageWords): Finder => (state, path) => {
  if (!factoryOn(state)) return null
  const modules = offered(all, state)
  const place = placeOf(state, path)
  const { ordered, visible, off } = moduleOrder(modules, place?.project.factoryModules)
  const [, area] = path.split('/')
  const inside = area === 'factory' || KIND_IDS.some(kind => KINDS[kind].path === area)
  return {
    inside,
    results: place?.module ? (words, kind) => resultsPath(place.project.id, words, kind) : null,
    project: place?.module ? place.project.id : null,
    recent: place?.module ? visits(place.project.id).map(one => one.id) : [],
    records: recordsOf(state, modules, stageWords),
    commands: place ? commandsOf(state, ordered, place, off) : inside ? state.projects.filter(isOpen).map(one => ({ id: `factory-to-${one.id}`, group: 'Projects', label: `Open ${one.name}`, icon: 'project', onSelect: () => navigate(modulePath(one.id)) })) : [],
    shortcuts: [
      ...visible.map(one => ({ label: `Go to ${one.label.toLowerCase()}`, keys: spoken(one.key) })),
      ...modules.flatMap(({ create }) => create ? [{ label: create.label, keys: spoken(create.shortcut) }] : []),
      ...LIST_KEYS,
    ],
  }
}
