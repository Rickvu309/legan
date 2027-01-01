import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentId, AgentRun, Computer, Hub, HubLimit, HubUsageWeek, HubUse, HubUsedWeek, SourceSetting } from '../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.ts'
import { Button, OverlayHost } from '../../design-system/index.ts'
import { beforePick } from '../../lib/firstPick/firstPick.ts'
import { ApiError } from '../../lib/remote/index.ts'
import { getRoute } from '../../lib/router.ts'
import { getState, update, type AppState } from '../../lib/store.ts'
import { pageMain } from '../../design-system/testing/pageMain.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { cut } from './cutText.ts'
import { hubCalls, type Former } from './hubCalls.ts'

const meta = { title: 'Pages/Router', id: 'pages-router-shared-hub', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Calls = typeof hubCalls
type Guest = NonNullable<Hub['guests']>[number]

const ago = (minutes: number) => new Date(Date.parse(STORY_NOW) - minutes * 60_000).toISOString()
const computer = (id: string, name: string, more: Partial<Computer> = {}): Computer => ({
  id, name, os: 'macOS 16.2', status: 'online', lastSeenAt: ago(0), detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }], repos: [], ...more,
})
const DESKTOP = computer('desktop', 'Desktop', { os: 'Ubuntu 24.04' })
const LAPTOP = computer('laptop', 'Laptop')
const AWAY = { status: 'offline', lastSeenAt: ago(62) } as const
const LONG = 'WAREHOUSE_WORKSTATION_CATALOGUE_PRODUCTION_northwind_holding'
const NAMES = ['J', 'Nguyễn Thị Minh Khai from the winter catalogue team in Đà Nẵng', '🦊 Fox', '👩🏽‍💻 Priya', 'نور الهدى', '王秀英', '<b>Lab</b> &amp; **shop** https://example.test', LONG]

const guest = (id: string, more: Partial<Guest> = {}): Guest => ({ id: `guest_${id}`, name: 'An', computer: 'an-macbook', lastUsedAt: ago(125), removed: false, by: 'code', limit: null, used: null, reached: false, ...more })
const hub = (more: Partial<Hub> = {}): Hub => ({
  id: 'desktop', machine: 'desktop', on: true, address: '100.64.0.9:47820', version: null, callers: [],
  accounts: [{ id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }, { id: 'chat', label: 'Gemma 4', kind: 'local', form: 'chat', on: true }], ...more,
})
const TEAM = [guest('an'), guest('minh', { name: 'Minh', computer: 'minh-desktop', lastUsedAt: null })]
const inUse = (more: Partial<HubUse> = {}): HubUse => ({ id: 'laptop', machine: 'laptop', mark: 'guest_an', name: 'Mira', state: 'answers', limited: null, forms: [{ form: 'anthropic', kind: 'key' }, { form: 'anthropic', kind: 'local' }, { form: 'chat', kind: 'local' }], ...more })

const usedWeek: Calls['used'] = async (_machine, from): Promise<HubUsedWeek> => ({
  from, first: '2026-12-02', hubs: [{ id: 'guest_an', name: 'Mira' }, { id: 'guest_old', name: null }],
  rows: from !== '2026-12-14' ? [] : [
    { day: '2026-12-14', hub: 'guest_old', model: 'claude-sonnet-5', kind: 'chat', fresh: 4510, cached: 127400, written: 24800, output: 3090, requests: 6, notCounted: 0 },
    { day: '2026-12-16', hub: 'guest_an', model: 'claude-opus-5', kind: 'build', fresh: 15860, cached: 385700, written: 67000, output: 25080, requests: 22, notCounted: 1 },
    { day: '2026-12-17', hub: 'guest_an', model: 'claude-sonnet-5', kind: 'document', fresh: 8256, cached: 168400, written: 34200, output: 12804, requests: 14, notCounted: 0 },
  ],
})
const unused: Calls['used'] = async (_machine, from) => ({ from, first: null, hubs: [], rows: [] })
const nothing: Calls['usage'] = async (_hub, from) => ({ from, first: null, callers: [], accounts: [], rows: [] })

const calling = (stubs: Partial<Calls>) => () => {
  const before = { ...hubCalls }
  Object.assign(hubCalls, { usage: nothing, used: usedWeek, open: async () => false, ...stubs })
  return () => { Object.assign(hubCalls, before) }
}
const at = (path: string, state: Partial<AppState>, calls: Partial<Calls> = {}) =>
  page(path, { setup: () => update({ computers: [DESKTOP, LAPTOP], hubs: [], hubUses: [], agentAccounts: [], agentRuns: [], ...state }), now: atClock(STORY_NOW), beforeEach: calling(calls) })
const owns = (more: Partial<Hub>, state: Partial<AppState> = {}, calls: Partial<Calls> = {}) => at('/router/hub/desktop?open=hub&part=teammates', { hubs: [hub(more)], ...state }, calls)
const uses = (more: Partial<HubUse> = {}, state: Partial<AppState> = {}, calls: Partial<Calls> = {}) => at('/router/used-hub/laptop', { computers: [LAPTOP], hubUses: [inUse(more)], ...state }, calls)

const rows = async (canvasElement: HTMLElement, name: string) => {
  const section = await within(canvasElement).findByRole('region', { name })
  return [...section.querySelectorAll('.setlist-row')].map(row => row.textContent.replace(/\s+/g, ' ').trim())
}
const heading = (canvasElement: HTMLElement, name: string) => within(canvasElement).findByRole('heading', { level: 1, name })
const fits = async (canvasElement: ParentNode) => {
  const body = canvasElement.querySelector('.s-panel, .side-pane-body')!
  await waitFor(() => expect(cut(canvasElement)).toEqual([]))
  await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
}

