import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor, within } from 'storybook/test'
import { Button, usePopover } from '../../../design-system/index.ts'
import { withHiddenDocument } from '../../../design-system/testing/motion.ts'
import { reset } from '../../../lib/store.ts'
import { pageParameters } from '../../StoryPage.tsx'
import { DocumentPinPicker } from './DocumentPins.tsx'
import { useHomeDocuments } from './HomeDocuments.tsx'

const midnight = new Date(2026, 4, 20).getTime()
const documents = [{ id: 'plan', title: 'Launch plan', owner: null, touched: midnight - 60000 }]
const HOUR = 60 * 60 * 1000
const evening = [
  { id: 'plan', title: 'Launch plan', owner: null, touched: midnight - 3 * HOUR },
  { id: 'prices', title: 'Price list', owner: null, touched: midnight - 6 * HOUR },
  { id: 'notes', title: 'Meeting notes', owner: null, touched: new Date(2026, 4, 12, 9).getTime() },
  { id: 'guide', title: 'Office guide', owner: null, touched: new Date(2026, 2, 3, 9).getTime() },
]
let now = midnight - 500

function HomeList() {
  return useHomeDocuments(documents, undefined, true).list
}

function EveningList() {
  return useHomeDocuments(evening, undefined, true).list
}

function EveningPins() {
  const pins = usePopover<HTMLButtonElement>()
  return <>
    <Button ref={pins.ref} kind="ghost" aria-haspopup="menu" aria-expanded={pins.open} onClick={pins.toggle}>Edit pins</Button>
    {pins.open && <DocumentPinPicker home candidates={evening} anchor={pins.anchor} onClose={pins.close} />}
  </>
}

const atTen = () => { now = midnight - 2 * HOUR }
const timerStarted = () => new Promise(resolve => setTimeout(resolve, 100))
const sleepUntilEight = async () => {
  await timerStarted()
  await withHiddenDocument(() => { now = midnight + 8 * HOUR })
}

const meta = {
  title: 'Pages/Home documents',
  id: 'pages-home-documents',
  component: HomeList,
  parameters: pageParameters,
  beforeEach: () => {
    reset()
    const read = Date.now
    now = midnight - 500
    Date.now = () => now
    return () => { Date.now = read }
  },
} satisfies Meta<typeof HomeList>

export default meta

export const LocalMidnight: StoryObj<typeof meta> = {
  name: 'Home moves an open document list from Today to This month at local midnight',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('rowgroup', { name: 'Today' })).toHaveTextContent('Launch plan')
    now = midnight
    await waitFor(() => expect(c.getByRole('rowgroup', { name: 'This month' })).toHaveTextContent('Launch plan'), { timeout: 3000 })
    await expect(c.queryByRole('rowgroup', { name: 'Today' })).toBeNull()
  },
}

export const ShownAfterMidnight: StoryObj<typeof meta> = {
  name: 'Home regroups its documents when a tab hidden before midnight is shown after it',
  beforeEach: atTen,
  render: () => <EveningList />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('rowgroup', { name: 'Today' })).toHaveTextContent(/Launch plan.*Price list/)
    await sleepUntilEight()
    await waitFor(() => expect(c.getByRole('rowgroup', { name: 'This month' })).toHaveTextContent(/Launch plan.*Price list.*Meeting notes/), { timeout: 3000 })
    await expect(c.queryByRole('rowgroup', { name: 'Today' })).toBeNull()
  },
}

export const PinsShownAfterMidnight: StoryObj<typeof meta> = {
  name: 'The open pins picker regroups its documents when a tab is shown after midnight',
  beforeEach: atTen,
  render: () => <EveningPins />,
  play: async ({ canvasElement, userEvent }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Edit pins' }))
    const menu = await within(canvasElement.ownerDocument.body).findByRole('menu', { name: 'Workspace pins' })
    await expect(menu).toHaveTextContent(/^Today.*Launch plan.*Price list.*This month.*Meeting notes.*Earlier.*Office guide/)
    await sleepUntilEight()
    await waitFor(() => expect(menu).toHaveTextContent(/^This month.*Launch plan.*Price list.*Meeting notes.*Earlier.*Office guide/), { timeout: 3000 })
  },
}
