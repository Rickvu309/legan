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
