import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor, within } from 'storybook/test'
import { page, pageParameters } from '../StoryPage.tsx'
import { update } from '../../lib/store.ts'

const meta = {
  title: 'Pages/People and teams',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Members: Story = page('/members')
export const MemberProfile: Story = { ...page('/person/mv'), name: 'Member profile' }
export const Teams: Story = page('/teams')
export const TeamOverview: Story = { ...page('/team/mkt'), name: 'Team home' }
export const TeamDocuments: Story = { ...page('/team/mkt/documents'), name: 'Team documents' }
export const TeamProjects: Story = { ...page('/team/mkt/projects'), name: 'Team projects' }
export const TeamAutomations: Story = { ...page('/team/mkt?tab=automations'), name: 'Team automations' }
export const TeamAutomationsEmpty: Story = { ...page('/team/cl?tab=automations', { fresh: true }), name: 'No team automations' }
export const TeamOldIdLinkOpens: Story = {
  ...page('/team/i-t-c', { setup: () => update(s => ({ teams: [...s.teams, { ...s.teams.find(t => t.id === 'mkt')!, id: 'i-t-c', key: 'DT', name: 'Đối tác' }] })) }),
  name: 'Team old id link opens',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const main = await c.findByRole('main')
    await waitFor(() => expect(within(main).getAllByText('Đối tác')[0]).toBeVisible())
    await expect(c.queryByText(/not found/i)).toBeNull()
  },
}
