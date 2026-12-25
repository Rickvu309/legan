import { useEffect, useState, type ComponentType } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { compose, type ComposeLinks } from '../kit/compose.ts'
import { standIn } from '../target/standIn.ts'
import { addRepositories } from './samples.ts'

const meta = { title: 'Pages/New work order', id: 'pages-new-work-order', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const LIST = '/factory/invoices/work-orders'
const DRAFT = 'factory:new:workOrder:invoices'

const composer = async () => {
  const dialog = await screen.findByRole('dialog', { name: 'New work order' })
  await waitFor(() => expect(dialog).toBeVisible())
  return within(dialog)
}

const open = async (canvasElement: HTMLElement) => {
  await userEvent.click((await within(canvasElement).findAllByRole('button', { name: 'New work order' }))[0]!)
  return composer()
}

const openWith = async (canvasElement: HTMLElement, links: ComposeLinks) => {
  await within(canvasElement).findAllByRole('button', { name: 'New work order' })
  compose.workOrder!({ project: 'invoices', ...links })
  return composer()
}

const close = async () => {
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New work order' })).toBeNull())
}

const LINKS: ComposeLinks = { phase: 'phs-3', assignee: 'hp', parent: 'wor-19', priority: 'urgent', labels: ['report'], type: 'fix', blueprint: 'bpr-2' }

const newest = () => getState().workOrders!.at(-1)!

export const Empty: Story = {
  ...page(LIST),
  name: 'Starts with you and the current phase',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await expect(dialog.getByRole('button', { name: 'Assignee: Tuấn Đỗ' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Phase: Phase 2: Client portal' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Blueprint' })).toHaveAccessibleDescription('You can pick one later. It’s needed before the work order is ready.')
  },
}

export const DefaultsKeepNoDraft: Story = {
  ...page(LIST),
  name: 'Closing without typing keeps no draft',
  play: async ({ canvasElement }) => {
    await openWith(canvasElement, LINKS)
    await close()
    await expect(getState().composerDrafts[DRAFT]).toBeUndefined()
  },
}

export const TitleFromTheBlueprint: Story = {
  ...page(LIST),
  name: 'Starts with the blueprint’s title, and typing replaces it',
  play: async ({ canvasElement }) => {
    const dialog = await openWith(canvasElement, { blueprint: 'bpr-2' })
    const title = dialog.getByRole('textbox', { name: 'Work order title' })
    await expect(title).toHaveValue(getState().blueprints!.find(one => one.id === 'bpr-2')!.title)
    await expect(title).toHaveFocus()
    await userEvent.keyboard('Cache the report')
    await expect(title).toHaveValue('Cache the report')
  },
}

export const Linked: Story = {
  ...page(LIST),
  name: 'Opened from a group or a parent, every value shows',
  play: async ({ canvasElement }) => {
    const dialog = await openWith(canvasElement, LINKS)
    for (const name of ['Phase: Phase 3: Reports for finance', 'Assignee: Hải Phạm', 'Parent: Under WO-19', 'Priority: Urgent', 'Labels: Report', 'Type: Fix', 'Blueprint: Late payment report']) {
      await expect(dialog.getByRole('button', { name })).toBeVisible()
    }
    await expect(dialog.getByRole('textbox', { name: 'Criterion 1' })).toHaveValue('The list is sorted by the longest delay first.')
  },
}

export const LinkedDark: Story = { ...Linked, name: 'Every value, dark', globals: { theme: 'dark' } }

export const MoreFields: Story = {
  ...page(LIST),
  name: 'More adds a field and opens it',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await userEvent.click(dialog.getByRole('button', { name: 'More fields' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Labels' }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Email' }))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Labels: Email' })).toHaveFocus())
  },
}

export const WithoutBlueprint: Story = {
  ...page(LIST),
  name: 'Created without a blueprint, from the keyboard',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await userEvent.type(dialog.getByRole('textbox', { name: 'Work order title' }), 'Say when an invoice was opened')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(screen.getByText(`${newest().key} created`)).toBeVisible())
    await expect(newest()).toMatchObject({ title: 'Say when an invoice was opened', pins: null, stage: 'draft', phase: 'phs-2', assignee: 'mv' })
    await expect(newest()).not.toHaveProperty('type')
    await expect(newest()).not.toHaveProperty('priority')
  },
}

