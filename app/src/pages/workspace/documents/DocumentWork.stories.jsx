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
