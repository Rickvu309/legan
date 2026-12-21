import { useEffect } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import type { Doc, DocumentViewChoice } from '../../../../../shared/index.ts'
import type { createApi } from '../../../lib/remote/index.ts'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../../lib/store.ts'
import { demoComputer } from '../../../lib/agent/computer.ts'
import { navigate } from '../../../lib/router.ts'
import { page, pageParameters } from '../../StoryPage.jsx'
import { addServerDocuments } from '../../workspace/documents/storySetups.js'
import { scriptRuns } from '../replies.ts'
import { settled } from '../../../design-system/testing/motion.ts'

type WithRequestId = Parameters<ReturnType<typeof createApi>['runs']['start']>[0]

export default {
  title: 'Pages/Point and ask',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

type Within = ReturnType<typeof within>

type AskOptions = { docs?: string[]; long?: boolean; emptySlide?: boolean; view?: DocumentViewChoice | null }

type Call = WithRequestId & { message: string; documentId?: string | null }

type ScriptedRuns = Parameters<typeof scriptRuns>[0]

const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()

const LONG_HEADING = 'Sales by month for every kiosk in the riverside district, with the cup count per day, the supplier prices and the plan for the second site'
const ASK = 'Make this shorter'

const report = ({ long = false } = {}): Doc => ({
  id: 'doc-ask-1', title: 'Kiosk launch report', team: 'mkt', draft: false, issue: null, owner: getState().session.me, pinned: false, project: 'q1-launch',
  visibility: 'Marketing', createdBy: 'legan', updatedAt: '2026-12-16T09:40:00.000Z', updatedBy: 'legan',
  body: [
    { id: 'ask-p0', type: 'p', text: 'A short report for the store leads.' },
    { id: 'ask-h1', type: 'h', text: 'Audience' },
    { id: 'ask-p1', type: 'p', text: 'Send it to the 12 store leads before Friday.' },
    { id: 'ask-h2', type: 'h', text: long ? LONG_HEADING : 'Sales by month' },
    { id: 'ask-p2', type: 'p', text: 'Revenue grew 12% in March, mostly from the new riverside kiosk.' },
    { id: 'ask-p3', type: 'p', text: 'Returns fell to 2% after the new cup lids.' },
  ],
})

function askSession({ docs = ['doc-ask-1'], long = false, emptySlide = false, view = null }: AskOptions = {}) {
  addServerDocuments()
  update(s => ({
    computer: { ...demoComputer(), ...s.computer, status: 'online' },
    ...(view && { documentView: view }),
    documents: [report({ long }), ...s.documents].map(d => d.id === 'deck-run-1' && emptySlide
      ? { ...d, slides: d.slides!.map((slide, i) => i === 1 ? { ...slide, layout: 'action', title: '', body: '', source: '', notes: '' } : slide) }
      : d),
    agentSessions: [{
      id: 'story-ask', issue: null, document: docs.at(-1)!, documents: docs, project: null, title: 'Kiosk launch report', creator: s.session.me,
      createdAt: ago(40), seenAt: ago(1), agent: 'claude', sessionId: 'story-ask', plan: null, folder: 'work-story-ask',
      runs: [{ id: 'run-ask-1', state: 'done', startedAt: ago(40), endedAt: ago(30), agent: 'claude', model: 'sonnet' }],
      activities: [
        { id: 'run-ask-1-ask', runId: 'run-ask-1', at: ago(40), type: 'prompt', body: 'Write a short launch report for the store leads.' },
        { id: 'run-ask-1-end', runId: 'run-ask-1', at: ago(30), type: 'response', body: 'The report is ready in **Kiosk launch report**.' },
      ],
    }, ...s.agentSessions],
  }))
  return '/workbench/story-ask?pane=' + docs.at(-1)
}

let server: ReturnType<typeof fakeServer> | null = null

function fakeServer() {
  const calls: Call[] = []
  const runs = {
    start: async (input: Call): Promise<unknown> => {
      calls.push(input)
      return { run: { id: 'run-ask-2', requestId: input.requestId, state: 'queued' } }
    },
  }
  return { calls, runs }
}

const workStory = (name: string, options: AskOptions, play: Story['play'], extra: Partial<Story> = {}): Story => ({
  ...page('/workbench', { setup: () => askSession(options) }),
  name,
  beforeEach: () => {
    localStorage.removeItem('legan.split.work-session')
    server = fakeServer()
    scriptRuns(server.runs as ScriptedRuns)
    return () => scriptRuns(null)
  },
  play,
  ...extra,
})


const paneOf = async () => within(await screen.findByRole('complementary', { name: 'Document pane' }))

const textIn = (el: Node) => {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  return walk.nextNode() as Text
}

function select(from: HTMLElement, fromText: string, to = from, toText = fromText, { focus = false } = {}) {
  const start = textIn(from)
  const end = textIn(to)
  if (focus) from.focus()
  const range = document.createRange()
  range.setStart(start, start.data.indexOf(fromText))
  range.setEnd(end, end.data.indexOf(toText) + toText.length)
  const sel = getSelection()!
  sel.removeAllRanges()
  sel.addRange(range)
  return range
}

const chipShows = (scope: Within, label: string) => waitFor(() => expect(within(scope.getByRole('group', { name: 'Asking about' })).getByText(label)).toBeVisible())

const block = (root: HTMLElement, text: string | RegExp) => within(root).getByText(text, { selector: '[data-block]' })

async function paneEditor() {
  const p = await paneOf()
  await waitFor(() => expect(p.getByRole('textbox', { name: 'Title' })).toHaveValue('Kiosk launch report'))
  const editor = (await p.findByText(/Revenue grew 12%/, { selector: '[data-block]' })).closest<HTMLElement>('.ws-editor')!
  return { p, editor }
}

async function sendAsk(c: Within, label: string) {
  const box = c.getByRole('textbox', { name: 'Reply' })
  await waitFor(() => expect(box).toHaveFocus())
  await chipShows(c, label)
  await userEvent.type(box, ASK)
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(server!.calls).toHaveLength(1))
  return server!.calls[0]!
}

