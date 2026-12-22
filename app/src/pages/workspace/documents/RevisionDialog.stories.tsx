import { useState } from 'react'
import type { ComponentProps } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import type { queries } from 'storybook/test'
import { Button } from '../../../design-system/index.ts'
import { frameReady, inFrame, pageParameters } from '../../StoryPage.tsx'
import { RevisionDialog } from './RevisionDialog.tsx'

const meta = {
  title: 'Pages/Document revisions',
  id: 'pages-document-revisions',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Props = ComponentProps<typeof RevisionDialog>
type Content = Awaited<ReturnType<Props['load']>>
type Scope = ReturnType<typeof within<typeof queries>>

const TITLE = 'Revisions of BP-1'

const first: Content = {
  title: 'Alert email',
  body: [{ id: 'h', type: 'h', text: 'How it works' }, { id: 'p1', type: 'p', text: 'Send the email.' }],
  criteria: [{ id: 'a', text: 'Arrives in ten minutes' }, { id: 'b', text: 'Names the kiosk' }],
}
const second: Content = {
  ...first,
  body: [first.body[0]!, { id: 'p1', type: 'p', text: 'Send the alert email.' }],
  criteria: [{ id: 'a', text: 'Arrives in one minute' }, { id: 'b', text: 'Names the kiosk' }],
}
const third: Content = { ...second, body: [...second.body, { id: 'p2', type: 'p', text: 'Retry twice.' }] }
const edited: Content = {
  title: 'Alert message',
  body: third.body,
  criteria: [{ id: 'c', text: 'Opens on a phone' }, { id: 'a', text: 'Arrives in one minute' }],
}
const CONTENTS: Record<number, Content> = { 1: first, 2: second, 3: third }

const rows: Props['revisions'] = [
  { n: 3, at: '2026-12-21T05:00:00Z', note: 'Frozen for WO-1' },
  { n: 2, at: '2026-12-20T05:00:00Z', note: 'Approved by you' },
  { n: 1, at: '2026-12-18T05:00:00Z', note: 'Approved by you' },
]

const saved = (n: number) => Promise.resolve(CONTENTS[n]!)

function Revisions({ closed = false, ...props }: Partial<Props> & { closed?: boolean }) {
  const [open, setOpen] = useState(!closed)
  return (
    <main style={{ padding: 24 }}>
      <Button onClick={() => setOpen(true)}>See changes</Button>
      {open && <RevisionDialog title={TITLE} revisions={rows} approved={2} now={null} load={saved} {...props} onClose={() => setOpen(false)} />}
    </main>
  )
}

const dialog = async (title = TITLE) => within(await screen.findByRole('dialog', { name: title }))
const option = (d: Scope, name: string) => d.getAllByRole('option').find(row => row.querySelector('b')!.textContent === name)!
const marked = (kind: string) => [...document.querySelectorAll(`.ws-vh-b.is-${kind}`)].map(el => el.textContent)
const steps = (d: Scope) => d.getByRole('toolbar', { name: 'History' })

export const NowAgainstApproved: Story = {
  render: () => <Revisions now={edited} />,
  name: 'Now against the approved revision',
  play: async () => {
    const d = await dialog()
    await expect(option(d, 'Now')).toHaveAttribute('aria-selected', 'true')
    await expect(option(d, 'Now')).toHaveTextContent('Not approved yet')
    await expect(option(d, 'Revision 2')).toHaveTextContent('Approved by you, Dec 20')
    await waitFor(() => expect(within(option(d, 'Revision 2')).getByText('Approved')).toBeVisible())
    await expect(within(option(d, 'Revision 3')).queryByText('Approved')).toBeNull()
    await waitFor(() => expect(d.getByText('What changed since revision 2, the approved one.')).toBeVisible())
    await expect(steps(d)).toHaveTextContent('1 of 4')
    await expect(marked('changed')).toEqual(['Alert emailmessage'])
    await expect(marked('added')).toEqual(['Retry twice.', '1.Opens on a phone'])
    await expect(marked('removed')).toEqual(['Names the kiosk'])
    await expect(d.getByRole('heading', { name: 'Acceptance criteria' })).toBeInTheDocument()
    await expect(d.queryByRole('button', { name: /restore/i })).toBeNull()
    await userEvent.click(d.getByRole('button', { name: 'Next change' }))
    await expect(steps(d)).toHaveTextContent('2 of 4')
    await expect(document.querySelector('.ws-vh-b.is-active')).toHaveTextContent('Retry twice.')
    await userEvent.click(d.getByRole('switch', { name: 'Highlight changes' }))
    await waitFor(() => expect(d.getByText('The text as it is now.')).toBeVisible())
    await expect(d.queryByText('Names the kiosk')).toBeNull()
    await userEvent.click(d.getByRole('switch', { name: 'Highlight changes' }))
    await userEvent.click(option(d, 'Revision 2'))
    await waitFor(() => expect(d.getByText('What revision 2 changed from revision 1.')).toBeVisible())
    await expect(marked('changed')).toHaveLength(2)
  },
}

export const EditedSinceNewest: Story = {
  render: () => <Revisions title="Revisions of REQ-1" approved={null} now={edited} />,
  name: 'Now, with no approved revision',
  play: async () => {
    const d = await dialog('Revisions of REQ-1')
    await expect(option(d, 'Now')).toHaveTextContent('Edited since revision 3')
    await waitFor(() => expect(d.getByText('What changed since revision 3.')).toBeVisible())
    await expect(d.queryByText('Approved')).toBeNull()
  },
}

export const OneRevision: Story = {
  render: () => <Revisions revisions={rows.slice(2)} approved={1} />,
  name: 'One revision only',
  play: async () => {
    const d = await dialog()
    await expect(d.getAllByRole('option')).toHaveLength(1)
    await waitFor(() => expect(d.getByText('Revision 1 is the first one.')).toBeVisible())
    await expect(document.querySelector('[data-change]')).toBeNull()
    await expect(steps(d)).toHaveTextContent('0 of 0')
  },
}

export const ApprovedUnchanged: Story = {
  render: () => <Revisions revisions={rows.slice(1)} />,
  name: 'Approved, nothing changed since',
  play: async () => {
    const d = await dialog()
    await expect(d.getAllByRole('option')).toHaveLength(2)
    await expect(option(d, 'Revision 2')).toHaveAttribute('aria-selected', 'true')
    await waitFor(() => expect(d.getByText('What revision 2 changed from revision 1.')).toBeVisible())
  },
}

export const NewOrderOnly: Story = {
  render: () => <Revisions revisions={rows.slice(1)} now={{ ...second, criteria: [...second.criteria].reverse() }} />,
  name: 'Only the order of the criteria changed',
  play: async () => {
    const d = await dialog()
    await waitFor(() => expect(d.getByText('Same words as revision 2, the approved one. The criteria are in a new order.')).toBeVisible())
    await expect(steps(d)).toHaveTextContent('0 of 0')
  },
}

const waits = fn((n: number, signal: AbortSignal) => new Promise<Content>(resolve => {
  if (n === 1) signal.addEventListener('abort', () => resolve({ ...first, title: 'A late answer' }))
}))

export const Loading: Story = {
  render: () => <Revisions load={waits} />,
  name: 'Loading',
  beforeEach: () => { waits.mockClear() },
  play: async () => {
    const d = await dialog()
    await waitFor(() => expect(d.getByRole('status', { name: 'Loading revision 3' })).toBeVisible())
    const signals = () => waits.mock.calls.map(([n, signal]) => [n, signal.aborted])
    await userEvent.click(option(d, 'Revision 1'))
    await waitFor(() => expect(d.getByRole('status', { name: 'Loading revision 1' })).toBeVisible())
    await waitFor(() => expect(signals().filter(([, aborted]) => !aborted)).toEqual([[1, false]]))
    await userEvent.click(option(d, 'Revision 3'))
    await waitFor(() => expect(d.getByRole('status', { name: 'Loading revision 3' })).toBeVisible())
    await expect(d.queryByText('A late answer')).toBeNull()
    const before = waits.mock.calls.length
    await userEvent.click(option(d, 'Revision 1'))
    await waitFor(() => expect(waits.mock.calls.length).toBeGreaterThan(before))
    await expect(d.queryByText('A late answer')).toBeNull()
  },
}

const flaky = fn(saved)

export const FailedThenRetried: Story = {
  render: () => <Revisions load={flaky} />,
  name: 'Failed, then loaded again',
  beforeEach: () => {
    let down = true
    flaky.mockReset()
    flaky.mockImplementation(n => down && n === 2 ? Promise.reject(new Error('offline')) : saved(n))
    window.addEventListener('story-online', () => { down = false }, { once: true })
  },
  play: async () => {
    const d = await dialog()
    await expect(await d.findByRole('alert')).toHaveTextContent('Revision 2 didn’t load, so changes aren’t highlighted.')
    await waitFor(() => expect(d.getByText('Retry twice.')).toBeVisible())
    await waitFor(() => expect(d.getByText('The text of revision 3.')).toBeVisible())
    await userEvent.click(option(d, 'Revision 2'))
    await waitFor(() => expect(d.getByRole('alert')).toHaveTextContent('This revision didn’t load.'))
    window.dispatchEvent(new Event('story-online'))
    await userEvent.click(d.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(d.getByText('What revision 2 changed from revision 1.')).toBeVisible())
    await expect(d.queryByRole('alert')).toBeNull()
    await expect(d.getByRole('region', { name: 'Revision 2' })).toHaveFocus()
    const before = flaky.mock.calls.length
    await userEvent.click(option(d, 'Revision 3'))
    await waitFor(() => expect(d.getByText('What revision 3 changed from revision 2.')).toBeVisible())
    await expect(flaky.mock.calls.length).toBe(before)
  },
}

export const FailedToLoad: Story = {
  render: () => <Revisions load={() => Promise.reject(new Error('offline'))} />,
  name: 'Failed',
  play: async () => {
    const d = await dialog()
    await expect(await d.findByRole('alert')).toHaveTextContent('This revision didn’t load.')
    await waitFor(() => expect(d.getByRole('button', { name: 'Try again' })).toBeVisible())
  },
}

export const Keyboard: Story = {
  render: () => <Revisions closed now={edited} />,
  name: 'Keyboard',
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'See changes' })
    trigger.focus()
    await userEvent.keyboard('{Enter}')
    const d = await dialog()
    await waitFor(() => expect(option(d, 'Now')).toHaveFocus())
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(option(d, 'Revision 3')).toHaveFocus())
    await expect(option(d, 'Revision 3')).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{ArrowUp}')
    await waitFor(() => expect(option(d, 'Now')).toHaveFocus())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(trigger).toHaveFocus())
  },
}

