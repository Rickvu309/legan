import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, Computer, WorkOrder } from '../../../../../shared/index.ts'
import { DesignSystemProvider } from '../../../design-system/index.ts'
import { addRepository } from '../../../lib/agent/fixes.ts'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { answersAtOnce, show } from '../attempts/samples.ts'
import { CopyCommand } from '../kit/CopyCommand.tsx'

const meta = {
  title: 'Pages/Factory computer and account, worst case',
  id: 'factory-target-worst-case',
  tags: ['!autodocs'],
  parameters: pageParameters,
  beforeEach: () => answersAtOnce,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

type Changes = { desk?: Partial<Computer>; account?: Partial<AgentAccount>; target?: WorkOrder['target'] }

const scene = ({ desk = {}, account = {}, target = { machine: 'studio', account: 'a-studio', model: null } }: Changes) => page('/work-order/WO-1', {
  setup: () => {
    show({ stage: 'ready', accounts: account, order: { target } })
    const [studio, workstation] = getState().computers!
    update({ computers: [studio!, { ...workstation!, ...desk }] })
  },
})

async function openMenu(canvasElement: HTMLElement, label: string) {
  const canvas = within(canvasElement)
  await canvas.findByRole('textbox', { name: 'Work order title' })
  const rest = canvas.queryByRole('button', { name: 'All properties' })
  if (rest?.getAttribute('aria-expanded') === 'false') await userEvent.click(rest)
  await userEvent.click(await canvas.findByRole('button', { name: new RegExp(`^${label}: `) }))
  return within(await screen.findByRole('menu', { name: label }))
}

const whole = (text: HTMLElement, what: string) => {
  const label = text.closest<HTMLElement>('.menu-item-label')!
  return expect(label.scrollWidth, what).toBeLessThanOrEqual(label.clientWidth)
}

function linesOf(text: Element) {
  const lines: string[] = []
  const nodes = document.createTreeWalker(text, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let bottom = -Infinity
  while (nodes.nextNode()) {
    const { data } = nodes.currentNode as Text
    for (let i = 0; i < data.length; i++) {
      range.setStart(nodes.currentNode, i)
      range.setEnd(nodes.currentNode, i + 1)
      const box = range.getBoundingClientRect()
      if (box.width && box.top >= bottom) lines.push('')
      if (box.width) bottom = box.bottom - 1
      lines.push((lines.pop() ?? '') + data[i]!)
    }
  }
  return lines.map(line => line.trim())
}

const openFix = async (canvasElement: HTMLElement) => {
  const menu = await openMenu(canvasElement, 'Computer')
  await waitFor(() => expect(menu.getByText('Doesn’t have kestrel/client-portal added.')).toBeVisible())
  await userEvent.click(menu.getByText('Workstation'))
  return screen.findByRole('menuitem', { name: /^Copy ~\/\.legan\/bin\/legan repo add \. / })
}

export const FixHasAName: Story = {
  ...scene({ desk: { repos: [], runnerVersion: '0.2.280' } }),
  name: 'The menu that says how to fix a computer has the computer’s name',
  play: async ({ canvasElement }) => {
    const command = await openFix(canvasElement)
    await expect(command.closest('[role=menu]')).toHaveAccessibleName('Workstation')
  },
}

export const FixHasANameOnAPhone: Story = {
  ...inFrame('factory-target-worst-case--fix-has-a-name', 320, 'The menu that says how to fix a computer, on a phone'),
  name: 'On a phone the same menu and its way back have the computer’s name',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'factory-target-worst-case--fix-has-a-name', found => found.querySelector('.menu-back'))
    await expect(doc.querySelector('.menu-back')).toHaveAccessibleName('Workstation, back to Computer')
  },
}

export const FixCommandIsWhole: Story = {
  ...scene({ desk: { repos: [], runnerVersion: '0.2.280' } }),
  name: 'The command that adds a repository can be read to its end',
  play: async ({ canvasElement }) => {
    const command = await openFix(canvasElement)
    const text = command.querySelector('code')!
    await expect(command, 'what is copied is what is shown').toHaveAccessibleName(`Copy ${text.textContent}`)
    await whole(text, 'the command is not cut')
    const [first, ...options] = linesOf(text)
    await expect(first).toMatch(/^~\/\.legan\/bin\/legan repo add \./)
    await expect(options.length, 'the command takes more than one line here').toBeGreaterThan(0)
    for (const line of options) await expect(line, 'a line starts with an option and its value').toMatch(/^--[a-z-]+ "[^"]+"/)
    for (const line of [first, ...options]) await expect(line, 'no line ends in the middle of an option').not.toMatch(/-$/)
  },
}

const MODELS = ['kestrel-finance/invoice-reminder-assistant-large-context-2026-12-01', 'kestrel-finance/invoice-reminder-assistant-large-context-2026-12-15']

export const ModelsThatDifferAtTheEnd: Story = {
  ...scene({
    desk: { agents: [{ id: 'codex', name: 'Codex', version: '0.177.3', model: null, models: MODELS }] },
    account: { agent: 'codex', plan: 'Plus' }, target: { machine: 'desk', account: 'a-desk', model: null },
  }),
  name: 'Two models whose names differ only at the end can be told apart',
  play: async ({ canvasElement }) => {
    const menu = await openMenu(canvasElement, 'Model')
    for (const model of MODELS) await whole(menu.getByText(model), `${model} is not cut`)
    await userEvent.click(menu.getByText(MODELS[1]!))
    const chosen = (await within(canvasElement).findByRole('button', { name: `Model: ${MODELS[1]}` })).querySelector('.proplist-value')!
    await expect(chosen.scrollWidth, 'the chosen model is not cut').toBeLessThanOrEqual(chosen.clientWidth)
  },
}

const COLUMNS = [200, 220, 240, 260, 280, 300, 320]

export const CommandInANarrowColumn: Story = {
  render: () => <DesignSystemProvider><div style={{ display: 'grid', gap: 12, padding: 12 }}>{COLUMNS.map(width => <div key={width} style={{ width }}><CopyCommand command={addRepository({ runnerVersion: '0.2.280' })} /></div>)}</div></DesignSystemProvider>,
  name: 'A command on a button keeps each option and its value on one line in a narrow column',
  play: async ({ canvasElement }) => {
    const buttons = await within(canvasElement).findAllByRole('button', { name: /^Copy / })
    await expect(buttons).toHaveLength(COLUMNS.length)
    await document.fonts.ready
    for (const [i, button] of buttons.entries()) {
      const text = button.querySelector('code')!
      const lines = linesOf(text)
      const at = `${COLUMNS[i]} px: ${lines.join(' | ')}`
      await expect(button).toHaveAccessibleName(`Copy ${text.textContent}`)
      await expect(button.scrollWidth, at).toBeLessThanOrEqual(button.clientWidth)
      for (const line of lines) await expect(line, at).not.toMatch(/-$/)
      for (const option of ['--install "npm ci"', '--check "npm test"']) await expect(lines.filter(line => line.includes(option)), at).toHaveLength(1)
    }
  },
}