async function landSent(c: Within, message: string, label: string) {
  const { requestId } = server!.calls[0]!
  await waitFor(() => expect(c.getByRole('textbox', { name: 'Reply' })).toHaveValue(''))
  await expect(c.queryByRole('group', { name: 'Asking about' })).toBeNull()
  const figure = await c.findByRole('figure', { name: `Quote from ${label}` })
  await expect(figure.closest('.as-bubble')).toHaveTextContent(ASK)
  update(s => ({
    agentSessions: s.agentSessions.map(x => x.id === 'story-ask' ? {
      ...x,
      runs: [...x.runs, { id: 'run-ask-2', requestId, state: 'done', startedAt: ago(0), endedAt: ago(0), agent: 'claude', model: 'sonnet' }],
      activities: [...x.activities,
        { id: 'run-ask-2-ask', requestId, runId: 'run-ask-2', at: ago(0), type: 'prompt', body: message },
        { id: 'run-ask-2-end', runId: 'run-ask-2', at: ago(0), type: 'response', body: 'I cut it to one line.' }],
    } : x),
  }))
  await waitFor(() => expect(within(document.querySelector<HTMLElement>('.as-sess-scroll')!).getByText('I cut it to one line.')).toBeVisible())
  await waitFor(() => expect(c.getByRole('figure', { name: `Quote from ${label}` })).toBeVisible())
  await settled(document)
}

