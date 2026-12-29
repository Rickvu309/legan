import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, fireEvent, fn, userEvent, waitFor, within } from 'storybook/test'
import { Input, Textarea } from './Input.tsx'

const meta = {
  title: 'Atoms/Forms/Input',
  id: 'components-forms-input',
  component: Input,
  subcomponents: { Textarea },
  parameters: { docs: { description: { component: 'Use Input for one line and Textarea for multiple lines. With autoSize, the textarea fits its content again after edits, font loading or a width change. Set rows for the minimum and CSS max-height for the limit.' } } },
  argTypes: {
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'] },
    pill: { control: 'boolean' },
    invalid: { control: 'boolean' },
    placeholder: { control: 'text' },
  },
  args: { size: 'md', pill: false, invalid: false, placeholder: 'Issue title' },
  render: args => <div style={{ width: 'min(320px, 80vw)' }}><Input {...args} aria-label={args.placeholder || 'Input'} /></div>,
} satisfies Meta<typeof Input>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const inp = c.getByRole('textbox')
    await userEvent.type(inp, 'Draft email')
    await expect(inp).toHaveValue('Draft email')
  },
}
export const Large: Story = { args: { size: 'lg' } }
export const Pill: Story = { args: { pill: true, placeholder: 'Find people…' } }
export const Error: Story = { args: { invalid: true, placeholder: 'lan@' } }
export const Multiline: Story = {
  render: () => <div style={{ width: 'min(320px, 80vw)' }}><Textarea bordered autoSize rows={2} placeholder="Add description…" aria-label="Description" /></div>,
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox', { name: 'Description' })
    const initial = field.clientHeight
    await userEvent.type(field, 'Plan{Enter}Review{Enter}Launch')
    await waitFor(() => expect(field.clientHeight).toBeGreaterThan(initial))
    await expect(field.scrollHeight).toBe(field.clientHeight)
    await userEvent.clear(field)
    await waitFor(() => expect(field.clientHeight).toBe(initial))
  },
}

const typed = fn()

export const EnterWhileComposing: Story = {
  render: () => <div style={{ width: 'min(320px, 80vw)' }}><Input aria-label="Name" onKeyDown={e => typed(e.key)} /><Textarea aria-label="Note" onKeyDown={e => typed(e.key)} /></div>,
  play: async ({ canvas }) => {
    typed.mockClear()
    for (const field of canvas.getAllByRole('textbox')) {
      fireEvent.keyDown(field, { key: 'Enter', isComposing: true })
      fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 })
      await expect(typed, 'the input method keeps this Enter').not.toHaveBeenCalled()
      fireEvent.keyDown(field, { key: 'Enter' })
      await expect(typed.mock.calls).toEqual([['Enter']])
      typed.mockClear()
    }
  },
}

const VIETNAMESE = 'Báo cáo thẩm định quỹ đầu tư giai đoạn ba, gồm doanh thu, chi phí thuê mặt bằng và những rủi ro cần theo dõi trong quý tới.'
const FITTED = [
  { name: 'One line', value: 'Rent' },
  { name: 'Wrapped', value: VIETNAMESE },
  { name: 'Line breaks', value: 'Plan\nReview\n' },
  { name: 'Empty with a hint', value: '', placeholder: 'Add a description…' },
  { name: 'Empty with a long hint', value: '', placeholder: VIETNAMESE },
  { name: 'Empty', value: '' },
]

export const FitsLikeItsMeasuredSize: Story = {
  name: 'Textarea, a one-row field fits its text at the size a measurement gives',
  render: () => (
    <div style={{ width: 'min(320px, 80vw)' }}>
      {FITTED.map(f => <Textarea key={f.name} autoSize rows={1} aria-label={f.name} defaultValue={f.value} placeholder={f.placeholder} />)}
      <table style={{ width: '100%' }}><tbody><tr>
        {['Rent', VIETNAMESE].map((v, i) => <td key={i} style={{ padding: 0, verticalAlign: 'top' }}><Textarea autoSize rows={1} aria-label={'Cell ' + (i + 1)} defaultValue={v} /></td>)}
      </tr></tbody></table>
    </div>
  ),
  play: async ({ canvasElement }) => {
    await document.fonts.ready
    for (const field of within(canvasElement).getAllByRole<HTMLTextAreaElement>('textbox')) {
      const shown = field.getBoundingClientRect()
      const was = field.getAttribute('style')
      field.style.cssText = 'height: auto; overflow: hidden'
      const measured = field.scrollHeight + field.offsetHeight - field.clientHeight
      field.setAttribute('style', was ?? '')
      await expect([field.getAttribute('aria-label'), shown.height]).toEqual([field.getAttribute('aria-label'), measured])
    }
  },
}

let turns = 0
let writing = false

function watchSizing() {
  const height = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight')!
  const style = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'style')!
  Object.defineProperty(Element.prototype, 'scrollHeight', { ...height, get() {
    if (this instanceof HTMLTextAreaElement && writing) { turns++; writing = false }
    return height.get!.call(this)
  } })
  Object.defineProperty(HTMLElement.prototype, 'style', { ...style, get() {
    if (this instanceof HTMLTextAreaElement) writing = true
    return style.get!.call(this)
  } })
  return () => {
    Object.defineProperty(Element.prototype, 'scrollHeight', height)
    Object.defineProperty(HTMLElement.prototype, 'style', style)
  }
}

