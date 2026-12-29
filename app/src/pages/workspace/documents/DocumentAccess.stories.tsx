import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { addServerDocuments } from './storySetups.ts'

const meta = {
  title: 'Pages/Document access',
  id: 'pages-document-access',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const onlyPerson = page('/document/doc-run-1', { setup: () => {
    addServerDocuments()
    update(s => ({ session: { ...s.session, alone: true }, people: s.people.filter(person => person.id === s.session.me) }))
  } })

export const MovedToPrivate: Story = {
  ...onlyPerson,
  name: 'The only person moves a document from Legan to their private documents',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Document options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /^Move to/ }))
    await userEvent.click(await within(await screen.findByRole('menu', { name: 'Move to' })).findByRole('menuitemcheckbox', { name: 'Private documents' }))
    await waitFor(() => expect(getState().documents.find(doc => doc.id === 'doc-run-1')).toMatchObject({ owner: null, draft: true, visibility: 'Restricted' }))
    await expect(await c.findByText('Land rent of 248 million VND is due on Jan 15.')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Document options' })).toBeVisible()
  },
}

export const GeneralAccess: Story = {
  ...onlyPerson,
  name: 'The share menu shows the document’s general access',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Share' }))
    const share = within(await screen.findByRole('dialog', { name: 'Share' }))
    await expect(await share.findByRole('button', { name: /^Access for anyone in / })).toHaveTextContent(/ Edit$/)
  },
}
