import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Computer, Doc, Project } from '../../../../../shared/index.ts'
import { api } from '../../../lib/remote/index.ts'
import { getState, update } from '../../../lib/store.ts'
import { actions } from '../../../shell/actions.ts'
import { inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { standIn } from './useNeeds.ts'

const meta = {
  title: 'Pages/Home get started',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const AT = '2026-12-20T09:00:00.000Z'
const HOW = 'Legan works through Claude Code or Codex on a computer that stays on. Install either one, sign in, then run this command. Pair only your own computer login.'
const sample = (id: string, title: string, more: Partial<Doc>): Doc => ({ id, title, owner: null, pinned: false, visibility: 'Restricted', draft: false, sample: true, createdBy: 'legan', updatedBy: 'legan', updatedAt: AT, ...more })
const SAMPLES: Doc[] = [
  sample('sample-deck', 'Second kitchen: board deck', { kind: 'deck', body: [] }),
  sample('sample-memo', 'Second kitchen: client memo', { body: [
    { id: 'm1', type: 'h', text: 'Recommendation' },
    { id: 'm2', type: 'p', text: 'Open the second kitchen. It costs $48,000 to set up and adds about $2,500 a month after costs, so it pays for itself in about 19 months.' },
  ] }),
]
const PROJECT: Project = { id: 'lease', name: 'Lease review', team: '', health: 'On track', priority: 'none', lead: null, target: '', issues: 0, progress: 0, status: 'planned', initiative: null }
const STUDIO: Computer = { id: 'mach_studio', name: 'Studio Mac', os: 'macOS 15.2', status: 'online', lastSeenAt: AT, agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null, problem: 'signed_out' }], runnerVersion: '0.2.0', updateAvailable: false }

const asked = fn(async () => ({ code: 'ABCD2345', expiresAt: new Date(Date.now() + 600_000).toISOString(), commands: { unix: 'curl -fsSL https://legan.app/install.sh | LEGAN_CODE=ABCD2345 bash', windows: "$env:LEGAN_CODE='ABCD2345'; irm https://legan.app/install.ps1 | iex" } }))

let shown: DocumentVisibilityState | null = null
const setShown = (state: DocumentVisibilityState | null) => {
  shown = state
  document.dispatchEvent(new Event('visibilitychange'))
}

const ARRIVES = 'story:arrives'
const arrivesLate = (): (() => void) => {
  const loaded = { ...actions }
  const restore = () => { Object.assign(actions, loaded) }
  const arrived = new Promise<void>(resolve => window.addEventListener(ARRIVES, () => resolve(), { once: true }))
  Object.assign(actions, Object.fromEntries(Object.keys(actions).map(name => [name, null])))
  api().machines.pairingCode = async () => { await arrived; return asked() }
  void arrived.then(() => {
    restore()
    update(s => ({ documents: [...s.documents] }))
  })
  return restore
}

const start = (path: string, { computers = [], documents = SAMPLES, late = false, setup }: { computers?: Computer[]; documents?: Doc[]; late?: boolean; setup?: () => void } = {}) => page(path, {
  fresh: true,
  setup: () => {
    update({ documents, computers, agentSessions: [], runs: [] })
    setup?.()
  },
  beforeEach: () => {
    const read = standIn.read
    const machines = api().machines
    const pairingCode = machines.pairingCode
    standIn.read = async () => []
    asked.mockClear()
    machines.pairingCode = asked
    const loaded = late ? arrivesLate() : undefined
    Object.defineProperty(document, 'visibilityState', { get: () => shown ?? 'visible', configurable: true })
    return () => {
      standIn.read = read
      machines.pairingCode = pairingCode
      loaded?.()
      shown = null
      delete (document as { visibilityState?: unknown }).visibilityState
    }
  },
})

const started = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('region', { name: 'Get started' }))

