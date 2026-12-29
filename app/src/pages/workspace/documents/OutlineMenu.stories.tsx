import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, reset, subscribe, update } from '../../../lib/store.ts'
import { pageParameters } from '../../StoryPage.tsx'
import { DocPage } from './index.ts'
import { scrollerOf } from './scroller.ts'
import type { Block, HeadingBlock } from '../../../../../shared/index.ts'

const meta = {
  title: 'Pages/Outline menu',
  id: 'pages-outline-menu',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Play = NonNullable<Story['play']>

const HEADINGS = ['Where the kiosk stands', 'What changed in December', 'What the regulars told us', 'Stock and waste', 'Staffing', 'Next steps']
const MANY = [...HEADINGS, 'Prices', 'Suppliers', 'Cleaning', 'Opening hours', 'Weather', 'Open questions']
const LINES = [
  'Morning sales held at 410 cups a day through November, with the queue peaking at 7:40 on most weekdays.',
  'Two school holidays moved the morning peak to 9:15, and card payments passed cash for the first time.',
  'Most regulars want a loyalty stamp that works on the phone, and several asked for a smaller cup before 8:00.',
  'Pastry waste fell from 14 to 9 items a day after the later delivery slot, and milk orders now follow the forecast.',
]

function addNotes(id: string, headings: string[], { reader = false, levels = {} }: { reader?: boolean; levels?: Record<number, HeadingBlock['level']> } = {}) {
  const me = getState().session.me
  let n = 0
  const block = (type: 'h' | 'p', text: string) => ({ id: `${id}-${++n}`, type, text }) as Block
  const body: Block[] = headings.flatMap((heading, i) => [{ ...block('h', heading), ...(levels[i] && { level: levels[i] }) }, ...LINES.map(line => block('p', line))])
  update(s => ({ documents: [{
    id, title: 'Riverside kiosk field notes', owner: reader ? 'someone-else' : me, access: reader ? [{ person: me, role: 'Can view' }] : undefined,
    pinned: false, body, team: 'mkt', visibility: 'Advisory',
    revision: 1, revisions: [{ n: 1, who: me, date: 'Jan 15, 2027', body }], updated: 'Jan 15', group: 'week', touched: Date.now(),
  }, ...s.documents] }))
}

function OnPage({ id, setup }: { id: string; setup: () => void }) {
  useState(() => {
    reset()
    update(s => ({ session: { ...s.session, signedIn: true } }))
    setup()
  })
  return (
    <div style={{ display: 'flex', height: '100dvh', background: 'var(--shell)' }}>
      <div className="story-page" style={{ display: 'flex', flex: 1, minWidth: 0 }}>
        <DocPage documentId={id} params={{ id }} query={{}} />
      </div>
    </div>
  )
}

const DOC = 'outline-notes'
const page = (headings = HEADINGS, options?: Parameters<typeof addNotes>[2]) => () => <OnPage id={DOC} setup={() => addNotes(DOC, headings, options)} />

const settle = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))

const at = (width: number, play: Play): Play => async context => {
  const box = context.canvasElement.querySelector<HTMLElement>('.story-page')!
  const was = box.style.flex
  box.style.flex = `0 1 ${width}px`
  await settle()
  try {
    await expect(Math.round(box.getBoundingClientRect().width), 'story page width').toBeLessThanOrEqual(width)
    await play(context)
  } finally {
    box.style.flex = was
    await settle()
  }
}

async function openOptions(canvasElement: HTMLElement) {
  const c = within(canvasElement)
  await c.findAllByText(LINES[0]!)
  await userEvent.click(await c.findByRole('button', { name: 'Document options' }))
  return screen.findByRole('menu', { name: 'Document options' })
}

async function closeMenus() {
  await userEvent.keyboard('{Escape}')
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
}

async function noOutline(canvasElement: HTMLElement, why: string) {
  const menu = await openOptions(canvasElement)
  await expect(within(menu).queryByRole('menuitem', { name: 'Outline' }), why).toBeNull()
  await closeMenus()
}

async function openOutline(canvasElement: HTMLElement) {
  const menu = await openOptions(canvasElement)
  const item = await within(menu).findByRole('menuitem', { name: 'Outline' })
  await userEvent.click(item)
  return screen.findByRole('menu', { name: 'Outline' })
}

