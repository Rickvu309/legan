import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { HubAction, HubRequest, StaysOn } from '../../../../../shared/index.ts'
import { atClock } from '../../../design-system/testing/clock.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { cut } from '../cutText.ts'
import type { hubCalls } from '../hubCalls.ts'
import { AWAY, DESKTOP, ENDS, FINE, LAPTOP, LONG, NOW, STUDIO, TIMES, ago, computer, dayOf, hubOf, part, partSoon, words, type Shows } from './testing/hubDay.ts'

const meta = { title: 'Pages/Router', id: 'pages-router-hub-stays', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Calls = typeof hubCalls

const shows = (staysOn: Calls['staysOn'], given: Shows = {}) => {
  const [path, day] = dayOf({ ...given, calls: { staysOn, ...given.calls } })
  return page(path, { ...day, now: atClock(NOW) })
}
const MAC = { ...DESKTOP, os: 'macOS 16.2' }
const TITLE = 'Stays on 24/7'
const stands = (canvasElement: HTMLElement) => [...canvasElement.querySelectorAll('[data-part^="stays-on:"] b')].map(words)
const drawsWeek = async (root: ParentNode) => {
  const row = await waitFor(() => {
    const found = root.querySelector('[data-part="stays-on:week"]')
    if (!found) throw new Error('No row of the week yet')
    return found
  })
  const strip = row.querySelector('.hubt-week')!
  const [first, last] = [strip.firstElementChild!.getBoundingClientRect(), strip.lastElementChild!.getBoundingClientRect()]
  await expect(first.height, 'the height of a bar').toBeGreaterThan(10)
  await expect(strip.getBoundingClientRect().width, 'the strip is as wide as its bars').toBeLessThanOrEqual(last.right - first.left + 3)
  await expect(last.right, 'the strip ends inside its row').toBeLessThanOrEqual(row.getBoundingClientRect().right)
  for (const box of [row, ...row.querySelectorAll('b, b + span')]) await expect(box.scrollWidth, box.textContent).toBeLessThanOrEqual(box.clientWidth)
}

const REPAIRS: StaysOn = { ...FINE, ...ENDS, sleep: { state: 'no', why: 'idle', fix: 'keep_awake' }, restart: { state: 'no', why: 'at_sign_in', fix: 'start_after_restart' } }

export const AllDay: Story = {
  ...shows(async () => FINE),
  name: 'A hub that stays on all day',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(stands(canvasElement)).toEqual(['Never sleeps, OK', 'Back after a restart, OK', 'On mains power, OK', 'Tailscale sign-in, OK', 'On all week']))
    await expect(part(canvasElement, TITLE).getByText('4 of 4 ready')).toBeVisible()
    await drawsWeek(canvasElement)
  },
}
export const Repairs: Story = {
  ...shows(async () => REPAIRS),
  name: 'Three things to change, and none of them is the main button',
  play: async ({ canvasElement }) => {
    const stays = await partSoon(canvasElement, TITLE)
    await expect(await stays.findByRole('button', { name: 'Keep awake on Desktop' })).toBeEnabled()
    await expect(stays.getByRole('button', { name: 'Start automatically on Desktop' })).toBeEnabled()
    await expect(stays.getByRole('link', { name: 'Keep signed in' })).toHaveAttribute('href', 'https://login.tailscale.com/admin/machines')
    await expect(canvasElement.querySelector('[data-part^="stays-on:"] .primary')).toBeNull()
  },
}
export const RepairsDark: Story = { ...shows(async () => REPAIRS), globals: { theme: 'dark' } }
const onPhone = (id: string, name: string, ready = /Keep signed in/): Story => ({
  ...inFrame(`pages-router-hub-stays--${id}`, 320, name),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, `pages-router-hub-stays--${id}`, found => ready.test(found.body.textContent ?? ''))
    await waitFor(() => expect(cut(doc)).toEqual([]))
    const body = doc.querySelector('.hubt-parts')!
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
  },
})
export const RepairsPhone: Story = onPhone('repairs', 'Three things to change, on a phone')
export const AllDayPhone: Story = onPhone('all-day', 'A hub that stays on all day, on a phone', /On all week/)
export const AllDayBesideDetails: Story = {
  ...shows(async () => FINE, { path: '/router/hub/desktop?open=hub' }),
  name: 'A hub that stays on all day, beside its open details',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('complementary')).toBeVisible()
    await drawsWeek(canvasElement)
  },
}
export const RepairsPhoneDark: Story = onPhone('repairs-dark', 'Three things to change, on a phone in the dark')
export const LongName: Story = { ...shows(async () => ({ ...REPAIRS, changes: false, battery: true }), { computers: LONG }), name: 'A long name, a lid and commands' }
export const LongNamePhone: Story = onPhone('long-name', 'A long name, a lid and commands, on a phone')

