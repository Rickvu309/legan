import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Blueprint } from '../../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'

const meta = { title: 'Pages/Factory requirements, worst case', id: 'pages-factory-requirements-worst', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const now = atClock(STORY_NOW)
const UNBROKEN = 'Nhac_khach_hang_truoc_han_thanh_toan_hoa_don_qua_thu_dien_tu_va_tin_nhan_ban_cuoi_cung'
const framed = (story: string, width: number) => inFrame(`pages-factory-requirements-worst--${story}`, width, `Requirement at ${width} px`)
const opened = (canvasElement: HTMLElement, story: string, selector: string) =>
  frameReady(canvasElement, `pages-factory-requirements-worst--${story}`, (found: Document) => found.querySelector(selector))

const addBlueprints = (made: Partial<Blueprint>[]) => () => update(s => {
  const [base] = s.blueprints!
  return { blueprints: [...s.blueprints!, ...made.map((one, i): Blueprint => ({ ...base!, id: `worst-${i}`, key: `BP-${100 + i}`, ...one }))] }
})

const OLDER = Array.from({ length: 24 }, (): Partial<Blueprint> => ({ approved: { revision: 1, at: '2027-01-08T04:00:00.000Z', by: 'mv', requirements: [{ id: 'rqm-1', revision: 1 }] } }))

export const ManyOlder: Story = { ...page('/requirement/REQ-1', { now, setup: addBlueprints(OLDER) }), name: 'Requirement, 24 blueprints approved with earlier text' }

export const ManyOlderOnAPhone: Story = {
  ...framed('many-older', 320),
  name: 'The note about earlier text leaves room for the requirement at 320 px',
  play: async ({ canvasElement }) => {
    const { doc } = await opened(canvasElement, 'many-older', '.doc-column .callout')
    await waitFor(() => expect(doc.querySelector('.doc-column .callout')!.getBoundingClientRect().height).toBeLessThanOrEqual(200))
  },
}

export const LongNote: Story = {
  ...page('/requirement/REQ-3', { now, setup: addBlueprints([{ title: UNBROKEN, requirements: ['rqm-3'], approved: null, revision: null, revisionMark: null }]) }),
  name: 'Requirement, its blueprint has one long word as a title',
}

export const LongNoteOnAPhone: Story = {
  ...framed('long-note', 320),
  name: 'The line about the blueprint is not cut at 320 px',
  play: async ({ canvasElement }) => {
    const { doc } = await opened(canvasElement, 'long-note', '.doc-column .fac-note')
    const text = doc.createRange()
    text.selectNodeContents(doc.querySelector('.doc-column .fac-note')!)
    await waitFor(() => expect(text.getBoundingClientRect().right).toBeLessThanOrEqual(doc.querySelector('.doc-scroll')!.getBoundingClientRect().right))
  },
}

export const ManyCriteria: Story = {
  ...page('/factory/onboarding/requirements', { now }),
  name: 'New requirement, 40 criteria',
  play: async ({ canvasElement }) => {
    await userEvent.click((await within(canvasElement).findAllByRole('button', { name: 'New requirement' }))[0]!)
    const dialog = within(await screen.findByRole('dialog', { name: 'New requirement' }))
    await userEvent.click(dialog.getByRole('textbox', { name: 'Add a criterion' }))
    await userEvent.paste(Array.from({ length: 40 }, (_, i) => `- Clients in group ${i + 1} get one email three days before the due date`).join('\n'))
    await expect(await dialog.findByRole('textbox', { name: 'Criterion 40' })).toBeInTheDocument()
  },
}

export const ManyCriteriaOnAPhone: Story = {
  ...framed('many-criteria', 390),
  name: 'Create stays in view while a long new requirement scrolls at 390 px',
  play: async ({ canvasElement }) => {
    const { doc } = await opened(canvasElement, 'many-criteria', '[aria-label="Criterion 40"]')
    const dialog = doc.querySelector<HTMLElement>('.dialog.ni')!
    dialog.scrollTop = 0
    const create = within(dialog).getByRole('button', { name: 'Create requirement' })
    await waitFor(() => expect(create.getBoundingClientRect().bottom).toBeLessThanOrEqual(dialog.getBoundingClientRect().bottom))
  },
}
