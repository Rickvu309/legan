import { useEffect, type ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, AiSource, Computer, SubagentSettings } from '../../../../shared/index.ts'
import { getState, update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'

const meta = { title: 'Pages/Sub-agent settings', id: 'pages-subagent-settings', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const STUDIO: Computer = {
  id: 'studio', name: 'Studio', os: 'macOS 16.2', status: 'online', lastSeenAt: null, detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false, repos: [],
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }],
}
const signIn = (more: Partial<AgentAccount> = {}): AgentAccount => ({ id: 'a-claude', machine: 'studio', agent: 'claude', method: 'claude.ai', plan: 'max', label: 'l•••@t•••.com', person: 'p1', source: 'claude/mark/one', state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null, ...more })
const CODEX = signIn({ id: 'a-codex', agent: 'codex', method: 'chatgpt', plan: 'plus', label: 'n•••@t•••.com', source: 'codex/mark/one' })
const KEY = signIn({ id: 'a-key', method: 'api_key', plan: null, label: 'API key', person: null, source: 'claude/mark/key' })
const GATEWAY = { id: 'asrc_desk', source: 'asrc_desk/1', machine: 'studio', agent: 'claude', name: 'Máy chủ của văn phòng kế toán ở Đà Nẵng', kind: 'local', host: '127.0.0.1', model: 'qwen-coder', state: 'ready' } as unknown as AiSource

const ON: SubagentSettings = { on: true }
const set = (subagents: SubagentSettings | undefined, here = true) => ({
  setup: () => update(s => ({
    computers: [STUDIO], agentAccounts: [signIn(), CODEX, KEY], aiSources: [GATEWAY], agentRuns: [], subagentsHere: here,
    computer: { ...s.computer, models: {}, routes: {}, ...(subagents && { subagents }) },
  })),
})
const SETTINGS = '/settings/agents'
const START = 'Let agents start sub-agents'
const now = () => getState().computer.subagents
const fits = (body: HTMLElement) => expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)

export const Off: Story = {
  ...page(SETTINGS, set(undefined)),
  name: 'Sub-agents are off until the person turns them on',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const start = await c.findByRole('switch', { name: START })
    await expect(start).toHaveAttribute('aria-checked', 'false')
    await expect(c.queryByText('AI that sub-agents may use')).toBeNull()
    await userEvent.click(start)
    await expect(now()).toEqual({ on: true })
    await expect(await c.findByText('AI that sub-agents may use')).toBeVisible()
    await userEvent.click(start)
    await expect(now()).toEqual({ on: false })
  },
}

export const On: Story = {
  ...page(SETTINGS, set(ON)),
  name: 'Every AI is on, and one that costs money has no switch',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const uses = () => c.getAllByRole('switch', { name: / for sub-agents$/ })
    await c.findByText('AI that sub-agents may use')
    await expect(uses()).toHaveLength(3)
    await expect(c.getByText('Costs money. Used only if you choose it for sub-agents in Router.')).toBeVisible()
    await expect(c.getByRole('status')).toHaveTextContent('A sub-agent sends its task to the company of the AI it uses.')
    for (const one of uses()) await userEvent.click(one)
    await expect(now()?.not?.toSorted()).toEqual(['asrc_desk/1', 'claude/mark/one', 'codex/mark/one'])
    await expect(c.getByRole('status')).toHaveTextContent('Agents can use only an AI that you name in your message.')
    await userEvent.click(c.getByRole('switch', { name: /^Codex.* for sub-agents$/ }))
    await expect(now()?.not).not.toContain('codex/mark/one')
  },
}

export const OnDark: Story = { ...page(SETTINGS, set({ on: true, not: ['codex/mark/one'] })), globals: { theme: 'dark' }, name: 'One AI is off, dark' }

export const NotHere: Story = {
  ...page(SETTINGS, set(ON, false)),
  name: 'A workspace without sub-agents shows nothing',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('heading', { level: 1, name: 'AI & agents' })).toBeVisible()
    await expect(c.queryByText(/sub-agent/i)).toBeNull()
  },
}

const row = async (canvasElement: HTMLElement) => {
  const section = await within(canvasElement).findByRole('region', { name: 'What goes where' })
  section.scrollIntoView({ block: 'start' })
  return within(section)
}
const choose = async (canvasElement: HTMLElement, control: string, option: string | RegExp) => {
  await userEvent.click((await row(canvasElement)).getByRole('button', { name: new RegExp(`^${control}: `) }))
  await userEvent.click(await screen.findByRole('menuitemradio', { name: option }))
}

export const InRouter: Story = {
  ...page('/router', set({ on: true, not: ['codex/mark/one', 'claude/mark/one'] })),
  name: 'The default for sub-agents in Router',
  play: async ({ canvasElement }) => {
    await expect((await row(canvasElement)).getByRole('button', { name: 'Sub-agents: Let the agent choose' })).toBeVisible()
    await choose(canvasElement, 'Sub-agents', /^Codex/)
    await expect(now()).toEqual({ on: true, not: ['claude/mark/one'], agent: 'codex', source: 'codex/mark/one' })
    await choose(canvasElement, 'Sub-agents', /^Claude Code, API key/)
    await expect((await row(canvasElement)).getByText('Your provider charges per use.')).toBeVisible()
    await choose(canvasElement, 'Model for Sub-agents', 'Claude Sonnet')
    await expect(now()?.model).toBe('sonnet')
    await choose(canvasElement, 'Issues, chats and tools', /^Codex/)
    await expect(now()?.source).toBe('claude/mark/key')
    await choose(canvasElement, 'Sub-agents', 'Let the agent choose')
    await expect(now()).toEqual({ on: true, not: ['claude/mark/one'] })
  },
}

