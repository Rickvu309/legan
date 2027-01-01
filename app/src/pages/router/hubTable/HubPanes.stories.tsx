import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { HubUsageWeek } from '../../../../../shared/index.ts'
import { atClock } from '../../../design-system/testing/clock.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { getRoute } from '../../../lib/router.ts'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { hubCalls } from '../hubCalls.ts'
import { AWAY, CHATGPT, CLAUDE, dayOf, DEEPSEEK, DESKTOP, GONE, LAPTOP, LONG, MINI, NOW, STUDIO, WEEK, at, heading, held, hubOf, left, words, type Shows } from './testing/hubDay.ts'

const meta = { title: 'Pages/Router', id: 'pages-router-hub-panes', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const shows = (given?: Shows) => {
  const [path, day] = dayOf(given)
  return page(path, { ...day, now: atClock(NOW) })
}
const HUB = '/router/hub/desktop'
const opened = (open: string, given: Shows = {}) => shows({ ...given, path: `${HUB}?open=${encodeURIComponent(open)}` })
const pane = async (canvasElement: HTMLElement, name: string) => {
  const found = await within(canvasElement).findByRole('complementary', { name })
  return { found, ...within(found) }
}
const facts = (section: HTMLElement) => [...section.querySelectorAll('dl > div')].map(row => [...row.children].map(words))
const factsOf = async (within: Awaited<ReturnType<typeof pane>>, name: string) => facts(await within.findByRole('region', { name }))

const JOINED = 'join_01M9N1ZMG0ABCDEFGHJKMNPQRS'
const COUNTED: HubUsageWeek = {
  ...WEEK, callers: [{ id: 'join-laptop', machine: 'laptop', name: 'Laptop' }, { id: 'join-studio', machine: 'studio', name: 'Studio' }], accounts: [{ id: 'deepseek', name: 'DeepSeek' }],
  rows: [{ ...WEEK.rows[0]!, caller: 'join-laptop' }, { ...WEEK.rows[0]!, caller: 'join-studio', fresh: 100_000, cached: 200_000, written: 0, output: 10_000, requests: 112, notCounted: 2 }],
}
const usage = async () => COUNTED

export const Computer: Story = {
  ...opened('computer:laptop', { hubs: [hubOf('desktop', ['studio', 'mini'], { callers: [{ ...hubOf('desktop', ['laptop']).callers[0]!, join: JOINED }, ...hubOf('desktop', ['studio', 'mini']).callers] })], calls: { usage: async () => ({ ...COUNTED, callers: [{ id: JOINED, machine: 'laptop', name: 'Laptop' }, COUNTED.callers[1]!], rows: [{ ...COUNTED.rows[0]!, caller: JOINED }, COUNTED.rows[1]!] }) } }),
  name: 'A computer that uses the hub',
  play: async ({ canvasElement }) => {
    const laptop = await pane(canvasElement, 'Laptop')
    await expect(laptop.getByText('Uses DeepSeek')).toBeVisible()
    await expect(await factsOf(laptop, 'Access')).toEqual([['Approved', 'Dec 12']])
    await waitFor(async () => expect(await factsOf(laptop, 'This week')).toEqual([['Requests', '455'], ['Tokens', '1,240,000'], ['DeepSeek', '100%']]))
    await userEvent.click(laptop.getByRole('button', { name: 'Stop using the hub: Laptop' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Stop Laptop from using this hub?' })).toBeVisible())
  },
}
export const ComputerView: Story = { ...opened('computer:laptop', { calls: { usage } }), name: 'A computer’s details' }
export const ComputerDark: Story = { ...opened('computer:laptop', { calls: { usage } }), globals: { theme: 'dark' } }

const sent: string[] = []
export const Asks: Story = {
  ...opened('computer:studio', { hubs: [hubOf('desktop', ['laptop'])], calls: { use: async (machine, hub) => { sent.push(`${machine} ${hub}`); return 'join-studio' } } }),
  name: 'A computer that isn’t let in yet says what the approval does, and the focus stays with what comes next',
  play: async ({ canvasElement }) => {
    sent.length = 0
    const studio = await pane(canvasElement, 'Studio')
    await expect(studio.getByText('Doesn’t use this hub')).toBeVisible()
    await expect(studio.queryByRole('region', { name: 'This week' })).toBeNull()
    studio.getByRole('button', { name: 'Approve: Studio' }).focus()
    await userEvent.keyboard('{Enter}')
    await expect(await studio.findByText('Joining…', { selector: 'b *' })).toBeVisible()
    await waitFor(() => expect(studio.getByRole('button', { name: 'Cancel: Studio' })).toHaveFocus())
    await expect(sent).toEqual(['studio desktop'])
    update(({ hubs }) => ({ hubs: hubs!.map(hub => ({ ...hub, callers: [...hub.callers, hubOf('desktop', ['studio']).callers[0]!] })) }))
    await waitFor(() => expect(studio.getByRole('button', { name: 'Stop using the hub: Studio' })).toHaveFocus())
  },
}

const turnedAway = hubOf('desktop', [], { callers: [{ ...hubOf('desktop', ['laptop']).callers[0]!, state: 'refused', refusal: { by: 'hub', reason: 'other_user' } }] })
export const Refused: Story = {
  ...opened('computer:laptop', { hubs: [turnedAway] }),
  name: 'A computer that was refused says why and what to do',
  play: async ({ canvasElement }) => {
    const laptop = await pane(canvasElement, 'Laptop')
    await expect(laptop.getByText('Other Tailscale network')).toBeVisible()
    await expect(laptop.getByText('Laptop and Desktop use different Tailscale accounts. Sign in to both with the same one, then try again.')).toBeVisible()
    await expect(laptop.getByRole('button', { name: 'Try again: Laptop' })).toBeEnabled()
  },
}
export const HubRefused: Story = {
  ...opened('hub', { hubs: [hubOf('desktop', [], { callers: [{ ...hubOf('desktop', ['desktop']).callers[0]!, state: 'refused', refusal: { by: 'hub', reason: 'tailscale_off' } }] })], calls: { use: async () => { throw new Error('away') } } }),
  name: 'A hub that may not use itself says why and can try again',
  play: async ({ canvasElement }) => {
    const hub = await pane(canvasElement, 'Desktop')
    await expect(hub.getByText('Tailscale is off on Desktop. Turn it on and try again.')).toBeVisible()
    await userEvent.click(hub.getByRole('button', { name: 'Try again: Desktop' }))
    await expect(await hub.findByText('Legan couldn’t connect Desktop to this hub. Try again.')).toBeVisible()
    await expect(hub.getByRole('button', { name: 'Try again: Desktop' })).toBeEnabled()
  },
}
export const RefusedDark: Story = { ...opened('computer:laptop', { hubs: [turnedAway] }), globals: { theme: 'dark' } }

export const NoStop: Story = {
  ...opened('computer:laptop', { calls: { stop: async () => { throw new Error('away') } } }),
  name: 'A stop that didn’t work leaves the computer where it is',
  play: async ({ canvasElement }) => {
    const laptop = await pane(canvasElement, 'Laptop')
    await userEvent.click(laptop.getByRole('button', { name: 'Stop using the hub: Laptop' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Stop Laptop from using this hub?' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Stop using' }))
    await expect(await dialog.findByText(/so Laptop still uses the hub/)).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    await expect(laptop.getByText('Uses DeepSeek')).toBeVisible()
  },
}

export const SignIn: Story = {
  ...opened('account:claude', { accounts: [{ ...CLAUDE, alsoOn: ['Laptop'] }, CHATGPT, DEEPSEEK] }),
  name: 'A subscription, with its limits and who can use it',
  play: async ({ canvasElement }) => {
    const claude = await pane(canvasElement, 'Claude')
    await expect(claude.getByText('Max subscription')).toBeVisible()
    const limits = await claude.findByRole('region', { name: 'Limits' })
    await expect([...limits.querySelectorAll('.hubt-limit b')].map(words)).toEqual(['62% left', '71% left'])
    await expect(await factsOf(claude, 'Access')).toEqual([['Signed in as', 'm•••@k•••.com'], ['Who can use it', 'Only you'], ['Also signed in on', 'Laptop']])
    await expect(claude.queryByRole('region', { name: 'This week' })).toBeNull()
    await userEvent.click(claude.getByRole('button', { name: 'Remove from the hub: Claude Max' }))
    await waitFor(() => expect(screen.getByText(/Claude Code stays signed in on Desktop until you sign out there\./)).toBeVisible())
  },
}
export const SignInView: Story = { ...opened('account:claude'), name: 'A subscription’s details' }
export const SignInDark: Story = { ...opened('account:claude'), globals: { theme: 'dark' } }

const OPUS_USED = { ...CLAUDE, windows: [...CLAUDE.windows, { ...left('seven_day_opus', 0, at(21, 9)), someModels: true as const }] }
export const OneModelUsedUp: Story = {
  ...opened('account:claude', { accounts: [OPUS_USED, CHATGPT, DEEPSEEK] }),
  name: 'A subscription with only its Opus limit used up keeps the number of the whole plan',
  play: async ({ canvasElement }) => {
    const claude = await pane(canvasElement, 'Claude')
    const limits = await claude.findByRole('region', { name: 'Limits' })
    await expect([...limits.querySelectorAll('.hubt-limit b')].map(words)).toEqual(['62% left', '71% left', '0% left'])
    await expect(within(limits).getByText('Weekly Opus window')).toBeVisible()
    await expect(claude.getByText(/^62% left at /)).toBeVisible()
  },
}

export const OneModelUsedUpUnmarked: Story = { ...opened('account:claude', { accounts: [{ ...CLAUDE, windows: [...CLAUDE.windows, left('seven_day_opus', 0, at(21, 9))] }, CHATGPT, DEEPSEEK] }), name: 'The same account without the mark, as main shows it' }

const DOCUMENTS = { agent: 'claude', source: CLAUDE.source, model: null, machine: 'desktop' } as const
const CHATS = { agent: 'claude', source: CLAUDE.source, model: null, machine: 'laptop' } as const
export const ChooseWork: Story = {
  ...opened('account:claude', { accounts: [{ ...CLAUDE, alsoOn: ['Laptop'] }, CHATGPT, DEEPSEEK], routes: { document: DOCUMENTS, chat: CHATS } }),
  name: 'A subscription says what uses it here, and that can be changed',
  play: async ({ canvasElement }) => {
    const claude = await pane(canvasElement, 'Claude')
    await expect(claude.getByText('Set to use this account on Desktop: Documents and decks.')).toBeVisible()
    await expect(claude.queryByRole('button', { name: 'Not now: Claude' })).toBeNull()
    await userEvent.click(claude.getByRole('button', { name: 'Choose work: Claude Max' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Choose work for Claude' }))
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Documents and decks' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(getState().computer.routes).toEqual({ chat: CHATS }))
    await expect(await claude.findByText('No kind of work is set to use this account on Desktop.')).toBeVisible()
  },
}
export const ChooseWorkView: Story = { ...opened('account:claude', { routes: { document: DOCUMENTS } }), name: 'A subscription that work uses' }

const REACHED = { ...CLAUDE, state: 'limit' as const, windows: [left('five_hour', 0, at(18, 16)), left('seven_day', 71, at(21, 9))] }
export const AtLimit: Story = {
  ...opened('account:claude', { accounts: [REACHED, CHATGPT, DEEPSEEK] }),
  name: 'A subscription at its limit',
  play: async ({ canvasElement }) => {
    const claude = await pane(canvasElement, 'Claude')
    await expect(claude.getByText('Rests until 4:00 PM')).toBeVisible()
    await expect(await claude.findByText('0% left')).toBeVisible()
  },
}

export const Ended: Story = {
  ...opened('account:claude', { accounts: [{ ...CLAUDE, state: 'ended' }, CHATGPT, DEEPSEEK] }),
  name: 'A subscription whose sign-in has ended is signed in again from its details',
  play: async ({ canvasElement }) => {
    const claude = await pane(canvasElement, 'Claude')
    await expect(claude.getByText('Sign-in has ended')).toBeVisible()
    await userEvent.click(claude.getByRole('button', { name: 'Sign in again: Claude Max' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Add an AI account' })).toBeVisible())
  },
}

export const Key: Story = {
  ...opened('account:deepseek', { calls: { usage } }),
  name: 'An API key, with who used it this week and how to turn it off',
  play: async ({ canvasElement }) => {
    const key = await pane(canvasElement, 'DeepSeek')
    await expect(await factsOf(key, 'Access')).toEqual([['Works with', 'Claude Code'], ['Who can use it', 'Your computers']])
    await expect(key.getByText('The key stays on Desktop, and Legan never gets it.')).toBeVisible()
    await waitFor(async () => expect(await factsOf(key, 'This week')).toEqual([['Requests', '567'], ['Tokens', '1,550,000'], ['Laptop', '80%'], ['Studio', '20%']]))
    await expect(key.getByText('2 requests not counted.')).toBeVisible()
    await expect(key.getByText('~/.legan/bin/legan hub switch')).toBeVisible()
  },
}
export const KeyView: Story = { ...opened('account:deepseek', { calls: { usage } }), name: 'An API key’s details' }

const TEAM_KEY = held('agac_1', 'Team key', { kind: 'key', who: null, plan: null, renews: 'key' })
const PROGRAM: Shows = { accounts: [TEAM_KEY], hubs: [hubOf('desktop', ['laptop'], { accounts: [] })], runs: [] }
export const ProgramKey: Story = {
  ...opened('account:agac_1', PROGRAM),
  name: 'A program that is signed in with its own key is an account on the hub',
  play: async ({ canvasElement }) => {
    const key = await pane(canvasElement, 'Team key')
    await expect(key.getByText('API key')).toBeVisible()
    await expect(await factsOf(key, 'Access')).toEqual([['Who can use it', 'Only you']])
    await expect(key.queryByRole('region', { name: 'Limits' })).toBeNull()
    await expect(within(canvasElement).queryByRole('heading', { name: /Finish setting up/ })).toBeNull()
    await expect(key.getByRole('button', { name: 'Choose work for Team key' })).toBeEnabled()
    await userEvent.click(key.getByRole('button', { name: 'Remove from the hub: Team key' }))
    await waitFor(() => expect(screen.getByText(/Claude Code stays signed in on Desktop until you sign out there\./)).toBeVisible())
  },
}
export const ProgramKeyView: Story = { ...opened('account:agac_1', PROGRAM), name: 'A program’s own key' }

export const TheHub: Story = {
  ...opened('hub', { calls: { usage } }),
  name: 'The hub says first who can read what goes through it',
  play: async ({ canvasElement }) => {
    const hub = await pane(canvasElement, 'Desktop')
    await expect((await hub.findAllByRole('region')).map(one => one.querySelector('h2, h3')!.textContent)).toEqual(['What goes through this computer', 'Hub', 'What goes where', 'This week', 'Teammates'])
    await waitFor(async () => expect((await factsOf(hub, 'Hub')).map(([name]) => name)).toEqual(['Started', 'Address']))
    await userEvent.click(await hub.findByRole('button', { name: 'All counts' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'All counts on Desktop' }))
    await expect(await dialog.findByRole('table', { name: /^Tokens by day/ })).toBeVisible()
    await expect(getRoute().query).toEqual({ open: 'hub', show: 'counts' })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(getRoute().query).toEqual({ open: 'hub' }))
    await expect(hub.found).toBeVisible()
  },
}
const MESSAGES = { messages: async () => ({ on: true, byMail: true }) }
const saved: boolean[] = []
export const Messages: Story = {
  ...opened('hub', { calls: { usage, ...MESSAGES, setMessages: async on => {
    saved.push(on)
    if (saved.length === 1) throw new ApiError({ code: 'network', message: '', status: 0 })
    return { on, byMail: true }
  } } }),
  name: 'The switch for messages about the hub is in its details',
  play: async ({ canvasElement }) => {
    saved.length = 0
    const section = within(await (await pane(canvasElement, 'Desktop')).findByRole('region', { name: 'Messages' }))
    const control = section.getByRole('switch', { name: 'Message me when my hub goes off' })
    await expect(control).toBeChecked()
    await userEvent.click(control)
    await expect(await section.findByRole('alert')).toHaveTextContent('Legan can’t be reached right now. Check your connection, then try again.')
    await expect(control).toBeChecked()
    await userEvent.click(control)
    await waitFor(() => expect(control).not.toBeChecked())
    await expect(section.queryByRole('alert')).toBeNull()
    await expect(saved).toEqual([false, false])
  },
}
export const MessagesView: Story = { ...opened('hub', { calls: { usage, ...MESSAGES } }), name: 'The hub’s details with the switch for messages' }
export const TheHubView: Story = { ...opened('hub', { calls: { usage } }), name: 'The hub’s details' }
export const TheHubFocused: Story = {
  ...opened('hub', { calls: { usage } }),
  name: 'The hub that is open and has the keyboard focus shows both',
  play: async ({ canvasElement }) => {
    await pane(canvasElement, 'Desktop')
    const hub = within(canvasElement).getByRole('button', { name: 'Open Desktop, the hub' })
    await userEvent.keyboard('{Tab}')
    hub.focus()
    await expect(hub).toHaveFocus()
    await expect(hub).toHaveAttribute('aria-expanded', 'true')
    await waitFor(() => expect(getComputedStyle(hub).outlineOffset).toBe('3px'))
  },
}
export const TheHubDark: Story = { ...opened('hub', { calls: { usage } }), globals: { theme: 'dark' } }

const SILENT: Shows = { computers: [{ ...DESKTOP, ...AWAY }, LAPTOP, STUDIO, MINI], runs: [], calls: { usage, onTimes: async () => GONE } }
export const WhileAway: Story = {
  ...opened('computer:laptop', SILENT),
  name: 'While the hub is away, its details have the last counts and say of when',
  play: async ({ canvasElement }) => {
    const laptop = await pane(canvasElement, 'Laptop')
    await expect(laptop.getByText('Laptop can’t use your AI accounts until the hub on Desktop is back.')).toBeVisible()
    await expect(await laptop.findByText('These are the counts up to 2:10 AM, when Legan last heard from the hub.')).toBeVisible()
  },
}
export const PlanWhileAway: Story = {
  ...opened('hub', { ...SILENT, accounts: [{ ...CLAUDE, state: 'unknown' }], hubs: [hubOf('desktop', ['laptop'], { accounts: [] })] }),
  name: 'An offline hub with only a subscription doesn’t ask for another account',
  play: async ({ canvasElement }) => {
    const hub = await pane(canvasElement, 'Desktop')
    await expect(await within(canvasElement).findByRole('button', { name: 'Open Claude' })).toBeVisible()
    await expect(hub.queryByText(/^No account for/)).toBeNull()
  },
}
const uncounted = async () => ({ ...WEEK, rows: [{ ...WEEK.rows[0]!, fresh: 0, cached: 0, written: 0, output: 0, requests: 3, notCounted: 3 }] })
export const NotCounted: Story = {
  ...opened('account:deepseek', { calls: { usage: uncounted } }),
  name: 'Requests without counted tokens are short on the table and whole in the details',
  play: async ({ canvasElement }) => {
    const key = await pane(canvasElement, 'DeepSeek')
    await expect(await key.findByText('3 requests this week, tokens not counted')).toBeVisible()
    await expect(within(canvasElement).getByText('3 requests this week')).toBeVisible()
  },
}
export const TurnedOffAsks: Story = {
  ...opened('computer:studio', { hubs: [hubOf('desktop', ['laptop'], { on: false })], runs: [] }),
  name: 'With the hub off, the approval says why it can’t be given now',
  play: async ({ canvasElement }) => {
    const approve = (await pane(canvasElement, 'Studio')).getByRole('button', { name: 'Approve: Studio' })
    await expect(approve).toHaveAttribute('aria-disabled', 'true')
    await expect(approve).toHaveAttribute('aria-description', 'Turn the hub on first.')
  },
}

export const GoesAway: Story = {
  ...opened('computer:laptop'),
  name: 'The details of a computer that is removed close, and the table gets the focus',
  play: async ({ canvasElement }) => {
    const { found } = await pane(canvasElement, 'Laptop')
    within(found).getByRole('button', { name: 'Close' }).focus()
    update(({ computers, hubs }) => ({ computers: computers!.filter(({ id }) => id !== 'laptop'), hubs: hubs!.map(hub => ({ ...hub, callers: hub.callers.filter(({ machine }) => machine !== 'laptop') })) }))
    await waitFor(() => expect(within(canvasElement).queryByRole('complementary', { name: 'Laptop' })).toBeNull())
    await expect(getRoute().raw).toBe(HUB)
    await waitFor(() => expect(within(canvasElement).getByRole('group', { name: 'The hub on Desktop and what uses it' })).toHaveFocus())
    await expect(getState().computers).toHaveLength(3)
  },
}
export const NotThere: Story = {
  ...opened('account:nobody'),
  name: 'An address of an account that isn’t on the hub opens the hub',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    await waitFor(() => expect(getRoute().raw).toBe(HUB))
    await waitFor(() => expect(canvasElement.querySelector('.side-pane')).toBeNull())
  },
}

export const ByKeyboard: Story = {
  ...shows(),
  name: 'With the keyboard: open, close with Escape, and back where you were',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    const open = within(canvasElement).getByRole('button', { name: 'Open DeepSeek' })
    open.focus()
    await userEvent.keyboard('{Enter}')
    const { found } = await pane(canvasElement, 'DeepSeek')
    await waitFor(() => expect(found).toHaveFocus())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(open).toHaveFocus())
    await expect(getRoute().raw).toBe(HUB)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(getRoute().path).toBe('/router'))
  },
}

let tries = 0
export const HeldFails: Story = {
  ...opened('hub', { calls: { accounts: async () => { if (tries++) return { accounts: [CLAUDE], shares: false }; throw new Error('away') } } }),
  name: 'Accounts that couldn’t be loaded can be asked for again',
  play: async ({ canvasElement }) => {
    const hub = await pane(canvasElement, 'Desktop')
    await expect(await hub.findByText('Couldn’t load the signed-in accounts')).toBeVisible()
    hub.getByRole('button', { name: 'Try again' }).focus()
    await userEvent.keyboard('{Enter}')
    await expect(await within(canvasElement).findByRole('button', { name: 'Open Claude' })).toBeVisible()
    await waitFor(() => expect(document.activeElement).toHaveTextContent(/account/))
    tries = 0
    await expect(typeof hubCalls.accounts).toBe('function')
  },
}

const [HOLDER, LONG_LAPTOP, LONG_STUDIO] = LONG as [typeof DESKTOP, typeof DESKTOP, typeof DESKTOP]
const LONG_KEY = 'The key for the winter catalogue, only until the end of the season'
export const LongNames: Story = {
  ...opened('account:deepseek', { computers: [HOLDER, LONG_LAPTOP, LONG_STUDIO], hubs: [hubOf('desktop', ['laptop', 'studio'], { accounts: [{ id: 'deepseek', label: LONG_KEY, kind: 'key', form: 'anthropic', on: true }] })], accounts: [DEEPSEEK], runs: [], calls: { usage: async () => ({ ...COUNTED, callers: COUNTED.callers.map((one, i) => ({ ...one, name: LONG[i + 1]!.name })) }) } }),
  name: 'Details with the longest names',
  play: async ({ canvasElement }) => {
    const { found } = await pane(canvasElement, LONG_KEY)
    await waitFor(() => expect(facts(found)).toHaveLength(6))
    const body = found.querySelector('.side-pane-body')!
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
  },
}

const phone = (id: string, title: string, ready: RegExp): Story => ({
  ...inFrame(`pages-router-hub-panes--${id}`, 320, title),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, `pages-router-hub-panes--${id}`, found => ready.test(found.querySelector('.side-pane')?.textContent ?? ''))
    const body = doc.querySelector('.side-pane-body')!
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(320)
  },
})
export const ComputerOnAPhone: Story = phone('computer-view', 'A computer’s details on a phone', /This week/)
export const SignInOnAPhone: Story = phone('sign-in-view', 'A subscription’s details on a phone', /Limits/)
export const TheHubOnAPhone: Story = phone('the-hub-view', 'The hub’s details on a phone', /Teammates/)
export const MessagesOnAPhone: Story = phone('messages-view', 'The switch for messages on a phone', /Message me when my hub goes off/)
export const LongNamesOnAPhone: Story = phone('long-names', 'Details with the longest names on a phone', /This week/)
