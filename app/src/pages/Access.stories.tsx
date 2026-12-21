import type { Meta, StoryObj } from '@storybook/react-vite'
import { page, pageParameters } from './StoryPage.tsx'

const meta = {
  title: 'Pages/Access',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const SignIn: Story = { ...page('/login', { signedOut: true }), name: 'Sign in' }
export const SignUp: Story = { ...page('/signup', { signedOut: true }), name: 'Sign up' }