const GROK = signIn({ id: 'a-grok', agent: 'grok', method: 'grok.com', plan: null, label: 'grok.com account', source: 'grok/mark/one' })
const withGrok = () => ({
  setup: () => {
    set(ON).setup()
    update({ computers: [{ ...STUDIO, agents: [...STUDIO.agents, { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }] }], agentAccounts: [signIn(), CODEX, GROK] })
  },
})

export const AsksBeforeGrok: Story = {
  ...page('/router', withGrok()),
  name: 'Router asks before Grok Build is the default for sub-agents, as in its other rows',
  play: async ({ canvasElement }) => {
    const question = async (control: string) => {
      await choose(canvasElement, control, /^Grok Build/)
      const dialog = await screen.findByRole('dialog', { name: 'Use Grok Build?' })
      const text = dialog.textContent
      await expect(text).toContain('sends xAI what you write')
      return { text, press: (name: string) => userEvent.click(within(dialog).getByRole('button', { name })) }
    }
    const routed = await question('Issues, chats and tools')
    await routed.press('Cancel')
    const asked = await question('Sub-agents')
    await expect(asked.text).toBe(routed.text)
    await asked.press('Cancel')
    await expect(now()).toEqual({ on: true })
    await (await question('Sub-agents')).press('Use Grok Build')
    await waitFor(() => expect(now()).toEqual({ on: true, agent: 'grok', source: 'grok/mark/one' }))
  },
}

export const GrokNotChosenYet: Story = {
  ...page(SETTINGS, withGrok()),
  name: 'Grok Build in Settings, before the person chose it once',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Use it in a chat first or set it as a default in Router.')).toBeVisible()
    const grok = c.getByRole('switch', { name: /^Grok Build.* for sub-agents$/ })
    await userEvent.click(grok)
    await userEvent.click(grok)
    await expect(now()).toEqual({ on: true })
    await expect(c.getByText('Use it in a chat first or set it as a default in Router.')).toBeVisible()
  },
}

function Scrolled({ children }: { children: ReactNode }) {
  useEffect(() => {
    const scroll = () => {
      const headings = [...document.querySelectorAll('h2')]
      if (!headings.some(one => one.textContent === 'AI that sub-agents may use')) return
      headings.find(one => one.textContent === 'Sub-agents')?.scrollIntoView({ block: 'start' })
      watch.disconnect()
    }
    const watch = new MutationObserver(scroll)
    watch.observe(document.body, { childList: true, subtree: true })
    scroll()
    return () => watch.disconnect()
  }, [])
  return children
}

export const ThreeAiStill: Story = {
  ...page(SETTINGS, { setup: () => { withGrok().setup(); update({ aiSources: [] }) } }),
  name: 'Sub-agents are on with three AI, still',
  decorators: [Story => <Scrolled><Story /></Scrolled>],
}

export const DefaultIsOff: Story = {
  ...page('/router', set({ on: true, agent: 'codex', source: 'codex/mark/one', not: ['codex/mark/one'] })),
  name: 'The default for sub-agents was turned off in Settings',
  play: async ({ canvasElement }) => {
    await expect((await row(canvasElement)).getByText('Turned off for sub-agents in Settings, AI & agents. Until you choose another, the agent chooses.')).toBeVisible()
  },
}

export const DefaultIsGone: Story = {
  ...page('/router', set({ on: true, agent: 'codex', source: 'codex/mark/gone' })),
  name: 'The default for sub-agents is no longer on a computer',
  play: async ({ canvasElement }) => {
    const section = await row(canvasElement)
    await expect(section.getByRole('button', { name: 'Sub-agents: Account not found' })).toBeVisible()
    await expect(section.getByText('This account is no longer on your computers. Until you choose another, the agent chooses.')).toBeVisible()
  },
}

export const RouterWithoutSubagents: Story = {
  ...page('/router', set({ on: false })),
  name: 'Router has no row for sub-agents while they are off',
  play: async ({ canvasElement }) => {
    await expect((await row(canvasElement)).queryByText('Sub-agents')).toBeNull()
  },
}

const phone = (id: string, name: string, heading: string): Story => ({
  ...inFrame(id, 320, name),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, found => [...found.querySelectorAll('h1, h2, h3')].some(one => one.textContent === heading))
    await fits(doc.querySelector<HTMLElement>('.s-panel')!)
    for (const box of doc.querySelectorAll('.s-page :is(.setlist-control, .setlist-text)')) await expect(box.getBoundingClientRect().right, box.textContent).toBeLessThanOrEqual(320)
  },
})
export const OnAPhone: Story = phone('pages-subagent-settings--on-dark', 'Sub-agents in Settings on a phone', 'AI that sub-agents may use')
export const InRouterOnAPhone: Story = phone('pages-subagent-settings--default-is-off', 'Sub-agents in Router on a phone', 'What goes where')
