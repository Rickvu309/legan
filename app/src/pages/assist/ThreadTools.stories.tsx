import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { newRun, patchRun } from './runs.ts'
import { page, pageParameters } from '../StoryPage.jsx'
import type { ChatMessage } from '../../../../shared/index.ts'

type Fixture = Omit<ChatMessage, 'steps'> & { steps?: { id?: string; tool?: string; title: string; detail?: string; status?: string }[] }

export default {
  title: 'Pages/Work thread tools',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

function chatWith(messages: Fixture[]) {
  const id = newRun({ prompt: messages[0]!.text })
  patchRun(id!, { messages: messages as ChatMessage[] })
  return '/workbench/' + id
}

const manySteps = () => chatWith([
  { id: 'story-u1', role: 'user', text: 'Check every recipient row', at: new Date().toISOString() },
  {
    id: 'story-a1', role: 'agent', worked: 754, text: 'All 248 rows have an address.',
    steps: Array.from({ length: 200 }, (_, i) => ({ id: 'step-' + i, tool: i % 2 ? 'Read' : 'Grep', title: `Read recipients-${i + 1}.csv`, detail: 'rows 1 to 248 of the launch list, with every column the import keeps' })),
  },
])

export const ManyToolSteps: Story = {
  ...page('/workbench', { setup: manySteps }),
  name: 'Thread: 200 tool steps',
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(await body.findByRole('button', { name: /Worked for/ }))
    const list = await waitFor(() => {
      const el = canvasElement.ownerDocument.querySelector<HTMLElement>('.as-tools')
      expect(el).not.toBeNull()
      return el!
    })
    expect(list).toHaveClass('scroll-fade')
    expect(getComputedStyle(list).overscrollBehaviorY).toBe('contain')
    expect(list.querySelector('.as-tool')).toHaveAttribute('title', 'Read recipients-1.csv  rows 1 to 248 of the launch list, with every column the import keeps')
    expect(list.querySelectorAll('.as-tool:not(.more)')).toHaveLength(50)
    const more = within(list).getByRole('button', { name: 'Show 150 more' })
    const range = canvasElement.ownerDocument.createRange()
    range.selectNodeContents(more)
    const row = list.querySelectorAll('.as-tool:not(.more) .as-tool-name')[49]!
    expect(Math.abs(range.getBoundingClientRect().left - row.getBoundingClientRect().left)).toBeLessThan(0.5)
    more.focus()
    await userEvent.keyboard('{Enter}')
    expect(list.querySelectorAll('.as-tool:not(.more)')).toHaveLength(200)
    expect(canvasElement.ownerDocument.activeElement).toBe(list)
  },
}

const answered = () => chatWith([
  { id: 'story-u1', role: 'user', text: 'When does legal sign off?', at: new Date().toISOString() },
  { id: 'story-a1', role: 'agent', worked: 16, text: 'Legal signs off on Thursday.', steps: [{ title: 'Searched your work' }] },
])

export const CopyConfirmsInPlace: Story = {
  ...page('/workbench', { setup: answered }),
  name: 'Thread: Copy message confirms in place',
  play: async ({ canvasElement }) => {
    const doc = canvasElement.ownerDocument
    await waitFor(() => expect(doc.querySelectorAll('.as-sess-scroll .as-msg').length).toBe(2))
    const copy = within(doc.body).getAllByRole('button', { name: 'Copy message' }).at(-1)!
    await userEvent.click(copy)
    await waitFor(() => expect(copy).not.toHaveAccessibleName('Copy message'))
    expect(doc.querySelector('.toast')).toBeNull()
  },
}
