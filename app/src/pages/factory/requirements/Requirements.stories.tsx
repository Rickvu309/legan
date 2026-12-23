import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Requirement } from '../../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { fakeSaveState, showSaveState } from '../../../lib/remote/testing/saveState.ts'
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

const LIST = '/factory/invoices/requirements'
const now = atClock(STORY_NOW)

const withServer = (change: Partial<typeof standIn>) => () => {
  const before = { ...standIn }
  Object.assign(standIn, change)
  return () => { Object.assign(standIn, before) }
}

const saved = (key: string) => getState().requirements?.find(r => r.key === key)
const change = (key: string, fields: Partial<Requirement>) => patch('requirements', saved(key)!.id, fields)
const titleOf = (canvasElement: HTMLElement) => within(canvasElement).findByRole('textbox', { name: 'Requirement title' })

const framed = (id: string, width: number, title: string): Story => ({
  ...inFrame(id, width, title),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, (found: Document) => found.querySelector('.fac-row, .fac-page, .ni'))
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
  ...page(LIST, { now }),
  name: 'Requirements',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await within(await canvas.findByRole('main')).findByText('Remind clients before an invoice is due')).toBeVisible()
    await expect(canvas.getByText('Edited since revision 1')).toBeVisible()
    await userEvent.keyboard('jj{Enter}')
    await expect(await titleOf(canvasElement)).toHaveValue('Show which clients pay late')
    await expect(canvas.getByRole('group', { name: 'Requirements in this list' })).toHaveTextContent('2 / 3')
    await userEvent.keyboard('k')
    await waitFor(async () => expect(await titleOf(canvasElement)).toHaveValue('Remind clients before an invoice is due'))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(canvas.queryByRole('textbox', { name: 'Requirement title' })).toBeNull())
    await expect(canvas.getByRole('button', { name: 'Requirements, back to the main menu' })).toBeVisible()
  },
}

export const FactoryRequirementsDark: Story = { ...page(LIST, { now }), name: 'Requirements, dark', globals: { theme: 'dark' } }

export const FactoryRequirementsNarrow: Story = { ...framed('pages--factory-requirements-dark', 390, 'Requirements at 390 px'), name: 'Requirements, 390 px' }

export const FactoryRequirementsEmpty: Story = {
  ...page('/factory/onboarding/requirements', { now }),
  name: 'Requirements, none yet',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('No requirements yet')).toBeVisible()
  },
}

const LONG = 'Nghĩa vụ báo cáo của khách hàng doanh nghiệp có vốn đầu tư nước ngoài trước ngày 31 tháng 3 '.repeat(3).trim()

export const FactoryRequirementsMany: Story = {
  ...page(LIST, { now, setup: () => {
    const first = saved('REQ-1')!
    update({ requirements: Array.from({ length: 200 }, (_, i) => ({
      ...first, id: `many-${i}`, key: `REQ-${i + 1}`, title: i === 1 ? LONG : i === 2 ? 'x'.repeat(240) : `${first.title} ${i + 1}`, criteria: i % 3 ? first.criteria : [],
    })) })
  } }),
  name: 'Requirements, 200 with long titles',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText('REQ-1')
    await expect(canvasElement.querySelectorAll('.fac-row').length).toBeLessThan(80)
    await expect(canvasElement.querySelector('.fac-list')!.scrollWidth).toBeLessThanOrEqual(canvasElement.querySelector('.fac-list')!.clientWidth)
  },
}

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
    await waitFor(() => expect(screen.getByText('REQ-4 created')).toBeVisible())
    await expect(await within(await within(canvasElement).findByRole('main')).findByText('Nhắc khách hàng')).toBeVisible()
    const made = saved('REQ-4')!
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
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(saved('REQ-1')?.criteria).toHaveLength(4), { timeout: 3000 })
  },
}

export const FactoryRequirementEdited: Story = { ...page('/requirement/REQ-2', { now }), name: 'Requirement, edited since it was approved' }

export const FactoryRequirementEditedDark: Story = { ...FactoryRequirementEdited, name: 'Requirement, edited since it was approved, dark', globals: { theme: 'dark' } }

export const FactoryRequirementNarrow: Story = { ...framed('pages--factory-requirement-edited', 390, 'Requirement at 390 px'), name: 'Requirement, 390 px' }

export const FactoryRequirementSmallest: Story = { ...framed('pages--factory-requirement-edited-dark', 320, 'Requirement at 320 px'), name: 'Requirement, 320 px, dark' }

export const FactoryRequirementNew: Story = { ...page('/requirement/REQ-3', { now }), name: 'Requirement, only a title' }

export const FactoryRequirementLong: Story = {
  ...page('/requirement/REQ-1', { now, setup: () => change('REQ-1', { title: LONG, criteria: [{ id: 'a', text: 'x'.repeat(400) }, { id: 'b', text: LONG }] }) }),
  name: 'Requirement, long unbroken text',
  play: async ({ canvasElement }) => {
    await titleOf(canvasElement)
    const body = canvasElement.querySelector('.iss-body')!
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
    await waitFor(() => expect(canvas.queryByText('REQ-3')).toBeNull())
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await expect(await canvas.findByText('REQ-3')).toBeVisible()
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
