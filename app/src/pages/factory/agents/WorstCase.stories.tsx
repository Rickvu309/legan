import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession, WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { getState, update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { data } from '../demo.ts'
import { smallProject } from '../home/storyRecords.ts'

const meta = { title: 'Pages/Factory agents, worst case', id: 'pages-factory-agents-worst-case', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const PATH = '/factory/invoices/agents'
const MANY = 200
const CHANGED = 60
const ARABIC_TITLE = 'إرسال تذكير واحد إلى كل عميل قبل ثلاثة أيام من تاريخ استحقاق الفاتورة، مع رابط يفتح الفاتورة دون تسجيل دخول جديد، وباللغة التي اختارها العميل في ملفه، ودون إرسال أي تذكير عن فاتورة مدفوعة أو ملغاة'

const chat = (n: number): AgentSession => {
  const id = `chat-${n}`, at = new Date(Date.UTC(2027, 0, 12, 3) - n * 3_600_000).toISOString()
  return {
    id, issue: null, document: null, project: 'invoices', title: `Question ${n} about late invoices`, agent: 'claude', creator: getState().session.me, createdAt: at, plan: null, sessionId: null,
    runs: [{ id: `${id}-run`, state: 'done', startedAt: at, agent: 'claude' }],
    activities: [{ id: `${id}-end`, runId: `${id}-run`, at, type: 'response', body: 'Three clients pay late.' }],
  }
}

type Change = { order?: Partial<WorkOrder>; attempt?: (attempt: WorkAttempt) => WorkAttempt }

const show = (changes: Record<string, Change>) => () => {
  smallProject()
  const { workOrders, workAttempts, workDeliveries, agentRuns } = data()
  const orders = workOrders.filter(one => Object.hasOwn(changes, one.key))
  const change = new Map(orders.map(one => [one.id, changes[one.key]!]))
  update({
    workOrders: orders.map(one => ({ ...one, ...change.get(one.id)!.order })),
    workAttempts: workAttempts.flatMap(one => change.has(one.order) ? [change.get(one.order)!.attempt?.(one) ?? one] : []),
    workDeliveries: workDeliveries.filter(one => change.has(one.order)), agentRuns: agentRuns.filter(one => change.has(one.work!.order!)),
  })
}

const manyPulls = () => {
  smallProject()
  const { workOrders, workDeliveries } = data()
  const order = workOrders.find(one => one.key === 'WO-8')!
  const delivery = workDeliveries.find(one => one.order === order.id)!
  const numbers = Array.from({ length: MANY }, (_, i) => i + 1)
  update({
    workOrders: numbers.map(n => ({ ...order, id: `many-${n}`, key: `WO-${1000 + n}`, title: `${order.title}, part ${n}`, attempts: 0, latestAttempt: null, acceptedAttempt: null, latestDelivery: `many-${n}-delivery` })),
    workDeliveries: numbers.map(n => ({ ...delivery, id: `many-${n}-delivery`, order: `many-${n}`, pullRequest: { ...delivery.pullRequest!, number: 1000 + n } })),
  })
}

const manyFiles = () => {
  smallProject()
  const { workOrders, workAttempts, agentRuns } = data()
  const order = workOrders.find(one => one.key === 'WO-10')!
  const files = Array.from({ length: CHANGED }, (_, i) => ({ path: `server/invoices/part-${i + 1}.ts`, change: 'modified' as const, added: 1, removed: 1 }))
  update({
    workOrders: [order], agentRuns: agentRuns.filter(one => one.work!.order === order.id),
    workAttempts: workAttempts.flatMap(one => one.order === order.id ? [{ ...one, evidence: one.evidence && { ...one.evidence, files } }] : []),
  })
}

const workspace = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('region', { name: 'Workspace' }))

function boxOf(el: Element, start?: number, end?: number): DOMRect {
  const range = el.ownerDocument.createRange()
  range.selectNodeContents(el)
  if (start !== undefined) range.setStart(el.firstChild!, start)
  if (end !== undefined) range.setEnd(el.firstChild!, end)
  return range.getBoundingClientRect()
}

export const TwoHundredChats: Story = {
  ...page(PATH, { setup: () => { smallProject(); update({ agentSessions: Array.from({ length: MANY }, (_, i) => chat(i)) }) } }),
  name: 'Every one of 200 chats can be reached from the list',
  play: async ({ canvasElement }) => {
    const recent = within(await within(canvasElement).findByRole('region', { name: 'Recent' }))
    if (recent.getAllByRole('link').length < MANY) await userEvent.click(recent.getByRole('button', { name: `Show all ${MANY}` }))
    await waitFor(() => expect(recent.getAllByRole('link')).toHaveLength(MANY))
  },
}

export const TwoHundredPullRequests: Story = {
  ...page(`${PATH}?show=pulls`, { setup: manyPulls }),
  name: '200 pull requests start as a short list, like the other lists beside them',
  play: async ({ canvasElement }) => {
    const work = await workspace(canvasElement)
    await expect((await work.findAllByRole('link')).length).toBeLessThan(MANY)
    await userEvent.click(work.getByRole('button', { name: `Show all ${MANY}` }))
    await waitFor(() => expect(work.getAllByRole('link')).toHaveLength(MANY))
  },
}

export const TheOpenChatIsInTheList: Story = {
  ...page(`${PATH}/chat-150`, { setup: () => { smallProject(); update({ agentSessions: Array.from({ length: MANY }, (_, i) => chat(i)) }) } }),
  name: 'The chat that is open is in the short list, however old it is',
  play: async ({ canvasElement }) => {
    const recent = within(await within(canvasElement).findByRole('region', { name: 'Recent' }))
    await expect(recent.getByRole('link', { name: /^Question 150 / })).toHaveAttribute('aria-current', 'page')
    await expect(recent.getAllByRole('link').length).toBeLessThan(MANY)
  },
}

export const ManyChangedFiles: Story = {
  ...page(`${PATH}?show=files`, { setup: manyFiles }),
  name: 'Sixty changed files start as a short list, and the button that shows all keeps the focus',
  play: async ({ canvasElement }) => {
    const files = within(await (await workspace(canvasElement)).findByRole('region', { name: 'Changed files' }))
    await expect(files.getAllByRole('link').length).toBeLessThan(CHANGED)
    const more = files.getByRole('button', { name: `Show all ${CHANGED}` })
    more.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(files.getAllByRole('link')).toHaveLength(CHANGED))
    await expect(files.getByRole('button', { name: 'Show fewer' })).toHaveFocus()
  },
}

export const RightToLeftTitle: Story = {
  ...page(PATH, { setup: show({ 'WO-10': {}, 'WO-8': { order: { title: ARABIC_TITLE } } }) }),
  name: 'A right-to-left title that is cut still shows its first word',
  play: async ({ canvasElement }) => {
    const title = await (await workspace(canvasElement)).findByText(ARABIC_TITLE)
    await expect(title.scrollWidth, 'the title is too long for its row').toBeGreaterThan(title.clientWidth)
    const first = boxOf(title, 0, ARABIC_TITLE.indexOf(' ')), row = title.getBoundingClientRect()
    await expect(first.left).toBeGreaterThanOrEqual(row.left - 1)
    await expect(first.right).toBeLessThanOrEqual(row.right + 1)
  },
}
