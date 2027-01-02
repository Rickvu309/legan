import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Requirement } from '../../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { fakeSaveState, showSaveState } from '../../../lib/remote/testing/saveState.ts'
import { getRoute } from '../../../lib/router.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { standIn } from '../api.ts'

const meta = {
  title: 'Pages/Factory',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const now = atClock(STORY_NOW)

const withServer = (change: Partial<typeof standIn>) => () => {
  const before = { ...standIn }
  Object.assign(standIn, change)
  return () => { Object.assign(standIn, before) }
}

const inToast = () => within(document.querySelector<HTMLElement>('.toasts')!)
const saved = (key: string) => getState().requirements?.find(r => r.key === key)
const change = (key: string, fields: Partial<Requirement>) => patch('requirements', saved(key)!.id, fields)
const titleOf = (canvasElement: HTMLElement) => within(canvasElement).findByRole('textbox', { name: 'Requirement title' })

const framed = (id: string, width: number, title: string): Story => ({
  ...inFrame(id, width, title),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, (found: Document) => found.querySelector('.doc-column, .ni'))
    await waitFor(() => expect(doc.getAnimations().filter(a => a.playState === 'running')).toHaveLength(0), { timeout: 5000 })
  },
})

async function openComposer(canvasElement: HTMLElement) {
  await userEvent.click((await within(canvasElement).findAllByRole('button', { name: 'New requirement' }))[0]!)
  const dialog = within(await screen.findByRole('dialog', { name: 'New requirement' }))
  await waitFor(() => expect(dialog.getByRole('textbox', { name: 'Requirement title' })).toHaveFocus())
  return dialog
}

export const FactoryRequirements: Story = {
  ...page('/requirement/REQ-1', { now }),
  name: 'Requirements, one after the other',
  play: async ({ canvasElement }) => {
    await titleOf(canvasElement)
    await userEvent.keyboard('j')
    await waitFor(() => expect(getRoute().path).toBe('/requirement/REQ-8'))
    await userEvent.keyboard('k')
    await waitFor(async () => expect(await titleOf(canvasElement)).toHaveValue('Remind clients before an invoice is due'))
  },
}

export const FactoryRequirementsEmpty: Story = {
  ...page('/factory/onboarding/requirements', { now }),
  name: 'Requirements, none yet',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('No requirements yet')).toBeVisible()
  },
}

const LONG = 'Nghĩa vụ báo cáo của khách hàng doanh nghiệp có vốn đầu tư nước ngoài trước ngày 31 tháng 3 '.repeat(3).trim()

export const FactoryNewRequirement: Story = {
  ...page('/factory/onboarding/requirements', { now }),
  name: 'New requirement',
  play: async ({ canvasElement }) => {
    const dialog = await openComposer(canvasElement)
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await expect(dialog.getByRole('textbox', { name: 'Requirement title' })).toHaveAttribute('aria-invalid', 'true')
    await userEvent.keyboard('Nhắc khách hàng{Enter}Clients forget.{Enter}- By email')
    await userEvent.click(dialog.getByRole('textbox', { name: 'Add a criterion' }))
    await userEvent.paste('- One email per client\n- Nothing on a holiday')
    await userEvent.keyboard('{Enter}In Vietnamese')
    await userEvent.click(dialog.getByRole('button', { name: 'Create requirement' }))
    await waitFor(() => expect(screen.getByText(/^REQ-\d+ created$/)).toBeVisible())
    await expect(await titleOf(canvasElement)).toHaveValue('Nhắc khách hàng')
    const made = getState().requirements!.find(r => r.title === 'Nhắc khách hàng')!
    await expect(made.criteria.map(c => c.text)).toEqual(['One email per client', 'Nothing on a holiday', 'In Vietnamese'])
    await expect(made.body.map(b => b.type)).toEqual(['p', 'li'])
  },
}

export const FactoryNewRequirementRefused: Story = {
  ...page('/factory/onboarding/requirements', { now, beforeEach: withServer({ reachable: false }) }),
  name: 'New requirement, Legan can’t be reached',
  play: async ({ canvasElement }) => {
    const dialog = await openComposer(canvasElement)
    await userEvent.keyboard('Remind clients{Enter}Clients forget.')
    await userEvent.click(dialog.getByRole('button', { name: 'Create requirement' }))
    await expect(await dialog.findByRole('alert')).toHaveTextContent('Legan can’t be reached. Your text is kept here.')
    await expect(dialog.getByRole('textbox', { name: 'Description' })).toHaveValue('Clients forget.')
    await expect(dialog.getByRole('button', { name: 'Try again' })).toBeEnabled()
  },
}

