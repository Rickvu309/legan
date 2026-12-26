import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { backToTop } from '../../../design-system/testing/backToTop.ts'
import { update, type AppState } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { smallProject } from '../home/storyRecords.ts'

const meta = { title: 'Pages/Factory frame, worst case', id: 'pages-factory-frame-worst-case', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const DAY = 86_400_000

const note = (n: number, more: Partial<AppState['inbox'][number]> = {}): AppState['inbox'][number] => ({
  id: `note-${n}`, issue: null, who: 'legan', kind: 'agent', line: `Attempt ${n} is ready for review`, time: new Date(Date.now() - n * 600_000).toISOString(), read: false, archived: false, snoozed: null, session: 'wo-wor-1', ...more,
})

const withNotes = (...inbox: AppState['inbox']) => page('/factory/invoices', { setup: () => { smallProject(); update({ inbox }) } })

const sidebar = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('complementary', { name: 'Factory' }))

async function openNotes(canvasElement: HTMLElement, bell: string) {
  await userEvent.click((await sidebar(canvasElement)).getByRole('button', { name: bell }))
  const panel = within(await screen.findByRole('dialog', { name: 'Notifications' }))
  await waitFor(() => expect(panel.getByRole('heading', { name: 'Notifications' })).toBeVisible())
  return panel
}

export const TwentyFiveNotifications: Story = {
  ...withNotes(...Array.from({ length: 25 }, (_, i) => note(i + 1))),
  name: 'Every one of 25 unread notifications can be reached from the bell',
  play: async ({ canvasElement }) => {
    const panel = await openNotes(canvasElement, 'Notifications, 25 unread')
    const more = panel.queryByRole('button', { name: /^Show all/ })
    if (more) await userEvent.click(more)
    await expect(panel.getAllByRole('link', { name: /^.*Attempt \d+ is ready for review/ })).toHaveLength(25)
    const links = panel.getAllByRole('link')
    links.at(-1)!.scrollIntoView({ block: 'end' })
    const box = screen.getByRole('dialog', { name: 'Notifications' }).getBoundingClientRect()
    for (const [what, part] of [['the heading', panel.getByRole('heading', { name: 'Notifications' })], ['the last one', links.at(-1)!]] as const) {
      const { top, bottom } = part.getBoundingClientRect()
      await expect(top, `${what} is inside the popover`).toBeGreaterThanOrEqual(box.top)
      await expect(bottom, `${what} is inside the popover`).toBeLessThanOrEqual(box.bottom)
    }
    await backToTop(links[0]!)
  },
}

export const SnoozedStaysAway: Story = {
  ...withNotes(note(1, { read: true }), note(2, { snoozed: new Date(Date.now() + DAY).toISOString() })),
  name: 'A snoozed notification stays out of the list until its time, as the bell says',
  play: async ({ canvasElement }) => {
    const panel = await openNotes(canvasElement, 'Notifications')
    await expect(panel.getByText('Attempt 1 is ready for review')).toBeVisible()
    await expect(panel.queryByText('Attempt 2 is ready for review'), 'the snoozed one').toBeNull()
  },
}

const PROJECTS = ['Cổng thông tin khách hàng doanh nghiệp có vốn đầu tư nước ngoài, năm tài chính 2026', 'Cổng thông tin khách hàng doanh nghiệp có vốn đầu tư nước ngoài, năm tài chính 2027'] as const

export const ProjectsThatDifferAtTheEnd: Story = {
  ...page('/factory/invoices', { setup: () => {
    smallProject()
    update(({ projects }) => {
      const first = projects.find(one => one.id === 'invoices')!
      return { projects: [{ ...first, name: PROJECTS[0] }, { ...first, id: 'invoices-next', name: PROJECTS[1] }, ...projects.filter(one => one.id !== 'invoices')] }
    })
  } }),
  name: 'Two projects whose names differ only at the end can be told apart in the list',
  play: async ({ canvasElement }) => {
    await userEvent.click((await sidebar(canvasElement)).getByRole('button', { name: `Project: ${PROJECTS[0]}` }))
    for (const name of PROJECTS) {
      const label = (await screen.findByRole('menuitemradio', { name })).querySelector('.menu-item-label')!
      await expect(label.scrollWidth, `${name} is not cut`).toBeLessThanOrEqual(label.clientWidth)
    }
  },
}
