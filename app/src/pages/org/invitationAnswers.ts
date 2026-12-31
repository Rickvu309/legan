import { available } from '../../lib/available.ts'
import type { api } from '../../lib/remote/index.ts'

type Members = ReturnType<typeof api>['members']
type Answer = Awaited<ReturnType<Members['invite']>>
type Result = { address: string; sent: boolean; message: string }

type State = NonNullable<Parameters<typeof available>[1]>

export function canListInvitations(state: State): boolean {
  if (state.workspaceInvites === undefined) return available('invites')
  return state.workspace.role === 'Owner' || state.workspace.role === 'Admin'
}

export function canSeeInvitations(state: State, pending = false): boolean {
  return canListInvitations(state) && (pending || available('invites', state) || available('roles', state))
}

export const addresses = (text: string) => [...new Set(text.toLowerCase().split(/[\s,;]+/).filter(Boolean))]

function message(answer: Answer): string {
  switch (answer.status) {
    case 'sent': return 'Invitation created'
    case 'member': return 'Already a member'
    case 'full': return '50 invitations are open. Withdraw one first.'
    case 'invalid': return 'Check the email address.'
    case 'wait': {
      const minutes = Math.max(1, Math.ceil(answer.retryAfter / 60))
      return 'Too many invitations. Try again in ' + minutes + (minutes === 1 ? ' minute.' : ' minutes.')
    }
    default: return 'Try again.'
  }
}

export async function sendInvitations(list: string[], role: 'Member' | 'Admin', invite: Members['invite'], name?: string, signal?: AbortSignal) {
  const results: Result[] = []
  let nameError = ''
  for (const address of list) {
    if (signal?.aborted) break
    try {
      const answer = await invite(address, role, name)
      if (answer.status === 'invalid_name') {
        nameError = answer.message
        break
      }
      results.push({ address, sent: answer.status === 'sent', message: message(answer) })
      if (answer.status === 'wait') break
    } catch (error) {
      const status = error && typeof error === 'object' && 'status' in error && error.status
      results.push({ address, sent: false, message: status === 403 ? 'Only an Owner or Admin can invite people.' : status === 404 ? 'Invitations are closed.' : 'Couldn’t create the invitation. Try again.' })
      if (status === 403 || status === 404) break
    }
  }
  return { results, nameError, remaining: list.filter((_, index) => !results[index]?.sent).join(', ') }
}
