import { useState } from 'react'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { ResourceLink } from './ResourceLink.jsx'
import { watchedCount } from '../../../hooks/useCut.js'
import { Button, Inline, Popover, Stack, Text, usePopover } from '../../../index.js'

const summaries = {
  pr: 'Checks the contact email before saving a new client.',
  figma: 'Three frames cover client details, document upload and confirmation.',
  slack: 'Lan asked to add a second contact to the intake form.',
  doc: 'The client and lead counsel both sign this letter.',
  ci: 'The upload test timed out while attaching a PDF.',
}

function Resource({ id, onClick, onRemove, ...props }) {
  const preview = usePopover()
  if (props.href) return <ResourceLink {...props} onClick={onClick} onRemove={onRemove} />
  return <>
    <ResourceLink {...props} ref={preview.ref} aria-haspopup="dialog" aria-expanded={preview.open}
      onClick={() => { preview.toggle(); onClick(id) }} onRemove={onRemove} />
    {preview.open && <Popover anchor={preview.anchor} label={props.title} width={272} onClose={preview.close}>
      <Stack gap={1} padding={3}>
        <Text weight="medium" tone="heading">{props.title}</Text>
        <Text tone="muted">{summaries[id] || props.subtitle}</Text>
      </Stack>
    </Popover>}
  </>
}

const RESOURCES = [
  { id: 'pr', title: 'PR #3545', subtitle: 'Fix intake form validation', icon: 'connection', tone: 'review' },
  { id: 'figma', title: 'Intake flow spec', subtitle: 'Figma', icon: 'draftDoc', tone: 'neutral' },
  { id: 'slack', title: '#matter-review', subtitle: 'Slack thread', icon: 'mail', tone: 'neutral' },
  { id: 'doc', title: 'Engagement letter template', subtitle: 'legan.app', icon: 'docLink', tone: 'pending' },
  { id: 'ci', title: 'Build 1182', subtitle: 'Checks failed', icon: 'automations', tone: 'error' },
]

export default {
  title: 'Molecules/Data display/Resource link',
  id: 'components-data-display-resourcelink',
  component: ResourceLink,
  render: args => <Resource {...args} />,
  args: { title: 'Intake flow spec', subtitle: 'Figma', icon: 'draftDoc', tone: 'neutral', onClick: fn() },
  argTypes: {
    title: { control: 'text', description: 'Resource name: a PR number, file or thread.' },
    subtitle: { control: 'text', description: 'Muted meta after the title: source, branch or state.' },
    icon: { control: 'text', description: 'Icon name from icons.js, or a node for a brand mark.' },
    tone: { control: 'inline-radio', options: ['neutral', 'accent', 'review', 'pending', 'error'], description: 'Status dot color. neutral hides the dot.' },
    variant: { control: 'inline-radio', options: ['pill', 'plain'], description: 'pill for links on an issue; plain for a borderless row in a project’s Resources grid.' },
    href: { control: 'text', description: 'Opens the resource in a new tab.' },
    onClick: { description: 'Makes the pill a button.' },
    onRemove: { control: false, description: 'Adds a remove button, shown on hover.' },
    className: { table: { disable: true } },
  },
  parameters: { layout: 'padded', docs: { description: { component: 'Linear’s compact resource pill for links attached to an issue or project: GitHub pull requests, Figma specs, Slack threads, docs. The dot shows the resource’s state.' } } },
}

export const Playground = {}

function Resources({ onClick, onRemove }) {
  const [hidden, hide] = useState([])
  return (
    <Inline wrap style={{ maxWidth: 560 }}>
      {RESOURCES.filter(r => !hidden.includes(r.id)).map(resource => (
        <Resource key={resource.id} {...resource} onClick={onClick}
          onRemove={onRemove && (() => { hide([...hidden, resource.id]); onRemove(resource.id) })} />
      ))}
      {hidden.length > 0 && <Button kind="ghost" onClick={() => hide(hidden.slice(0, -1))}>Undo removal</Button>}
    </Inline>
  )
}

export const Variants = { render: ({ onClick }) => <Resources onClick={onClick} /> }

export const Removable = {
  args: { onRemove: fn() },
  render: ({ onRemove, onClick }) => <Resources onClick={onClick} onRemove={onRemove} />,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Intake flow spec Figma' }))
    await expect(args.onClick).toHaveBeenCalledWith('figma')
    await expect(await screen.findByRole('dialog', { name: 'Intake flow spec' })).toHaveTextContent('Three frames')
    await userEvent.keyboard('{Escape}')
    const remove = { name: 'Remove PR #3545' }
    await userEvent.click(c.getByRole('button', remove))
    await expect(args.onRemove).toHaveBeenCalledWith('pr')
    await expect(c.queryByRole('button', remove)).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Undo removal' }))
    await expect(c.getByRole('button', remove)).toBeInTheDocument()
  },
}

const PROJECT_DOCS = [
  { id: 'brief', title: 'Q1 launch brief', icon: 'docRow' },
  { id: 'notes', title: 'Customer list notes', icon: 'docRow' },
  { id: 'pr', title: 'PR #3545', icon: 'connection' },
]

