import { PageOutline } from '../../src/design-system'

const items = [
  { id: 'before-you-start', text: 'Before you start', depth: 2 },
  { id: 'install-the-runner', text: 'Install the runner', depth: 2 },
  { id: 'on-macos', text: 'On macOS', depth: 3 },
  { id: 'sign-in', text: 'Sign in', depth: 2 },
]

export default function InstallOutline() {
  return <PageOutline items={items} active="install-the-runner" />
}
