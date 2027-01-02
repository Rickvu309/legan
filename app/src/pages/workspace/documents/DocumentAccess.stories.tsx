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

const aloneWithDocuments = () => {
  addServerDocuments()
  update(s => ({ session: { ...s.session, alone: true }, people: s.people.filter(person => person.id === s.session.me) }))
}

const onlyPerson = page('/document/doc-run-1', { setup: aloneWithDocuments })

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

const opensShare = async (canvasElement: HTMLElement) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Share' }))
  return within(await screen.findByRole('dialog', { name: 'Share' }))
}

export const ShareAlone: Story = {
  ...onlyPerson,
  name: 'Share tells the only person that nobody else can open the link, and how to send the document',
  play: async ({ canvasElement }) => {
    const share = await opensShare(canvasElement)
    await expect(await share.findByText('Only you can open the link. To send this document, download it as Word or PDF.')).toBeVisible()
    await expect(share.getByRole('button', { name: 'Copy link' })).toBeVisible()
  },
}

export const ShareAloneNoDownload: Story = {
  ...page('/document/doc-run-1', { setup: () => {
    aloneWithDocuments()
    update(s => ({ settings: { ...s.settings, features: { ...s.settings.features, documents: { ...s.settings.features?.documents, export: false } } } }))
  } }),
  name: 'Share names no download where the workspace has turned downloads off',
  play: async ({ canvasElement }) => {
    const share = await opensShare(canvasElement)
    await expect(await share.findByText('Only you can open the link.')).toBeVisible()
    await expect(share.queryByText(/download/)).toBeNull()
  },
}

export const ShareWithOthers: Story = {
  ...page('/document/doc-run-1', { setup: addServerDocuments }),
  name: 'Share in a workspace with more people doesn’t say that only you can open the link',
  play: async ({ canvasElement }) => {
    const share = await opensShare(canvasElement)
    await expect(await share.findByRole('button', { name: 'Copy link' })).toBeVisible()
    await expect(share.queryByText(/Only you can open/)).toBeNull()
  },
}

const inPortal = () => {
  addServerDocuments()
  update(s => ({
    workspace: { ...s.workspace, name: 'Studio', isShared: true, role: 'Member' },
    projects: [{ ...s.projects[0]!, id: 'portal', name: 'Portal', team: null as unknown as string, lead: null, members: [] }, ...s.projects],
    documents: s.documents.map(doc => doc.id === 'doc-run-1' ? { ...doc, owner: s.people.find(person => person.id !== s.session.me)?.id ?? null, project: 'portal', team: undefined, visibility: 'Portal', access: [] } : doc),
  }))
}

export const AccessFromProject: Story = {
  ...page('/document/doc-run-1', { setup: inPortal }),
  name: 'Share says that a document in a project without a team opens through the project',
  play: async ({ canvasElement }) => {
    const share = await opensShare(canvasElement)
    await expect(await share.findByText('From project Portal')).toBeVisible()
    await expect(share.getByText('Can edit')).toBeVisible()
  },
}

const LONG_PROJECT = 'Thiết kế và phát triển cổng thông tin cho khách hàng tại Thành phố Hồ Chí Minh'
const LONG_EMAIL = 'nguyen.thi.phuong.thao@international-advisory.example.com'

export const LongProject: Story = {
  ...page('/document/doc-run-1', { setup: () => {
    inPortal()
    update(s => ({
      projects: s.projects.map(p => p.id === 'portal' ? { ...p, name: LONG_PROJECT } : p),
      people: s.people.map(p => p.id === s.session.me ? { ...p, name: 'Nguyễn Thị Phương Thảo Đặng Ngọc Hân' } : p),
    }))
  } }),
  play: async ({ canvasElement }) => {
    const share = await opensShare(canvasElement)
    await expect(await share.findByText(`From project ${LONG_PROJECT}`)).toBeVisible()
    await expect(share.getByText('Can edit')).toBeVisible()
  },
}

export const SearchByEmail: Story = {
  ...page('/document/doc-run-1', { setup: () => {
    addServerDocuments()
    update(s => ({ people: s.people.map(p => p.id === 'ln' ? { ...p, name: 'H', email: LONG_EMAIL } : p) }))
  } }),
  play: async ({ canvasElement }) => {
    const share = await opensShare(canvasElement)
    await userEvent.type(share.getByRole('combobox'), 'nguyen.thi')
    await expect(await share.findByRole('option', { name: /nguyen.thi.phuong.thao/ })).toHaveTextContent(LONG_EMAIL)
  },
}
