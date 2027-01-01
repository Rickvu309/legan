import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { WorkSessionGroup, WorkSessionItem } from '../../design-system/index.ts'
import { getState, update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'
import { touchScreen } from '../../design-system/testing/pointer.tsx'
import type { Block } from '../../../../shared/index.ts'

const meta = {
  title: 'Pages/Touch screen',
  id: 'pages-touch-screen',
  tags: ['!autodocs'],
  parameters: pageParameters,
  decorators: [touchScreen],
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const seen = (button: HTMLElement) => waitFor(() => {
  const box = button.getBoundingClientRect()
  expect(box.width, button.getAttribute('aria-label') + ' has a place').toBeGreaterThan(0)
  const faint = [button, ...(function* () { for (let up = button.parentElement; up; up = up.parentElement) yield up })()].filter(el => getComputedStyle(el).opacity === '0')
  expect(faint, button.getAttribute('aria-label') + ' can be seen').toEqual([])
})

const milestones = () => getState().projects.find(p => p.id === 'q1-launch')!.milestones!

export const ProjectPage: Story = {
  ...page('/project/q1-launch'), name: 'Project page shows its Add and Remove buttons',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const region = await c.findByRole('region', { name: 'Milestones' })
    const list = within(region)
    for (const add of canvasElement.querySelectorAll<HTMLElement>('.ws-psec-head > button[aria-label^="Add"]')) await seen(add)
    const { name } = milestones()[0]!
    const remove = list.getByRole('button', { name: 'Remove ' + name })
    await seen(remove)
    remove.scrollIntoView({ block: 'center' })
    const box = remove.getBoundingClientRect()
    await expect(document.elementFromPoint(box.left - 3, box.top - 5)?.closest('button'), 'the button takes a tap just beside its cross').toBe(remove)
    await userEvent.click(remove)
    await waitFor(() => expect(milestones().map(m => m.name)).not.toContain(name))
    for (let up: HTMLElement | null = region; up; up = up.parentElement) up.scrollTop = 0
  },
}

const draft = () => update(s => ({ drafts: { ...s.drafts, 'q1-launch': { health: 'On track', by: null, author: 'me', lines: ['The brief is ready.'], links: [{ type: 'doc', id: 'q1-brief' }] } } }))

export const UpdateDraft: Story = {
  ...page('/project/q1-launch?tab=activity', { setup: draft }), name: 'Update draft shows the button that removes a link',
  play: async ({ canvasElement }) => {
    const composer = within(await within(canvasElement).findByRole('region', { name: 'New update' }))
    const remove = await composer.findByRole('button', { name: 'Remove Tax alert brief' })
    await seen(remove)
    await userEvent.click(remove)
    await waitFor(() => expect(composer.queryByRole('link', { name: 'Tax alert brief' })).toBeNull())
  },
}

export const NewProject: Story = {
  ...page('/projects'), name: 'New project shows the button that removes a milestone',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'New project' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New project' }))
    await userEvent.click(within(dialog.getByRole('region', { name: 'Milestones' })).getByRole('button', { name: 'Add' }))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Milestone name' }), 'First draft{Enter}')
    await seen(await dialog.findByRole('button', { name: 'Remove First draft' }))
  },
}

const table = () => update(s => ({ documents: s.documents.map(d => d.id !== 'q1-brief' ? d : { ...d, body: [{ id: 'sales', type: 'table', text: '', rows: [['District', 'Cups'], ['River', '410']] } as Block, ...(d.body ?? [])] }) }))

export const DocumentTable: Story = {
  ...page('/document/q1-brief', { setup: table }), name: 'Table in a document shows its buttons for rows, columns and removal',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    for (const name of ['Add row', 'Add column', 'Row and column', 'Remove table']) await seen(await c.findByRole('button', { name }))
    await expect(c.getByRole('button', { name: 'Row and column' })).toBeDisabled()
    const block = canvasElement.querySelector<HTMLElement>('[data-block="sales"]')!
    const buttons = [...block.querySelectorAll<HTMLElement>('.ed-table-tools button')]
    try {
      for (const width of ['', '350px', '200px']) {
        block.style.width = width
        for (const button of buttons) {
          const words = document.createRange()
          words.selectNodeContents(button)
          words.setEnd(button.firstChild!, button.firstChild!.textContent!.length)
          await expect(new Set([...words.getClientRects()].map(rect => Math.round(rect.top))).size, `${button.textContent} stands in one line`).toBe(1)
          await expect(button.getBoundingClientRect().bottom, `${button.textContent} leaves the text below free`).toBeLessThanOrEqual(block.nextElementSibling!.getBoundingClientRect().top)
        }
      }
    } finally {
      block.style.width = ''
    }
  },
}

const markDone = fn()
const newChat = fn()

export const WorkActions: Story = {
  name: 'Work shows its group and session actions before the first tap',
  render: () => (
    <WorkSessionGroup label="Tax alert" action={{ icon: 'compose', label: 'New chat', onClick: newChat }}>
      <WorkSessionItem title="Check recipients" subtitle="Ready to send" status="idle" pinned action={{ icon: 'check', label: 'Mark as done', onClick: markDone }} />
    </WorkSessionGroup>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const done = c.getByRole('button', { name: 'Mark as done' })
    const chat = c.getByRole('button', { name: 'New chat' })
    await seen(done)
    await seen(chat)
    await userEvent.click(done)
    await expect(markDone).toHaveBeenCalled()
    await userEvent.click(chat)
    await expect(newChat).toHaveBeenCalled()
  },
}

export const FieldText: Story = {
  ...page('/project/q1-launch'), name: 'Fields have text large enough that iOS does not zoom into them',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('region', { name: 'Milestones' })
    const fields = [...canvasElement.querySelectorAll<HTMLElement>('input, textarea, [contenteditable=true], [contenteditable=plaintext-only]')].filter(field => field.getClientRects().length)
    await expect(fields.length).toBeGreaterThan(1)
    for (const field of fields) await expect(parseFloat(getComputedStyle(field).fontSize), field.getAttribute('aria-label') ?? field.className).toBeGreaterThanOrEqual(16)
  },
}
