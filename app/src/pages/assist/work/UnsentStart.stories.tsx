import type { Meta, StoryObj } from '@storybook/react-vite'
import type { AgentSession } from '../../../../../shared/index.ts'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { getState, reset, update } from '../../../lib/store.ts'
import { navigate, getRoute } from '../../../lib/router.ts'
import { retryStart, scriptFiles } from '../sessions.ts'
import { scriptRuns } from '../replies.ts'
import { startKey } from '../pendingWork.ts'
import { page, pageParameters } from '../../StoryPage.tsx'

export default {
  title: 'Pages/Unsent start',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type Scripted = NonNullable<Parameters<typeof scriptRuns>[0]>
type Input = { requestId: string; message: string; files?: { fileId: string; name?: string }[] }

const ID = 'ses-story-unsent'
const ASK = 'Count the weekly stock and list what runs out first.'
const DELETED = 'This chat was deleted or never existed'
const now = () => new Date().toISOString()

let server: { calls: Input[]; answer: () => Promise<{ id: string; state: string }> }
const never = () => new Promise<never>(() => {})
const started = async () => ({ id: 'run-story-unsent', state: 'queued' })
const gone = () => Promise.reject(Object.assign(new Error('One of the files is gone. Attach it again.'), { code: 'file_not_found', status: 404 }))

const unsentStory = (name: string, files: Input['files'], play: Story['play']): Story => ({
  ...page('/workbench', {
    setup: () => {
      const input = { requestId: 'req-story-unsent', sessionId: ID, issueId: null, documentId: null, projectId: null, title: 'Count the weekly stock', message: ASK, agent: 'claude', model: 'sonnet', machineId: 'mach-story', sources: [], ...(files && { files }) }
      update(s => ({ pendingWork: { ...s.pendingWork, [ID]: { input, at: now(), error: 'waiting' } } }))
      void retryStart(ID)
      return '/workbench/' + ID
    },
    beforeEach: () => {
      server = { calls: [], answer: never }
      scriptRuns({ start: (input: Input) => { server.calls.push(input); return server.answer() } } as unknown as Scripted)
      scriptFiles(async fileId => fileId === 'file-gone')
      return () => { scriptRuns(null); scriptFiles(null) }
    },
  }),
  name,
  play,
})

function reloadPage() {
  const { composerDrafts } = getState()
  reset()
  update(s => ({ session: { ...s.session, signedIn: true }, composerDrafts: { ...composerDrafts } }))
}

const row = (canvasElement: HTMLElement) => [...canvasElement.querySelectorAll<HTMLElement>('.as-work-side .wsess-item')].find(el => el.textContent.includes('Count the weekly stock'))

export const UnsentStartComesBack = unsentStory('Unsent start comes back after a reload, and Try again sends it once', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  await expect(server.calls).toHaveLength(1)

  reloadPage()
  await c.findByText('Not sent', { selector: '.ses-callout *' })
  await expect(c.getByText(ASK, { selector: '.as-bubble *, .as-bubble' })).toBeVisible()
  await expect(c.queryByText(DELETED)).toBeNull()
  await expect(canvasElement.querySelectorAll('.ses-callout')).toHaveLength(1)
  await expect(row(canvasElement)).toHaveTextContent('Not sent')

  server.answer = started
  await userEvent.click(c.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(server.calls).toHaveLength(2))
  await expect(server.calls.map(call => [call.requestId, call.message])).toEqual([['req-story-unsent', ASK], ['req-story-unsent', ASK]])
  await waitFor(() => expect(getState().composerDrafts[startKey(ID)]).toBeUndefined())
  await expect(c.queryByText('Not sent')).toBeNull()
})

export const UnsentStartArrived = unsentStory('Unsent start that did reach Legan gives way to the real chat', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  await c.findByText('Not sent', { selector: '.ses-callout *' })
  update(s => ({
    agentSessions: [{
      id: ID, issue: null, document: null, project: null, title: 'Count the weekly stock', creator: s.session.me, createdAt: now(), seenAt: now(), agent: 'claude', sessionId: null, plan: null,
      runs: [{ id: 'run-story-unsent', requestId: 'req-story-unsent', state: 'running', startedAt: now(), agent: 'claude' }],
      activities: [{ id: 'run-story-unsent-ask', requestId: 'req-story-unsent', runId: 'run-story-unsent', at: now(), type: 'prompt', body: ASK }],
    } satisfies AgentSession, ...s.agentSessions],
  }))
  await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
  await expect(c.queryByText('Not sent')).toBeNull()
  await expect(getState().composerDrafts[startKey(ID)]).toBeUndefined()
  await expect(server.calls).toHaveLength(1)
})

export const UnsentStartDiscarded = unsentStory('Unsent start is gone for good once discarded', undefined, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  await userEvent.click(await c.findByRole('button', { name: 'Discard' }))
  await waitFor(() => expect(getRoute().path).toBe('/workbench'))
  await waitFor(() => expect(row(canvasElement)).toBeUndefined())
  await expect(c.queryByText(DELETED)).toBeNull()
  reloadPage()
  await expect(row(canvasElement)).toBeUndefined()
  navigate('/workbench/' + ID)
  await c.findByText(DELETED)
})

export const UnsentStartFileGone = unsentStory('Unsent start names the attached file that is gone and sends nothing', [{ fileId: 'file-here', name: 'stock.csv' }, { fileId: 'file-gone', name: 'budget.xlsx' }], async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  server.answer = gone
  await userEvent.click(await c.findByRole('button', { name: 'Try again' }))
  await c.findByText('“budget.xlsx” is no longer in Legan, so this wasn’t sent. Start a new chat and attach it again.')
  await expect(canvasElement.querySelectorAll('.ses-callout')).toHaveLength(1)
  await expect(c.queryByText('Legan couldn’t finish')).toBeNull()
  await expect(server.calls.at(-1)!.files).toHaveLength(2)
})

export const UnsentStartFileGoneUnnamed = unsentStory('Unsent start with no file names still says a file is gone', [{ fileId: 'file-gone' }], async ({ canvasElement }) => {
  const c = within(canvasElement)
  await c.findByText('Sending…', { selector: '.ses-status *' })
  reloadPage()
  server.answer = gone
  await userEvent.click(await c.findByRole('button', { name: 'Try again' }))
  await c.findByText('A file you attached is no longer in Legan, so this wasn’t sent. Start a new chat and attach it again.')
})
