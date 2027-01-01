import assert from 'node:assert/strict'
import { testSignIn } from '../../identity/index.ts'
import { membersFor } from '../../identity/testing/members.ts'
import type { Bench } from './bench.ts'

export async function shared(s: Bench) {
  const other = await testSignIn(s.app, s.platform)
  const studio = await s.app.request('/api/auth/workspace', { method: 'POST', headers: { ...s.person.headers, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Studio', slug: 'studio' }) })
  assert.equal(studio.status, 201)
  const members = membersFor(s.platform.db, s.me)
  await members.allowSeveral()
  await members.join(other.accountId, 'Admin')
  const inside = (headers: Record<string, string>) => ({ ...headers, 'x-legan-workspace': s.me })
  const put = (visibility: 'Workspace' | 'Restricted') => s.write('documents', 'THEIRS', { title: 'Prices', blocks: [], owner: other.accountId, visibility, draft: false, access: [] })
  return { owner: inside(s.person.headers), member: inside(other.headers), other: other.accountId, put }
}
