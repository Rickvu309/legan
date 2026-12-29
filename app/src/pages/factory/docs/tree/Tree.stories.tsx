import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { STORY_NOW, atClock } from '../../../../design-system/testing/clock.ts'
import { getRoute } from '../../../../lib/router.ts'
import { getState, update } from '../../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../../StoryPage.tsx'
import { smallProject } from '../../home/storyRecords.ts'
import { standIn } from '../../api.ts'
import { dragInto } from './storyDrag.ts'

const meta = { title: 'Pages/Factory document tree', id: 'pages-factory-tree', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const now = atClock(STORY_NOW)

const treeIn = async (canvasElement: HTMLElement, name = 'Requirements') => {
  localStorage.removeItem('legan.tree.factory.invoices.requirement')
  return within(await within(canvasElement).findByRole('tree', { name }))
}
const names = (tree: ReturnType<typeof within>) => tree.getAllByRole('treeitem').map((row: HTMLElement) => row.getAttribute('aria-label')!.split(',')[0]!)
const made = () => getState().requirements!.filter(one => one.title === 'Untitled requirement')

export const AddInside: Story = {
  ...page('/requirement/REQ-1', { now }),
  name: 'Adding inside a requirement opens one new requirement there',
  play: async ({ canvasElement }) => {
    const tree = await treeIn(canvasElement)
    await userEvent.hover(await tree.findByRole('treeitem', { name: /^Payments/ }))
    await userEvent.dblClick(canvasElement.querySelector<HTMLElement>('[aria-label="Add inside Payments"]')!)
    const row = await tree.findByRole('treeitem', { name: /^Untitled requirement/ })
    await waitFor(() => expect(row).toHaveAttribute('aria-selected', 'true'))
    await expect(row).toHaveAttribute('aria-level', '3')
    await expect(made(), 'a double press makes one').toHaveLength(1)
    await expect(getRoute().path).toBe(`/requirement/${made()[0]!.key}`)
  },
}

const unreached = page('/requirement/REQ-1', { now, beforeEach: () => {
  standIn.reachable = false
  return () => { standIn.reachable = true }
} })

async function addUnreached(canvasElement: HTMLElement) {
  const tree = await treeIn(canvasElement)
  await userEvent.click(await tree.findByRole('button', { name: 'Add a feature' }))
  await waitFor(() => expect(screen.getByText('Legan can’t be reached, so it may not have been created')).toBeVisible())
  await expect(made()).toHaveLength(0)
  return tree
}

export const AddRefused: Story = {
  ...unreached,
  name: 'Adding while Legan can’t be reached says that it may not have been created',
  play: async ({ canvasElement }) => { await addUnreached(canvasElement) },
}

export const AddAgain: Story = {
  ...unreached,
  name: 'Adding while Legan can’t be reached, then again',
  play: async ({ canvasElement }) => {
    const tree = await addUnreached(canvasElement)
    standIn.reachable = true
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await expect(await tree.findByRole('treeitem', { name: /^Untitled requirement/ })).toBeVisible()
    await expect(made()).toHaveLength(1)
  },
}

export const Rename: Story = {
  ...page('/requirement/REQ-1', { now }),
  name: 'Renaming in the tree renames the open page',
  play: async ({ canvasElement }) => {
    const tree = await treeIn(canvasElement)
    const row = await tree.findByRole('treeitem', { name: /^Remind clients/ })
    row.focus()
    await userEvent.keyboard('{F2}Email before the due date{Enter}')
    await waitFor(() => expect(within(canvasElement).getByRole('textbox', { name: 'Requirement title' })).toHaveValue('Email before the due date'))
    await waitFor(() => expect(tree.getByRole('treeitem', { name: /^Email before the due date/ })).toHaveFocus())
  },
}

export const KeyboardMove: Story = {
  ...page('/requirement/REQ-1', { now }),
  name: 'Alt and an arrow move a requirement and keep the focus on it',
  play: async ({ canvasElement }) => {
    const tree = await treeIn(canvasElement)
    const row = await tree.findByRole('treeitem', { name: /^Who uses the portal/ })
    row.focus()
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')
    await waitFor(() => expect(names(tree).slice(0, 4)).toEqual(['Overview', 'Who uses the portal', 'Why clients pay late', 'What good looks like']))
    await waitFor(() => expect(tree.getByRole('treeitem', { name: /^Who uses the portal/ })).toHaveFocus())
  },
}

const inToast = () => within(document.querySelector<HTMLElement>('.toasts')!)
const rowOf = (tree: ReturnType<typeof within>, name: RegExp) => tree.findByRole('treeitem', { name })

export const DragUndo: Story = {
  ...page('/requirement/REQ-1', { now }),
  name: 'A dragged requirement says where it went, and Undo puts it back in its old place',
  play: async ({ canvasElement }) => {
    const tree = await treeIn(canvasElement)
    const row = await rowOf(tree, /^Pay part of an invoice/)
    const before = names(tree)
    await dragInto(row, await rowOf(tree, /^What good looks like/))
    await waitFor(() => expect(inToast().getByText('Moved into What good looks like')).toBeVisible())
    await waitFor(() => expect(names(tree)).not.toEqual(before))
    inToast().getByRole('button', { name: 'Undo' }).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(names(tree)).toEqual(before))
    await expect(tree.getByRole('treeitem', { name: /^Pay part of an invoice/ })).toHaveAttribute('aria-level', '3')
  },
}

