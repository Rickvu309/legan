import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession } from '../../../../shared/index.ts'
import { getRoute } from '../../lib/router.ts'
import { getState, update } from '../../lib/store.ts'
import { scriptRuns } from './replies.ts'
import { page, pageParameters } from '../StoryPage.tsx'

const meta = {
  title: 'Pages/Delete working issues',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Scripted = NonNullable<Parameters<typeof scriptRuns>[0]>

const RUN = 'run-story-delete'
const STOP_FAILED = 'Legan couldn’t stop. Try again.'
const ASKS = 'Legan is working on this issue. Deleting it stops the work.'
const ANSWER_MS = 15_000

let server: { stops: string[]; answer: () => Promise<unknown> }
const answered = async () => ({ id: RUN, state: 'stopping' })
const refused = () => Promise.reject(new Error('down'))

const team = () => getState().issues.filter(i => i.team === 'mkt').slice(0, 3).map(i => i.id)
const first = () => team()[0]!
const has = (id: string) => getState().issues.some(i => i.id === id)

function working() {
  const at = new Date().toISOString()
  update(s => ({
    agentSessions: [{
      id: 'ses-story-delete', issue: first(), document: null, project: null, title: 'Write the memo', creator: s.session.me, createdAt: at, seenAt: at, agent: 'claude', sessionId: null, plan: null,
      runs: [{ id: RUN, state: 'running', startedAt: at, agent: 'claude' }],
      activities: [{ id: RUN + '-ask', runId: RUN, at, type: 'prompt', body: 'Write the memo.' }],
    } satisfies AgentSession, ...s.agentSessions.filter(x => !team().includes(x.issue ?? ''))],
  }))
  return '/issue/' + first()
}

const story = (name: string, play: () => Promise<void>, { answer = answered, soon = false, path }: { answer?: () => Promise<unknown>; soon?: boolean; path?: string } = {}): Story => ({
  ...page('/issue', {
    setup: () => { const to = working(); return path ?? to },
    beforeEach: () => {
      server = { stops: [], answer }
      scriptRuns({ stop: (id: string) => { server.stops.push(id); return server.answer() } } as unknown as Scripted)
      const wait = window.setTimeout
      if (soon) window.setTimeout = ((run: TimerHandler, ms?: number, ...rest: unknown[]) => wait(run, ms === ANSWER_MS ? 300 : ms, ...rest)) as typeof window.setTimeout
      return () => { scriptRuns(null); window.setTimeout = wait }
    },
  }),
  name,
  play,
})

const press = (name: string) => userEvent.click(screen.getByRole('button', { name }))

async function asked() {
  await screen.findByRole('button', { name: 'Issue options' })
  await userEvent.keyboard('{Control>}{Backspace}{/Control}')
  const dialog = await screen.findByRole('alertdialog', { name: `Delete ${first()}?` })
  await expect(dialog).toHaveAccessibleDescription(ASKS)
  await expect(has(first())).toBe(true)
}

async function failed() {
  await asked()
  await press('Stop and delete')
  await expect(await screen.findByRole('alert')).toHaveTextContent(STOP_FAILED)
  await expect(screen.getAllByText(STOP_FAILED)).toHaveLength(1)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus())
  await expect(has(first())).toBe(true)
}

const gone = (id: string) => waitFor(() => {
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(has(id)).toBe(false)
  expect(screen.getByText(id + ' deleted')).toBeVisible()
})

export const IssueDeleteAsks: Story = story('Deleting an issue Legan works on asks first, and Cancel keeps both', async () => {
  await asked()
  await expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
  await press('Cancel')
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  await expect([has(first()), server.stops, getRoute().path]).toEqual([true, [], '/issue/' + first()])
  await asked()
})

export const IssueDeleteStops: Story = story('Deleting an issue Legan works on stops the work, then deletes, with Undo', async () => {
  let answer = (_run: unknown) => {}
  server.answer = () => new Promise(resolve => { answer = resolve })
  const id = first()
  await asked()
  await press('Stop and delete')
  await expect([server.stops, has(id)]).toEqual([[RUN], true])
  answer({ id: RUN, state: 'stopping' })
  await gone(id)
  await expect(getRoute().path).toBe('/team/mkt/issues')
  await press('Undo')
  await waitFor(() => expect(getRoute().path).toBe('/issue/' + id))
  await expect(has(id)).toBe(true)
})

