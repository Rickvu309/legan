import type { Meta, StoryObj } from '@storybook/react-vite'
import type { AgentRun, AgentSession, RunState, SessionActivity } from '../../../../shared/index.ts'
import { expect, waitFor, within } from 'storybook/test'
import { update } from '../../lib/store.ts'
import { scriptLive } from '../../lib/remote/testing/liveScript.ts'
import { foldEvents } from '../../lib/remote/testing/live.ts'
import { expectNoReplay } from '../../design-system/testing/motion.ts'
import { page, pageParameters } from '../StoryPage.tsx'

export default {
  title: 'Pages/Work session hosted',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type RunEvent = Parameters<typeof foldEvents>[1][number]

const ID = 'story-live'
const RUN = 'run-story-live'
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()
const prompt = { id: 'req-story-live', requestId: 'req-story-live', runId: RUN, at: ago(60), type: 'prompt', body: 'Sum the budget and tell me the total.' } satisfies SessionActivity

function feed() {
  const all: RunEvent[] = []
  return {
    api: { runs: { events: async (runId: string, after: number) => ({ events: all.filter(e => e.seq > after), lastSeq: all.length }) } },
    push(...events: Record<string, unknown>[]) {
      for (const event of events) all.push({ seq: all.length + 1, at: ago(0), ...event })
      update(s => ({ agentRuns: s.agentRuns!.map(r => (r.id === RUN ? { ...r, events: all.length } : r)) }))
    },
    stored(state: RunState = 'running') {
      update(s => ({
        agentSessions: s.agentSessions.map(x => x.id === ID
          ? { ...x, runs: x.runs.map(r => ({ ...r, state, ...(state !== 'running' && { endedAt: ago(0) }) })), activities: [prompt, ...foldEvents(RUN, all).activities] }
          : x),
        agentRuns: s.agentRuns!.map(r => (r.id === RUN ? { ...r, state } : r)),
      }))
    },
  }
}

let server: ReturnType<typeof feed> | null = null

function hostedRun() {
  server = feed()
  scriptLive({ api: server.api })
  update(s => ({
    remote: { status: 'live' },
    agentRuns: [{ id: RUN, session: ID, state: 'running', agent: 'claude', events: 0 } as AgentRun],
    agentSessions: [{
      id: ID, issue: null, document: null, project: null, title: 'Sum the budget', creator: s.session.me, createdAt: ago(60), seenAt: ago(1),
      agent: 'claude', sessionId: null, plan: null, folder: 'work-story-live', activities: [prompt],
      runs: [{ id: RUN, state: 'running', startedAt: ago(60), agent: 'claude', model: 'sonnet' }],
    } satisfies AgentSession, ...s.agentSessions],
  }))
  return '/workbench/' + ID
}

export const SessionLiveHosted: Story = {
  ...page('/workbench', { setup: hostedRun }),
  name: 'Session live hosted',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
    const asked = (await canvas.findByText(prompt.body)).closest('.ses-prompt')!

    server!.push({ type: 'started' }, { type: 'text', text: 'Reading the brief.' })
    const thought = (await canvas.findByText('Reading the brief.')).closest('.ses-thought')!

    await expectNoReplay(thought, async () => {
      server!.push({ type: 'step', id: 's1', tool: 'Read', label: 'Read budget.xlsx', detail: '' })
      await canvas.findByText('Read budget.xlsx')
    })

    await expectNoReplay(thought, async () => {
      server!.stored()
      await waitFor(() => expect(canvas.getByText('Read budget.xlsx')).toBeInTheDocument())
    })

    await expectNoReplay(thought, async () => {
      server!.push({ type: 'stepDone', id: 's1', ok: true }, { type: 'text', text: 'The total is 42.' })
      await canvas.findByText('The total is 42.')
    })

    await expectNoReplay(asked, async () => {
      server!.push({ type: 'done', text: 'The total is 42.' })
      server!.stored('done')
      await waitFor(() => expect(canvasElement.querySelector('.ses-response')).toHaveTextContent('The total is 42.'))
    })
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toBeNull())
  },
}

