import { useEffect } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import type { AgentSession, Doc } from '../../../../../shared/index.ts'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { update } from '../../../lib/store.ts'
import { demoComputer } from '../../../lib/agent/computer.ts'
import { page, pageParameters } from '../../StoryPage.jsx'
import { addServerDocuments } from '../../workspace/documents/storySetups.js'

export default {
  title: 'Pages/Pane tabs',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const MIN = 112
const ID = 'story-pane-tabs'
const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()
const TITLES = ['Launch email plan', 'Store leads brief', 'Kiosk sales note for March', 'Pricing review', 'Hiring plan for the second half', 'Open risks', 'Board decisions']
const DOCS = TITLES.map((_, i) => i === 0 ? 'doc-run-1' : 'pane-doc-' + i)
const CURRENT = DOCS[4]!

const manyDocs = () => {
  addServerDocuments()
  update(s => {
    const base = s.documents.find(d => d.id === 'doc-run-1')!
    return {
      computer: { ...demoComputer(), ...s.computer, status: 'online' as const },
      documents: [...DOCS.slice(1).map((id, i): Doc => ({ ...base, id, title: TITLES[i + 1]! })), ...s.documents],
      agentSessions: [{
        id: ID, issue: null, document: CURRENT, documents: DOCS, project: null, title: 'Plan the launch', creator: s.session.me,
        createdAt: ago(40), seenAt: ago(1), agent: 'claude', sessionId: ID, plan: null, folder: 'work-' + ID,
        runs: [{ id: ID + '-r1', state: 'done', startedAt: ago(40), endedAt: ago(30), agent: 'claude', model: 'sonnet' }],
        activities: [
          { id: ID + '-ask', runId: ID + '-r1', at: ago(40), type: 'prompt', body: 'Write the launch documents.' },
          { id: ID + '-end', runId: ID + '-r1', at: ago(30), type: 'response', body: 'Seven documents are ready.' },
        ],
      } satisfies AgentSession, ...s.agentSessions],
    }
  })
  return '/workbench/' + ID + '?pane=' + CURRENT + '&expand=1'
}

const frames = () => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))

async function atPaneWidth(canvasElement: HTMLElement, width: number) {
  const holder = await waitFor(() => {
    const found = canvasElement.querySelector<HTMLElement>('.split-pane')!
    expect(found).not.toBeNull()
    return found
  })
  holder.style.flex = '0 0 ' + width + 'px'
  await frames()
  const pane = await screen.findByRole('complementary', { name: 'Document pane' })
  await waitFor(() => expect(pane.getBoundingClientRect().width).toBeLessThanOrEqual(width + 1))
  await frames()
  return pane
}

const docTabs = (pane: HTMLElement) => within(pane).getAllByRole('tab').filter(t => t.textContent!.trim() !== 'Details')

async function readable(pane: HTMLElement) {
  const list = within(pane).getByRole('tablist', { name: 'Documents and details' })
  await expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth + 1)
  for (const tab of docTabs(pane)) await expect(tab.getBoundingClientRect().width).toBeGreaterThanOrEqual(MIN - 0.5)
  const head = pane.querySelector('.panel-head')!.getBoundingClientRect()
  const current = within(pane).getByRole('tab', { selected: true })
  const box = current.getBoundingClientRect()
  await expect(box.left).toBeGreaterThanOrEqual(head.left - 0.5)
  await expect(box.right).toBeLessThanOrEqual(head.right + 0.5)
  await expect(within(pane).getByRole('tab', { name: 'Details' })).toBeVisible()
}

async function menuListsEvery(pane: HTMLElement, selectedName: string) {
  const shown = docTabs(pane).map(t => t.textContent!.trim())
  const hidden = TITLES.filter(t => !shown.includes(t))
  await expect(hidden.length).toBeGreaterThan(0)
  const more = within(pane).getByRole('button', { name: /^\d+ more tabs$/ })
  await expect(more).toHaveAccessibleName(hidden.length + ' more tabs')
  await expect(more.textContent!.trim()).toBe('+' + hidden.length)
  const last = within(pane).getByRole('tab', { name: 'Details' }).getBoundingClientRect()
  await expect(more.getBoundingClientRect().left - last.right).toBeGreaterThanOrEqual(4)
  await userEvent.click(more)
  const menu = await screen.findByRole('menu', { name: 'More tabs' })
  const items = await within(menu).findAllByRole('menuitemradio')
  await expect(items.map(i => i.textContent!.trim())).toEqual([...TITLES, 'Details'])
  await expect(items.filter(i => i.getAttribute('aria-checked') === 'true').map(i => i.textContent!.trim())).toEqual([selectedName])
  return { menu, hidden }
}

const fitsAt = (width: number): Story['play'] => async ({ canvasElement }) => {
  const pane = await atPaneWidth(canvasElement, width)
  await waitFor(() => expect(within(pane).getByRole('tab', { name: TITLES[4]! })).toHaveAttribute('aria-selected', 'true'))
  await readable(pane)
  const { menu, hidden } = await menuListsEvery(pane, TITLES[4]!)
  const pick = hidden.at(-1)!
  await userEvent.click(within(menu).getByRole('menuitemradio', { name: pick }))
  const chosen = await waitFor(() => {
    const tab = within(pane).getByRole('tab', { name: pick })
    expect(tab).toHaveAttribute('aria-selected', 'true')
    return tab
  })
  await waitFor(() => expect(chosen).toHaveFocus())
  await readable(pane)
  const tabs = within(pane).getAllByRole('tab')
  const at = tabs.indexOf(chosen)
  await userEvent.keyboard(at > 0 ? '{ArrowLeft}' : '{ArrowRight}')
  await waitFor(() => expect(tabs[at > 0 ? at - 1 : at + 1]).toHaveFocus())
  await readable(pane)
}

export const PaneTabsAt420: Story = {
  ...page('/workbench', { setup: manyDocs }),
  name: 'Pane tabs, seven documents at 420',
  beforeEach: () => { localStorage.removeItem('legan.split.work-session') },
  play: fitsAt(420),
}

export const PaneTabsAt640: Story = {
  ...page('/workbench', { setup: manyDocs }),
  name: 'Pane tabs, seven documents at 640',
  beforeEach: () => { localStorage.removeItem('legan.split.work-session') },
  play: fitsAt(640),
}

function Then({ run }: { run: () => Promise<void> }) {
  useEffect(() => { void run() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}
const narrowPane = (width: number) => async () => {
  for (let i = 0; i < 200; i++) {
    const holder = document.querySelector<HTMLElement>('.split-pane')
    if (holder) { holder.style.flex = '0 0 ' + width + 'px'; return }
    await new Promise(ok => setTimeout(ok, 25))
  }
}
const StillBase = {
  ...page('/workbench', { setup: manyDocs }),
  name: 'Pane tabs, seven documents at 420, still',
  beforeEach: () => { localStorage.removeItem('legan.split.work-session') },
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const pane = await screen.findByRole('complementary', { name: 'Document pane' })
    await waitFor(() => expect(pane.getBoundingClientRect().width).toBeLessThanOrEqual(421))
    await waitFor(() => expect(canvasElement.querySelector('.dp-strip')).not.toBeNull())
  },
}
export const PaneTabsAt420Still: Story = { ...StillBase, render: (...args: Parameters<typeof StillBase.render>) => <>{StillBase.render(...args)}<Then run={narrowPane(420)} /></> }