export const IssueDeleteStopFails: Story = story('When the stop fails, the dialog says so once and offers to delete anyway', async () => {
  await failed()
  await expect(['Cancel', 'Delete anyway', 'Try again'].map(name => screen.getByRole('button', { name }).textContent)).toEqual(['Cancel', 'Delete anyway', 'Try again'])
}, { answer: refused })

export const IssueDeleteTryAgain: Story = story('After a failed stop, Try again stops the work and deletes the issue', async () => {
  const id = first()
  await failed()
  let answer = (_run: unknown) => {}
  server.answer = () => new Promise(resolve => { answer = resolve })
  await press('Try again')
  await expect(screen.queryByRole('alert')).toBeNull()
  for (const name of ['Delete anyway', 'Try again']) await expect(screen.getByRole('button', { name })).toBeDisabled()
  answer({ id: RUN, state: 'stopping' })
  await gone(id)
  await expect(server.stops).toEqual([RUN, RUN])
}, { answer: refused })

export const IssueDeleteAnyway: Story = story('After a failed stop, Delete anyway deletes the issue without another stop', async () => {
  const id = first()
  await failed()
  await press('Delete anyway')
  await gone(id)
  await expect(server.stops).toEqual([RUN])
}, { answer: refused })

export const IssueDeleteLateStop: Story = story('A stop that answers too late deletes nothing by itself', async () => {
  let answer = (_run: unknown) => {}
  server.answer = () => new Promise(resolve => { answer = resolve })
  await failed()
  answer({ id: RUN, state: 'stopping' })
  await new Promise(resolve => setTimeout(resolve, 200))
  await expect(has(first())).toBe(true)
  await expect(screen.getByRole('alertdialog', { name: `Delete ${first()}?` })).toBeVisible()
}, { soon: true })

export const IssuesDeleteSeveral: Story = story('Deleting several issues says how many Legan works on, and deletes none before the choice', async () => {
  const ids = team()
  const boxes = await waitFor(() => ids.map(id => within(document.querySelector<HTMLElement>(`.issue-row[data-id="${id}"]`)!).getByRole('checkbox')))
  for (const box of boxes) box.click()
  await userEvent.keyboard('{Control>}{Backspace}{/Control}')
  const dialog = await screen.findByRole('alertdialog', { name: 'Delete 3 issues?' })
  await expect(dialog).toHaveAccessibleDescription('Legan is working on 1 of them. Deleting them stops the work.')
  await expect(ids.map(has)).toEqual([true, true, true])
  await press('Stop and delete')
  await waitFor(() => expect(screen.getByText('3 issues deleted')).toBeVisible())
  await expect([ids.map(has), server.stops]).toEqual([[false, false, false], [RUN]])
  await press('Undo')
  await waitFor(() => expect(ids.map(has)).toEqual([true, true, true]))
}, { path: '/team/mkt/issues' })

export const ProjectIssueDeleteAsks: Story = story('Deleting an issue Legan works on from a project’s list asks first, stops the work, then deletes, with Undo', async () => {
  const id = first()
  const row = await waitFor(() => {
    const found = document.querySelector<HTMLElement>(`.issue-row[data-id="${id}"]`)
    if (!found) throw new Error('the issue in the project’s list')
    return found
  })
  await userEvent.pointer({ keys: '[MouseRight]', target: row })
  const menu = await screen.findByRole('menu')
  await waitFor(() => expect(menu).toBeVisible())
  await userEvent.click(within(menu).getByRole('menuitem', { name: /^Delete/ }))
  await expect(await screen.findByRole('alertdialog', { name: `Delete ${id}?` })).toHaveAccessibleDescription(ASKS)
  await expect([has(id), server.stops]).toEqual([true, []])
  await press('Stop and delete')
  await gone(id)
  await expect([server.stops, getRoute().path]).toEqual([[RUN], '/project/q1-launch'])
  await press('Undo')
  await waitFor(() => expect(has(id)).toBe(true))
}, { path: '/project/q1-launch?tab=issues' })
