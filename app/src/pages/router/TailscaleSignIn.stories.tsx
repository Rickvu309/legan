import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Computer, Hub, HubPlan, SignInReason, SignInStep, TailscaleFound, TailscaleOnComputer, TailscaleSignIn } from '../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.ts'
import { ApiError } from '../../lib/remote/index.ts'
import { getRoute } from '../../lib/router.ts'
import { update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { cut } from './cutText.ts'
import { hubCalls } from './hubCalls.ts'
import { planOf, planServer } from './hubTable/planStory.ts'
import { openTailscale } from './tailscaleLink.ts'

const meta = { title: 'Pages/Router', id: 'pages-router-tailscale', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Calls = typeof hubCalls

const computer = (id: string, name: string, more: Partial<Computer> = {}): Computer => ({
  id, name, os: 'macOS 16.2', status: 'online', lastSeenAt: STORY_NOW, detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }], repos: [], ...more,
})
const DESKTOP = computer('desktop', 'Desktop', { os: 'Ubuntu 24.04' })
const LAPTOP = computer('laptop', 'Laptop')
const HUB: Hub = { id: 'desktop', machine: 'desktop', on: true, address: '100.64.0.9:47820', version: null, accounts: [{ id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }], callers: [] }

const JOINED: Hub = { ...HUB, callers: [{ join: 'join-laptop', machine: 'laptop', name: 'Laptop', state: 'joined', refusal: null, lastUsedAt: null }] }
const slow: { wait: Promise<void> } = { wait: Promise.resolve() }

const MADE_UP = 'https://login.tailscale.com/a/example000'
const FINE: TailscaleOnComputer = { not: null, tailscale: 'running', network: 'same', recent: true, signIn: null }
const found = (tailscale: TailscaleFound, more: Partial<TailscaleOnComputer> = {}): TailscaleOnComputer => ({ ...FINE, tailscale, network: null, ...more })
const signIn = (step: SignInStep, reason: SignInReason | null = null): TailscaleSignIn => ({ step, reason, askedAt: STORY_NOW, endsAt: null })

const seen: { opened: string[]; asked: string[]; now: TailscaleOnComputer } = { opened: [], asked: [], now: FINE }

const calling = (laptop: TailscaleOnComputer, stubs: Partial<Calls>) => () => {
  const before = { ...hubCalls }
  const opens = openTailscale.page
  Object.assign(seen, { opened: [], asked: [], now: laptop })
  Object.assign(hubCalls, {
    asking: async () => ({ not: null, requests: [] }),
    usage: async (_hub, from) => ({ from, first: null, rows: [], callers: [], accounts: [] }),
    tailscale: async machine => machine === 'laptop' ? seen.now : FINE,
    signIn: async machine => {
      seen.asked.push(machine)
      const next = signIn('asked')
      seen.now = { ...seen.now, signIn: next }
      return next
    },
    link: async () => ({ link: MADE_UP, livesMs: 600_000 }),
    ...stubs,
  } satisfies Partial<Calls>)
  openTailscale.page = address => { seen.opened.push(address) }
  return () => {
    Object.assign(hubCalls, before)
    openTailscale.page = opens
  }
}

type Shown = { path?: string; laptop?: Partial<Computer>; hubs?: Hub[]; plan?: HubPlan | null; calls?: Partial<Calls> }
const shows = (state: TailscaleOnComputer, { path = '/router/hub/desktop?open=computer:laptop', laptop: more = {}, hubs = [HUB], plan = null, calls = {} }: Shown = {}) =>
  page(path, { setup: () => update({ computers: [DESKTOP, { ...LAPTOP, ...more }], hubs, hubPlans: plan ? [plan] : [], agentAccounts: [], agentRuns: [] }), now: atClock(STORY_NOW), beforeEach: calling(state, calls) })

const row = async (canvasElement: HTMLElement, title: string) => within(await waitFor(() => {
  const here = canvasElement.querySelector<HTMLElement>('[data-part="tailscale:laptop"]')
  if (!here?.textContent.includes(title)) throw new Error(`no row “${title}” yet`)
  return here
}))
const button = async (canvasElement: HTMLElement, name: string) => (await waitFor(() => {
  const here = canvasElement.querySelector<HTMLElement>('[data-part="tailscale:laptop"]')
  if (!here) throw new Error('no sign-in yet')
  return within(here).getByRole('button', { name })
}))
const laptop = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('complementary', { name: 'Laptop' }))
const JOIN = 'Approve: Laptop'