export const DraftLosesWhatIsGone: Story = {
  ...page(LIST),
  name: 'A kept draft drops a phase and a parent that are gone',
  play: async ({ canvasElement }) => {
    const first = await openWith(canvasElement, { phase: 'phs-3', parent: 'wor-19' })
    await userEvent.type(first.getByRole('textbox', { name: 'Work order title' }), 'Sort by delay')
    await close()
    patch('factoryPhases', 'phs-3', { archivedAt: '2027-01-13T03:00:00.000Z' })
    patch('workOrders', 'wor-19', { archivedAt: '2027-01-13T03:00:00.000Z' })
    const dialog = await open(canvasElement)
    await expect(dialog.getByRole('textbox', { name: 'Work order title' })).toHaveValue('Sort by delay')
    await expect(dialog.getByRole('button', { name: 'Phase' })).toBeVisible()
    await expect(dialog.queryByRole('button', { name: /^Parent/ })).toBeNull()
  },
}

export const OneComputer: Story = {
  ...page(LIST, { setup: () => {
    addRepositories()
    update(s => ({
      computers: (s.computers ?? []).map(one => ({ ...one, repos: one.repos?.slice(0, 1) ?? null })),
      agentAccounts: [{ id: 'claude', machine: 'studio', agent: 'claude', method: 'subscription', plan: 'Max', label: 'm…v@kestrel.example', state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null }],
    }))
  } }),
  name: 'The only computer can be picked, and is saved only when it is',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await userEvent.click(await dialog.findByRole('button', { name: 'Computer' }))
    await expect(await screen.findByRole('menuitemradio', { name: 'Choose later' })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Studio Mac' }))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Work order title' }), 'Say when an invoice was opened')
    await userEvent.click(dialog.getByRole('button', { name: 'Create work order' }))
    await waitFor(() => expect(screen.getByText(`${newest().key} created`)).toBeVisible())
    await expect(newest().target).toEqual({ machine: 'studio', account: 'claude', model: null })
  },
}

const THROUGH = 'claude/hub/desk'
const HUB_PRICE = 'None of your computers has a connected Claude Code account, so this runs through the hub on Workstation. It uses an API key, so your provider charges per use.'

function ChoosesTheHub({ Story }: { Story: ComponentType }) {
  const [before] = useState(() => {
    const answer = standIn.answer
    standIn.answer = async repository => ({ ...await answer(repository), usual: { machine: 'studio', account: THROUGH, model: null, hubBecause: 'no_sign_in' } })
    return () => answer
  })
  useEffect(() => () => { standIn.answer = before() }, [before])
  return <Story />
}

export const ComputerThroughAHub: Story = {
  ...page(LIST, { setup: () => {
    addRepositories()
    update(s => {
      const [studio] = (s.computers ?? []).map(one => ({ ...one, repos: one.repos?.slice(0, 1) ?? null }))
      return {
        computers: [studio!, { ...studio!, id: 'desk', name: 'Workstation', repos: [] }], agentAccounts: [],
        hubs: [{ id: 'desk', machine: 'desk', on: true, address: '100.64.0.9:47820', version: null, accounts: [{ id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }], callers: [{ join: 'join-studio', machine: 'studio', name: 'Studio Mac', state: 'joined', refusal: null, lastUsedAt: null }] }],
      }
    })
  } }),
  decorators: Story => <ChoosesTheHub Story={Story} />,
  name: 'A computer that would build through a hub says why and what it costs',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await userEvent.click(await dialog.findByRole('button', { name: 'Computer' }))
    await waitFor(() => expect(screen.getByText(HUB_PRICE)).toBeVisible())
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Studio Mac' }))
    await expect(await dialog.findByRole('button', { name: 'Builds on: Studio Mac' })).toHaveAccessibleDescription(HUB_PRICE)
  },
}

export const ComputerLeftOpen: Story = {
  ...OneComputer,
  name: 'A new work order leaves the computer to the server',
  play: async ({ canvasElement }) => {
    const dialog = await open(canvasElement)
    await expect(await dialog.findByRole('button', { name: 'Computer' })).toBeVisible()
  },
}

export const OnAPhone: Story = {
  ...inFrame('pages-new-work-order--linked', 390, 'New work order at 390 px'),
  name: 'On a phone, every value fits',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-new-work-order--linked', (found: Document) => found.querySelector('.ni-chips'))
    const dialog = doc.querySelector<HTMLElement>('.dialog.ni')!
    await expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth)
  },
}
