import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../lib/store.ts'
import { actions } from '../shell/actions.ts'
import { page, pageParameters } from './StoryPage.tsx'

const meta = {
  title: 'Pages/Menu widths',
  id: 'pages-menu-widths',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const LONG_TEAM = 'Phòng tư vấn thuế và giao dịch liên kết cho khách hàng doanh nghiệp có vốn đầu tư nước ngoài tại Việt Nam'
const longTeam = () => update(s => ({ teams: s.teams.map(t => t.id === 'mkt' ? { ...t, name: LONG_TEAM } : t) }))

async function keepsLimits() {
  const menu = await screen.findByRole('menu')
  await waitFor(() => expect(menu).toBeVisible())
  const box = menu.closest<HTMLElement>('.popover')!
  const { minWidth, maxWidth } = getComputedStyle(box)
  const room = innerWidth - 16
  await expect({ smallest: parseFloat(minWidth), largest: parseFloat(maxWidth) }).toEqual({ smallest: Math.min(229, room), largest: Math.min(400, room) })
  await expect(box.offsetWidth).toBeGreaterThanOrEqual(Math.min(229, room))
  await expect(box.offsetWidth).toBeLessThanOrEqual(Math.min(400, room))
}

const width = (name: string, path: string, open: (canvasElement: HTMLElement) => Promise<void>, setup?: () => void): Story => ({
  ...page(path, setup && { setup }),
  name,
  play: async ({ canvasElement }) => {
    await open(canvasElement)
    await keepsLimits()
  },
})

const press = (name: string | RegExp) => async (canvasElement: HTMLElement) => {
  await userEvent.click((await within(canvasElement).findAllByRole('button', { name }))[0]!)
}

export const TeamPage = width('The menu of a team page keeps the smallest and largest width of a menu', '/team/mkt', press('Team options'))
export const SidebarTeam = width('The menu of a team in the sidebar keeps the smallest and largest width of a menu', '/workspace', press('Team menu'))
export const Workspace = width('The workspace menu keeps the smallest and largest width of a menu', '/workspace', press(/Workspace menu/))
export const NewIssueTeam = width('The team menu of a new issue keeps the smallest and largest width of a menu, also with a long team name', '/issues', async canvasElement => {
  await within(canvasElement).findAllByRole('button', { name: 'New issue' })
  actions.newIssue?.({ team: 'mkt' })
  const form = within(await screen.findByRole('dialog', { name: 'New issue' }))
  await userEvent.click(form.getByRole('button', { name: getState().teams.find(t => t.id === 'mkt')!.key }))
}, longTeam)