export const DragBlueprintUndo: Story = {
  ...page('/blueprint/BP-1', { now }),
  name: 'A dragged blueprint has the same Undo',
  play: async ({ canvasElement }) => {
    localStorage.removeItem('legan.tree.factory.invoices.blueprint')
    const tree = await treeIn(canvasElement, 'Blueprints')
    const row = await rowOf(tree, /^Send reminders from an hourly job/)
    const before = names(tree)
    await dragInto(row, await rowOf(tree, /^Reminder ledger/))
    await waitFor(() => expect(inToast().getByText('Moved into Reminder ledger')).toBeVisible())
    await userEvent.click(inToast().getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(names(tree)).toEqual(before))
  },
}

export const DragRefused: Story = {
  ...page('/requirement/REQ-1', { now, beforeEach: () => {
    standIn.refusesEdits = true
    return () => { standIn.refusesEdits = false }
  } }),
  name: 'A move that can’t be saved says so and leaves the tree as it was',
  play: async ({ canvasElement }) => {
    const tree = await treeIn(canvasElement)
    const row = await rowOf(tree, /^Pay part of an invoice/)
    const before = names(tree)
    await dragInto(row, await rowOf(tree, /^What good looks like/))
    await waitFor(() => expect(inToast().getByText('Couldn’t move it. Try again.')).toBeVisible())
    await expect(names(tree)).toEqual(before)
    await expect(inToast().queryByRole('button', { name: 'Undo' })).toBeNull()
  },
}

export const ArchiveParent: Story = {
  ...page('/requirement/REQ-4', { now }),
  name: 'Archiving a parent keeps what is inside, and it can come back',
  play: async ({ canvasElement }) => {
    const tree = await treeIn(canvasElement)
    const parent = await tree.findByRole('treeitem', { name: /^Reminders/ })
    const before = names(tree)
    parent.focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }))
    await waitFor(() => expect(screen.getByText('Archived, 2 moved up')).toBeVisible())
    await waitFor(() => expect(tree.queryByRole('treeitem', { name: /^Reminders/ })).toBeNull())
    await expect(tree.getByRole('treeitem', { name: /^Turn reminders off/ })).toHaveAttribute('aria-level', '2')
    await userEvent.click(screen.getByRole('button', { name: 'Restore REQ-7' }))
    await waitFor(() => expect(names(tree)).toEqual(before))
  },
}

export const Counts: Story = {
  ...page('/requirement/REQ-4', { now }),
  name: 'A row says how many suggestions and comments are open',
  play: async ({ canvasElement }) => {
    const tree = await treeIn(canvasElement)
    await expect(await tree.findByRole('treeitem', { name: 'Remind clients before an invoice is due, Revision 2, 3 comments' })).toBeVisible()
    await expect(tree.getByRole('treeitem', { name: 'Turn reminders off for one client, Draft, 7 suggestions' })).toBeVisible()
  },
}

export const Attention: Story = {
  ...page('/blueprint/BP-1', { setup: () => {
    smallProject()
    update(s => ({ blueprints: s.blueprints!.map(one => one.key === 'BP-2' ? { ...one, approved: null } : one) }))
  } }),
  name: 'A blueprint that waits for a person says so, and one that is approved shows only its state',
  play: async ({ canvasElement }) => {
    const tree = await treeIn(canvasElement, 'Blueprints')
    const waits = await tree.findByRole('treeitem', { name: /, Draft, waiting for your approval$/ })
    await expect(waits.querySelector('.tree-status')).toBeVisible()
    const approved = tree.getByRole('treeitem', { name: /, Approved/ })
    await expect(approved.querySelector('.tree-state')).toBeVisible()
    await expect(approved.querySelector('.tree-status')).toBeNull()
  },
}

