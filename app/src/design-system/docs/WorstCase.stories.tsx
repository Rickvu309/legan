import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ReactNode } from 'react'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { isCut } from '../hooks/useCut.ts'
import { Text } from '../components/primitives/Text/Text.tsx'
import { Chip, LabelChip } from '../components/data-display/Chip/Chip.tsx'
import { Board, BoardCard, BoardColumn, BoardHiddenRail } from '../layout/Board/Board.tsx'
import { DocumentCard } from '../layout/DocumentCard/DocumentCard.tsx'
import { DataTable } from '../layout/DataTable/DataTable.tsx'
import { IssueRow } from '../layout/IssueRow/IssueRow.tsx'
import { GroupHead } from '../layout/List/GroupHead.tsx'
import { Crumbs } from '../layout/Panel/Panel.tsx'
import { PropertyRow } from '../layout/PropertyList/PropertyList.tsx'
import { CellText, RecordTable } from '../layout/RecordTable/RecordTable.tsx'
import { Row } from '../layout/Row/Row.tsx'
import { PaneSection, SidePane } from '../layout/SidePane/SidePane.tsx'
import { WorkSessionPreview } from '../layout/WorkSession/WorkSession.tsx'
import { Tree } from '../layout/Tree/Tree.tsx'
import { ActionMenu } from '../overlays/ActionMenu/ActionMenu.tsx'
import { Menu } from '../overlays/Menu/Menu.tsx'
import { Dialog } from '../overlays/Dialog/Dialog.tsx'

const LONG_LABEL = 'Khách hàng doanh nghiệp miền Trung và Tây Nguyên cần trả lời trong ngày'
const LONG_GROUP = 'Engagement letters for the Đà Nẵng and Cần Thơ offices, second half of 2026'
const LONG_ADDRESS = 'bartholomew.fitzgerald@northwindindustriesholdings.example.com'
const ACCENTS = 'KẾ HOẠCH THUẾ'
const LONG_ACCENTS = 'KẾ HOẠCH THUẾ CHO DOANH NGHIỆP VỪA VÀ NHỎ Ở ĐÀ NẴNG VÀ CẦN THƠ'

const meta = {
  title: 'Foundations/Worst case',
  tags: ['!autodocs'],
  parameters: { layout: 'padded', controls: { disable: true } },
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const Phone = ({ children }: { children: ReactNode }) => <div data-testid="phone" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 'var(--space-3)', width: 320, maxWidth: '100%' }}>{children}</div>

const fitsAcross = (el: HTMLElement, what: string) => expect(el.scrollWidth, what).toBeLessThanOrEqual(el.clientWidth)
const isShortened = (el: HTMLElement) => expect(isCut(el), 'the name has too little room').toBe(true)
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

export const ShortenedRowTitle: Story = {
  name: 'A shortened row shows its full title, also with the name of its parent',
  render: () => (
    <Phone>
      <Row title={LONG_GROUP} href="#letters" />
      <Row title={LONG_LABEL} onOpen={fn()} />
      <IssueRow id="ADV-97" title="Answer the client" parentTitle={LONG_GROUP} onOpen={fn()} />
      <Row title="Memo" onOpen={fn()} />
    </Phone>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const child = 'Answer the client › ' + LONG_GROUP
    const [title, parent] = c.getAllByText(LONG_GROUP)
    for (const [name, text] of [[title!, LONG_GROUP], [c.getByText(LONG_LABEL), LONG_LABEL], [parent!, child]] as const) {
      await isShortened(name)
      await userEvent.hover(name)
      await tipSays(text)
      await userEvent.unhover(name)
      await tipGone()
    }
    for (const text of [LONG_GROUP, LONG_LABEL, child]) {
      await userEvent.tab()
      await tipSays(text)
    }
    await userEvent.tab()
    await expect(c.getByRole('button', { name: 'Memo' })).toHaveFocus()
    await tipStaysAway('a title that fits shows no tooltip')
  },
}

export const ShortenedTableCell: Story = {
  name: 'A shortened table cell shows its full text',
  render: () => (
    <Phone>
      <DataTable label="Letters" showActions rowActions={() => [{ label: 'Rename' }]} rows={[{ id: '1', name: LONG_GROUP, owner: 'Linh' }]}
        columns={[{ key: 'name', label: 'Name' }, { key: 'owner', label: 'Owner', render: row => row.owner }]} />
    </Phone>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const name = c.getByText(LONG_GROUP)
    await isShortened(name.closest('td')!)
    await userEvent.hover(name)
    await tipSays(LONG_GROUP)
    await userEvent.unhover(name)
    await tipGone()
    await userEvent.hover(c.getByText('Linh'))
    await tipStaysAway('a cell that fits beside its menu button shows no tooltip')
  },
}

