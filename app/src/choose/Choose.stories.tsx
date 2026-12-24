import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, fn, userEvent, waitFor, within } from 'storybook/test'
import { placesTag, readPlaces } from '../lib/places/places.ts'
import { APPS } from './apps.ts'
import { Choose, type ChooseEnv } from './Choose.tsx'

const TASK = 'https://task.legan.app'
const FACTORY = 'https://factory.legan.app'
const answer = (data: unknown) => ({ ok: true as const, status: 200, data })
const NETWORK = { ok: false as const, status: 0 as const, code: 'network' as const }
const signedIn = answer({ account: { id: 'acct_1' }, workspace: { slug: 'kestrel-co', name: 'Kestrel Co' } })

const env = (changes: Partial<ChooseEnv> = {}): ChooseEnv => ({
  session: async () => signedIn, factory: async () => answer({ enabled: true }), slug: () => 'kestrel-co', show: fn(), leave: fn(), ...changes,
})

function pausable<T>(value: T) {
  let held = Promise.withResolvers<T>()
  return { wait: () => held.promise, pause: () => { held = Promise.withResolvers<T>() }, go: () => held.resolve(value) }
}

const SETTINGS = /^Factory is off\s*Turn it on in Settings$/
const LAST = 'legan.choose.last'

const meta = {
  title: 'Pages/Access/Choose an app',
  id: 'pages-choose',
  component: Choose,
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' },
  args: { env: env() },
  beforeEach: () => {
    localStorage.removeItem(LAST)
    document.head.insertAdjacentHTML('beforeend', placesTag({ factory: FACTORY, task: TASK }))
    const tag = document.head.lastElementChild!
    return () => {
      tag.remove()
      readPlaces()
      localStorage.removeItem(LAST)
    }
  },
} satisfies Meta<typeof Choose>

export default meta

type Story = StoryObj<typeof meta>

const dark = { globals: { theme: 'dark' } }
const chosenFrom = (root: HTMLElement) => root.querySelector('main')!.getAttribute('data-chosen-from')

const ready = async (root: HTMLElement) => {
  const c = within(root)
  const task = await c.findByRole('link', { name: /^Task/ })
  await expect(chosenFrom(root)).toBe('kestrel-co')
  await expect(c.getByRole('heading', { name: 'Kestrel Co' })).toBeVisible()
  await expect(task).toHaveAttribute('href', TASK + '/kestrel-co')
  await expect(c.getByRole('link', { name: 'Help' })).toHaveAttribute('href', 'https://docs.legan.app')
  await expect(c.getByRole('link', { name: 'Log out' })).toHaveAttribute('href', '/logout')
  return { c, task }
}

const watchOpened = () => {
  const opened: string[] = []
  const stop = new AbortController()
  for (const kind of ['click', 'auxclick']) {
    document.addEventListener(kind, event => {
      const link = event.target instanceof Element ? event.target.closest('nav a') : null
      if (!link) return
      event.preventDefault()
      opened.push(link.getAttribute('href')!)
    }, { signal: stop.signal })
  }
  return { opened, stop: () => stop.abort() }
}

export const Both: Story = {
  play: async ({ canvasElement, args }) => {
    const { c, task } = await ready(canvasElement)
    await expect(c.getByRole('link', { name: /^Factory/ })).toHaveAttribute('href', FACTORY + '/kestrel-co/factory')
    await expect(within(c.getByRole('navigation', { name: 'Apps' })).getAllByRole('link')).toHaveLength(2)
    await expect(task).toHaveFocus()
    await expect(args.env!.show).not.toHaveBeenCalled()
  },
}
export const BothDark: Story = { ...Both, ...dark, name: 'Both, dark' }

export const FactoryOff: Story = {
  args: { env: env({ factory: async () => answer({ enabled: false }) }) },
  play: async ({ canvasElement }) => {
    const { c, task } = await ready(canvasElement)
    const settings = await c.findByRole('link', { name: SETTINGS })
    await expect(settings).toHaveAttribute('href', TASK + '/kestrel-co/settings/factory')
    await expect(settings).not.toHaveAttribute('aria-keyshortcuts')
    await expect(c.queryByRole('link', { name: /^Factory Turn requirements/ })).toBeNull()
    await expect(task).toHaveFocus()
    const { opened, stop } = watchOpened()
    try {
      await userEvent.keyboard('2')
      await expect(opened).toEqual([])
      await userEvent.keyboard('{ArrowDown}')
      await expect(settings).toHaveFocus()
      await userEvent.keyboard('{Enter}')
      await expect(opened).toEqual([TASK + '/kestrel-co/settings/factory'])
      await expect(localStorage.getItem(LAST)).toBeNull()
    } finally {
      stop()
    }
  },
}
export const FactoryOffDark: Story = { ...FactoryOff, ...dark, name: 'Factory off, dark' }

