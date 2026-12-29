import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import type { AgentRun, AgentSession, SessionActivity } from '../../../../../shared/index.ts'
import { getRoute } from '../../../lib/router.ts'
import { update } from '../../../lib/store.ts'
import { scriptLive } from '../../../lib/remote/testing/liveScript.ts'
import { paintedSample, serve } from '../../../lib/remote/testing/paintedDeck.ts'
import { addServerDocuments } from '../../workspace/documents/storySetups.ts'
import { page, pageParameters } from '../../StoryPage.tsx'

export default {
  title: 'Pages/Work pane on return',
  id: 'pages-work-pane-on-return',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const CHAT = 'story-return'
const RUN = 'run-return'
const DECK = 'deck-' + RUN

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString()
const change = (next: (session: AgentSession) => AgentSession) => update(s => ({ agentSessions: s.agentSessions.map(x => (x.id === CHAT ? next(x) : x)) }))
const add = (id: string) => change(x => ({ ...x, document: id, documents: [...(x.documents ?? []), id] }))
const firstSlide = () => change(x => ({
  ...x,
  activities: [...x.activities, { id: 'return-slide', runId: RUN, at: ago(1), type: 'action', action: { tool: 'mcp__legan__airdesign_execute', label: 'Made slide 1', detail: '', state: 'done' } }],
}))

const chat = page('/workbench/' + CHAT, {
  setup: () => {
    addServerDocuments()
    scriptLive({ api: { runs: { events: async () => ({ events: [], lastSeq: 0 }) } } })
    const prompt: SessionActivity = { id: 'return-ask', runId: RUN, at: ago(60), type: 'prompt', body: 'Write a short memo about the land rent.' }
    update(s => ({
      remote: { status: 'live' },
      agentRuns: [{ id: RUN, session: CHAT, state: 'running', agent: 'claude', events: 0 } as AgentRun],
      agentSessions: [{
        id: CHAT, issue: null, document: null, project: null, title: 'Land rent memo', creator: s.session.me, createdAt: ago(60), seenAt: ago(1),
        agent: 'claude', sessionId: null, plan: null, folder: 'work-return', activities: [prompt], runs: [{ id: RUN, state: 'running', startedAt: ago(60), agent: 'claude', model: 'sonnet' }],
      } satisfies AgentSession, ...s.agentSessions],
    }))
  },
  beforeEach: () => {
    localStorage.removeItem('legan.split.work-session')
    return serve({ [`/decks/runs/${RUN}`]: () => ({ body: { ...paintedSample, rev: 1, slides: paintedSample.slides.slice(0, 1) } }) }).restore
  },
})

const settled = () => new Promise(done => setTimeout(done, 400))

const inTurns = async (play: (look: (visible: boolean) => void) => Promise<void>) => {
  let shown = true
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (shown ? 'visible' : 'hidden') })
  try {
    await play(visible => {
      shown = visible
      document.dispatchEvent(new Event('visibilitychange'))
    })
  } finally {
    delete (document as { visibilityState?: unknown }).visibilityState
  }
}

const pane = (canvasElement: HTMLElement) => within(canvasElement).findByRole('complementary', { name: 'Document pane' })
const isClosed = async (canvasElement: HTMLElement) => {
  await settled()
  await expect(getRoute().query['pane']).toBeUndefined()
  await expect(within(canvasElement).queryByRole('complementary', { name: 'Document pane' })).toBeNull()
}

export const OpensOnReturn: Story = {
  ...chat,
  name: 'A document made while the person is in another tab opens when they are back',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: 'Chat details' })
    await inTurns(async look => {
      look(false)
      add('doc-run-1')
      await canvas.findByRole('button', { name: 'Documents and details' })
      await isClosed(canvasElement)
      look(true)
      await expect(await pane(canvasElement)).toBeVisible()
      await expect(getRoute().query['pane']).toBe('doc-run-1')
      await userEvent.click(within(await pane(canvasElement)).getByRole('button', { name: 'Close pane' }))
      look(false)
      look(true)
      await isClosed(canvasElement)
      look(false)
      add('deck-run-1')
      await settled()
      look(true)
      await isClosed(canvasElement)
    })
  },
}

export const WaitsForTheReply: Story = {
  ...chat,
  name: 'A document made while the person is away does not open over a reply they are writing',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const reply = await canvas.findByRole('textbox', { name: 'Reply' })
    await userEvent.type(reply, 'Also add')
    await inTurns(async look => {
      look(false)
      add('doc-run-1')
      await canvas.findByRole('button', { name: 'Documents and details' })
      look(true)
      await isClosed(canvasElement)
      await expect(reply).toHaveFocus()
      await userEvent.clear(reply)
      look(false)
      look(true)
      await expect(await pane(canvasElement)).toBeVisible()
    })
  },
}

export const DeckOpensOnReturn: Story = {
  ...chat,
  name: 'A deck that got its first slide while the person was away opens when they are back',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: 'Chat details' })
    await inTurns(async look => {
      look(false)
      firstSlide()
      await isClosed(canvasElement)
      look(true)
      const open = within(await pane(canvasElement))
      await expect(await open.findByText('Slide 1 of 1')).toBeVisible()
      await expect(getRoute().query['pane']).toBe(DECK)
    })
  },
}