export const Teammates: Story = {
  ...owns({ guests: TEAM }),
  name: 'Teammates of a hub, and how to invite another',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    const c = within(canvasElement)
    await expect(await c.findByText('2 accounts. 2 teammates use it.')).toBeVisible()
    await waitFor(() => expect(c.getByRole('region', { name: 'Teammates' })).toHaveFocus())
    await expect(await rows(canvasElement, 'Teammates')).toEqual(['AnOn an-macbook. Last used 2 hours ago.Set limitRemove', 'MinhOn minh-desktop. Not used yet.Set limitRemove'])
    await userEvent.click(c.getByRole('button', { name: 'Invite teammate' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Invite a teammate' }))
    await waitFor(() => expect(dialog.getByText('~/.legan/bin/legan hub invite "Their name"')).toBeVisible())
    await waitFor(() => expect(dialog.getByText('~/.legan/bin/legan hub join')).toBeVisible())
  },
}

export const RemoveQuestion: Story = {
  ...owns({ guests: [guest('an', { computer: 'laptop' }), guest('minh', { name: 'Minh', computer: 'An' })], guestsEnd: true, allowed: [] }),
  name: 'The question before a teammate is removed',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Remove: An' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove An from this hub?' })
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Remove' })).toBeVisible())
    await expect(dialog).toHaveTextContent('Their access ends as soon as the hub hears from Legan, and after 60 minutes at the latest.')
    await expect(dialog).toHaveTextContent('This also ends the access of your teammate Minh (An).')
    await expect(within(dialog).getByText('~/.legan/bin/legan hub forget "An"')).toBeVisible()
    await expect(await rows(canvasElement, 'Teammates')).toHaveLength(2)
  },
}

const removed = (all: Hub[]) => all.map(one => ({ ...one, guests: one.guests!.map(each => each.id === 'guest_an' ? { ...each, removed: true } : each) }))

export const RemoveTeammate: Story = {
  ...owns({ guests: TEAM }, {}, { remove: async (machine, id) => { await expect([machine, id]).toEqual(['desktop', 'guest_an']); update(s => ({ hubs: removed(s.hubs!) })) } }),
  name: 'A teammate who is removed stays listed until the hub hears it',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Remove: An' }))
    const dialog = within(await screen.findByRole('alertdialog', { name: 'Remove An from this hub?' }))
    await expect(dialog.getByText(/To let them in again, send a new code\./)).toBeInTheDocument()
    await userEvent.click(dialog.getByRole('button', { name: 'Remove' }))
    await waitFor(async () => expect((await rows(canvasElement, 'Teammates'))[0]).toBe('AnEnds as soon as the hub hears from Legan.Removing…'))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    update(s => ({ hubs: s.hubs!.map(one => ({ ...one, guests: one.guests!.filter(each => !each.removed) })) }))
    await waitFor(async () => expect(await rows(canvasElement, 'Teammates')).toEqual(['MinhOn minh-desktop. Not used yet.Set limitRemove']))
  },
}

export const RemoveFails: Story = {
  ...owns({ guests: TEAM }, {}, { remove: async () => { throw new ApiError({ code: 'network', message: '', status: 0 }) } }),
  name: 'A teammate who couldn’t be removed keeps their row',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Remove: An' }))
    const dialog = within(await screen.findByRole('alertdialog', { name: 'Remove An from this hub?' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Remove' }))
    await expect(await dialog.findByText('Legan can’t be reached right now. Check your connection, then try again.')).toBeInTheDocument()
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    await expect((await rows(canvasElement, 'Teammates'))[0]).toBe('AnOn an-macbook. Last used 2 hours ago.Set limitRemove')
  },
}

export const RemovingWhileAway: Story = {
  ...owns({ guests: [guest('an', { removed: true })] }, { computers: [{ ...DESKTOP, ...AWAY }, LAPTOP] }),
  name: 'A teammate who is removed while the hub is offline',
  play: async ({ canvasElement }) => {
    await expect(await rows(canvasElement, 'Teammates')).toEqual(['AnWaiting for Desktop to come back. Until it hears from Legan, they may still use the hub.Removing…'])
  },
}

export const NoTeammate: Story = {
  ...owns({ guests: [] }),
  name: 'A hub without teammates says how to invite one',
  play: async ({ canvasElement }) => {
    const section = within(await within(canvasElement).findByRole('region', { name: 'Teammates' }))
    await expect(section.getByText('No teammate yet')).toBeVisible()
    await userEvent.click(section.getByRole('button', { name: 'Invite teammate' }))
    await expect(within(await screen.findByRole('dialog', { name: 'Invite a teammate' })).getByText('~/.legan/bin/legan hub invite "Their name"')).toBeVisible()
  },
}

export const TeammatesNotKnown: Story = {
  ...owns({}),
  name: 'A hub that hasn’t said who its teammates are',
  play: async ({ canvasElement }) => {
    await expect(await rows(canvasElement, 'Teammates')).toEqual(['Not known yetLegan on Desktop hasn’t said who joined with a code. It may need its next version, which it installs by itself.'])
  },
}

export const TeammatesLongNames: Story = {
  ...owns({ guests: [...NAMES.map((name, i) => guest(`n${i}`, { name, computer: i % 2 ? `${LONG}_${LONG}`.slice(0, 100) : name, removed: i === 1 })), guest('b', { name: null, computer: null })] }),
  name: 'Worst case, teammates with every kind of name, and one whose name can’t be read',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('button', { name: 'Remove: Teammate without a readable name' })
    const section = await within(canvasElement).findByRole('region', { name: 'Teammates' })
    await expect(within(section).getByText('<b>Lab</b> &amp; **shop** https://example.test')).toBeVisible()
    await expect(section.querySelectorAll('a')).toHaveLength(0)
    await fits(canvasElement)
  },
}

const formerWeek = (names: Former[], gone: string[]): Calls['usage'] => async (_hub, from): Promise<HubUsageWeek> => ({
  from, first: '2026-12-14', accounts: [{ id: 'key', name: 'Studio key' }],
  callers: names.map(({ id, name }) => gone.includes(id) ? { id, machine: null, name: null, former: true } : { id, machine: null, name }),
  rows: names.map(({ id }, i) => ({ day: '2026-12-16', caller: id, account: 'key', model: 'claude-sonnet-5', kind: null, fresh: 1000 * (i + 1), cached: 0, written: 0, output: 500, requests: 2, notCounted: 0 })),
})
const LEFT: Former[] = [{ id: 'guest_binh', name: 'Bình' }, { id: 'guest_mai', name: 'Mai' }]
const leaving = (names: Former[]): Partial<Calls> => {
  const gone: string[] = []
  return {
    former: async () => names.filter(({ id }) => !gone.includes(id)),
    unname: async (_hub, id) => { gone.push(id) },
    usage: (hubId, from) => formerWeek(names, gone)(hubId, from),
  }
}
const askUnname = async (canvasElement: HTMLElement, name: string) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: `Remove the name: ${name}` }))
  return within(await screen.findByRole('alertdialog', { name: `Remove the name ${name}?` }))
}
const byComputer = async (canvasElement: HTMLElement) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'All counts' }))
  const tokens = within(await within(await screen.findByRole('dialog', { name: 'All counts on Desktop' })).findByRole('region', { name: 'Tokens' }))
  await userEvent.click(await tokens.findByRole('button', { name: /^Group tokens/ }))
  await userEvent.click(await screen.findByRole('menuitemradio', { name: 'By computer' }))
  return tokens
}