export const PointAskPaneText = workStory('Point and ask, text in the pane', {}, async ({ canvasElement }) => {
  const c = within(canvasElement)
  const { p, editor } = await paneEditor()
  const range = select(block(editor, /Revenue grew/), 'Revenue grew 12% in March')
  const ask = await p.findByRole('button', { name: 'Ask Legan' })
  await waitFor(() => expect(ask).toBeVisible())
  await expect(ask.getBoundingClientRect().bottom).toBeLessThanOrEqual(range.getBoundingClientRect().top)
  await settled(document)
  await userEvent.click(ask)
  await expect(screen.getByText('Asking about Sales by month', { selector: '.sr-only[role=status]' })).toBeInTheDocument()
  const call = await sendAsk(c, 'Sales by month')
  const message = '> **Sales by month**\n> Revenue grew 12% in March\n\nMake this shorter'
  await expect(call.message).toBe(message)
  await expect(call.documentId).toBe('doc-ask-1')
  await landSent(c, message, 'Sales by month')
})

export const PointAskFirstLine = workStory('Point and ask, the button stays off the next line', {}, async () => {
  const { p, editor } = await paneEditor()
  const range = select(block(editor, /A short report/), 'A short report')
  const ask = await p.findByRole('button', { name: 'Ask Legan' })
  await waitFor(() => expect(ask).toBeVisible())
  const button = ask.getBoundingClientRect()
  const next = block(editor, 'Audience').getBoundingClientRect()
  await expect(button.bottom).toBeLessThanOrEqual(range.getBoundingClientRect().top)
  await expect(button.bottom <= next.top || button.top >= next.bottom).toBe(true)
  await settled(document)
})

const until = async <T,>(find: () => T | null | undefined): Promise<T | null> => {
  for (let i = 0; i < 400; i++) {
    const found = find()
    if (found) return found
    await new Promise(ok => setTimeout(ok, 25))
  }
  return null
}

