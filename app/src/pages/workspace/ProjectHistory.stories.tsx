import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { ProjectDay } from '../../../../shared/index.ts'
import { getState, update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'

const meta = {
  title: 'Pages/Project history',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type History = ReturnType<typeof getState>['projectHistory']

const ID = 'q1-launch'
const FIRST = Date.parse('2027-01-05'), TODAY = Date.parse('2027-01-15')
const KNOWN: ProjectDay[] = [
  { day: '2027-01-05', done: 0, active: 0, todo: 4 },
  { day: '2027-01-08', done: 0, active: 3, todo: 1 },
  { day: '2027-01-11', done: 1, active: 3, todo: 8 },
]
const LINES = {
  scope: [['01-05', 4], ['01-07', 4], ['01-08', 4], ['01-10', 4], ['01-11', 12], ['01-14', 12], ['01-15', 9]],
  started: [['01-05', 0], ['01-07', 0], ['01-08', 3], ['01-10', 3], ['01-11', 4], ['01-14', 4], ['01-15', 6]],
  done: [['01-05', 0], ['01-07', 0], ['01-08', 0], ['01-10', 0], ['01-11', 1], ['01-14', 1], ['01-15', 2]],
} as const

const known = (history: History) => () => update({ projectHistory: history })
const oneDay: History = { [ID]: [{ day: '2027-01-15', done: 2, active: 4, todo: 3 }] }

async function openChart(canvasElement: HTMLElement) {
  const c = within(canvasElement)
  await userEvent.click(await c.findByRole('button', { name: 'Open project details' }))
  const chart = await c.findByRole('img', { name: '9 in scope, 6 started, 2 completed as of Jan 15' })
  chart.closest('.wx-progress')!.scrollIntoView({ block: 'end' })
  return chart
}

function pointsOf(chart: Element, line: string) {
  const [left, top, bottom] = [0, 8, Number(chart.querySelector('.wx-axis')!.getAttribute('y1'))]
  const width = chart.querySelector<SVGLineElement>('.wx-today')!.x1.baseVal.value - left
  return [...chart.querySelector('.wx-' + line)!.getAttribute('d')!.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map(([, x, y]) => [
    new Date(FIRST + Math.round((Number(x) - left) / width * (TODAY - FIRST) / 864e5) * 864e5).toISOString().slice(5, 10),
    Math.round((bottom - Number(y)) / (bottom - top) * 12 * 10) / 10,
  ])
}

const labels = (chart: Element) => [...chart.querySelectorAll('.wx-tick')].map(tick => tick.textContent)

async function noLines(chart: Element) {
  await expect(chart.querySelectorAll('path')).toHaveLength(0)
  await expect(chart.querySelectorAll('circle')).toHaveLength(2)
}

export const ProjectHistoryKnown: Story = {
  ...page('/project/' + ID, { setup: known({ [ID]: KNOWN }) }), name: 'Project chart follows the known history',
  play: async ({ canvasElement }) => {
    const chart = await openChart(canvasElement)
    for (const [line, points] of Object.entries(LINES)) await expect(pointsOf(chart, line), line).toEqual(points)
    await expect(chart.querySelectorAll('path'), 'three lines and one area, no forecast').toHaveLength(4)
    await expect(labels(chart)).toEqual(['Jan 5', 'Jan 15'])
    const photo = within(chart.closest<HTMLElement>('.wx-progress')!).getByText('LN').closest('.avatar')!.getBoundingClientRect()
    await expect(photo.width, 'a person’s picture is round').toBe(photo.height)
  },
}

export const ProjectHistoryNoTarget: Story = {
  ...page('/project/' + ID, { setup: () => update(s => ({ projectHistory: { [ID]: KNOWN }, projects: s.projects.map(p => p.id === ID ? { ...p, target: '' } : p) })) }), name: 'Project chart without a target stops at today',
  play: async ({ canvasElement }) => {
    const chart = await openChart(canvasElement)
    await expect(labels(chart)).toEqual(['Jan 5', 'Jan 15', 'No target'])
    for (const [line, points] of Object.entries(LINES)) await expect(pointsOf(chart, line), line).toEqual(points)
  },
}

export const ProjectHistoryTargetPassed: Story = {
  ...page('/project/' + ID, { setup: () => update(s => ({ projectHistory: { [ID]: KNOWN }, projects: s.projects.map(p => p.id === ID ? { ...p, target: 'Jan 14' } : p) })) }), name: 'Project chart puts a passed target before today',
  play: async ({ canvasElement }) => {
    const chart = await openChart(canvasElement)
    await expect(labels(chart)).toEqual(['Jan 5', 'Jan 14', 'Jan 15'])
    const ticks = [...chart.querySelectorAll('.wx-tick')].map(tick => tick.getBoundingClientRect())
    await expect(ticks[1]!.right).toBeLessThan(ticks[2]!.left)
    await expect(ticks[2]!.right).toBeLessThanOrEqual(chart.getBoundingClientRect().right + 1)
  },
}

export const ProjectHistoryOneDay: Story = {
  ...page('/project/' + ID, { setup: known(oneDay) }), name: 'Project chart with one day of history shows counts and no line',
  play: async ({ canvasElement }) => {
    const chart = await openChart(canvasElement)
    await noLines(chart)
    const card = within(chart.closest<HTMLElement>('.wx-progress')!)
    for (const [name, count] of [['Scope', '9'], ['Started', '6'], ['Completed', '2']] as const) await expect(card.getByText(name).parentElement!).toHaveTextContent(name + count)
  },
}

export const ProjectHistoryArrives: Story = {
  ...page('/project/' + ID, { setup: known(undefined) }), name: 'Project chart keeps its place while the history loads or fails',
  play: async ({ canvasElement }) => {
    const chart = await openChart(canvasElement)
    const card = chart.closest('.wx-progress')!
    const place = () => [chart, card].map(el => { const { top, height } = el.getBoundingClientRect(); return [Math.round(top), Math.round(height)] })
    await expect(chart.querySelectorAll('path, circle, text')).toHaveLength(0)
    await expect(card).toHaveTextContent('Scope9')
    await waitFor(() => expect(card.getAnimations({ subtree: true })).toHaveLength(0))
    const before = place()
    update({ projectHistory: 'failed' })
    await waitFor(() => noLines(chart))
    await expect(card).toHaveTextContent('Scope9')
    await expect(place()).toEqual(before)
    update({ projectHistory: { [ID]: KNOWN } })
    await waitFor(() => expect(chart.querySelectorAll('path')).toHaveLength(4))
    await expect(place()).toEqual(before)
  },
}

const row = (canvasElement: HTMLElement, name: string) => within(canvasElement).findByText(name).then(el => el.closest('tr')!)

export const ProjectListHistory: Story = {
  ...page('/projects', { setup: known({ [ID]: KNOWN, invoices: [{ day: '2027-01-15', done: 1, active: 1, todo: 1 }] }) }), name: 'Projects list draws a line only from real history',
  play: async ({ canvasElement }) => {
    const alert = await row(canvasElement, 'Tax alert')
    const heights = (line: string) => [...alert.querySelector('.ws-lspark ' + line)!.getAttribute('d')!.matchAll(/[ML][\d.]+ ([\d.]+)/g)].map(([, y]) => Math.round((12 - Number(y)) / 10 * 12))
    await expect(heights('.spark-target')).toEqual([0, 4, 4, 4, 4, 4, 4, 12, 12, 12, 12, 9])
    await expect(heights('.spark-line')).toEqual([0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2])
    const invoices = await row(canvasElement, 'Invoice follow-ups')
    await expect(invoices.querySelector('.ws-lspark')).toBeNull()
    await expect(invoices).toHaveTextContent('33%')
  },
}