export const Plain = {
  args: { onRemove: fn() },
  render: ({ onClick, onRemove }) => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', maxWidth: 560 }}>
      {PROJECT_DOCS.map(d => <ResourceLink key={d.id} variant="plain" {...d} onClick={() => onClick(d.id)} onRemove={() => onRemove(d.id)} />)}
    </div>
  ),
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const brief = c.getByRole('button', { name: 'Q1 launch brief' })
    await expect(brief.closest('.reslink').getBoundingClientRect().width).toBeGreaterThan(200)
    await userEvent.click(brief)
    await expect(args.onClick).toHaveBeenCalledWith('brief')
    await userEvent.click(c.getByRole('button', { name: 'Remove Customer list notes' }))
    await expect(args.onRemove).toHaveBeenCalledWith('notes')
  },
}

const LONG_TITLE = 'Biên bản họp hội đồng quản trị về kế hoạch mở rộng thị trường'

export const CutTitle = {
  name: 'A cut title names itself in a tooltip on hover and keyboard focus',
  render: () => (
    <div style={{ display: 'grid', gap: 8, width: 220 }}>
      <ResourceLink title={LONG_TITLE} icon="docRow" onClick={() => {}} />
      <ResourceLink title="Q1 launch brief" icon="docRow" onClick={() => {}} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const long = c.getByRole('button', { name: LONG_TITLE })
    const short = c.getByRole('button', { name: 'Q1 launch brief' })
    await userEvent.hover(long)
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(LONG_TITLE), { timeout: 3000 })
    await userEvent.unhover(long)
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    await userEvent.tab()
    await expect(long).toHaveFocus()
    await waitFor(() => expect(screen.getByRole('tooltip'), 'keyboard focus shows the whole title').toHaveTextContent(LONG_TITLE))
    await userEvent.tab()
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    await userEvent.hover(short)
    await new Promise(done => setTimeout(done, 900))
    await expect(screen.queryByRole('tooltip'), 'a whole title shows no tooltip').toBeNull()
    await userEvent.unhover(short)
  },
}

export const CutTitleHovered = {
  name: 'A cut title with the pointer on it',
  render: CutTitle.render,
  play: async ({ canvasElement }) => {
    const long = within(canvasElement).getByRole('button', { name: LONG_TITLE })
    await userEvent.hover(long)
    await new Promise(done => setTimeout(done, 1200))
    await expect(long).toBeVisible()
  },
}

const MANY = Array.from({ length: 200 }, (_, i) => i % 2 ? `Brief ${i + 1}` : `${LONG_TITLE} ${i + 1}`)

function ManyResources() {
  const [shown, show] = useState(true)
  const [wide, widen] = useState(false)
  return (
    <Stack gap={2}>
      <Inline>
        <Button kind="ghost" onClick={() => widen(!wide)}>{wide ? 'Narrow the list' : 'Widen the list'}</Button>
        <Button kind="ghost" onClick={() => show(!shown)}>{shown ? 'Hide the links' : 'Show the links'}</Button>
      </Inline>
      {shown && <div style={{ display: 'grid', gap: 4, width: wide ? 640 : 220 }}>
        {MANY.map(title => <ResourceLink key={title} title={title} icon="docRow" onClick={() => {}} />)}
      </div>}
    </Stack>
  )
}

const titleWatchers = new Set()

function countTitleWatchers() {
  titleWatchers.clear()
  const observe = ResizeObserver.prototype.observe
  ResizeObserver.prototype.observe = function (target, options) {
    if (target.classList?.contains('reslink-title')) titleWatchers.add(this)
    return observe.call(this, target, options)
  }
  return () => { ResizeObserver.prototype.observe = observe }
}

async function tipShows(link, title) {
  link.scrollIntoView({ block: 'center' })
  await userEvent.hover(link)
  await waitFor(() => expect(screen.getByRole('tooltip'), `${title} shows its tooltip`).toHaveTextContent(title), { timeout: 3000 })
  await userEvent.unhover(link)
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
}

async function noTip(link, title) {
  link.scrollIntoView({ block: 'center' })
  await userEvent.hover(link)
  await new Promise(done => setTimeout(done, 900))
  await expect(screen.queryByRole('tooltip'), `${title} shows no tooltip`).toBeNull()
  await userEvent.unhover(link)
}

export const ManyLinks = {
  name: 'Two hundred links share one watcher and let go of it when they leave',
  beforeEach: countTitleWatchers,
  render: () => <ManyResources />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const link = title => c.getByRole('button', { name: title })
    await waitFor(() => expect(c.getAllByRole('button', { name: /^(Brief|Biên)/ })).toHaveLength(200))
    await expect(titleWatchers.size, `${titleWatchers.size} resize observers watch the 200 titles`).toBe(1)
    await waitFor(() => expect(watchedCount(), 'every title is watched').toBe(200))
    const first = MANY[0]
    const last = MANY[198]
    const short = MANY[199]
    await tipShows(link(first), first)
    await tipShows(link(last), last)
    await noTip(link(short), short)
    await userEvent.click(c.getByRole('button', { name: 'Widen the list' }))
    await noTip(link(last), last)
    await userEvent.click(c.getByRole('button', { name: 'Narrow the list' }))
    await tipShows(link(last), last)
    await userEvent.click(c.getByRole('button', { name: 'Hide the links' }))
    await waitFor(() => expect(watchedCount(), 'nothing is watched after the links leave').toBe(0))
  },
}
