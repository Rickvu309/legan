import { expect, waitFor, within } from 'storybook/test'
import { update } from '../../lib/store.js'
import { scriptLive } from '../../lib/remote/testing/liveScript.js'
import { foldEvents } from '../../lib/remote/testing/live.js'
import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/Work session hosted',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const ID = 'story-live'
const RUN = 'run-story-live'
const ago = seconds => new Date(Date.now() - seconds * 1000).toISOString()
const prompt = { id: 'req-story-live', requestId: 'req-story-live', runId: RUN, at: ago(60), type: 'prompt', body: 'Sum the budget and tell me the total.' }

function feed() {
  const all = []
  return {
    api: { runs: { events: async (runId, after) => ({ events: all.filter(e => e.seq > after), lastSeq: all.length }) } },
    push(...events) {
      for (const event of events) all.push({ seq: all.length + 1, at: ago(0), ...event })
      update(s => ({ agentRuns: s.agentRuns.map(r => (r.id === RUN ? { ...r, events: all.length } : r)) }))
    },
    stored(state = 'running') {
      update(s => ({
        agentSessions: s.agentSessions.map(x => x.id === ID
          ? { ...x, runs: x.runs.map(r => ({ ...r, state, ...(state !== 'running' && { endedAt: ago(0) }) })), activities: [prompt, ...foldEvents(RUN, all).activities] }
          : x),
        agentRuns: s.agentRuns.map(r => (r.id === RUN ? { ...r, state } : r)),
      }))
    },
  }
}

let server = null

async function expectNoReplay(el, change) {
  const before = new Set(el.getAnimations({ subtree: true }))
  await change()
  await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
  await expect(el.isConnected, `${el.className} was replaced, so it entered again`).toBe(true)
  await expect(el.getAnimations({ subtree: true }).filter(a => !before.has(a)).map(a => a.animationName || a.transitionProperty)).toEqual([])
}

function hostedRun() {
  server = feed()
  scriptLive({ api: server.api })
  update(s => ({
    remote: { status: 'live' },
    agentRuns: [{ id: RUN, session: ID, state: 'running', agent: 'claude', events: 0 }],
    agentSessions: [{
      id: ID, issue: null, document: null, project: null, title: 'Sum the budget', creator: s.session.me, createdAt: ago(60), seenAt: ago(1),
      agent: 'claude', sessionId: null, plan: null, folder: 'work-story-live', activities: [prompt],
      runs: [{ id: RUN, state: 'running', startedAt: ago(60), agent: 'claude', model: 'sonnet' }],
    }, ...s.agentSessions],
  }))
  return '/workbench/' + ID
}

export const SessionLiveHosted = {
  ...page('/workbench', { setup: hostedRun }),
  name: 'Session live hosted',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText('Thinking…')
    const asked = (await canvas.findByText(prompt.body)).closest('.ses-prompt')

    server.push({ type: 'started' }, { type: 'text', text: 'Reading the brief.' })
    const thought = (await canvas.findByText('Reading the brief.')).closest('.ses-thought')

    await expectNoReplay(thought, async () => {
      server.push({ type: 'step', id: 's1', tool: 'Read', label: 'Read budget.xlsx', detail: '' })
      await canvas.findByText('Read budget.xlsx')
    })

    await expectNoReplay(thought, async () => {
      server.stored()
      await waitFor(() => expect(canvas.getByText('Read budget.xlsx')).toBeInTheDocument())
    })

    await expectNoReplay(thought, async () => {
      server.push({ type: 'stepDone', id: 's1', ok: true }, { type: 'text', text: 'The total is 42.' })
      await canvas.findByText('The total is 42.')
    })

    await expectNoReplay(asked, async () => {
      server.push({ type: 'done', text: 'The total is 42.' })
      server.stored('done')
      await waitFor(() => expect(canvasElement.querySelector('.ses-response')).toHaveTextContent('The total is 42.'))
    })
    await expect(canvas.queryByText('Thinking…')).toBeNull()
  },
}
