import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { page } from '../StoryPage.jsx'
import feature from './feature.json'

export default {
  title: 'Pages/Features/Decks',
  id: 'pages-feature-beta-decks',
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen', controls: { disable: true }, actions: { disable: true } },
}

const DECK = '/beta/deck/retail-2027'
const main = async canvasElement => within(await within(canvasElement).findByRole('main'))
const thumbs = c => c.getAllByRole('option', { name: /^Slide \d+,/ })

/* ---------- index ---------- */

export const Page = {
  ...page(feature.to),
  name: 'Decks',
  play: async ({ canvasElement }) => {
    const m = await main(canvasElement)
    await expect(await m.findByRole('link', { name: 'Chiến lược thâm nhập thị trường bán lẻ 2027' })).toBeVisible()
    const filter = m.getByRole('textbox', { name: 'Filter decks' })
    await userEvent.type(filter, 'T-22')
    await expect(m.queryByRole('link', { name: 'Chiến lược thâm nhập thị trường bán lẻ 2027' })).toBeNull()
    await expect(m.getByRole('link', { name: 'Báo cáo thẩm định Công ty CP Thực phẩm Sao Mai' })).toBeVisible()
    await userEvent.clear(filter)
    await userEvent.type(filter, 'no deck like this')
    await userEvent.click(await m.findByRole('button', { name: 'Clear filter' }))
    await expect(filter).toHaveValue('')
  },
}

export const Gallery = { ...page(feature.to + '?view=gallery'), name: 'Decks, gallery' }
export const ProjectDecks = { ...page(feature.to + '?project=phuc-an-retail'), name: 'Decks in a project' }

// First run, end to end: an empty workspace, a blank deck from the empty state, Legan's outline, then the show.
export const Fresh = {
  ...page(feature.to, { fresh: true }),
  name: 'Fresh workspace',
  play: async ({ canvasElement }) => {
    const m = await main(canvasElement)
    await expect(await m.findByText('No decks yet')).toBeVisible()
    await expect(m.getByRole('button', { name: 'Ask Legan to build' })).toBeVisible()
    await userEvent.click(m.getByRole('button', { name: 'Blank, 1 slide' }))
    const e = await main(canvasElement)
    const cover = await e.findByRole('textbox', { name: 'Slide title' })
    await expect(cover).toHaveValue('')
    await expect(cover).toHaveAttribute('placeholder', 'Deck title')
    await userEvent.type(cover, 'Kế hoạch kinh doanh 2027')
    // An unnamed deck takes its name from the cover slide.
    await expect(e.getByRole('button', { name: 'Rename Kế hoạch kinh doanh 2027' })).toBeVisible()
    await userEvent.click(e.getByRole('button', { name: 'Draft the rest with Legan' }))
    await expect(await e.findByText('Legan drafted 4 new slides', {}, { timeout: 4000 })).toBeVisible()
    await expect(e.getByRole('img', { name: 'Slide 2 before: no slide yet' })).toBeVisible()
    await userEvent.click(e.getByRole('button', { name: 'Accept' }))
    await waitFor(() => expect(thumbs(e)).toHaveLength(5))
    await expect(e.getByText('Version 2 saved')).toBeVisible()
    await expect(e.queryByRole('group', { name: 'Next steps' })).toBeNull()
    await userEvent.click(thumbs(e)[4])
    await userEvent.click(e.getByRole('button', { name: 'Present' }))
    const show = within(await screen.findByRole('dialog', { name: 'Presenting' }))
    await expect(show.getByText('5 / 5')).toBeVisible()
    await userEvent.keyboard('{ArrowRight}')
    await expect(await show.findByText('End of show')).toBeVisible()
    await userEvent.keyboard('{ArrowRight}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Presenting' })).toBeNull())
  },
}

export const FreshNewDeck = {
  ...page(feature.to, { fresh: true }),
  name: 'Fresh workspace, new deck form',
  play: async ({ canvasElement }) => {
    const m = await main(canvasElement)
    await expect(await m.findByText('No decks yet')).toBeVisible()
    await userEvent.click(m.getByRole('button', { name: 'New deck' }))
    const n = await main(canvasElement)
    await userEvent.type(await n.findByRole('textbox', { name: 'Title' }), 'Kế hoạch kinh doanh 2027')
    await userEvent.click(n.getByRole('radio', { name: /^Board update/ }))
    await userEvent.click(n.getByRole('button', { name: 'Create deck' }))
    const e = await main(canvasElement)
    await expect(await e.findByRole('textbox', { name: 'Slide title' })).toHaveValue('Kế hoạch kinh doanh 2027')
    await expect(thumbs(e)).toHaveLength(3)
  },
}

