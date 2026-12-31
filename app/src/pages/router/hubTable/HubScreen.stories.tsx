import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { atClock } from '../../../design-system/testing/clock.ts'
import { getRoute } from '../../../lib/router.ts'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { hubCalls } from '../hubCalls.ts'
import { AWAY, CHATGPT, CLAUDE, DEEPSEEK, DESKTOP, FINE, GONE, HOURS, LAPTOP, LONG, MINI, NOW, RUNS, STUDIO, TEN, THREE, THROUGH, TIMES, WAITING, WEEK, ago, at, dayOf, heading, held, hour, hubOf, jobs, left, linesWhole, list, part, run, type Shows, words } from './testing/hubDay.ts'

const meta = { title: 'Pages/Router', id: 'pages-router-hub-screen', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const shows = (given?: Shows) => {
  const [path, day] = dayOf(given)
  return page(path, { ...day, now: atClock(NOW) })
}

export const On: Story = {
  ...shows(),
  name: 'A hub at work: every number is the one that was measured',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    const c = within(canvasElement)
    await expect(await c.findByText('14 days without a break')).toBeVisible()
    await waitFor(() => expect(list(canvasElement, 'Your other computers')).toEqual(['LaptopUses DeepSeek', 'StudioConnected', 'MiniOffline']))
    await waitFor(() => expect(list(canvasElement, 'AI accounts on the hub')).toEqual(['ClaudeMax subscription62% left at 1:20 PM', 'ChatGPTPro subscription81% left at 1:20 PM', 'DeepSeekAPI key1.2M tokens this week', 'Add an AI accountA subscription, an API key or a model on Desktop.']))
    await expect(jobs(canvasElement, 'Going through the hub')).toEqual(['Pricing page, second draftDesktop, document1 min', 'Q3 board deckLaptop, document4 min', 'Login redirect loses the return addressDesktop, build11 min', 'Summary of the Friday callStudio, done1:02 PM'])
    const day = part(canvasElement, 'Work today')
    await expect(day.getByText('2.5M')).toBeVisible()
    await expect(day.getByText('tokens, 750 requests')).toBeVisible()
    await expect(day.getByText('19% more than yesterday by 1:00 PM')).toBeVisible()
    await expect(day.getByText('3 requests not counted.')).toBeVisible()
    await expect(day.getByRole('img', { name: /^12:00 AM, 60,000 tokens in 18 requests\..*1:00 PM, 120,000 tokens in 64 requests$/ })).toBeVisible()
    const stays = part(canvasElement, 'Stays on 24/7')
    await expect(stays.getByText('On all week')).toBeVisible()
    await expect(stays.getByText('3 of 4 ready')).toBeVisible()
    await expect(stays.getByText('Ends on Jun 10, 2027')).toBeVisible()
  },
}
export const OnView: Story = { ...shows(), name: 'A hub at work', play: () => linesWhole(document) }
export const OnDark: Story = { ...shows(), globals: { theme: 'dark' } }
export const OnPhone: Story = inFrame('pages-router-hub-screen--on-view', 390, 'A hub at work, on a phone')
export const OnPhoneDark: Story = inFrame('pages-router-hub-screen--on-dark', 390, 'A hub at work, on a phone in the dark')
export const OnNarrow: Story = inFrame('pages-router-hub-screen--on-view', 860, 'A hub at work, in a narrow window')
export const OnTwentyFour: Story = {
  ...shows(),
  name: 'The times follow the 24-hour setting',
  play: async ({ canvasElement }) => {
    const before = getState().settings
    update(s => ({ settings: { ...s.settings, preferences: { ...s.settings.preferences, timeFormat: '24-hour' } } }))
    await expect(await within(canvasElement).findByText('62% left at 13:20')).toBeVisible()
    await expect(within(canvasElement).getByText('19% more than yesterday by 13:00')).toBeVisible()
    update({ settings: before })
  },
}
export const Lights: Story = {
  ...shows(),
  name: 'Pointing at a computer or a job lights only its way',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await heading(canvasElement, 'Desktop')
    const dimmed = () => [...canvasElement.querySelectorAll('.hubt-stage [data-dim] b')].map(name => name.firstChild!.textContent)
    await waitFor(() => expect(canvasElement.querySelectorAll('.hubt-wire[data-used]')).toHaveLength(4))
    await userEvent.hover(c.getByRole('button', { name: 'Open Laptop' }))
    await waitFor(() => expect(dimmed()).toEqual(['Studio', 'Mini', 'Claude', 'ChatGPT']))
    await expect(canvasElement.querySelectorAll('.hubt-wire[data-used]')).toHaveLength(2)
    await userEvent.hover(c.getByRole('button', { name: 'Open Studio' }))
    await waitFor(() => expect(dimmed()).toEqual([]))
    await userEvent.hover(c.getByRole('link', { name: /Login redirect/ }))
    await waitFor(() => expect(dimmed()).toEqual(['Laptop', 'Studio', 'Mini', 'Claude', 'DeepSeek']))
  },
}
export const Leads: Story = {
  ...shows(),
  name: 'Everything on the table opens its details, and the keyboard reaches it',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await heading(canvasElement, 'Desktop')
    const laptop = c.getByRole('button', { name: 'Open Laptop' })
    laptop.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(getRoute().raw).toBe('/router/hub/desktop?open=computer%3Alaptop'))
    await expect(await c.findByRole('complementary', { name: 'Laptop' })).toBeVisible()
    await expect(laptop).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(c.getByRole('button', { name: 'Open ChatGPT' }))
    await expect(await c.findByRole('complementary', { name: 'ChatGPT' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(c.queryByRole('complementary', { name: 'ChatGPT' })).toBeNull())
    await expect(getRoute().raw).toBe('/router/hub/desktop')
    await userEvent.click(c.getByRole('button', { name: 'More for the hub' }))
    await expect((await screen.findAllByRole('menuitem')).map(words)).toEqual(['Invite a teammate', 'Teammates', 'All counts', 'About this hub', 'Use another computer', 'Restart the hub', 'Turn off the hub'])
    await userEvent.click(screen.getByRole('menuitem', { name: 'Teammates' }))
    await waitFor(() => expect(getRoute().query).toEqual({ open: 'hub', part: 'teammates' }))
    await waitFor(() => expect(c.getByRole('region', { name: 'Teammates' })).toHaveFocus())
  },
}
export const AddsAccount: Story = {
  ...shows(),
  name: 'Adding an AI account opens its dialog',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Add AI account' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Add an AI account' })).toBeVisible())
  },
}
export const Quiet: Story = {
  ...shows({ runs: [], calls: { hours: async () => ({ today: [], yesterday: [], notCounted: 0, known: true }), staysOn: async () => FINE, usage: async () => ({ ...WEEK, rows: [] }) } }),
  name: 'A hub on a day without work',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('No job uses the hub now.')).toBeVisible()
    await expect(await within(canvasElement).findByText('Not used this week')).toBeVisible()
    await expect(await within(canvasElement).findByText('Doesn’t end')).toBeVisible()
    await expect(canvasElement.querySelectorAll('.hubt-pulse')).toHaveLength(0)
  },
}
export const NotKnown: Story = {
  ...shows({ calls: { onTimes: async () => { throw new Error('away') }, hours: async () => { throw new Error('away') }, staysOn: async () => null, usage: async () => null } }),
  name: 'What nobody knows yet is left out',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Legan couldn’t load the counts.')).toBeVisible()
    await expect(c.queryByText(/without a break|On all week|Tailscale sign-in/)).toBeNull()
    Object.assign(hubCalls, { hours: async () => HOURS })
    await userEvent.click(c.getByRole('button', { name: 'Try again' }))
    await expect(await c.findByText('2.5M')).toBeVisible()
  },
}
const FULL = { ...CLAUDE, state: 'limit' as const, windows: [left('five_hour', 0, at(18, 16)), left('seven_day', 71, at(21, 9))] }
export const Limit: Story = {
  ...shows({ accounts: [FULL, CHATGPT, DEEPSEEK] }),
  name: 'An account at its limit rests, and the screen says until when',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Claude’s five-hour limit is used up. It can work again at 4:00 PM.')).toBeVisible()
    await expect(list(canvasElement, 'AI accounts on the hub')[0]).toMatch(/^Claude(?:Max subscriptionRests until|Until) 4:00 PM$/)
    await expect(within(canvasElement).getByRole('button', { name: 'See the limits of Claude' })).toBeVisible()
  },
}
export const LimitDark: Story = { ...shows({ accounts: [FULL, CHATGPT, DEEPSEEK] }), globals: { theme: 'dark' } }
export const LimitPhone: Story = inFrame('pages-router-hub-screen--limit', 390, 'A limit on a phone')