export const FactoryNewRequirementRefusedDark: Story = { ...FactoryNewRequirementRefused, name: 'New requirement, Legan can’t be reached, dark', globals: { theme: 'dark' } }

export const FactoryNewRequirementNarrow: Story = { ...framed('pages--factory-new-requirement-refused', 390, 'New requirement at 390 px'), name: 'New requirement, 390 px' }

export const FactoryNewRequirementKept: Story = {
  ...page('/factory/onboarding/requirements', { now }),
  name: 'New requirement, closed and opened again',
  play: async ({ canvasElement }) => {
    await openComposer(canvasElement)
    await userEvent.keyboard('Half a thought')
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const again = await openComposer(canvasElement)
    await expect(again.getByRole('textbox', { name: 'Requirement title' })).toHaveValue('Half a thought')
  },
}

export const FactoryRequirement: Story = {
  ...page('/requirement/REQ-1', { now }),
  name: 'Requirement',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const title = await titleOf(canvasElement)
    await userEvent.click(title)
    await userEvent.keyboard('{Control>}a{/Control}Remind every client')
    await waitFor(() => expect(saved('REQ-1')?.title).toBe('Remind every client'), { timeout: 3000 })
    await expect(await canvas.findByText('Saved')).toBeVisible()
    await expect(canvas.getByText('BP-1 was approved with revision 2')).toBeVisible()
    await userEvent.click(canvas.getByRole('textbox', { name: 'Criterion 1' }))
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
    await waitFor(() => expect(saved('REQ-1')?.criteria.map(c => c.id)).toEqual(['c2', 'c1', 'c3', 'c4']), { timeout: 3000 })
    await userEvent.click(canvas.getByRole('button', { name: 'Remove criterion 4' }))
    await userEvent.click(await inToast().findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(saved('REQ-1')?.criteria).toHaveLength(4), { timeout: 3000 })
  },
}

export const FactoryRequirementEdited: Story = { ...page('/requirement/REQ-2', { now }), name: 'Requirement, edited since it was approved' }

export const FactoryRequirementEditedDark: Story = { ...FactoryRequirementEdited, name: 'Requirement, edited since it was approved, dark', globals: { theme: 'dark' } }

export const FactoryRequirementNarrow: Story = { ...framed('pages--factory-requirement-edited', 390, 'Requirement at 390 px'), name: 'Requirement, 390 px' }

export const FactoryRequirementSmallest: Story = { ...framed('pages--factory-requirement-edited-dark', 320, 'Requirement at 320 px'), name: 'Requirement, 320 px, dark' }

export const FactoryRequirementNew: Story = { ...page('/requirement/REQ-3', { now }), name: 'Requirement, only a title' }

export const FactoryRequirementDraftHistory: Story = {
  ...page('/requirement/REQ-3', { now }),
  play: async ({ canvasElement }) => {
    await expect(getState().requirements!.find(r => r.key === 'REQ-3')?.revision).toBeNull()
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Requirement options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'See history' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'History for REQ-3' })).toBeVisible())
  },
}

export const FactoryRequirementLong: Story = {
  ...page('/requirement/REQ-1', { now, setup: () => change('REQ-1', { title: LONG, criteria: [{ id: 'a', text: 'x'.repeat(400) }, { id: 'b', text: LONG }] }) }),
  name: 'Requirement, long unbroken text',
  play: async ({ canvasElement }) => {
    await titleOf(canvasElement)
    const body = canvasElement.querySelector('.doc-scroll')!
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
  },
}

export const FactoryRequirementNotSaved: Story = {
  ...page('/requirement/REQ-1', { now, beforeEach: withServer({ refusesEdits: true }) }),
  name: 'Requirement, not saved',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await titleOf(canvasElement))
    await userEvent.keyboard('{End} and say when')
    await expect(await canvas.findByText('Not saved', {}, { timeout: 3000 })).toBeVisible()
    await expect(await titleOf(canvasElement)).toHaveValue('Remind clients before an invoice is due and say when')
    await expect(canvas.getByRole('button', { name: 'Try again' })).toBeVisible()
  },
}

