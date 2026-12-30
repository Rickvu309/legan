import type { createAuthApi } from '../../lib/remote/auth.ts'

type List = ReturnType<typeof createAuthApi.invitations>['list']

export async function checkInvitations(session: object, list: List, show: (message: string) => void) {
  if (!('invited' in session) || session.invited !== true) return
  const inbox = await list()
  if (!inbox || inbox === 'expired' || !inbox.invitations.length) return
  show(inbox.invitations.length === 1 ? 'You have an invitation' : 'You have invitations')
}
