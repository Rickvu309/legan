import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, fn, screen, spyOn, userEvent, waitFor, within } from 'storybook/test'
import type { Block, PictureBlock } from '../../../../../shared/index.ts'
import { OverlayHost } from '../../../design-system/index.ts'
import { reset } from '../../../lib/store.ts'
import { pageParameters } from '../../StoryPage.tsx'
import { ChangedText } from './ChangedText.tsx'
import { diffBlocks } from './docDiff.ts'
import { Editor } from './Editor.tsx'
import { Blocks } from './HistoryParts.tsx'
import { PictureFigure, type PictureHandlers } from './PictureBlock.tsx'
import type { PictureUpload } from './pictureUploads.ts'

const saved = fn<(blocks: Block[]) => void>()
const acted = { words: fn(), remove: fn(), leave: fn(), again: fn(), back: fn() } satisfies PictureHandlers

const meta = {
  title: 'Pages/Document picture',
  id: 'pages-document-picture',
  tags: ['!autodocs'],
  component: Editor,
  parameters: pageParameters,
  args: { initial: [], onChange: saved },
  render: args => <div style={{ width: 'min(640px, 90vw)', padding: 40 }}><Editor {...args} /></div>,
  beforeEach: () => {
    reset()
    saved.mockClear()
    for (const one of Object.values(acted)) one.mockClear()
  },
} satisfies Meta<typeof Editor>

export default meta

type Story = StoryObj<typeof meta>

function drawn(width: number, height: number): string {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const pen = canvas.getContext('2d')!
  pen.fillStyle = '#dfe6ee'
  pen.fillRect(0, 0, width, height)
  pen.fillStyle = '#5b7a99'
  for (let y = 24; y < height - 40; y += 64) pen.fillRect(24, y, (width - 48) * (y % 192 ? 0.6 : 0.9), 28)
  return canvas.toDataURL('image/png')
}

const p = (id: string, text: string): Block => ({ id, type: 'p', text })
const picture = (width: number, height: number, alt: string, id = 'pic'): PictureBlock => ({ id, type: 'picture', file: drawn(width, height), alt, width, height })
const fileOf = (name: string, src = drawn(320, 200)): File => new File([Uint8Array.from(atob(src.split(',')[1]!), char => char.charCodeAt(0))], name, { type: 'image/png' })
const latest = (): Block[] => saved.mock.lastCall![0]
const types = () => latest().map(block => block.type)

export const Described: Story = {
  name: 'Document picture, with what it shows',
  render: args => <div style={{ width: 'min(640px, 90vw)', padding: 40 }}><Editor {...args} initial={[p('a', 'The list as it is today.'), picture(960, 540, 'The invoice list with three overdue rows'), p('b', 'The second row is the problem.')]} /></div>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const words = canvas.getByRole('textbox', { name: 'Say what this shows' })
    await expect(words).toHaveValue('The invoice list with three overdue rows')
    await userEvent.type(words, ' in red')
    await expect(latest()[1]).toMatchObject({ type: 'picture', alt: 'The invoice list with three overdue rows in red' })
    for (const key of ['Enter', 'ArrowUp', 'ArrowDown']) await fireEvent.keyDown(words, { key, isComposing: true })
    await expect(document.activeElement).toBe(words)
    await userEvent.keyboard('{Enter}')
    await expect(document.activeElement).toBe(canvasElement.querySelector('[data-block="b"]'))
  },
}

export const NoDescription: Story = {
  name: 'Document picture, no description yet',
  render: args => <div style={{ width: 'min(640px, 90vw)', padding: 40 }}><Editor {...args} initial={[p('a', 'The list as it is today.'), picture(960, 540, ''), p('b', 'The second row is the problem.')]} /></div>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByPlaceholderText('Say what this shows')).toHaveValue('')
    await expect(canvas.getByRole('button', { name: 'Open picture' })).toBeVisible()
  },
}

