import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import type { DeviceSession } from '../../../../shared/index.ts'
import { OverlayHost } from '../../design-system/index.ts'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.ts'
import { inFrame, pageParameters } from '../StoryPage.tsx'
import { Page } from './kit.tsx'
import { Sessions } from './sessions.tsx'
import './icons.ts'
import './settings.css'

const meta = {
  title: 'Pages/Settings logged in',
  id: 'pages-logged-in',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const HOUR = 3600000
const DAY = 24 * HOUR
const ago = (ms: number) => new Date(Date.parse(STORY_NOW) - ms).toISOString()
const row = (id: string, browser: string | null, signedIn: number, lastUsed: number, current = false): DeviceSession => ({ id, browser, signedInAt: ago(signedIn), lastUsedAt: ago(lastUsed), current })

const HERE = row('here', 'Chrome on Linux', 5.3 * DAY, 0, true)
const PHONE = row('phone', 'Safari on iPhone', 2.4 * DAY, 2.2 * HOUR)
const TWELVE = [
  row('old-phone', 'Safari on iPhone', 47 * DAY, 16 * DAY), HERE, PHONE,
  ...['Chrome on Android', 'Firefox on Windows', null, 'Safari on Mac', 'Edge on Windows', 'Safari on iPad', 'Chrome on Linux', 'Firefox on Mac', null]
    .map((browser, i) => row(`more-${i}`, browser, (10 + i * 3) * DAY, i * DAY + HOUR / 2)),
]

type Source = NonNullable<Parameters<typeof Sessions>[0]['source']>
const never = () => new Promise<never>(() => {})
const source = (list: Source['list'], more: Partial<Source> = {}): Source => ({ list, end: async () => {}, endOthers: async () => {}, ...more })
const of = (...sessions: DeviceSession[]) => source(async () => sessions)

const shown = (from: Source, name: string, before = () => {}): Story => ({
  name,
  beforeEach: [atClock(STORY_NOW), before],
  render: () => (
    <OverlayHost>
      <div className="s-panel" style={{ height: '100dvh', overflow: 'auto' }}>
        <Page title="Profile"><Sessions source={from} /></Page>
      </div>
    </OverlayHost>
  ),
})
const dark = { globals: { theme: 'dark' } }

export const BrowsersOneOther: Story = {
  ...shown(of(HERE, PHONE), 'One other'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Safari on iPhone')).toBeVisible()
    await expect(c.getByText('Last used 2 hours ago.')).toBeVisible()
    await expect(c.getByText('This browser')).toBeVisible()
    await expect(c.getAllByRole('button', { name: /^Log out/ })).toHaveLength(1)
    await expect(c.queryByRole('button', { name: 'Log out all others' })).toBeNull()
  },
}
export const BrowsersOneOtherDark = { ...BrowsersOneOther, ...dark, name: 'One other, dark' }
export const BrowsersOnlyThis: Story = {
  ...shown(of(HERE), 'Only this one'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('You’re not logged in anywhere else.')).toBeVisible()
    await expect(c.queryByRole('button', { name: /^Log out/ })).toBeNull()
  },
}
export const BrowsersTwelve: Story = {
  ...shown(of(...TWELVE), 'Twelve'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findAllByRole('button', { name: /^Log out (?!all)/ })).toHaveLength(11)
    const labels = [...canvasElement.querySelectorAll('.setlist-label')].map(label => label.textContent)
    await expect(labels.slice(0, 2)).toEqual(['Chrome on Linux', 'Chrome on Android'])
    await expect(labels.at(-1)).toBe('Safari on iPhone')
  },
}
export const BrowsersTwelveNarrow: Story = { ...inFrame('pages-logged-in--browsers-twelve', 320, 'Twelve browsers at 320 px'), name: 'Twelve, 320 px' }
export const BrowsersLong = shown(of(HERE, row('long', 'Firefox Developer Edition on Windows 11 Enterprise', 3 * DAY, 4 * HOUR)), 'Long name')
export const BrowsersNoName = shown(of({ ...HERE, browser: null }, { ...PHONE, browser: null }), 'No names')
export const BrowsersLoading = shown(source(never), 'Loading')

const flaky = { list: fn<Source['list']>(), end: fn<Source['end']>(), endOthers: fn<Source['endOthers']>() }
export const BrowsersFailed: Story = {
  ...shown(flaky, 'Not loaded, then loaded', () => {
    flaky.list.mockReset().mockRejectedValueOnce(new Error('network')).mockResolvedValue([HERE, PHONE])
  }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Couldn’t load this list')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Try again' }))
    await expect(await c.findByText('Safari on iPhone')).toBeVisible()
  },
}
export const BrowsersNotLoaded = shown(source(async () => { throw new Error('network') }), 'Not loaded')

export const BrowsersLogOutOne: Story = {
  ...shown(flaky, 'Log out one, at the second try', () => {
    flaky.list.mockReset().mockResolvedValue([HERE, PHONE])
    flaky.end.mockReset().mockRejectedValueOnce(new Error('network')).mockResolvedValue()
  }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: /^Log out Safari on iPhone\. Logged in / }))
    const dialog = within(await screen.findByRole('alertdialog', { name: 'Log out Safari on iPhone?' }))
    await expect(flaky.end).not.toHaveBeenCalled()
    await userEvent.click(dialog.getByRole('button', { name: 'Log out' }))
    await waitFor(() => expect(dialog.getByText('Couldn’t log it out. Check your connection, then try again.')).toBeVisible())
    await expect(c.getByText('Safari on iPhone')).toBeInTheDocument()
    await userEvent.click(dialog.getByRole('button', { name: 'Log out' }))
    await waitFor(() => expect(c.queryByText('Safari on iPhone')).toBeNull())
    await expect(flaky.end).toHaveBeenLastCalledWith('phone')
    await waitFor(() => expect(canvasElement.querySelector('.s-sessions-list')).toHaveFocus())
  },
}

export const BrowsersLogOutOthers: Story = {
  ...shown(flaky, 'Log out all others, at the second try', () => {
    flaky.list.mockReset().mockResolvedValue(TWELVE)
    flaky.endOthers.mockReset().mockRejectedValueOnce(new Error('network')).mockResolvedValue()
  }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Log out all others' }))
    const dialog = within(await screen.findByRole('alertdialog', { name: 'Log out all other browsers?' }))
    await waitFor(() => expect(dialog.getByText('This logs out 11 other browsers. You stay logged in here.')).toBeVisible())
    await userEvent.click(dialog.getByRole('button', { name: 'Log out all others' }))
    await waitFor(() => expect(dialog.getByText('Couldn’t log them out. Check your connection, then try again.')).toBeVisible())
    await userEvent.click(dialog.getByRole('button', { name: 'Log out all others' }))
    await expect(await c.findByText('You’re not logged in anywhere else.')).toBeVisible()
    await expect(flaky.endOthers).toHaveBeenCalledTimes(2)
  },
}
