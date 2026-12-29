import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Block } from '../../../../../shared/index.ts'
import { getState, reset, update } from '../../../lib/store.ts'
import { pageParameters } from '../../StoryPage.tsx'
import { ChangedText } from './ChangedText.tsx'
import { Editor } from './Editor.tsx'

const links: Block[] = ['notes', 'missing', 'brief'].map(ref => ({ type: 'doc', id: ref, ref }))
const meta = {
  title: 'Pages/Document links',
  id: 'pages-document-links',
  tags: ['!autodocs'],
  parameters: pageParameters,
  beforeEach: () => {
    reset()
    update(s => ({ documents: [
      { ...s.documents[0]!, id: 'notes', title: 'Planning notes', owner: 'ln', visibility: 'Only you', access: [] },
      { ...s.documents[0]!, id: 'brief', title: 'Launch brief', owner: s.session.me },
    ] }))
  },
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const LinkedTitles: Story = {
  name: 'Document links in the editor and changes',
  render: () => <div style={{ padding: 40 }}>
    <Editor initial={links} onChange={fn()} />
    <ChangedText rows={links.map((after, i) => i ? { state: 'added', change: after.id, after } : { state: 'removed', change: after.id, before: after })} />
  </div>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const names = () => [...canvasElement.querySelectorAll('.ws-linkblock')].map(el => el.textContent.trim())
    const expected = ['A document you can’t open', 'A document you can’t open', 'Launch brief']
    await expect(names()).toEqual([...expected, ...expected])
    const blocks = [...canvasElement.querySelectorAll('.ws-linkblock')]
    await expect(blocks.map(el => !!el.querySelector('a'))).toEqual([false, false, true, false, false, true])
    for (const block of blocks.filter(el => !el.querySelector('a'))) await expect(getComputedStyle(block.querySelector('.ico')!).color).toBe(getComputedStyle(block.querySelector('.wx-gone')!).color)
    const { session } = getState()
    update(s => ({ session: { ...s.session, me: 'ln' } }))
    await waitFor(() => expect(canvas.getAllByText('Planning notes')).toHaveLength(2))
    update({ session })
    await waitFor(() => expect(names()).toEqual([...expected, ...expected]))
    update({ session: { ...session, alone: true } })
    await waitFor(() => expect(names()).toEqual(['Planning notes', ...expected.slice(1), 'Planning notes', ...expected.slice(1)]))
  },
}

export const LinkChoices: Story = {
  name: 'Insert a link to a document you can open',
  render: () => <Editor initial={[{ id: 'line', type: 'p', text: '' }]} onChange={fn()} />,
  play: async ({ canvasElement }) => {
    await userEvent.type(canvasElement.querySelector<HTMLElement>('[data-block="line"]')!, '/')
    await userEvent.click(await screen.findByRole('option', { name: 'Link a document' }))
    await screen.findByRole('menuitem', { name: 'Launch brief' })
    await expect(screen.queryByRole('menuitem', { name: 'Planning notes' })).toBeNull()
    await userEvent.keyboard('{Escape}')
  },
}
