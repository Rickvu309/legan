import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor } from 'storybook/test'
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
