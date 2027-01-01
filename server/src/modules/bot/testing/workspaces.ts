import type { TestContext } from 'node:test'
import { testSignIn } from '../../identity/index.ts'
import { chat } from './chat.ts'

export async function withWorkspaces(t: TestContext) {
  const c = await chat(t)
  const newWorkspace = async (name = 'Harbor Roast') => {
    const owner = await testSignIn(c.app, c.platform)
    const made = await c.app.request('/api/auth/workspace', { method: 'POST', headers: owner.headers, body: JSON.stringify({ name }) })
    if (made.status !== 201) throw new Error(`the workspace answered ${made.status}`)
    return owner.accountId
  }
  return { ...c, newWorkspace }
}
