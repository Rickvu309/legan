type Kind = 'read' | 'edit' | 'write' | 'search' | 'run' | 'web' | 'other'
type Step = { tool?: string | null; status?: string; title?: string }

const KINDS: Record<Kind, readonly [string, string]> = {
  read: ['read', 'file'],
  edit: ['edited', 'file'],
  write: ['wrote', 'file'],
  search: ['searched', 'time'],
  run: ['ran', 'command'],
  web: ['looked up', 'page'],
  other: ['used', 'tool'],
}

const KIND_OF: Partial<Record<string, Kind>> = {
  Read: 'read',
  Edit: 'edit',
  MultiEdit: 'edit',
  NotebookEdit: 'edit',
  file_change: 'edit',
  Write: 'write',
  Grep: 'search',
  Glob: 'search',
  Bash: 'run',
  command_execution: 'run',
  WebFetch: 'web',
  WebSearch: 'web',
  web_search: 'web',
}

const count = (n: number, [verb, noun]: readonly [string, string]) => `${verb} ${n} ${noun}${n === 1 ? '' : 's'}`

export function toolSummary(steps: readonly Step[]): { text: string; failed: string | null } {
  const counts = new Map<Kind, number>()
  for (const step of steps) {
    const kind = KIND_OF[step.tool ?? ''] ?? 'other'
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  const text = [...counts].map(([kind, n]) => count(n, KINDS[kind])).join(', ')
  const failures = steps.filter(s => s.status === 'error').length
  return {
    text: text.charAt(0).toUpperCase() + text.slice(1),
    failed: failures ? `${failures} failed` : null,
  }
}

export const orderSteps = <S extends Step>(steps: readonly S[]): S[] => [...steps.filter(s => s.status === 'error'), ...steps.filter(s => s.status !== 'error')]
