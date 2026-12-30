import { toast } from '../../design-system/index.ts'
import { createAuthApi } from '../../lib/remote/auth.ts'
import { api } from '../../lib/remote/index.ts'
import { getRoute, match, navigate } from '../../lib/router.ts'

const path = '/invitations'

export async function invitationNotice({ list } = createAuthApi.invitations(api().request)) {
  if (match(path, getRoute().path)) return
  const inbox = await list()
  if (!inbox || inbox === 'expired' || !inbox.invitations.length || match(path, getRoute().path)) return
  return toast(inbox.invitations.length === 1 ? 'You have an invitation' : 'You have invitations', {
    action: 'View', onAction: () => navigate(path), duration: Infinity,
  })
}
