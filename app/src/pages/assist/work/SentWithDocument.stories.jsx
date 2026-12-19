import { expect, waitFor, within } from 'storybook/test'
import { update } from '../../../lib/store.js'
import { demoComputer } from '../../../lib/agent/computer.js'
import { page, pageParameters } from '../../StoryPage.jsx'
import { addProjectFiles, addServerDocuments } from '../../workspace/documents/storySetups.js'

export default {
  title: 'Pages/Sent with a document',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString()
const DECK = 'deck-run-1'
const ASK = 'Make a short review deck for the launch.'
const FOLLOW = 'Add a slide on the send date.'

const deckThread = () => {
  addServerDocuments()
  addProjectFiles()
  update(s => ({
    computer: { ...demoComputer(), ...s.computer, status: 'online' },
    agentRuns: [
      { id: 'run-deck-1', session: 'story-deck', state: 'done', document: null, sources: [], inputs: [
        { fileId: 'f-brief', path: 'inputs/Client brief Q1.docx', text: 'ok' },
      ] },
      { id: 'run-deck-2', session: 'story-deck', state: 'done', document: null, sources: [], inputs: [
        { fileId: 'file-deck-copy-2', path: 'deck.json', document: DECK },
        { fileId: 'file-deck-ref-2', path: 'reference/Launch email plan.md', document: 'doc-run-1' },
      ] },
      ...(s.agentRuns ?? []),
    ],
    agentSessions: [{
      id: 'story-deck', issue: null, document: DECK, documents: [DECK], project: null, title: 'Launch review deck', creator: s.session.me,
      createdAt: ago(40), seenAt: ago(1), agent: 'claude', sessionId: 'story-deck', plan: null, folder: 'work-story-deck',
      runs: [
        { id: 'run-deck-1', state: 'done', startedAt: ago(40), endedAt: ago(35), agent: 'claude', model: 'sonnet' },
        { id: 'run-deck-2', state: 'done', startedAt: ago(20), endedAt: ago(15), agent: 'claude', model: 'sonnet' },
      ],
      activities: [
        { id: 'run-deck-1-ask', runId: 'run-deck-1', at: ago(40), type: 'prompt', body: ASK },
        { id: 'run-deck-1-end', runId: 'run-deck-1', at: ago(35), type: 'response', body: 'The deck has five slides.' },
        { id: 'run-deck-2-ask', runId: 'run-deck-2', at: ago(20), type: 'prompt', body: FOLLOW },
        { id: 'run-deck-2-end', runId: 'run-deck-2', at: ago(15), type: 'response', body: 'Slide six has the send date.' },
      ],
    }, ...s.agentSessions],
  }))
  return '/workbench/story-deck'
}

const lineUnder = (canvasElement, text) => waitFor(() =>
  within(within(canvasElement).getByText(text, { selector: '.as-bubble' }).closest('.ses-prompt')).getByRole('group', { name: 'Sent with' }))

export const SentWithDeckStill = {
  ...page('/workbench', { setup: deckThread }),
  name: 'Sent with a deck, a follow-up, still',
  play: async ({ canvasElement }) => {
    const follow = await lineUnder(canvasElement, FOLLOW)
    await expect(within(follow).getAllByRole('link').map(l => l.textContent.trim())).toEqual(['Launch review deck', 'Launch email plan'])
    await expect(within(follow).queryByRole('button', { name: /files?\b/ })).toBeNull()
    const first = await lineUnder(canvasElement, ASK)
    await expect(within(first).queryByRole('link', { name: 'Launch review deck' })).toBeNull()
    await expect(within(first).getByRole('button', { name: '1 file' })).toBeVisible()
    await expect(within(canvasElement).queryByText(/deck\.json|Launch email plan\.md/)).toBeNull()
  },
}
