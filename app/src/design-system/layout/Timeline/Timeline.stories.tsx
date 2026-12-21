import { useId, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, within } from 'storybook/test'
import { Menu, usePopover } from '../../index.ts'
import { Timeline, TimelineRow, TimelineBar, MilestoneMarker } from './Timeline.tsx'
import type { TimelineProps, TimelineTone } from './Timeline.tsx'

type Milestone = [label: string, percent: number, done: boolean]

interface Project {
  title: string
  team: string
  icon: string
  phase: string
  start: number
  span: number
  progress: number
  milestones: Milestone[]
}

interface TimelineStoryArgs extends TimelineProps {
  onBarClick: (title: string) => void
  onMilestoneClick: (label: string) => void
}

interface ProjectTrackProps {
  project: Project
  onBarClick: (title: string) => void
  onMilestoneClick: (label: string) => void
}

const PROJECTS: Project[] = [
  { title: 'Client intake portal', team: 'Ops', icon: 'project', phase: 'Rollout', start: 4, span: 44,
    progress: 100, milestones: [['Discovery', 27, true], ['Launch', 38, true]] },
  { title: 'Matter review', team: 'Work', icon: 'agent', phase: 'Testing', start: 30, span: 45,
    progress: 48, milestones: [['Beta', 53, true], ['General availability', 65, false]] },
  { title: 'Billing migration', team: 'Finance', icon: 'finance', phase: 'Import', start: 58, span: 36,
    progress: 12, milestones: [['Data cutover', 80, false]] },
]

function ProjectTrack({ project, onBarClick, onMilestoneClick }: ProjectTrackProps) {
  const menu = usePopover()
  const titleId = useId()
  const [progress, update] = useState(project.progress)
  const [milestones, setMilestones] = useState(project.milestones)
  const completed = milestones.filter(([, , done]) => done).length
  const count = completed + '/' + milestones.length + (milestones.length === 1 ? ' milestone' : ' milestones')
  const toggle = (label: string) => {
    setMilestones(milestones.map(([name, percent, done]): Milestone => [name, percent, label === name ? !done : done]))
    onMilestoneClick(label)
  }
  return (
    <TimelineRow label={<span id={titleId}>{project.title}</span>} sublabel={project.team + ', ' + count} icon={project.icon}>
      <TimelineBar ref={menu.ref} startPercent={project.start} widthPercent={project.span} label={project.phase}
        progress={progress} aria-describedby={titleId} aria-haspopup="menu"
        aria-expanded={menu.open} onClick={() => { onBarClick(project.title); menu.toggle() }} />
      {menu.open && <Menu label="Set progress" anchor={menu.anchor} onClose={menu.close}
        items={[0, 25, 50, 75, 100].map(value => ({
          id: String(value), label: value + '%', radio: true, checked: progress === value, onSelect: () => update(value),
        }))} />}
      {milestones.map(([label, percent, done]) => (
        <MilestoneMarker key={label} percent={percent} label={label} completed={done} aria-pressed={done} onClick={() => toggle(label)} />
      ))}
    </TimelineRow>
  )
}

const meta = {
  title: 'Organisms/Layout/Timeline',
  id: 'layout-timeline',
  component: Timeline,
  subcomponents: { TimelineRow, TimelineBar, MilestoneMarker },
  args: { columns: ['Q1 2026', 'Q2 2026', 'Q3 2026', 'Q4 2026'], todayPercent: 54, onBarClick: fn(), onMilestoneClick: fn() },
  argTypes: {
    columns: { control: 'object', description: 'Equal-width column labels across the track: months or quarters.' },
    todayPercent: { control: { type: 'range', min: 0, max: 100 }, description: 'Where today falls across the track, 0-100. Omit to hide the line.' },
    children: { control: false, description: 'TimelineRow elements, each holding TimelineBar and MilestoneMarker.' },
    onBarClick: { table: { disable: true } },
    onMilestoneClick: { table: { disable: true } },
    className: { table: { disable: true } },
  },
  render: ({ onBarClick, onMilestoneClick, ...args }) => (
    <Timeline {...args}>
      {PROJECTS.map(project => (
        <ProjectTrack key={project.title} project={project} onBarClick={onBarClick} onMilestoneClick={onMilestoneClick} />
      ))}
    </Timeline>
  ),
  parameters: { layout: 'padded' },
} satisfies Meta<TimelineStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Tones: Story = {
  render: args => (
    <Timeline columns={['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']} todayPercent={args.todayPercent}>
      {(['accent', 'review', 'pending', 'error', 'muted'] satisfies TimelineTone[]).map((tone, i) => (
        <TimelineRow key={tone} label={tone[0]!.toUpperCase() + tone.slice(1)} icon="project">
          <TimelineBar startPercent={i * 10} widthPercent={50} label={`Tone ${tone}`} progress={30 + i * 15} tone={tone} />
        </TimelineRow>
      ))}
    </Timeline>
  ),
}

export const Interactive: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const milestone = c.getByRole('button', { name: 'Milestone General availability' })
    await userEvent.click(milestone)
    await expect(args.onMilestoneClick).toHaveBeenCalledWith('General availability')
    await expect(milestone).toHaveAttribute('aria-pressed', 'true')
    await expect(c.getByText('Work, 2/2 milestones')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Import 12% done', description: 'Billing migration' }))
    await expect(args.onBarClick).toHaveBeenCalledWith('Billing migration')
    await userEvent.click(await screen.findByRole('menuitemradio', { name: '25%' }))
    await expect(c.getByRole('button', { name: 'Import 25% done', description: 'Billing migration' })).toBeVisible()
  },
}
