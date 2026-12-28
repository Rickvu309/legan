import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Team } from '../../../../shared/index.ts'
import { getState, update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'

const meta = { title: 'Pages/Settings worst case', id: 'pages-settings-worst-case', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const LONG = 'Đội chăm sóc khách hàng doanh nghiệp khu vực miền Trung và Tây Nguyên'
const ABOUT = 'Answers every question of the business customers in the middle of the country within one working day'
const TEAM: Team = { id: 'long', name: LONG, key: 'CSKH', icon: 'teamClient', description: ABOUT, lead: null, members: [], joined: true, pinned: false, created: 'Jan 12' }
const HEADERS = ['task_title', 'customer_primary_contact_email_address', 'The day on which the customer first asked us to send a new quote for the whole order, as written in the old system']
const EMAIL = 'nguyenhoangphuongthaochamsockhachhangdoanhnghiep@congtytnhhthuongmaidichvu.example'

const teams = (path = '/settings/teams') => page(path, { setup: () => update(s => ({ teams: [...s.teams, TEAM] })) })
const linesOf = (box: Element) => {
  const words = document.createRange()
  words.selectNodeContents(box)
  return words.getBoundingClientRect()
}
const createTeam = async (canvasElement: HTMLElement) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Create team' }))
  const dialog = await screen.findByRole('dialog', { name: 'Create team' })
  await waitFor(() => expect(dialog).toBeVisible())
  const d = within(dialog)
  return { name: d.getByRole('textbox', { name: 'Team name' }), key: d.getByRole('textbox', { name: 'Team identifier' }), create: () => userEvent.click(d.getByRole('button', { name: 'Create team' })) }
}

export const LongTeam: Story = { ...teams(), name: 'Teams, one with a long name and description' }

export const TeamFoundWithoutAccents: Story = {
  ...teams(),
  name: 'A Vietnamese team name is found without its accents',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Filter by name…' }), 'doi cham soc')
    await expect(within(c.getByRole('table', { name: 'Teams' })).getByText(LONG)).toBeVisible()
    await userEvent.type(c.getByRole('textbox', { name: 'Search settings' }), 'doi cham soc')
    await expect(within(c.getByRole('navigation', { name: 'Settings sections' })).getByText(LONG)).toBeVisible()
  },
}

export const TeamCanBeReadToItsEnd: Story = {
  ...teams(),
  name: 'A long team name and description show whole on hover',
  play: async ({ canvasElement }) => {
    const table = within(await within(canvasElement).findByRole('table', { name: 'Teams' }))
    for (const text of [LONG, ABOUT]) {
      await userEvent.hover(table.getByText(text))
      await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(text), { timeout: 3000 })
      await userEvent.unhover(table.getByText(text))
      await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    }
  },
}

export const LongTeamOnAPhone: Story = {
  ...inFrame('pages-settings-worst-case--long-team', 360, 'Teams with a long name on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-settings-worst-case--long-team', found => found.querySelector('.s-table')?.textContent.includes(LONG))
    const name = [...doc.querySelectorAll<HTMLElement>('.s-table .s-cell-title span')].findLast(part => part.textContent === LONG)!
    await expect(name.scrollWidth, 'the whole name is on the screen').toBeLessThanOrEqual(name.clientWidth)
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
  },
}

export const SidebarKeepsALongTeam: Story = {
  ...teams(),
  name: 'A long team name ends inside the Settings sidebar',
  play: async ({ canvasElement }) => {
    const nav = await within(canvasElement).findByRole('navigation', { name: 'Settings sections' })
    await expect(nav.scrollWidth, 'the list cannot be pushed sideways').toBeLessThanOrEqual(nav.clientWidth)
    await expect(within(nav).getByTitle(LONG)).toBeVisible()
    await userEvent.type(within(canvasElement).getByRole('textbox', { name: 'Search settings' }), 'x'.repeat(60))
    await expect(await within(nav).findByRole('status')).toHaveTextContent('No results for')
    await expect(nav.scrollWidth, 'a long search stays inside').toBeLessThanOrEqual(nav.clientWidth)
  },
}

export const IdentifierFromAVietnameseName: Story = {
  ...page('/settings/teams'),
  name: 'A Vietnamese team name gives an identifier that is accepted',
  play: async ({ canvasElement }) => {
    const { name, key, create } = await createTeam(canvasElement)
    await userEvent.type(name, 'Đội')
    await expect(key).toHaveValue('DOI')
    await create()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create team' })).toBeNull())
    await expect(getState().teams.find(team => team.name === 'Đội')?.key).toBe('DOI')
  },
}

