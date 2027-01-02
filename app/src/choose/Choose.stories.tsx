import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, fn, userEvent, waitFor, within } from 'storybook/test'
import { placesTag, readPlaces } from '../lib/places/places.ts'
import { APPS, CHOICES } from './apps.ts'
import { Choose, type ChooseEnv } from './Choose.tsx'
import { keepLastApp, readLastApp } from './lastApp.ts'

const OFFICE = 'https://office.example.com'
const FACTORY = 'https://factory.example.com'
const ROUTER = 'https://router.example.com'
const answer = (data: unknown) => ({ ok: true as const, status: 200, data })
const NETWORK = { ok: false as const, status: 0 as const, code: 'network' as const }
type Leaver = Awaited<ReturnType<ChooseEnv['leaving']>>
const account = { id: 'acct_1', email: 'mai@kestrel.example' }
const workspace = { slug: 'kestrel-co', name: 'Kestrel Co' }
const signedIn = answer({ account, workspace })
const MAIN = APPS.find(app => app.id === 'task')!.name
const BOTH = APPS.filter(app => !app.minor)
const mainLink = new RegExp('^' + MAIN)

const leaver = (steps: Partial<Leaver> = {}): Leaver => ({ press: fn(async () => true), stay: fn(async () => false), lose: fn(async () => true), warm: fn(), ...steps })

const env = (changes: Partial<ChooseEnv> = {}): ChooseEnv => ({
  session: async () => signedIn, factory: async () => answer({ enabled: true }), slug: () => 'kestrel-co', fromMenu: () => false, show: fn(), leave: fn(), back: fn(), leaving: async () => leaver(), again: fn(), behind: fn(), signOut: async () => answer(null), ...changes,
})

function pausable<T>(value: T) {
  let held = Promise.withResolvers<T>()
  return { wait: () => held.promise, pause: () => { held = Promise.withResolvers<T>() }, go: () => held.resolve(value) }
}

const NOT_OPEN = 'Building isn’t open for your account yet.'
const SETTINGS = /^Factory is off\s*Turn it on in workspace settings$/
const LAST = 'legan.choose.last.' + account.id