export const ManyFieldsLayOutOnce: Story = {
  name: 'Textarea, forty growing fields lay the page out once, not once each',
  beforeEach: () => {
    turns = 0
    writing = false
    return watchSizing()
  },
  render: () => (
    <div style={{ width: 'min(320px, 80vw)' }}>
      {Array.from({ length: 40 }, (_, i) => <Textarea key={i} autoSize rows={i % 2 ? 1 : 2} aria-label={'Field ' + i} defaultValue={VIETNAMESE} />)}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const fields = within(canvasElement).getAllByRole<HTMLTextAreaElement>('textbox')
    const whole = () => fields.every(field => field.scrollHeight === field.clientHeight)
    await expect(whole()).toBe(true)
    await expect(turns, 'layouts to open').toBeLessThanOrEqual(2)
    const tall = fields[0]!.clientHeight
    fields[0]!.parentElement!.style.width = '200px'
    await waitFor(() => expect(fields[0]!.clientHeight).toBeGreaterThan(tall))
    await expect(whole()).toBe(true)
    await expect(turns, 'layouts to open, then to narrow').toBeLessThanOrEqual(6)
  },
}

const TITLE = 'Công văn đề nghị Sở Kế hoạch và Đầu tư gia hạn giấy chứng nhận đăng ký doanh nghiệp, kèm biên bản họp Hội đồng thành viên và phương án điều chỉnh vốn điều lệ'
export const NoEmptyLine: Story = {
  name: 'Auto size leaves no empty line where scrollbars take room',
  render: () => <>{Array.from({ length: 24 }, (_, i) => <div key={i} style={{ width: 300 + i * 8 }}><Textarea bare autoSize rows={1} aria-label={'Title ' + i} style={{ display: 'block', width: '100%', resize: 'none' }} defaultValue={TITLE} /></div>)}</>,
  play: async ({ canvasElement }) => {
    await document.fonts.ready
    for (const field of within(canvasElement).getAllByRole('textbox')) {
      const same = field.cloneNode(true) as HTMLTextAreaElement
      same.style.height = '0'
      same.style.overflow = 'hidden'
      field.after(same)
      const text = same.scrollHeight
      same.remove()
      await expect(field.getBoundingClientRect().height, field.getAttribute('aria-label')!).toBeLessThanOrEqual(text + 1)
    }
  },
}

const LONG_TEXT = Array.from({ length: 30 }, (_, i) => `${i + 1}. Báo cáo quý`).join('\n')

function AtTheEnd({ label, maxHeight, pane = false }: { label: string; maxHeight?: string; pane?: boolean }) {
  const [text, setText] = useState(LONG_TEXT)
  const field = <Textarea bare autoSize rows={1} aria-label={`${label} text`} style={{ display: 'block', width: '100%', maxHeight, overflowY: 'auto' }} value={text} onChange={e => setText(e.target.value)} />
  return (
    <div role="region" aria-label={label} style={{ width: 'min(320px, 80vw)', height: 320, overflow: 'auto' }}>
      <div style={{ height: 400 }} />
      {pane ? <div role="region" aria-label={`${label} pane`} style={{ height: 200, overflow: 'auto' }}><div style={{ height: 120 }} />{field}</div> : field}
    </div>
  )
}

const toTheEnd = (pages: HTMLElement[]) => pages.map(page => {
  page.scrollTop = page.scrollHeight
  return page.scrollTop
})

export const TypingKeepsThePlace: Story = {
  name: 'Textarea, typing in a long text at the end of a page leaves the page where it was',
  render: () => <><AtTheEnd label="Description" /><AtTheEnd label="Comment" maxHeight="12lh" /><AtTheEnd label="Notes" pane /></>,
  play: async ({ canvasElement }) => {
    await document.fonts.ready
    for (const label of ['Description', 'Comment', 'Notes']) {
      const page = within(canvasElement).getByRole('region', { name: label })
      const pages = [page, ...within(page).queryAllByRole('region')]
      const field = within(page).getByRole<HTMLTextAreaElement>('textbox')
      await userEvent.click(field)
      field.setSelectionRange(field.value.length, field.value.length)
      const places = toTheEnd(pages)
      await expect(places.every(place => place > 0), label).toBe(true)
      await userEvent.keyboard('a')
      await expect(field.value.endsWith('a'), label).toBe(true)
      await expect(pages.map(one => one.scrollTop), `${label}, a letter`).toEqual(places)
    }
  },
}

export const ShorterTextStaysAtTheEnd: Story = {
  name: 'Textarea, deleting the last line at the end of a page leaves the page at its new end',
  render: () => <><AtTheEnd label="Description" /><AtTheEnd label="Notes" pane /></>,
  play: async ({ canvasElement }) => {
    await document.fonts.ready
    for (const label of ['Description', 'Notes']) {
      const page = within(canvasElement).getByRole('region', { name: label })
      const pages = [page, ...within(page).queryAllByRole('region')]
      const field = within(page).getByRole<HTMLTextAreaElement>('textbox')
      await userEvent.click(field)
      field.setSelectionRange(field.value.lastIndexOf('\n'), field.value.length)
      toTheEnd(pages)
      const tall = field.clientHeight
      await userEvent.keyboard('{Backspace}')
      await expect(field.clientHeight, label).toBeLessThan(tall)
      await expect(pages.map(one => one.scrollTop), `${label}, a line less`).toEqual(toTheEnd(pages))
    }
  },
}
