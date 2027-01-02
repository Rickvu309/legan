import type { createAuthApi } from '../../lib/remote/auth.ts'

type List = ReturnType<typeof createAuthApi.invitations>['list']

export async function checkInvitations(session: { invited?: boolean }, list: List, show: (message: string) => void) {
  if (!session.invited) return
  const inbox = await list()
  if (!inbox || inbox === 'expired' || !inbox.invitations.length) return
  const [first, ...others] = inbox.invitations
  show(others.length ? `You have ${others.length + 1} invitations` : `You’re invited to ${first!.workspace}`)
}
