import type { SessionActivity } from '../../../../shared/index.ts'
import { plainLabel } from './resultDraft.ts'
import { showsWriting } from './writingTail.ts'

type Kind = 'record' | 'suggest' | 'read' | 'edit' | 'write' | 'search' | 'web' | 'other'
type Folded = { tools: Record<string, number>; failed: number }
type Step = { tool?: string | null; status?: string; title?: string; folded?: Folded | undefined }

const KINDS: Record<Kind, readonly [string, string]> = {
  record: ['read', 'record'],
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
      const kind = KIND_OF[tool] ?? 'other'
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
    return { id, tool, title: plainLabel(label), detail: plainDetail(label, detail), status: state !== 'failed' ? 'done' : failed || NOT_TRIED_AGAIN.test(tool) ? 'error' : 'tried', folded: folded && !failed ? { ...folded, failed: 0 } : folded }
  })
}

const SUGGESTS = /^mcp__legan__suggest_/

export function unsavedLines(activities: readonly Pick<SessionActivity, 'runId' | 'action'>[]): ReadonlyMap<string | undefined, string> {
  const waiting: { tool: string; runId: string | undefined }[] = []
  for (const { runId, action } of activities) {
    if (!action || !SUGGESTS.test(action.tool) || action.state === 'active') continue
    const { tool, state } = action
    if (state === 'failed') waiting.push({ tool, runId })
    else {
      const answered = waiting.findIndex(one => one.tool === tool)
      if (answered >= 0) waiting.splice(answered, 1)
    }
  }
  const byRun = Map.groupBy(waiting, ({ runId }) => runId)
  return new Map([...byRun].map(([run, { length }]) => [run, length > 1 ? 'At least one suggestion wasn’t saved.' : 'A suggestion wasn’t saved.']))
}