export const MayNotBuild: Story = {
  args: { env: env({ factory: async () => answer({ enabled: true, mayEnable: true, mayBuild: false }) }) },
  play: async ({ canvasElement }) => {
    const { c } = await ready(canvasElement)
    const factory = await c.findByRole('link', { name: /^Factory\s*Building isn’t open for your account yet\.$/ })
    await expect(factory).toHaveAttribute('href', FACTORY + '/kestrel-co/factory')
    await expect(factory).toHaveAttribute('aria-keyshortcuts', '2')
  },
}
export const MayNotBuildDark: Story = { ...MayNotBuild, ...dark, name: 'May not build, dark' }

export const OffAndMayNotBuild: Story = { ...FactoryOff, args: { env: env({ factory: async () => answer({ enabled: false, mayEnable: true, mayBuild: false }) }) } }

export const MayNotTurnOn: Story = {
  args: { env: env({ factory: async () => answer({ enabled: false, mayEnable: false, mayBuild: false }) }) },
  play: async ({ canvasElement }) => {
    const { c, task } = await ready(canvasElement)
    await expect(await c.findByText('Ask someone who manages Kestrel Co to turn it on.')).toBeVisible()
    await expect(within(c.getByRole('navigation', { name: 'Apps' })).getAllByRole('link')).toEqual([task])
  },
}

export const FactoryUnknown: Story = { ...Both, args: { env: env({ factory: async () => NETWORK }) } }

export const FactorySlow: Story = { ...Both, args: { env: env({ factory: () => new Promise(() => {}) }) } }

export const Waiting: Story = {
  args: { env: env({ session: () => new Promise(() => {}) }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Checking your session…')).toBeVisible()
    await expect(chosenFrom(canvasElement)).toBeNull()
    await expect(c.queryByRole('navigation')).toBeNull()
    await expect(c.getByRole('link', { name: 'Log out' })).toBeVisible()
  },
}
export const WaitingDark: Story = { ...Waiting, ...dark, name: 'Waiting, dark' }

export const Failed: Story = {
  args: { env: env({ session: async () => NETWORK }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('alert')).toHaveTextContent('We couldn’t load your apps.')
    await expect(chosenFrom(canvasElement)).toBeNull()
    await expect(c.getByRole('link', { name: 'Help' })).toBeVisible()
    await expect(c.getByRole('link', { name: 'Log out' })).toBeVisible()
  },
}
export const FailedDark: Story = { ...Failed, ...dark, name: 'Failed, dark' }

const session = fn(async () => signedIn as Awaited<ReturnType<ChooseEnv['session']>>)

export const TryAgain: Story = {
  args: { env: env({ session }) },
  beforeEach: () => { session.mockClear().mockImplementationOnce(async () => NETWORK).mockImplementationOnce(async () => NETWORK) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(session).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(c.getByRole('button', { name: 'Try again' })).toHaveFocus())
    await userEvent.keyboard('{Enter}')
    const { task } = await ready(canvasElement)
    await expect(session).toHaveBeenCalledTimes(3)
    await expect(task).toHaveFocus()
  },
}

export const Keyboard: Story = {
  play: async ({ canvasElement }) => {
    const { c, task } = await ready(canvasElement)
    const factory = c.getByRole('link', { name: /^Factory/ })
    for (const [key, target] of [['ArrowDown', factory], ['ArrowRight', task], ['ArrowUp', factory], ['ArrowLeft', task]] as const) {
      await userEvent.keyboard(`{${key}}`)
      await expect(target).toHaveFocus()
    }
    const { opened, stop } = watchOpened()
    try {
      await userEvent.keyboard('2')
      await userEvent.keyboard('1')
      await userEvent.keyboard('{Enter}')
      await expect(opened).toEqual([FACTORY + '/kestrel-co/factory', TASK + '/kestrel-co', TASK + '/kestrel-co'])
      opened.length = 0
      for (const held of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { repeat: true }, { isComposing: true }]) await fireEvent.keyDown(task, { key: '2', ...held })
      await userEvent.keyboard('9')
      const help = c.getByRole('link', { name: 'Help' })
      help.focus()
      await userEvent.keyboard('2')
      await expect(opened).toEqual([])
      await userEvent.tab({ shift: true })
      await expect(factory).toHaveFocus()
      await userEvent.pointer({ keys: '[MouseMiddle]', target: factory })
      await expect(localStorage.getItem(LAST)).toBe('factory')
    } finally {
      stop()
    }
  },
}

