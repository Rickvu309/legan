import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { Issue } from '../../../../shared/index.ts'
import { drive, emptyWorkspace, items } from '../../lib/testing/drivePage.ts'

const { getState, update } = await import('../../lib/store.ts')
const { getRoute, navigate } = await import('../../lib/router.ts')
const { IssuesPage } = await import('./IssuesPage.tsx')

const ids = Array.from({ length: 800 }, (_, i) => `FIN-${i + 1}`)
let team = ''
const issue = (id: string, i: number): Issue => ({ id, team, title: `Đặt hàng: bàn ghế ${i + 1}`, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: 'p', created: '2026-12-01' })
const here = (drawn: unknown) => [...items(drawn)].map(item => item.props?.['activeKey']).find(Boolean) ?? null
const change = (id: string, changes: Partial<Issue>) => update(s => ({ issues: s.issues.map(i => i.id === id ? { ...i, ...changes } : i) }))

beforeEach(() => {
  leave()
  team = emptyWorkspace().team
  update({ issues: ids.map(issue) })
  navigate(`/team/${team}/issues?tab=active`)
})

let leave = () => {}
const list = () => {
  const page = drive(IssuesPage, { mode: 'team', params: { id: team }, query: { tab: 'active' } })
  leave = page.leave
  return page
}
function goDown(page: ReturnType<typeof list>, steps: number): string {
  for (let i = 0; i < steps; i++) page.press('j')
  return String(here(page.shown()))
}

test('J goes on to the next issue after the one in focus is done and leaves the list', () => {
  const page = list()
  const at = goDown(page, 400)
  const next = String(here(page.press('j')))
  page.press('k')
  assert.equal(here(page.shown()), at)
  change(at, { status: 'done' })
  assert.equal(getState().issues.length, 800)
  assert.equal(here(page.press('j')), next)
})

test('J goes on to the next issue after the one in focus is deleted', () => {
  const page = list()
  goDown(page, 400)
  page.press('Backspace', { metaKey: true })
  assert.equal(getState().issues.length, 799)
  assert.equal(here(page.press('j')), 'FIN-401')
})

test('after the issue in focus has gone no other is marked until J or K, and K goes to the one before', () => {
  const page = list()
  const at = goDown(page, 400)
  change(at, { status: 'done' })
  assert.equal(here(page.shown()), null)
  page.press('Enter')
  assert.equal(getRoute().path, `/team/${team}/issues`)
  assert.equal(here(page.press('k')), 'FIN-399')
})

test('J starts at the top again after Escape', () => {
  const page = list()
  goDown(page, 400)
  page.press('Escape')
  assert.equal(here(page.press('j')), 'FIN-1')
})

test('J goes on from the issue under the pointer once the pointer moves, not when an issue slides under it', () => {
  const page = list()
  const at = goDown(page, 400)
  const on = (name: string) => [...items(page.shown())].map(item => item.props?.[name]).find(value => typeof value === 'function') as ((event: object) => void) | undefined
  const rows = [...items(page.shown())].map(item => item.props).find(props => props?.['renderItem'])!
  const enter = (id: string) => {
    const row = (rows['renderItem'] as (row: unknown, i: number, position: object) => { props: { onHover: (id: string) => void } })((rows['items'] as unknown[])[0], 0, {})
    row.props.onHover(id)
  }
  const move = (movementX: number) => { on('onMouseMove')?.({ movementX, movementY: 0 }); page.shown() }
  change(at, { status: 'done' })
  page.shown()
  enter('FIN-20')
  move(0)
  assert.equal(here(page.press('j')), 'FIN-401')
  change('FIN-401', { status: 'done' })
  page.shown()
  enter('FIN-20')
  move(3)
  assert.equal(here(page.press('j')), 'FIN-21')
})