export const FormerTeammates: Story = {
  ...owns({ guests: TEAM }, {}, leaving(LEFT)),
  name: 'People who are gone, and whose names the counts still have',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('button', { name: 'Remove the name: Mai' })
    await expect((await rows(canvasElement, 'Teammates')).slice(2)).toEqual(LEFT.map(({ name }) => `${name}This name is still in Legan’s counts, from an access that has ended.Remove the name`))
    await fits(canvasElement)
  },
}

export const RemoveNameQuestion: Story = {
  ...owns({ guests: [] }, {}, leaving(LEFT)),
  name: 'The question before a name is removed',
  play: async ({ canvasElement }) => {
    const dialog = await askUnname(canvasElement, 'Mai')
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Remove the name' })).toBeVisible())
    await expect(dialog.getByText('The name leaves Legan’s counts for the access that has ended. Earlier versions of the hub’s entry in your account still hold it, and the hub’s own files on its computer can hold it too. The counts stay. This can’t be undone. If this person joins the hub again, the counts can show their name again.')).toBeInTheDocument()
  },
}

export const RemoveName: Story = {
  ...owns({ guests: TEAM }, {}, leaving(LEFT)),
  name: 'Names are removed, and the counts stay in one line',
  play: async ({ canvasElement }) => {
    for (const [name, line] of [['Mai', 'A former teammate'], ['Bình', 'Former teammates']] as const) {
      const dialog = await askUnname(canvasElement, name)
      await userEvent.click(dialog.getByRole('button', { name: 'Remove the name' }))
      await waitFor(() => expect(within(canvasElement).queryByRole('button', { name: `Remove the name: ${name}` })).toBeNull())
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
      const tokens = await byComputer(canvasElement)
      await expect(await tokens.findByText(line)).toBeVisible()
      await expect(tokens.queryByText(name)).toBeNull()
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    }
    await expect(await rows(canvasElement, 'Teammates')).toHaveLength(2)
  },
}

export const RemoveNameFails: Story = {
  ...owns({ guests: [] }, {}, { ...leaving(LEFT), unname: async () => { throw new ApiError({ code: 'network', message: '', status: 0 }) } }),
  name: 'A name that couldn’t be removed keeps its row',
  play: async ({ canvasElement }) => {
    const dialog = await askUnname(canvasElement, 'Mai')
    await userEvent.click(dialog.getByRole('button', { name: 'Remove the name' }))
    await expect(await dialog.findByText('Legan can’t be reached right now. Check your connection, then try again.')).toBeInTheDocument()
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    await expect(within(canvasElement).getByRole('button', { name: 'Remove the name: Mai', hidden: true })).toBeInTheDocument()
  },
}

export const FormerNotLoaded: Story = {
  ...owns({ guests: TEAM }, {}, { former: async () => { throw new ApiError({ code: 'network', message: '', status: 0 }) } }),
  name: 'Former teammates that couldn’t be loaded',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Couldn’t load former teammates')).toBeVisible()
    await expect(await rows(canvasElement, 'Teammates')).toHaveLength(3)
  },
}

export const FormerLongNames: Story = {
  ...owns({ guests: [] }, {}, leaving([...NAMES, NAMES[0]!].map((name, i) => ({ id: `guest_f${i}`, name })))),
  name: 'Worst case, former teammates with every kind of name, and two with the same',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findAllByRole('button', { name: 'Remove the name: J' })).toHaveLength(2)
    await fits(canvasElement)
  },
}

