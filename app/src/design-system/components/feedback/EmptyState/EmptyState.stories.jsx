import { fn } from 'storybook/test'
import { EmptyState } from './EmptyState.jsx'
import { Button } from '../../actions/Button/Button.jsx'

export default {
  title: 'Components/Feedback/Empty state',
  component: EmptyState,
  args: { icon: 'issues', title: 'No issues yet', text: 'Add a task or client request. Legan drafts the first step.' },
  argTypes: { icon: { description: 'Icon for the tile, usually the page icon.' }, title: { description: 'Two to four words.' }, text: { description: 'One short line.' }, children: { control: false, description: 'Actions: one primary, at most one secondary.' } },
  parameters: { layout: 'fullscreen', docs: { description: { component: 'One empty state for every page: icon tile, title, one line, actions.' } } },
  decorators: [Story => <div style={{ height: 420 }}><Story /></div>],
}

export const WithActions = { args: { children: <><Button kind="primary" kbd="C" onClick={fn()}>Create new issue</Button><Button onClick={fn()}>Ask Legan</Button></> } }
export const TextOnly = { args: { icon: 'railInbox', title: 'You’re caught up', text: 'New notifications show up here.' } }
