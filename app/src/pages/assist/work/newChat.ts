import { navigate } from '../../../lib/router.ts'

const composers = new Set<() => void>()

export function holdComposer(focus: () => void): () => void {
  composers.add(focus)
  return () => { composers.delete(focus) }
}

export const focusNewChat = (): void => composers.forEach(focus => focus())

export function openNewChat(): void {
  navigate('/workbench')
  focusNewChat()
}
