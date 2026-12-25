import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ReactNode } from 'react'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { Chip, LabelChip } from '../components/data-display/Chip/Chip.tsx'
import { Board, BoardCard, BoardColumn, BoardHiddenRail } from '../layout/Board/Board.tsx'
import { GroupHead } from '../layout/List/GroupHead.tsx'
import { Crumbs } from '../layout/Panel/Panel.tsx'
import { Row } from '../layout/Row/Row.tsx'
import { Dialog } from '../overlays/Dialog/Dialog.tsx'

const LONG_LABEL = 'Khách hàng doanh nghiệp miền Trung và Tây Nguyên cần trả lời trong ngày'
const LONG_GROUP = 'Engagement letters for the Đà Nẵng and Cần Thơ offices, second half of 2026'
const LONG_ADDRESS = 'bartholomew.fitzgerald@northwind-industries-holdings.example.com'
const ACCENTS = 'KẾ HOẠCH THUẾ'

const meta = {
  title: 'Foundations/Worst case',
  tags: ['!autodocs'],
  parameters: { layout: 'padded', controls: { disable: true } },
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const Phone = ({ children }: { children: ReactNode }) => <div data-testid="phone" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 'var(--space-3)', width: 320 }}>{children}</div>

const fitsAcross = (el: HTMLElement, what: string) => expect(el.scrollWidth, what).toBeLessThanOrEqual(el.clientWidth)
const isShortened = (el: HTMLElement) => expect(el.scrollWidth, 'the name has too little room').toBeGreaterThan(el.clientWidth)
const tipSays = (text: string) => waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(text), { timeout: 1500 })
const tipGone = () => waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())

export const LongLabel: Story = {
  name: 'A long label stays inside a phone’s width',
  render: () => (
    <Phone>
      <div><LabelChip label={{ name: LONG_LABEL, color: 'var(--email)' }} /></div>
      <div><Chip icon="project">{LONG_LABEL}</Chip></div>
      <div><Chip>1</Chip></div>
    </Phone>
  ),
  play: async ({ canvasElement }) => {
    await fitsAcross(within(canvasElement).getByTestId('phone'), 'the labels end inside the phone')
  },
}

export const LongLabelOnACard: Story = {
  name: 'A long label stays inside its board card',
  render: () => (
    <Board style={{ height: 240 }}>
      <BoardColumn title="Todo" count={1}>
        <BoardCard id="ADV-97" title="Answer the client" chips={<LabelChip label={{ name: LONG_LABEL, color: 'var(--email)' }} />} />
      </BoardColumn>
    </Board>
  ),
  play: async ({ canvasElement }) => {
    await fitsAcross(within(canvasElement).getByRole('article'), 'the label ends inside the card')
  },
}

export const LargeCounts: Story = {
  name: 'A five-digit count reads with its separator',
  render: () => (
    <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
      <GroupHead label="Backlog" count={12345} onToggle={fn()} />
      <GroupHead label="Done" count={0} onToggle={fn()} />
      <Board style={{ height: 160 }}>
        <BoardColumn title="Triage" count={12345} empty="No issues" />
        <BoardHiddenRail items={[{ id: 'canceled', label: 'Canceled', count: 12345 }]} />
      </Board>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('button', { name: /^Backlog/ }), 'group head').toHaveTextContent('12,345')
    await expect(c.getByRole('region', { name: 'Triage' }), 'board column').toHaveTextContent('12,345')
    await expect(c.getByRole('button', { name: /Canceled/ }), 'hidden column').toHaveTextContent('12,345')
    await expect(c.getByRole('button', { name: /^Done/ })).toHaveTextContent('0')
  },
}

export const ShortenedColumnName: Story = {
  name: 'A shortened board column shows its full name on hover',
  render: () => (
    <Board style={{ height: 160 }}>
      <BoardColumn title={LONG_GROUP} count={12} onMore={fn()} onAdd={fn()} empty="No issues" />
    </Board>
  ),
  play: async ({ canvasElement }) => {
    const name = within(canvasElement).getByText(LONG_GROUP)
    await isShortened(name)
    await userEvent.hover(name)
    await tipSays(LONG_GROUP)
    await userEvent.unhover(name)
    await tipGone()
  },
}

export const ShortenedGroupName: Story = {
  name: 'A shortened group head shows its full name on hover and on keyboard focus',
  render: () => <Phone><GroupHead label={LONG_GROUP} count={12} onToggle={fn()} onAdd={fn()} addLabel="Add issue" /></Phone>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const name = c.getByText(LONG_GROUP)
    await isShortened(name)
    await userEvent.hover(name)
    await tipSays(LONG_GROUP)
    await userEvent.unhover(name)
    await tipGone()
    await userEvent.tab()
    await expect(c.getByRole('button', { expanded: true })).toHaveFocus()
    await tipSays(LONG_GROUP)
  },
}

function clippedAbove(el: HTMLElement) {
  const style = getComputedStyle(el)
  const pen = document.createElement('canvas').getContext('2d')!
  pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent, actualBoundingBoxAscent: ink } = pen.measureText(ACCENTS)
  const line = style.lineHeight === 'normal' ? ascent + descent : parseFloat(style.lineHeight)
  return ink - (line - ascent - descent) / 2 - ascent - parseFloat(style.paddingTop)
}

export const StackedAccents: Story = {
  name: 'Vietnamese capitals keep their top accent',
  render: () => (
    <Phone>
      <Crumbs items={[{ label: ACCENTS }]} />
      <GroupHead label={ACCENTS} count={1} />
      <Row title={ACCENTS} />
      <Board style={{ height: 240 }}>
        <BoardColumn title={ACCENTS} count={2}>
          <BoardCard title={ACCENTS} />
          <BoardCard title={ACCENTS} wrap />
        </BoardColumn>
      </Board>
    </Phone>
  ),
  play: async ({ canvasElement }) => {
    await document.fonts.ready
    const names = within(canvasElement).getAllByText(ACCENTS)
    await expect(names).toHaveLength(6)
    const parts = ['breadcrumb', 'group head', 'row', 'column', 'card', 'wrapped card']
    const clipped = names.flatMap((name, i) => {
      const over = clippedAbove(name)
      return getComputedStyle(name).overflowY !== 'visible' && over > .5 ? [`${parts[i]} loses ${over.toFixed(1)}px`] : []
    })
    await expect(clipped).toEqual([])
  },
}

export const LongAddressInADialog: Story = {
  name: 'A long email address wraps inside a dialog',
  render: () => (
    <Dialog title="Remove this person?" width={320} onClose={fn()}>
      <div className="dialog-body" data-testid="body">{LONG_ADDRESS} can no longer open this workspace.</div>
    </Dialog>
  ),
  play: async () => {
    await fitsAcross(await screen.findByTestId('body'), 'the dialog does not scroll sideways')
  },
}
