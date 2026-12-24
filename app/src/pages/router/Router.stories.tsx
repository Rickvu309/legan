import type { Meta, StoryObj } from '@storybook/react-vite'
import { userEvent, within } from 'storybook/test'
import { page, pageParameters } from '../StoryPage.tsx'

const meta = { title: 'Pages/Router', id: 'pages-router', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta
export default meta

type Story = StoryObj<typeof meta>

export const Several: Story = page('/router')
export const NoComputer: Story = page('/router?demo=empty')
export const OneComputer: Story = page('/router?demo=one')
export const AllOffline: Story = page('/router?demo=offline')
export const LongNames: Story = page('/router?demo=long')
export const CustomAddress: Story = page('/router?demo=address')
export const MissingSignIn: Story = page('/router?demo=sign-in')
export const SignInCommands: Story = page('/router?demo=commands')
export const Reported: Story = page('/router?demo=reported')
export const OldReport: Story = page('/router?demo=old')
export const NotReported: Story = page('/router?demo=unknown')
export const Waiting: Story = page('/router?demo=waiting')
export const Stopped: Story = page('/router?demo=stopped')
export const EmptyLog: Story = page('/router?demo=quiet')
export const Loading: Story = page('/router?demo=loading')
export const Error: Story = page('/router?demo=error')
export const Computer: Story = page('/router/computer/laptop')
export const OfflineComputer: Story = page('/router/computer/studio')
export const Hub: Story = page('/router?demo=hub')
export const WithConversation: Story = page('/router?demo=thread')
export const Dark: Story = { ...page('/router'), globals: { theme: 'dark' } }
export const DifferentSignInAndDisconnected: Story = page('/router?demo=accounts')
export const ComputerFull: Story = page('/router?demo=full')
export const JobReasons: Story = page('/router?demo=reasons')
export const TwoAccounts: Story = {
  ...page('/router?demo=two'),
  play: async ({ canvasElement }) => {
    const menu = await within(canvasElement).findByRole('button', { name: /^Documents and decks:/ })
    menu.scrollIntoView({ block: 'center' })
    await userEvent.click(menu)
  },
}
export const AccountActions: Story = page('/router/computer/laptop?demo=accounts')