const changes: { facts: StaysOn; requests: HubRequest[] } = { facts: FINE, requests: [] }
const pressing: Partial<Calls> = {
  asking: async () => ({ not: null, requests: changes.requests }),
  ask: async (machineId: string, action: HubAction) => {
    const request: HubRequest = { id: action, machineId, action, askedAt: ago(0), state: 'asked', reason: null }
    const isAwake = action === 'keep_awake'
    changes.requests = [{ ...request, ...(isAwake ? { state: 'done' as const } : { state: 'failed' as const, reason: 'needs_password' as const }) }]
    if (isAwake) changes.facts = { ...changes.facts, sleep: { state: 'yes', why: 'own_desktop', fix: 'stop_sleep' } }
    return request
  },
}
export const Pressed: Story = {
  ...shows(async () => changes.facts, { calls: pressing }),
  name: 'Keep awake works from here, and what needs a password shows its command',
  play: async ({ canvasElement }) => {
    Object.assign(changes, { requests: [], facts: REPAIRS })
    const stays = await partSoon(canvasElement, TITLE)
    const awake = await stays.findByRole('button', { name: 'Keep awake on Desktop' }, { timeout: 5000 })
    awake.focus()
    await userEvent.keyboard('{Enter}')
    await expect(await stays.findByText('Stays awake while you’re signed in', {}, { timeout: 5000 })).toBeVisible()
    await waitFor(() => expect(canvasElement.querySelector('[data-part="stays-on:sleep"]')!.contains(document.activeElement)).toBe(true))
    const itself = stays.getByRole('button', { name: 'Start automatically on Desktop' })
    await waitFor(() => expect(itself).not.toHaveAttribute('aria-disabled', 'true'), { timeout: 5000 })
    await userEvent.click(itself)
    await waitFor(() => expect(canvasElement.querySelector('[data-part="stays-on:restart"]')).toHaveTextContent('sudo loginctl enable-linger "$USER"'), { timeout: 5000 })
    await expect(stays.getByRole('button', { name: 'Try again: Start automatically on Desktop' })).toBeEnabled()
    await expect(within(canvasElement).queryByText(/couldn’t (?:turn|restart)/)).toBeNull()
  },
}
export const TooOldToChange: Story = {
  ...shows(async () => ({ ...REPAIRS, changes: false })),
  name: 'An older Legan shows the commands and no button',
  play: async ({ canvasElement }) => {
    const stays = await partSoon(canvasElement, TITLE)
    await expect((await stays.findAllByText(/^Legan there needs an update to change it from here/)).length).toBe(2)
    await expect(stays.queryByRole('button', { name: /Keep awake|Start automatically/ })).toBeNull()
  },
}
export const Slept: Story = {
  ...shows(async () => ({ ...FINE, sleptAt: ago(2 * 24 * 60 + 300) }), { calls: { onTimes: async () => ({ ...TIMES, computer: [{ from: TIMES.since, to: ago(2 * 24 * 60 + 300), ended: 'asleep' }, { from: ago(2 * 24 * 60), to: null, ended: null }] }) } }),
  name: 'It slept, though it is set to stay awake: one line with its week',
  play: async ({ canvasElement }) => {
    await expect(await (await partSoon(canvasElement, TITLE)).findByText(/OK after seven days without sleep/)).toBeVisible()
    await expect(canvasElement.querySelectorAll('[data-part^="stays-on:"] .hubt-week')).toHaveLength(1)
  },
}
export const MacKeptAwake: Story = {
  ...shows(async () => ({ ...FINE, sleep: { state: 'yes', why: 'kept_by_hub', fix: null }, restart: { state: 'no', why: 'filevault', fix: null }, battery: true }), { computers: [MAC, LAPTOP, STUDIO] }),
  name: 'A MacBook that its hub keeps awake',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(stands(canvasElement).slice(0, 2)).toEqual(['Asked to stay awake, OK', 'Waits for you after a restart, not OK yet']))
    await expect(part(canvasElement, TITLE).getByText(/a MacBook sleeps when it’s closed/)).toBeVisible()
  },
}
export const MacWithoutItsHub: Story = {
  ...shows(async () => ({ ...FINE, sleep: { state: 'no', why: 'without_hub', fix: null }, restart: { state: 'no', why: 'hub_off', fix: null } }), { computers: [MAC, LAPTOP], hubs: [hubOf('desktop', ['laptop'], { on: false })], runs: [] }),
  name: 'A Mac whose hub is off',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(stands(canvasElement).slice(0, 2)).toEqual(['Sleeps when idle, not OK yet', 'Doesn’t start after a restart, not OK yet']))
  },
}
export const MacWithEarlierLegan: Story = {
  ...shows(async () => ({ ...FINE, sleep: { state: 'no', why: 'idle', fix: 'mac_never_sleeps' }, restart: { state: 'no', why: 'hub_off', fix: null }, changes: false }), { computers: [MAC, LAPTOP], hubs: [hubOf('desktop', ['laptop'], { on: false })], runs: [], path: '/router/hub/desktop?show=on' }),
  name: 'A Mac with an earlier Legan isn’t said to be asked to stay awake',
  play: async ({ canvasElement }) => {
    const dialog = within(await screen.findByRole('dialog', { name: 'Turn on the hub on Desktop' }))
    await expect(await dialog.findByText(/^Your other computers can use its accounts/)).toBeVisible()
    await waitFor(() => expect(canvasElement.querySelector('[data-part="stays-on:sleep"]')).toHaveTextContent(/Legan there needs an update to keep the Mac awake\. It updates itself when it is idle/))
    await expect(dialog.queryByText(/stay awake/)).toBeNull()
  },
}
export const OffAndAway: Story = {
  ...shows(async () => FINE, { computers: [{ ...DESKTOP, ...AWAY }, LAPTOP], hubs: [hubOf('desktop', ['laptop'], { on: false })], runs: [] }),
  name: 'A hub that is off on a computer that is away has no line that says OK',
  play: async ({ canvasElement }) => {
    await expect(await (await partSoon(canvasElement, TITLE)).findByText('Can’t tell. Desktop is offline.')).toBeVisible()
    await expect(canvasElement.querySelector('[data-part^="stays-on:"][data-ok]')).toBeNull()
    await drawsWeek(canvasElement)
  },
}
export const OffAndAwayPhone: Story = onPhone('off-and-away', 'A hub that is off on a computer that is away, on a phone', /Desktop was on all week/)
export const OffLongName: Story = {
  ...shows(async () => FINE, { computers: LONG, hubs: [hubOf('desktop', ['laptop'], { on: false })], runs: [] }),
  name: 'A hub that is off on a computer with a long name: its week is drawn beside the name',
  play: ({ canvasElement }) => drawsWeek(canvasElement),
}
export const OffLongNamePhone: Story = onPhone('off-long-name', 'A hub that is off on a computer with a long name, on a phone', /was on all week/)
export const SetupWithHubOff: Story = {
  ...shows(async () => REPAIRS, { accounts: [], hubs: [hubOf('desktop', [], { on: false, accounts: [] })], runs: [] }),
  name: 'While the setup goes on, the part isn’t there, also with the hub off',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('region', { name: 'Today' })).toBeVisible()
    await expect(within(canvasElement).queryByRole('region', { name: TITLE })).toBeNull()
  },
}
export const MacWaitsForTailscale: Story = {
  ...shows(async () => ({ ...FINE, sleep: { state: 'yes', why: 'kept_by_hub', fix: null }, restart: { state: 'no', why: 'at_sign_in', fix: null }, signIn: { state: 'no', why: 'signed_out', fix: null } }), { computers: [MAC, LAPTOP], hubs: [hubOf('desktop', ['laptop'], { on: false })], runs: [] }),
  name: 'A hub that runs but waits for Tailscale still keeps its Mac awake',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(stands(canvasElement)[0]).toBe('Kept awake for now, OK'))
    await expect(part(canvasElement, TITLE).queryByText(/hasn’t said yet/)).toBeNull()
  },
}
export const CantTell: Story = {
  ...shows(async () => ({ ...FINE, sleep: { state: 'unknown', why: 'login_screen', fix: 'stop_sleep' }, power: { state: 'unknown', why: 'unreadable', fix: null } }), { computers: [computer('desktop', 'Desktop', { os: 'Ubuntu 24.04' }), LAPTOP] }),
  name: 'What Legan can’t read is said to be unknown',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(part(canvasElement, TITLE).getAllByText(/^Can’t tell\./)).toHaveLength(2))
    await expect(part(canvasElement, TITLE).getByText('2 of 4 ready')).toBeVisible()
  },
}
const reads = { up: true }
export const FocusStays: Story = {
  ...shows(async () => {
    if (!reads.up) throw new Error('away')
    return changes.facts
  }, { calls: { ...pressing, ask: async (machineId, action) => {
    reads.up = false
    changes.requests = [{ id: action, machineId, action, askedAt: ago(0), state: 'done', reason: null }]
    return changes.requests[0]!
  } } }),
  name: 'The focus stays in the part when a reading fails after a press',
  play: async ({ canvasElement }) => {
    reads.up = true
    Object.assign(changes, { requests: [], facts: REPAIRS })
    const stays = await partSoon(canvasElement, TITLE)
    const awake = await stays.findByRole('button', { name: 'Keep awake on Desktop' }, { timeout: 5000 })
    awake.focus()
    await userEvent.keyboard('{Enter}')
    await expect(await stays.findByText(/^Legan can’t tell right now if Desktop stays on/)).toBeVisible()
    await waitFor(() => expect(within(canvasElement).getByRole('region', { name: TITLE }).contains(document.activeElement)).toBe(true))
  },
}
const line = { up: false }
export const NotLoaded: Story = {
  ...shows(async () => {
    if (!line.up) throw new Error('away')
    return FINE
  }),
  name: 'The part didn’t load, and loads again',
  play: async ({ canvasElement }) => {
    line.up = false
    const stays = await partSoon(canvasElement, TITLE)
    await expect(await stays.findByRole('alert')).toBeVisible()
    line.up = true
    await userEvent.click(stays.getByRole('button', { name: 'Try again' }))
    await expect(await stays.findByText('Never sleeps')).toBeVisible()
  },
}