const LAST = [{ ...held('claude', 'Claude'), state: 'unknown' as const, windows: [{ ...left('five_hour', 62, at(18, 16)), reportedAt: at(18, 2, 5) }] }, { ...held('chatgpt', 'ChatGPT', { agent: 'codex', plan: 'pro' }), state: 'unknown' as const }, { ...held('deepseek', 'DeepSeek', { kind: 'key', who: null, plan: null, source: null }), state: 'unknown' as const }]
const ASLEEP: Shows = { accounts: LAST, computers: [{ ...DESKTOP, ...AWAY }, LAPTOP, STUDIO, MINI], runs: WAITING, calls: { onTimes: async () => GONE, hours: async () => ({ ...HOURS, today: [hour(18, 0, 60_000, 18), hour(18, 2, 20_000, 3)], notCounted: 0 }) } }
export const Off: Story = {
  ...shows(ASLEEP),
  name: 'The hub’s computer is away: since when, what waits and what to do',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop is offline')
    const c = within(canvasElement)
    await expect(await c.findByText('Since 2:10 AM')).toBeVisible()
    await expect(c.getByText('11 hours')).toBeVisible()
    await expect(c.getByText(/^Legan hasn’t heard from Desktop since then\. It may be asleep, off or without internet, .* 2 jobs wait for it\.$/)).toBeVisible()
    await waitFor(() => expect(list(canvasElement, 'AI accounts on the hub').slice(0, 3).join(', ')).toMatch(/^Claude(?:Max subscription62% left at 2:05 AM|62% left), ChatGPT(?:Pro subscriptionComputer is offline|Offline), DeepSeek(?:API key1\.2M tokens this week|1\.2M tokens)$/))
    await expect(list(canvasElement, 'Your other computers')).toEqual(['Laptop1 job waits', 'Studio1 job waits', 'MiniOffline'])
    await expect(jobs(canvasElement, 'Waiting for the hub')).toEqual(['Q3 board deckLaptop, starts by itself when the hub is back', 'Pricing page, second draftStudio, starts by itself when the hub is back'])
    await expect(await c.findByText('Hub off')).toBeVisible()
    await expect(c.getByText('4.2M yesterday')).toBeVisible()
    await expect(await part(canvasElement, 'Stays on 24/7').findByText('Can’t tell. Desktop is offline.')).toBeVisible()
    await expect(part(canvasElement, 'Stays on 24/7').queryByText(/^Never sleeps|of 4 ready/)).toBeNull()
    await expect(canvasElement.querySelectorAll('.hubt-pulse')).toHaveLength(0)
  },
}
export const OffDark: Story = { ...shows(ASLEEP), globals: { theme: 'dark' } }
export const OffPhone: Story = inFrame('pages-router-hub-screen--off', 390, 'The hub’s computer is away, on a phone')
const HELD_BACK = [
  run('deck', THROUGH, 'document', { state: 'queued', queuedCause: 'chosen_offline', queuedReason: '“Mini” is offline. Wake it up. If it’s on already, start Legan again there, and the work begins.', machine: null, requestedMachine: 'mini', claimedAt: null }),
  run('call', THROUGH, 'chat', { state: 'queued', queuedCause: 'still_held', queuedReason: '“Laptop” took this work but hasn’t reported back. Stop it, then send it again.', machine: null, requestedMachine: 'laptop', claimedAt: null, createdAt: ago(3) }),
]
export const WaitsForOthers: Story = {
  ...shows({ ...ASLEEP, runs: HELD_BACK }),
  name: 'Jobs that wait for something else than the hub say what helps',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop is offline')
    await waitFor(() => expect(jobs(canvasElement, 'Waiting')).toEqual(['Q3 board deck“Mini” is offline. Wake it up. If it’s on already, start Legan again there, and the work begins.', 'Summary of the Friday call“Laptop” took this work but hasn’t reported back. Stop it, then send it again.']))
    await expect(within(canvasElement).queryByText(/waits? for it/)).toBeNull()
  },
}
export const OldCounts: Story = {
  ...shows({ calls: { hours: async () => ({ today: [], yesterday: [], notCounted: 0, known: false }) } }),
  name: 'A hub that doesn’t tell its hours isn’t said to have done nothing',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Legan on Desktop is too old to show today. It updates itself when it is idle, then today shows here.')).toBeVisible()
    await expect(within(canvasElement).queryByText(/0 requests/)).toBeNull()
  },
}
const SIGNED_IN = [{ id: 'claude', machine: 'desktop', agent: 'claude', plan: 'max', source: 'claude/mark/claude', state: 'ready', method: 'plan', label: '' }] as unknown as NonNullable<ReturnType<typeof getState>['agentAccounts']>
export const CantCheckAccounts: Story = {
  ...shows({ signedIn: SIGNED_IN, calls: { accounts: async () => { throw new Error('away') } } }),
  name: 'When the accounts can’t be checked, the table says so and calls none ready',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Couldn’t check it')).toBeVisible()
    Object.assign(hubCalls, { accounts: async () => ({ accounts: THREE, shares: false }) })
    c.getByRole('button', { name: 'Try again' }).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(c.queryByText('Couldn’t check it')).toBeNull())
    await waitFor(() => expect(c.getByRole('list', { name: 'AI accounts on the hub' })).toHaveFocus())
  },
}
export const AccountsStillLoad: Story = {
  ...shows({ hubs: [hubOf('desktop', undefined, { accounts: [] })], runs: [], calls: { accounts: () => new Promise(() => {}) } }),
  name: 'While the accounts still load, nobody is asked to finish setting up',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    await expect(canvasElement.querySelector('.hubt-parts')).toHaveAttribute('aria-busy', 'true')
    await expect(within(canvasElement).queryByRole('heading', { name: 'Finish setting up' })).toBeNull()
  },
}
export const SaysOnce: Story = {
  ...shows(),
  name: 'Only a change of the hub’s state is announced, not how long it has been on',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    const c = within(canvasElement)
    await expect((await c.findByText(/without a break$/)).closest('[role="status"]')).toBeNull()
    await expect(c.getByText('On').closest('[role="status"]')).not.toBeNull()
  },
}
export const TurnedOff: Story = {
  ...shows({ hubs: [hubOf('desktop', undefined, { on: false })], runs: [], calls: { ask: async (machineId, action) => ({ id: 'request', machineId, action, state: 'asked', reason: null, askedAt: at(18, 13, 31) }), onTimes: async () => ({ ...TIMES, hub: [{ from: at(4), to: at(18, 12, 40), ended: 'turned_off' }] }) } }),
  name: 'A hub that was turned off can be turned on again',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'The hub on Desktop is off')
    const c = within(canvasElement)
    await expect(await c.findByText('Since 12:40 PM')).toBeVisible()
    await expect(await c.findByText('Desktop was on all week')).toBeVisible()
    await expect(c.getByText('It was turned off. Until it’s on again, your other computers can’t use its AI accounts.')).toBeVisible()
    const on = c.getByRole('button', { name: 'Turn the hub on' })
    await expect(c.getByRole('button', { name: 'Use another computer' }).getBoundingClientRect().left - on.getBoundingClientRect().right).toBeGreaterThanOrEqual(8)
    await userEvent.click(on)
    await expect(await c.findByText('Turning on…')).toBeVisible()
  },
}
const isWhole = async (doc: Document, title: string) => {
  const line = await heading(doc.body, title)
  await doc.fonts.ready
  await expect(line.scrollWidth, title).toBeLessThanOrEqual(line.clientWidth)
}
const offPhone = (id: string, width: number, name: string, title: string): Story => ({
  ...inFrame(id, width, name),
  name,
  play: async ({ canvasElement }) => isWhole((await frameReady(canvasElement, id, doc => /Turn(?:ing)? (?:the hub )?on/.test(doc.body.textContent))).doc, title),
})
export const TurnedOffPhone: Story = offPhone('pages-router-hub-screen--turned-off', 430, 'On a phone the heading of a hub that is off is whole', 'The hub on Desktop is off')
export const TurnedOffWide: Story = {
  ...shows({ computers: [{ ...DESKTOP, name: 'Commodore' }, LAPTOP, STUDIO, MINI], hubs: [hubOf('desktop', undefined, { on: false })], runs: [] }),
  name: 'A hub that is off on a computer with wide letters in its name',
}
export const TurnedOffWidePhone: Story = offPhone('pages-router-hub-screen--turned-off-wide', 390, 'On a phone wide letters leave no room for the name, and the heading stays whole', 'The hub is off')
export const TwoHubs: Story = {
  ...shows({ hubs: [hubOf('desktop', ['laptop']), hubOf('studio', ['mini'])] }),
  name: 'With two hubs the head switches between them',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Switch to another hub' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Hub on Studio' }))
    await heading(canvasElement, 'Studio')
    await expect(getRoute().path).toBe('/router/hub/studio')
  },
}
export const Alone: Story = { ...shows({ computers: [DESKTOP], hubs: [hubOf('desktop', [])], runs: RUNS.filter(({ machine }) => machine === 'desktop'), accounts: [CLAUDE] }), name: 'One computer with one account' }
const SEVEN = [FULL, CHATGPT, DEEPSEEK, ...['GLM', 'Kimi', 'Qwen 3', 'Gemma 4'].map((name, i) => held(name, name, { kind: i > 1 ? 'local' : 'key', who: null, plan: null, source: null }))]
export const Many: Story = {
  ...shows({
    computers: TEN, accounts: SEVEN,
    hubs: [hubOf('desktop', ['laptop', 'studio', 'mini', 'kitchen', 'garage', 'spare', 'office'], { accounts: SEVEN.filter(({ kind }) => kind !== 'subscription').map(({ id, name, kind }) => ({ id, label: name, kind: kind === 'local' ? 'local' : 'key', form: 'anthropic', on: true })) })],
  }),
  name: 'Nine other computers and seven accounts',
  play: () => linesWhole(document, 5),
}
const linesOn = (id: string, width: number, name: string, atLeast?: number): Story => ({
  ...inFrame(id, width, name),
  play: async ({ canvasElement }) => linesWhole((await frameReady(canvasElement, id, doc => doc.querySelector('.hubt-under'))).doc, atLeast),
})
export const ManyPhone: Story = linesOn('pages-router-hub-screen--many', 390, 'Nine computers and seven accounts on a phone', 5)
export const LongNames: Story = {
  ...shows({
    computers: LONG, hubs: [hubOf('desktop', ['laptop', 'studio'], { accounts: [{ id: 'deepseek', label: 'The key for the winter catalogue, only until the end of the season', kind: 'key', form: 'anthropic', on: true }] })],
    runs: [run('A job with a title that is much longer than the room that this list has for it on any screen', THROUGH, 'document', { machine: 'laptop' })], accounts: [FULL, DEEPSEEK],
  }),
  name: 'The longest names',
}
export const LongNamesPhone: Story = inFrame('pages-router-hub-screen--long-names', 390, 'The longest names on a phone')
export const Gone: Story = {
  ...shows({ path: '/router/hub/removed' }),
  name: 'A hub that isn’t there',
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByText('Hub not found')).toBeVisible() },
}
