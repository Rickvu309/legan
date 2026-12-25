import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ReactNode } from 'react'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { Text } from '../components/primitives/Text/Text.tsx'
import { Chip, LabelChip } from '../components/data-display/Chip/Chip.tsx'
import { Board, BoardCard, BoardColumn, BoardHiddenRail } from '../layout/Board/Board.tsx'
import { GroupHead } from '../layout/List/GroupHead.tsx'
import { ActionMenu } from '../overlays/ActionMenu/ActionMenu.tsx'
import { Dialog } from '../overlays/Dialog/Dialog.tsx'

const LONG_LABEL = 'Khách hàng doanh nghiệp miền Trung và Tây Nguyên cần trả lời trong ngày'
const LONG_GROUP = 'Engagement letters for the Đà Nẵng and Cần Thơ offices, second half of 2026'
const LONG_ADDRESS = 'bartholomew.fitzgerald@northwind-industries-holdings.example.com'

const meta = {
  title: 'Foundations/Worst case',
  tags: ['!autodocs'],
  parameters: { layout: 'padded', controls: { disable: true } },
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const Phone = ({ children }: { children: ReactNode }) => <div data-testid="phone" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 'var(--space-3)', width: 320, maxWidth: '100%' }}>{children}</div>

const fitsAcross = (el: HTMLElement, what: string) => expect(el.scrollWidth, what).toBeLessThanOrEqual(el.clientWidth)
const isShortened = (el: HTMLElement) => expect(el.scrollWidth, 'the name has too little room').toBeGreaterThan(el.clientWidth)
const tipSays = (text: string) => waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(text), { timeout: 1500 })
const tipStaysAway = async (why: string) => {
  await new Promise(done => setTimeout(done, 900))
  await expect(screen.queryByRole('tooltip'), why).toBeNull()
}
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
    const c = within(canvasElement)
    await fitsAcross(c.getByTestId('phone'), 'the labels end inside the phone')
    const [label] = c.getAllByText(LONG_LABEL)
    await isShortened(label!)
    await userEvent.hover(label!)
    await tipSays(LONG_LABEL)
    await userEvent.unhover(label!)
    await tipGone()
  },
}

export const LongLink: Story = {
  name: 'A label that is a link or a button shows its full text on hover and on keyboard focus',
  render: () => (
    <Phone>
      <div><Chip as="a" href="#contract" icon="docLink">{LONG_LABEL}</Chip></div>
      <div><Chip as="button" icon="project">{LONG_LABEL}</Chip></div>
      <div><Chip as="a" href="#memo" icon="docLink">Memo</Chip></div>
    </Phone>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await fitsAcross(c.getByTestId('phone'), 'the labels end inside the phone')
    const cut = [c.getByRole('link', { name: LONG_LABEL }), c.getByRole('button', { name: LONG_LABEL })]
    for (const chip of cut) {
      const label = within(chip).getByText(LONG_LABEL)
      await isShortened(label)
      await userEvent.hover(label)
      await tipSays(LONG_LABEL)
      await userEvent.unhover(label)
      await tipGone()
    }
    for (const chip of cut) {
      await userEvent.tab()
      await expect(chip).toHaveFocus()
      await tipSays(LONG_LABEL)
    }
    await userEvent.tab()
    await expect(c.getByRole('link', { name: 'Memo' })).toHaveFocus()
    await tipStaysAway('a label that fits shows no tooltip')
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
    const chip = within(canvasElement).getByText(LONG_LABEL).closest<HTMLElement>('.chip')!
    await fitsAcross(chip, 'the text ends inside its label')
    const card = within(canvasElement).getByRole('article').getBoundingClientRect()
    await expect(chip.getBoundingClientRect().right, 'the label ends inside the card').toBeLessThanOrEqual(card.right)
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
  name: 'A shortened group head shows its full name, open and closed',
  render: () => (
    <Phone>
      <GroupHead label={LONG_GROUP} count={12} onToggle={fn()} actions={<ActionMenu label="Group actions" items={[{ id: 'hide', label: 'Hide group' }]} />} />
      <GroupHead label={LONG_GROUP} count={12} open={false} onToggle={fn()} />
    </Phone>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const heads = c.getAllByRole('button', { name: new RegExp(LONG_GROUP) })
    await expect(heads.map(head => head.getAttribute('aria-expanded'))).toEqual(['true', 'false'])
    for (const [i, name] of c.getAllByText(LONG_GROUP).entries()) {
      await isShortened(name)
      await userEvent.hover(name)
      await tipSays(LONG_GROUP)
      await expect(heads[i]!).toHaveAccessibleDescription(LONG_GROUP)
      await userEvent.unhover(name)
      await tipGone()
    }
    const menu = c.getByRole('button', { name: 'Group actions' })
    for (const [stop, text] of [[heads[0]!, LONG_GROUP], [menu, 'Group actions'], [heads[1]!, LONG_GROUP]] as const) {
      await userEvent.tab()
      await expect(stop).toHaveFocus()
      await tipSays(text)
    }
  },
}

export const OpenMenuInAGroupHead: Story = {
  name: 'An open menu in a group head has no tooltip over it',
  render: ShortenedGroupName.render!,
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole('button', { name: 'Group actions' })
    await userEvent.hover(button)
    await tipSays('Group actions')
    await userEvent.click(button)
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Hide group' })).toBeVisible())
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    await userEvent.unhover(button)
    await userEvent.hover(button)
    await tipStaysAway('the menu is open')
  },
}

export const LongAddressInADialog: Story = {
  name: 'A long email address wraps inside a dialog',
  render: () => (
    <>
      <Text>The page behind the dialog</Text>
      <Dialog title="Remove this person?" width={320} onClose={fn()}>
        <div className="dialog-body" data-testid="body">{LONG_ADDRESS} can no longer open this workspace.</div>
      </Dialog>
    </>
  ),
  play: async () => {
    await fitsAcross(await screen.findByTestId('body'), 'the dialog does not scroll sideways')
  },
}