export const FactoryRequirementTryAgain: Story = {
  ...FactoryRequirementNotSaved,
  name: 'Requirement, not saved, then saved',
  play: async context => {
    await FactoryRequirementNotSaved.play!(context)
    standIn.refusesEdits = false
    await userEvent.click(within(context.canvasElement).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(saved('REQ-1')?.title).toBe('Remind clients before an invoice is due and say when'))
  },
}

export const FactoryRequirementOffline: Story = {
  ...page('/requirement/REQ-1', { now, beforeEach: () => showSaveState(fakeSaveState({ online: false, waiting: 0 })) }),
  name: 'Requirement, offline',
  play: async ({ canvasElement }) => {
    await userEvent.click(await titleOf(canvasElement))
    await userEvent.keyboard('{End} soon{Enter}')
    await within(canvasElement).findByText('Offline. Changes will save when you reconnect.', {}, { timeout: 6000 })
    await expect(await titleOf(canvasElement)).toHaveValue('Remind clients before an invoice is due soon')
    await expect(saved('REQ-1')?.title).toBe('Remind clients before an invoice is due')
  },
}

export const FactoryRequirementTwoTabs: Story = {
  ...page('/requirement/REQ-1', { now }),
  name: 'Requirement, changed in another tab',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await titleOf(canvasElement))
    await userEvent.keyboard('{End} by email')
    change('REQ-1', { title: 'Changed in the other tab' })
    const choice = within(await canvas.findByRole('alert', {}, { timeout: 3000 }))
    await expect(choice.getByText('REQ-1 was also changed somewhere else')).toBeVisible()
    await expect(await titleOf(canvasElement)).toHaveValue('Remind clients before an invoice is due by email')
    await expect(saved('REQ-1')?.title).toBe('Changed in the other tab')
  },
}

export const FactoryRequirementTitleByOther: Story = {
  ...page('/requirement/REQ-1', { now }),
  name: 'Requirement, title changed by someone else while the cursor is in it',
  play: async ({ canvasElement }) => {
    await userEvent.click(await titleOf(canvasElement))
    change('REQ-1', { title: 'Remind clients a week before an invoice is due' })
    await waitFor(async () => expect(await titleOf(canvasElement)).toHaveValue('Remind clients a week before an invoice is due'))
  },
}

export const FactoryRequirementTooLong: Story = {
  ...page('/requirement/REQ-1', { now }),
  name: 'Requirement, a title too long to save',
  play: async ({ canvasElement }) => {
    await userEvent.click(await titleOf(canvasElement))
    await userEvent.paste('word '.repeat(70))
    await expect(await within(canvasElement).findByText(/The title is too long to save/, {}, { timeout: 3000 })).toBeVisible()
    await expect(saved('REQ-1')?.title).toBe('Remind clients before an invoice is due')
  },
}

export const FactoryRequirementArchived: Story = {
  ...page('/requirement/REQ-3', { now }),
  name: 'Requirement, archived and restored',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await titleOf(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Requirement options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Archive/ }))
    await waitFor(() => expect(screen.getByText('REQ-3 archived')).toBeVisible())
    await waitFor(() => expect(canvas.queryByRole('treeitem', { name: /^Xuất bảng/ })).toBeNull())
    await userEvent.click(inToast().getByRole('button', { name: 'Undo' }))
    await expect(await canvas.findByRole('treeitem', { name: /^Xuất bảng/ })).toBeVisible()
  },
}

export const FactoryRequirementArchivedPage: Story = { ...page('/requirement/REQ-3', { now, setup: () => change('REQ-3', { archivedAt: '2027-01-12T03:00:00.000Z' }) }), name: 'Requirement, archived' }

export const FactoryRequirementProjectDeleted: Story = {
  ...page('/requirement/REQ-1', { now, setup: () => update(s => ({ projects: s.projects.filter(p => p.id !== 'invoices') })) }),
  name: 'Requirement, its project was deleted',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('This project was deleted')).toBeVisible()
  },
}

