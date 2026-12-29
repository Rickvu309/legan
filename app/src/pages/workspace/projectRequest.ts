import type { confirmDialog } from '../../design-system/index.ts'
import type { actions } from '../../shell/actions.ts'

type ProjectRequest = {
  name: string
  team: string | undefined
  details: Record<string, string | undefined>
  milestones: { name: string; date: string }[]
  sources: string[]
}

export async function requestProject(f: ProjectRequest, ask: typeof actions.askLegan, confirm: typeof confirmDialog, close: () => void) {
  if (!ask || !await confirm({
    title: 'Send this project to Legan?',
    body: 'The details go into a chat. This form closes without creating a project.',
    confirm: 'Send to Legan', tone: 'neutral',
  })) return
  const lines = [f.name.trim() ? `Draft a project brief for ${f.name.trim()}` : 'Help me plan a new project']
  for (const [label, value] of Object.entries(f.details)) {
    if (value?.trim()) lines.push(`${label}: ${value.trim()}`)
  }
  for (const { name, date } of f.milestones) {
    const text = name.trim() && date ? `${name.trim()} (${date})` : name.trim() || date
    if (text) lines.push(`Milestone: ${text}`)
  }
  if (ask(lines.join('\n'), { type: 'new-project', ...(f.team && { team: f.team }), sources: f.sources })) close()
}