export const VeryTall: Story = {
  name: 'Document picture, a very tall one fits the page and opens at full width',
  render: args => <div style={{ width: 'min(640px, 90vw)', padding: 40 }}><Editor {...args} initial={[picture(600, 4800, 'The whole settings page'), p('b', 'Below the picture.')]} /></div>,
  play: async ({ canvasElement }) => {
    const open = within(canvasElement).getByRole('button', { name: 'Open picture: The whole settings page' })
    await waitFor(() => expect(open.getBoundingClientRect().height).toBeGreaterThan(300))
    await expect(open.getBoundingClientRect().height).toBeLessThanOrEqual(641)
  },
}

const noUpload: PictureUpload = { state: 'uploading', progress: 42, preview: null, error: '', again: false }
const waiting: PictureBlock = { id: 'pic', type: 'picture', file: '', alt: '', width: 640, height: 360 }
const figure = (upload: PictureUpload) => <div className="ws-editor" style={{ width: 'min(640px, 90vw)', padding: 40 }}><PictureFigure picture={waiting} upload={upload} on={acted} changed={false} changedWords="" /></div>

export const Uploading: Story = {
  name: 'Document picture, uploading keeps its place',
  render: () => figure(noUpload),
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('status')).toHaveTextContent('Adding the picture…')
  },
}

let finish = () => {}
function Added({ width, height, column }: { width: number; height: number; column: number }) {
  const [done, setDone] = useState(false)
  const [src] = useState(() => drawn(width, height))
  finish = () => setDone(true)
  return (
    <div className="ws-editor" style={{ width: column }}>
      <PictureFigure picture={{ ...waiting, file: done ? src : '', width, height }} upload={{ ...noUpload, preview: src, state: done ? 'done' : 'uploading' }} on={acted} changed={false} changedWords="" />
      <p>The text below.</p>
    </div>
  )
}

const addedIn = (width: number, height: number, column: number): Story => ({
  render: () => <Added width={width} height={height} column={column} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const below = canvas.getByText('The text below.'), figure = canvasElement.querySelector('.ed-picture')!
    const status = canvas.getByRole('status')
    await expect(status).toHaveTextContent('Adding the picture…')
    await expect(status.getBoundingClientRect().right).toBeLessThanOrEqual(figure.getBoundingClientRect().right + 0.5)
    const { top } = below.getBoundingClientRect()
    finish()
    await expect(await canvas.findByRole('button', { name: 'Open picture' })).toBeVisible()
    await expect(canvas.queryByRole('status')).toBeNull()
    await expect(Math.abs(below.getBoundingClientRect().top - top), 'the text below stays where it was').toBeLessThan(0.5)
  },
})

export const UploadEnds: Story = { ...addedIn(640, 360, 560), name: 'Document picture, the text below stays in place when the upload ends' }
export const SmallUploadEnds: Story = { ...addedIn(24, 24, 280), name: 'Document picture, a very small one in a narrow column leaves the text below in place' }

export const FailedToUpload: Story = {
  name: 'Document picture, the upload failed',
  render: () => figure({ ...noUpload, state: 'failed', error: 'This picture wasn’t added. Check your connection, then try again.', again: true }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('alert')).toHaveTextContent('This picture wasn’t added.')
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await expect(acted.again).toHaveBeenCalledWith('pic')
    await userEvent.click(canvas.getByRole('button', { name: 'Remove' }))
    await expect(acted.remove).toHaveBeenCalledWith('pic')
  },
}

export const Missing: Story = {
  name: 'Document picture, its file is gone',
  args: { readOnly: true, initial: [p('a', 'The list as it is today.'), { id: 'pic', type: 'picture', file: 'file_gone', alt: 'The invoice list', width: 960, height: 540 }] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText(/This picture can’t be shown/)).toBeVisible()
    await expect(canvas.getByText('The invoice list')).toBeVisible()
  },
}

