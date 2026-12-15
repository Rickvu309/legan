import { expect, fn, userEvent, within } from 'storybook/test'
import { EmptyState, EmptyChord } from './EmptyState.jsx'
import { EmptyIllustration, EMPTY_ILLUSTRATIONS } from './EmptyIllustrations.jsx'
import { Button } from '../../actions/Button/Button.jsx'
import { Kbd } from '../../data-display/Kbd/Kbd.jsx'
import { Icon } from '../../../icons/Icon.jsx'

const docs = <Button onClick={fn()}>Documentation</Button>

export default {
  title: 'Components/Feedback/Empty state',
  component: EmptyState,
  args: {
    illustration: 'issues',
    variant: 'feature',
    title: 'Active issues',
    text: 'Active issues represent work that is currently in flight or should be worked on next. There are currently no active issues in this team. Once an issue moves to the Todo or In Progress state, it will show up here.',
  },
  argTypes: {
    illustration: { control: 'select', options: [undefined, ...Object.keys(EMPTY_ILLUSTRATIONS)], description: 'A drawing name, or any node. Replaces the icon tile.' },
    variant: { control: 'inline-radio', options: ['feature', 'compact'], description: 'feature: title, body and actions. compact: drawing and one caption, centered.' },
    icon: { description: 'Icon for the tile, when there is no illustration.' },
    title: { description: 'Two to four words. In compact, the caption.' },
    text: { description: 'What the page holds and how it fills up.' },
    secondaryText: { control: false, description: 'A second paragraph, like a shortcut tip with inline keys.' },
    children: { control: false, description: 'Actions: one primary, at most one secondary.' },
  },
  parameters: { layout: 'fullscreen', docs: { description: { component: 'One empty state for every page. Feature: Linear\'s isometric drawing, title, body and actions. Compact: drawing and one caption. Without an illustration it keeps the icon tile.' } } },
  decorators: [Story => <div style={{ height: 520, background: 'var(--panel)' }}><Story /></div>],
}

export const Playground = {
  args: { children: <><Button kind="primary" kbd="C" onClick={fn()}>Create new issue</Button>{docs}</> },
}

export const ActiveIssues = {
  args: { onCreate: fn() },
  render: ({ onCreate, ...args }) => <EmptyState {...args}><Button kind="primary" kbd="C" onClick={onCreate}>Create new issue</Button>{docs}</EmptyState>,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('img', { name: 'Issue status discs' })).toBeInTheDocument()
    await userEvent.click(c.getByRole('button', { name: /Create new issue/ }))
    await expect(args.onCreate).toHaveBeenCalled()
  },
}

export const Initiatives = {
  args: {
    illustration: 'initiatives',
    title: 'Initiatives',
    text: 'Initiatives are larger, strategic product efforts that set the direction of your company. They are comprised of all projects that align with the goals of the initiative and allow you to monitor their progress at scale.',
    children: <><Button kind="primary" onClick={fn()}>Create new initiative<EmptyChord keys={['N', 'I']} /></Button>{docs}</>,
  },
}

export const Views = {
  args: {
    illustration: 'views',
    title: 'Views',
    text: 'Create custom views using filters to show only the issues you want to see. You can save, share, and favorite these views for easy access and faster team collaboration.',
    secondaryText: <>You can also save any existing view by clicking the <Icon name="views" size={14} /> icon or by pressing <Kbd>Alt</Kbd><Kbd>V</Kbd>.</>,
    children: <><Button kind="primary" onClick={fn()}>Create new view</Button>{docs}</>,
  },
}

export const ReviewsCompact = { args: { illustration: 'reviews', variant: 'compact', title: 'Nothing to review', text: undefined } }

export const InboxCompact = { args: { illustration: 'inbox', variant: 'compact', title: 'No notification selected', text: undefined } }

export const WorkEmpty = {
  args: {
    illustration: 'work',
    title: 'Work',
    text: 'Hand Legan a task and it works through it here: drafting, checking sources and asking before anything leaves the workspace. Finished runs move to Reviews.',
    children: <><Button kind="primary" kbd="W" onClick={fn()}>Start new work</Button>{docs}</>,
  },
}

export const Projects = {
  args: {
    illustration: 'projects',
    title: 'Projects',
    text: 'Projects group issues toward one outcome with a lead, a target date and progress updates.',
    children: <><Button kind="primary" onClick={fn()}>Create new project<EmptyChord keys={['N', 'P']} /></Button>{docs}</>,
  },
}

export const Documents = {
  args: {
    illustration: 'documents',
    title: 'Documents',
    text: 'Drafts, memos and client files live here. Legan can write the first version from an issue or a thread.',
    children: <><Button kind="primary" onClick={fn()}>Create new document</Button>{docs}</>,
  },
}

export const IconTileLegacy = {
  args: { illustration: undefined, variant: undefined, icon: 'issues', title: 'No issues yet', text: 'Add a task or client request. Legan drafts the first step.', children: <><Button kind="primary" kbd="C" onClick={fn()}>Create new issue</Button><Button onClick={fn()}>Ask Legan</Button></> },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('heading', { name: 'No issues yet' })).toBeInTheDocument()
    await expect(c.getByRole('button', { name: /Create new issue/ })).toBeInTheDocument()
  },
}

export const AllIllustrations = {
  parameters: { layout: 'padded' },
  render: () => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 160px)', gap: 16, padding: 24 }}>
      {Object.keys(EMPTY_ILLUSTRATIONS).map(name => (
        <div key={name} style={{ display: 'grid', placeItems: 'center', gap: 12, height: 180, borderRadius: 'var(--r-card)', boxShadow: 'inset 0 0 0 .7px var(--rule)' }}>
          <EmptyIllustration name={name} />
          <span style={{ fontSize: 12, color: 'var(--caption)' }}>{name}</span>
        </div>
      ))}
    </div>
  ),
}
