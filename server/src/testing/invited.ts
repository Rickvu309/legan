import assert from 'node:assert/strict'
import { membersFor } from '../modules/identity/testing/members.ts'
import { twoAccounts, type Person } from './addresses.ts'

export async function invitedWorkspace() {
  const place = await twoAccounts()
  const { first: owner, second: stranger, platform, person } = place
  const workspace = owner.accountId
  const named = (who: Person): Record<string, string> => ({ 'x-legan-account': who.accountId, 'x-legan-workspace': workspace })
  platform.config.invitesOpenFor = new Set([workspace])
  await owner.ok('POST', '/auth/workspace', { name: 'Kestrel', slug: 'kestrel' })
  Object.assign(owner.headers, named(owner))
  const members = membersFor(platform.db, workspace)
  await members.allowSeveral()
  const guest = await person('guest')
  const invite = async (name: string, role: 'Admin' | 'Member') => {
    const who = await person(name)
    await owner.ok('POST', '/members/invitations', { name: 'Taylor', address: name + '@kestrel.example', role })
    const { invitations } = await who.ok<{ invitations: { id: string }[] }>('GET', '/auth/invitations')
    const [invitation] = invitations
    assert.ok(invitation)
    const answer = await who.ok<{ workspace: { id: string } }>('POST', '/auth/invitations/' + invitation.id, { accept: true, name })
    assert.equal(answer.workspace.id, workspace)
    return who
  }
  const admin = await invite('admin', 'Admin')
  const member = await invite('member', 'Member')
  const colleague = await invite('colleague', 'Member')
  await members.join(guest.accountId, 'Guest')
  return { ...place, owner, stranger, admin, member, colleague, guest, members, named }
}
