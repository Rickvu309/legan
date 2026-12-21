import type { Meta, StoryObj } from '@storybook/react-vite'
import type { createApi } from '../../lib/remote/index.ts'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../lib/store.ts'
import { demoComputer } from '../../lib/agent/computer.ts'
import { page, pageParameters } from '../StoryPage.tsx'
import { addServerDocuments } from '../workspace/documents/storySetups.ts'
import { scriptRuns } from './replies.ts'
import { scriptSaves } from './sessions.ts'

type WithRequestId = Parameters<ReturnType<typeof createApi>['runs']['start']>[0]

export default {
  title: 'Pages/Agent panel saves first',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type Scripted = NonNullable<Parameters<typeof scriptRuns>[0]>
type SaveFn = NonNullable<Parameters<typeof scriptSaves>[0]>
type Call = { input: WithRequestId & { documentId?: string }; saved: number; titles: string[] }

const DECK = 'deck-run-1'
const EDITED = 'Q1 launch is on track for Jan 15'
const ASK = 'Tighten every slide'
const at = '2026-12-18T09:40:00.000Z'

const titles = () => getState().documents.find(d => d.id === DECK)?.slides?.map(s => s.title) ?? []

function deckSession() {
  addServerDocuments()
  update(s => ({
    computer: { ...demoComputer(), ...s.computer, status: 'online' },
    agentSessions: [{
      id: 'ses-deck', issue: null, document: DECK, documents: [DECK], project: null, title: 'Launch review deck', creator: s.session.me,
      createdAt: at, seenAt: at, agent: 'claude', sessionId: 'ses-deck', plan: null, folder: 'work-deck',
      runs: [{ id: 'run-deck-1', state: 'done', startedAt: at, endedAt: at, agent: 'claude', model: 'sonnet' }],
      activities: [
        { id: 'run-deck-1-ask', runId: 'run-deck-1', at, type: 'prompt', body: 'Build the launch review deck.' },
        { id: 'run-deck-1-end', runId: 'run-deck-1', at, type: 'response', body: 'The deck is ready.' },
      ],
    }, ...s.agentSessions],
  }))
  return '/document/' + DECK
}

let server: { calls: Call[]; saves: { id: string; titles: string[] }[] } | null = null

const saveStory = (name: string, save: SaveFn, play: Story['play']): Story => ({
  ...page('/documents', { setup: deckSession }),
  name,
  beforeEach: () => {
    server = { calls: [], saves: [] }
    scriptRuns({
      start: async (input: Call['input']) => {
        server!.calls.push({ input, saved: server!.saves.length, titles: titles() })
        return { run: { id: 'run-deck-2', requestId: input.requestId, state: 'queued' } }
      },
    } as unknown as Scripted)
    scriptSaves(async id => {
      server!.saves.push({ id, titles: titles() })
      return save(id)
    })
    return () => { scriptRuns(null); scriptSaves(null) }
  },
  play,
})

async function editSlideThenAsk() {
  const field = (await screen.findAllByRole('textbox', { name: 'Slide title' }))[0]!
  await userEvent.clear(field)
  await userEvent.type(field, EDITED)
  await userEvent.click(screen.getByRole('button', { name: 'Agent' }))
  const root = await screen.findByRole('complementary', { name: 'Agent' })
  const box = await within(root).findByRole('textbox', { name: /Reply to Legan/ })
  await userEvent.type(box, ASK + '{Enter}')
  return root
}

export const AgentPanelSavesDeckFirst = saveStory('Agent panel saves an unsaved slide edit before Legan starts on the deck', async () => ({ status: 'saved', rev: 2 }), async () => {
  await editSlideThenAsk()
  await waitFor(() => expect(server!.calls).toHaveLength(1))
  const [call] = server!.calls
  expect(call!.input.documentId).toBe(DECK)
  expect(call!.saved).toBe(1)
  expect(server!.saves[0]!.id).toBe(DECK)
  expect(server!.saves[0]!.titles).toContain(EDITED)
  expect(call!.titles).toContain(EDITED)
})

export const AgentPanelSaveRefused = saveStory('Agent panel says the deck edit was not saved and starts nothing', async () => {
  throw Object.assign(new Error('You can’t edit this document.'), { code: 'forbidden', status: 403 })
}, async () => {
  const root = await editSlideThenAsk()
  await waitFor(() => expect(server!.saves.map(x => x.id)).toContain(DECK))
  await waitFor(() => expect(within(root).getByText('Not sent. Your edits to “Launch review deck” weren’t saved.')).toBeVisible())
  expect(server!.calls).toHaveLength(0)
})
