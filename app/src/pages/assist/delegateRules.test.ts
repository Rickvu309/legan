import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import type { Issue } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'

const standIns = new Map([
  ['/design-system/index.ts', `export const statusLabel = id => ({ 'in-progress': 'In Progress' })[id], confirmDialog = async () => true, toast = () => {}`],
  ['/lib/available.ts', 'export const available = feature => feature !== "localRunner", hiddenPath = () => false'],
  ['/lib/router.ts', 'export const getRoute = () => ({ path: "" }), navigate = () => {}'],
  ['/lib/agent/agentTransport.ts', 'export const transport = {}'],
  ['/lib/remote/index.ts', `export { ApiError } from '${new URL('../../lib/remote/api.ts', import.meta.url).href}'; export const remote = () => null, flushDrafts = () => true, newRequestId = () => crypto.randomUUID(), api = () => { throw Error() }, flushDocument = () => null`],
  ['/workspace/documents/index.ts', 'export const flushOpenEdits = () => {}'],
  ['/workspace/documents/documentBlocks.ts', 'export const blockLines = () => []'],
  ['/assist/keptUploads.ts', 'export const fileGone = () => false, filesKey = key => key, putBackFiles = () => {}, savedFiles = () => []'],
  ['/assist/AccountLine.tsx', 'export const AccountLine = null, usesHeader = () => false'],
  ['/assist/outsideChoice.tsx', 'export const OutsidePlace = null, useOutsideChoice = () => ({})'],
])
const hooks = registerHooks({
  load(url, context, next) {
    for (const [path, source] of standIns) {
      if (url.endsWith(path)) return { format: 'module', shortCircuit: true, source }
    }
    return next(url, context)
  },
})
const { getState, update } = await import('../../lib/store.ts')
const { delegate } = await import('./sessions.ts')
hooks.deregister()

type Case = { name: string; was: Partial<Issue>; before?: string; record: Partial<Issue>; lines: { kind: string; text?: string; session?: string }[] }
const table = JSON.parse(readFileSync(new URL('../../../../server/src/modules/workspace/delegateRules.json', import.meta.url), 'utf8')) as { session: string; issue: Issue; cases: Case[] }

for (const { name, was, before, record, lines } of table.cases) {
  test(`the page gives Legan the issue of the shared table: ${name}`, () => {
    const issue = { ...table.issue, ...was }
    const earlier = before ? [{ id: 'line-before', kind: 'session', who: 'legan', session: before }] : []
    update({ session: { me: 'mv' }, issues: [issue], activity: { [issue.id]: earlier } } as unknown as Partial<AppState>)
    delegate(issue, table.session)
    const { changedAt: _changedAt, ...now } = getState().issues[0]!
    assert.deepEqual(now, { ...issue, ...record })
    const said = getState().activity[issue.id]!.slice(earlier.length).map(({ id: _id, time: _time, at: _at, ...line }) => line)
    assert.deepEqual(said, lines.map(line => ({ issue: issue.id, who: 'legan', ...line })))
  })
}
