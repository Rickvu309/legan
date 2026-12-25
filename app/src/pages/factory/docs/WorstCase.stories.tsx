import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { smallProject } from '../home/storyRecords.ts'

const meta = { title: 'Pages/Factory documents, worst case', id: 'pages-factory-docs-worst-case', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const now = atClock(STORY_NOW)

const UNBROKEN = 'send_invoice_reminder_three_days_before_the_due_date_worker'

const noteIn = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('.doc-page .fac-note')].find(one => one.textContent.includes(UNBROKEN))

export const NoteWithAnUnbrokenName: Story = {
  ...page('/requirement/REQ-1', { now, setup: () => {
    smallProject()
    update(s => ({ blueprints: s.blueprints!.filter(one => one.key === 'BP-1').map(one => ({ ...one, title: UNBROKEN })) }))
  } }),
  name: 'The note beside the next step shows a blueprint name that has no place to break',
  play: async ({ canvasElement }) => {
    const note = await waitFor(() => {
      const found = noteIn(canvasElement)
      if (!found) throw new Error('The note is not there yet')
      return found
    })
    await expect(note.scrollWidth, 'nothing runs out of the note').toBeLessThanOrEqual(note.clientWidth)
  },
}

export const NoteWithAnUnbrokenNameAt320: Story = {
  ...inFrame('pages-factory-docs-worst-case--note-with-an-unbroken-name', 320, 'The note beside the next step at 320 px'),
  name: 'The same note at 320 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-docs-worst-case--note-with-an-unbroken-name', noteIn)
    const range = doc.createRange()
    range.selectNodeContents(noteIn(doc)!)
    await expect(range.getBoundingClientRect().right, 'the words end on screen').toBeLessThanOrEqual(320)
  },
}

const PARENTS = ['Cổng thông tin khách hàng doanh nghiệp có vốn đầu tư nước ngoài, năm tài chính 2026', 'Invoices', 'Reminders'] as const

export const DeepDocument: Story = {
  ...page('/requirement/REQ-1', { now, setup: () => {
    smallProject()
    update(s => {
      const open = s.requirements!.find(one => one.key === 'REQ-1')!
      const above = PARENTS.map((title, i) => ({ ...open, id: `above-${i}`, key: `REQ-9${i}`, title, parent: i ? `above-${i - 1}` : null }))
      return { requirements: [...above, { ...open, parent: 'above-2' }] }
    })
  } }),
  name: 'The documents behind the dots of a breadcrumb can be reached with the keyboard',
  play: async ({ canvasElement }) => {
    const main = within(await within(canvasElement).findByRole('main'))
    await expect(await main.findByRole('link', { name: PARENTS[2] })).toBeVisible()
    await expect(main.getByText('…').closest('a, button, [tabindex="0"]'), 'the dots take the focus').not.toBeNull()
    const opener = main.getByRole('button', { name: `Show 2 documents above ${PARENTS[2]}` })
    opener.focus()
    await userEvent.keyboard('{Enter}')
    for (const name of PARENTS.slice(0, 2)) {
      const label = (await screen.findByRole('menuitem', { name })).querySelector('.menu-item-label')!
      await expect(label.scrollWidth, `${name} is not cut`).toBeLessThanOrEqual(label.clientWidth)
    }
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await expect(opener, 'Escape gives the focus back').toHaveFocus()
  },
}