export const FactoryRequirementNotFound: Story = {
  ...page('/requirement/REQ-99', { now }),
  name: 'Requirement, not found',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Requirement not found')).toBeVisible()
  },
}

export const FactoryRequirementLeftText: Story = {
  ...page('/requirement/REQ-99', {
    now,
    setup: () => {
      const before = [{ id: 'b1', type: 'p', text: 'A line somebody else wrote.' }]
      const mine = { title: 'Remind clients twice', body: [...before, { id: 'b2', type: 'p', text: 'The second reminder goes out a week later.' }] }
      update(s => ({ composerDrafts: { ...s.composerDrafts, 'factory:edit:requirements:gone': JSON.stringify({ mine, base: { title: 'Remind clients', body: before }, key: 'REQ-99' }) } }))
    },
  }),
  name: 'Requirement, it can’t be opened and your text is still here',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('The second reminder goes out a week later.')).toBeVisible()
    await expect(canvas.queryByText('A line somebody else wrote.')).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Delete text' }))
    await expect(await canvas.findByText('Requirement not found')).toBeVisible()
    await userEvent.click(await inToast().findByRole('button', { name: 'Undo' }))
    await expect(await canvas.findByText('Remind clients twice')).toBeVisible()
  },
}

export const FactoryRequirementHistory: Story = {
  ...page('/requirement/REQ-1', { now }),
  name: 'Requirement, its history says what each revision changed',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const before = (await titleOf(canvasElement)).getBoundingClientRect().left
    await userEvent.click(canvas.getByRole('button', { name: 'History' }))
    const pane = within(await canvas.findByRole('complementary', { name: 'History' }))
    await waitFor(() => expect(pane.getByText('1 criterion added')).toBeVisible())
    await expect((await titleOf(canvasElement)).getBoundingClientRect().left, 'the text stays where it was').toBe(before)
    await userEvent.click(pane.getByRole('button', { name: /^Revision 1/ }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'History for REQ-1' })).toBeVisible())
  },
}

export const FactoryRequirementRelations: Story = {
  ...page('/requirement/REQ-1', { now }),
  name: 'Requirement, what is built from it',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await titleOf(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Relations' }))
    const pane = within(await canvas.findByRole('complementary', { name: 'Relations' }))
    await waitFor(() => expect(pane.getByText('BP-1, Approved')).toBeVisible())
    await expect(pane.getByText('WO-1, Changes requested')).toBeVisible()
  },
}

export const FactoryRequirementManyOrders: Story = {
  ...page('/requirement/REQ-1', { now }),
  name: 'Requirement, the five work orders that matter most, then all of them',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const orders = within(await canvas.findByRole('region', { name: 'Work orders' }))
    await expect(orders.getAllByRole('link')).toHaveLength(5)
    await userEvent.click(orders.getByRole('button', { name: /Show all \d+/ }))
    const pane = within(await canvas.findByRole('complementary', { name: 'Relations' }))
    await expect(pane.getAllByRole('link', { name: /WO-\d+/ }).length).toBeGreaterThan(5)
  },
}

export const FactoryRequirementMenu: Story = {
  ...page('/requirement/REQ-1', { now }),
  name: 'Requirement, its menu starts with the link and ends with Archive',
  play: async ({ canvasElement }) => {
    await titleOf(canvasElement)
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Requirement options' }))
    const items = within(await screen.findByRole('menu')).getAllByRole('menuitem').map(item => item.textContent ?? '')
    await expect(items[0]).toMatch(/^Copy link/)
    await expect(items[1]).toMatch(/^Copy ID/)
    await expect(items.at(-1)).toBe('Archive')
  },
}

export const FactoryRequirementFormatted: Story = {
  ...page('/requirement/REQ-1', { now }),
  name: 'Requirement, the bar turns a line into a heading and back',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await titleOf(canvasElement)
    await userEvent.click(canvasElement.querySelector<HTMLElement>('[data-block="r1"]')!)
    await userEvent.click(canvas.getByRole('button', { name: 'Style: Text' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Heading 2' }))
    await waitFor(() => expect(saved('REQ-1')?.body[0]?.type).toBe('h'), { timeout: 3000 })
    await userEvent.click(canvas.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(saved('REQ-1')?.body[0]?.type).toBe('p'), { timeout: 3000 })
  },
}
