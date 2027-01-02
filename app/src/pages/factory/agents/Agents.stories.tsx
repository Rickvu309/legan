import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession } from '../../../../../shared/index.ts'
import { getRoute, navigate } from '../../../lib/router.ts'
import { getState, update } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { data } from '../demo.ts'
import { NO_RECORDS, smallProject } from '../home/storyRecords.ts'

const meta = { title: 'Pages/Factory agents', id: 'pages-factory-agents', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const PATH = '/factory/invoices/agents'
const LONG = 'Khách hàng nào trả chậm nhiều nhất trong ba tháng qua, và mỗi người chậm bao nhiêu ngày so với hạn'

const chat = (id: string, title: string, state: AgentSession['runs'][number]['state'], more: Partial<AgentSession['activities'][number]>): AgentSession => ({
  id, issue: null, document: null, project: 'invoices', title, agent: 'claude', creator: getState().session.me, createdAt: '2027-01-12T03:00:00.000Z', plan: null, sessionId: null,
  runs: [{ id: `${id}-run`, state, startedAt: '2027-01-12T03:00:00.000Z', agent: 'claude' }],
  activities: [{ id: `${id}-ask`, runId: `${id}-run`, at: '2027-01-12T03:00:00.000Z', type: 'prompt', body: title }, { id: `${id}-end`, runId: `${id}-run`, at: '2027-01-12T03:01:00.000Z', type: 'response', body: 'REQ-3 has no blueprint yet.', ...more }],
})

const busyProject = () => {
  smallProject()
  const { workOrders, workAttempts, agentRuns } = data()
  const orders = workOrders.filter(one => ['WO-9', 'WO-13'].includes(one.key))
  const ids = orders.map(one => one.id)
  update({
    workOrders: orders, workAttempts: workAttempts.filter(one => ids.includes(one.order)), agentRuns: agentRuns.filter(one => ids.includes(one.work!.order!)),
    agentSessions: [chat('done', 'Which requirements have no blueprint?', 'done', {}), chat('asks', LONG, 'waiting_input', { type: 'elicitation', body: 'Count from the due date or from the first reminder?' })],
  })
}

const list = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('navigation', { name: 'Agents' }))

export const Overview: Story = {
  ...page(PATH, { setup: busyProject }),
  name: 'Who needs an answer comes first, then who is working, then the rest',
  play: async ({ canvasElement }) => {
    const chats = await list(canvasElement)
    const groups = ['Needs your answer', 'In progress', 'Recent'].map(name => chats.getByRole('region', { name }))
    await expect(groups.map(one => within(one).getAllByRole('link').length)).toEqual([2, 1, 1])
    await expect(within(canvasElement).getByRole('link', { name: 'Agents 1 running' })).toBeVisible()
  },
}

export const Dark: Story = { ...page(PATH, { setup: busyProject }), globals: { theme: 'dark' } }

export const StartAChat: Story = {
  ...page('/factory/invoices/work-orders', { setup: smallProject }),
  name: 'G then A and C put you in a new chat, and sending it gives the chat its own address',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('complementary', { name: 'Factory' })
    await userEvent.keyboard('ga')
    await waitFor(() => expect(within(canvasElement).getByRole('link', { name: 'New chat' })).toHaveFocus())
    await userEvent.keyboard('c')
    const box = within(canvasElement).getByRole('textbox', { name: /^Ask Legan/ })
    await waitFor(() => expect(box).toHaveFocus())
    await userEvent.keyboard('Which requirements have no blueprint?{Enter}')
    await waitFor(() => expect(getRoute().path).toBe(`${PATH}/${getState().agentSessions[0]!.id}`))
    await waitFor(() => expect(within(canvasElement).getByRole('link', { name: /^Which requirements have no blueprint/ })).toHaveAttribute('aria-current', 'page'))
    await expect(getState().agentPanel, 'no second panel opens').toBeNull()
  },
}

export const StopABuild: Story = {
  ...page(`${PATH}/wo-wor-9`, { setup: busyProject }),
  name: 'A build is followed and stopped here',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(/^1[2-4]:\d\d$/, undefined, { timeout: 5000 })).toBeVisible()
    const next = within(await within(canvasElement).findByRole('region', { name: 'Next step' }))
    await new Promise(done => setTimeout(done, 700))
    await userEvent.click(next.getByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(getState().workAttempts!.find(one => one.session === 'wo-wor-9')?.state).toBe('stopped'))
    await expect(getRoute().path).toBe(`${PATH}/wo-wor-9`)
  },
}

export const AnswerABuild: Story = {
  ...page(`${PATH}/wo-wor-13`, { setup: busyProject }),
  name: 'A build that asks is answered here',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(/^Which country’s public holidays count/)).toBeVisible()
    await userEvent.type(within(canvasElement).getByRole('textbox', { name: 'Your answer' }), 'The client’s country.{Enter}')
    await waitFor(() => expect(getState().workAttempts!.find(one => one.session === 'wo-wor-13')?.state).toBe('queued'))
    await expect(getRoute().path).toBe(`${PATH}/wo-wor-13`)
  },
}

