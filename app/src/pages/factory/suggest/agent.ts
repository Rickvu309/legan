import type { Blueprint, FactorySuggestion, Requirement } from '../../../../../shared/index.ts'
import { isLive, latestRun } from '../../../lib/agent/agentSession.ts'
import type { AppState } from '../../../lib/store.ts'
import type { actions } from '../../../shell/actions.ts'
import { blueprintState } from '../blueprints/state.ts'
import { KINDS, recordPath, type RecordKind } from '../kit/kinds.ts'
import { recordSaved } from '../kit/useEdits.ts'
import { MODULES } from '../frame/modules.ts'
import { offered } from '../frame/offered.ts'
import { agentPath, modulePath, type ModuleId } from '../frame/paths.ts'
import { BuildRows } from './BuildRows.tsx'
import { ICON } from './recordIcon.ts'
import { SuggestionBox } from './SuggestionBox.tsx'

type FactoryAgent = NonNullable<typeof actions.factoryAgent>
type Place = NonNullable<ReturnType<FactoryAgent['place']>>
type Start = Place['starts'][number]

const KEYS: Record<string, RecordKind> = { REQ: 'requirement', BP: 'blueprint', WO: 'workOrder', TC: 'testCase', TR: 'testRun', FB: 'feedback', THM: 'theme' }
const KIND_LIST = Object.keys(KINDS) as RecordKind[]

const recordOf = (state: AppState, key: string) => {
  const kind = KEYS[key.split('-')[0] ?? '']
  const record = kind && state[KINDS[kind].collection]?.find(one => one.key === key)
  return kind && record ? { kind, record } : null
}

const empty = (record: { body?: readonly { type?: string; text?: unknown }[] }) => !record.body?.some(block => !('text' in block) || String(block.text ?? '').trim())

function requirementStarts(record: Requirement): Start[] {
  if (empty(record)) return [{ icon: 'pencil', label: 'Draft this requirement', prompt: 'Draft this requirement. ' }]
  return [
    { icon: 'help', label: 'What’s missing here?', prompt: 'What is missing or unclear in this requirement? Suggest how to fix it.' },
    ...(record.criteria.length ? [] : [{ icon: 'checkCircle', label: 'Write acceptance criteria', prompt: 'Suggest acceptance criteria for this requirement.' }]),
    { icon: 'facBlueprints', label: 'Suggest a blueprint for it', prompt: 'Suggest a blueprint for this requirement.' },
  ]
}

function blueprintStarts(record: Blueprint, state: AppState): Start[] {
  const approved = blueprintState(record, state.requirements ?? [], state.factoryRevisions ?? []).state === 'approved'
  if (empty(record)) return [{ icon: 'pencil', label: 'Draft this blueprint', prompt: 'Draft this blueprint from the requirements it is linked to. ' }]
  return [
    { icon: 'checkCircle', label: 'Check it against its requirements', prompt: 'Check this blueprint against its requirements. Suggest changes where it misses something.' },
    ...(approved ? [{ icon: 'facWorkOrders', label: 'Cut it into work orders', prompt: 'Cut this blueprint into work orders.' }, { icon: 'facTests', label: 'Suggest test cases', prompt: 'Suggest a test case for each acceptance criterion of this blueprint’s requirements.' }] : []),
  ]
}

const LIST_STARTS: Partial<Record<ModuleId, Start[]>> = {
  requirements: [{ icon: 'facRequirements', label: 'Suggest a requirement', prompt: 'Suggest a new requirement: ' }, { icon: 'help', label: 'What do they leave open?', prompt: 'Read the requirements of this project. What do they leave open, and where do they contradict each other?' }],
  blueprints: [{ icon: 'facBlueprints', label: 'What has no blueprint yet?', prompt: 'Which requirements have no blueprint yet? Suggest one for the most important.' }],
  'work-orders': [{ icon: 'facWorkOrders', label: 'Cut an approved blueprint', prompt: 'Which approved blueprints have no work orders yet? Suggest the work orders.' }, { icon: 'alertCircle', label: 'What’s holding work up?', prompt: 'Which work orders can’t move on, and what are they waiting for?' }],
  tests: [{ icon: 'facTests', label: 'What isn’t tested yet?', prompt: 'Which acceptance criteria have no test case yet?' }],
  feedback: [{ icon: 'facFeedback', label: 'What do people ask for most?', prompt: 'Read the feedback of this project. What do people ask for most? Suggest a requirement for it.' }],
}

