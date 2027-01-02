import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { WorkOrderStage } from '../../../../../shared/index.ts'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { standIn } from '../api.ts'
import { DEMO_TARGET } from '../kit/fleet.ts'
import { editRecord } from '../kit/useEdits.ts'
import { DEFAULT_VIEW } from './view.ts'
import { addNewerRevision, addOrder, addRepositories, startOver } from './samples.ts'

const meta = {
  title: 'Pages/Work orders',
  id: 'pages-work-orders',
  tags: ['!autodocs'],
  parameters: pageParameters,
  beforeEach: () => () => { Object.assign(standIn, { reachable: true, refusesEdits: false, waitMs: 0 }) },
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const LIST = '/factory/invoices/work-orders'
const LONG = 'Gửi một email nhắc thanh toán cho từng khách hàng trước ngày đến hạn ba ngày, kể cả khách hàng có nhiều hóa đơn trong cùng một tuần và khách hàng dùng tiếng Anh'

const order = (stage: WorkOrderStage, ...rest: [extra?: Parameters<typeof addOrder>[1], state?: Parameters<typeof addOrder>[2]]) => page('/work-order/WO-1', { setup: () => { startOver(); addOrder(stage, ...rest) } })
const endsByItself = (one: Animation) => one.playState === 'running' && one.effect?.getTiming().iterations !== Infinity
const phone = (story: string): Story => {
  const id = 'pages-work-orders--' + story
  return {
    ...inFrame(id, 390, 'Work order on a phone'),
    play: async ({ canvasElement }) => {
      const { doc } = await frameReady(canvasElement, id, (found: Document) => found.querySelector('.ot, .fac-page, .ni'))
      await waitFor(() => expect(doc.getAnimations().filter(endsByItself)).toHaveLength(0), { timeout: 5000 })
    },
  }
}
const field = (canvas: HTMLElement, name: string) => within(canvas).findByRole('textbox', { name })
const current = () => getState().workOrders!.find(one => one.key === 'WO-1')!

const STAGES: WorkOrderStage[] = ['draft', 'ready', 'queued', 'running', 'needs_input', 'failed', 'review', 'changes_requested', 'accepted', 'delivering', 'delivery_failed', 'delivered', 'closed', 'canceled']

export const List: Story = {
  ...page(LIST, { setup: () => { startOver(); for (const stage of STAGES) addOrder(stage); addOrder('failed', {}, 'stopped'); addOrder('failed', { title: LONG }, 'lost'); update({ factoryViews: { workOrders: { invoices: { now: { ...DEFAULT_VIEW, group: 'stage' } } } } }) } }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const table = within(await canvas.findByRole('table', { name: 'Work orders' }))
    const heads = table.getAllByRole('button', { expanded: true }).map(one => one.textContent)
    await expect(['Needs you', 'Working', 'Ready', 'Draft', 'Delivered', 'Canceled'].filter((name, i) => !heads[i]?.includes(name))).toEqual([])
    await expect(table.getByText('Build failed')).toBeInTheDocument()
    await expect(table.getByText('Stopped')).toBeVisible()
    await expect(table.getByText('Lost contact')).toBeInTheDocument()
  },
}
export const ListOnAPhone: Story = { ...phone('list') }

export const EmptyList: Story = {
  ...page(LIST, { setup: startOver }),
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByText('No work orders yet')).toBeVisible() },
}

export const NothingApproved: Story = {
  ...page(LIST, { setup: () => { startOver(); update(s => ({ blueprints: s.blueprints!.map(one => ({ ...one, approved: null })) })) } }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('button', { name: 'New work order' })).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'See blueprints' })).toBeNull()
  },
}

export const Draft: Story = {
  ...order('draft', { target: DEMO_TARGET }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Mark ready' }))
    await waitFor(() => expect(current().stage).toBe('ready'))
    await expect(canvas.queryByRole('button', { name: 'Mark ready' })).toBeNull()
  },
}

export const BuildADraft: Story = {
  ...order('draft', { target: DEMO_TARGET }),
  name: 'Build on a complete draft marks it ready and builds, with Ctrl Enter too, but never while a text is being written',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('button', { name: /^Build$/ })).toBeEnabled()
    await expect(canvas.getByRole('button', { name: 'Mark ready' })).toBeEnabled()
    await userEvent.click(await field(canvasElement, 'Out of scope'))
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await expect([current().attempts, current().ready]).toEqual([0, false])
    await userEvent.click(await canvas.findByRole('heading', { name: /^Acceptance criteria/ }))
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(current().attempts).toBe(1), { timeout: 5000 })
    await expect(current().ready).toBe(true)
  },
}