export const AddedByKeyboard: Story = {
  name: 'Document picture, added from the / menu, then removed, undone and copied by keyboard',
  args: { initial: [p('a', '')] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const line = canvasElement.querySelector<HTMLElement>('[data-block="a"]')!
    line.focus()
    await userEvent.keyboard('/picture{Enter}')
    await expect(line).toHaveTextContent('')
    await userEvent.upload(canvas.getByLabelText('Pictures'), fileOf('list.png'))
    const open = await canvas.findByRole('button', { name: 'Open picture' })
    await waitFor(() => expect(types()).toEqual(['picture', 'p']))
    await expect(latest()[0]).toMatchObject({ width: 320, height: 200, alt: '' })
    const { id: _, ...first } = latest()[0]!

    open.focus()
    await userEvent.keyboard('{Delete}')
    await expect(types()).toEqual(['p'])
    await expect(document.activeElement).toBe(line)
    await userEvent.keyboard('{Control>}z{/Control}')
    await waitFor(() => expect(types()).toEqual(['picture', 'p']))

    const clipboard = new DataTransfer()
    const again = await canvas.findByRole('button', { name: 'Open picture' })
    again.focus()
    getSelection()?.removeAllRanges()
    await fireEvent(again, new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: clipboard }))
    await fireEvent(line, new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clipboard }))
    await waitFor(() => expect(types()).toEqual(['picture', 'picture', 'p']))
    await expect(latest()[1]).toMatchObject(first)
  },
}

export const NotInDescriptions: Story = {
  name: 'Document picture, not offered where the text takes no pictures',
  args: { initial: [p('a', '')], takesPictures: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const line = canvasElement.querySelector<HTMLElement>('[data-block="a"]')!
    await expect(canvas.queryByLabelText('Pictures')).toBeNull()
    line.focus()
    await userEvent.keyboard('/')
    await expect(await canvas.findByRole('option', { name: /Table/ })).toBeVisible()
    await expect(canvas.queryByRole('option', { name: /Picture/ })).toBeNull()
    await userEvent.keyboard('picture')
    await waitFor(() => expect(canvas.queryByRole('option')).toBeNull())
    await userEvent.keyboard('{Escape}{Backspace>8/}')
    await expect(line).toHaveTextContent('')
    const files = new DataTransfer()
    files.items.add(fileOf('list.png'))
    await fireEvent(line, new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: files }))
    await fireEvent(line, new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: files }))
    await expect(canvasElement.querySelector('input[type="file"], .ed-picture')).toBeNull()
    const pasted = new DataTransfer()
    pasted.setData('text/html', `<p>Before</p><img src="${drawn(20, 20)}" alt="A chart"><p>After</p>`)
    pasted.setData('text/plain', 'Before\nAfter')
    await fireEvent(line, new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: pasted }))
    await waitFor(() => expect(types()).toEqual(['p', 'p']))
    await expect(canvasElement.querySelector('.ed-picture')).toBeNull()
  },
}

export const PastedAndDropped: Story = {
  name: 'Document picture, pasted and dropped files land where they were put',
  args: { initial: [p('a', 'First'), p('b', 'Second')] },
  play: async ({ canvasElement }) => {
    const at = (id: string) => canvasElement.querySelector<HTMLElement>(`[data-block="${id}"]`)!
    const pasted = new DataTransfer()
    pasted.items.add(fileOf('pasted.png'))
    at('a').focus()
    await fireEvent(at('a'), new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: pasted }))
    await waitFor(() => expect(types()).toEqual(['p', 'picture', 'p']))
    const dropped = new DataTransfer()
    dropped.items.add(fileOf('dropped.png', drawn(100, 100)))
    const { bottom, left } = at('b').getBoundingClientRect()
    await fireEvent(at('b'), new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dropped, clientX: left + 4, clientY: bottom - 2 }))
    await waitFor(() => expect(types()).toEqual(['p', 'picture', 'p', 'picture', 'p']))
    await expect(latest()[3]).toMatchObject({ width: 100, height: 100 })
  },
}

