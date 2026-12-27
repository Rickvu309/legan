import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { getState, update } from '../../lib/store.ts'

const meta = {
  title: 'Pages/Project properties',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const LONG_TEAM = 'Phòng Kinh doanh và Chăm sóc khách hàng'
const LONG_LEAD = 'Nguyễn Thị Phương Thảo Hoàng Minh Châu'
const LONG_INITIATIVE = 'Mở rộng thị trường Đông Nam Á cho dòng sản phẩm mới'
const LONG_LABEL = 'Khách hàng doanh nghiệp vừa và nhỏ ưu tiên cao'
const longProperties = () => update(s => ({
  teams: s.teams.map(t => t.id === 'mkt' ? { ...t, name: LONG_TEAM } : t),
  people: s.people.map(x => x.id === 'ln' ? { ...x, name: LONG_LEAD } : x),
  initiatives: s.initiatives.map(i => i.id === 'q1-growth' ? { ...i, name: LONG_INITIATIVE } : i),
  labels: s.labels.map((l, i) => i === 0 ? { ...l, name: LONG_LABEL } : l),
  projects: s.projects.map(p => p.id === 'q1-launch' ? { ...p, members: ['ln'], start: 'Dec 15, 2026', target: 'Mar 31, 2027', labels: [s.labels[0]!.id] } : p),
}))

export const ProjectLongProperties: Story = { ...page('/project/q1-launch', { setup: longProperties }), name: 'Project long properties' }

const LONG_PAGE = 'pages--project-long-properties'
const pillsAt = (width: number): Story => ({
  ...inFrame(LONG_PAGE, width, 'Project long properties at ' + width + 'px'),
  name: 'Project properties at ' + width + 'px end in an ellipsis inside the column',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, LONG_PAGE, (found: Document) => !!found.querySelector('.ws-pills'))
    const body = doc.querySelector('.panel-body')!
    await waitFor(() => expect(doc.querySelector('.ws-pills')!.textContent).toContain(LONG_TEAM))
    await expect(body.scrollWidth - body.clientWidth, 'the panel does not scroll sideways').toBe(0)
    const edge = doc.querySelector('.ws-pills')!.getBoundingClientRect().right + 1
    const pills = [...doc.querySelectorAll('.ws-pills .ws-pill')]
    const past = pills.filter(p => p.getBoundingClientRect().right > edge).map(p => p.textContent)
    await expect(past, 'every pill ends inside the column').toEqual([])
    for (const name of [LONG_TEAM, LONG_LEAD, LONG_INITIATIVE, LONG_LABEL]) {
      const pill = pills.find(p => p.textContent.includes(name))!
      await expect(pill, name).toBeTruthy()
      const text = pill.querySelector('.ws-pill-text')!
      await expect(text, name + ' has a text part that can shrink').toBeTruthy()
      await expect(doc.defaultView!.getComputedStyle(text).textOverflow, name).toBe('ellipsis')
    }
    const frame = within(doc.body)
    await expect(pills.filter(p => p.textContent.includes(LONG_LEAD)), 'only the lead pill names the lead').toHaveLength(1)
    await expect(frame.getByRole('button', { name: /^Members / }).querySelector('.ws-pill-text'), 'a lead who is the only member counts as one member').toHaveTextContent(/^1 member$/)
    const team = pills.find(p => p.textContent.includes(LONG_TEAM))!
    const teamText = team.querySelector('.ws-pill-text')!
    const teamCut = teamText.scrollWidth > teamText.clientWidth
    await expect(teamCut, 'the team pill is cut at 320 and whole at 390').toBe(width === 320)
    await userEvent.hover(team)
    if (teamCut) await expect(await frame.findByRole('tooltip', {}, { timeout: 2000 }), 'a cut pill names itself').toHaveTextContent(LONG_TEAM)
    else {
      await new Promise(done => setTimeout(done, 800))
      await expect(frame.queryByRole('tooltip'), 'a whole team pill shows no tooltip').toBeNull()
    }
    await userEvent.unhover(team)
    await waitFor(() => expect(frame.queryByRole('tooltip')).toBeNull())
    const whole = pills.find(p => p.textContent.includes('Target date') || p.textContent.includes('Mar 31'))!
    const wholeText = whole.querySelector('.ws-pill-text') || whole
    await expect(wholeText.scrollWidth, 'the date pill is whole').toBeLessThanOrEqual(wholeText.clientWidth)
    await userEvent.hover(whole)
    await new Promise(done => setTimeout(done, 800))
    await expect(frame.queryByRole('tooltip'), 'a whole pill shows no tooltip').toBeNull()
    await userEvent.unhover(whole)
  },
})
export const ProjectPropertiesAt320 = pillsAt(320)
export const ProjectPropertiesAt390 = pillsAt(390)

const threeMembers = () => update(s => ({
  projects: s.projects.map(p => p.id === 'q1-launch' ? { ...p, members: ['ln', ...s.people.map(x => x.id).filter(id => id !== 'ln').slice(0, 2)] } : p),
}))

export const ProjectThreeMembers: Story = {
  ...page('/project/q1-launch', { setup: threeMembers }),
  name: 'Project members pill counts its members',
  play: async ({ canvasElement }) => {
    const members = await within(canvasElement).findByRole('button', { name: /^Members / })
    await expect(members.querySelector('.ws-pill-text')).toHaveTextContent(/^3 members$/)
    await expect(members.querySelectorAll('.avatar, [class*=avatar]').length, 'the pill keeps its avatar stack').toBeGreaterThan(0)
  },
}

export const ProjectMenuKeys: Story = {
  ...page('/project/q1-launch'),
  name: 'Project status and priority menus name their keys',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    for (const [pill, placeholder, keys] of [[/^Status /, 'Change status…', ['P', 'then', 'S']], [/^Priority /, 'Change priority…', ['P', 'then', 'P']]] as const) {
      await userEvent.click((await canvas.findAllByRole('button', { name: pill }))[0]!)
      const search = (await screen.findByRole('textbox', { name: placeholder })).parentElement!
      await expect([...search.querySelectorAll('.kbd, .keys-then')].map(key => key.textContent)).toEqual(keys)
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('textbox', { name: placeholder })).toBeNull())
    }
  },
}

export const ProjectNameTooLong: Story = {
  ...page('/project/q1-launch'),
  name: 'Project name over the limit',
  play: async ({ canvasElement }) => {
    const field = await within(canvasElement).findByRole('textbox', { name: 'Name' })
    const stored = () => getState().projects.find(p => p.id === 'q1-launch')!.name
    const before = stored()
    await userEvent.click(field)
    await userEvent.paste('Plan '.repeat(120))
    await expect(await within(canvasElement).findByRole('alert')).toHaveTextContent('This name is too long to save. The most is 500 characters.')
    await expect(stored()).toBe(before)
    await userEvent.tab()
    await expect(field, 'the typed name stays').toHaveValue(before + 'Plan '.repeat(120))
    await userEvent.clear(field)
    await userEvent.type(field, 'Launch')
    await waitFor(() => expect(within(canvasElement).queryByRole('alert')).toBeNull())
    await expect(stored()).toBe('Launch')
  },
}