const LONG_WORD = 'https://kiosk.example.com/bao-cao/' + 'canh-bao-ton-kho-'.repeat(8)
const LONG_TITLE = 'Revisions of BP-1284 Cảnh báo tồn kho cho quầy cà phê Nguyễn Thị Minh Khai trước giờ mở cửa'
const long = (n: number): Content => ({
  title: `Cảnh báo tồn kho cho quầy cà phê Nguyễn Thị Minh Khai trước giờ mở cửa, lần ${n} ${LONG_WORD}`,
  body: [
    { id: 'h', type: 'h', text: 'Quy trình gửi cảnh báo ' + LONG_WORD },
    { id: 't', type: 'table', rows: [['Quầy', 'Số lượng', 'Liên kết'], ['Nguyễn Thị Minh Khai', '1,284', LONG_WORD]] },
    ...Array.from({ length: 24 }, (_, i) => ({ id: `s${i}`, type: 'ol' as const, text: `Bước ${i + 1}: gửi thư cho người phụ trách ca sáng${i % 4 ? '' : ` lần ${n}`}.` })),
    { id: 'w', type: 'p', text: LONG_WORD },
  ],
  criteria: Array.from({ length: 14 }, (_, i) => ({ id: `c${i}`, text: i === 3 ? `${LONG_WORD} mở được, lần ${n}` : `Tiêu chí ${i + 1}: thư đến trong vòng một phút và ghi rõ tên quầy đang thiếu hàng.` })),
})
const manyRows: Props['revisions'] = Array.from({ length: 30 }, (_, i) => ({
  n: 30 - i,
  at: new Date(Date.UTC(2026, 11, 21 - Math.floor(i / 2), 5)).toISOString(),
  note: i % 5 === 3 ? 'From a review of WO-1284 by Nguyễn Hoàng Phương Thảo Bảo Ngọc Minh Châu' : 'Approved by you',
}))

