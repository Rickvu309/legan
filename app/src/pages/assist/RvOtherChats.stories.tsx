import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.ts'
import { demoComputer } from '../../lib/agent/computer.ts'
import { getState, update, type AppState } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'

export default { title: 'Pages/Rv other chats', id: 'pages-rv-other-chats', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta
type Story = StoryObj
type Chat = AppState['agentSessions'][number]
type Panel = NonNullable<AppState['agentPanel']>
const now = atClock(STORY_NOW)
const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()
const OPEN = 'ses_4c1e9d8m1x5q'
const chat = (id: string, title: string, minutes: number, chats?: string[], more: Partial<Chat> = {}): Chat => ({
  id, title, issue: null, document: null, project: null, createdAt: ago(minutes), seenAt: ago(1), agent: 'claude', sessionId: id, plan: null, folder: `work-${id}`, creator: getState().session.me,
  runs: [{ id: `run-${id}`, state: 'done', startedAt: ago(minutes), endedAt: ago(minutes - 2), agent: 'claude', model: 'sonnet', ...(chats && { chats }) }],
  activities: [
    { id: `ask-${id}`, runId: `run-${id}`, at: ago(minutes), type: 'prompt', body: 'Use @chat-7f3k2a9b for this.' },
    { id: `end-${id}`, runId: `run-${id}`, at: ago(minutes - 2), type: 'response', body: 'Done.' },
  ], ...more,
})
const LONG = 'A very long title about the launch letter to partners in every country with all the dates and people'
const others = () => [chat('ses_4c1e7f3k2a9b', 'Prices', 300), chat('ses_4c1e2b6t8w4n', 'Prices', 400), chat('ses_4c1e5h7r3p2v', LONG, 500), chat('ses_4c1e8s6d4f1g', '<b>Đặt giá</b> "x" & 100% $1 😀', 600), chat('ses_4c1e3j9l7z6c', 'Support hours', 800)]
const setup = (to: string, chats?: string[], more: Partial<Chat> = {}, extra: Partial<AppState> = {}) => () => {
  update(s => ({ subagentsHere: true, computer: { ...demoComputer(), ...s.computer, status: 'online' }, agentSessions: [chat(OPEN, 'The open one', 10, chats, more), ...others(), ...s.agentSessions], ...extra }))
  return to
}
const HERE = `/work/${OPEN}`
const list = () => screen.findByRole('listbox', { name: 'Chats' })
const seen = async (node: HTMLElement) => {
  const r = node.getBoundingClientRect()
  const view = node.ownerDocument.defaultView!
  await expect({ top: r.top >= 0, left: r.left >= 0, right: r.right <= view.innerWidth, bottom: r.bottom <= view.innerHeight }).toEqual({ top: true, left: true, right: true, bottom: true })
  await expect(node.contains(node.ownerDocument.elementFromPoint(r.left + r.width / 2, r.top + 12))).toBe(true)
}

export const Mouse: Story = { ...page('/work', { now, setup: setup(HERE) }), play: async ({ canvasElement }) => {
  const box = await within(canvasElement).findByRole('textbox', { name: 'Reply' })
  await userEvent.type(box, 'Look at @prices')
  const found = within(await list()).getAllByRole('option')
  await expect(found).toHaveLength(2)
  await seen(screen.getByRole('listbox'))
  await userEvent.click(found[1]!)
  await waitFor(() => expect(box).toHaveValue('Look at @chat-2b6t8w4n '))
  await expect(box).toHaveFocus()
  await userEvent.keyboard('now')
  await expect(box).toHaveValue('Look at @chat-2b6t8w4n now')
  await expect(screen.queryByRole('listbox')).toBeNull()
} }
export const Special: Story = { ...page('/work', { now, setup: setup(HERE) }), play: async ({ canvasElement }) => {
  const box = await within(canvasElement).findByRole('textbox', { name: 'Reply' })
  await userEvent.type(box, 'Look at @dat gia')
  await expect(within(await list()).getAllByRole('option').map(one => one.querySelector('.as-mention-title')!.textContent)).toEqual(['<b>Đặt giá</b> "x" & 100% $1 😀'])
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  await userEvent.type(box, ' nothing like this')
  await expect(screen.queryByRole('listbox')).toBeNull()
} }
export const NewChat: Story = { ...page('/work', { now, setup: setup('/work') }), play: async ({ canvasElement }) => {
  const box = await within(canvasElement).findByRole('textbox', { name: 'Message Legan' })
  await userEvent.type(box, '@prices')
  await seen(await list())
} }
export const Side: Story = { ...page('/issues', { now, setup: setup('/issues', undefined, {}, { agentPanel: { key: 'rv', path: '/issues', session: OPEN } as unknown as Panel }) }), play: async ({ canvasElement }) => {
  const box = await waitFor(() => { const found = canvasElement.querySelector<HTMLTextAreaElement>('.ap textarea'); if (!found) throw new Error('no side panel box'); return found })
  await userEvent.type(box, 'See @prices')
  await seen(await list())
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(box).toHaveValue('See @chat-7f3k2a9b '))
} }
const ISSUE = () => getState().issues[0]!.id
export const Issue: Story = { ...page('/issues', { now, setup: () => { const id = ISSUE(); return setup(`/issue/${id}`, ['ses_4c1e7f3k2a9b'], { issue: id })() } }), play: async ({ canvasElement }) => {
  const box = await waitFor(() => { const found = canvasElement.querySelector<HTMLTextAreaElement>('.ses-reply textarea'); if (!found) throw new Error(`no reply box: ${[...canvasElement.querySelectorAll('textarea')].map(one => one.getAttribute('aria-label')).join(', ')}`); return found }, { timeout: 5000 })
  await userEvent.type(box, 'See @prices')
  await seen(await list())
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(box).toHaveValue('See @chat-7f3k2a9b '))
} }
export const Sent: Story = { ...page('/work', { now, setup: setup(HERE) }), play: async ({ canvasElement }) => {
  await expect(await within(canvasElement).findByText('Use @chat-7f3k2a9b for this.')).toBeVisible()
} }
export const Working: Story = { ...page('/work', { now, setup: () => { const to = setup(HERE, ['ses_4c1e7f3k2a9b'])(); update(s => ({ agentSessions: s.agentSessions.map(one => one.id === OPEN ? { ...one, runs: one.runs.map(run => ({ ...run, state: 'running' as const, endedAt: undefined })), activities: one.activities.slice(0, 1) } as Chat : one) })); return to } }), play: async ({ canvasElement }) => {
  await expect((await within(canvasElement).findByRole('group', { name: 'Chats Legan read' })).textContent?.replace(/\s+/g, '')).toBe('Readanotherchat:Prices')
} }
export const Line: Story = { ...page('/work', { now, setup: setup(HERE, ['ses_4c1e5h7r3p2v', 'ses_4c1e7f3k2a9b', 'ses_4c1e8s6d4f1g', 'ses_4c1e3j9l7z6c', 'ses_gone']) }) }
export const LinePhone: Story = { ...inFrame('pages-rv-other-chats--line', 360, 'Line on a phone'), play: async ({ canvasElement }) => {
  const { doc } = await frameReady(canvasElement, 'pages-rv-other-chats--line', found => !!found.querySelector('.ses-read-chats'))
  const line = doc.querySelector<HTMLElement>('.ses-read-chats')!
  await expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth)
  for (const link of line.querySelectorAll('a')) await expect(link.getBoundingClientRect().right).toBeLessThanOrEqual(line.getBoundingClientRect().right + 1)
  await expect(line.textContent).toContain('+1')
} }
