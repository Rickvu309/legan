import assert from 'node:assert/strict'
import { membersFor } from '../../identity/testing/members.ts'
import { testSignIn } from '../../identity/index.ts'
import type { RunSpec } from '../../machines/index.ts'
import { desk } from './desk.ts'

export async function studio() {
  const s = await desk()
  const made = await s.app.request('/api/auth/workspace', { method: 'POST', headers: s.browser.headers, body: JSON.stringify({ name: 'Studio' }) })
  assert.equal(made.status, 201)
  const member = await testSignIn(s.app, s.platform)
  const members = membersFor(s.platform.db, s.me)
  await members.allowSeveral()
  const join = () => members.join(member.accountId, 'Member')
  await join()
  const pair = async () => {
    const token = await s.pair(member.accountId)
    await s.claim(token)
    return token
  }
  const theirs = await pair()
  const beginTheirs = (session: string, message: string, more: Parameters<typeof s.begin>[2] = {}): Promise<RunSpec> => s.begin(session, message, { startedBy: member.accountId, ...more }, theirs)
  const chatTheirs = async (session: string, message: string, answer: string, more: Parameters<typeof s.begin>[2] = {}) => s.end(await beginTheirs(session, message, more), answer, theirs)
  const leave = async () => {
    const res = await s.app.request(`/api/members/${member.accountId}`, { method: 'DELETE', headers: { ...s.browser.headers, 'x-legan-workspace': s.me } })
    assert.equal(res.status, 200, await res.text())
  }
  return { ...s, member, theirs, beginTheirs, chatTheirs, join, leave }
}
