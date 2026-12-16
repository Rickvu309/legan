import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { page, pageParameters } from '../../StoryPage.jsx'
import { addCongVan, addDeck } from './storySetups.js'

export default {
  title: 'Pages/Documents',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const Documents = { ...page('/documents'), name: 'Recent' }
export const MyDocuments = { ...page('/documents?tab=mine'), name: 'My documents' }
export const SharedWithMe = { ...page('/documents?tab=shared'), name: 'Shared with me' }
export const Library = page('/library')
export const DocumentDetail = { ...page('/document/q1-brief'), name: 'Document detail' }

export const TemplatedDocument = {
  ...page('/document/cong-van-gia-han', { setup: addCongVan }), name: 'Templated document',
}
export const TemplatedDocumentMissingFields = {
  ...page('/document/cong-van-gia-han', { setup: () => addCongVan({ missing: true }) }), name: 'Templated document, missing fields',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Export' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Download Word (.docx)' }))
    const d = within(await screen.findByRole('dialog', { name: 'Some required fields are empty' }))
    await expect(d.getByRole('list')).toHaveTextContent('NumberTo')
    await userEvent.click(d.getByRole('button', { name: 'Fill in fields' }))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Number' })).toHaveFocus())
    await expect(c.getByRole('textbox', { name: 'Number' })).toHaveAttribute('aria-invalid', 'true')
  },
}
export const DeckDocument = {
  ...page('/document/market-entry-deck', { setup: addDeck }), name: 'Deck',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 2,/ }))
    await userEvent.click(c.getByRole('button', { name: 'Layout: Action title' }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Two columns' }))
    await c.findByRole('button', { name: 'Layout: Two columns' })
    await expect(c.getByText('Edited since version 2')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Save version' }))
    const d = within(await screen.findByRole('dialog', { name: 'Save version' }))
    await userEvent.type(d.getByRole('textbox', { name: 'What changed' }), 'Two columns for the answer')
    await userEvent.click(d.getByRole('button', { name: 'Save version' }))
    await c.findByText('Version 3 saved')
  },
}
export const DeckVersions = { ...page('/document/market-entry-deck?v=history', { setup: addDeck }), name: 'Deck version history' }
