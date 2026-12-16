import { page, pageParameters } from './StoryPage.jsx'

export default {
  title: 'Pages/Access',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

export const SignIn = { ...page('/login', { signedOut: true }), name: 'Sign in' }
export const SignUp = { ...page('/signup', { signedOut: true }), name: 'Sign up' }