export const Missing: Story = {
  ...shows(found('missing')),
  name: 'Tailscale isn’t installed, and one command installs it',
  play: async ({ canvasElement }) => {
    const missing = await row(canvasElement, 'Install Tailscale on Laptop')
    await expect(missing.getByText('brew install --cask tailscale-app')).toBeVisible()
    await userEvent.click(missing.getByRole('button', { name: 'Download page' }))
    await expect(seen.opened).toEqual(['https://tailscale.com/download'])
    seen.now = found('signed_out')
    window.dispatchEvent(new Event('focus'))
    await row(canvasElement, 'Sign Laptop in to Tailscale')
  },
}
export const MissingOnLinux: Story = {
  ...shows(found('missing'), { laptop: { os: 'Ubuntu 24.04' } }),
  name: 'Tailscale isn’t installed on a Linux computer',
  play: async ({ canvasElement }) => {
    await expect((await row(canvasElement, 'Install Tailscale on Laptop')).getByText('curl -fsSL https://tailscale.com/install.sh | sh')).toBeVisible()
  },
}

export const Stopped: Story = {
  ...shows(found('stopped')),
  name: 'Tailscale is off, and one press starts it',
  play: async ({ canvasElement }) => {
    await userEvent.click(await button(canvasElement, 'Start Tailscale on Laptop'))
    await row(canvasElement, 'Starting Tailscale on Laptop')
    await expect(seen.asked).toEqual(['laptop'])
    seen.now = { ...FINE, signIn: signIn('joined') }
    window.dispatchEvent(new Event('focus'))
    const done = await row(canvasElement, 'Laptop is connected to Tailscale')
    await expect(done.queryByRole('button')).toBeNull()
  },
}

export const Approve: Story = {
  ...shows(found('signed_out')),
  name: 'A signed-out computer joins after one approval',
  play: async ({ canvasElement }) => {
    const start = await row(canvasElement, 'Sign Laptop in to Tailscale')
    await expect(start.getByText('Tailscale’s free plan is for non-commercial use, so for work you need a paid one.')).toBeVisible()
    await expect(start.getByText('If you turned off Tailscale’s automatic updates there, they go back to your network’s default.')).toBeVisible()
    await expect((await laptop(canvasElement)).queryByRole('button', { name: JOIN })).toBeNull()
    start.getByRole('button', { name: 'Approve Laptop' }).focus()
    await userEvent.keyboard('{Enter}')
    await row(canvasElement, 'Getting the link for Laptop')
    await expect(start.getByRole('button', { name: 'Approve Laptop' })).toHaveAttribute('aria-disabled', 'true')
    seen.now = found('signed_out', { signIn: signIn('link') })
    window.dispatchEvent(new Event('focus'))
    await row(canvasElement, 'Approve Laptop on Tailscale’s page')
    const open = await button(canvasElement, 'Open Tailscale to approve Laptop')
    await waitFor(() => expect(open).not.toHaveAttribute('aria-disabled'))
    await expect(open).toHaveFocus()
    await expect(document.documentElement.outerHTML.includes(MADE_UP)).toBe(false)
    await userEvent.click(open)
    await expect(seen.opened).toEqual([MADE_UP])
    seen.now = { ...FINE, signIn: signIn('joined') }
    window.dispatchEvent(new Event('focus'))
    await row(canvasElement, 'Laptop is connected to Tailscale')
    await expect(await (await laptop(canvasElement)).findByRole('button', { name: JOIN })).toBeEnabled()
  },
}
export const FromTheTable: Story = {
  ...shows(found('signed_out'), { path: '/router/hub/desktop' }),
  name: 'Approving a signed-out computer on the table opens its sign-in',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: JOIN }))
    await row(canvasElement, 'Sign Laptop in to Tailscale')
    await expect(getRoute().query).toEqual({ open: 'computer:laptop' })
    await expect(seen.asked).toEqual([])
  },
}
export const ApproveThenElsewhere: Story = {
  ...shows(found('signed_out'), { path: '/router/hub/desktop', calls: { tailscale: async machine => {
    if (machine === 'laptop') await slow.wait
    return machine === 'laptop' ? seen.now : FINE
  } } }),
  name: 'An answer that comes late opens nothing once the person went on',
  play: async ({ canvasElement }) => {
    let answer = () => {}
    slow.wait = new Promise(resolve => { answer = resolve })
    await userEvent.click(await within(canvasElement).findByRole('button', { name: JOIN }))
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Open Desktop, the hub' }))
    answer()
    await expect(await within(canvasElement).findByText(/^Signed out(?: of Tailscale)?$/)).toBeVisible()
    await expect(getRoute().query).toEqual({ open: 'hub' })
  },
}
export const JoinedAndEnded: Story = {
  ...shows(found('ended'), { path: '/router/hub/desktop', hubs: [JOINED] }),
  name: 'A joined computer whose Tailscale sign-in has ended isn’t connected',
  play: async ({ canvasElement }) => {
    const list = within(await within(canvasElement).findByRole('list', { name: 'Your other computers' }))
    await expect(await list.findByText(/^(?:Tailscale sign-in|Sign-in) ended$/)).toBeVisible()
    await expect(list.queryByText('Connected')).toBeNull()
    await userEvent.click(list.getByRole('button', { name: 'Open Laptop' }))
    await expect(await button(canvasElement, 'Approve Laptop')).toBeEnabled()
    seen.now = FINE
    window.dispatchEvent(new Event('focus'))
    await expect(await list.findByText('Connected')).toBeVisible()
  },
}
export const JoinedAndEndedView: Story = { ...shows(found('ended'), { path: '/router/hub/desktop', hubs: [JOINED] }), name: 'The table with a joined computer that must sign in again' }
export const GettingTheLink: Story = { ...shows(found('signed_out', { signIn: signIn('asked') })), name: 'The computer is getting the link' }
export const OpenTailscale: Story = { ...shows(found('signed_out', { signIn: signIn('link') })), name: 'The link is there, and Tailscale opens with a press' }

