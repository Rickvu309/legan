import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor, within } from 'storybook/test'
import type { AgentRun, AgentSession, Computer, SessionActivity } from '../../../../../shared/index.ts'
import { update } from '../../../lib/store.ts'
import { scriptLive } from '../../../lib/remote/testing/liveScript.ts'
import { paintedSample, serve } from '../../../lib/remote/testing/paintedDeck.ts'
import { page, pageParameters } from '../../StoryPage.tsx'

export default {
  title: 'Pages/Deck whose computer was removed',
  id: 'pages-deck-computer-removed',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const SESSION = 'story-deck-removed'
const RUN = 'run-deck-removed'
const LOST = 'Legan lost contact with the computer making this deck.'
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()
const computer = (id: string, name: string, status: Computer['status']): Computer => ({ id, name, os: 'macOS 16.2', status, lastSeenAt: ago(90), agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }], runnerVersion: '0.3.0', updateAvailable: false })
const STUDIO = computer('mach_studio', 'Studio Mac', 'offline')
const OFFICE = computer('mach_office', 'Office desktop', 'online')

const setup = () => {
  const prompt: SessionActivity = { id: RUN + '-ask', runId: RUN, at: ago(300), type: 'prompt', body: 'Make a short board deck from the Q3 files.' }
  const slide = (n: number): SessionActivity => ({ id: `${RUN}:s${n}`, runId: RUN, at: ago(300 - n), type: 'action', action: { tool: 'mcp__legan__airdesign_execute', label: `Made slide ${n}`, detail: '', state: 'done' } })
  scriptLive({ api: { runs: { events: async () => ({ events: [], lastSeq: 0 }) } } })
  update(s => ({
    remote: { status: 'live' },
    computers: [{ ...STUDIO, status: 'online' as const }, OFFICE],
    agentRuns: [{ id: RUN, session: SESSION, state: 'running', agent: 'claude', machine: STUDIO.id, stopRequested: false, events: 0 } as unknown as AgentRun],
    agentSessions: [{
      id: SESSION, issue: null, document: null, project: null, title: 'Q3 board deck', creator: s.session.me, createdAt: ago(300), seenAt: ago(1), agent: 'claude', sessionId: null, plan: null, folder: 'work-deck-removed',
      activities: [prompt, slide(1), slide(2)], runs: [{ id: RUN, state: 'running', startedAt: ago(300), agent: 'claude', model: 'sonnet' }],
    } satisfies AgentSession, ...s.agentSessions],
  }))
}

const lose = () => update(s => ({
  computers: [STUDIO, OFFICE],
  agentRuns: s.agentRuns!.map(run => (run.id === RUN ? { ...run, state: 'lost' as const } : run)),
  agentSessions: s.agentSessions.map(one => (one.id === SESSION ? { ...one, runs: one.runs.map(run => ({ ...run, state: 'lost' as const })) } : one)),
}))

export const ComputerRemoved: Story = {
  ...page('/workbench/' + SESSION, {
    setup,
    beforeEach: () => {
      localStorage.removeItem('legan.split.work-session')
      return serve({ [`/decks/runs/${RUN}`]: () => ({ body: { ...paintedSample, rev: 2, slides: paintedSample.slides.slice(0, 2) } }) }).restore
    },
  }),
  name: 'A deck whose computer was removed says that its slides aren’t saved',
  play: async ({ canvasElement }) => {
    const pane = within(await within(canvasElement).findByRole('complementary', { name: 'Document pane' }))
    await waitFor(() => expect(pane.getByText('Slide 2 of 2')).toBeVisible())
    lose()
    await waitFor(() => expect(pane.getByText(`${LOST} It goes on when the computer is back.`)).toBeVisible())
    update({ computers: [OFFICE] })
    await waitFor(() => expect(pane.getByText(`${LOST} These slides aren’t saved.`)).toBeVisible())
    await expect(pane.queryByText(/It goes on when the computer is back/)).toBeNull()
    await expect(pane.getByText('Slide 2 of 2')).toBeVisible()
  },
}