function Then({ run }: { run: () => unknown }) {
  useEffect(() => { void run() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

const scripted = (story: Story, run: () => unknown): Story => ({ ...story, render: (...args: Parameters<NonNullable<Story['render']>>) => <>{story.render!(...args)}<Then run={run} /></> })

async function selectRevenue() {
  const field = await until(() => document.querySelector<HTMLElement>('[data-block="ask-p2"]'))
  if (!field) return null
  await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
  select(field, 'Revenue grew 12% in March')
  return until(() => field.closest('.ws-editor')!.querySelector<HTMLButtonElement>('.ed-ask button'))
}

const PointAskSelectionStillBase = workStory('Point and ask, the button over a selection', {}, async () => {
  const p = await paneOf()
  await waitFor(() => expect(p.getByRole('button', { name: 'Ask Legan' })).toBeVisible(), { timeout: 5000 })
  await settled(document)
})
export const PointAskSelectionStill = scripted(PointAskSelectionStillBase, selectRevenue)

const PointAskChipStillBase = workStory('Point and ask, the reference in the reply box', {}, async ({ canvasElement }) => {
  const c = within(canvasElement)
  await waitFor(() => expect(c.getByRole('group', { name: 'Asking about' })).toBeVisible(), { timeout: 5000 })
  await chipShows(c, 'Sales by month')
  await waitFor(() => expect(c.getByRole('textbox', { name: 'Reply' })).toHaveFocus())
  await settled(document)
})
export const PointAskChipStill = scripted(PointAskChipStillBase, async () => (await selectRevenue())?.click())

const SENT = '> **Sales by month**\n> Revenue grew 12% in March, mostly from the new riverside kiosk.\n\nMake this shorter'

export const PointAskSentStill: Story = {
  ...page('/workbench', {
    setup: () => {
      const to = askSession()
      update(s => ({
        agentSessions: s.agentSessions.map(x => x.id === 'story-ask' ? {
          ...x,
          runs: [...x.runs, { id: 'run-ask-2', state: 'done', startedAt: ago(5), endedAt: ago(4), agent: 'claude', model: 'sonnet' }],
          activities: [...x.activities,
            { id: 'run-ask-2-ask', runId: 'run-ask-2', at: ago(5), type: 'prompt', body: SENT },
            { id: 'run-ask-2-end', runId: 'run-ask-2', at: ago(4), type: 'response', body: 'Cut to one line: **March revenue grew 12%, led by the riverside kiosk.**' }],
        } : x),
      }))
      return to
    },
  }),
  name: 'Point and ask, the sent message quotes the part',
  beforeEach: () => { localStorage.removeItem('legan.split.work-session') },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const figure = await c.findByRole('figure', { name: 'Quote from Sales by month' })
    await waitFor(() => expect(figure).toBeVisible())
    await expect(figure).toHaveTextContent('Revenue grew 12% in March')
    await expect(figure.closest('.as-bubble')).toHaveTextContent('Make this shorter')
    await expect(c.queryByText(/\*\*Sales by month\*\*/)).toBeNull()
    await settled(document)
  },
}

const PointAskFullPageStillBase: Story = {
  ...page('/documents', { setup: () => { askSession({ docs: ['doc-run-1'] }); return '/document/doc-ask-1' } }),
  name: 'Point and ask, the agent panel with the reference',
  play: async () => {
    const panel = within(await screen.findByRole('complementary', { name: 'Agent' }, { timeout: 5000 }))
    await chipShows(panel, 'Sales by month')
    await waitFor(() => expect(panel.getByRole('textbox', { name: 'Ask Legan' })).toHaveFocus())
    await settled(document)
  },
}
export const PointAskFullPageStill = scripted(PointAskFullPageStillBase, async () => (await selectRevenue())?.click())

export const PointAskPaneKeyboard = workStory('Point and ask, by keyboard', {}, async ({ canvasElement }) => {
  const c = within(canvasElement)
  const { p, editor } = await paneEditor()
  const field = block(editor, /Returns fell/)
  select(field, 'Returns fell to 2%', field, 'Returns fell to 2%', { focus: true })
  const ask = await p.findByRole('button', { name: 'Ask Legan' })
  await expect(ask).toHaveAttribute('aria-keyshortcuts', 'Meta+J Control+J')
  fireEvent.keyDown(field, { key: 'Tab', code: 'Tab' })
  await expect(ask).toHaveFocus()
  fireEvent.keyDown(ask, { key: 'Escape', code: 'Escape' })
  await waitFor(() => expect(field).toHaveFocus())
  await expect(getSelection()!.toString()).toBe('Returns fell to 2%')
  await expect(screen.getByRole('complementary', { name: 'Document pane' })).toBeInTheDocument()
  fireEvent.keyDown(field, { key: 'j', code: 'KeyJ', ctrlKey: true })
  const box = c.getByRole('textbox', { name: 'Reply' })
  await waitFor(() => expect(box).toHaveFocus())
  await chipShows(c, 'Sales by month')
  await settled(document)
})

export const PointAskLongHeadingAcrossBlocks = workStory('Point and ask, a long heading and a selection across blocks', { long: true }, async ({ canvasElement }) => {
  const c = within(canvasElement)
  const { p, editor } = await paneEditor()
  select(block(editor, /Revenue grew/), 'mostly from', block(editor, /Returns fell/), 'Returns fell')
  await userEvent.click(await p.findByRole('button', { name: 'Ask Legan' }))
  const label = LONG_HEADING.slice(0, 119).trimEnd() + '…'
  const chip = within(c.getByRole('group', { name: 'Asking about' })).getByText(LONG_HEADING.slice(0, 40), { exact: false })
  await expect(chip.scrollWidth).toBeGreaterThan(chip.clientWidth)
  await expect(chip.closest('.reslink')!.getBoundingClientRect().width).toBeLessThanOrEqual(c.getByRole('textbox', { name: 'Reply' }).closest('.as-reply')!.getBoundingClientRect().width)
  const call = await sendAsk(c, label)
  await expect(call.message).toBe(`> **${label}**\n> mostly from the new riverside kiosk.\n> Returns fell\n\nMake this shorter`)
  await landSent(c, call.message, label)
})

export const PointAskDeckSlide = workStory('Point and ask, a deck slide', { docs: ['doc-ask-1', 'deck-run-1'] }, async ({ canvasElement }) => {
  const c = within(canvasElement)
  const p = await paneOf()
  await waitFor(() => expect(p.getByRole('listbox', { name: 'Slides' })).toBeVisible())
  await userEvent.click(p.getByRole('button', { name: 'Ask Legan about slide 1' }))
  const slide = getState().documents.find(d => d.id === 'deck-run-1')!.slides![0]!
  const call = await sendAsk(c, 'Slide 1')
  await expect(call.message.startsWith(`> **Slide 1**\n> ${slide.title.trim()}`)).toBe(true)
  await expect(call.message.endsWith('\n\nMake this shorter')).toBe(true)
  await expect(call.documentId).toBe('deck-run-1')
  await landSent(c, call.message, 'Slide 1')
})

export const PointAskEmptySlide = workStory('Point and ask, an empty slide in the outline', { docs: ['doc-ask-1', 'deck-run-1'], emptySlide: true, view: { deck: 'reading' } }, async ({ canvasElement }) => {
  const c = within(canvasElement)
  const p = await paneOf()
  await waitFor(() => expect(p.getByRole('radio', { name: 'Reading' })).toHaveAttribute('aria-checked', 'true'))
  const ask = p.getByRole('button', { name: 'Ask Legan about slide 2' })
  ask.focus()
  await waitFor(() => expect(getComputedStyle(ask.parentElement!).opacity).toBe('1'))
  await userEvent.keyboard('{Enter}')
  const call = await sendAsk(c, 'Slide 2')
  await expect(call.message).toBe('> **Slide 2**\n\nMake this shorter')
  await landSent(c, call.message, 'Slide 2')
})

export const PointAskRemoveChip = workStory('Point and ask, removing the reference', {}, async ({ canvasElement }) => {
  const c = within(canvasElement)
  const { p, editor } = await paneEditor()
  select(block(editor, /Revenue grew/), 'Revenue grew')
  await userEvent.click(await p.findByRole('button', { name: 'Ask Legan' }))
  const box = c.getByRole('textbox', { name: 'Reply' })
  await waitFor(() => expect(box).toHaveFocus())
  await userEvent.click(c.getByRole('button', { name: 'Remove Sales by month' }))
  await expect(c.queryByRole('group', { name: 'Asking about' })).toBeNull()
  await expect(box).toHaveFocus()
  select(block(editor, /Send it to/), 'store leads')
  await userEvent.click(await p.findByRole('button', { name: 'Ask Legan' }))
  await waitFor(() => expect(box).toHaveFocus())
  await chipShows(c, 'Audience')
  await userEvent.type(box, 'ab')
  await userEvent.keyboard('{Backspace}{Backspace}')
  await expect(c.getByRole('group', { name: 'Asking about' })).toBeVisible()
  await userEvent.keyboard('{Backspace}')
  await expect(c.queryByRole('group', { name: 'Asking about' })).toBeNull()
  await expect(box).toHaveValue('')
  await userEvent.type(box, 'Plain question')
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(server!.calls).toHaveLength(1))
  await expect(server!.calls[0]!.message).toBe('Plain question')
  await settled(document)
})

const sameName = () => {
  askSession({ docs: ['doc-run-1'] })
  update(s => ({ documents: s.documents.map(d => d.id === 'doc-ask-1' ? { ...d, title: 'Sales by month' } : d) }))
  return '/document/doc-ask-1'
}
export const PointAskSameName: Story = {
  ...page('/documents', { setup: sameName }),
  name: 'Point and ask, a quote under a heading that repeats the title',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const editor = (await c.findByText(/Revenue grew 12%/, { selector: '[data-block]' })).closest<HTMLElement>('.ws-editor')!
    select(block(editor, /Revenue grew/), 'Revenue grew 12% in March')
    await userEvent.click(await within(editor).findByRole('button', { name: 'Ask Legan' }))
    const panel = within(await screen.findByRole('complementary', { name: 'Agent' }))
    await chipShows(panel, 'Selected text')
    const asking = panel.getByRole('group', { name: 'Asking about' })
    const onScreen = panel.getByRole('group', { name: 'Context' })
    await expect(panel.queryByRole('group', { name: 'Chat sources' })).toBeNull()
    await expect(onScreen).toHaveTextContent('Sales by month')
    await expect(asking).not.toHaveTextContent('Sales by month')
    const chip = (group: HTMLElement) => group.querySelector('.reslink')!.getBoundingClientRect()
    await expect(Math.abs(chip(asking).top - chip(onScreen).top)).toBeLessThan(1)
    await expect(chip(onScreen).right).toBeLessThanOrEqual(chip(asking).left)
    await settled(document)
  },
}