export const FreshBlankDeck = {
  ...page(feature.to, { fresh: true }),
  name: 'Fresh workspace, one-slide deck',
  play: async ({ canvasElement }) => {
    const m = await main(canvasElement)
    await userEvent.click(await m.findByRole('button', { name: 'Blank, 1 slide' }))
    const e = await main(canvasElement)
    await expect(await e.findByRole('group', { name: 'Next steps' })).toBeVisible()
    await userEvent.click(e.getByRole('tab', { name: 'Ask Legan' }))
    await expect(e.getByRole('button', { name: 'Draft the rest of the deck' })).toBeVisible()
    await expect(e.queryByRole('button', { name: 'Turn the points into a chart' })).toBeNull()
    await userEvent.click(e.getByRole('button', { name: 'Make the title shorter' }))
    await expect(await e.findByText('Nothing to change', {}, { timeout: 4000 })).toBeVisible()
    await userEvent.click(e.getByRole('button', { name: 'Close' }))
    await expect(e.getByRole('textbox', { name: 'Speaker notes' })).toBeVisible()
  },
}

export const FreshNewDeckForm = { ...page('/beta/deck/new', { fresh: true }), name: 'Fresh workspace, new deck' }

/* ---------- new deck ---------- */

export const NewDeck = { ...page('/beta/deck/new?project=phuc-an-retail&task=T-20'), name: 'New deck from a task' }

export const BuildWithLegan = {
  ...page('/beta/deck/new?build=1'),
  name: 'Ask Legan to build',
  play: async ({ canvasElement }) => {
    const m = await main(canvasElement)
    const submit = m.getByRole('button', { name: /^Build deck/ })
    await expect(submit).toBeDisabled()
    await userEvent.type(m.getByRole('textbox', { name: 'What should the deck say' }), 'Đề xuất mở rộng sang Đà Nẵng cho HĐQT')
    await userEvent.click(submit)
    // The building and finished decks are different screens, so query the canvas rather than one panel.
    const c = within(canvasElement)
    await expect(await c.findByRole('status', { name: 'Building deck' })).toBeVisible()
    await expect(await c.findByRole('textbox', { name: 'Slide title' }, { timeout: 6000 })).toHaveValue('Đề xuất mở rộng sang Đà Nẵng cho HĐQT')
  },
}

/* ---------- editor ---------- */

