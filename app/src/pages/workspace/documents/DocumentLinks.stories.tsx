import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Block } from '../../../../../shared/index.ts'
import { getState, reset, update } from '../../../lib/store.ts'
import { frameReady, inFrame, pageParameters } from '../../StoryPage.tsx'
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

const withLink = () => <Editor initial={[{ id: 'line', type: 'p', text: 'Xem bảng giá trước khi đặt hàng.', html: 'Xem <a href="https://example.com/bang-gia">bảng giá</a> trước khi đặt hàng.' }]} onChange={fn()} />
const tap = (target: Element, offset: number) => userEvent.pointer([{ keys: '[TouchA>]', target, offset }, { keys: '[/TouchA]', target, offset }])
const openLink = () => screen.queryByRole('button', { name: 'Open link' })

export const LinkByTouch: Story = {
  name: 'A finger on a link places the cursor and offers Open link',
  render: withLink,
  play: async ({ canvasElement }) => {
    const real = window.open
    const opened = fn(() => null)
    window.open = opened
    try {
      const link = await within(canvasElement).findByRole('link', { name: 'bảng giá' })
      await tap(link, 4)
      const button = await screen.findByRole('button', { name: 'Open link' })
      await expect(opened, 'the tap alone opens nothing').not.toHaveBeenCalled()
      await expect(link.contains(getSelection()!.anchorNode), 'the cursor is in the link').toBe(true)
      await userEvent.click(button)
      await expect(opened).toHaveBeenCalledWith('https://example.com/bang-gia', '_blank', 'noopener,noreferrer')
      await waitFor(() => expect(openLink()).toBeNull())
    } finally {
      window.open = real
    }
  },
}

export const LinkTypedInByTouch: Story = {
  name: 'After a tap on a link its words can be changed, and Open link goes when the cursor leaves',
  render: withLink,
  play: async ({ canvasElement }) => {
    const link = await within(canvasElement).findByRole('link', { name: 'bảng giá' })
    await tap(link, 4)
    await screen.findByRole('button', { name: 'Open link' })
    await userEvent.keyboard(' mới')
    const changed = await within(canvasElement).findByRole('link', { name: 'bảng mới giá' })
    await expect(changed.getAttribute('href')).toBe('https://example.com/bang-gia')
    await tap(changed, 4)
    await screen.findByRole('button', { name: 'Open link' })
    const field = canvasElement.querySelector('[data-block="line"]')!
    getSelection()!.collapse(field.lastChild, field.lastChild!.textContent!.length)
    await waitFor(() => expect(openLink(), 'the cursor has left the link').toBeNull())
  },
}

export const DangerousLinkByTouch: Story = {
  name: 'A link with a dangerous address offers no Open link',
  render: withLink,
  play: async ({ canvasElement }) => {
    const link = await within(canvasElement).findByRole('link', { name: 'bảng giá' })
    link.setAttribute('href', 'javascript:void 0')
    await tap(link, 4)
    await new Promise(resolve => { setTimeout(resolve, 100) })
    await expect(openLink()).toBeNull()
    link.setAttribute('href', 'https://example.com/bang-gia')
    await tap(link, 4)
    await screen.findByRole('button', { name: 'Open link' })
  },
}

export const LinkInTable: Story = {
  name: 'A link inside a table',
  render: () => <Editor initial={[{ id: 'shops', type: 'table', rows: [['Cửa hàng', 'Tăng trưởng', 'Nguồn'], ['Sao Mai', '18%', 'Xem nguồn'], ['Bến Lức', '12%', '']], cellHtml: [[null, null, null], [null, null, '<a href="https://example.com/sao-mai">Xem nguồn</a>'], [null, null, null]] }]} onChange={fn()} />,
}

export const LinkInTableByTouchAt390: Story = {
  ...inFrame('pages-document-links--link-in-table', 390, 'A table with a link at 390px'),
  name: 'At 390px a finger on a link inside a table offers Open link, and the table stays as it is',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-document-links--link-in-table', (found: Document) => !!found.querySelector('.ed-table a[href]'))
    const user = userEvent.setup({ document: doc })
    const table = () => [...doc.querySelectorAll('.ed-table tr')].map(row => [...row.querySelectorAll('.ed-cell')].map(cell => [cell.innerHTML, Math.round(cell.getBoundingClientRect().width)]))
    const before = table()
    const opened = fn(() => null)
    win.open = opened
    const link = doc.querySelector<HTMLAnchorElement>('.ed-table a[href]')!
    await user.pointer([{ keys: '[TouchA>]', target: link, offset: 4 }, { keys: '[/TouchA]', target: link, offset: 4 }])
    const button = await within(doc.body).findByRole('button', { name: 'Open link' })
    const { left, right, top } = button.getBoundingClientRect()
    await expect(left >= 0 && right <= 390 && top >= 0, 'the button is on the screen').toBe(true)
    await expect(opened, 'the tap alone opens nothing').not.toHaveBeenCalled()
    await expect(link.contains(doc.getSelection()!.anchorNode), 'the cursor is in the link').toBe(true)
    await expect(doc.querySelector('[role=menu]'), 'no menu of the cell').toBeNull()
    await expect(table()).toEqual(before)
    await user.click(button)
    await expect(opened).toHaveBeenCalledWith('https://example.com/sao-mai', '_blank', 'noopener,noreferrer')
    await waitFor(() => expect(within(doc.body).queryByRole('button', { name: 'Open link' })).toBeNull())
    await expect(table()).toEqual(before)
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
