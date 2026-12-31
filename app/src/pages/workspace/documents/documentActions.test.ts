import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { transformWithOxc } from 'vite'
import type { Doc } from '../../../../../shared/index.ts'
import { getState, update, type AppState } from '../../../lib/store.ts'

const file = fileURLToPath(new URL('./DocumentActions.tsx', import.meta.url))
const { code } = await transformWithOxc(readFileSync(file, 'utf8'), file)
const modules = new Map([
  ['/documents/DocumentActions.tsx', code],
  ['/design-system/index.ts', 'export const Avatar = null, Button = null, Dialog = null, Field = null, Input = null, Menu = null, copyWithToast = null, openDialog = null, registerIcons = () => {}, toast = () => {}, useHotkey = null'],
  ['/documents/Doc.tsx', 'export const deleteDocument = null'],
  ['/documents/DocumentSurface.tsx', 'export const canShowHistory = () => false'],
  ['/documents/DocShare.tsx', 'export const openShareDialog = null'],
  ['/documents/DocumentPins.tsx', 'export const toggleDocumentPin = null, toggleHomePin = null, toggleTeamPin = null'],
])
const hooks = registerHooks({
  load(url, context, next) {
    for (const [path, source] of modules) if (url.endsWith(path)) return { format: 'module', shortCircuit: true, source }
    return next(url, context)
  },
})
const { documentActions } = await import('./DocumentActions.tsx')
hooks.deregister()

test('the document menu and its shortcuts follow the current document role', () => {
  const session = { me: 'me' } as AppState['session']
  const people = ['me', 'other'].map(id => ({ id, name: id } as AppState['people'][number]))
  const workspace = { id: 'w', name: 'Studio', initials: 'S', slug: 'studio', description: '', isShared: true, role: 'Member' } as const
  const plan: Doc = { id: 'plan', title: 'Plan', owner: session.me, visibility: 'Workspace' }
  update({ session, people, workspace, documents: [plan], settings: {} as AppState['settings'], teams: [], projects: [], pins: [] })
  const actions = () => documentActions(getState().documents[0]!).filter(item => ['move', 'owner', 'share', 'rename'].includes(item.id!))
  const menu = actions()
  assert.deepEqual(menu.map(item => [item.id, item.shortcut]), [['move', '⇧ P'], ['rename', '⇧ R'], ['share', undefined], ['owner', '⌥ O']])
  const viewer = { ...plan, owner: 'other' }
  const editor: Doc = { ...viewer, access: [{ person: session.me, role: 'Can edit' }] }
  update({ documents: [editor] })
  assert.deepEqual(actions().map(item => item.id), ['rename', 'share'])
  const select = (action: string, choice: string) => {
    const submenu = menu.find(item => item.id === action)?.submenu
    assert.ok(Array.isArray(submenu))
    submenu.find(item => item.id === choice)!.onSelect!()
  }
  select('move', 'private')
  select('owner', session.me)
  assert.equal(getState().documents[0], editor)
  update({ documents: [viewer] })
  assert.deepEqual(actions(), [])
})
