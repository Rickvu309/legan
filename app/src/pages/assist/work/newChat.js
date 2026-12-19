import { navigate } from '../../../lib/router.js'

const composers = new Set()

export function holdComposer(focus) {
  composers.add(focus)
  return () => { composers.delete(focus) }
}

export const focusNewChat = () => composers.forEach(focus => focus())

export function openNewChat() {
  navigate('/workbench')
  focusNewChat()
}