export const ShortenedHiddenColumn: Story = {
  name: 'A shortened hidden column shows its full name',
  render: () => <BoardHiddenRail items={[{ id: 'letters', label: LONG_GROUP, count: 12 }, { id: 'done', label: 'Done', count: 3 }]} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const name = c.getByText(LONG_GROUP)
    await isShortened(name)
    await userEvent.hover(name)
    await tipSays(LONG_GROUP)
    await userEvent.unhover(name)
    await tipGone()
    await userEvent.hover(c.getByText('Done'))
    await tipStaysAway('a name that fits shows no tooltip')
  },
}

export const ShortenedOpenSection: Story = {
  name: 'An open section of a side pane shows its full name',
  render: () => (
    <div style={{ height: 160 }}>
      <SidePane id="worst-case" title="Relations" onClose={fn()}><PaneSection label={LONG_GROUP} count={1}>One order</PaneSection></SidePane>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const name = c.getByText(LONG_GROUP)
    await expect(c.getByRole('button', { name: new RegExp(LONG_GROUP) })).toHaveAttribute('aria-expanded', 'true')
    await isShortened(name)
    await userEvent.hover(name)
    await tipSays(LONG_GROUP)
  },
}

export const ShortenedOpenBranch: Story = {
  name: 'An open section of a tree shows its full name, and its + only its own tooltip',
  render: () => (
    <Phone>
      <Tree id="worst-case" label="Letters" onAdd={fn()} sections={[{ id: 'letters', label: LONG_GROUP, addLabel: 'New letter', items: [{ id: 'one', label: 'Memo' }] }]} />
    </Phone>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const name = c.getByText(LONG_GROUP)
    await expect(c.getByRole('treeitem', { name: LONG_GROUP })).toHaveAttribute('aria-expanded', 'true')
    await isShortened(name)
    await userEvent.hover(name)
    await tipSays(LONG_GROUP)
    await userEvent.hover(c.getByRole('button', { name: 'New letter' }))
    await tipSays('New letter')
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

const PARTS = ['breadcrumb', 'group head', 'row', 'board column', 'board card', 'issue row', 'property', 'side pane', 'side pane section', 'table head', 'table cell', 'record table head', 'record table cell']

const EveryPart = ({ name }: { name: string }) => (
  <Phone>
    <Crumbs items={[{ label: name }]} />
    <GroupHead label={name} count={1} />
    <Row title={name} />
    <Board style={{ height: 160 }}>
      <BoardColumn title={name} count={1}><BoardCard title={name} /></BoardColumn>
    </Board>
    <IssueRow id="ADV-97" title={name} parentTitle="2026" />
    <PropertyRow icon="project" label="Project">{name}</PropertyRow>
    <div style={{ height: 160 }}>
      <SidePane id="worst-case" title={name} onClose={fn()}><PaneSection label={name} count={1}>One order</PaneSection></SidePane>
    </div>
    <DataTable label="Projects" columns={[{ key: 'name', label: name }]} rows={[{ id: '1', name }]} />
    <RecordTable label="Work orders" columns={[{ key: 'id', label: 'Key' }, { key: 'about', label: name, width: 120 }]} rows={[{ id: 'WO-1', about: name }]} />
  </Phone>
)

const partsNamed = (canvasElement: HTMLElement, text: string) => within(canvasElement).getAllByText(text).map(el => el.closest<HTMLElement>('.dtable-td') ?? el)

function lostAbove(el: HTMLElement) {
  const style = getComputedStyle(el), size = parseFloat(style.fontSize)
  const pen = document.createElement('canvas').getContext('2d')!
  const measure = (px: number) => { pen.font = `${style.fontWeight} ${px}px ${style.fontFamily}`; return pen.measureText(ACCENTS) }
  const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = measure(size)
  const ink = measure(size * 10).actualBoundingBoxAscent / 10
  const line = style.lineHeight === 'normal' ? ascent + descent : parseFloat(style.lineHeight)
  const text = document.createRange()
  text.selectNodeContents(el)
  const { top, height } = text.getBoundingClientRect()
  const above = top - (line - height) / 2 - el.getBoundingClientRect().top
  return style.overflowY === 'visible' ? 0 : ink - ascent - (line - ascent - descent) / 2 - above
}

export const StackedAccents: Story = {
  name: 'Vietnamese capitals keep their top accent',
  render: () => <EveryPart name={ACCENTS} />,
  play: async ({ canvasElement }) => {
    await document.fonts.ready
    const names = partsNamed(canvasElement, ACCENTS)
    await expect(names).toHaveLength(PARTS.length)
    const lost = names.flatMap((name, i) => lostAbove(name) > .5 ? [`${PARTS[i]} ${lostAbove(name).toFixed(1)}px`] : [])
    await expect(lost.join(', '), 'parts that cut the accent').toBe('')
  },
}

const boxOf = (el: Element) => { const { x, y, width, height } = el.getBoundingClientRect(); return [x, y, width, height].map(n => Math.round(n * 100) / 100).join(' ') }

export const ShortenedAccents: Story = {
  name: 'A shortened name keeps its accents, its ellipsis and its place',
  render: () => <><EveryPart name={LONG_ACCENTS} /><EveryPart name="Ế" /></>,
  play: async ({ canvasElement }) => {
    await document.fonts.ready
    for (const [text, cut] of [[LONG_ACCENTS, true], ['Ế', false]] as const) {
      const names = partsNamed(canvasElement, text)
      await expect(names).toHaveLength(PARTS.length)
      for (const [i, name] of names.entries()) {
        const style = getComputedStyle(name), what = `${PARTS[i]}, ${cut ? 'long' : 'short'} name`
        await expect(isCut(name), `${what}: is it cut`).toBe(cut)
        await expect([style.textOverflow, style.whiteSpace, style.overflowX].join(' '), what).toBe('ellipsis nowrap clip')
        const boxes = () => [...name.parentElement!.children, name.parentElement!, name.parentElement!.parentElement!].map(boxOf).join(', ')
        const now = boxes()
        name.style.overflow = 'hidden'
        const before = boxes()
        name.style.overflow = ''
        await expect(now, `${what}: nothing moves or changes its size`).toBe(before)
      }
    }
  },
}

const CLAMPED = { 'board card': 3, 'document title': 2, 'document preview': 3, 'record table cell': 3, 'work session': 3, 'menu item': 2 }

const EveryClamp = ({ name }: { name: string }) => (
  <Phone>
    <BoardCard title={name} wrap />
    <DocumentCard title={name} preview={name} lines={3} style={{ height: 'auto' }} />
    <RecordTable label="Work orders" columns={[{ key: 'about', label: 'Name', render: row => <CellText>{row.about}</CellText> }]} rows={[{ id: 'WO-1', about: name }]} />
    <WorkSessionPreview state="Working" summary={name} />
    <Menu inline label="Files" items={[{ id: 'one', label: name }]} />
  </Phone>
)

const clampsOf = (canvasElement: HTMLElement, text: string) => waitFor(() => {
  const found = within(canvasElement).getAllByText(text)
  expect(found.map(el => Number(getComputedStyle(el).webkitLineClamp))).toEqual(Object.values(CLAMPED))
  for (const [i, part] of Object.keys(CLAMPED).entries()) {
    expect(found[i]!.checkVisibility({ contentVisibilityAuto: true }), `${part}: ready for measurement`).toBe(true)
  }
  return Object.keys(CLAMPED).map((part, i) => [part, found[i]!] as const)
})

export const StackedAccentsInLines: Story = {
  name: 'Text on several lines keeps the top accent of its first line',
  render: () => <EveryClamp name={ACCENTS} />,
  play: async ({ canvasElement }) => {
    await document.fonts.ready
    const lost = (await clampsOf(canvasElement, ACCENTS)).flatMap(([part, name]) => lostAbove(name) > .5 ? [`${part} ${lostAbove(name).toFixed(1)}px`] : [])
    await expect(lost.join(', '), 'parts that cut the accent').toBe('')
  },
}

const firstLineOf = (el: HTMLElement) => {
  const text = document.createRange()
  text.selectNodeContents(el)
  return Math.round(text.getClientRects()[0]!.top * 100) / 100
}

export const ClampedAccents: Story = {
  name: 'Text on several lines ends after its last line and stays in its place',
  render: () => <><EveryClamp name={`${LONG_ACCENTS}, `.repeat(6).trim()} /><EveryClamp name="Ế" /></>,
  play: async ({ canvasElement }) => {
    await document.fonts.ready
    for (const [text, cut] of [[`${LONG_ACCENTS}, `.repeat(6).trim(), true], ['Ế', false]] as const) {
      for (const [part, name] of await clampsOf(canvasElement, text)) {
        const what = `${part}, ${cut ? 'long' : 'short'} text`
        const { paddingTop, marginTop, lineHeight, webkitLineClamp } = getComputedStyle(name)
        await expect(isCut(name), `${what}: is it cut`).toBe(cut)
        const lines = cut ? Number(webkitLineClamp) : 1
        const line = lineHeight === 'normal' ? NaN : parseFloat(lineHeight)
        const height = name.getBoundingClientRect().height
        const expected = parseFloat(paddingTop) + line * lines
        await expect(Math.abs(height - expected), `${what}: height ${height}px, expected ${expected}px including padding`).toBeLessThan(1)
        const place = () => [firstLineOf(name), ...[...name.parentElement!.children].filter(el => el !== name).map(boxOf), boxOf(name.parentElement!), boxOf(name.parentElement!.parentElement!)].join(', ')
        const now = place()
        name.style.paddingTop = '0px'
        name.style.marginTop = `${parseFloat(marginTop) + parseFloat(paddingTop)}px`
        const before = place()
        name.style.paddingTop = name.style.marginTop = ''
        await expect(now, `${what}: nothing moves or changes its size`).toBe(before)
        if (cut) continue
        for (const size of ['9px', '28px']) {
          Object.assign(name.style, { fontSize: size, lineHeight: '1.23' })
          await expect(isCut(name), `${what} in ${size}: is it cut`).toBe(false)
        }
        name.style.fontSize = name.style.lineHeight = ''
      }
    }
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