const HALF_DAY = new Date(2026, 11, 19).toISOString()
const MONDAY = new Date(2026, 11, 21).toISOString()
const DAILY: HubLimit = { tokens: { max: 2_000_000, per: 'day' }, requests: 3 }
const limited = (more: Partial<Guest> = {}) => guest('an', { limit: DAILY, used: { tokens: 1_254_300, until: HALF_DAY }, ...more })
const first = async (canvasElement: HTMLElement) => (await rows(canvasElement, 'Teammates'))[0]
const editor = async (canvasElement: HTMLElement, words: string) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: `${words} limit: An` }))
  return within(await within(canvasElement).findByRole('form', { name: 'Limit for An' }))
}

export const Limited: Story = {
  ...owns({ guests: [limited(), guest('minh', { name: 'Minh', computer: 'minh-desktop', limit: { tokens: null, requests: 1 } })] }),
  name: 'Teammates with a limit, and what is used of it',
  play: async ({ canvasElement }) => {
    await expect(await rows(canvasElement, 'Teammates')).toEqual([
      'AnOn an-macbook. Last used 2 hours ago.Limit: 2,000,000 tokens a day and 3 requests at once.Used 1,254,300 of 2,000,000 tokens today. The count starts again tomorrow, 12:00 AM.Change limitRemove',
      'MinhOn minh-desktop. Last used 2 hours ago.Limit: 1 request at once.Change limitRemove',
    ])
  },
}

export const LimitReached: Story = {
  ...owns({ guests: [limited({ limit: { tokens: { max: 500_000, per: 'week' }, requests: null }, used: { tokens: 503_118, until: MONDAY }, reached: true })] }),
  name: 'A teammate who reached their limit, and by a little more',
  play: async ({ canvasElement }) => {
    await expect(await first(canvasElement)).toBe('AnOn an-macbook. Last used 2 hours ago.Limit: 500,000 tokens a week.Used 503,118 of 500,000 tokens this week. Limit reached until Dec 21, 12:00 AM.Limit reachedChange limitRemove')
  },
}

export const LimitNotCounted: Story = {
  ...owns({ guests: [limited({ used: null })] }),
  name: 'A hub that can’t count tokens says so, never 0',
  play: async ({ canvasElement }) => {
    const row = await first(canvasElement)
    await expect(row).toContain('The hub can’t count tokens now, so it takes no new requests from them. On Desktop, make sure that the disk has room, then run ~/.legan/bin/legan hub off and ~/.legan/bin/legan hub on.')
    await expect(row).toContain('Can’t count')
    await expect(row).not.toContain('Used')
  },
}

export const LimitWaits: Story = {
  ...owns({ guests: [limited({ wanted: { limit: { tokens: { max: 5_000_000, per: 'week' }, requests: null } } }), guest('minh', { name: 'Minh', limit: { tokens: null, requests: 2 }, wanted: { limit: null } })] }, { computers: [{ ...DESKTOP, ...AWAY }, LAPTOP] }),
  name: 'A changed limit waits for a hub that is offline',
  play: async ({ canvasElement }) => {
    const [an, minh] = await rows(canvasElement, 'Teammates')
    await expect(an).toContain('Limit: 2,000,000 tokens a day and 3 requests at once.Used 1,254,300 of 2,000,000 tokens today. The count starts again tomorrow, 12:00 AM.New limit: 5,000,000 tokens a week. Waiting for Desktop to come back. Until then, nothing changes.Changing limit…')
    await expect(minh).toContain('Limit: 2 requests at once.The limit ends. Waiting for Desktop to come back. Until then, nothing changes.Changing limit…')
    await expect(await editor(canvasElement, 'Change').then(form => form.getByRole('textbox', { name: 'Tokens' }))).toHaveValue('5,000,000')
  },
}

export const TeammatesNotKnownWithACommand: Story = {
  ...owns({}, { computers: [{ ...DESKTOP, notTaken: { version: '0.3.1', why: 'needs_command' }, updateCommand: '~/.legan/bin/legan update' }, LAPTOP] }),
  name: 'A hub that may need its next version, which needs a command',
  play: async ({ canvasElement }) => {
    await expect(await rows(canvasElement, 'Teammates')).toEqual(['Not known yetLegan on Desktop hasn’t said who joined with a code. It may need its next version. The computer’s page shows the command for it.'])
  },
}

export const LimitByCommand: Story = {
  ...owns({ guests: [guest('an', { by: 'command' })] }),
  name: 'A person who was let in with a command has a limit, and no Remove',
  play: async ({ canvasElement }) => {
    await expect(await first(canvasElement)).toBe('AnOn an-macbook. Last used 2 hours ago.They were let in with a command. To end their access, run ~/.legan/bin/legan hub forget with their name on Desktop.Set limit')
  },
}

const { limit: _limit, ...withoutLimit } = guest('an')

export const LimitsNotKnown: Story = {
  ...owns({ guests: [withoutLimit] }),
  name: 'A hub that can’t say which limits it has offers no control',
  play: async ({ canvasElement }) => {
    await expect(await rows(canvasElement, 'Teammates')).toEqual(['AnOn an-macbook. Last used 2 hours ago.Remove', 'Limits aren’t available nowLegan on Desktop hasn’t said which limits it has. It may need its next version, which it installs by itself. If this stays, check the hub on that computer.'])
  },
}

const saving = (asked: (HubLimit | null)[]): Calls['limit'] => async (_hub, id, limit) => {
  asked.push(limit)
  update(s => ({ hubs: s.hubs!.map(one => ({ ...one, guests: one.guests!.map(each => each.id === id ? { ...each, wanted: { limit } } : each) })) }))
}
const wished: (HubLimit | null)[] = []

