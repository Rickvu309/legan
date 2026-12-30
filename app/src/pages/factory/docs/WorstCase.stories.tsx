import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { smallProject } from '../home/storyRecords.ts'

const meta = { title: 'Pages/Factory document text, worst case', id: 'pages-factory-docs-worst-case', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const now = atClock(STORY_NOW)

const UNBROKEN = 'send_invoice_reminder_three_days_before_the_due_date_worker'

const noteIn = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('.doc-page .fac-note')].find(one => one.textContent.includes(UNBROKEN))

export const NoteWithAnUnbrokenName: Story = {
  ...page('/requirement/REQ-1', { now, setup: () => {
    smallProject()
    update(s => ({ blueprints: s.blueprints!.filter(one => one.key === 'BP-1').map(one => ({ ...one, title: UNBROKEN })) }))
  } }),
  name: 'The note beside the next step shows a blueprint name that has no place to break',
  play: async ({ canvasElement }) => {
    const note = await waitFor(() => {
      const found = noteIn(canvasElement)
      if (!found) throw new Error('The note is not there yet')
      return found
    })
    await expect(note.scrollWidth, 'nothing runs out of the note').toBeLessThanOrEqual(note.clientWidth)
  },
}

export const NoteWithAnUnbrokenNameAt320: Story = {
  ...inFrame('pages-factory-docs-worst-case--note-with-an-unbroken-name', 320, 'The note beside the next step at 320 px'),
  name: 'The same note at 320 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-docs-worst-case--note-with-an-unbroken-name', noteIn)
    const range = doc.createRange()
    range.selectNodeContents(noteIn(doc)!)
    await expect(range.getBoundingClientRect().right, 'the words end on screen').toBeLessThanOrEqual(320)
  },
}

const PARENTS = ['Cổng thông tin khách hàng doanh nghiệp có vốn đầu tư nước ngoài, năm tài chính 2026', 'Invoices', 'Reminders'] as const

export const DeepDocument: Story = {
  ...page('/requirement/REQ-1', { now, setup: () => {
    smallProject()
    update(s => {
      const open = s.requirements!.find(one => one.key === 'REQ-1')!
      const above = PARENTS.map((title, i) => ({ ...open, id: `above-${i}`, key: `REQ-9${i}`, title, parent: i ? `above-${i - 1}` : null }))
      return { requirements: [...above, { ...open, parent: 'above-2' }] }
    })
  } }),
  name: 'The documents behind the dots of a breadcrumb can be reached with the keyboard',
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    await expect(await main.findByRole('link', { name: PARENTS[2] })).toBeVisible()
    await expect(main.getByText('…').closest('a, button, [tabindex="0"]'), 'the dots take the focus').not.toBeNull()
    const opener = main.getByRole('button', { name: `Show 2 documents above ${PARENTS[2]}` })
    await expect(opener.closest('.crumb-item')!.getBoundingClientRect().right - opener.getBoundingClientRect().right, 'no gap after the dots').toBeLessThanOrEqual(8)
    opener.focus()
    await userEvent.keyboard('{Enter}')
    for (const name of PARENTS.slice(0, 2)) {
      const label = (await screen.findByRole('menuitem', { name })).querySelector('.menu-item-label')!
      await expect(label.scrollWidth, `${name} is not cut`).toBeLessThanOrEqual(label.clientWidth)
    }
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await expect(opener, 'Escape gives the focus back').toHaveFocus()
  },
}

const SAME = 'Khách hàng doanh nghiệp có thể tự tắt thư nhắc trong phần cài đặt của cổng thông tin'
const STALE = [`${SAME}, cho từng hóa đơn.`, `${SAME}, cho mọi hóa đơn.`] as const

export const StaleThatBeginAlike: Story = {
  ...page('/requirement/REQ-8', { now, setup: () => update(s => ({
    requirements: s.requirements!.map(one => one.key === 'REQ-8' ? { ...one, body: one.body.map(block => block.id === 'o1' || block.id === 'o4' ? { ...block, text: 'Finance decides.' } as typeof block : block) } : one),
    factorySuggestions: s.factorySuggestions!.map((one, first) => first ? one : { ...one, changes: one.changes.map(change => {
      const text = { 'chg-1': STALE[0], 'chg-2': STALE[1] }[change.id]
      return text && change.part === 'body' && change.after ? { ...change, after: { ...change.after, text } as typeof change.after } : change
    }) }),
  })) }),
  name: 'Two changes for older text that begin alike have different Reject buttons for a screen reader',
  play: async ({ canvasElement }) => {
    const list = within(await within(canvasElement).findByRole('region', { name: 'Written for older text' }))
    for (const text of STALE) await expect(list.getByText(text)).toBeVisible()
    const names = list.getAllByRole('button', { name: /^Reject/ }).map(one => one.getAttribute('aria-label') ?? one.textContent)
    await expect(names).toHaveLength(2)
    await expect(new Set(names).size, 'each button has its own name').toBe(2)
  },
}