export const Editor = {
  ...page(DECK),
  name: 'Deck editor',
  play: async ({ canvasElement }) => {
    const m = await main(canvasElement)
    const title = await m.findByRole('textbox', { name: 'Slide title' })
    await userEvent.clear(title)
    await userEvent.type(title, 'Bán lẻ 2027: lộ trình thâm nhập')
    await expect(thumbs(m)[0]).toHaveAccessibleName('Slide 1, Title: Bán lẻ 2027: lộ trình thâm nhập')
    await expect(m.getByText('Edited since version 4')).toBeVisible()
    await userEvent.click(m.getByRole('button', { name: /^Save version/ }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Save version' }))
    await userEvent.type(dialog.getByRole('textbox', { name: 'What changed' }), 'Shorter cover title{Enter}')
    await expect(await m.findByText('Version 5 saved')).toBeVisible()
  },
}

export const EditPoints = {
  ...page(DECK + '?slide=2'),
  name: 'Edit points and notes',
  play: async ({ canvasElement }) => {
    const m = await main(canvasElement)
    const last = await m.findByRole('textbox', { name: 'Point 4' })
    await userEvent.click(last)
    await userEvent.keyboard('{End}{Enter}Rủi ro chính: chi phí mặt bằng tăng 12%/năm')
    await waitFor(() => expect(m.getByRole('textbox', { name: 'Point 5' })).toHaveValue('Rủi ro chính: chi phí mặt bằng tăng 12%/năm'))
    const notes = m.getByRole('textbox', { name: 'Speaker notes' })
    await userEvent.clear(notes)
    await userEvent.type(notes, 'Dừng ở đây để hỏi ý kiến HĐQT.')
    await userEvent.click(thumbs(m)[0])
    await userEvent.click(thumbs(m)[1])
    await expect(m.getByRole('textbox', { name: 'Speaker notes' })).toHaveValue('Dừng ở đây để hỏi ý kiến HĐQT.')
  },
}

export const ChartSlide = { ...page(DECK + '?slide=4'), name: 'Chart slide' }
export const TableSlide = { ...page(DECK + '?slide=6'), name: 'Table slide' }
export const TwoColumnSlide = { ...page(DECK + '?slide=5'), name: 'Two-column slide' }
export const SectionSlide = { ...page(DECK + '?slide=3'), name: 'Section slide' }

export const Reorder = {
  ...page(DECK),
  name: 'Reorder slides',
  play: async ({ canvasElement }) => {
    const m = await main(canvasElement)
    const second = (await m.findAllByRole('option', { name: /^Slide \d+,/ }))[1]
    await userEvent.click(second)
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
    await waitFor(() => expect(thumbs(m)[2]).toHaveAccessibleName(/^Slide 3, Action title: Phúc An nên vào/))
    await expect(thumbs(m)[1]).toHaveAccessibleName('Slide 2, Section: Thị trường và cạnh tranh')
    await waitFor(() => expect(thumbs(m)[2]).toHaveFocus())
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')
    await waitFor(() => expect(thumbs(m)[1]).toHaveAccessibleName(/^Slide 2, Action title: Phúc An nên vào/))
  },
}

export const AddDuplicateDelete = {
  ...page(DECK),
  name: 'Add, duplicate and delete',
  play: async ({ canvasElement }) => {
    const m = await main(canvasElement)
    await userEvent.click(await m.findByRole('button', { name: 'New slide' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /^Chart/ }))
    await waitFor(() => expect(thumbs(m)).toHaveLength(9))
    await expect(thumbs(m)[1]).toHaveAccessibleName('Slide 2, Chart: Say what the chart shows')
    await userEvent.click(thumbs(m)[1])
    await userEvent.keyboard('{Control>}d{/Control}')
    await waitFor(() => expect(thumbs(m)).toHaveLength(10))
    await userEvent.keyboard('{Delete}')
    await waitFor(() => expect(thumbs(m)).toHaveLength(9))
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(thumbs(m)).toHaveLength(10))
  },
}

export const LayoutPicker = {
  ...page(DECK + '?slide=7'),
  name: 'Change layout',
  play: async ({ canvasElement }) => {
    const m = await main(canvasElement)
    const picker = within(await m.findByRole('radiogroup', { name: 'Layout' }))
    await userEvent.click(picker.getByRole('radio', { name: 'Two columns' }))
    await expect(await m.findByRole('textbox', { name: 'Column 1 heading' })).toBeVisible()
    await expect(thumbs(m)[6]).toHaveAccessibleName(/^Slide 7, Two columns:/)
  },
}

/* ---------- Ask Legan ---------- */

export const AskLegan = {
  ...page(DECK + '?slide=3&panel=legan'),
  name: 'Ask Legan',
  play: async ({ canvasElement }) => {
    const m = await main(canvasElement)
    await userEvent.click(await m.findByRole('button', { name: 'Sharpen the action title' }))
    await expect(await m.findByText('Legan is editing slide 3…')).toBeVisible()
    await expect(await m.findByRole('img', { name: 'Slide 3 after' })).toBeVisible()
    await expect(m.getByRole('img', { name: 'Slide 3 before' })).toBeVisible()
    await userEvent.click(m.getByRole('button', { name: 'Accept' }))
    await expect(await m.findByText('Version 5 saved')).toBeVisible()
    await expect(m.getByRole('textbox', { name: 'Slide title' })).toHaveValue('Thị trường đủ lớn và đang dịch chuyển sang kênh hiện đại')
  },
}

export const AskLeganSlideProposal = {
  ...page(DECK + '?slide=8&panel=legan&ask=' + encodeURIComponent('Sharpen the action title')),
  name: 'Ask Legan, slide proposal',
}

export const AskLeganDeckProposal = {
  ...page(DECK + '?panel=legan&scope=deck&ask=' + encodeURIComponent('Make every title an action title')),
  name: 'Ask Legan, whole deck proposal',
  play: async ({ canvasElement }) => {
    const m = await main(canvasElement)
    await expect(await m.findByText('Legan proposes changes to 5 slides')).toBeVisible()
    await userEvent.click(m.getByRole('button', { name: 'Reject' }))
    await expect(await m.findByRole('textbox', { name: 'Slide title' })).toBeVisible()
    await expect(m.getByText('Version 4 saved')).toBeVisible()
  },
}

/* ---------- history, present, export ---------- */

export const History = {
  ...page(DECK + '?panel=history'),
  name: 'Version history',
  play: async ({ canvasElement }) => {
    const m = await main(canvasElement)
    const versions = within(await m.findByRole('listbox', { name: 'Versions' }))
    await userEvent.click(versions.getByRole('option', { name: /^Version 1/ }))
    await expect(await m.findByText(/Viewing version 1/)).toBeVisible()
    await expect(thumbs(m)).toHaveLength(6)
    await userEvent.click(m.getByRole('button', { name: 'Restore version 1' }))
    await waitFor(() => expect(versions.getByRole('option', { name: /^Version 5/ })).toHaveTextContent('Restored version 1'))
    await expect(m.getByRole('textbox', { name: 'Slide title' })).toBeVisible()
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(thumbs(m)).toHaveLength(8))
  },
}