export const SetLimit: Story = {
  ...owns({ guests: TEAM }, {}, { limit: saving(wished) }),
  name: 'Set a limit for a teammate',
  play: async ({ canvasElement }) => {
    wished.length = 0
    const form = await editor(canvasElement, 'Set')
    const tokens = form.getByRole('textbox', { name: 'Tokens' })
    await expect(tokens).toHaveFocus()
    await expect(form.queryByRole('button', { name: 'End limit' })).toBeNull()
    await userEvent.type(tokens, '1.5')
    await userEvent.click(form.getByRole('button', { name: 'Save limit' }))
    await expect(form.getByRole('alert')).toHaveTextContent('Enter a whole number above 0, such as 2,000,000.')
    await expect(wished).toEqual([])
    await userEvent.clear(tokens)
    await userEvent.type(tokens, '2,000,000')
    await userEvent.type(form.getByRole('textbox', { name: 'Requests at once' }), '3{Enter}')
    await waitFor(() => expect(wished).toEqual([{ tokens: { max: 2_000_000, per: 'week' }, requests: 3 }]))
    await waitFor(async () => expect(await first(canvasElement)).toContain('New limit: 2,000,000 tokens a week and 3 requests at once. It applies as soon as the hub hears from Legan.'))
    await expect(within(canvasElement).queryByRole('form')).toBeNull()
    await expect(within(canvasElement).getByRole('button', { name: 'Change limit: An' })).toHaveFocus()
  },
}

const ended: (HubLimit | null)[] = []
export const EndLimit: Story = {
  ...owns({ guests: [limited()] }, {}, { limit: saving(ended) }),
  name: 'End a limit, or leave it as it is with Escape',
  play: async ({ canvasElement }) => {
    ended.length = 0
    await editor(canvasElement, 'Change')
    await userEvent.keyboard('{Escape}')
    await expect(within(canvasElement).queryByRole('form')).toBeNull()
    await expect(getRoute().path).toBe('/router/hub/desktop')
    await userEvent.click((await editor(canvasElement, 'Change')).getByRole('button', { name: 'Save limit' }))
    await expect(ended).toEqual([])
    await userEvent.click((await editor(canvasElement, 'Change')).getByRole('button', { name: 'End limit' }))
    await waitFor(() => expect(ended).toEqual([null]))
    await waitFor(async () => expect(await first(canvasElement)).toContain('The limit ends. It applies as soon as the hub hears from Legan.'))
  },
}

export const LimitEditor: Story = {
  ...owns({ guests: [limited(), guest('minh', { name: 'Minh', computer: 'minh-desktop' })] }),
  name: 'The rows that change a limit',
  play: async ({ canvasElement }) => {
    const form = await editor(canvasElement, 'Change')
    await expect(form.getByRole('textbox', { name: 'Tokens' })).toHaveValue('2,000,000')
    await expect(form.getByText('A request that is already running is finished, so they can go a little over it.')).toBeVisible()
    await expect(form.getByText('More than this are refused until one is finished. Empty means no limit, or 8 with a token limit.')).toBeVisible()
    await fits(canvasElement)
  },
}

export const LimitFails: Story = {
  ...owns({ guests: [limited()] }, {}, { limit: async () => { throw new ApiError({ code: 'network', message: '', status: 0 }) } }),
  name: 'A limit that couldn’t be saved keeps what was typed',
  play: async ({ canvasElement }) => {
    const form = await editor(canvasElement, 'Change')
    const tokens = form.getByRole('textbox', { name: 'Tokens' })
    await userEvent.clear(tokens)
    await userEvent.type(tokens, '9000')
    await userEvent.click(form.getByRole('button', { name: 'Save limit' }))
    await expect(await form.findByRole('alert')).toHaveTextContent('Legan can’t be reached right now.')
    await expect(tokens).toHaveValue('9000')
  },
}

const MOST = 999_999_999_999_999
export const LimitLongNames: Story = {
  ...owns({ guests: [guest('an', { name: LONG, computer: `${LONG}Computer`, by: 'command', limit: { tokens: { max: MOST, per: 'week' }, requests: MOST }, used: { tokens: MOST, until: MONDAY }, reached: true, wanted: { limit: { tokens: { max: MOST, per: 'day' }, requests: MOST } } })] }),
  name: 'A limit with the longest name and numbers',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: `Change limit: ${LONG}` }))
    await fits(canvasElement)
  },
}

export const Used: Story = {
  ...uses(),
  name: 'The hub of another person',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Mira’s hub')
    const c = within(await pageMain(canvasElement))
    await expect(c.getByText('Online')).toBeVisible()
    await expect(await c.findByText('Laptop uses it. 42 requests this week.')).toBeVisible()
    await expect(c.getByText('Its owner can read what you send and what comes back, and can change the answers')).toBeVisible()
    await expect(await rows(canvasElement, 'What it offers')).toEqual(['Claude CodeAPI key and local model'])
    await expect(c.getByText('~/.legan/bin/legan hub leave')).toBeVisible()
  },
}
export const UsedDark: Story = { ...uses(), globals: { theme: 'dark' } }

export const UsedTokensByHub: Story = {
  ...uses(),
  name: 'Your own tokens by hub',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('table', { name: 'Tokens by day, Dec 14–20' })
    await expect(c.getByText(/^This counts requests from Laptop through another person’s hub/)).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: /^Group tokens/ }))
    await expect((await screen.findAllByRole('menuitemradio')).map(item => item.textContent)).toEqual(['By day', 'By model', 'By tool', 'By hub'])
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'By hub' }))
    const table = await c.findByRole('table', { name: 'Tokens by hub, Dec 14–20' })
    await expect([...table.querySelectorAll('tbody tr')].map(row => row.querySelector('td')!.textContent)).toEqual(['Mira’s hub1 request not counted', 'Another person’s hub', 'Week'])
  },
}