export const Ended: Story = {
  ...shows(found('ended')),
  name: 'A Tailscale sign-in that has ended',
  play: async ({ canvasElement }) => {
    const ended = await row(canvasElement, 'Sign Laptop in to Tailscale again')
    await expect(ended.getByRole('button', { name: 'Approve Laptop' })).toBeEnabled()
  },
}

export const Administrator: Story = {
  ...shows(found('needs_approval')),
  name: 'A computer that waits for an administrator',
  play: async ({ canvasElement }) => {
    await userEvent.click(await button(canvasElement, 'Open Tailscale to let Laptop in'))
    await expect(seen.opened).toEqual(['https://login.tailscale.com/admin/machines'])
  },
}

export const Connected: Story = {
  ...shows(FINE),
  name: 'A connected computer has no button for Tailscale',
  play: async ({ canvasElement }) => {
    await expect(await (await laptop(canvasElement)).findByRole('button', { name: JOIN })).toBeEnabled()
    await expect(canvasElement.querySelector('[data-part^="tailscale:"]')).toBeNull()
  },
}

export const Unreadable: Story = {
  ...shows(found('unreadable'), { laptop: { os: 'Ubuntu 24.04' } }),
  name: 'Tailscale can’t be read',
  play: async ({ canvasElement }) => {
    const there = await row(canvasElement, 'Legan can’t read Tailscale on Laptop')
    await expect(there.queryByRole('button')).toBeNull()
  },
}

export const MacAsksFirst: Story = {
  ...shows(found('unreadable')),
  name: 'A Mac asks once before Tailscale runs there, and the page goes on by itself',
  play: async ({ canvasElement }) => {
    const there = await row(canvasElement, 'Open Tailscale on Laptop')
    await expect(there.getByText('Allow what macOS asks there. It asks this once, after Tailscale is installed.')).toBeVisible()
    await expect(there.queryByRole('button')).toBeNull()
    seen.now = found('signed_out')
    window.dispatchEvent(new Event('focus'))
    await button(canvasElement, 'Approve Laptop')
  },
}

