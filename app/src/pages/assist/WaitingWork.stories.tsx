import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentRun, AgentSession } from '../../../../shared/index.ts'
import { getState, update } from '../../lib/store.ts'
import { addCongVan } from '../workspace/documents/storySetups.ts'
import { scriptRuns } from './replies.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'

const meta = { title: 'Pages/Work that waits', id: 'pages-waiting-work', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const AT = '2026-12-18T09:20:00.000Z'
const DOCUMENT = 'cong-van-gia-han'
const RUN = 'run-waits'

type Waits = Pick<AgentRun, 'queuedCause' | 'queuedReason'>

const HUB: Waits = { queuedCause: 'hub_off', queuedReason: 'The hub on “Desktop” doesn’t answer. Check that its computer is awake and the hub is on, and the work begins.' }
const LIMIT: Waits = { queuedCause: 'hub_limit', queuedReason: 'Your limit on Mira’s hub is reached. Wait until it starts again, or ask its owner for a higher one, and the work begins.' }
const OFFLINE: Waits = { queuedCause: 'all_offline', queuedReason: 'None of your computers is online. Wake one up. If one is on already, start Legan again there, and the work begins.' }
const SIGN_IN: Waits = { queuedCause: 'sign_in', queuedReason: 'Claude Code isn’t signed in on Laptop.' }
const NOTHING: Waits = { queuedCause: null, queuedReason: null }

const WORKING = 'Legan is working on this. Changes show when it finishes.'

const put = (state: AgentRun['state'], waits: Waits) => update(s => ({
  agentRuns: [{ id: RUN, session: 'ses-waits', state, agent: 'claude', document: DOCUMENT, ...waits } as AgentRun, ...(s.agentRuns ?? []).filter(run => run.id !== RUN)],
  agentSessions: s.agentSessions.map(one => one.id === 'ses-waits' ? { ...one, runs: [{ ...one.runs[0]!, state }] } as AgentSession : one),
}))

const waits = (to: string) => () => {
  addCongVan()
  update(s => ({
    agentSessions: [{
      id: 'ses-waits', issue: null, document: DOCUMENT, documents: [DOCUMENT], project: null, title: 'Fill the letter', creator: s.session.me,
      createdAt: AT, seenAt: AT, agent: 'claude', sessionId: 'ses-waits', plan: null, folder: 'work-waits',
      runs: [{ id: RUN, state: 'queued', startedAt: AT, agent: 'claude', model: 'sonnet' }],
      activities: [{ id: RUN + '-ask', runId: RUN, at: AT, type: 'prompt', body: 'Fill the letter.' }],
    } as AgentSession, ...s.agentSessions],
  }))
  put('queued', HUB)
  return to
}

const barIn = (root: ParentNode) => root.querySelector<HTMLElement>('.ds-working:not([data-leaving])')
const bar = async (root: ParentNode) => {
  await waitFor(() => expect(barIn(root)).not.toBeNull())
  return barIn(root)!
}
const shown = (line: Element) => [...line.querySelectorAll('.ds-working-text > span')].find(part => part.ownerDocument.defaultView!.getComputedStyle(part).visibility !== 'hidden')!
const spins = (root: Element) => root.querySelectorAll('.wsess-spinner').length

export const DocumentWaits: Story = {
  ...page('/documents', { setup: waits('/document/' + DOCUMENT) }),
  name: 'A document whose work waits says what for, in the words of the work',
  play: async ({ canvasElement }) => {
    const line = await bar(canvasElement)
    await waitFor(() => expect(line).toHaveTextContent('Waiting for the hub'))
    await expect(line.querySelector('.ds-working-text')).toHaveAttribute('title', `Waiting for the hub. ${HUB.queuedReason}`)
    await expect(line).not.toHaveTextContent('Legan is working')
    await expect(spins(line)).toBe(0)
    await expect(within(line).getAllByRole('button').map(button => button.textContent)).toEqual(['Stop', 'Edit anyway'])
    for (const [cause, words] of [[LIMIT, 'Waiting for your limit to start again'], [OFFLINE, 'Waiting for a computer to come online'], [SIGN_IN, 'Waiting for a Claude Code account']] as const) {
      put('queued', cause)
      await waitFor(() => expect(shown(line)).toHaveTextContent(words))
      await expect(line.querySelector('.ds-working-text')).toHaveAttribute('title', `${words}. ${cause.queuedReason}`)
    }
    put('running', NOTHING)
    await waitFor(() => expect(line.querySelector('.ds-working-text')).toHaveAttribute('title', WORKING))
    await expect(spins(line)).toBe(1)
    put('queued', HUB)
    await waitFor(() => expect(line).toHaveTextContent('Waiting for the hub'))
  },
}
export const DocumentWaitsDark: Story = { ...page('/documents', { setup: waits('/document/' + DOCUMENT) }), globals: { theme: 'dark' } }

export const DocumentWaitsOnAPhone: Story = {
  ...inFrame('pages-waiting-work--document-waits-dark', 320, 'A document whose work waits, on a phone'),
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-waiting-work--document-waits-dark', barIn)
    const line = barIn(doc)!
    const text = line.querySelector<HTMLElement>('.ds-working-text')!
    await waitFor(() => expect(shown(line).textContent).toMatch(/^Waiting for/))
    await expect(text.getBoundingClientRect().width).toBeGreaterThan(80)
    await expect(line.getBoundingClientRect().right).toBeLessThanOrEqual(win.innerWidth)
    for (const button of within(line).getAllByRole('button')) await expect(button.getBoundingClientRect().left).toBeGreaterThanOrEqual(text.getBoundingClientRect().right)
  },
}