export const ReadyWhileSaving: Story = {
  ...order('draft'),
  name: 'Mark ready right after typing: the press waits for the save, then goes through',
  play: async ({ canvasElement }) => {
    standIn.waitMs = 300
    const canvas = within(canvasElement)
    await userEvent.type(await field(canvasElement, 'Out of scope'), ' Refunds.')
    await userEvent.click(canvas.getByRole('button', { name: 'Mark ready' }))
    await waitFor(() => expect(current().stage).toBe('ready'), { timeout: 5000 })
    await expect(current().outOfScope).toMatch(/Refunds\.$/)
  },
}

export const ReadyNotSaved: Story = {
  ...order('draft'),
  name: 'Mark ready when the edits can’t be saved: it stays a draft and says why',
  play: async ({ canvasElement }) => {
    standIn.refusesEdits = true
    const canvas = within(canvasElement)
    await userEvent.type(await field(canvasElement, 'Out of scope'), ' Refunds.')
    await userEvent.click(canvas.getByRole('button', { name: 'Mark ready' }))
    await waitFor(() => expect(screen.getByText(/your last edits aren’t saved/)).toBeVisible())
    await expect(current().stage).toBe('draft')
  },
}

export const DraftWithoutCriteria: Story = {
  ...order('draft', { criteria: [] }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('button', { name: 'Mark ready' })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(canvas.getByRole('button', { name: 'Add an acceptance criterion' }))
    await expect(await field(canvasElement, 'Add a criterion')).toHaveFocus()
  },
}

export const DraftWithNothing: Story = {
  ...order('draft', { criteria: [], body: [], pins: null, repository: null }),
  name: 'A draft lists everything that is missing',
  play: async ({ canvasElement }) => {
    const missing = within(await within(canvasElement).findByRole('list', { name: 'Before it’s ready:' }))
    await expect(missing.getAllByRole('button').map(one => one.textContent)).toEqual(['Pick an approved blueprint', 'Write what to build', 'Add an acceptance criterion', 'Choose a repository'])
    await userEvent.click(missing.getByRole('button', { name: 'Pick an approved blueprint' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /Send reminders from an hourly job/ }))
    await waitFor(() => expect(missing.queryByRole('button', { name: 'Pick an approved blueprint' })).toBeNull())
  },
}

export const ReadOrder: Story = {
  ...order('draft'),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const scope = await field(canvasElement, 'Out of scope')
    await expect(scope).toHaveAccessibleDescription('What you write here before a build also goes into its pull request.')
    await userEvent.type(scope, ' Refunds.')
    await waitFor(() => expect(current().outOfScope).toMatch(/Refunds\.$/))
    await expect(canvas.getByText('BP-1, revision 2')).toBeVisible()
    await userEvent.click(canvas.getByText('REQ-1, revision 2'))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'History for REQ-1' })).toBeVisible())
    await expect(await screen.findByRole('heading', { name: 'Remind clients before an invoice is due' })).toBeInTheDocument()
  },
}

export const Ready: Story = { ...order('ready') }
export const Queued: Story = { ...order('queued') }
export const Running: Story = { ...order('running') }
export const NeedsInput: Story = { ...order('needs_input') }
export const Failed: Story = { ...order('failed') }
export const Stopped: Story = {
  ...order('failed', {}, 'stopped'),
  play: async ({ canvasElement }) => {
    for (const word of await within(canvasElement).findAllByText('Stopped')) await expect(word).toBeVisible()
    await expect(within(canvasElement).queryByText('Build failed')).toBeNull()
  },
}
export const Review: Story = { ...order('review') }
export const ChangesRequested: Story = { ...order('changes_requested') }
export const Accepted: Story = { ...order('accepted') }
export const Delivering: Story = { ...order('delivering') }
export const DeliveryFailed: Story = { ...order('delivery_failed') }
export const Delivered: Story = { ...order('delivered') }
export const Canceled: Story = { ...order('canceled') }

export const DraftOnAPhone: Story = { ...phone('draft-without-criteria') }
export const ReadyOnAPhone: Story = { ...phone('ready') }
export const ReviewOnAPhone: Story = { ...phone('review') }