export const LongQuestion: Story = {
  ...page(`${PATH}/asks`, { setup: busyProject }),
  name: 'A chat with a long title that waits for an answer',
  play: async ({ canvasElement }) => {
    const heading = await within(canvasElement).findByRole('heading', { name: LONG })
    await expect(heading.getBoundingClientRect().right).toBeLessThanOrEqual(within(canvasElement).getAllByRole('button', { name: 'New chat' })[0]!.getBoundingClientRect().left)
  },
}

export const NotFound: Story = {
  ...page(`${PATH}/gone`, { setup: smallProject }),
  name: 'A chat that is gone says so and offers a new one',
  play: async ({ canvasElement }) => {
    const empty = await within(canvasElement).findByText('Chat not found')
    await expect(empty).toBeVisible()
    await expect(within(empty.closest('.empty') as HTMLElement).queryByRole('button', { name: 'New chat' })).toBeNull()
  },
}

const workspace = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('region', { name: 'Workspace' }))

const builtProject = () => {
  smallProject()
  const { workOrders, workAttempts, workDeliveries } = data()
  const orders = workOrders.filter(one => ['WO-10', 'WO-8'].includes(one.key))
  const ids = orders.map(one => one.id)
  update({ workOrders: orders, workAttempts: workAttempts.filter(one => ids.includes(one.order)), workDeliveries: workDeliveries.filter(one => ids.includes(one.order)) })
}

