import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor } from 'storybook/test'
import { update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'
import { addDeck } from '../workspace/documents/storySetups.ts'

export default {
  title: 'Pages/Agent panel room',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj
type Box = { left: number; right: number; top: number; bottom: number }

const PARTS = 'button, a[href], input, textarea, select, [contenteditable=true], [role=row], [role=columnheader], [role=gridcell], th, td, h1, h2, h3, p, li, img, canvas'

const overlaps = (a: Box, b: Box): boolean => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
const clip = (a: Box, b: Box): Box => ({ left: Math.max(a.left, b.left), right: Math.min(a.right, b.right), top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom) })

const covered = () => {
  const agent = document.querySelector('#legan-agent')
  const page = document.querySelector('main.panel')
  const body = page?.querySelector(':scope > .panel-body')
  if (!agent || !body) return ['no page or panel']
  const box = agent.getBoundingClientRect()
  const view = body.getBoundingClientRect()
  return [...body.querySelectorAll(PARTS)].filter(el => {
    if (agent.contains(el) || el.closest('[hidden], [inert], [aria-hidden=true]')) return false
    const style = getComputedStyle(el)
    if (style.visibility === 'hidden' || +style.opacity === 0) return false
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height || !overlaps(rect, view)) return false
    return overlaps(clip(rect, view), box)
  }).map(el => `${el.tagName.toLowerCase()} ${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40)}`)
}

const opens = async () => {
  await screen.findByRole('main')
  await new Promise(resolve => setTimeout(resolve, 300))
  await userEvent.keyboard('{Control>}j{/Control}')
  await screen.findByRole('complementary', { name: 'Agent' })
}

const clear = async () => {
  await opens()
  expect(screen.queryByText('Document not found')).toBeNull()
  await waitFor(() => expect(covered()).toEqual([]), { timeout: 3000 })
}

const closesBack = async () => {
  await clear()
  await userEvent.keyboard('{Control>}j{/Control}')
  await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Agent' })).toBeNull())
  expect(document.documentElement).not.toHaveAttribute('data-agent-room')
}

const room = (path: string, name: string, setup?: () => unknown): Story => ({ ...page(path, { setup }), name, play: clear })

export const AgentRoomDocuments: Story = { ...page('/documents'), name: 'Agent open beside the Documents list covers none of it, and closing gives the room back', play: closesBack }
export const AgentRoomDocument = room('/document/q1-brief', 'Agent open beside a document covers none of it')
export const AgentRoomDeckLayout = room('/document/market-entry-deck', 'Agent open beside a deck in Layout covers none of it', addDeck)
export const AgentRoomDeckReading = room('/document/market-entry-deck?view=reading', 'Agent open beside a deck in Reading covers none of it', addDeck)
export const AgentRoomIssues = room('/team/mkt/issues', 'Agent open beside the Issues list covers none of it')
export const AgentRoomBoard = room('/team/mkt/issues?view=board', 'Agent open beside the board covers none of it')
export const AgentRoomProject = room('/project/q1-launch', 'Agent open beside a project covers none of it')
export const AgentRoomIssue = room('/issue/MKT-1', 'Agent open beside an issue covers none of it')
export const AgentRoomHome = room('/workspace', 'Agent open beside Home covers none of it')
export const AgentRoomInbox = room('/inbox', 'Agent open beside the Inbox covers none of it')

const openAt = (path: string, setup?: () => unknown): Story => ({ ...page(path, { setup: () => { setup?.(); update({ agentPanel: { key: 'room-' + path, path: path.split('?')[0]! } }); return path } }), play: async () => { await screen.findByRole('complementary', { name: 'Agent' }); expect(screen.queryByText('Document not found')).toBeNull(); await waitFor(() => expect(covered()).toEqual([]), { timeout: 3000 }) } })

export const AgentRoomDocumentsOpen: Story = { ...openAt('/documents'), name: 'Documents with Agent open beside it' }
export const AgentRoomDocumentsOpenDark: Story = { ...AgentRoomDocumentsOpen, name: 'Documents with Agent open beside it, dark', globals: { theme: 'dark' } }
export const AgentRoomDocumentOpen: Story = { ...openAt('/document/q1-brief'), name: 'A document with Agent open beside it' }
export const AgentRoomDeckOpen: Story = { ...openAt('/document/market-entry-deck', addDeck), name: 'A deck with Agent open beside it' }
export const AgentRoomIssuesOpen: Story = { ...openAt('/team/mkt/issues'), name: 'Issues with Agent open beside it' }
