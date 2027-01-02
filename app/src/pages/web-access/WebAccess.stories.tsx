import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession, WebAnswer } from '../../../../shared/index.ts'
import { api } from '../../lib/remote/index.ts'
import { getState, patch, update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'
import webCases from './webCases.json' with { type: 'json' }

const meta = {
  title: 'Pages/Web access',
  id: 'pages-web-access',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ISSUE = 'WEB-1'
const DOCUMENT = 'web-brief'
const CHAT = 'web-chat'
const at = '2027-01-15T09:00:00.000Z'
const around = () => getState().projects[0]!

const placed = (more: object = {}) => update(s => ({ projects: s.projects.map((one, i) => (i ? one : { ...one, outside: true, ...more })) }))
const row = () => screen.findByRole('group', { name: 'Web access' })
const noRow = () => waitFor(() => expect(screen.queryByRole('group', { name: 'Web access' })).toBeNull())

const issue = () => {
  placed()
  update(s => ({ issues: [...s.issues, { id: ISSUE, title: 'Review the plan', team: s.teams[0]!.id, status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], project: around().id }] }))
  return '/issue/' + ISSUE
}

const document = () => {
  placed()
  update(s => ({ documents: [{ id: DOCUMENT, title: 'Supplier brief', owner: s.session.me, pinned: false, project: around().id, body: [{ id: 'brief-1', type: 'p' as const, text: 'The supplier can deliver on Monday.' }], updated: 'Jan 15', group: 'week', touched: Date.now() }, ...s.documents] }))
  return '/document/' + DOCUMENT
}

const chat = (more: Partial<AgentSession> = {}) => () => {
  placed()
  const run = 'web-run'
  update(s => ({ agentSessions: [{
    id: CHAT, issue: null, document: null, project: around().id, title: 'Compare the suppliers', creator: s.session.me, createdAt: at, seenAt: at, agent: 'claude', sessionId: CHAT, plan: null, folder: 'work-web-chat', outside: true,
    runs: [{ id: run, state: 'done', startedAt: at, endedAt: at, agent: 'claude', model: 'sonnet' }],
    activities: [
      { id: 'web-ask', runId: run, at, type: 'prompt', body: 'Which supplier can deliver first?' },
      { id: 'web-end', runId: run, at, type: 'response', body: 'The first one can deliver on Monday.' },
    ],
    ...more,
  } as (typeof s.agentSessions)[number], ...s.agentSessions] }))
  return '/work/' + CHAT
}

const inPanel = () => {
  chat()()
  update({ agentPanel: { key: 'panel-web', path: '/projects', session: CHAT } })
  return '/projects'
}

const following = (allow: (web: WebAnswer) => void) => async () => {
  await row()
  for (const { name, words, allowed, web } of webCases) {
    placed({ agentWords: words ?? undefined })
    allow({ by: 'me', at: allowed, covers: [around().id] })
    await waitFor(async () => expect(within(await row()).getByRole('button').textContent, name).toBe(web ? 'Turn off' : 'Allow the web'))
  }
}

export const OnAnIssue: Story = {
  ...page('/issue', { setup: issue }),
  name: 'The web on an issue ends with later words of an agent in its project',
  play: following(web => patch('issues', ISSUE, { web })),
}

export const OnADocument: Story = {
  ...page('/document', { setup: document }),
  name: 'The web on a document ends with later words of an agent in its project',
  play: following(web => patch('documents', DOCUMENT, { web })),
}

export const InAChat: Story = {
  ...page('/work', { setup: chat() }),
  name: 'The web in a chat ends with later words of an agent in its project',
  play: following(web => patch('agentSessions', CHAT, { web })),
}

export const ChatBefore: Story = {
  ...page('/work', { setup: chat() }),
  name: 'A chat in a project with text from someone else works without the web',
  play: async () => { expect(await row()).toHaveTextContent('Legan treats text or files here as from someone else, so it works without the web') },
}

export const ChatInThePanel: Story = {
  ...page('/projects', { setup: inPanel }),
  name: 'The same row for a chat in the panel',
  play: async () => {
    const panel = await screen.findByRole('complementary', { name: 'Agent' })
    expect(await within(panel).findByRole('button', { name: 'Allow the web' })).toBeVisible()
  },
}

export const ChatAllowing: Story = {
  ...page('/work', { setup: chat() }),
  name: 'Allow the web in one chat, and turn it off',
  play: async () => {
    const { runs } = api()
    const { allowWeb } = runs
    const asked: [string, boolean][] = []
    runs.allowWeb = async (id, allowed) => {
      asked.push([id, allowed])
      patch('agentSessions', CHAT, { web: allowed ? { by: 'me', at, covers: [around().id] } : null })
    }
    try {
      await userEvent.click(within(await row()).getByRole('button', { name: 'Allow the web' }))
      const dialog = await screen.findByRole('dialog', { name: 'Allow the web in this chat?' })
      await waitFor(() => expect(dialog).toBeVisible())
      expect(dialog).toHaveTextContent('until something new from someone else arrives in this chat')
      expect(dialog).toHaveTextContent(`every file and note of ${around().name}`)
      expect(asked).toEqual([])
      await userEvent.click(within(dialog).getByRole('button', { name: 'Allow the web' }))
      await waitFor(async () => expect(await row()).toHaveTextContent('You allowed Legan to use the web here'))
      const off = within(await row()).getByRole('button', { name: 'Turn off' })
      await waitFor(() => expect(off).toBeEnabled())
      await userEvent.click(off)
      await waitFor(() => expect(asked).toEqual([[CHAT, true], [CHAT, false]]))
    } finally { runs.allowWeb = allowWeb }
  },
}

export const ChatElsewhere: Story = {
  ...page('/work', { setup: chat() }),
  name: 'No row in a chat with only our own text, for an issue, or of another person',
  play: async () => {
    await row()
    const shown = { issue: null, creator: getState().session.me, outside: true as const }
    for (const other of [{ issue: getState().issues[0]!.id }, { creator: 'someone-else' }]) {
      patch('agentSessions', CHAT, other)
      await noRow()
      patch('agentSessions', CHAT, shown)
      await row()
    }
    placed({ outside: undefined })
    patch('agentSessions', CHAT, { outside: undefined })
    await noRow()
  },
}

export const ChatAboutADocument: Story = {
  ...page('/work', { setup: () => {
    document()
    return chat({ document: DOCUMENT })()
  } }),
  name: 'A chat only about a document follows the answer on that document',
  play: async () => {
    await row()
    patch('documents', DOCUMENT, { web: { by: 'me', at: '2027-01-15T10:00:00.000Z', covers: [around().id] } })
    await noRow()
    patch('agentSessions', CHAT, { brought: true })
    expect(within(await row()).getByRole('button', { name: 'Allow the web' })).toBeVisible()
    patch('agentSessions', CHAT, { brought: undefined })
    await noRow()
    placed({ agentWords: '2027-01-15T11:00:00.000Z' })
    await row()
  },
}