export const UsedSilent: Story = {
  ...uses({ state: 'silent' }),
  name: 'The hub of another person doesn’t answer',
  play: async ({ canvasElement }) => {
    const c = within(await pageMain(canvasElement))
    await expect(await c.findByText('Doesn’t answer')).toBeVisible()
    await expect(c.getByText('Ask Mira to check the hub')).toBeVisible()
  },
}

export const UsedLimited: Story = {
  ...uses({ limited: { until: HALF_DAY } }),
  name: 'Your limit on the hub of another person is reached',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText(/^Your limit starts again tomorrow, 12:00 AM\./)).toBeVisible()
    await expect(c.getByText('Ask Mira for a higher limit, or wait')).toBeVisible()
  },
}

export const UsedLimitPassed: Story = {
  ...uses({ limited: { until: ago(1) } }),
  name: 'A limit whose time has passed is no longer shown',
  play: async ({ canvasElement }) => {
    const c = within(await pageMain(canvasElement))
    await expect(await c.findByText('Online')).toBeVisible()
    await expect(within(canvasElement).queryByText(/imit reached/)).toBeNull()
  },
}

export const UsedRefused: Story = {
  ...uses({ state: 'refused' }),
  name: 'The hub of another person no longer lets this computer in',
  play: async ({ canvasElement }) => {
    const c = within(await pageMain(canvasElement))
    await expect(await c.findByText('Refused')).toBeVisible()
    await expect(c.getByText('Ask Mira for a new code')).toBeVisible()
    await expect(c.getByText('~/.legan/bin/legan hub join')).toBeVisible()
    await expect(c.getAllByText('~/.legan/bin/legan hub leave')).toHaveLength(1)
    await expect(c.getByText('It no longer accepts Laptop, so no work goes through it.')).toBeVisible()
    await expect(c.queryByRole('region', { name: 'What it offers' })).toBeNull()
    await expect(c.queryByText('What goes where')).toBeNull()
  },
}

export const UsedNotKnown: Story = {
  ...uses({ name: null, forms: [] }, { computers: [{ ...LAPTOP, ...AWAY }] }, { used: unused }),
  name: 'The hub of a person without a readable name, while the computer is offline',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Another person’s hub')
    await expect(within(canvasElement).getByText('Legan hears about this hub from Laptop, which is offline.')).toBeVisible()
    await expect(await rows(canvasElement, 'What it offers')).toEqual(['Not known yetThis shows once the hub answers.'])
  },
}

export const UsedWithoutClaude: Story = {
  ...uses({ forms: [{ form: 'chat', kind: 'key' }] }, {}, { used: unused }),
  name: 'The hub of another person has nothing for Claude Code or Codex',
  play: async ({ canvasElement }) => {
    await expect(await rows(canvasElement, 'What it offers')).toEqual(['No account for Claude Code or CodexAsk Mira to turn one on or add one.'])
  },
}

export const UsedWithCodex: Story = {
  ...uses({ forms: [{ form: 'anthropic', kind: 'local' }, { form: 'responses', kind: 'key' }] }, {}, { used: unused }),
  name: 'The hub of another person has an account for Claude Code and one for Codex',
  play: async ({ canvasElement }) => {
    await expect(await rows(canvasElement, 'What it offers')).toEqual(['Claude CodeLocal model', 'CodexAPI key'])
  },
}

export const UsedLongName: Story = {
  ...uses({ name: LONG, state: 'silent' }, { computers: [{ ...LAPTOP, name: `${LONG}Computer` }] }),
  name: 'Worst case, the hub of a person with an unbroken name',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, `${LONG}’s hub`)
    await fits(canvasElement)
  },
}

export const UsedGone: Story = {
  ...uses({}, { hubUses: [] }),
  name: 'A hub that this computer no longer uses',
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByText('Hub not found')).toBeVisible() },
}

const OF_MIRA: SourceSetting = { agent: 'claude', source: 'claude/hub/guest_an', model: null }

export const UsedOnRouter: Story = {
  ...page('/router', {
    setup: () => update(s => ({ computers: [LAPTOP], hubs: [], hubUses: [inUse()], agentAccounts: [], agentRuns: [], computer: { ...s.computer, agent: 'claude', routes: { document: OF_MIRA } } })),
    now: atClock(STORY_NOW), beforeEach: calling({}),
  }),
  name: 'The hub of another person on Router and in What goes where',
  play: async ({ canvasElement }) => {
    await waitFor(async () => expect(await rows(canvasElement, 'Hub')).toEqual(['Mira’s hubLaptop uses it. 42 requests this week.Online']))
    await heading(canvasElement, 'Sign in on Laptop')
    const work = within(await within(canvasElement).findByRole('region', { name: 'What goes where' }))
    await expect(work.getByText('When Mira’s hub uses an API key, its owner pays for your use.')).toBeVisible()
    await userEvent.click(work.getByRole('button', { name: 'Issues, chats and tools: Default (Claude Code)' }))
    await expect((await screen.findAllByRole('menuitemradio')).map(item => item.textContent)).toEqual(['Default (Claude Code)', 'Claude Code, through Mira’s hubIts owner may pay'])
    await userEvent.keyboard('{Escape}')
    await userEvent.click(within(await pageMain(canvasElement)).getByRole('link', { name: /Mira’s hub/ }))
    await heading(canvasElement, 'Mira’s hub')
    await expect(getRoute().path).toBe('/router/used-hub/laptop')
    await expect(within(canvasElement).getByText('Set to use this hub: Documents and decks.')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(getRoute().path).toBe('/router'))
    await expect(getState().hubUses).toHaveLength(1)
  },
}