export const BesideTheChat: Story = {
  ...page(PATH, { setup: builtProject }),
  name: 'Beside the chat is the build that waits for a review, its files, the pull requests and the requirements',
  play: async ({ canvasElement }) => {
    const work = await workspace(canvasElement)
    await expect(work.getByRole('heading', { name: 'Sign a client in with a link that lasts one day' })).toBeVisible()
    await expect(work.getByRole('link', { name: 'Review attempt 2' })).toHaveClass('primary')
    await userEvent.click(work.getByRole('tab', { name: 'Files' }))
    await expect(await work.findByRole('link', { name: /server\/auth\/emailLink\.ts/ })).toBeVisible()
    await userEvent.click(within(work.getByRole('region', { name: 'Other builds' })).getByRole('button', { name: /Skip invoices that are paid or void Delivered WO-8/ }))
    await waitFor(() => expect(work.getByRole('heading', { name: 'Skip invoices that are paid or void' })).toHaveFocus())
    await userEvent.click(work.getByRole('tab', { name: 'Pull requests' }))
    await expect(await work.findByRole('link', { name: /#121/ })).toHaveAttribute('target', '_blank')
    await userEvent.click(work.getByRole('tab', { name: 'Requirements' }))
    await userEvent.click(await work.findByRole('link', { name: /^Remind clients before an invoice is due/ }))
    await waitFor(() => expect(getRoute().path).toBe('/requirement/REQ-1'))
  },
}

const builtAgain = () => {
  builtProject()
  update(s => {
    const order = s.workOrders!.find(one => one.key === 'WO-10')!
    const last = s.workAttempts!.find(one => one.id === order.latestAttempt)!
    const again = { ...last, id: `${order.id}:${last.n + 1}`, n: last.n + 1, run: 'run-again', state: 'running' as const, evidence: null, summary: null, review: null, endedAt: null, startedAt: new Date(Date.parse(last.startedAt) + 3_600_000).toISOString() }
    return {
      workOrders: s.workOrders!.map(one => one.id === order.id ? { ...one, stage: 'running' as const, attempts: again.n, latestAttempt: again.id } : one),
      workAttempts: [...s.workAttempts!, again],
    }
  })
}

export const BuiltAgain: Story = {
  ...page(PATH, { setup: builtAgain }),
  name: 'While an order builds again, the workspace names the attempt that runs and keeps the last result one press away',
  play: async ({ canvasElement }) => {
    const work = await workspace(canvasElement)
    await userEvent.click(within(work.getByRole('region', { name: 'Other builds' })).queryByRole('button', { name: /WO-10/ }) ?? work.getByRole('tab', { name: 'Review' }))
    await expect(await work.findByRole('link', { name: 'WO-10, attempt 3' })).toBeVisible()
    await expect(work.getByText('Nothing of attempt 3 to review yet.')).toBeVisible()
    await expect(work.queryByRole('region', { name: 'Checks' })).toBeNull()
    await expect(work.getByRole('link', { name: 'Open review of attempt 2' })).toBeVisible()
  },
}

export const Workspace: Story = { ...page(PATH, { setup: builtProject }) }

export const WorkspaceDark: Story = { ...page(PATH, { setup: builtProject }), globals: { theme: 'dark' } }

export const OnePaneOnAPhone: Story = {
  ...inFrame('pages-factory-agents--workspace', 390, 'Agents at 390 px'),
  name: 'A phone shows the chat or the workspace, and New chat brings the chat back',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-agents--workspace', (found: Document) => found.querySelector('.ap-page textarea'))
    const main = within(doc.querySelector<HTMLElement>('main')!)
    await expect(doc.querySelector('.fac-work')).not.toBeVisible()
    await userEvent.click(main.getByRole('button', { name: 'Workspace' }))
    await waitFor(() => expect(doc.querySelector('.fac-work')).toBeVisible())
    await expect(doc.querySelector('.ap-page')).not.toBeVisible()
    await userEvent.click(main.getByRole('button', { name: 'Chat' }))
    await waitFor(() => expect(doc.querySelector('.ap-page')).toBeVisible())
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
  },
}

export const NewChatOpensLikeHome: Story = {
  ...page(PATH, { setup: builtProject }),
  name: 'A new chat has its box in the upper middle, and at the bottom after the first message',
  play: async ({ canvasElement }) => {
    const box = await within(canvasElement).findByRole('textbox', { name: /^Ask Legan/ })
    const pane = () => canvasElement.querySelector('.ap-page')!.getBoundingClientRect()
    const above = pane()
    await expect(box.getBoundingClientRect().top).toBeLessThan(above.top + above.height / 2)
    await expect(within(canvasElement).getByRole('group', { name: 'Suggestions' }).getBoundingClientRect().top).toBeGreaterThan(box.getBoundingClientRect().bottom)
    await userEvent.click(box)
    await userEvent.keyboard('Which requirements have no blueprint?{Enter}')
    await waitFor(() => expect(canvasElement.querySelector('.ap-page[data-chat] textarea')).toHaveFocus())
    await waitFor(() => expect(pane().bottom - canvasElement.querySelector('.ap-page textarea')!.getBoundingClientRect().bottom).toBeLessThan(80))
  },
}

export const Nothing: Story = {
  ...page(PATH, { setup: () => update(NO_RECORDS) }),
  name: 'Before the first chat there is only the box and a few ideas',
  play: async ({ canvasElement }) => {
    const chats = await list(canvasElement)
    await expect(chats.queryByRole('region')).toBeNull()
    await expect(within(canvasElement).getByRole('group', { name: 'Suggestions' })).toBeVisible()
    await expect(within(canvasElement).queryByRole('region', { name: 'Workspace' })).toBeNull()
  },
}

export const SendIsPale: Story = {
  ...page('/factory/invoices', { setup: smallProject }),
  name: 'Send is as pale on Agents as on Home until there is something to send',
  play: async ({ canvasElement }) => {
    const home = getComputedStyle(await within(canvasElement).findByRole('button', { name: 'Start chat' })).opacity
    navigate(PATH)
    const send = await within(canvasElement).findByRole('button', { name: 'Send' })
    await waitFor(() => expect(send).toBeDisabled())
    await expect(getComputedStyle(send).opacity).toBe(home)
    await expect(Number(home)).toBeLessThan(1)
    await userEvent.type(within(canvasElement).getByRole('textbox', { name: /Legan|Ask|Message/ }), 'What is late?')
    await waitFor(() => expect(getComputedStyle(within(canvasElement).getByRole('button', { name: 'Send' })).opacity).toBe('1'))
  },
}

const STANDS = 'Which invoices are late?'
const ASKED = 'Compare the three offers for the kitchen'
const newIssueChat = async () => {
  actions.newIssue!({ mode: 'chat' })
  const dialog = within(await screen.findByRole('dialog', { name: 'New issue' }))
  return { dialog, field: await dialog.findByRole('textbox', { name: 'Ask about your work…' }) }
}
export const ChatFromNewIssue: Story = {
  ...page(PATH, { setup: () => { smallProject(); update({ composerDrafts: { 'factory-chat:invoices': STANDS } }) } }),
  name: 'A chat written in New issue goes into the new chat below the text that stands there',
  play: async ({ canvasElement }) => {
    const box = await within(canvasElement).findByRole('textbox', { name: /^Ask Legan/ })
    await expect(box).toHaveValue(STANDS)
    const { dialog, field } = await newIssueChat()
    await userEvent.click(field)
    await userEvent.paste(ASKED)
    await userEvent.click(dialog.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New issue' })).toBeNull())
    await waitFor(() => expect(within(canvasElement).getByRole('textbox', { name: /^Ask Legan/ })).toHaveValue(`${STANDS}\n${ASKED}`))
    await expect(getState().agentSessions, 'nothing is sent yet').toEqual([])
    await waitFor(() => expect(within(canvasElement).getByRole('textbox', { name: /^Ask Legan/ })).toHaveFocus())
    await expect((await newIssueChat()).field).toHaveValue('')
  },
}
