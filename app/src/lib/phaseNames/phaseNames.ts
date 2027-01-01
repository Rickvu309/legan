import type { FactoryPhase } from '../../../../shared/index.ts'

export function nameTaken(phases: readonly FactoryPhase[], id: string, name: string): boolean {
  const phase = phases.find(one => one.id === id)
  const key = name.trim().toLocaleLowerCase()
  return phases.some(one => one.id !== id && !one.archivedAt && (!phase || one.project === phase.project) && one.name.trim().toLocaleLowerCase() === key)
}