const stored = () => ({ local: Object.entries(localStorage), session: Object.entries(sessionStorage) })

export const LastApp: Story = {
  beforeEach: () => {
    localStorage.clear()
    sessionStorage.clear()
    localStorage.setItem(LAST, 'factory')
  },
  play: async ({ canvasElement }) => {
    const { c, task } = await ready(canvasElement)
    const factory = c.getByRole('link', { name: /^Factory/ })
    await expect(factory).toHaveFocus()
    const { stop } = watchOpened()
    try {
      await userEvent.click(task)
      await expect(stored()).toEqual({ local: [[LAST, 'task']], session: [] })
      await userEvent.click(factory)
      await expect(stored()).toEqual({ local: [[LAST, 'factory']], session: [] })
    } finally {
      stop()
    }
  },
}

export const LastAppUnknown: Story = {
  beforeEach: () => localStorage.setItem(LAST, 'someone'),
  play: async ({ canvasElement }) => {
    const { task } = await ready(canvasElement)
    await expect(task).toHaveFocus()
  },
}

const switchedOff = pausable(answer({ enabled: false }))

export const LastAppTurnedOff: Story = {
  args: { env: env({ factory: switchedOff.wait }) },
  beforeEach: () => {
    switchedOff.pause()
    localStorage.setItem(LAST, 'factory')
  },
  play: async ({ canvasElement }) => {
    const { c, task } = await ready(canvasElement)
    await expect(c.getByRole('link', { name: /^Factory/ })).toHaveFocus()
    switchedOff.go()
    await c.findByRole('link', { name: SETTINGS })
    await expect(task).toHaveFocus()
  },
}

const lateSession = pausable(signedIn)

export const FocusKept: Story = {
  args: { env: env({ session: lateSession.wait }) },
  beforeEach: () => lateSession.pause(),
  play: async ({ canvasElement }) => {
    const help = await within(canvasElement).findByRole('link', { name: 'Help' })
    help.focus()
    lateSession.go()
    await ready(canvasElement)
    await expect(help).toHaveFocus()
  },
}

const more = [['Office', 'documents', 'Write and share documents.'], ['Router', 'connection', 'Route requests to AI models.'], ['Bot', 'bot', 'Run assistants in your team chats.'], ['Lab', 'insights', 'Test and compare models.']] as const

export const SixApps: Story = {
  args: { apps: [...APPS, ...more.map(([name, icon, text]) => ({ id: name.toLowerCase(), name, icon, text, href: (slug: string) => `https://${name.toLowerCase()}.legan.app/${slug}` }))] },
  play: async ({ canvasElement }) => {
    const { c } = await ready(canvasElement)
    await expect(within(c.getByRole('navigation', { name: 'Apps' })).getAllByRole('link')).toHaveLength(6)
    const { opened, stop } = watchOpened()
    try {
      await userEvent.keyboard('6')
      await expect(opened).toEqual(['https://lab.legan.app/kestrel-co'])
    } finally {
      stop()
    }
  },
}
export const SixAppsDark: Story = { ...SixApps, ...dark, name: 'Six apps, dark' }

export const AnotherName: Story = {
  args: { env: env({ slug: () => 'someone-else' }) },
  play: async ({ canvasElement, args }) => {
    await ready(canvasElement)
    await expect(args.env!.show).toHaveBeenCalledWith('/kestrel-co')
  },
}

export const SignedOut: Story = {
  args: { env: env({ session: async () => ({ ok: false, status: 401, code: 'unauthenticated', retryAfter: 0, message: '', suggestion: null }) }) },
  play: async ({ args }) => {
    await waitFor(() => expect(args.env!.leave).toHaveBeenCalledWith('/login?next=%2Fkestrel-co'))
  },
}

export const NoWorkspace: Story = {
  tags: ['!dev'],
  args: { env: env({ session: async () => answer({ account: { id: 'acct_1' }, workspace: null }) }) },
  play: async ({ args }) => {
    await waitFor(() => expect(args.env!.leave).toHaveBeenCalledWith('/login'))
  },
}