async function jumpsToThird(canvasElement: HTMLElement, headings = HEADINGS) {
  const outline = await openOutline(canvasElement)
  const items = within(outline).getAllByRole('menuitem')
  await expect(items.map(item => item.textContent), 'the outline lists the headings in order').toEqual(headings)
  for (const item of items) {
    const label = item.querySelector('.menu-item-label')!
    const css = getComputedStyle(label)
    await expect(css.whiteSpace === 'nowrap' || getComputedStyle(item).whiteSpace === 'nowrap', `"${item.textContent}" stays on one line`).toBe(true)
    await expect(css.textOverflow, `"${item.textContent}" ends in an ellipsis when cut`).toBe('ellipsis')
  }
  const trigger = within(canvasElement).getByRole('button', { name: 'Document options' })
  await userEvent.click(items[2]!)
  await waitFor(() => expect(screen.queryByRole('menu'), 'the menus close').toBeNull())
  await waitFor(() => expect(document.activeElement, 'focus returns from the menu').not.toBe(document.body))
  await settle()
  const heading = canvasElement.querySelector(`[data-block="${DOC}-${2 * (LINES.length + 1) + 1}"]`)!
  await expect(heading.textContent).toBe(headings[2])
  const pane = scrollerOf(heading)!
  const top = heading.getBoundingClientRect().top
  const paneTop = pane.getBoundingClientRect().top
  const sticky = Math.max(paneTop, ...[...pane.querySelectorAll('*')].filter(el => getComputedStyle(el).position === 'sticky' && el.getBoundingClientRect().height > 0).map(el => el.getBoundingClientRect().bottom))
  await expect(pane.scrollTop, 'the page scrolled to the heading').toBeGreaterThan(0)
  await expect(top, `the heading's top sits below the sticky header (${Math.round(sticky)})`).toBeGreaterThanOrEqual(sticky - 0.5)
  await expect(heading.getBoundingClientRect().bottom, 'the heading is in view').toBeLessThanOrEqual(pane.getBoundingClientRect().bottom)
  await expect(top - paneTop, 'the heading sits near the top, as the rail leaves it').toBeLessThanOrEqual(80)
  await expect(trigger).toBeVisible()
}

export const OutlineAt390: Story = {
  name: 'Outline, in Document options at 390px, jumps to a heading',
  render: page(),
  play: at(390, async ({ canvasElement }) => jumpsToThird(canvasElement)),
}

export const OutlineOpenAt390: Story = {
  name: 'Outline, open in Document options at 390px',
  render: page(),
  play: at(390, async ({ canvasElement }) => {
    const outline = await openOutline(canvasElement)
    await expect(within(outline).getAllByRole('menuitem').map(item => item.textContent)).toEqual(HEADINGS)
  }),
}

export const OutlineAt320: Story = {
  name: 'Outline, in Document options at 320px, jumps to a heading',
  render: page(),
  play: at(320, async ({ canvasElement }) => jumpsToThird(canvasElement)),
}

export const OutlineReaderAt390: Story = {
  name: 'Outline, a reader gets it at 390px',
  render: page(HEADINGS, { reader: true }),
  play: at(390, async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('textbox', { name: 'Title' })).toHaveAttribute('readonly')
    await jumpsToThird(canvasElement)
  }),
}