export const HomeStart: Story = {
  ...start('/workspace'), name: 'Home, get started in a new workspace',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const t = await started(canvasElement)
    await expect(t.getByText('Open or download these samples now. They need no computer.')).toBeVisible()
    await expect(t.getAllByRole('link').map(link => link.getAttribute('href')?.replace(/^#/, ''))).toEqual(['/document/sample-memo', '/document/sample-deck'])
    await expect(t.getAllByText('Sample')).toHaveLength(2)
    await expect(t.getByText(HOW)).toBeVisible()
    await waitFor(() => expect(t.getByText(/LEGAN_CODE=ABCD2345/)).toBeVisible())
    await expect(c.queryByRole('region', { name: 'Today' })).toBeNull()
    const recent = within(c.getByRole('region', { name: 'Recently updated' }))
    await expect(recent.getByText('Documents show here as people edit them')).toBeVisible()
    await expect(recent.queryByText(/Second kitchen/)).toBeNull()
  },
}
export const HomeStartEveryAgent: Story = {
  ...start('/workspace', { setup: () => update(s => ({ session: { ...s.session, openAgents: ['claude', 'codex', 'grok'] } })) }), name: 'Home, get started for an account that may use every agent',
  play: async ({ canvasElement }) => {
    const t = await started(canvasElement)
    await expect(t.getByText('Legan works through Claude Code or Codex, or Grok Build on Linux, on a computer that stays on. Install one, sign in, then run this command. Pair only your own computer login.')).toBeVisible()
    await waitFor(() => expect(t.getByText(/LEGAN_CODE=ABCD2345/)).toBeVisible())
  },
}
export const HomeStartDark: Story = { ...HomeStart, name: 'Home, get started in a new workspace, dark', globals: { theme: 'dark' } }

export const HomeStartConnected: Story = {
  ...start('/workspace', { computers: [STUDIO] }), name: 'Home, get started with a computer',
  play: async ({ canvasElement }) => {
    const t = await started(canvasElement)
    await expect(t.getByRole('heading', { name: 'Your computer' })).toBeVisible()
    await expect(t.getByText('Studio Mac')).toBeVisible()
    await expect(t.queryByText(HOW)).toBeNull()
    await expect(asked).not.toHaveBeenCalled()
    await userEvent.click(t.getByRole('button', { name: /New issue/ }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Issue title' })).toBeVisible())
  },
}

export const HomeStartWindows: Story = {
  ...start('/workspace', { computers: [{ ...STUDIO, id: 'mach_desk', name: 'Front desk', os: 'Windows 11' }] }), name: 'Home, get started with only a Windows computer',
  play: async ({ canvasElement }) => {
    const t = await started(canvasElement)
    await expect(t.getByText('Front desk')).toBeVisible()
    await waitFor(() => expect(t.getByText('Legan doesn’t start work on Windows yet. Use a Mac or a Linux computer.')).toBeVisible())
    await waitFor(() => expect(t.getByText(/LEGAN_CODE=ABCD2345/)).toBeVisible())
    await expect(t.queryByRole('heading', { name: 'Put Legan to work' })).toBeNull()
  },
}

export const HomeStartNotSeen: Story = {
  ...start('/workspace', { computers: [{ ...STUDIO, status: 'offline', lastSeenAt: null, agents: [], runnerVersion: null }] }), name: 'Home asks to start Legan on a paired computer until it first checks in',
  play: async ({ canvasElement }) => {
    const t = await started(canvasElement)
    await expect(t.getByRole('heading', { name: 'Connect your computer' })).toBeVisible()
    await expect(t.getByText('Studio Mac')).toBeVisible()
    await expect(t.getByText('Not connected yet. Start Legan on it, or run this new command there.')).toBeVisible()
    await waitFor(() => expect(t.getByText(/LEGAN_CODE=ABCD2345/)).toBeVisible())
    await expect(t.queryByText('Connected')).toBeNull()
    await expect(t.queryByText(/^Checking/)).toBeNull()
    await expect(t.queryByRole('heading', { name: 'Put Legan to work' })).toBeNull()
    update({ computers: [STUDIO] })
    await expect(await t.findByRole('heading', { name: 'Your computer' })).toBeVisible()
    await expect(t.getByText('Connected')).toBeVisible()
    await expect(t.getByRole('heading', { name: 'Put Legan to work' })).toBeVisible()
    await expect(t.queryByText(/Not connected yet/)).toBeNull()
  },
}

export const HomeStartJoining: Story = {
  ...start('/workspace'), name: 'Home checks a computer that was just added, without asking to start Legan again',
  play: async ({ canvasElement }) => {
    const t = await started(canvasElement)
    await waitFor(() => expect(t.getByText(/LEGAN_CODE=ABCD2345/)).toBeVisible())
    update({ computers: [{ ...STUDIO, status: 'offline', lastSeenAt: null, agents: [], runnerVersion: null }] })
    await expect(await t.findByText('Studio Mac')).toBeVisible()
    await waitFor(() => expect(t.getByText(/^Checking .* on that computer…$/)).toBeVisible())
    await expect(t.queryByText(/Not connected yet/)).toBeNull()
    await expect(t.queryByText(/LEGAN_CODE=/)).toBeNull()
    await expect(t.getByRole('heading', { name: 'Connect your computer' })).toBeVisible()
    await expect(t.queryByRole('heading', { name: 'Put Legan to work' })).toBeNull()
  },
}

export const HomeStartNoSamples: Story = {
  ...start('/workspace', { documents: [] }), name: 'Home, get started without samples',
  play: async ({ canvasElement }) => {
    const t = await started(canvasElement)
    await expect(t.queryByText('See what Legan makes')).toBeNull()
    await expect(t.getByText(HOW)).toBeVisible()
  },
}

export const HomeStartHidden: Story = {
  ...start('/workspace'), name: 'Home, get started hides and comes back',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const t = await started(canvasElement)
    await userEvent.click(t.getByRole('button', { name: 'Open menu' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Hide section' }))
    await waitFor(() => expect(c.queryByRole('region', { name: 'Get started' })).toBeNull())
    await expect(await c.findByRole('region', { name: 'Today' })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: /^Add to .* home$/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Show get started' }))
    await started(canvasElement)
  },
}

export const HomeStartAfterFirstWork: Story = {
  ...start('/workspace', { setup: () => update({ agentSessions: [{ id: 'first', issue: null, document: null, project: null, title: 'First request', agent: 'claude', createdAt: AT, activities: [], runs: [], plan: null, sessionId: null }] }) }), name: 'Home, get started leaves after the first work',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('region', { name: 'Today' })
    await expect(c.queryByRole('region', { name: 'Get started' })).toBeNull()
  },
}

export const HomeStartAsksWhenVisible: Story = {
  ...start('/workspace', { setup: () => { shown = 'hidden' } }), name: 'Home, a command is made only while the page shows',
  play: async ({ canvasElement }) => {
    const t = await started(canvasElement)
    await expect(t.getByText(HOW)).toBeInTheDocument()
    await new Promise(resolve => setTimeout(resolve, 100))
    await expect(asked).not.toHaveBeenCalled()
    setShown('visible')
    await waitFor(() => expect(t.getByText(/LEGAN_CODE=ABCD2345/)).toBeVisible())
    setShown('hidden')
    setShown('visible')
    await expect(asked).toHaveBeenCalledTimes(1)
  },
}

export const HomeStartNarrow: Story = {
  ...inFrame('pages--home-start-connected', 320, 'Get started at 320px'), name: 'Home, get started at 320px',
  play: async ({ canvasElement }) => {
    const frame = await within(canvasElement).findByTitle<HTMLIFrameElement>('Get started at 320px')
    const chip = await waitFor(() => {
      const found = frame.contentDocument!.querySelector<HTMLElement>('.home-start-computer .pc-chip')
      expect(found).not.toBeNull()
      return found!
    }, { timeout: 20_000 })
    const root = frame.contentDocument!.documentElement
    await expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth)
    const words = frame.contentDocument!.createRange()
    words.selectNodeContents(chip.parentElement!)
    words.setEndBefore(chip)
    const box = chip.getBoundingClientRect()
    for (const line of words.getClientRects()) {
      const beside = line.right <= box.left + 1 || line.left >= box.right - 1
      await expect(beside || line.bottom <= box.top + 1).toBe(true)
    }
  },
}

export const HomeStartWaitingNarrow: Story = { ...inFrame('pages--home-start', 320, 'Get started at 320px'), name: 'Home, get started waiting at 320px' }

export const HomeStartArrives: Story = { ...start('/workspace', { late: true }), name: 'Home, get started before the rest has loaded' }
export const HomeStartArrivesConnected: Story = { ...start('/workspace', { late: true, computers: [STUDIO] }), name: 'Home, get started with a computer before the rest has loaded' }

const WIDTHS = [1200, 390]
const ARRIVING = [
  { id: 'pages--home-start-arrives', heading: 'Connect your computer', not: 'Your computer', settled: /LEGAN_CODE=ABCD2345/ },
  { id: 'pages--home-start-arrives-connected', heading: 'Your computer', not: 'Connect your computer', settled: /Studio Mac/ },
]
const ARRIVING_FRAMES = ARRIVING.flatMap(story => WIDTHS.map(width => ({ ...story, width, title: `${story.heading} at ${width}px` })))
const headingTops = (page: HTMLElement) => Object.fromEntries([...page.querySelectorAll('.home-content :is(h2, h3)')].map(heading => [heading.textContent, Math.round(heading.getBoundingClientRect().top)]))

export const HomeStartStaysPut: Story = {
  render: () => <>{ARRIVING_FRAMES.map(({ width, title }) => <iframe key={title} title={title} style={{ display: 'block', width, height: 900, border: 0 }} />)}</>,
  name: 'Home, nothing moves while get started loads',
  play: async ({ canvasElement }) => {
    const opened = []
    for (const { id, title, ...expected } of ARRIVING_FRAMES) {
      const frame = await within(canvasElement).findByTitle<HTMLIFrameElement>(title)
      frame.src = 'iframe.html?id=' + id + '&viewMode=story'
      const body = await waitFor(() => {
        const found = frame.contentDocument!.body
        expect(within(found).getByRole('heading', { name: 'Recently updated' })).toBeVisible()
        return found
      }, { timeout: 20_000 })
      opened.push({ ...expected, title, frame, body })
    }
    await Promise.all(opened.map(async ({ title, heading, not, settled, frame, body }) => {
      await frame.contentDocument!.fonts.ready
      const first = headingTops(body)
      await expect(Object.keys(first), title).toContain(heading)
      await expect(Object.keys(first), title).not.toContain(not)
      frame.contentWindow!.dispatchEvent(new Event(ARRIVES))
      for (let look = 0; look < 20; look++) {
        await expect(headingTops(body), title).toEqual(first)
        await new Promise(resolve => setTimeout(resolve, 25))
      }
      await waitFor(() => expect(within(body).getByText(settled)).toBeVisible())
      await expect(headingTops(body), title).toEqual(first)
    }))
  },
}

export const SampleDocument: Story = {
  ...start('/document/sample-memo'), name: 'A sample document',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByText('Sample')).toBeVisible())
    await expect(canvasElement.querySelector('.ws-doc-chips')).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Document options' }))
    await screen.findByRole('menuitem', { name: /^Delete/ })
    await expect(screen.queryByRole('menuitem', { name: /Move to/ })).toBeNull()
    await userEvent.click(screen.getByRole('menuitem', { name: /^Delete/ }))
    const ask = within(await screen.findByRole('alertdialog', { name: 'Delete “Second kitchen: client memo”?' }))
    await waitFor(() => expect(ask.getByText('This sample is deleted for good. You can’t restore it.')).toBeVisible())
    await expect(getState().documents).toHaveLength(2)
    await userEvent.click(ask.getByRole('button', { name: 'Delete sample' }))
    await screen.findByText('Sample deleted')
    await expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    await expect(getState().documents.map(doc => doc.id)).toEqual(['sample-deck'])
    await expect(getState().deletedDocuments).toHaveLength(0)
  },
}

export const SampleDuplicate: Story = {
  ...start('/documents', { setup: () => update(s => ({ projects: [{ ...PROJECT, team: s.teams[0]!.id }] })) }), name: 'A copy of a sample is a normal document',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const menuOf = async (title: string) => {
      const link = await c.findByRole('link', { name: title })
      link.focus()
      await userEvent.keyboard('{Shift>}{F10}{/Shift}')
      return screen.findByRole('menuitem', { name: /^Duplicate/ })
    }
    for (const { id, title } of SAMPLES) {
      await userEvent.click(await menuOf(title))
      const copy = await waitFor(() => {
        const found = getState().documents.find(doc => doc.title === `${title} copy`)
        expect(found).toBeDefined()
        return found!
      })
      await expect(copy.sample).toBeUndefined()
      await menuOf(copy.title)
      await expect(c.getAllByText('Sample')).toHaveLength(SAMPLES.length)
      await userEvent.click(screen.getByRole('menuitem', { name: /^Move to/ }))
      const places = within(await screen.findByRole('menu', { name: 'Move to' }))
      await userEvent.click(await places.findByText(PROJECT.name))
      await waitFor(() => expect(getState().documents.find(doc => doc.id === copy.id)?.project).toBe(PROJECT.id))
      await expect(getState().documents.find(doc => doc.id === id)?.project).toBeUndefined()
    }
  },
}

export const CopyOfAnIssuesDocument: Story = {
  ...start('/documents', { setup: () => update(s => ({ documents: s.documents.map(doc => (SAMPLES.some(({ id }) => id === doc.id) ? { ...doc, issue: 'ISS-1' } : doc)) })) }), name: 'A copy of an issue’s document names the issue and is not linked to it',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    for (const { title } of SAMPLES) {
      const link = await c.findByRole('link', { name: title })
      link.focus()
      await userEvent.keyboard('{Shift>}{F10}{/Shift}')
      await userEvent.click(await screen.findByRole('menuitem', { name: /^Duplicate/ }))
      await waitFor(() => {
        const copy = getState().documents.find(doc => doc.title === `${title} copy`)
        expect([copy?.issue, copy?.copiedFor]).toEqual([undefined, ['ISS-1']])
      })
    }
  },
}

export const HomeStartRefresh: Story = {
  ...start('/workspace', { setup: () => {
    asked.mockRejectedValueOnce(new Error('Legan can’t be reached right now.'))
  } }),
  name: 'Home, a command while offline',
  play: async ({ canvasElement }) => {
    const t = await started(canvasElement)
    await expect(await t.findByRole('button', { name: 'Try again' }, { timeout: 3000 })).toBeVisible()
    await expect(t.queryByRole('button', { name: /^Copy command/ })).toBeNull()
    await expect(t.getByText('Waiting for a command')).toBeVisible()
  },
}
export const HomeStartRefreshDark: Story = { ...HomeStartRefresh, name: 'Home, a command while offline, dark', globals: { theme: 'dark' } }

export const HomeStartReconnected: Story = {
  ...HomeStartRefresh,
  name: 'Home, a command when the connection returns',
  play: async ({ canvasElement }) => {
    const t = await started(canvasElement)
    await t.findByRole('button', { name: 'Try again' })
    window.dispatchEvent(new Event('online'))
    await expect(await t.findByRole('button', { name: /^Copy command/ })).toBeVisible()
    await expect(asked).toHaveBeenCalledTimes(2)
  },
}
