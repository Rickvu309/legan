import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('the workspace sidebar menu has Settings, and Computers in Settings leads to Router', () => {
  const sidebar = readFileSync(new URL('./Sidebar.tsx', import.meta.url), 'utf8')
  const menu = sidebar.split('export function homeMenu(')[1]?.split('\n}')[0] ?? ''
  assert.match(menu, /label: 'Settings'.*navigate\('\/settings'\)/)
  const settings = readFileSync(new URL('../settings/entries.ts', import.meta.url), 'utf8')
  assert.match(settings, /label: 'Computers'.*to: '\/router'/)
})