export const FilterByTitle: Story = {
  ...page('/requirement/REQ-1', { setup: smallProject }),
  name: 'The list in the sidebar is filtered by title, walked with the arrows, and Escape brings the tree back',
  play: async ({ canvasElement }) => {
    const side = within(await within(canvasElement).findByRole('complementary', { name: 'Factory' }))
    const total = side.getAllByRole('treeitem').filter(one => !one.classList.contains('tree-section')).length
    await userEvent.click(side.getByRole('button', { name: 'View and filter' }))
    await waitFor(() => expect(side.getByRole('textbox', { name: 'Filter by title' })).toHaveFocus())
    await userEvent.keyboard('remind')
    await expect(await side.findByRole('group', { name: 'Filtered' })).toHaveTextContent(`1 of ${total}, filtered by “remind”`)
    await userEvent.keyboard('{ArrowDown}')
    await expect(side.getByRole('link', { name: /^Remind clients/ })).toHaveFocus()
    await userEvent.keyboard('{ArrowUp}{Escape}')
    await waitFor(() => expect(side.getByRole('button', { name: 'View and filter' })).toHaveFocus())
    await expect(side.getByRole('tree', { name: 'Requirements' })).toBeVisible()
  },
}

export const OpensADocument: Story = {
  ...page('/factory/invoices/blueprints', { now }),
  name: 'Blueprints opens the first one',
  play: async ({ canvasElement }) => {
    localStorage.removeItem('legan.factory.open')
    const tree = await treeIn(canvasElement, 'Blueprints')
    await waitFor(() => expect(getRoute().path).toMatch(/^\/blueprint\/BP-\d+$/))
    await expect(tree.getByRole('treeitem', { selected: true })).toBeVisible()
  },
}

export const Empty: Story = {
  ...page('/factory/onboarding/requirements', { now }),
  name: 'No requirements yet',
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    await expect(await main.findByRole('heading', { name: 'No requirements yet' })).toBeVisible()
    await userEvent.click(main.getByRole('button', { name: 'Add an overview' }))
    await waitFor(() => expect(getRoute().path).toMatch(/^\/requirement\/REQ-\d+$/))
    await expect(made()[0]!.section).toBe('overview')
  },
}

export const EmptyBlueprints: Story = {
  ...page('/factory/onboarding/blueprints', { now }),
  name: 'No blueprints and no requirements yet',
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    await expect(await main.findByText('Start with a requirement. A blueprint is written for one or more of them.')).toBeVisible()
    await userEvent.click(main.getByRole('listitem').querySelector('button')!)
    await waitFor(() => expect(getRoute().path).toMatch(/^\/requirement\/REQ-\d+$/))
  },
}

const LONG = 'Nghĩa vụ báo cáo của khách hàng doanh nghiệp có vốn đầu tư nước ngoài trước ngày 31 tháng 3'

export const Many: Story = {
  ...page('/requirement/REQ-150', { now, setup: () => {
    const first = getState().requirements!.find(one => one.key === 'REQ-1')!
    update({ requirements: Array.from({ length: 200 }, (_, i) => ({
      ...first, id: `many-${i}`, key: `REQ-${i + 1}`, title: `${LONG} ${i + 1}`, order: i, section: i < 20 ? 'overview' as const : 'features' as const, parent: i % 5 ? `many-${i - i % 5}` : null,
    })) })
  } }),
  name: '200 long names',
  play: async ({ canvasElement }) => {
    const tree = await treeIn(canvasElement)
    const open = await tree.findByRole('treeitem', { selected: true })
    const side = canvasElement.querySelector('.side')!
    await waitFor(() => expect(open.getBoundingClientRect().bottom, 'the open one is in view').toBeLessThanOrEqual(side.getBoundingClientRect().bottom))
    await expect(side.scrollWidth, 'nothing pushes the sidebar wider').toBeLessThanOrEqual(side.clientWidth)
  },
}

export const List: Story = { ...page('/factory/invoices/requirements', { now }), name: 'Requirements' }

export const Phone: Story = {
  ...inFrame('pages-factory-tree--list', 390, 'Requirements at 390 px'),
  name: 'On a phone the list page is the tree, 390 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-tree--list', (found: Document) => found.querySelector('main [role=tree]'))
    const row = doc.querySelector('main [role=treeitem][aria-level="2"]')!
    await expect(row.getBoundingClientRect().height, 'large enough for a finger').toBeGreaterThanOrEqual(44)
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  },
}
