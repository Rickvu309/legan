import { getState } from './lib/store.ts'
import { actions } from './shell/actions.ts'

export function issueOnDemand(load: () => Promise<unknown>, failed: () => void) {
  let pending = false
  const open = async (options?: Parameters<NonNullable<typeof actions.newIssue>>[0]) => {
    if (pending) return
    pending = true
    const { session, workspace } = getState()
    try {
      await load()
    } catch {
      failed()
      return
    } finally {
      pending = false
    }
    const state = getState()
    if (state.leaving || !state.session.signedIn || state.session.me !== session.me || state.session.email !== session.email) return
    if (state.session.workspace !== session.workspace || state.workspace.slug !== workspace.slug) return
    if (!actions.newIssue || actions.newIssue === open) return failed()
    actions.newIssue(options)
  }
  return open
}
