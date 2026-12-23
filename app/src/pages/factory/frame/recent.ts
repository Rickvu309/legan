import type { RecordKind } from '../kit/kinds.ts'

export type Visit = { kind: RecordKind | 'document'; id: string; at: string }

const KEPT = 12
const storageKey = (project: string): string => `legan.factory.recent.${project}`

export function visits(project: string): Visit[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(storageKey(project)) ?? '[]')
    return Array.isArray(kept) ? kept as Visit[] : []
  } catch {
    return []
  }
}

export function visited(project: string, visit: Omit<Visit, 'at'>, now: Date = new Date()): void {
  const others = visits(project).filter(one => one.kind !== visit.kind || one.id !== visit.id)
  try {
    localStorage.setItem(storageKey(project), JSON.stringify([{ ...visit, at: now.toISOString() }, ...others].slice(0, KEPT)))
  } catch {}
}

const LAST = 'legan.factory.last'

export function lastProject(): string | null {
  try {
    return localStorage.getItem(LAST)
  } catch {
    return null
  }
}

export function openedProject(id: string): void {
  try {
    localStorage.setItem(LAST, id)
  } catch {}
}