export const RefusedTeamSaysWhy: Story = {
  ...page('/settings/teams'),
  name: 'A refused team says why at its field',
  play: async ({ canvasElement }) => {
    const { name, key, create } = await createTeam(canvasElement)
    const [taken] = getState().teams
    await userEvent.type(name, taken!.name)
    await create()
    await expect(name).toHaveAccessibleDescription('A team with this name exists')
    await userEvent.type(name, ' two')
    await userEvent.clear(key)
    await userEvent.type(key, taken!.key)
    await create()
    await expect(key).toHaveAccessibleDescription(`The identifier ${taken!.key} is already used`)
    await expect(key).toBeInvalid()
    await expect(name).not.toBeInvalid()
  },
}

const withoutAName = (type: string, name: string): Story => ({
  ...page(`/settings/templates/new?type=${type}`),
  name,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const field = await c.findByRole('textbox', { name: 'Name' })
    await userEvent.click(c.getByRole('button', { name: 'Save template' }))
    await expect(field).toHaveFocus()
    await expect(field).toHaveAccessibleDescription('Enter a template name')
  },
})
export const DocumentTemplateWithoutAName = withoutAName('document', 'A document template without a name leads back to the name')
export const IssueTemplateWithoutAName = withoutAName('issue', 'An issue template without a name leads back to the name')

export const ImportWithLongHeaders: Story = {
  ...page('/settings/import/map', { setup: () => update({ importDraft: { file: 'orders.csv', source: 'CSV file', headers: HEADERS, rows: [HEADERS.map(() => LONG)] } }) }),
  name: 'Map columns, long column names stay in their column',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('heading', { level: 1, name: 'Map columns' })
    for (const row of canvasElement.querySelectorAll('.s-maprow')) {
      const [header, value] = row.children
      await expect(linesOf(header!).right, 'the name ends before the first value').toBeLessThanOrEqual(value!.getBoundingClientRect().left)
      await expect(linesOf(header!).bottom, 'the name ends inside its row').toBeLessThanOrEqual(row.getBoundingClientRect().bottom)
    }
  },
}

export const ProfileSaysWhatAUsernameTakes: Story = {
  ...page('/settings/account'),
  name: 'Profile, a username with an accent and a name with an emoji',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const username = await c.findByRole('textbox', { name: 'Username' })
    await userEvent.clear(username)
    await userEvent.type(username, 'đức{Enter}')
    await expect(username).toHaveAccessibleDescription('Use at least 2 characters: a to z, 0 to 9, dots, dashes or underscores')
    const name = c.getByRole('textbox', { name: 'Full name' })
    await userEvent.clear(name)
    await userEvent.type(name, 'Linh 🌸{Enter}')
    await waitFor(() => expect(getState().people.find(p => p.id === getState().session.me)?.initials).toBe('L🌸'))
  },
}

export const LongMember: Story = {
  ...page('/settings/members', { setup: () => {
    const { people, session } = getState()
    const person = people.find(p => p.id !== session.me)!
    update({ people: people.map(p => p === person ? { ...p, name: LONG.replaceAll(' ', ''), email: EMAIL } : p) })
    return `/settings/members/${person.id}`
  } }),
  name: 'Member access, a name and an email that cannot break',
}

export const LongMemberOnAPhone: Story = {
  ...inFrame('pages-settings-worst-case--long-member', 360, 'Member access with a long email on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-settings-worst-case--long-member', found => found.querySelector('.s-user'))
    const panel = doc.querySelector('.s-panel')!
    await expect(panel.scrollWidth, 'the page cannot be pushed sideways').toBeLessThanOrEqual(panel.clientWidth)
  },
}

export const AutomationFoundWithoutAccents: Story = {
  ...page('/automations', { setup: () => update(s => ({ automations: s.automations.map((one, i) => i ? one : { ...one, name: 'Nhắc thanh toán hằng tuần', owner: s.session.me }) })) }),
  name: 'A Vietnamese automation is found without its accents',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByPlaceholderText('Find automations…'), 'nhac thanh toan')
    await expect(within(c.getByRole('table', { name: 'Automations' })).getByText('Nhắc thanh toán hằng tuần')).toBeVisible()
  },
}
