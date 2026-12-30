import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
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

const FOLDERS = [
  { id: 'words', name: 'Hồ sơ khách hàng doanh nghiệp khu vực phía Nam cần soát xét trước kỳ quyết toán', items: ['projects'] },
  { id: 'word', name: 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft', items: ['views'] },
]

export const SidebarLongFolders: Story = {
  ...page('/issues', { setup: () => update(s => ({ sidebar: { ...s.sidebar, folders: FOLDERS } })) }),
  name: 'Customize sidebar keeps a folder with a long name on one line, with its button in view',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Sidebar options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Customize sidebar…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Customize sidebar' })
    const body = dialog.querySelector('.dialog-body')!
    await expect(body.scrollWidth, 'the dialog does not scroll sideways').toBeLessThanOrEqual(body.clientWidth)
    for (const { name } of FOLDERS) {
      const label = within(dialog).getByText(name)
      const text = label.getBoundingClientRect()
      const row = label.parentElement!.getBoundingClientRect()
      await expect(text.top, `${name}: the name starts inside its row`).toBeGreaterThanOrEqual(row.top)
      await expect(text.bottom, `${name}: the name ends inside its row`).toBeLessThanOrEqual(row.bottom)
      await expect(label, `${name}: the whole name shows on hover`).toHaveAttribute('title', name)
      const remove = within(dialog).getByRole('button', { name: `Remove ${name}` }).getBoundingClientRect()
      await expect(remove.right, `${name}: its button is in view`).toBeLessThanOrEqual(body.getBoundingClientRect().right)
    }
  },
}

export const SidebarUndoFolder: Story = {
  ...page('/issues', { setup: () => update(s => ({ sidebar: { ...s.sidebar, folders: FOLDERS } })) }),
  name: 'Undo restores a folder with the keyboard while Customize sidebar stays open',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Sidebar options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Customize sidebar…' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Customize sidebar' }))
    const name = FOLDERS[0]!.name
    const remove = dialog.getByRole('button', { name: `Remove ${name}` })
    await userEvent.tab({ shift: true })
    await userEvent.tab({ shift: true })
    await expect(dialog.getByRole('button', { name: 'Done' })).toHaveFocus()
    await userEvent.tab({ shift: true })
    await userEvent.tab({ shift: true })
    await userEvent.tab({ shift: true })
    await expect(remove).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(dialog.queryByText(name)).toBeNull()
    const undo = await screen.findByRole('button', { name: 'Undo' })
    await userEvent.tab({ shift: true })
    await expect(screen.getByRole('button', { name: 'Dismiss notification' })).toHaveFocus()
    await userEvent.tab({ shift: true })
    await expect(undo).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(await dialog.findByText(name)).toBeVisible()
  },
}

const NO_HOVER = /\(\s*hover:\s*none\s*\)/g

function asOnTouch() {
  const changed: [CSSMediaRule, string][] = []
  const visit = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule && rule.media.mediaText.search(NO_HOVER) >= 0) {
        changed.push([rule, rule.media.mediaText])
        rule.media.mediaText = rule.media.mediaText.replace(NO_HOVER, '(min-width: 0px)')
      }
      if (rule instanceof CSSGroupingRule) visit(rule.cssRules)
    }
  }
  for (const sheet of document.styleSheets) {
    try { visit(sheet.cssRules) } catch { continue }
  }
  return () => { for (const [rule, text] of changed) rule.media.mediaText = text }
}

export const SidebarAddTeamOnTouch: Story = {
  ...page('/issues'),
  name: 'Without a pointer that hovers, the button that adds a team is in view',
  play: async ({ canvasElement }) => {
    const add = await within(canvasElement).findByRole('button', { name: 'Add team' })
    const restore = asOnTouch()
    try {
      await waitFor(() => expect(getComputedStyle(add).opacity).toBe('1'))
    } finally {
      restore()
    }
  },
}

export const MissingInviteEmail: Story = {
  ...page('/members?invite=1'),
  name: 'Invite people, missing email',
  play: async () => {
    const dialog = within(await screen.findByRole('dialog', { name: 'Invite people' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Send invitation' }))
    await expect(await dialog.findByRole('alert')).toHaveTextContent('Add an email to invite')
  },
}