export const Compared: Story = {
  name: 'Document picture, two revisions side by side',
  render: () => {
    const before = picture(640, 360, 'The old list', 'one'), added = picture(640, 240, '', 'two')
    return (
      <div style={{ width: 'min(640px, 90vw)', padding: 40 }}>
        <ChangedText rows={[
          { state: 'changed', change: 'c1', before, after: { ...before, alt: 'The new list' } },
          { state: 'added', change: 'c2', after: added },
        ]} />
      </div>
    )
  },
  play: async ({ canvasElement }) => {
    await expect([...canvasElement.querySelectorAll('ins, del')].map(el => el.textContent)).toEqual(['old', 'new', 'Picture added'])
  },
}

const everywhere = (block: PictureBlock, upload: PictureUpload) => [640, 390].map(width => (
  <div key={width} data-column={width} style={{ boxSizing: 'border-box', width, paddingInline: width === 390 ? 16 : 0 }}>
    <Editor initial={[block]} />
    <Editor initial={[block]} readOnly />
    <ChangedText rows={[{ state: 'added', change: 'c1', after: block }, { state: 'removed', change: 'c2', before: block }]} />
    <Blocks entries={[...diffBlocks([], [block]), ...diffBlocks([block], [])]} highlight numbers={[undefined, undefined]} at={-1} />
    <div className="ws-editor"><PictureFigure picture={{ ...waiting, width: block.width, height: block.height }} upload={upload} on={acted} changed={false} changedWords="" /></div>
  </div>
))

export const FitsItsColumn: Story = {
  name: 'Document picture, one wider than its column stays inside and keeps its shape everywhere',
  render: () => <div>{everywhere(picture(960, 540, 'The invoice list'), noUpload)}</div>,
  play: async ({ canvasElement }) => {
    const images = [...canvasElement.querySelectorAll<HTMLImageElement>('.ed-picture-frame > img')]
    await expect(images).toHaveLength(12)
    await waitFor(() => expect(images.every(image => image.complete && image.naturalWidth === 960)).toBe(true))
    for (const column of canvasElement.querySelectorAll<HTMLElement>('[data-column]')) {
      const { paddingLeft, paddingRight } = getComputedStyle(column)
      const outer = column.getBoundingClientRect()
      const [left, right] = [outer.left + parseFloat(paddingLeft), outer.right - parseFloat(paddingRight)]
      const frames = [...column.querySelectorAll('.ed-picture-frame')].map(frame => frame.getBoundingClientRect())
      await expect(frames).toHaveLength(7)
      for (const frame of frames) {
        await expect(frame.left).toBeGreaterThanOrEqual(left - 0.5)
        await expect(frame.right).toBeLessThanOrEqual(right + 0.5)
        await expect(frame.width).toBeGreaterThan((right - left) * 0.85)
        await expect(Math.abs(frame.width / frame.height - 960 / 540)).toBeLessThan(0.02)
      }
      await expect(Math.abs(frames[0]!.height - frames.at(-1)!.height)).toBeLessThan(0.5)
    }
  },
}

