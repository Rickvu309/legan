import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { feedTime } from '../../lib/feed.ts'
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
export const MembersWithoutAccents: Story = {
  ...page('/members', { setup: () => update(s => ({ people: s.people.map((p, i) => (i === 1 ? { ...p, name: 'Trần Uyên Thảo', email: 'office@client.example' } : p)) })) }),
  name: 'Members, a name typed without its accents is found',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const search = await c.findByRole('textbox', { name: 'Search by name or email' })
    for (const typed of ['tran', 'uyen t']) {
      await userEvent.clear(search)
      await userEvent.type(search, typed)
      await waitFor(() => expect(c.getByRole('table'), typed).toHaveTextContent('Trần Uyên Thảo'))
    }
  },
}
export const MemberProfile: Story = { ...page('/person/mv'), name: 'Member profile' }
const posted = '2025-01-12T09:30:00.000Z'
export const MemberActivity: Story = {
  ...page('/person/mv', { setup: () => update({ activity: {
    'ADV-1': [{ id: 'comment', kind: 'comment', who: 'mv', text: 'Ready for review', at: posted, time: '5:30 PM' }],
  } }) }),
  name: 'Member activity shows the same time as the issue',
  play: async ({ canvasElement }) => {
    const profile = within(canvasElement)
    await userEvent.click(await profile.findByRole('tab', { name: 'Activity' }))
    const entry = await profile.findByRole('link', { name: /Ready for review/ })
    await expect(entry).toHaveTextContent(feedTime({ at: posted }))
    const time = document.createRange()
    time.selectNodeContents(within(entry).getByText(feedTime({ at: posted })))
    await expect(time.getClientRects(), 'the time stays on one line').toHaveLength(1)
  },
}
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