export const LongWorstCase: Story = {
  render: () => <Revisions title={LONG_TITLE} revisions={manyRows} approved={27} now={long(31)} load={n => Promise.resolve(long(n))} />,
  name: 'Thirty revisions, long Vietnamese text',
  play: async () => {
    const d = await dialog(LONG_TITLE)
    await expect(d.getAllByRole('option')).toHaveLength(31)
    await waitFor(() => expect(d.getByText('What changed since revision 27, the approved one.')).toBeVisible())
    for (const el of document.querySelectorAll('.ws-vh-doc, .ws-vh-rail, .ws-vh-note, .ws-vh-body')) await expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth + 1)
  },
}

const narrow = (width: number): Story => ({
  ...inFrame('pages-document-revisions--long-worst-case', width, `Revisions at ${width} pixels`),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-document-revisions--long-worst-case', found => !!found.querySelector('.ws-vh-b.is-changed'))
    const box = (selector: string) => doc.querySelector(selector)!.getBoundingClientRect()
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(width)
    for (const el of doc.querySelectorAll('.ws-vh-doc, .ws-vh-rail, .ws-vh-bar')) await expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth + 1)
    await expect(box('.ws-vh-rail').top).toBeGreaterThanOrEqual(box('.ws-vh-bar').bottom - 1)
    await expect(box('.ws-vh-doc').height).toBeGreaterThan(160)
    await waitFor(() => expect(within(doc.body).getByText('Highlight changes')).toBeVisible())
    await waitFor(() => expect(within(doc.body).getByRole('button', { name: 'Next change' })).toBeVisible())
  },
})

export const Narrow: Story = { ...narrow(390), name: 'At 390 pixels' }

export const Narrowest: Story = { ...narrow(320), name: 'At 320 pixels' }