export const Rights: Story = {
  ...shows(found('signed_out', { signIn: signIn('needs_rights') }), { laptop: { os: 'Ubuntu 24.04' } }),
  name: 'A Linux computer needs one command first',
  play: async ({ canvasElement }) => {
    await row(canvasElement, 'Run this once on Laptop')
    await expect(within(canvasElement).getByText('sudo tailscale set --operator=$USER')).toBeVisible()
    await expect(within(canvasElement).getByText('sudo tailscale set --operator=')).toBeVisible()
  },
}

export const OtherNetwork: Story = {
  ...shows({ ...FINE, network: 'other', signIn: signIn('joined') }),
  name: 'A computer joined another Tailscale network',
  play: async ({ canvasElement }) => {
    await row(canvasElement, 'Laptop joined another Tailscale network')
    await expect((await laptop(canvasElement)).queryByRole('button', { name: JOIN })).toBeNull()
  },
}

export const NotCompared: Story = {
  ...shows({ ...FINE, network: 'unknown', signIn: signIn('joined') }),
  name: 'A connected computer whose network Legan couldn’t compare',
  play: async ({ canvasElement }) => {
    const there = await row(canvasElement, 'Laptop is connected to Tailscale')
    await expect(there.getByText('Legan couldn’t compare its network with the one of Desktop. Both must use the same Tailscale account.')).toBeVisible()
    await expect(await (await laptop(canvasElement)).findByRole('button', { name: JOIN })).toBeEnabled()
  },
}

export const NotApproved: Story = {
  ...shows(found('signed_out', { signIn: signIn('failed', 'not_approved') })),
  name: 'Nobody approved in time',
  play: async ({ canvasElement }) => {
    await userEvent.click(await button(canvasElement, 'Try again: Approve Laptop'))
    await row(canvasElement, 'Getting the link for Laptop')
    await expect(within(canvasElement).queryByRole('alert')).toBeNull()
  },
}

export const OwnSettings: Story = { ...shows(found('signed_out', { signIn: signIn('failed', 'own_settings') })), name: 'Tailscale has settings that a sign-in could reset' }

const mailed = { n: 0, typed: [] as string[] }
const confirming = (stubs: Partial<Calls> = {}): Partial<Calls> => {
  return {
    confirm: async () => {
      mailed.n++
      return { confirmed: false, to: 'm…@example.com', sent: true, wait: 60 }
    },
    confirmCode: async code => {
      mailed.typed.push(code)
      if (code !== '246810') throw new ApiError({ code: 'auth_code_invalid', message: 'x', status: 400 })
      seen.now = { ...seen.now, recent: true }
    },
    ...stubs,
  }
}
const itsYou = async () => within(await screen.findByRole('dialog', { name: 'Confirm it’s you' }))