export const VersionPreview = { ...page(DECK + '?panel=history&version=2'), name: 'Version preview' }
export const UnsavedChanges = { ...page('/beta/deck/sao-mai-dd?slide=6&panel=history'), name: 'Unsaved changes' }
export const SaveVersion = { ...page('/beta/deck/sao-mai-dd?slide=6&save=1'), name: 'Save version' }

export const Present = {
  ...page(DECK + '?slide=4&present=1'),
  name: 'Present mode',
  play: async ({ canvasElement }) => {
    const show = within(await screen.findByRole('dialog', { name: 'Presenting' }))
    await expect(show.getByText('4 / 8')).toBeVisible()
    await userEvent.keyboard('{ArrowRight}')
    await expect(show.getByText('5 / 8')).toBeVisible()
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
    await expect(show.getByText('3 / 8')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Presenting' })).toBeNull())
    const m = await main(canvasElement)
    await userEvent.click(m.getByRole('button', { name: 'Present' }))
    await expect(await screen.findByText('4 / 8')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: /^End show/ }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Presenting' })).toBeNull())
  },
}

export const PresentNotes = { ...page(DECK + '?slide=2&present=1&notes=1'), name: 'Present mode with notes' }

export const Export = {
  ...page(DECK + '?export=1'),
  name: 'Export',
  play: async () => {
    const dialog = within(await screen.findByRole('dialog', { name: 'Export deck' }))
    await expect(dialog.getByRole('radio', { name: /^PowerPoint/ })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(dialog.getByRole('radio', { name: /^PowerPoint/ }))
    await expect(dialog.getByRole('radio', { name: /^PDF/ })).toBeChecked()
    await expect(dialog.getByRole('button', { name: 'Export PDF' })).toBeEnabled()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Export deck' })).toBeNull())
  },
}

/* ---------- loading, error, missing ---------- */

export const Building = { ...page('/beta/deck/supply-chain'), name: 'Building' }

export const Failed = {
  ...page('/beta/deck/portfolio-q4'),
  name: 'Build failed',
  play: async ({ canvasElement }) => {
    const m = await main(canvasElement)
    await expect(await m.findByText('Legan could not build this deck')).toBeVisible()
    await userEvent.click(m.getByRole('button', { name: 'Try again' }))
    const c = within(canvasElement)
    await expect(await c.findByRole('status', { name: 'Building deck' })).toBeVisible()
    await expect(await c.findByRole('textbox', { name: 'Slide title' }, { timeout: 6000 })).toHaveValue('Cập nhật danh mục đầu tư quý 4/2026')
  },
}

export const NotFound = { ...page('/beta/deck/missing-deck'), name: 'Deck not found' }
