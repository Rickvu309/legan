import { useEffect } from 'react'
import type { ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { newRun, patchRun } from './runs.ts'
import { page, pageParameters } from '../StoryPage.tsx'
import { Markdown } from './kit/Markdown.tsx'
import './assist.css'
import './session.css'
import type { ChatMessage } from '../../../../shared/index.ts'

type Fixture = Omit<ChatMessage, 'steps'> & { steps?: { id?: string; tool?: string; title: string; detail?: string; status?: string }[] }

export default {
  title: 'Pages/Work thread states',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

function chatWith(messages: Fixture[]) {
  const id = newRun({ prompt: messages[0]!.text })
  patchRun(id!, { messages: messages as ChatMessage[] })
  return '/workbench/' + id
}

const settle = async (check: () => unknown, timeout = 8000) => {
  try { await waitFor(() => { if (!check()) throw new Error('not yet') }, { timeout }) } catch { return false }
  return true
}

const ANSWER = 'ADV-1, **Draft the client tax alert**, is in review and due Jan 15.\n\n- [x] Draft the email\n- [ ] Legal review\n  - Pricing page copy\n\nNothing else blocks it.'

const answered = () => chatWith([
  { id: 'story-u1', role: 'user', text: 'Which issues are blocking the tax alert email?', at: new Date().toISOString(), time: '9:12 AM' },
  {
    id: 'story-a1', role: 'agent', worked: 754, text: ANSWER,
    cites: [{ kind: 'issue', id: 'ADV-1', label: 'ADV-1', to: '/issue/ADV-1' }],
    steps: Array.from({ length: 200 }, (_, i) => ({ id: 'step-' + i, tool: i % 2 ? 'Read' : 'Grep', title: `Read recipients-${i + 1}.csv`, detail: 'rows 1 to 248 of the client list, with every column the import keeps', status: i === 3 ? 'error' : 'done' })),
  },
])

const holdLongTimers = (win: Window) => {
  const real = win.setTimeout
  win.setTimeout = ((fn: TimerHandler, ms: number, ...rest: unknown[]) => (ms >= 1000 ? 0 : real(fn, ms, ...rest))) as Window['setTimeout']
}

const body = (canvasElement: HTMLElement) => within(canvasElement.ownerDocument.body)
const threadReady = (canvasElement: HTMLElement) => settle(() => canvasElement.ownerDocument.querySelectorAll('.as-sess-scroll .as-msg').length >= 2)

export const AnswerAtRest: Story = {
  ...page('/workbench', { setup: answered }),
  name: 'State: an answer at rest',
  play: async ({ canvasElement }) => { await threadReady(canvasElement) },
}

export const ToolsOpen: Story = {
  ...page('/workbench', { setup: answered }),
  name: 'State: 200 tool steps open, scrolled to the end',
  play: async ({ canvasElement }) => {
    await threadReady(canvasElement)
    const worked = body(canvasElement).queryByRole('button', { name: /Worked for/ })
    if (worked) await userEvent.click(worked)
    await settle(() => canvasElement.ownerDocument.querySelector('.as-tools'))
    canvasElement.ownerDocument.querySelector('.as-tools')?.lastElementChild?.scrollIntoView({ block: 'end' })
  },
}

export const WorkedForOpensSteps: Story = {
  ...page('/workbench', { setup: answered }),
  name: 'Worked for opens straight to its steps, failed first',
  play: async ({ canvasElement }) => {
    const c = body(canvasElement)
    const worked = await c.findByRole('button', { name: /^Worked for/ })
    await userEvent.click(worked)
    const fold = worked.closest<HTMLElement>('.as-worked')!
    const list = await waitFor(() => within(fold).getByRole('list', { name: 'Tool steps' }))
    await waitFor(() => expect(list).toBeVisible())
    await expect(fold.querySelectorAll('.as-fold-head')).toHaveLength(1)
    const [first, second] = within(list).getAllByRole('listitem')
    await expect(first).toHaveTextContent('Read recipients-4.csv')
    await expect(within(first!).getByText('Failed')).toBeVisible()
    await expect(second).not.toHaveTextContent('Failed')
    const name = first!.querySelector('.as-tool-name')!
    const detail = first!.querySelector('.as-tool-detail')!
    await expect(getComputedStyle(detail).fontFamily).toBe(getComputedStyle(name).fontFamily)
    await expect(getComputedStyle(detail).fontSize).toBe(getComputedStyle(name).fontSize)
  },
}

function OpenWorkedFor({ children }: { children: ReactNode }) {
  useEffect(() => {
    let stop = false
    const look = () => {
      if (stop) return
      const head = [...document.querySelectorAll<HTMLElement>('.as-worked > .as-fold-head[aria-expanded="false"]')].at(-1)
      if (head) head.click()
      else setTimeout(look, 50)
    }
    look()
    return () => { stop = true }
  }, [])
  return children
}

export const WorkedForOpenStill: Story = {
  ...page('/workbench', { setup: answered }),
  name: 'Worked for open, failed step first, still',
  decorators: [Story => <OpenWorkedFor><Story /></OpenWorkedFor>],
  play: async ({ canvasElement }) => {
    const list = await body(canvasElement).findByRole('list', { name: 'Tool steps' })
    await expect(list.scrollHeight).toBeGreaterThan(list.clientHeight)
    const box = list.getBoundingClientRect()
    const cut = [...list.children].map(row => row.getBoundingClientRect()).filter(r => r.top < box.bottom && r.bottom > box.bottom)
    await expect(cut).toEqual([])
  },
}

export const CopyPressed: Story = {
  ...page('/workbench', { setup: answered }),
  name: 'State: Copy message pressed, held',
  play: async ({ canvasElement }) => {
    await threadReady(canvasElement)
    holdLongTimers(canvasElement.ownerDocument.defaultView!)
    const copy = body(canvasElement).queryAllByRole('button', { name: 'Copy message' }).at(-1)
    if (copy) await userEvent.click(copy)
  },
}

export const DemoSendSettled: Story = {
  ...page('/workbench', { setup: answered }),
  name: 'State: a demo send after it settles',
  play: async ({ canvasElement }) => {
    await threadReady(canvasElement)
    const field = body(canvasElement).queryByRole('textbox', { name: 'Reply' })
    if (!field) return
    await userEvent.type(field, 'And the legal review?')
    await userEvent.keyboard('{Enter}')
    await settle(() => canvasElement.ownerDocument.querySelectorAll('.as-sess-scroll .as-msg.agent:not(.live)').length >= 2, 15000)
  },
}

const WORST = [
  '## Bản tóm tắt cho đợt ra mắt quý 1',
  '',
  'Steps, with **bold**, `inline code` and a relative [notes](notes/sources.md).',
  '',
  '- [x] Draft the email',
  '- [ ] Legal review',
  '  - Pricing page copy',
  '    1. Headline',
  '    2. Body',
  '- Send on Jan 15',
  '',
  '![Open rate chart](https://example.com/chart.png)',
  '',
  '```ts',
  'export const sendAt = new Date(2027, 0, 15)',
  '```',
  '',
  '| Name | Address | Status | Owner | Due | Notes |',
  '| --- | --- | --- | --- | --- | --- |',
  '| Nguyễn Thị Minh Khai | ' + 'a'.repeat(60) + '@example.com | In review | Legal | Jan 15 | Waiting on the new terms |',
  '',
  'https://example.com/' + 'x'.repeat(240),
].join('\n')

export const MarkdownStates: Story = {
  name: 'State: Markdown worst case',
  render: () => <div className="as-prose" style={{ width: '100%', maxWidth: 560, padding: 24, boxSizing: 'border-box' }}><Markdown text={WORST} breaks /></div>,
  parameters: { layout: 'padded' },
}