export const LimitedOnRouter: Story = {
  ...page('/router', {
    setup: () => update(s => ({ computers: [LAPTOP], hubs: [], hubUses: [inUse({ limited: { until: '2999-01-01T12:00:00+07:00' } })], agentAccounts: [], agentRuns: [], computer: { ...s.computer, agent: 'claude', routes: { document: OF_MIRA } } })),
    now: atClock(STORY_NOW), beforeEach: calling({}),
  }),
  name: 'A reached limit on Router and in What goes where',
  play: async ({ canvasElement }) => {
    const work = within(await within(canvasElement).findByRole('region', { name: 'What goes where' }))
    await expect(work.getByText(/^Your limit on Mira’s hub is reached until .*\. You can ask its owner for a higher one\. New work waits for this hub\. Its owner may pay\.$/)).toBeVisible()
    await expect(within(canvasElement).queryByRole('heading', { level: 1, name: 'Ready for work' })).toBeNull()
  },
}

const onlyAHub = (more: Partial<AppState> = {}) => at('/router', { computers: [LAPTOP], hubUses: [inUse()], ...more })
const mine = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('region', { name: 'My AI' }))

export const OnlyAHub: Story = {
  ...onlyAHub(),
  name: 'A person whose only AI is the hub of another person',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Sign in on Laptop')
    await expect(within(canvasElement).getByText('Sign in to Claude Code or Codex to start work. Work can also go through Mira’s hub once you choose it in What goes where.')).toBeVisible()
    await expect((await mine(canvasElement)).getByText('Choose a program')).toBeVisible()
    await expect(within(canvasElement).getByRole('button', { name: 'Issues, chats and tools: Default (Claude Code)' })).toBeVisible()
  },
}

const asked = (more: Partial<HubUse> = {}, routes: Record<string, SourceSetting> = {}) => page('/router', {
  setup: () => { localStorage.removeItem('legan.hubs.agreed'); update(s => ({ computers: [LAPTOP], hubs: [], hubUses: [inUse(more)], agentAccounts: [], agentRuns: [], computer: { ...s.computer, agent: 'claude', routes } })) },
  now: atClock(STORY_NOW), beforeEach: calling({}),
})
const CHATS = /^Issues, chats and tools: /
const THROUGH = /through .*hub/
const choose = async (canvasElement: HTMLElement, row: RegExp) => {
  const work = within(await within(canvasElement).findByRole('region', { name: 'What goes where' }))
  await userEvent.click(work.getByRole('button', { name: row }))
  await userEvent.click(await screen.findByRole('menuitemradio', { name: THROUGH }))
}
const question = (name = 'Use Mira’s hub?') => screen.findByRole('dialog', { name })

export const FirstPick: Story = {
  ...asked(),
  name: 'The question before another person’s hub is used the first time',
  play: async ({ canvasElement }) => {
    await choose(canvasElement, CHATS)
    const dialog = await question()
    await expect(dialog).toHaveTextContent('The hub’s owner can read what you send and what comes back, and can change the answers. Claude Code on your computer acts on those answers. Use only the hub of someone you would let work on your computer.')
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Use this hub' })).toBeVisible())
    await expect(getState().computer?.routes?.chat).toBeUndefined()
  },
}
export const FirstPickDark: Story = { ...FirstPick, globals: { theme: 'dark' } }

export const FirstPickNoThenYes: Story = {
  ...asked(),
  name: 'A no saves nothing and asks again, a yes counts for the next kind of work too',
  play: async ({ canvasElement }) => {
    await choose(canvasElement, CHATS)
    await userEvent.click(within(await question()).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(getState().computer?.routes).toEqual({})
    await expect(localStorage.getItem('legan.hubs.agreed')).toBeNull()
    await choose(canvasElement, CHATS)
    await userEvent.click(within(await question()).getByRole('button', { name: 'Use this hub' }))
    await waitFor(() => expect(getState().computer?.routes?.chat).toEqual(OF_MIRA))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await choose(canvasElement, /^Mail and Telegram: /)
    await waitFor(() => expect(getState().computer?.routes?.message).toEqual(OF_MIRA))
    await expect(screen.queryByRole('dialog')).toBeNull()
  },
}

export const NewInvitationAsksAgain: Story = {
  ...asked({ mark: 'guest_new' }, { chat: OF_MIRA }),
  name: 'After a new invitation the earlier choice doesn’t count, and the question comes again',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('button', { name: 'Issues, chats and tools: Default (Claude Code)' })
    await choose(canvasElement, CHATS)
    await expect(await question()).toBeInTheDocument()
    await expect(getState().computer?.routes?.chat).toEqual(OF_MIRA)
  },
}

export const FirstPickLongName: Story = {
  ...asked({ name: LONG }),
  name: 'Worst case, the question names a person with an unbroken name',
  play: async ({ canvasElement }) => {
    await choose(canvasElement, CHATS)
    const dialog = await question(`Use ${LONG}’s hub?`)
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Use this hub' })).toBeVisible())
    await expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth)
    await expect(cut(dialog)).toEqual([])
  },
}

