import { useEffect } from 'react'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../../lib/store.js'
import { getRoute } from '../../../lib/router.js'
import { page, pageParameters } from '../../StoryPage.jsx'
import { addServerDocuments } from './storySetups.js'

export default {
  title: 'Pages/Document work',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString()

const thread = (id, title, minutes, over = {}) => ({
  id, title, issue: null, document: 'doc-run-1', documents: ['doc-run-1'], project: null, creator: getState().session.me,
  createdAt: ago(minutes + 10), seenAt: ago(minutes), agent: 'claude', sessionId: id, plan: null, folder: 'work-' + id,
  runs: [{ id: id + '-run', state: 'done', startedAt: ago(minutes + 10), endedAt: ago(minutes), agent: 'claude', model: 'sonnet' }],
  activities: [
    { id: id + '-ask', runId: id + '-run', at: ago(minutes + 10), type: 'prompt', body: title },
    { id: id + '-end', runId: id + '-run', at: ago(minutes), type: 'response', body: 'Wrote report.md.' },
  ],
  ...over,
})

function withThreads(threads, { issue = false } = {}) {
  return () => {
    addServerDocuments()
    const first = getState().issues[0].id
    update(s => ({
      agentSessions: [...threads(first), ...s.agentSessions],
      documents: issue ? s.documents.map(d => d.id === 'doc-run-1' ? { ...d, issue: first } : d) : s.documents,
    }))
    return '/document/doc-run-1'
  }
}

const madeFromWork = withThreads(() => [thread('ses-made', 'Write the Q4 revenue report', 60)])
const changedTwice = withThreads(() => [thread('ses-first', 'Write the Q4 revenue report', 300), thread('ses-second', 'Add the kiosk numbers', 20)])
const withIssue = withThreads(() => [], { issue: true })

const withNoWork = withThreads(() => [])
const LONG_ISSUE = 'Draft the Q1 launch email for every active customer in the north and south regions'
const longTitles = () => {
  const path = withThreads(first => [thread('ses-long', 'Rewrite the Q4 revenue report with the kiosk numbers from every pilot city and the new rent table', 30, { issue: first })])()
  update(s => ({ issues: s.issues.map((i, n) => n === 0 ? { ...i, title: LONG_ISSUE } : i) }))
  return path
}

function Then({ run }) {
  useEffect(() => { void run() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

const openDetails = async () => {
  for (let i = 0; i < 200; i++) {
    const button = [...document.querySelectorAll('button.ws-doc-meta')][0]
    if (button) { button.click(); return }
    await new Promise(ok => setTimeout(ok, 25))
  }
}

const opened = (setup, name, play) => {
  const base = page('/documents', { setup })
  return { ...base, name, play, render: (...args) => <>{base.render(...args)}<Then run={openDetails} /></> }
}

const details = async () => within(await screen.findByRole('dialog', { name: 'Document metadata' }, { timeout: 5000 }))

const threadLinks = pop => pop.queryAllByRole('link').filter(a => a.getAttribute('href')?.includes('/workbench/'))

export const DocumentWorkMadeFromWork = opened(madeFromWork, 'Document work, made from Work with no issue', async () => {
  const pop = await details()
  await waitFor(() => expect(threadLinks(pop).map(a => a.textContent)).toEqual([expect.stringContaining('Write the Q4 revenue report')]))
  await expect(threadLinks(pop)[0].getAttribute('href')).toContain('/workbench/ses-made')
  await expect(pop.queryByText('Linked issue')).toBeNull()
})

export const DocumentWorkTwoThreads = opened(changedTwice, 'Document work, changed by two threads', async () => {
  const pop = await details()
  await waitFor(() => expect(threadLinks(pop)).toHaveLength(2))
  await expect(threadLinks(pop).map(a => a.getAttribute('href').split('/').at(-1))).toEqual(['ses-second', 'ses-first'])
  await waitFor(() => expect(pop.getByText('Threads')).toBeVisible())
})

export const DocumentWorkIssue = opened(withIssue, 'Document work, with an issue', async () => {
  const pop = await details()
  const id = getState().documents.find(d => d.id === 'doc-run-1').issue
  await waitFor(() => expect(pop.getByRole('link', { name: new RegExp(id) })).toHaveAttribute('href', expect.stringContaining('/issue/' + id)))
  await expect(threadLinks(pop)).toHaveLength(0)
})

export const DocumentWorkNone = opened(withNoWork, 'Document work, nothing made or changed it', async () => {
  const pop = await details()
  await waitFor(() => expect(pop.getByText('Last edit by', { selector: '.ws-mp-k' })).toBeVisible())
  await expect(pop.queryByText(/^(Threads?|Linked issues?)$/)).toBeNull()
  await expect(pop.queryAllByRole('link')).toHaveLength(0)
})

export const DocumentWorkLongTitles = opened(longTitles, 'Document work, long titles stay inside the popover', async () => {
  const pop = await details()
  const box = await screen.findByRole('dialog', { name: 'Document metadata' })
  await waitFor(() => expect(threadLinks(pop)).toHaveLength(1))
  const inner = box.getBoundingClientRect().right - parseFloat(getComputedStyle(box).paddingRight)
  for (const v of box.querySelectorAll('.ws-mp-v')) await expect(v.getBoundingClientRect().right).toBeLessThanOrEqual(inner + 0.5)
  const cut = [...box.querySelectorAll('.ws-mp-list .ws-mp-v :is(b, small)')].filter(t => t.scrollWidth > t.clientWidth).map(t => t.textContent)
  const id = getState().agentSessions.find(t => t.id === 'ses-long').issue
  await expect(cut).toEqual([LONG_ISSUE, expect.stringMatching(/^Rewrite the Q4 revenue report/)])
  await waitFor(() => expect(pop.getByText(id, { selector: 'b' })).toBeVisible())
  await expect(box.getBoundingClientRect().width).toBeLessThanOrEqual(520)
})

export const DocumentWorkOpensThread = opened(madeFromWork, 'Document work, a thread opens in Work', async () => {
  const pop = await details()
  await userEvent.click(await waitFor(() => threadLinks(pop)[0]))
  await waitFor(() => expect(getRoute().path).toBe('/workbench/ses-made'))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Document metadata' })).toBeNull())
})

const deckFrom = threads => () => {
  addServerDocuments()
  const first = getState().issues[0].id
  update(s => ({ agentSessions: [...threads(first), ...s.agentSessions] }))
  return '/document/deck-run-1'
}
const deckThread = (id, title, minutes, over = {}) => thread(id, title, minutes, { document: 'deck-run-1', documents: ['deck-run-1'], ...over })
const deckChips = canvasElement => within(canvasElement.querySelector('.ws-doc-chips'))

export const DeckWorkChat = {
  ...page('/documents', { setup: deckFrom(() => [deckThread('ses-deck', 'Make the launch review deck', 30)]) }), name: 'Document work, a deck links the Work chat that made it',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.ws-doc-chips')).not.toBeNull())
    const chat = await deckChips(canvasElement).findByRole('link', { name: /Make the launch review deck/ })
    await expect(chat).toHaveAttribute('href', expect.stringContaining('/workbench/ses-deck'))
    await userEvent.click(chat)
    await waitFor(() => expect(getRoute().path).toBe('/workbench/ses-deck'))
  },
}

export const DeckWorkItem = {
  ...page('/documents', { setup: deckFrom(first => [deckThread('ses-deck-issue', 'Make the launch review deck', 30, { issue: first })]) }), name: 'Document work, a deck links the work item it came from',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.ws-doc-chips')).not.toBeNull())
    const id = getState().agentSessions.find(s => s.id === 'ses-deck-issue').issue
    const item = await deckChips(canvasElement).findByRole('link', { name: new RegExp(id) })
    await expect(item).toHaveAttribute('href', expect.stringContaining('/issue/' + id))
    await expect(deckChips(canvasElement).queryByRole('link', { name: /Make the launch review deck/ })).toBeNull()
  },
}
export const DeckWorkChatStaysPut = {
  ...page('/documents', { setup: deckFrom(() => [
    deckThread('ses-deck-second', 'Check the deck numbers', 30, { document: null }),
    deckThread('ses-deck-first', 'Read the launch deck', 120, { document: null }),
  ]) }), name: 'Document work, a new message does not move the deck chat chip',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.ws-doc-chips')).not.toBeNull())
    await deckChips(canvasElement).findByRole('link', { name: /Read the launch deck/ })
    update(s => ({ agentSessions: s.agentSessions.map(t => t.id !== 'ses-deck-first' ? t : { ...t, activities: [...t.activities, { id: 'ses-deck-first-more', at: new Date().toISOString(), type: 'prompt', body: 'One more slide on hiring' }] }) }))
    await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
    await expect(deckChips(canvasElement).queryByRole('link', { name: /Check the deck numbers/ })).toBeNull()
    const chip = await deckChips(canvasElement).findByRole('link', { name: /Read the launch deck/ })
    await expect(chip).toHaveAttribute('href', expect.stringContaining('/workbench/ses-deck-first'))
  },
}
const LONG_CHAT = 'Make the launch review deck for the regional partners with every quarter of pipeline numbers, the hiring plan, the open risks and the decisions we need from the board'
const sharesRow = (a, b) => Math.abs(a.getBoundingClientRect().top - b.getBoundingClientRect().top) < 1
const insideHead = (chip, canvasElement) => {
  const head = canvasElement.querySelector('.dk-head').getBoundingClientRect()
  const box = chip.getBoundingClientRect()
  return box.left >= head.left - 1 && box.right <= head.right + 1
}
async function atWidth(canvasElement, width, check) {
  const was = canvasElement.style.width
  canvasElement.style.width = width + 'px'
  await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
  try { await check() } finally { canvasElement.style.width = was }
}
export const DeckWorkChatLongTitle = {
  ...page('/documents', { setup: deckFrom(() => [deckThread('ses-deck-long', LONG_CHAT, 30)]) }), name: 'Document work, a long Work chat title ends in an ellipsis',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.ws-doc-chips')).not.toBeNull())
    const chips = deckChips(canvasElement)
    const chip = await chips.findByRole('link', { name: /regional partners/ })
    const project = chips.getByRole('button', { name: /Q1 launch/ })
    await expect(sharesRow(chip, project)).toBe(true)
    await expect(chip.getBoundingClientRect().width).toBeLessThanOrEqual(321)
    const cut = chip.querySelector('.ws-chip-cut')
    await expect(getComputedStyle(cut).textOverflow).toBe('ellipsis')
    await expect(cut.scrollWidth).toBeGreaterThan(cut.clientWidth)
    await expect(chip).toHaveAttribute('title', LONG_CHAT)
    await expect(chip.firstElementChild.getBoundingClientRect().width).toBeGreaterThan(8)
    await expect(insideHead(chip, canvasElement)).toBe(true)
    await atWidth(canvasElement, 768, async () => {
      await expect(canvasElement.querySelector('.dk-head').getBoundingClientRect().right).toBeLessThanOrEqual(769)
      await expect(insideHead(chip, canvasElement)).toBe(true)
    })
  },
}