const HOME_STARTS: Start[] = [{ icon: 'insights', label: 'Where does this project stand?', prompt: 'Where does this project stand, and what needs me next?' }, { icon: 'facRequirements', label: 'Suggest a requirement', prompt: 'Suggest a new requirement: ' }]

const lastAt = ({ activities, createdAt }: AppState['agentSessions'][number]) => activities.at(-1)?.at ?? createdAt ?? ''

function chatOf(state: AppState, project: string): string | null {
  const waiting = new Set((state.factorySuggestions ?? []).filter((item: FactorySuggestion) => item.project === project && item.state === 'open').map(item => item.session))
  const open = state.agentSessions.filter(session => !session.archivedAt && (waiting.has(session.id) || (session.project === project && !session.issue && (isLive(latestRun(session)) || latestRun(session)?.state === 'waiting_input'))))
  return open.toSorted((a, b) => lastAt(b).localeCompare(lastAt(a)))[0]?.id ?? null
}

const place: FactoryAgent['place'] = (path, state) => {
  const [, area = '', id = '', module = 'home'] = path.split('/')
  const kind = KIND_LIST.find(one => KINDS[one].path === area)
  const found = kind && state[KINDS[kind].collection]?.find(one => one.key === id)
  const project = state.projects.find(one => one.id === (found ? found.project : area === 'factory' ? id : null))
  if (!project) return null
  const chat = chatOf(state, project.id)
  if (found && kind) {
    const starts = 'approved' in found ? blueprintStarts(found, state) : kind === 'requirement' ? requirementStarts(found as Requirement) : kind === 'workOrder' ? [{ icon: 'checkCircle', label: 'Is it ready to build?', prompt: 'Is this work order ready to build? Name what is missing or too vague.' }] : []
    return { project: project.id, record: found.id, title: found.title.trim() || found.key, icon: ICON[kind], to: recordPath(kind, found.key), chat, starts, chats: agentPath(project.id) }
  }
  const at = offered(MODULES, state).find(one => one.id === module)
  const listed = at && at.id !== 'home' ? at : null
  return { project: project.id, record: null, title: listed ? `${listed.label} in ${project.name}` : project.name, icon: listed?.icon ?? 'project', to: modulePath(project.id, listed?.id), chat, starts: (listed && LIST_STARTS[listed.id]) ?? HOME_STARTS, chats: agentPath(project.id) }
}

const numberOf = (key: string) => Number(key.split('-')[1]) || 0

export const factoryAgent: FactoryAgent = {
  place,
  find(project, words, state) {
    const wanted = words.toLocaleLowerCase().split(/\s+/).filter(Boolean)
    return KIND_LIST.flatMap(kind => (state[KINDS[kind].collection] ?? [])
      .filter(record => record.project === project && !record.archivedAt && wanted.every(word => `${record.key} ${record.title}`.toLocaleLowerCase().includes(word)))
      .toSorted((a, b) => numberOf(b.key) - numberOf(a.key))
      .map(record => ({ key: record.key, title: record.title.trim() || record.key, icon: ICON[kind] })))
  },
  link(key, state) {
    const found = recordOf(state, key)
    if (!found) return null
    const title = found.record.title.trim()
    const shared = KIND_LIST.some(kind => state[KINDS[kind].collection]?.some(one => one.key !== key && one.project === found.record.project && one.title.trim() === title))
    return { title: shared ? `${key} ${title}` : title, icon: ICON[found.kind], to: recordPath(found.kind, key) }
  },
  mentioned: (text, state) => [...new Set((text.match(/\b(?:REQ|BP|WO|TC|TR|FB|THM)-\d+\b/g) ?? []).flatMap(key => recordOf(state, key)?.record.id ?? []))],
  saved(id) {
    const collection = id.startsWith('rqm') ? 'requirements' as const : id.startsWith('bpr') ? 'blueprints' as const : null
    return collection && recordSaved(collection, id)
  },
  Suggestions: SuggestionBox,
  BuildRows,
}