export const OutlineManyAt390: Story = {
  name: 'Outline, more than ten headings get a search field',
  render: page(MANY),
  play: at(390, async ({ canvasElement }) => {
    const outline = await openOutline(canvasElement)
    await expect(within(outline).getAllByRole('menuitem')).toHaveLength(MANY.length)
    const field = await screen.findByRole('textbox', { name: /search|filter|find/i })
    await userEvent.type(field, 'Sup')
    await waitFor(() => expect(within(screen.getByRole('menu', { name: 'Outline' })).getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Suppliers']))
    await closeMenus()
  }),
}

export const OutlineFewAt390: Story = {
  name: 'Outline, ten headings or fewer get no search field',
  render: page(),
  play: at(390, async ({ canvasElement }) => {
    const outline = await openOutline(canvasElement)
    await expect(within(outline).getAllByRole('menuitem')).toHaveLength(HEADINGS.length)
    await expect(screen.queryByRole('textbox', { name: /search|filter|find/i })).toBeNull()
    await closeMenus()
  }),
}

export const OutlineLevelsAt390: Story = {
  name: 'Outline, a smaller heading is indented under its section',
  render: page(HEADINGS, { levels: { 1: 3, 2: 3 } }),
  play: at(390, async ({ canvasElement }) => {
    const outline = await openOutline(canvasElement)
    const starts = within(outline).getAllByRole('menuitem').map(item => item.querySelector('.menu-item-label')!.getBoundingClientRect().left)
    await expect(starts[1], 'a level-3 heading starts further in').toBeGreaterThan(starts[0]! + 4)
    await expect(Math.abs(starts[2]! - starts[1]!), 'headings of one level line up').toBeLessThanOrEqual(0.5)
    await expect(Math.abs(starts[3]! - starts[0]!), 'the next section heading lines up with the first').toBeLessThanOrEqual(0.5)
    await closeMenus()
  }),
}

async function withoutCheckVisibility(canvasElement: HTMLElement) {
  const anchor = await waitFor(() => {
    const found = canvasElement.querySelector('.dr-anchor')
    if (!found) throw new Error('the rail anchor')
    return found
  })
  Object.defineProperty(anchor, 'checkVisibility', { value: undefined, configurable: true })
  return () => delete (anchor as Partial<Element>).checkVisibility
}

export const OutlineWithoutCheckVisibilityAt390: Story = {
  name: 'Outline, Document options opens where checkVisibility is missing, at 390px',
  render: page(),
  play: at(390, async ({ canvasElement }) => {
    const restore = await withoutCheckVisibility(canvasElement)
    try {
      const menu = await openOptions(canvasElement)
      await waitFor(() => expect(within(menu).getByRole('menuitem', { name: /^Move to/ })).toBeVisible())
      await waitFor(() => expect(within(menu).getByRole('menuitem', { name: 'Outline' })).toBeVisible())
      await closeMenus()
    } finally {
      restore()
    }
  }),
}

export const OutlineWithoutCheckVisibilityWide: Story = {
  name: 'Outline, Document options opens without Outline where checkVisibility is missing and the rail shows',
  render: page(),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('navigation', { name: 'Document outline' })).toBeVisible()
    const restore = await withoutCheckVisibility(canvasElement)
    try {
      const menu = await openOptions(canvasElement)
      await waitFor(() => expect(within(menu).getByRole('menuitem', { name: /^Move to/ })).toBeVisible())
      await expect(within(menu).queryByRole('menuitem', { name: 'Outline' }), 'the rail is the outline on a wide page').toBeNull()
      await closeMenus()
    } finally {
      restore()
    }
  },
}

export const OutlineWide: Story = {
  name: 'Outline, not in Document options while the rail shows',
  render: page(),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('navigation', { name: 'Document outline' })).toBeVisible()
    await noOutline(canvasElement, 'the rail is the outline on a wide page')
  },
}

export const OutlineOneHeadingAt390: Story = {
  name: 'Outline, not offered for one heading',
  render: page(HEADINGS.slice(0, 1)),
  play: at(390, async ({ canvasElement }) => noOutline(canvasElement, 'one heading needs no outline')),
}

export const OutlineDrilledAt390: Story = {
  name: 'Outline, on a 390px window, replaces Document options with a back row',
  render: page(),
  play: at(390, async ({ canvasElement }) => {
    const own = Object.getOwnPropertyDescriptor(window, 'innerWidth')
    Object.defineProperty(window, 'innerWidth', { configurable: true, get: () => 390 })
    window.dispatchEvent(new Event('resize'))
    try {
      const trigger = within(canvasElement).getByRole('button', { name: 'Document options' })
      const outline = await openOutline(canvasElement)
      await expect(screen.queryByRole('menu', { name: 'Document options' }), 'the outline replaces Document options').toBeNull()
      const back = within(outline).getByRole('menuitem', { name: 'Outline, back to Document options' })
      await waitFor(() => expect(back).toBeVisible())
      const items = within(outline).getAllByRole('menuitem').filter(item => item !== back)
      await expect(items.map(item => item.textContent), 'the outline lists the headings in order').toEqual(HEADINGS)
      await expect(outline).toHaveFocus()
      await expect(outline).toHaveAttribute('aria-activedescendant', items[0]!.id)
      await userEvent.click(items[2]!)
      await waitFor(() => expect(screen.queryByRole('menu'), 'the menu closes').toBeNull())
      await settle()
      const heading = canvasElement.querySelector(`[data-block="${DOC}-${2 * (LINES.length + 1) + 1}"]`)!
      await expect(heading.textContent).toBe(HEADINGS[2])
      await waitFor(() => expect(heading, 'focus moves to the heading, as the rail jump does').toHaveFocus())
      await expect(trigger).toBeVisible()
      const pane = scrollerOf(heading)!
      await expect(pane.scrollTop, 'the page scrolled to the heading').toBeGreaterThan(0)
      await expect(heading.getBoundingClientRect().top - pane.getBoundingClientRect().top, 'the heading sits near the top').toBeLessThanOrEqual(80)
      const again = await openOutline(canvasElement)
      await waitFor(() => expect(within(again).getByRole('menuitem', { name: 'Outline, back to Document options' })).toBeVisible())
    } finally {
      if (own) Object.defineProperty(window, 'innerWidth', own)
      else delete (window as { innerWidth?: number }).innerWidth
      window.dispatchEvent(new Event('resize'))
    }
  }),
}

