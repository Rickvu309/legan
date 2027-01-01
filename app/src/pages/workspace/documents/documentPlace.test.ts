import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Doc, PersonRole, Project, Team } from '../../../../../shared/index.ts'
import type { AppState } from '../../../lib/store.ts'
import { accessFrom, documentRole } from './documentState.ts'

type Case = [string, Partial<Doc>, PersonRole | 'Owner', string | null]

const cases: Case[] = JSON.parse(readFileSync(new URL('../../../../../server/src/modules/workspace/documentAccess.json', import.meta.url), 'utf8'))
const me = 'acct_00000000000000000000000002'
const team = (id: string, access: string, members: string[]) => ({ id, name: id, key: id, icon: '', description: '', lead: null, members, access, joined: members.includes(me), pinned: false, created: '' }) as Team
const project = (id: string, teamId: string | null | undefined, members: string[]) => ({ id, team: teamId, lead: null, members }) as unknown as Project
const teams = [team('listed', 'open', [me]), team('open', 'open', []), team('private', 'invite', []), team('joined', 'private', [me])]
const projects = [project('mine', 'private', [me]), project('shared', 'open', []), project('closed', 'private', []), project('solo', null, [me]), project('soloToo', null, []), project('mineOpen', 'open', [me]), project('mineJoined', 'joined', [me]), project('inner', 'joined', []), project('lost', 'gone', [me]), project('lostToo', 'gone', []), project('unset', undefined, [me]), project('unsetToo', undefined, [])]

test('the app gives every document the role the server gives it', () => {
  for (const [name, doc, role, expected] of cases) {
    const session = { me, alone: false } as AppState['session']
    const state = { session, teams, projects, workspace: { isShared: true, role } }
    assert.equal(documentRole(doc as Doc, session, state), expected, name)
  }
})

test('the Share window names where a person’s access comes from, and nothing for a person added by name', () => {
  const session = { me, alone: false } as AppState['session']
  const named = [{ id: 'portal', name: 'Portal', team: null, lead: null, members: [] }, { id: 'product', name: 'Product', team: 'Product', lead: null, members: [] }] as unknown as Project[]
  const state = { session, teams: [team('Product', 'open', [])], projects: named, workspace: { isShared: true, role: 'Member' as const, name: 'Studio' } }
  const from = (doc: Partial<Doc>) => accessFrom({ owner: 'other', ...doc } as Doc, session, state)
  assert.deepEqual([
    from({ visibility: 'Portal', project: 'portal' }),
    from({ visibility: 'Product', project: 'product' }),
    from({ visibility: 'Workspace' }),
    from({ visibility: 'Workspace', access: [{ person: me, role: 'Can edit' }] }),
    from({ visibility: 'Restricted', project: 'portal' }),
  ], ['From project Portal', 'From team Product', 'Everyone in Studio', null, null])
})