const OF_LONG = `${LONG}’s hub`
const jobOn = (id: string, more: Partial<AgentRun>): AgentRun => ({ id, session: `session-${id}`, machine: 'laptop', agent: 'claude', state: 'done', createdAt: ago(30), ...more } as AgentRun)
export const WorstOnRouter: Story = {
  ...page('/router', {
    setup: () => update(s => ({ computers: [LAPTOP], hubs: [], hubUses: [inUse({ name: LONG })], agentAccounts: [], computer: { ...s.computer, agent: 'claude', routes: { document: OF_MIRA } }, agentRuns: [
      jobOn('set', { choice: { kind: 'document', source: 'claude/hub/guest_an', label: OF_LONG, reason: 'your_setting', computer: 'same_source' } }),
      jobOn('sent', { choice: { kind: 'chat', source: 'claude/hub/guest_an', label: OF_LONG, reason: 'sent_by_hand', computer: 'same_source' } }),
    ] })),
    now: atClock(STORY_NOW), beforeEach: calling({}),
  }),
  name: 'Worst case, Router names the hub of a person with an unbroken name',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Sign in on Laptop')
    await within(canvasElement).findByRole('region', { name: 'What goes where' })
    await fits(canvasElement)
  },
}

const phone = (id: string, title: string, text: RegExp): Story => ({
  ...inFrame(id, 320, title),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, (found: Document) => text.test(found.body.textContent!))
    await fits(doc)
  },
})
export const TeammatesOnAPhone: Story = phone('pages-router-shared-hub--teammates', 'Teammates on a phone', /an-macbook/)
export const LongNamesOnAPhone: Story = phone('pages-router-shared-hub--teammates-long-names', 'Teammates with long names on a phone', /without a readable name/)
export const LimitEditorOnAPhone: Story = phone('pages-router-shared-hub--limit-editor', 'The rows that change a limit, on a phone', /Save limit/)
export const LimitLongNamesOnAPhone: Story = phone('pages-router-shared-hub--limit-long-names', 'A limit with the longest name and numbers, on a phone', /Save limit/)
export const UsedLimitedOnAPhone: Story = phone('pages-router-shared-hub--used-limited', 'A reached limit on the hub of another person, on a phone', /higher limit/)
export const UsedOnAPhone: Story = phone('pages-router-shared-hub--used', 'The hub of another person on a phone', /What it offers/)
export const UsedLongNameOnAPhone: Story = phone('pages-router-shared-hub--used-long-name', 'The hub of a person with a long name on a phone', /to check the hub/)
export const OnlyAHubOnAPhone: Story = phone('pages-router-shared-hub--only-a-hub', 'A person whose only AI is the hub of another person, on a phone', /through Mira’s hub once you choose it/)
export const FirstPickLongNameOnAPhone: Story = {
  ...inFrame('pages-router-shared-hub--first-pick-long-name', 320, 'Worst case, the question on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-router-shared-hub--first-pick-long-name', (found: Document) => !!found.querySelector('.confirm-dialog'))
    const dialog = doc.querySelector('.confirm-dialog')!
    await expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth)
  },
}
export const WorstOnRouterOnAPhone: Story = phone('pages-router-shared-hub--worst-on-router', 'Worst case, Router with an unbroken name on a phone', /What happened/)

const GROK = 'grok' as AgentId
const picks: string[] = []
const grokBuild = (): Story => ({
  render: () => <OverlayHost><main style={{ padding: 24 }}><Button onClick={() => beforePick(null, () => { picks.push(GROK) }, { agent: GROK })}>Grok Build</Button></main></OverlayHost>,
  beforeEach: () => {
    const { computer, computers, agentRuns, workView } = getState()
    picks.length = 0
    update({ computer: { ...computer, agent: 'claude', routes: {} }, computers: [LAPTOP], agentRuns: [], workView: { ...workView, runWith: undefined } })
    return () => { update({ computer, computers, agentRuns, workView }) }
  },
})
const pressGrokBuild = (canvasElement: HTMLElement) => userEvent.click(within(canvasElement).getByRole('button', { name: 'Grok Build', hidden: true }))

export const FirstGrokBuild: Story = {
  ...grokBuild(),
  name: 'The question before Grok Build is used the first time',
  play: async ({ canvasElement }) => {
    await pressGrokBuild(canvasElement)
    const dialog = await question('Use Grok Build?')
    await expect(dialog).toHaveTextContent('Grok Build writes documents and works in chats.')
    await expect(dialog).toHaveTextContent('Under your own account, Grok Build sends xAI what you write, the conversation so far, the text that Legan adds, such as documents, issues and project notes, and the files it reads, with their names and pictures. It also sends details about the computer and the conversation, such as the operating system and the path of the work’s folder.')
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Use Grok Build' })).toBeVisible())
    await expect(picks).toEqual([])
  },
}
export const FirstGrokBuildDark: Story = { ...FirstGrokBuild, globals: { theme: 'dark' } }
export const FirstGrokBuildNoThenYes: Story = {
  ...grokBuild(),
  name: 'A no chooses nothing, a yes chooses Grok Build, and after its first work no question comes',
  play: async ({ canvasElement }) => {
    const answer = async (name: string) => {
      await pressGrokBuild(canvasElement)
      await userEvent.click(within(await question('Use Grok Build?')).getByRole('button', { name }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    }
    update({ agentRuns: [jobOn('a-teammates', { agent: GROK, machine: 'elsewhere' })] })
    await answer('Cancel')
    await expect(picks).toEqual([])
    await answer('Use Grok Build')
    await expect(picks).toEqual([GROK])
    update({ agentRuns: [jobOn('mine', { agent: GROK })] })
    await pressGrokBuild(canvasElement)
    await expect(picks).toEqual([GROK, GROK])
    await expect(screen.queryByRole('dialog')).toBeNull()
  },
}
export const FirstGrokBuildOnAPhone: Story = {
  ...inFrame('pages-router-shared-hub--first-grok-build', 360, 'The question before Grok Build, on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-router-shared-hub--first-grok-build', (found: Document) => !!found.querySelector('.confirm-dialog'))
    const dialog = doc.querySelector('.confirm-dialog')!
    await expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth)
  },
}