export const OutlineRailShowsLevels: Story = {
  name: 'Outline rail, sub-headings sit under their heading',
  render: page(HEADINGS, { levels: { 0: 1, 1: 2, 2: 3, 3: 1 } }),
  play: async ({ canvasElement }) => {
    const rail = within(await within(canvasElement).findByRole('navigation', { name: 'Document outline' }))
    const trigger = rail.getByRole('button', { name: 'Open table of contents' })
    const starts = [...trigger.children].slice(0, 4).map(tick => parseFloat(getComputedStyle(tick, '::after').left))
    await expect(starts, 'each level starts its tick 2px further in').toEqual([0, 2, 4, 0])
    trigger.focus()
    await userEvent.keyboard('{Enter}')
    const inset = (name: string) => parseFloat(getComputedStyle(rail.getByRole('button', { name })).paddingLeft)
    await waitFor(() => expect(rail.getByRole('button', { name: HEADINGS[0]! })).toBeVisible())
    await expect(HEADINGS.slice(0, 4).map(inset), 'each level is indented 8px').toEqual([12, 20, 28, 12])
  },
}

export const OutlineRailRestsOnTextEdits: Story = {
  name: 'Outline rail, an edit to the text does not measure the headings again',
  render: page(),
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('navigation', { name: 'Document outline' })
    await settle()
    let reads = 0
    for (const heading of canvasElement.querySelectorAll<HTMLElement>('.wx-h[data-block]')) {
      const measure = heading.getBoundingClientRect.bind(heading)
      heading.getBoundingClientRect = () => { reads++; return measure() }
    }
    const edit = (id: string, text: string) => update(s => ({ documents: s.documents.map(d => (d.id === DOC ? { ...d, body: d.body!.map(b => (b.id === id ? { ...b, text } as Block : b)) } : d)) }))
    edit(`${DOC}-2`, 'Morning sales held at 415 cups a day.')
    await waitFor(() => expect(within(canvasElement).getByText('Morning sales held at 415 cups a day.')).toBeVisible())
    await settle()
    await expect(reads, 'heading positions read after a text edit').toBe(0)
  },
}

export const OutlineRailFollowsTyping: Story = {
  name: 'Outline rail, a heading shows as it is typed, before the text is saved',
  render: page(),
  play: async ({ canvasElement }) => {
    const nav = await within(canvasElement).findByRole('navigation', { name: 'Document outline' })
    await userEvent.hover(nav)
    const listed = () => [...nav.querySelectorAll('.dr-list button')].map(button => button.textContent)
    await waitFor(() => expect(listed()).toEqual(HEADINGS))
    const stored = () => getState().documents.find(d => d.id === DOC)!.body!.filter((b): b is HeadingBlock => b.type === 'h').map(b => b.text)
    let atSave: { stored: string[]; listed: (string | null)[] } | null = null
    const stop = subscribe(() => { if (!atSave && stored()[1] !== HEADINGS[1]) atSave = { stored: stored(), listed: listed() } })
    try {
      const heading = canvasElement.querySelector<HTMLElement>(`[data-block="${DOC}-${LINES.length + 2}"]`)!
      await expect(heading).toHaveTextContent(HEADINGS[1]!)
      heading.focus()
      getSelection()!.selectAllChildren(heading)
      getSelection()!.collapseToEnd()
      await userEvent.keyboard(' too')
      await waitFor(() => expect(atSave, 'the text is saved').not.toBeNull(), { timeout: 4000 })
      await expect(atSave!.listed, 'at the moment of the save the outline already had the words').toEqual(atSave!.stored)
      await waitFor(() => expect(listed()[1]).toBe(HEADINGS[1] + ' too'))
    } finally {
      stop()
    }
  },
}