export const CancelIt: Story = {
  ...order('ready'),
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Work order options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Cancel work order/ }))
    const dialog = within(await screen.findByRole('alertdialog', { name: 'Cancel WO-1?' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel work order' }))
    await waitFor(() => expect(current().stage).toBe('canceled'))
  },
}

const NOTHING_SENT = 'Legan can’t be reached. Nothing changed. Try again when you’re online.'

export const MarkReadyUnanswered: Story = {
  ...order('draft'),
  name: 'Mark ready without an answer, then while an edit can’t be saved',
  play: async ({ canvasElement }) => {
    const ready = await within(canvasElement).findByRole('button', { name: 'Mark ready' })
    standIn.reachable = false
    await userEvent.click(ready)
    await waitFor(() => expect(screen.getByText('No answer from Legan')).toBeVisible())
    await waitFor(() => expect(ready).toBeEnabled())
    editRecord('workOrders', current().id, { outOfScope: 'Refunds.' })
    await userEvent.click(ready)
    await waitFor(() => expect(screen.getByText('Not sent. Try again later.')).toBeVisible())
    await expect(current().stage).toBe('draft')
    standIn.reachable = true
    await waitFor(() => expect(ready).toBeEnabled())
    await userEvent.click(ready)
    await waitFor(() => expect(current().stage).toBe('ready'))
  },
}

export const NewerRevisionUnanswered: Story = {
  ...page('/work-order/WO-1', { setup: () => { startOver(); addOrder('ready'); addNewerRevision() } }),
  name: 'A newer revision without an answer, then while an edit can’t be saved',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Use revision 3' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'What revision 3 changes in WO-1' }))
    const use = dialog.getByRole('button', { name: 'Use revision 3' })
    standIn.reachable = false
    await userEvent.click(use)
    await waitFor(() => expect(dialog.getByRole('alert')).toHaveTextContent('No answer from Legan. Look at the revision before you try again.'))
    editRecord('workOrders', current().id, { outOfScope: 'Refunds.' })
    await waitFor(() => expect(use).toBeEnabled())
    await userEvent.click(use)
    await waitFor(() => expect(dialog.getByRole('alert')).toHaveTextContent(NOTHING_SENT))
    await expect(current().pins?.blueprint.revision).toBe(2)
    standIn.reachable = true
    await waitFor(() => expect(use).toBeEnabled())
    await userEvent.click(use)
    await waitFor(() => expect(current().pins?.blueprint.revision).toBe(3))
  },
}

export const CancelUnanswered: Story = {
  ...order('ready'),
  name: 'Cancel without an answer says where to look',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Work order options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Cancel work order/ }))
    const dialog = within(await screen.findByRole('alertdialog', { name: 'Cancel WO-1?' }))
    standIn.reachable = false
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel work order' }))
    await waitFor(() => expect(dialog.getByRole('alert')).toHaveTextContent('No answer from Legan. Look at the stage before you try again.'))
  },
}

export const NewerRevision: Story = {
  ...page('/work-order/WO-1', { setup: () => { startOver(); addOrder('ready'); addNewerRevision() } }),
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Use revision 3' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'What revision 3 changes in WO-1' }))
    await expect(current().pins?.blueprint.revision).toBe(2)
    await userEvent.click(dialog.getByRole('checkbox', { name: /^New: Finance sees/ }))
    await userEvent.click(dialog.getByRole('button', { name: 'Use revision 3' }))
    await waitFor(() => expect(current().pins).toMatchObject({ blueprint: { revision: 3 }, requirements: [{ id: 'rqm-1', revision: 3 }] }))
    await expect(current().criteria.map(one => [one.id, one.text.includes('five days')])).toEqual([['c1', true], ['c2', false]])
  },
}

const shutBuild = (name: string, says: string, change: () => void): Story => ({
  ...page('/work-order/WO-1', { setup: () => { startOver(); addOrder('ready'); change() } }),
  name,
  play: async ({ canvasElement }) => {
    const next = within(await within(canvasElement).findByRole('region', { name: 'Next step' }))
    await expect(next.getByRole('button', { name: 'Build' })).toHaveAttribute('aria-disabled', 'true')
    await expect(next.getByText(says)).toBeVisible()
  },
})
export const ArchivedReady: Story = shutBuild('An archived work order is restored before it is built', 'WO-1 is archived. Restore it before you build it.', () => update(s => ({ workOrders: s.workOrders!.map(one => ({ ...one, archivedAt: '2027-01-13T03:00:00.000Z' })) })))
export const ProjectDeleted: Story = shutBuild('Nothing is built in a deleted project', 'This project was deleted, so nothing can be built in it.', () => update(s => ({ projects: s.projects.filter(one => one.id !== s.workOrders![0]!.project) })))