export const NotesHoldTogether: Story = {
  name: 'Document picture, the warning icon stands beside its words, also when they wrap',
  render: () => <div>{everywhere({ id: 'pic', type: 'picture', file: 'file_gone', alt: '', width: 960, height: 540 }, { ...noUpload, state: 'failed', error: 'This picture wasn’t added. Check your connection, then try again.', again: true })}</div>,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelectorAll('.ed-picture-note')).toHaveLength(14))
    const looks = [...canvasElement.querySelectorAll('.ed-picture-note')].map(note => [getComputedStyle(note.querySelector('.ed-picture-said')!).color, getComputedStyle(note).textDecorationLine].join())
    await expect(new Set(looks).size).toBe(1)
    await expect(looks[0]).toMatch(/,none$/)
    const check = async () => {
      for (const note of canvasElement.querySelectorAll<HTMLElement>('.ed-picture-note')) {
        const icon = note.querySelector('.ico')!
        const [mark, drawing, words] = [icon, icon.querySelector('svg')!, icon.nextElementSibling!].map(el => el.getBoundingClientRect())
        await expect(Math.abs(mark!.width - drawing!.width)).toBeLessThan(0.5)
        await expect(Math.abs(words!.left - mark!.right - parseFloat(getComputedStyle(note).columnGap))).toBeLessThan(0.5)
        const middle = (mark!.top + mark!.bottom) / 2
        await expect(middle > words!.top && middle < words!.bottom).toBe(true)
      }
    }
    await check()
    const narrow = canvasElement.querySelector<HTMLElement>('[data-column="390"]')!
    const missing = narrow.querySelector('.ed-picture-said')!
    const oneLine = canvasElement.querySelector('[data-column="640"] .ed-picture-said')!.getBoundingClientRect().height
    narrow.style.width = '270px'
    await expect(missing.getBoundingClientRect().height).toBeGreaterThan(oneLine)
    const failed = narrow.querySelector('.ed-picture-note[role="alert"]')!
    const { bottom } = failed.querySelector('.ed-picture-said')!.getBoundingClientRect()
    const buttons = [...failed.querySelectorAll('button')]
    await expect(buttons).toHaveLength(2)
    for (const button of buttons) await expect(button.getBoundingClientRect().top).toBeGreaterThanOrEqual(bottom)
    await check()
    narrow.style.width = '390px'
  },
}

export const LeavingBeforeItIsKept: Story = {
  name: 'Document picture, closing the page asks first while one is not kept yet',
  args: { initial: [p('a', 'Sơ đồ phòng họp')] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const asks = () => {
      const close = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(close)
      return close.defaultPrevented
    }
    await expect(asks(), 'nothing waits yet').toBe(false)
    const upload = spyOn(URL, 'createObjectURL').mockImplementationOnce(() => { throw new Error('No connection') })
    try {
      await userEvent.upload(canvas.getByLabelText('Pictures'), fileOf('room.png'))
      await expect(await canvas.findByRole('alert')).toHaveTextContent('Check your connection, then try again.')
      await expect(asks(), 'the browser asks before the picture is lost').toBe(true)
    } finally {
      upload.mockRestore()
    }
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(canvas.queryByRole('alert')).toBeNull())
    await waitFor(() => expect(asks(), 'the picture is kept').toBe(false))
  },
}

export const PastedFromOutside: Story = {
  name: 'Document picture, one inside text pasted from another program is named as left out',
  args: { initial: [p('a', '')] },
  render: args => <OverlayHost><div style={{ width: 'min(640px, 90vw)', padding: 40 }}><Editor {...args} /></div></OverlayHost>,
  play: async ({ canvasElement }) => {
    const line = canvasElement.querySelector<HTMLElement>('[data-block="a"]')!
    const paste = async (html: string, text: string) => {
      const pasted = new DataTransfer()
      pasted.setData('text/html', html)
      pasted.setData('text/plain', text)
      await fireEvent(line, new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: pasted }))
    }
    line.focus()
    await paste('<p>Biên bản họp</p><p>Phòng họp tầng 3</p>', 'Biên bản họp\nPhòng họp tầng 3')
    await waitFor(() => expect(types()).toEqual(['p', 'p']))
    await expect(screen.queryByText('Pictures were left out')).toBeNull()
    await paste(`<p>Sơ đồ phòng họp</p><p><img src="${drawn(320, 200)}" width="320" height="200"></p><p>Bàn đặt gần cửa sổ.</p>`, 'Sơ đồ phòng họp\nBàn đặt gần cửa sổ.')
    await waitFor(() => expect(screen.getByText('Pictures were left out')).toBeVisible())
    await expect(canvasElement.querySelector('.ed-picture')).toBeNull()
    await expect(canvasElement).toHaveTextContent('Bàn đặt gần cửa sổ.')
  },
}
