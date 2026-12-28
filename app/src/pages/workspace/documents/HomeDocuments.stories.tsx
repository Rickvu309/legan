import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor, within } from 'storybook/test'
import { reset } from '../../../lib/store.ts'
import { pageParameters } from '../../StoryPage.tsx'
import { useHomeDocuments } from './HomeDocuments.tsx'

const midnight = new Date(2026, 4, 20).getTime()
const documents = [{ id: 'plan', title: 'Launch plan', owner: null, touched: midnight - 60000 }]
let now = midnight - 500

function HomeList() {
  return useHomeDocuments(documents, undefined, true).list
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