export const NewerRevisionOpen: Story = {
  ...page('/work-order/WO-1', { setup: () => { startOver(); addOrder('ready'); addNewerRevision() } }),
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'See changes' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'What revision 3 changes in WO-1' })).toBeVisible())
  },
}
export const NewerRevisionOnAPhone: Story = { ...phone('newer-revision-open') }

export const NewerWhileBuilding: Story = {
  ...page('/work-order/WO-1', { setup: () => { startOver(); addOrder('running'); addNewerRevision() } }),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('button', { name: 'Use revision 3' })).toBeDisabled()
    await expect(within(canvasElement).getByText(/Wait for attempt 1 to finish\./)).toBeVisible()
  },
}

export const LongText: Story = { ...order('failed', { title: LONG, outOfScope: 'khôngcókhoảngtrắng'.repeat(20), repository: `github.com/kestrel/${'client-portal-'.repeat(8)}web` }) }

export const Composer: Story = {
  ...page(LIST, { setup: () => { startOver(); addRepositories() } }),
  play: async ({ canvasElement }) => {
    await userEvent.click((await within(canvasElement).findAllByRole('button', { name: 'New work order' }))[0]!)
    const dialog = within(await screen.findByRole('dialog', { name: 'New work order' }))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Work order title' }), 'Add the reminder job')
    await userEvent.click(dialog.getByRole('button', { name: 'Blueprint' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /BP-1/ }))
    await expect(await dialog.findAllByText('REQ-1')).toHaveLength(4)
    await userEvent.click(dialog.getByRole('button', { name: 'Remove criterion 3' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Repository' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /kestrel\/client-portal/ }))
  },
}
export const ComposerNoRepository: Story = {
  ...page(LIST, { setup: () => { startOver(); update({ computers: [] }) } }),
  name: 'With no repository, the menu copies the one command that adds any repository',
  play: async ({ canvasElement }) => {
    await userEvent.click((await within(canvasElement).findAllByRole('button', { name: 'New work order' }))[0]!)
    const dialog = within(await screen.findByRole('dialog', { name: 'New work order' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Repository' }))
    const copy = await screen.findByRole('menuitem', { name: /repo add \.$/ })
    await expect(copy).toHaveTextContent('Copy the command')
  },
}
export const ComposerOnAPhone: Story = { ...phone('composer') }

export const CreateOne: Story = {
  ...Composer,
  play: async context => {
    await Composer.play!(context)
    const dialog = within(screen.getByRole('dialog', { name: 'New work order' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Create work order' }))
    await waitFor(() => expect(screen.getByText('WO-1 created')).toBeVisible())
    await expect(current().criteria.map(one => one.id)).toEqual(['c1-rqm-1', 'c2-rqm-1', 'c4-rqm-1'])
    await expect(current().pins?.blueprint).toEqual({ id: 'bpr-1', revision: 2 })
  },
}

export const CreateRefused: Story = {
  ...Composer,
  play: async context => {
    await Composer.play!(context)
    standIn.reachable = false
    const dialog = within(screen.getByRole('dialog', { name: 'New work order' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Create work order' }))
    await expect(await dialog.findByRole('alert')).toHaveTextContent('Legan can’t be reached. Your text is kept here.')
    await expect(dialog.getByRole('textbox', { name: 'Work order title' })).toHaveValue('Add the reminder job')
  },
}

export const NotFound: Story = { ...page('/work-order/WO-99', { setup: startOver }) }

export const KeyOnce: Story = {
  ...page('/work-order/WO-9'),
  name: 'An open work order shows its key once',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByRole('button', { name: 'Copy link' })).toBeVisible())
    const main = canvasElement.querySelector('main')!
    const shown = [...main.querySelectorAll<HTMLElement>('*')].filter(one => one.textContent === 'WO-9' && !one.children.length && !one.closest('[role=table]') && one.checkVisibility())
    await expect(shown).toHaveLength(1)
  },
}
