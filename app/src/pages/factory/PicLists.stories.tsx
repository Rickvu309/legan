import type { Meta, StoryObj } from '@storybook/react-vite'
import { userEvent, waitFor, within } from 'storybook/test'
import { frameReady, pageParameters } from '../StoryPage.tsx'
import * as agents from './agents/WorstCase.stories.tsx'
import * as comments from './comments/WorstCase.stories.tsx'
import * as documents from './documents/DocumentsWorst.stories.tsx'
import * as feedback from './feedback/FeedbackWorstCase.stories.tsx'
import * as orders from './work-orders/WorkOrdersWorstCase.stories.tsx'
const meta = { title: 'Pic/Lists', id: 'pic-lists', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>
const still = async () => {}
const openPane = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  const beside = within(await within(canvasElement).findByRole('group', { name: 'Beside the text' }))
  await userEvent.click(beside.getByRole('button', { name: /^Comments/ }))
}
const pic = (id: string, width: number, theme: string, at: string, nth: number): Story => ({
  render: () => <iframe title={id} src={`iframe.html?id=${id}&viewMode=story&globals=theme:${theme}`} style={{ display: 'block', width, height: 860, border: 0 }} />,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, found => found.querySelector(at), 15000)
    await new Promise(ok => { setTimeout(ok, 1500) })
    const all = doc.querySelectorAll(at)
    all[Math.min(nth, all.length - 1)]!.scrollIntoView({ block: 'center' })
    await new Promise(ok => { setTimeout(ok, 500) })
    throw new Error(`PICTURE ${width} ${theme} ${all.length}`)
  },
})
export const StateChats: Story = { ...agents.TwoHundredChats, play: still }
export const StatePulls: Story = { ...agents.TwoHundredPullRequests, play: still }
export const StateFiles: Story = { ...agents.ManyChangedFiles, play: still }
export const StateComments: Story = { ...comments.TwoHundredComments, play: openPane }
export const StateDocs: Story = { ...documents.ManyFiles, play: still }
export const StateQuotes: Story = { ...feedback.ManyQuotes, play: still }
export const StateWork: Story = { ...feedback.ManyOrders, play: still }
export const StateTitle: Story = { ...agents.RightToLeftTitle, play: still }
export const StateSaid: Story = { ...comments.RightToLeftComment, play: openPane }
export const StateWords: Story = { ...feedback.RightToLeft, play: still }
export const StateKeys: Story = { ...feedback.WordsBesideAKey, play: still }
export const StateRoad: Story = { ...orders.RightToLeft, play: still }
export const ShootChats1440Light: Story = pic('pic-lists--state-chats', 1440, 'light', '.fac-chats a', 29)
export const ShootChats390Light: Story = pic('pic-lists--state-chats', 390, 'light', '.fac-chats a', 29)
export const ShootChats1440Dark: Story = pic('pic-lists--state-chats', 1440, 'dark', '.fac-chats a', 29)
export const ShootPulls1440Light: Story = pic('pic-lists--state-pulls', 1440, 'light', '.fac-work-rows li', 19)
export const ShootFiles1440Light: Story = pic('pic-lists--state-files', 1440, 'light', '.fac-work-rows li', 19)
export const ShootComments1440Light: Story = pic('pic-lists--state-comments', 1440, 'light', '.cmt-list-threads article', 19)
export const ShootComments390Light: Story = pic('pic-lists--state-comments', 390, 'light', '.cmt-list-threads article', 19)
export const ShootComments1440Dark: Story = pic('pic-lists--state-comments', 1440, 'dark', '.cmt-list-threads article', 19)
export const ShootDocs1440Light: Story = pic('pic-lists--state-docs', 1440, 'light', '.fac-doc-file', 19)
export const ShootDocs390Light: Story = pic('pic-lists--state-docs', 390, 'light', '.fac-doc-file', 19)
export const ShootDocs1440Dark: Story = pic('pic-lists--state-docs', 1440, 'dark', '.fac-doc-file', 19)
export const ShootQuotes1440Light: Story = pic('pic-lists--state-quotes', 1440, 'light', '.fb-quote-row', 9)
export const ShootQuotes390Light: Story = pic('pic-lists--state-quotes', 390, 'light', '.fb-quote-row', 9)
export const ShootQuotes1440Dark: Story = pic('pic-lists--state-quotes', 1440, 'dark', '.fb-quote-row', 9)
export const ShootWork1440Light: Story = pic('pic-lists--state-work', 1440, 'light', '.fac-ref', 4)
export const ShootTitle1440Light: Story = pic('pic-lists--state-title', 1440, 'light', '.fac-work-name', 0)
export const ShootSaid1440Light: Story = pic('pic-lists--state-said', 1440, 'light', '.fac-message-text', 0)
export const ShootWords1440Light: Story = pic('pic-lists--state-words', 1440, 'light', '.fb-text p', 0)
export const ShootKeys1440Light: Story = pic('pic-lists--state-keys', 1440, 'light', '.fac-ref', 2)
export const ShootRoad1440Light: Story = pic('pic-lists--state-road', 1440, 'light', '[data-card="wor-9"] .wor-name', 0)