export const OldSignIn: Story = {
  ...shows(found('signed_out', { recent: false }), { calls: confirming() }),
  name: 'After an hour, a code by email comes first, and then the approval goes on',
  play: async ({ canvasElement }) => {
    Object.assign(mailed, { n: 0, typed: [] })
    await userEvent.click(await button(canvasElement, 'Approve Laptop'))
    const box = await itsYou()
    await expect(await box.findByText(/We sent a code to m…@example\.com\. It works for 10 minutes\./)).toBeVisible()
    const field = box.getByRole('textbox', { name: 'Code from the email' })
    await waitFor(() => expect(field).toHaveFocus())
    await expect(box.getByRole('button', { name: /^Resend code in/ })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.type(field, '111111')
    await expect(await box.findByRole('alert')).toHaveTextContent('The code is wrong or has expired. Check it, or resend the code.')
    await waitFor(() => expect(field).toHaveFocus())
    await expect(seen.asked).toEqual([])
    await userEvent.paste('246 810')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await row(canvasElement, 'Getting the link for Laptop')
    await expect([mailed.n, mailed.typed, seen.asked]).toEqual([1, ['111111', '246810'], ['laptop']])
  },
}

export const OldSignInWithALink: Story = {
  ...shows(found('signed_out', { recent: false, signIn: signIn('link') }), { calls: confirming() }),
  name: 'The hour ends while the link waits',
  play: async ({ canvasElement }) => {
    await userEvent.click(await button(canvasElement, 'Open Tailscale to approve Laptop'))
    const box = await itsYou()
    await userEvent.type(await box.findByRole('textbox', { name: 'Code from the email' }), '246810')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(seen.opened).toEqual([])
    const open = await button(canvasElement, 'Open Tailscale to approve Laptop')
    await waitFor(() => expect(open).not.toHaveAttribute('aria-disabled'))
    await userEvent.click(open)
    await expect(seen.opened).toEqual([MADE_UP])
  },
}

const confirmStory = (name: string, stubs: Partial<Calls>, says: string, typed?: string): Story => ({
  ...shows(found('signed_out', { recent: false }), { calls: confirming(stubs) }),
  name,
  play: async ({ canvasElement }) => {
    await userEvent.click(await button(canvasElement, 'Approve Laptop'))
    const box = await itsYou()
    if (typed) await userEvent.type(await box.findByRole('textbox', { name: 'Code from the email' }), typed)
    await expect(await box.findByText(says)).toBeVisible()
  },
})
const refuses = (code: string, status: number, message = 'x') => async () => { throw new ApiError({ code, message, status }) }
export const TooManyTries: Story = confirmStory('Too many wrong codes', { confirmCode: refuses('auth_too_many_tries', 400) }, 'Too many wrong codes. Resend the code to get a new one.', '111111')
export const MailFailed: Story = confirmStory('The email with the code couldn’t be sent', { confirm: refuses('mail_failed', 503) }, 'Legan couldn’t send the email. Try again in a minute.')
export const MailLimit: Story = confirmStory('Too many emails with a code', { confirm: refuses('auth_rate_limited', 429, 'Too many emails with a code. Try again in 41 minutes.') }, 'Too many emails with a code. Try again in 41 minutes.')
export const SecondTab: Story = confirmStory('Another tab already asked for the code', { confirm: async () => ({ confirmed: false, to: 'm…@example.com', sent: false, wait: 42 }) }, 'The last code you asked for in this browser still works. Use that one.')
export const ConfirmedInAnotherTab: Story = {
  ...shows(found('signed_out', { recent: false }), { calls: confirming({ confirm: async () => {
    seen.now = { ...seen.now, recent: true }
    return { confirmed: true }
  } }) }),
  name: 'Another tab already confirmed',
  play: async ({ canvasElement }) => {
    await userEvent.click(await button(canvasElement, 'Approve Laptop'))
    await row(canvasElement, 'Getting the link for Laptop')
    await expect(screen.queryByRole('dialog')).toBeNull()
  },
}

export const LinkLost: Story = {
  ...shows(found('signed_out', { signIn: signIn('link') }), { calls: { link: async () => { throw new ApiError({ code: 'network', message: '', status: 0 }) } } }),
  name: 'The link didn’t arrive',
  play: async ({ canvasElement }) => {
    await expect(await button(canvasElement, 'Try again: Open Tailscale to approve Laptop')).toBeEnabled()
    await expect(within(canvasElement).getByRole('alert')).toHaveTextContent('Legan can’t be reached right now.')
  },
}

export const Offline: Story = {
  ...shows(found('signed_out', { not: 'offline' }), { laptop: { status: 'offline' } }),
  name: 'A signed-out computer that is offline',
  play: async ({ canvasElement }) => { await expect(await button(canvasElement, 'Approve Laptop')).toHaveAttribute('aria-description', 'Laptop is offline.') },
}

export const TooOld: Story = {
  ...shows(found('signed_out', { not: 'too_old' })),
  name: 'A signed-out computer with an older Legan',
  play: async ({ canvasElement }) => {
    const old = await row(canvasElement, 'Sign Laptop in to Tailscale')
    await expect(old.queryByRole('button')).toBeNull()
  },
}

const FIRST: Shown = { path: '/router/hub/laptop', hubs: [], plan: planOf([], { machine: 'laptop', state: 'needs_approval' }), calls: { ...planServer().calls, open: async () => true } }
export const BeforeTheHub: Story = {
  ...shows(found('signed_out'), FIRST),
  name: 'A computer signs in to Tailscale before its hub is on',
  play: async ({ canvasElement }) => {
    await row(canvasElement, 'Sign Laptop in to Tailscale')
    seen.now = { ...FINE, signIn: signIn('joined') }
    window.dispatchEvent(new Event('focus'))
    const turning = await row(canvasElement, 'Turning on the hub')
    await expect(turning.getAllByRole('button').map(one => one.textContent)).toEqual(['Choose another computer'])
  },
}

export const BeforeTheHubView: Story = { ...shows(found('signed_out'), FIRST), name: 'The first sign-in, before the hub' }
export const BeforeTheHubDark: Story = { ...shows(found('signed_out', { signIn: signIn('link') }), FIRST), name: 'The first sign-in with its link, dark', globals: { theme: 'dark' } }
export const BeforeTheHubMissing: Story = { ...shows(found('missing'), FIRST), name: 'The first sign-in without Tailscale' }
export const BeforeTheHubOnAPhone: Story = {
  ...inFrame('pages-router-tailscale--before-the-hub-missing', 320, 'The first sign-in without Tailscale on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-router-tailscale--before-the-hub-missing', ready => /Download page/.test(ready.querySelector('.hubt')?.textContent ?? ''))
    await waitFor(() => expect(cut(doc)).toEqual([]))
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(320)
  },
}

