import type { DocKind } from '../../kit/spec.ts'

const KEY = 'legan.factory.open'

type Opened = Record<string, string>

const load = (): Opened => { try { return (JSON.parse(localStorage.getItem(KEY)!) as Opened | null) ?? {} } catch { return {} } }

const at = (kind: DocKind, project: string): string => `${project}:${kind}`

export const lastOpen = (kind: DocKind, project: string): string | null => load()[at(kind, project)] ?? null

export function rememberOpen(kind: DocKind, project: string, key: string): void {
  const opened = load()
  if (opened[at(kind, project)] === key) return
  try { localStorage.setItem(KEY, JSON.stringify({ ...opened, [at(kind, project)]: key })) } catch {}
}
