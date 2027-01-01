import type { WorkspaceSettings } from '../../../../shared/index.ts'
import { knownZone } from '../../lib/when.ts'

type Save = (group: 'workspace', changes: Pick<WorkspaceSettings, 'timeZone'>) => void

export function workspaceZone(workspace: Partial<WorkspaceSettings> | undefined, zones: readonly string[], save: Save) {
  const saved = knownZone(workspace?.timeZone)
  const value = saved ?? 'UTC'
  const names = new Set([value, 'UTC', ...zones])
  return {
    value,
    description: saved ? 'Used for due dates on Home and Legan notifications, unless overridden in Bot settings.' : 'No time zone set. Due dates default to UTC.',
    options: Array.from(names, name => ({ value: name, label: name.replaceAll('_', ' ') })),
    onChange: (timeZone: string) => save('workspace', { timeZone }),
  }
}
