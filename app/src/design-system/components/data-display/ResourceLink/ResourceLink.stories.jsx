import { useState } from 'react'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { ResourceLink } from './ResourceLink.jsx'
import { watchedCount } from '../../../hooks/useCut.js'
import { Button, Inline, Popover, Stack, Text, usePopover } from '../../../index.js'
import { readAx } from '../../../testing/accessibility.js'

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
    variant: { control: 'inline-radio', options: ['pill', 'plain'], description: 'pill for links on an issue; plain for a borderless row in a project’s Resources grid. A plain row is an inline-size container, so its parent must give it a width: in a shrink-to-fit parent it collapses.' },
    block: { control: 'boolean', description: 'In a list whose reslink container is under 360px, the pill fills its line and its title wraps whole. A plain row does this on its own.' },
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

const LONG_FILE = 'BaoCaoTaiChinh_Quy4_2026_ChiNhanhHaNoi_BanCuoiCung_DaDuyet.xlsx'
const noop = () => {}

function PhoneWidth({ width }) {
  return (
    <Stack gap={4} style={{ width }}>
      <div role="group" aria-label={`Plain rows at ${width}`} style={{ display: 'grid' }}>
        <ResourceLink variant="plain" icon="docRow" title={LONG_TITLE} onClick={noop} onRemove={noop} />
        <ResourceLink variant="plain" icon="docRow" title="Q1 launch brief" onClick={noop} onRemove={noop} />
        <ResourceLink variant="plain" icon="file" title={LONG_FILE} subtitle="2 KB" onClick={noop} onRemove={noop} />
      </div>
      <div role="group" aria-label={`Block pills at ${width}`} style={{ container: 'reslink / inline-size', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <ResourceLink block icon="docRow" title={LONG_TITLE} onClick={noop} />
        <ResourceLink block icon="docRow" title="Brief" onClick={noop} />
        <ResourceLink block icon="file" title={LONG_FILE} subtitle="2 KB" onClick={noop} onRemove={noop} />
      </div>
      <div role="group" aria-label={`Chips at ${width}`} style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <ResourceLink icon="docRow" title={LONG_TITLE} onRemove={noop} />
      </div>
    </Stack>
  )
}

const rect = el => el.getBoundingClientRect()
const centre = el => { const r = rect(el); return (r.top + r.bottom) / 2 }
const spanOf = el => {
  const range = document.createRange()
  range.selectNodeContents(el)
  return range
}
const isWhole = title => spanOf(title).getBoundingClientRect().width <= title.clientWidth + 1 / 64 && title.scrollWidth <= title.clientWidth
const pitchOf = title => {
  const tops = [...new Set([...spanOf(title).getClientRects()].map(r => Math.round(r.top * 4) / 4))].sort((a, b) => a - b)
  return tops.length < 2 ? 0 : (tops.at(-1) - tops[0]) / (tops.length - 1)
}
const rowParts = (group, name) => {
  const row = within(group).getByText(name).closest('.reslink')
  return { row, title: row.querySelector('.reslink-title'), icon: row.querySelector('.reslink-icon'), sub: row.querySelector('.reslink-sub'), remove: row.querySelector('.reslink-remove') }
}

async function wrapsWhole(group, name, label) {
  const { row, title, icon, sub, remove } = rowParts(group, name)
  const style = getComputedStyle(title)
  const line = parseFloat(style.lineHeight)
  const size = parseFloat(style.fontSize)
  await expect(isWhole(title), `${label}: ${name.slice(0, 12)} shows its whole text`).toBe(true)
  await expect(rect(title).height, `${label}: ${name.slice(0, 12)} takes more than one line`).toBeGreaterThan(line * 1.5)
  await expect(pitchOf(title) / size, `${label}: its lines are ${pitchOf(title).toFixed(1)}px apart at ${size}px text`).toBeGreaterThanOrEqual(1.4)
  const first = rect(title).top + line / 2
  await expect(Math.abs(centre(icon) - first), `${label}: its icon is ${(centre(icon) - first).toFixed(1)}px off the first line`).toBeLessThanOrEqual(1)
  if (remove) await expect(Math.abs(centre(remove) - first), `${label}: its × is ${(centre(remove) - first).toFixed(1)}px off the first line`).toBeLessThanOrEqual(1)
  if (sub) await expect(rect(sub).top, `${label}: its note sits under the name`).toBeGreaterThanOrEqual(rect(title).bottom - 1)
  await expect(rect(row).right, `${label}: it ends inside its list`).toBeLessThanOrEqual(rect(group).right + 0.5)
}

const rowHeight = (group, name) => rect(rowParts(group, name).row).height

export const PhoneNames = {
  name: 'On a narrow list a plain row or a block pill wraps its whole title, and a chip stays one line',
  render: () => (
    <Inline gap={8} align="start">
      <PhoneWidth width={300} />
      <PhoneWidth width={400} />
    </Inline>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const plain = c.getByRole('group', { name: 'Plain rows at 300' })
    const block = c.getByRole('group', { name: 'Block pills at 300' })
    const chips = c.getByRole('group', { name: 'Chips at 300' })
    await wrapsWhole(plain, LONG_TITLE, 'a plain row at 300')
    await wrapsWhole(plain, LONG_FILE, 'a plain file row at 300')
    await wrapsWhole(block, LONG_TITLE, 'a block pill at 300')
    await wrapsWhole(block, LONG_FILE, 'a block file pill at 300')
    await expect(rowHeight(plain, 'Q1 launch brief'), 'a one-line plain row stays 32px').toBe(32)
    await expect(rowHeight(block, 'Brief'), 'a one-line block pill stays 28px').toBe(28)
    const chip = rowParts(chips, LONG_TITLE)
    await expect(isWhole(chip.title), 'a chip keeps its cut title').toBe(false)
    await expect(rect(chip.row).height, 'a chip stays one 28px line').toBe(28)
    await expect(rect(rowParts(block, 'Brief').row).width, 'a short block pill at 300 fills its line').toBe(rect(block).width)
    await expect(rect(rowParts(c.getByRole('group', { name: 'Block pills at 400' }), 'Brief').row).width, 'a short block pill at 400 keeps its own width').toBeLessThan(200)
    const widePlain = c.getByRole('group', { name: 'Plain rows at 400' })
    const wideBlock = c.getByRole('group', { name: 'Block pills at 400' })
    for (const [group, label, height] of [[widePlain, 'plain row', 32], [wideBlock, 'block pill', 28]]) {
      const long = rowParts(group, LONG_TITLE)
      await expect(isWhole(long.title), `a ${label} at 400 keeps one line and cuts its long title`).toBe(false)
      await expect(rect(long.row).height, `a ${label} at 400 stays ${height}px`).toBe(height)
    }
    const long = within(plain).getByRole('button', { name: LONG_TITLE })
    await userEvent.hover(long)
    await new Promise(done => setTimeout(done, 900))
    await expect(screen.queryByRole('tooltip'), 'a whole title shows no tooltip').toBeNull()
    await userEvent.unhover(long)
  },
}

const CHIPS = [['customer-notes.md', '325 B'], [LONG_FILE, '2 KB'], ['delivered+northwind-accept1219b@mail.example.dev']]
const chipName = (title, size) => size ? title + ' ' + size : title

export const ChipNames = {
  name: 'A chip whose long file name or address is broken for wrapping is still named with its plain name and size',
  parameters: { controls: { disable: true } },
  render: () => (
    <Stack gap={2} align="start">
      {CHIPS.map(([title, size]) => <ResourceLink key={title} title={title} subtitle={size} icon="docRow" onClick={noop} onRemove={noop} />)}
      {CHIPS.map(([title, size]) => <ResourceLink key={'link ' + title} title={title} subtitle={size} icon="docRow" href="#files" />)}
    </Stack>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const names = {}
    const want = {}
    for (const [title, size] of CHIPS) {
      for (const role of ['button', 'link']) {
        const read = await readAx(c.getByRole(role, { name: chipName(title, size) }))
        if (read) names[role + ' ' + title] = read.name
        want[role + ' ' + title] = chipName(title, size)
      }
    }
    if (Object.keys(names).length) await expect(names, 'Chromium names each chip with its plain name, and read ' + JSON.stringify(names)).toEqual(want)
  },
}
