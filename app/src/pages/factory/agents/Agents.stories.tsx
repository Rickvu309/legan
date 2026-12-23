import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession } from '../../../../../shared/index.ts'
import { getRoute } from '../../../lib/router.ts'
import { getState, update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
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
    workOrders: orders, workAttempts: workAttempts.filter(one => ids.includes(one.order)), agentRuns: agentRuns.filter(one => ids.includes(one.work!.order)),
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
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'New chat' }))
    await waitFor(() => expect(getRoute().path).toBe(PATH))
  },
}

export const Nothing: Story = {
  ...page(PATH, { setup: () => update(NO_RECORDS) }),
  name: 'Before the first chat there is only the box and a few ideas',
  play: async ({ canvasElement }) => {
    const chats = await list(canvasElement)
    await expect(chats.queryByRole('region')).toBeNull()
    await expect(within(canvasElement).getByRole('group', { name: 'Suggestions' })).toBeVisible()
  },
}