export const EditWhileWaiting: Story = {
  ...page('/documents', { setup: waits('/document/' + DOCUMENT) }),
  name: 'Editing while the work waits says that Legan works from the text as it was',
  play: async ({ canvasElement }) => {
    await userEvent.click(within(await bar(canvasElement)).getByRole('button', { name: 'Edit anyway' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit while Legan is waiting?' })
    await expect(dialog).toHaveTextContent('Your edits save as usual, but Legan works from the text as it was when you asked. Its result is kept as a separate version in Version history and does not replace your text.')
  },
}

export const PanelWaits: Story = {
  ...page('/documents', { setup: waits('/document/' + DOCUMENT) }),
  name: 'A new chat on a document whose work waits says what for',
  play: async ({ canvasElement }) => {
    await userEvent.click(within(await bar(canvasElement)).getByRole('button', { name: 'Edit anyway' }))
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Edit anyway' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Agent' }))
    const panel = async () => within(await screen.findByRole('complementary', { name: 'Agent' }))
    await userEvent.click(await (await panel()).findByRole('button', { name: /, chat history$/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /New chat/ }))
    await waitFor(async () => expect((await panel()).getByRole('group', { name: 'Context' })).toBeVisible())
    await userEvent.type(await (await panel()).findByRole('textbox'), 'Add a closing line{Enter}')
    await waitFor(async () => expect((await panel()).getByText('Legan is waiting for the hub.')).toBeVisible())
    await expect((await panel()).queryByText('Legan is still working on this document.')).toBeNull()
  },
}

export const SessionAndDocument: Story = {
  ...page('/workbench', { setup: waits('/workbench/ses-waits') }),
  name: 'The work, its document and the tab above it say the same',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: /^Open Công văn/ }))
    const pane = await screen.findByRole('complementary', { name: 'Document pane' })
    await waitFor(() => expect(canvasElement.querySelector('.ses-waiting')).toHaveTextContent('Waiting for the hub'))
    await expect(await bar(pane)).toHaveTextContent('Waiting for the hub')
    const tab = within(pane).getAllByRole('tab')[0]!
    await waitFor(() => expect(within(tab).getByRole('img', { name: 'Waiting for the hub' })).toBeVisible())
    await expect(spins(pane)).toBe(0)
    put('running', NOTHING)
    await waitFor(() => expect(within(tab).getByRole('img', { name: 'Legan is working on it' })).toBeVisible())
    put('queued', HUB)
  },
}

const onIssue = () => {
  const issue = getState().issues.find(one => one.team === 'mkt')!.id
  waits('')()
  update(s => ({ agentSessions: s.agentSessions.filter(one => one.issue !== issue).map(one => one.id === 'ses-waits' ? { ...one, issue, document: null, documents: [] } : one) }))
  return '/issue/' + issue
}

export const IssueWaits: Story = {
  ...page('/issue', {
    setup: onIssue,
    beforeEach: () => {
      scriptRuns({} as Parameters<typeof scriptRuns>[0])
      return () => scriptRuns(null)
    },
  }),
  name: 'An issue whose work waits says what for',
  play: async ({ canvasElement }) => {
    const line = await waitFor(() => {
      const found = canvasElement.querySelector<HTMLElement>('.iss-working')
      expect(found).not.toBeNull()
      return found!
    })
    await waitFor(() => expect(line).toHaveTextContent(`Waiting for the hub. ${HUB.queuedReason}`))
    await expect(line).not.toHaveTextContent('Legan is working')
    put('running', NOTHING)
    await waitFor(() => expect(line).toHaveTextContent('Legan is working on this issue.'))
    put('queued', HUB)
  },
}
