import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pages } from './pages.mjs'

const part = pages.find(page => page.path.endsWith('admin/workspace.mdx'))?.text.split('## Ask about your data or delete your account')[1]?.split('\n## ')[0] ?? ''

test('the guide says how to have an account deleted', () => {
  assert.match(part, /support@legan\.app/)
  assert.match(part, /from the address of your account/)
  assert.match(part, /ask us to correct or delete it/)
})

test('the guide says how to ask what is stored, and promises no file with it', () => {
  assert.match(part, /ask us what we store about you/)
  assert.doesNotMatch(part, /export|copy/i)
})

const guide = path => pages.find(page => page.path === path).text
const workspace = guide('docs/admin/workspace.mdx')
const tutorial = guide('learn/tutorials/get-set-up/create-your-workspace.mdx')

test('the guides put account creation after the email code', () => {
  for (const text of [guide('docs/get-started/quickstart.mdx'), workspace, tutorial]) {
    const steps = text.split('**Continue with email**')[1].split('**Name your workspace**')[0]
    assert.match(steps, /6-digit code.*creates your account/s)
    assert.doesNotMatch(steps.split('6-digit code')[0], /creates your account/)
  }
})

test('workspace setup submits the name and retries only for an unavailable address', () => {
  for (const text of [workspace, tutorial]) {
    const steps = text.split('**Workspace name**')[1].split('</Steps>')[0]
    const [first, retry] = steps.split('**Workspace address**')
    assert.match(first, /\*\*Create workspace\*\*/)
    assert.match(retry, /\*\*Create workspace\*\* again/)
  }
})
