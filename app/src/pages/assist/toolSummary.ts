import type { SessionActivity } from '../../../../shared/index.ts'
import { suggestionOf, unsavedSuggestion } from '../../lib/agent/agentSession.ts'
import { plainLabel } from './resultDraft.ts'
import { showsWriting } from './writingTail.ts'

type Kind = 'record' | 'chat' | 'suggest' | 'read' | 'edit' | 'write' | 'search' | 'web' | 'other'
type Folded = { tools: Record<string, number>; failed: number }
type Step = { tool?: string | null; status?: string; title?: string; folded?: Folded | undefined }

const KINDS: Record<Kind, readonly [string, string]> = {
  record: ['read', 'record'],
  chat: ['read', 'chat'],
  suggest: ['made', 'suggestion'],
  read: ['read', 'file'],
  edit: ['edited', 'file'],
  write: ['wrote', 'file'],
  search: ['searched', 'time'],
  web: ['looked up', 'page'],
  other: ['took', 'step'],
}

const KIND_OF: Partial<Record<string, Kind>> = {
  mcp__legan__read_record: 'record',
  mcp__legan__read_chat: 'chat',
  mcp__legan__find_chats: 'search',
  mcp__legan__suggest_text: 'suggest',
  mcp__legan__suggest_record: 'suggest',
  mcp__legan__find_records: 'search',
  Read: 'read',
  Edit: 'edit',
  MultiEdit: 'edit',
  NotebookEdit: 'edit',
  file_change: 'edit',
  Write: 'write',
  Grep: 'search',
  Glob: 'search',
  WebFetch: 'web',
  WebSearch: 'web',
  web_search: 'web',
}

const count = (n: number, [verb, noun]: readonly [string, string]) => `${verb} ${n.toLocaleString('en-US')} ${noun}${n === 1 ? '' : 's'}`

export function toolSummary(steps: readonly Step[]): { text: string; failed: string | null } {
  const counts = new Map<Kind, number>()
  for (const step of steps) {
    for (const [tool, n] of Object.entries(step.folded?.tools ?? { [step.tool ?? '']: 1 })) {
      const kind = step.status === 'error' && KIND_OF[tool] === 'suggest' ? 'other' : KIND_OF[tool] ?? 'other'
      counts.set(kind, (counts.get(kind) ?? 0) + n)
    }
  }
  const text = [...counts].map(([kind, n]) => count(n, KINDS[kind])).join(', ')
  const failures = steps.reduce((n, s) => n + (s.folded?.failed ?? (s.status === 'error' ? 1 : 0)), 0)
  return {
    text: text.charAt(0).toUpperCase() + text.slice(1),
    failed: failures ? `${failures.toLocaleString('en-US')} failed` : null,
  }
}

export const orderSteps = <S extends Step>(steps: readonly S[]): S[] => [...steps.filter(s => s.status === 'error'), ...steps.filter(s => s.status !== 'error')]

const FAILED_WORK: ReadonlySet<string | undefined> = new Set(['failed', 'lost'])
const NOT_TRIED_AGAIN = /^(Legan$|mcp__legan__suggest_)/
const JSON_TEXT = /\{\s*\\?(["'])[^"'\\]*\\?\1\s*:|\[\s*\{/

export const plainDetail = (label: string, detail: string): string => showsWriting(label) && !JSON_TEXT.test(detail) ? detail : ''

export function toolSteps(items: readonly Pick<SessionActivity, 'id' | 'action'>[], run: string | undefined) {
  const failed = FAILED_WORK.has(run)
  return items.map(({ id, action }) => {
    const { tool, label, detail, state, folded } = action!
    const suggestion = state === 'failed' && suggestionOf(action!)
    if (suggestion) return { id, tool, title: unsavedSuggestion(suggestion), detail: '', status: 'error', unsaved: true }
    return { id, tool, title: plainLabel(label), detail: plainDetail(label, detail), status: state !== 'failed' ? 'done' : failed || NOT_TRIED_AGAIN.test(tool) ? 'error' : 'tried', folded: folded && !failed ? { ...folded, failed: 0 } : folded }
  })
}

type Unresolved = NonNullable<ReturnType<typeof suggestionOf>> & { runId: string | undefined }

function note(waiting: Unresolved[]): string {
  if (waiting.length === 1) return unsavedSuggestion(waiting[0]!)
  if (waiting.some(one => !one.name)) return 'At least one suggestion wasn’t saved.'
  return `${waiting.length} suggestions weren’t saved.`
}

export function unsavedLines(activities: readonly Pick<SessionActivity, 'runId' | 'action'>[]): ReadonlyMap<string | undefined, string> {
  let waiting: Unresolved[] = []
  for (const { runId, action } of activities) {
    if (!action || action.state === 'active') continue
    const suggestion = suggestionOf(action)
    if (!suggestion) continue
    const { kind, name } = suggestion
    const matches = (one: Unresolved) => one.kind === kind && one.name === name
    if (action.state === 'failed') {
      if (!name || !waiting.some(one => one.runId === runId && matches(one))) waiting.push({ kind, name, runId })
    } else if (name && waiting.some(matches)) {
      waiting = waiting.filter(one => !matches(one))
    } else {
      const answered = waiting.findIndex(one => one.kind === kind && !one.name)
      if (answered >= 0) waiting.splice(answered, 1)
    }
  }
  const byRun = Map.groupBy(waiting, ({ runId }) => runId)
  return new Map([...byRun].map(([run, left]) => [run, note(left)]))
}