export const NumbersInOrder: Story = {
  ...page('/requirement/REQ-1', { now, setup: () => {
    smallProject()
    const [first] = getState().requirements!
    update({ requirements: [10, 2, 1].map((n, i) => ({ ...first!, id: i ? `phase-${n}` : first!.id, key: i ? `REQ-${n + 50}` : first!.key, title: `Giai đoạn ${n}`, order: i })) })
  } }),
  name: 'A–Z lists numbered names in the order of their numbers',
  play: async ({ canvasElement }) => {
    const side = within(await within(canvasElement).findByRole('complementary', { name: 'Factory' }))
    await userEvent.click(await side.findByRole('button', { name: 'View and filter' }))
    await userEvent.click(await side.findByRole('tab', { name: 'A–Z' }))
    const found = await side.findByRole('navigation', { name: 'Found' })
    await expect(within(found).getAllByRole('link').map(one => one.textContent.trim())).toEqual(['Giai đoạn 1', 'Giai đoạn 2', 'Giai đoạn 10'])
  },
}

const MANY = 200

const manyOrders = () => {
  smallProject()
  update(s => {
    const like = s.workOrders!.find(one => one.key === 'WO-2')!
    const kept = s.factoryRevisions!.find(one => one.of === 'rqm-1')!
    return {
      workOrders: Array.from({ length: MANY }, (_, i) => ({ ...like, id: `many-${i}`, key: `WO-${i + 100}`, title: `Invoice step ${i + 1}`, createdAt: new Date(Date.UTC(2027, 0, 10) + i * 60_000).toISOString() })),
      factoryRevisions: [...s.factoryRevisions!.filter(one => one.of !== 'rqm-1'), ...Array.from({ length: 30 }, (_, i) => ({ ...kept, id: `rqm-1:${i + 1}`, n: i + 1 }))],
    }
  })
}

const paneOf = async (canvasElement: HTMLElement, name: string) => {
  const beside = within(await within(canvasElement).findByRole('group', { name: 'Beside the text' }))
  await userEvent.click(beside.getByRole('button', { name }))
  return within(await within(canvasElement).findByRole('complementary', { name }))
}

export const ManyRelations: Story = {
  ...page('/requirement/REQ-1', { now, setup: manyOrders }),
  name: '200 work orders start short in Relations, and Show all beside the text opens all of them',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const pane = await paneOf(canvasElement, 'Relations')
    await expect(pane.getAllByRole('link', { name: /WO-\d+/ }).length).toBeLessThanOrEqual(20)
    await waitFor(() => expect(pane.getByRole('button', { name: `Show all ${MANY}` })).toBeVisible())
    await userEvent.click(within(canvas.getByRole('group', { name: 'Beside the text' })).getByRole('button', { name: 'Relations' }))
    await userEvent.click(within(await canvas.findByRole('region', { name: 'Work orders' })).getByRole('button', { name: /Show all \d+/ }))
    const all = within(await canvas.findByRole('complementary', { name: 'Relations' }))
    await waitFor(() => expect(all.getAllByRole('link', { name: /WO-\d+/ })).toHaveLength(MANY))
  },
}

export const ManyInHistory: Story = {
  ...page('/requirement/REQ-1', { now, setup: manyOrders }),
  name: 'A long history starts with what is newest, and the rest is one press away',
  play: async ({ canvasElement }) => {
    const pane = await paneOf(canvasElement, 'History')
    await expect(pane.getAllByText(/^Revision \d+$/).length).toBeLessThanOrEqual(20)
    await waitFor(() => expect(pane.getByRole('button', { name: 'See all versions' })).toBeVisible())
    const added = () => pane.getAllByText(/added WO-\d+/)
    await expect(added().length).toBeLessThanOrEqual(20)
    await expect(added().at(-1), 'the newest one is there').toHaveTextContent(`added WO-${MANY + 99}`)
    await userEvent.click(pane.getByRole('button', { name: /^Show all 2\d\d$/ }))
    await waitFor(() => expect(added()).toHaveLength(MANY))
  },
}
