import { checkInvitations } from '../../auth/join/notice.ts'
import { toast } from '../../design-system/index.ts'
import { createAuthApi } from '../../lib/remote/auth.ts'
import { api } from '../../lib/remote/index.ts'
import { getRoute, match, navigate } from '../../lib/router.ts'

const path = '/invitations'

export async function invitationNotice(session: Parameters<typeof checkInvitations>[0], { list } = createAuthApi.invitations(api().request)) {
  if (match(path, getRoute().path)) return
  await checkInvitations(session, list, message => {
    if (match(path, getRoute().path)) return
    toast(message, { action: 'View', onAction: () => navigate(path), duration: Infinity })
  })
}