async function selectFirstLine() {
  const field = await until(() => document.querySelector<HTMLElement>('[data-block="ask-p0"]'))
  if (!field) return null
  await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
  select(field, 'A short report')
  return until(() => field.closest('.ws-editor')!.querySelector<HTMLButtonElement>('.ed-ask button'))
}

const PointAskFirstLineStillBase = workStory('Point and ask, the button above a first line', {}, async () => {
  const p = await paneOf()
  await waitFor(() => expect(p.getByRole('button', { name: 'Ask Legan' })).toBeVisible(), { timeout: 5000 })
  await settled(document)
})
export const PointAskFirstLineStill = scripted(PointAskFirstLineStillBase, selectFirstLine)

const PointAskSameNameStillBase: Story = {
  ...page('/documents', { setup: sameName }),
  name: 'Point and ask, the quote and the document on one row',
  play: async () => {
    const panel = within(await screen.findByRole('complementary', { name: 'Agent' }, { timeout: 5000 }))
    await chipShows(panel, 'Selected text')
    await settled(document)
  },
}
export const PointAskSameNameStill = scripted(PointAskSameNameStillBase, async () => (await selectRevenue())?.click())

export const PointAskFullPage: Story = {
  ...page('/documents', { setup: () => { askSession({ docs: ['doc-run-1'] }); return '/document/doc-ask-1' } }),
  name: 'Point and ask, full document page',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const editor = (await c.findByText(/Revenue grew 12%/, { selector: '[data-block]' })).closest<HTMLElement>('.ws-editor')!
    select(block(editor, /Revenue grew/), 'Revenue grew 12% in March')
    await userEvent.click(await within(editor).findByRole('button', { name: 'Ask Legan' }))
    const panel = within(await screen.findByRole('complementary', { name: 'Agent' }))
    const box = panel.getByRole('textbox', { name: 'Ask Legan' })
    await waitFor(() => expect(box).toHaveFocus())
    await chipShows(panel, 'Sales by month')
    select(block(editor, /Send it to/), 'store leads')
    await userEvent.click(await within(editor).findByRole('button', { name: 'Ask Legan' }))
    await chipShows(panel, 'Audience')
    await waitFor(() => expect(box).toHaveFocus())
    await userEvent.type(box, ASK)
    await userEvent.keyboard('{Enter}')
    const figure = await panel.findByRole('figure', { name: 'Quote from Audience' })
    await expect(figure).toHaveTextContent('store leads')
    await expect(figure.closest('.as-bubble')).toHaveTextContent(ASK)
    await expect(panel.queryByRole('group', { name: 'Asking about' })).toBeNull()
    await waitFor(() => expect(canvasElement.ownerDocument.querySelector('.ap .as-msg.agent:not(.live)')).not.toBeNull())
    await waitFor(() => expect(panel.getByRole('button', { name: ASK + ', chat history' })).toBeVisible())
    const chat = getState().runs.find(r => r.kind === 'chat' && r.messages?.[0]?.text.startsWith('> **Audience**'))
    await expect(chat!.title).toBe(ASK)
    navigate('/workbench')
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Agent' })).toBeNull())
    await waitFor(() => expect(screen.getAllByText(ASK).length).toBeGreaterThan(0))
    await expect(screen.queryByText(/Audience/)).toBeNull()
    await settled(document)
  },
}