const own = { now: found('ended') }
export const TheHubsOwn: Story = {
  ...shows(FINE, { path: '/router/hub/desktop', calls: { tailscale: async machine => machine === 'desktop' ? found('ended') : FINE } }),
  name: 'The hub’s own sign-in has ended, and the page leads to it',
  play: async ({ canvasElement }) => {
    const alert = within(await within(canvasElement).findByRole('alert'))
    await expect(alert.getByText('Sign Desktop in to Tailscale again. Its Tailscale sign-in has ended, so your other computers can’t reach it.')).toBeVisible()
    const see = alert.getByRole('button', { name: 'See what to do' })
    await userEvent.click(see)
    const hub = within(await within(canvasElement).findByRole('complementary', { name: 'Desktop' }))
    await expect(hub.getByText('Sign Desktop in to Tailscale again')).toBeVisible()
    const approve = hub.getByRole('button', { name: 'Approve Desktop' })
    await waitFor(() => expect(approve).toHaveFocus())
    await userEvent.click(see)
    await waitFor(() => expect(approve).toHaveFocus())
    await expect(getRoute().query).toEqual({ open: 'hub' })
    await expect(seen.asked).toEqual([])
  },
}
export const TheHubFailedForIt: Story = {
  ...shows(FINE, { path: '/router/hub/desktop', hubs: [{ ...HUB, on: false }], calls: {
    tailscale: async machine => machine === 'desktop' ? own.now : FINE,
    asking: async () => ({ not: null, requests: [{ id: 'r1', machineId: 'desktop', action: 'hub_on', state: 'failed', reason: 'no_tailscale', askedAt: STORY_NOW }] }),
  } }),
  name: 'The hub didn’t turn on for want of Tailscale: first the sign-in, then Try again',
  play: async ({ canvasElement }) => {
    own.now = found('ended')
    window.dispatchEvent(new Event('focus'))
    const top = within(await waitFor(() => canvasElement.querySelector<HTMLElement>('.hubt-top') ?? Promise.reject(new Error('no hub yet'))))
    await expect(await top.findByRole('button', { name: 'See what to do' })).toBeVisible()
    await expect(top.queryByRole('button', { name: 'Try again' })).toBeNull()
    own.now = FINE
    window.dispatchEvent(new Event('focus'))
    await expect(await top.findByRole('button', { name: 'Try again' })).toBeEnabled()
    await expect(top.getByText('The hub didn’t turn on, because Tailscale wasn’t ready on Desktop. It’s ready now.')).toBeVisible()
    await expect(top.queryByRole('button', { name: 'See what to do' })).toBeNull()
  },
}

const UNBROKEN = 'WORKSTATION_WAREHOUSE_NORTH_EAST_BUILDING_SEVEN_RACK_12'
export const WorstName: Story = { ...shows(found('signed_out', { signIn: signIn('failed', 'own_settings') }), { laptop: { name: UNBROKEN } }), name: 'Worst case, an unbroken name' }
export const WorstNameOnAPhone: Story = {
  ...inFrame('pages-router-tailscale--worst-name', 320, 'Worst case, an unbroken name on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-router-tailscale--worst-name', ready => /settings of its own/.test(ready.querySelector('.side-pane')?.textContent ?? ''))
    await waitFor(() => expect(cut(doc)).toEqual([]))
    const body = doc.querySelector('.side-pane-body')!
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
  },
}