const BRIEF = ['# Office lease brief', '', 'The lease runs three years from March.', '', '## Costs', '', '- Rent: 42 million a month', '- Deposit: three months', '- Service fee: included', '', '## Risks', '', '| Building | Desks |', '| --- | --- |', '| Han River | 40 |', '', 'Prices come from the [market report](https://example.com/market).', '', 'The landlord may raise the rent after the first year.']

export const SessionWritingHosted: Story = {
  ...page('/workbench', { setup: hostedRun }),
  name: 'Session writing hosted',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('Working…'))
    server!.push({ type: 'started' }, { type: 'textDelta', id: 'text-1', text: 'I read the lease and I am ' })
    await waitFor(() => expect(canvasElement.querySelector('.ses-thought')).toHaveTextContent('I read the lease and I am'))
    const thought = canvasElement.querySelector('.ses-thought')!
    await expectNoReplay(thought, async () => {
      server!.push({ type: 'textDelta', id: 'text-1', text: 'writing the brief now.' })
      await waitFor(() => expect(thought).toHaveTextContent('I read the lease and I am writing the brief now.'))
    })

    server!.push({ type: 'step', id: 'w1', tool: 'Write', label: 'Writing brief.md', detail: '' }, { type: 'writeDelta', id: 'w1', text: BRIEF.slice(0, 3).join('\n') })
    const status = canvasElement.querySelector<HTMLElement>('.ses-thread .ses-status')!
    await waitFor(() => expect(status).toHaveTextContent('Writing brief.md'))
    await waitFor(() => expect(status).toHaveTextContent('3 lines'))
    const box = await waitFor(() => canvasElement.querySelector<HTMLElement>('.ses-writing')!)
    await waitFor(() => expect(box).toHaveTextContent('The lease runs three years from March.'))
    const height = box.getBoundingClientRect().height

    server!.push({ type: 'writeDelta', id: 'w1', text: '\n' + BRIEF.slice(3).join('\n') })
    await waitFor(() => expect(status).toHaveTextContent('19 lines'))
    await waitFor(() => expect(box).toHaveTextContent('The landlord may raise the rent after the first year.'))
    await expect(status.querySelector('[role="status"]')).toHaveTextContent(/^Writing brief\.md$/)
    for (const stop of box.querySelectorAll<HTMLElement>('[tabindex], a[href]')) {
      stop.focus()
      await expect(stop).not.toHaveFocus()
    }
    await expect(box.querySelectorAll('[tabindex], a[href]')).toHaveLength(2)
    await expect(box.getBoundingClientRect().height).toBe(height)
    await expect(canvas.getByRole('heading', { name: 'Office lease brief', hidden: true })).toBeInTheDocument()

    server!.push({ type: 'stepDone', id: 'w1', ok: true, label: 'Wrote brief.md', detail: '19 lines' })
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread > [role="status"]')).toHaveTextContent(/^Wrote brief\.md$/))
    await expect(canvasElement.querySelector('.ses-writing')).toBeNull()
  },
}

function writingRun() {
  const path = hostedRun()
  server!.push(
    { type: 'started' },
    { type: 'textDelta', id: 'text-1', text: 'I read the lease and I am writing the brief now.' },
    { type: 'step', id: 'w1', tool: 'Write', label: 'Writing brief.md', detail: '' },
    { type: 'writeDelta', id: 'w1', text: BRIEF.join('\n') },
  )
  server!.stored()
  return path
}

export const SessionWritingStill: Story = {
  ...page('/workbench', { setup: writingRun }),
  name: 'Session writing still',
  play: async ({ canvasElement }) => {
    const box = await waitFor(() => canvasElement.querySelector<HTMLElement>('.ses-writing')!)
    await expect(box).toHaveTextContent('The landlord may raise the rent after the first year.')
    await expect(canvasElement.querySelector('.ses-thread .ses-status')).toHaveTextContent('19 lines')
  },
}