const meta = {
  title: 'Pages/Access/Choose a product',
  id: 'pages-choose',
  component: Choose,
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' },
  args: { env: env(), apps: BOTH },
  beforeEach: () => {
    localStorage.removeItem(LAST)
    document.head.insertAdjacentHTML('beforeend', placesTag({ factory: FACTORY, router: ROUTER, task: OFFICE }))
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
  const main = await c.findByRole('link', { name: mainLink })
  await expect(chosenFrom(root)).toBe('kestrel-co')
  await expect(c.getByRole('heading', { name: 'Kestrel Co' })).toBeVisible()
  await expect(main).toHaveAttribute('href', OFFICE + '/kestrel-co')
  await expect(c.getByRole('button', { name: /^Account/ })).toBeVisible()
  return { c, main }
}

const openAccount = async (root: HTMLElement) => {
  const trigger = await within(root).findByRole('button', { name: /^Account/ })
  await userEvent.click(trigger)
  const dialog = await within(root.ownerDocument.body).findByRole('dialog', { name: 'Account' })
  return { trigger, panel: within(dialog) }
}

const logOut = async (root: HTMLElement) => {
  const { panel } = await openAccount(root)
  await userEvent.click(panel.getByRole('button', { name: 'Log out' }))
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

export const One: Story = {
  args: { apps: BOTH.slice(0, 1), env: env({ fromMenu: () => true }) },
  play: async ({ canvasElement, args }) => {
    const { c } = await ready(canvasElement)
    await expect(within(c.getByRole('navigation')).getAllByRole('link')).toHaveLength(1)
    await expect(args.env!.leave).not.toHaveBeenCalled()
  },
}
export const OneDark: Story = { ...One, ...dark }

export const Both: Story = {
  play: async ({ canvasElement, args }) => {
    const { c, main } = await ready(canvasElement)
    await expect(c.getByRole('link', { name: /^Factory/ })).toHaveAttribute('href', FACTORY + '/kestrel-co/factory')
    await expect(within(c.getByRole('navigation', { name: 'Products' })).getAllByRole('link')).toHaveLength(2)
    await expect(main).toHaveFocus()
    await expect(args.env!.show).not.toHaveBeenCalled()
  },
}
export const BothDark: Story = { ...Both, ...dark, name: 'Both, dark' }

export const Four: Story = {
  args: { apps: CHOICES },
  play: async ({ canvasElement }) => {
    const { c, main } = await ready(canvasElement)
    const router = c.getByRole('link', { name: /^Router Beta/ })
    const bot = c.getByRole('link', { name: /^Bot Beta/ })
    await expect(router).toHaveAttribute('href', ROUTER + '/kestrel-co/router')
    await expect(bot).toHaveAttribute('href', OFFICE + '/kestrel-co/bot')
    await expect(router).toHaveAttribute('aria-keyshortcuts', '3')
    await expect(bot).toHaveAttribute('aria-keyshortcuts', '4')
    const factory = c.getByRole('link', { name: /^Factory/ })
    await userEvent.keyboard('{ArrowDown}')
    await expect(main.offsetLeft === factory.offsetLeft ? factory : router).toHaveFocus()
    await userEvent.keyboard('{ArrowUp}')
    await expect(main).toHaveFocus()
    const { opened, stop } = watchOpened()
    try {
      await userEvent.keyboard('34')
      await expect(opened).toEqual([ROUTER + '/kestrel-co/router', OFFICE + '/kestrel-co/bot'])
      await expect(readLastApp(account.id)).toEqual({ app: 'bot', slug: workspace.slug })
    } finally {
      stop()
    }
  },
}
export const FourDark: Story = { ...Four, ...dark }

export const AccountMenu: Story = {
  args: { apps: CHOICES, env: env({ fromMenu: () => true }) },
  play: async ({ canvasElement, args }) => {
    await ready(canvasElement)
    const { trigger, panel } = await openAccount(canvasElement)
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(panel.getByText(account.email)).toBeVisible())
    await expect(panel.getByRole('link', { name: 'Help' })).toHaveFocus()
    await userEvent.tab()
    await expect(panel.getByRole('button', { name: 'Log out' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(trigger).toHaveFocus())
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await expect(args.env!.back).not.toHaveBeenCalled()
  },
}

export const LongName: Story = {
  args: { apps: CHOICES, env: env({ session: async () => answer({ account, workspace: { ...workspace, name: 'Kestrel Research and Development Cooperative' } }) }) },
}
export const LongNameDark: Story = { ...LongName, ...dark }
export const Narrow: Story = {
  render: () => <iframe title="Choose a product at 320 px" width={320} height={720} src="iframe.html?id=pages-choose--long-name&viewMode=story" />,
}

export const FactoryOff: Story = {
  args: { env: env({ fromMenu: () => true, factory: async () => answer({ enabled: false }) }) },
  play: async ({ canvasElement }) => {
    const { c, main } = await ready(canvasElement)
    const settings = await c.findByRole('link', { name: SETTINGS })
    await expect(settings).toHaveAttribute('href', OFFICE + '/kestrel-co/settings/factory')
    await expect(settings).not.toHaveAttribute('aria-keyshortcuts')
    await expect(c.queryByRole('link', { name: /^Factory Turn requirements/ })).toBeNull()
    await expect(main).toHaveFocus()
    const { opened, stop } = watchOpened()
    try {
      await userEvent.keyboard('2')
      await expect(opened).toEqual([])
      await userEvent.keyboard('{ArrowDown}')
      await expect(settings).toHaveFocus()
      await userEvent.keyboard('{Enter}')
      await expect(opened).toEqual([OFFICE + '/kestrel-co/settings/factory'])
      await expect(localStorage.getItem(LAST)).toBeNull()
    } finally {
      stop()
    }
  },
}
export const FactoryOffDark: Story = { ...FactoryOff, ...dark, name: 'Factory off, dark' }

export const Waiting: Story = {
  args: { env: env({ session: () => new Promise(() => {}) }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Loading products…')).toBeVisible()
    await expect(chosenFrom(canvasElement)).toBeNull()
    await expect(c.queryByRole('navigation')).toBeNull()
    await expect(c.getByRole('button', { name: /^Account/ })).toBeVisible()
  },
}
export const WaitingDark: Story = { ...Waiting, ...dark, name: 'Waiting, dark' }

export const Failed: Story = {
  args: { env: env({ session: async () => NETWORK }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('alert')).toHaveTextContent('Couldn’t reach Legan. Check your connection.')
    await expect(chosenFrom(canvasElement)).toBeNull()
    await expect(c.getByRole('button', { name: /^Account/ })).toBeVisible()
  },
}
export const FailedDark: Story = { ...Failed, ...dark, name: 'Failed, dark' }
export const FactoryUnknown: Story = { ...Both, args: { env: env({ factory: async () => NETWORK }) } }
export const FactorySlow: Story = {
  ...Both,
  args: { env: env({ factory: () => new Promise(() => {}) }) },
  play: async context => {
    await expect(await within(context.canvasElement).findByText('Loading products…')).toBeVisible()
    await within(context.canvasElement).findByRole('navigation', { name: 'Products' }, { timeout: 4000 })
    await Both.play!(context)
  },
}

const lateFactory = pausable(answer({ enabled: true, mayEnable: true, mayBuild: false }))

export const FactoryLate: Story = {
  args: { env: env({ fromMenu: () => true, factory: lateFactory.wait }) },
  beforeEach: () => lateFactory.pause(),
  play: async ({ canvasElement }) => {
    const { c } = await ready(canvasElement)
    await expect(c.queryByRole('link', { name: /^Factory/ })).toBeNull()
    const top = () => c.getByRole('button', { name: /^Account/ }).getBoundingClientRect().top
    const before = top()
    lateFactory.go()
    await expect(await c.findByText(NOT_OPEN)).toBeVisible()
    await expect(top(), 'nothing moved').toBe(before)
  },
}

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

export const OffAndMayNotBuild: Story = { ...FactoryOff, args: { env: env({ fromMenu: () => true, factory: async () => answer({ enabled: false, mayEnable: true, mayBuild: false }) }) } }

export const MayNotTurnOn: Story = {
  args: { env: env({ fromMenu: () => true, factory: async () => answer({ enabled: true, mayUse: false, mayEnable: false, mayBuild: false }) }) },
  play: async ({ canvasElement }) => {
    const { c, main } = await ready(canvasElement)
    await expect(c.queryByText('Factory', { exact: true })).toBeNull()
    await expect(c.queryByText('Factory is off')).toBeNull()
    await expect(within(c.getByRole('navigation', { name: 'Products' })).getAllByRole('link')).toEqual([main])
  },
}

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
    const { main } = await ready(canvasElement)
    await expect(session).toHaveBeenCalledTimes(3)
    await expect(main).toHaveFocus()
  },
}

export const Keyboard: Story = {
  play: async ({ canvasElement }) => {
    const { c, main } = await ready(canvasElement)
    const factory = c.getByRole('link', { name: /^Factory/ })
    for (const [key, target] of [['ArrowDown', factory], ['ArrowRight', main], ['ArrowUp', factory], ['ArrowLeft', main]] as const) {
      await userEvent.keyboard(`{${key}}`)
      await expect(target).toHaveFocus()
    }
    const { opened, stop } = watchOpened()
    try {
      await userEvent.keyboard('2')
      await userEvent.keyboard('1')
      await userEvent.keyboard('{Enter}')
      await expect(opened).toEqual([FACTORY + '/kestrel-co/factory', OFFICE + '/kestrel-co', OFFICE + '/kestrel-co'])
      opened.length = 0
      for (const held of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { repeat: true }, { isComposing: true }]) await fireEvent.keyDown(main, { key: '2', ...held })
      await userEvent.keyboard('9')
      const trigger = c.getByRole('button', { name: /^Account/ })
      trigger.focus()
      await userEvent.keyboard('2')
      await expect(opened).toEqual([])
      await userEvent.tab({ shift: true })
      await expect(factory).toHaveFocus()
      await userEvent.pointer({ keys: '[MouseMiddle]', target: factory })
      await expect(readLastApp(account.id)).toEqual({ app: 'factory', slug: workspace.slug })
    } finally {
      stop()
    }
  },
}

export const LastApp: Story = {
  args: { env: env({ fromMenu: () => true }) },
  beforeEach: () => {
    localStorage.setItem('legan.choose.last', 'task')
    keepLastApp(account.id, { app: 'factory', slug: workspace.slug })
  },
  play: async ({ canvasElement }) => {
    const { c, main } = await ready(canvasElement)
    await expect(localStorage.getItem('legan.choose.last'), 'the key from before accounts is gone').toBeNull()
    const factory = c.getByRole('link', { name: /^Factory/ })
    await expect(factory).toHaveFocus()
    const { stop } = watchOpened()
    try {
      await userEvent.click(main)
      await expect(readLastApp(account.id)).toEqual({ app: 'task', slug: workspace.slug })
      await userEvent.click(factory)
      await expect(readLastApp(account.id)).toEqual({ app: 'factory', slug: workspace.slug })
      await expect(readLastApp('acct_2')).toBeNull()
    } finally {
      stop()
    }
  },
}

export const EscapeGoesBack: Story = {
  args: { env: env({ fromMenu: () => true }) },
  play: async ({ canvasElement, args }) => {
    await ready(canvasElement)
    await userEvent.keyboard('{Escape}')
    await expect(args.env!.back).toHaveBeenCalledTimes(1)
  },
}

export const EscapeStaysAtFirstChoice: Story = {
  play: async ({ canvasElement, args }) => {
    await ready(canvasElement)
    await userEvent.keyboard('{Escape}')
    await expect(args.env!.back).not.toHaveBeenCalled()
  },
}

export const LastAppUnknown: Story = {
  beforeEach: () => localStorage.setItem(LAST, 'someone'),
  play: async ({ canvasElement }) => {
    const { main } = await ready(canvasElement)
    await expect(main).toHaveFocus()
  },
}

export const SingleProductSkipsChoice: Story = {
  args: { apps: CHOICES, env: env({ factory: async () => answer({ enabled: false }) }) },
  play: async ({ args }) => {
    await waitFor(() => expect(args.env!.leave).toHaveBeenCalledWith(OFFICE + '/kestrel-co'))
  },
}

export const NeverLeadsToItself: Story = {
  args: { env: env({ factory: async () => answer({ enabled: false }) }) },
  beforeEach: () => {
    document.head.querySelector('meta[name="legan-places"]')!.remove()
    keepLastApp(account.id, { app: 'task', slug: workspace.slug })
  },
  play: async ({ canvasElement, args }) => {
    const main = await within(canvasElement).findByRole('link', { name: mainLink })
    await expect(main, 'without addresses the link is this same page').toHaveAttribute('href', '/kestrel-co')
    await expect(args.env!.leave).not.toHaveBeenCalled()
  },
}

export const RememberedProduct: Story = {
  beforeEach: () => keepLastApp(account.id, { app: 'factory', slug: workspace.slug }),
  play: async ({ args }) => {
    await waitFor(() => expect(args.env!.leave).toHaveBeenCalledWith(FACTORY + '/kestrel-co/factory'))
  },
}

export const RememberedFactoryDenied: Story = {
  ...MayNotTurnOn,
  args: { env: env({ factory: async () => answer({ enabled: true, mayUse: false }) }) },
  beforeEach: () => keepLastApp(account.id, { app: 'factory', slug: workspace.slug }),
  play: async ({ args }) => {
    await waitFor(() => expect(args.env!.leave).toHaveBeenCalledWith(OFFICE + '/kestrel-co'))
    await expect(args.env!.leave).toHaveBeenCalledTimes(1)
  },
}

export const RememberedNeedsNoFactoryAnswer: Story = {
  args: { env: env({ factory: () => new Promise(() => {}) }) },
  beforeEach: () => keepLastApp(account.id, { app: 'task', slug: workspace.slug }),
  play: async ({ args }) => {
    await waitFor(() => expect(args.env!.leave).toHaveBeenCalledWith(OFFICE + '/kestrel-co'))
  },
}

export const RememberedElsewhere: Story = {
  ...Both,
  beforeEach: () => keepLastApp(account.id, { app: 'factory', slug: 'lark' }),
}

export const TwoAccountsOneBrowser: Story = {
  ...Both,
  beforeEach: () => {
    keepLastApp('acct_2', { app: 'factory', slug: workspace.slug })
    return () => localStorage.removeItem('legan.choose.last.acct_2')
  },
  play: async context => {
    await Both.play!(context)
    const { stop } = watchOpened()
    try {
      await userEvent.keyboard('1')
      await expect(readLastApp(account.id)).toEqual({ app: 'task', slug: workspace.slug })
      await expect(readLastApp('acct_2'), 'the other person keeps their own choice').toEqual({ app: 'factory', slug: workspace.slug })
    } finally {
      stop()
    }
  },
}

const asks = (state: 'asking' | 'offline') => {
  const steps = leaver()
  const leaving: ChooseEnv['leaving'] = async ({ account: id, show }) => ({
    ...steps,
    press: async () => {
      await steps.press()
      show({ state, reachable: state !== 'offline', left: [
        { collection: 'unsent', id: 'comment:KES-4', stuck: true, app: 'task', where: 'Office' },
        { collection: 'unsent', id: 'factory:comment:requirement:r-1', stuck: true, app: 'factory', where: 'the Factory' },
      ] })
      return id === account.id
    },
    stay: async () => {
      show(null)
      return steps.stay()
    },
  })
  return { steps, leaving }
}

const asked = asks('asking')

export const LogOutAsks: Story = {
  args: { env: env({ fromMenu: () => true, leaving: asked.leaving }) },
  play: async ({ canvasElement, args }) => {
    await ready(canvasElement)
    const page = within(canvasElement.ownerDocument.body)
    await logOut(canvasElement)
    const dialog = await page.findByRole('alertdialog', { name: '2 drafts aren’t sent yet' })
    await waitFor(() => expect(within(dialog).getByText('An unfinished comment on KES-4 in Office')).toBeVisible())
    await expect(within(dialog).getByText('An unfinished comment in the Factory')).toBeVisible()
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Stay logged in' })).toHaveFocus())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page.queryByRole('alertdialog')).toBeNull())
    await expect(args.env!.back).not.toHaveBeenCalled()
    await expect(asked.steps.stay).toHaveBeenCalled()
    await logOut(canvasElement)
    await userEvent.click(await page.findByRole('button', { name: 'Log out and lose them' }))
    await expect(asked.steps.lose).toHaveBeenCalled()
  },
}

export const LogOutAfterAnotherLogin: Story = {
  args: { env: env({
    session: async () => answer({ account, workspace, signIn: 'opening' }),
    leaving: async ({ failed, signIn }) => leaver({ press: async () => { failed(signIn === 'opening' ? 412 : 500); return false } }),
  }) },
  play: async ({ canvasElement, args }) => {
    const { c } = await ready(canvasElement)
    await logOut(canvasElement)
    await expect(await c.findByRole('alert')).toHaveTextContent('You logged in again after this page opened')
    await expect(args.env!.again).not.toHaveBeenCalled()
    await userEvent.click(c.getByRole('button', { name: 'Reload' }))
    await expect(args.env!.again).toHaveBeenCalledOnce()
    await expect(args.env!.leave).not.toHaveBeenCalled()
  },
}

export const LogOutFails: Story = {
  args: { env: env({ leaving: async ({ failed }) => leaver({ press: async () => { failed(); return false } }) }) },
  play: async ({ canvasElement }) => {
    const { c } = await ready(canvasElement)
    await logOut(canvasElement)
    await expect(await c.findByRole('alert')).toHaveTextContent('Logging out didn’t work. Try again.')
  },
}

const logsOutUnasked = (to: string): Story['play'] => async ({ canvasElement, args }) => {
  const c = within(canvasElement)
  await logOut(canvasElement)
  await waitFor(() => expect(args.env!.leave).toHaveBeenCalledWith(to), { timeout: 5000 })
  await expect(args.env!.behind).toHaveBeenCalled()
  await expect(c.queryByText('Logging out didn’t work. Try again.')).toBeNull()
}
const noCode: ChooseEnv['leaving'] = async () => { throw new TypeError('Failed to fetch dynamically imported module') }

export const LogOutWithoutItsCode: Story = {
  args: { env: env({ leaving: noCode, signOut: fn(async () => answer(null)) }) },
  play: async context => {
    await within(context.canvasElement).findByRole('link', { name: mainLink })
    await logsOutUnasked('/login?here')!(context)
    await expect(context.args.env!.signOut).toHaveBeenCalledWith(account.id)
  },
}

export const LogOutWhileItsCodeHangs: Story = {
  args: { env: env({ leaving: () => new Promise(() => {}) }) },
  play: async context => {
    await within(context.canvasElement).findByRole('link', { name: mainLink })
    await logsOutUnasked('/login?here')!(context)
  },
}

export const LogOutWithoutASession: Story = {
  args: { env: env({ session: async () => NETWORK }) },
  play: logsOutUnasked('/logout'),
}

export const LogOutWithoutItsCodeRefused: Story = {
  args: { env: env({ leaving: noCode, signOut: async () => NETWORK }) },
  play: async ({ canvasElement, args }) => {
    const { c } = await ready(canvasElement)
    await logOut(canvasElement)
    await expect(await c.findByRole('alert')).toHaveTextContent('Logging out didn’t work. Try again.')
    await expect(args.env!.leave).not.toHaveBeenCalled()
  },
}

export const LogOutWhenSomeoneElseSignedIn: Story = {
  args: { env: env({ leaving: noCode, signOut: async () => ({ ok: false, status: 409, code: 'another_account', retryAfter: 0, message: '', suggestion: null }) }) },
  play: async ({ canvasElement, args }) => {
    await ready(canvasElement)
    await logOut(canvasElement)
    await waitFor(() => expect(args.env!.again).toHaveBeenCalled())
    await expect(args.env!.leave).not.toHaveBeenCalled()
    await expect(args.env!.behind).not.toHaveBeenCalled()
  },
}

export const LogOutNamesTheRecords: Story = {
  args: { env: env({ leaving: async ({ show, known }) => leaver({ press: async () => {
    known({ documents: [{ id: 'd-1', title: 'Lease' }], requirements: [{ id: 'r-1', key: 'REQ-1' }] })
    show({ state: 'asking', reachable: true, left: [
      { collection: 'documents', id: 'd-1', stuck: true, app: 'task', where: 'Office' },
      { collection: 'unsent', id: 'factory:comment:requirement:r-1', stuck: true, app: 'factory', where: 'the Factory' },
    ] })
    return false
  } }) }) },
  play: async ({ canvasElement }) => {
    await ready(canvasElement)
    await logOut(canvasElement)
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('alertdialog')
    await waitFor(() => expect(within(dialog).getByText('“Lease” in Office')).toBeVisible())
    await expect(within(dialog).getByText('An unfinished comment on REQ-1 in the Factory')).toBeVisible()
  },
}

export const LogOutNamesStartedRecords: Story = {
  args: { env: env({ leaving: async ({ show }) => leaver({ press: async () => {
    show({ state: 'asking', reachable: true, left: [
      ...['https://office.example.com', 'https://old.example.com'].map(at => ({ collection: 'started', id: 'eng', stuck: true, app: 'task', where: 'Office', at })),
      { collection: 'started', id: 'factory:new:requirement:p', stuck: true, title: 'Export every row', app: 'factory', where: 'the Factory', at: 'https://factory.example.com' },
    ] })
    return false
  } }) }) },
  play: async ({ canvasElement }) => {
    await ready(canvasElement)
    await logOut(canvasElement)
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('alertdialog', { name: '3 new items aren’t created yet' })
    await waitFor(() => expect(dialog).toBeVisible())
    await expect(within(dialog).getAllByRole('listitem').map(item => item.textContent)).toEqual(['A new issue in Office at office.example.com', 'A new issue in Office at old.example.com', 'New requirement “Export every row” in the Factory'])
  },
}

export const LastAppTurnedOff: Story = {
  args: { env: env({ factory: async () => answer({ enabled: false }) }) },
  beforeEach: () => keepLastApp(account.id, { app: 'factory', slug: workspace.slug }),
  play: async ({ args }) => {
    await waitFor(() => expect(args.env!.leave).toHaveBeenCalledWith(OFFICE + '/kestrel-co'))
  },
}

const lateSession = pausable(signedIn)

export const FocusKept: Story = {
  args: { env: env({ session: lateSession.wait }) },
  beforeEach: () => lateSession.pause(),
  play: async ({ canvasElement }) => {
    const trigger = await within(canvasElement).findByRole('button', { name: /^Account/ })
    trigger.focus()
    lateSession.go()
    await ready(canvasElement)
    await expect(trigger).toHaveFocus()
  },
}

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

const officeClosed = answer({ account, workspace, officeClosed: true })

const PICKED_WITHOUT_OFFICE = { session: async () => officeClosed, fromMenu: () => true }

export const OfficeClosedPicker: Story = {
  args: { apps: CHOICES, env: env(PICKED_WITHOUT_OFFICE) },
  beforeEach: () => keepLastApp(account.id, { app: 'router', slug: workspace.slug }),
  play: async ({ canvasElement, args }) => {
    const nav = await within(canvasElement).findByRole('navigation', { name: 'Products' })
    const c = within(nav)
    await expect([...nav.querySelectorAll('.choose-name')].map(name => name.textContent)).toEqual(['OfficePrivate beta', 'Factory', 'RouterBeta', 'BotPrivate beta'])
    for (const name of ['Office', 'Bot']) {
      const gray = c.getByRole('group', { name: `${name}, private beta, can’t be opened yet` })
      await expect(gray).toHaveAttribute('aria-disabled', 'true')
      await expect(gray.querySelector('a, button, [tabindex], .kbd, .choose-option > .ico')).toBeNull()
      await expect(gray).not.toHaveAttribute('aria-keyshortcuts')
    }
    const [factory, router, ...more] = c.getAllByRole('link')
    await expect(more).toEqual([])
    await expect(factory).toHaveAttribute('href', FACTORY + '/kestrel-co/factory')
    await expect(router).toHaveAttribute('href', ROUTER + '/kestrel-co/router')
    await waitFor(() => expect(factory).toHaveFocus())
    for (const key of ['ArrowDown', 'ArrowRight']) {
      await userEvent.keyboard(`{${key}}`)
      await expect(router).toHaveFocus()
      await userEvent.keyboard(`{${key}}`)
      await expect(factory).toHaveFocus()
    }
    const { opened, stop } = watchOpened()
    try {
      await userEvent.keyboard('1')
      await userEvent.keyboard('4')
      await expect(opened).toEqual([])
      await userEvent.keyboard('2')
      await userEvent.keyboard('3')
      await expect(opened).toEqual([FACTORY + '/kestrel-co/factory', ROUTER + '/kestrel-co/router'])
    } finally {
      stop()
    }
    await expect(args.env!.leave).not.toHaveBeenCalled()
  },
}
export const OfficeClosedPickerDark: Story = { ...OfficeClosedPicker, ...dark }
export const OfficeClosedPickerNarrow: Story = {
  render: () => <iframe title="Choose a product at 390 px while Office is closed" width={390} height={844} src="iframe.html?id=pages-choose--office-closed-picker&viewMode=story" />,
}

export const OfficeClosedPickerWithoutFactory: Story = {
  args: { apps: CHOICES, env: env({ ...PICKED_WITHOUT_OFFICE, factory: async () => answer({ enabled: false, mayUse: false, mayEnable: false }) }) },
  play: async ({ canvasElement }) => {
    const c = within(await within(canvasElement).findByRole('navigation', { name: 'Products' }))
    await waitFor(() => expect(c.getByRole('link', { name: /^Factory/ })).toHaveFocus())
    await expect(c.queryByText('Factory is off')).toBeNull()
  },
}

export const OfficeClosedGoesToFactory: Story = {
  args: { apps: CHOICES, env: env({ session: async () => officeClosed, factory: () => new Promise(() => {}) }) },
  beforeEach: () => keepLastApp(account.id, { app: 'task', slug: workspace.slug }),
  play: async ({ args }) => {
    await waitFor(() => expect(args.env!.leave).toHaveBeenCalledWith(FACTORY + '/kestrel-co/factory'))
  },
}
