import type { Choice } from './target.ts'

const KEY = 'legan.factory.target'

type Kept = Record<string, Choice>

const load = (): Kept => { try { return (JSON.parse(localStorage.getItem(KEY)!) as Kept | null) ?? {} } catch { return {} } }

export const lastTarget = (repository: string | null): Choice | null => (repository && load()[repository]) || null

export function rememberTarget(repository: string | null, choice: Choice): void {
  if (!repository) return
  try { localStorage.setItem(KEY, JSON.stringify({ ...load(), [repository]: choice })) } catch {}
}

export const forgetTargets = (): void => { try { localStorage.removeItem(KEY) } catch {} }
