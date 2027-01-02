import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AddressState, AgentAccount, AiSource, Computer, Hub } from '../../../../shared/index.ts'
import { OverlayHost } from '../../design-system/index.ts'
import { ApiError, api } from '../../lib/remote/index.ts'
import { getState, reset, update } from '../../lib/store.ts'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.ts'
import { frameReady, inFrame, pageParameters } from '../StoryPage.tsx'
import { Page } from './kit.tsx'
import { ComputerAccounts } from './accounts.tsx'
import { addressCalls } from './addressCalls.ts'
import './icons.ts'
import './settings.css'

const meta = {
  title: 'Pages/Settings accounts',
  id: 'pages-accounts',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

type Machines = ReturnType<typeof api>['machines']

const seen = '2026-12-18T03:29:00.000Z'
const STUDIO: Computer = {
  id: 'mach_studio', name: 'Studio Mac', os: 'macOS 16.2', status: 'online', lastSeenAt: seen, runnerVersion: '0.2.1', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }],
}
const CLAUDE: AgentAccount = {
  id: 'acct_claude', machine: STUDIO.id, agent: 'claude', method: 'claude.ai', plan: 'max', label: 't•••@k•••.com', person: 'p1', state: 'ready',
  connectedAt: '2026-12-01T09:00:00.000Z', checkedAt: seen, expiresAt: null,
}
const CODEX: AgentAccount = { ...CLAUDE, id: 'acct_codex', agent: 'codex', method: 'chatgpt', plan: 'plus', label: 'm•••@d•••.vn' }
const FOUND: AgentAccount = { ...CODEX, state: 'disconnected' }
const LONG = 'Máy tính của Nguyễn Thị Phương Thảo ở văn phòng Quận Bình Thạnh, tầng mười hai'

const shown = (accounts: AgentAccount[], computer: Partial<Computer> = {}, machines: Partial<Machines> = {}, aiSources: AiSource[] = [], hubs: Hub[] = []) => {
  const shownOn = { ...STUDIO, ...computer }
  return {
    beforeEach: [atClock(STORY_NOW), () => {
      reset()
      update({ computers: [shownOn, ...hubs.map(({ machine }) => ({ ...STUDIO, id: machine, name: 'Desktop' }))], agentAccounts: accounts, aiSources, hubs })
      const live = api().machines
      const before = { ...live }
      Object.assign(live, machines)
      return () => { Object.assign(live, before) }
    }],
    render: () => (
      <OverlayHost>
        <div className="s-panel" style={{ height: '100dvh', overflow: 'auto' }}>
          <Page title={shownOn.name}><ComputerAccounts computer={shownOn} /></Page>
        </div>
      </OverlayHost>
    ),
  }
}

const rowOf = (canvas: HTMLElement, label: RegExp) => within(within(canvas).getByText(label, { selector: '.setlist-label' }).closest<HTMLElement>('.setlist-row')!)

const stacked = async (canvas: HTMLElement) => {
  for (const row of canvas.querySelectorAll('.setlist-row')) {
    const boxes = [...row.querySelectorAll('.pc-line, .pc-run')]
      .filter(line => !line.parentElement!.closest('.pc-line, .pc-run'))
      .map(line => line.getBoundingClientRect())
    for (let i = 1; i < boxes.length; i++) await expect(boxes[i]!.top).toBeGreaterThanOrEqual(boxes[i - 1]!.bottom)
  }
}

export const ReadyAndFound: Story = {
  ...shown([CLAUDE, FOUND]),
  name: 'One account ready, one disconnected',
  play: async ({ canvasElement }) => {
    const claude = rowOf(canvasElement, /^Claude Code/)
    await expect(claude.getByText('Connected')).toBeVisible()
    await expect(claude.getByText('t•••@k•••.com')).toBeVisible()
    const codex = rowOf(canvasElement, /^Codex/)
    await expect(codex.getByText('Disconnected')).toBeVisible()
    await expect(codex.getByRole('button', { name: 'Connect Codex' })).toBeEnabled()
  },
}

export const SignedOutAndExpired: Story = {
  ...shown([{ ...CLAUDE, state: 'signed_out' }, { ...CODEX, state: 'expired' }]),
  name: 'Signed out, and expired',
  play: async ({ canvasElement }) => {
    await expect(rowOf(canvasElement, /^Claude Code/).getByRole('button', { name: 'Copy ~/.legan/bin/legan account login claude' })).toBeVisible()
    await expect(rowOf(canvasElement, /^Codex/).getByRole('button', { name: 'Copy ~/.legan/bin/legan account login codex' })).toBeVisible()
    await expect(within(canvasElement).queryByText('Connected')).toBeNull()
    await stacked(canvasElement)
  },
}

export const ChangedAndKey: Story = {
  ...shown([{ ...CLAUDE, state: 'changed' }, { ...CODEX, method: 'api_key', label: 'API key', plan: null }]),
  name: 'A different sign-in, and an API key',
  play: async ({ canvasElement }) => {
    const claude = rowOf(canvasElement, /^Claude Code/)
    await expect(claude.getByText('Different sign-in')).toBeVisible()
    await expect(claude.getByText('Now signed in as t•••@k•••.com. Connect it if Legan may use it.')).toBeVisible()
    await expect(claude.getByRole('button', { name: 'Connect Claude Code' })).toBeVisible()
    await expect(rowOf(canvasElement, /^Codex/).getByText('If another one replaces it, Legan can’t see such a change.')).toBeVisible()
    await stacked(canvasElement)
  },
}

const HOST = 'models.a-very-long-team-name.internal.example-company.net:8443'

export const ThroughAnAddress: Story = {
  ...shown([{ ...CLAUDE, method: 'oauth_token', label: 'Custom address', plan: null, person: null, address: { host: HOST, custom: true } }]),
  name: 'A custom address',
  play: async ({ canvasElement }) => {
    const claude = rowOf(canvasElement, /^Claude Code/)
    await expect(claude.getByText(`Custom address ${HOST}`)).toBeVisible()
    await expect(claude.getByText(/Whoever runs that address can read them\. Legan can’t see a plan behind it\.$/)).toBeVisible()
    await stacked(canvasElement)
  },
}

export const SignInThroughAnAddress: Story = {
  ...shown([{ ...CLAUDE, address: { host: HOST, custom: false } }]),
  name: 'A sign-in that goes through an address',
  play: async ({ canvasElement }) => {
    const claude = rowOf(canvasElement, /^Claude Code/)
    await expect(claude.getByText('t•••@k•••.com')).toBeVisible()
    await expect(claude.getByText(/^This sign-in goes through an address that you or your company set\./)).toBeVisible()
    await stacked(canvasElement)
  },
}

export const CodexThroughAnAddress: Story = {
  ...shown([CLAUDE, { ...CODEX, address: { host: 'ai.example.net', custom: false } }]),
  name: 'A sign-in of Codex that goes through an address',
  play: async ({ canvasElement }) => {
    const through = /^This sign-in goes through an address that you or your company set\./
    const codex = rowOf(canvasElement, /^Codex/)
    await expect(codex.getByText('m•••@d•••.vn')).toBeVisible()
    await expect(codex.getByText(through)).toBeVisible()
    await expect(rowOf(canvasElement, /^Claude Code/).queryByText(through)).toBeNull()
    await stacked(canvasElement)
  },
}

export const OwnProviderThroughAnAddress: Story = {
  ...shown([CLAUDE, { ...CODEX, method: 'own_provider', plan: null, label: 'own_provider', person: null, address: { host: 'ai.example.net', custom: false } }]),
  name: 'Codex with a provider of its own, at an address',
  play: async ({ canvasElement }) => {
    const codex = rowOf(canvasElement, /^Codex/)
    await expect(codex.getByText('Codex sends its requests to an address that you or your company set. Whoever runs that address can read them.')).toBeVisible()
    await expect(codex.queryByText(/sign-in goes through/)).toBeNull()
    await stacked(canvasElement)
  },
}

export const Unread: Story = {
  ...shown([{ ...CLAUDE, method: 'unread', label: 'unread', plan: null, person: null }]),
  name: 'An account Legan can’t read is on',
  play: async ({ canvasElement }) => {
    const claude = rowOf(canvasElement, /^Claude Code/)
    await expect(claude.getByText('Connected')).toBeVisible()
    await expect(claude.getByText('Account Legan can’t read')).toBeVisible()
    await expect(claude.getByRole('button', { name: 'Actions for the Claude Code account' })).toBeVisible()
  },
}

const withSwitch = (enabled: boolean): Pick<Story, 'beforeEach' | 'render'> => {
  const { beforeEach, render } = shown([CLAUDE, CODEX])
  return { render, beforeEach: [...beforeEach, () => update(s => ({ settings: { ...s.settings, features: { factory: { enabled } } } }))] }
}

export const AllOn: Story = {
  ...withSwitch(false),
  name: 'Signed-in accounts and a saved Factory setting show the accounts and no notice',
  play: async ({ canvasElement }) => {
    await expect(rowOf(canvasElement, /^Claude Code/).getByText('Connected')).toBeVisible()
    await expect(rowOf(canvasElement, /^Codex/).getByText('Connected')).toBeVisible()
    await expect(within(canvasElement).queryByText(/sign-in on your computers is on/)).toBeNull()
    await expect(within(canvasElement).queryByRole('button', { name: 'Dismiss' })).toBeNull()
  },
}

export const NoAccounts: Story = {
  ...shown([], { agents: [{ ...STUDIO.agents[0]!, problem: 'signed_out' }] }),
  name: 'No account found, and Codex is not installed',
  play: async ({ canvasElement }) => {
    const row = rowOf(canvasElement, /^No account found$/)
    await expect(row.getByText('Sign in on Studio Mac, and it shows here within a minute.')).toBeVisible()
    await expect(row.getByRole('button', { name: 'Copy ~/.legan/bin/legan account login claude' })).toBeVisible()
    await expect(row.queryByRole('button', { name: 'Copy ~/.legan/bin/legan account login codex' })).toBeNull()
    await expect(row.getByRole('link', { name: 'How to install Codex' })).toBeVisible()
  },
}

export const NoAgentsOnLinux: Story = {
  ...shown([], { name: 'Linux desktop', os: 'Ubuntu 24.04', runnerVersion: '0.3.0', agents: [{ id: 'grok', name: 'Grok Build', version: '', model: null, problem: 'missing' }] }),
  name: 'Account setup on Linux says how to install each of the three agents',
  play: async ({ canvasElement }) => {
    const row = rowOf(canvasElement, /^No account found$/)
    await expect(row.getByText('Get Claude Code, Codex or Grok Build working on Linux desktop, then sign in there.')).toBeVisible()
    for (const name of ['Claude Code', 'Codex']) await expect(row.getByRole('link', { name: `How to install ${name}` })).toBeVisible()
    await expect(row.getByText(/^Grok Build is not installed\. To install it, run on that computer:/)).toBeVisible()
    await expect(row.getByRole('button', { name: 'Copy curl -fsSL https://x.ai/cli/install.sh | bash' })).toBeVisible()
    await stacked(canvasElement)
  },
}

const HUB: Hub = { id: 'desk', machine: 'mach_desk', on: true, address: '100.64.0.9:47820', version: null, accounts: [{ id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }], callers: [{ join: 'j1', machine: STUDIO.id, name: 'Studio Mac', state: 'joined', refusal: null, lastUsedAt: null }] }
const OUT: Partial<Computer> = { agents: STUDIO.agents.map(agent => ({ ...agent, problem: 'signed_out' })) }

export const NoSignInNeeded: Story = {
  ...shown([], OUT, {}, [], [HUB]),
  name: 'No account here, but a hub works, so no sign-in is asked for',
  play: async ({ canvasElement }) => {
    const row = rowOf(canvasElement, /^No sign-in needed$/)
    await expect(row.getByText('Claude Code can use the hub on Desktop. An account you sign in to on Studio Mac shows here too.')).toBeVisible()
    await expect(within(canvasElement).queryByText('No account found')).toBeNull()
    await expect(row.queryByRole('button', { name: /account login/ })).toBeNull()
  },
}

export const SignedOutWithHub: Story = {
  ...shown([{ ...CLAUDE, state: 'signed_out' }], OUT, {}, [], [HUB]),
  name: 'An account is signed out, and a hub works meanwhile',
  play: async ({ canvasElement }) => {
    await expect(rowOf(canvasElement, /^Claude Code/).getByText('Claude Code can use the hub on Desktop, and needs no sign-in for it. To use this account again, sign in on Studio Mac.')).toBeVisible()
  },
}

export const Offline: Story = {
  ...shown([{ ...CLAUDE, state: 'unknown' }, FOUND], { status: 'offline' }),
  name: 'The computer is offline',
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getAllByText('Computer is offline')).toHaveLength(2)
    await expect(rowOf(canvasElement, /^Claude Code/).getByRole('button', { name: 'Actions for the Claude Code account' })).toBeVisible()
    await expect(rowOf(canvasElement, /^Codex/).queryByRole('button')).toBeNull()
  },
}

const asked: unknown[] = []

export const Connects: Story = {
  ...shown([CLAUDE, FOUND], {}, {
    connectAccount: async (machine, input) => {
      asked.push([machine, input])
      return { ...FOUND, state: 'ready', connectedAt: seen }
    },
  }),
  name: 'Connecting with the keyboard, focus moves to the menu that replaces the button',
  play: async ({ canvasElement }) => {
    asked.length = 0
    rowOf(canvasElement, /^Codex/).getByRole('button', { name: 'Connect Codex' }).focus()
    await userEvent.keyboard('{Enter}')
    const button = await rowOf(canvasElement, /^Codex/).findByRole('button', { name: 'Actions for the Codex account' })
    await waitFor(() => expect(button).toHaveFocus())
    await expect(rowOf(canvasElement, /^Codex/).getByText('Connected')).toBeVisible()
    await expect(asked).toEqual([[STUDIO.id, { agent: 'codex', method: 'chatgpt', label: 'm•••@d•••.vn', person: 'p1' }]])
  },
}

export const ConnectRefused: Story = {
  ...shown([CLAUDE, FOUND], {}, { connectAccount: async () => { throw new ApiError({ code: 'account_moved', status: 409 }) } }),
  name: 'The sign-in changed while connecting',
  play: async ({ canvasElement }) => {
    await userEvent.click(rowOf(canvasElement, /^Codex/).getByRole('button', { name: 'Connect Codex' }))
    await waitFor(() => expect(screen.getByText(/The sign-in on Studio Mac changed\./)).toBeVisible())
    await waitFor(() => expect(rowOf(canvasElement, /^Codex/).getByRole('button', { name: 'Connect Codex' })).toBeEnabled())
  },
}

export const Disconnects: Story = {
  ...shown([CLAUDE, FOUND], {}, { disconnectAccount: async () => {} }),
  name: 'Disconnecting asks first, focus moves to Connect, and a newer record wins',
  play: async ({ canvasElement }) => {
    await userEvent.click(rowOf(canvasElement, /^Claude Code/).getByRole('button', { name: 'Actions for the Claude Code account' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Disconnect account' }))
    const dialog = within(await screen.findByRole('alertdialog', { name: 'Disconnect Claude Code on Studio Mac?' }))
    await expect(dialog.getByText(/Claude Code stays signed in on the computer/)).toBeInTheDocument()
    await userEvent.click(dialog.getByRole('button', { name: 'Disconnect account' }))
    await expect(await rowOf(canvasElement, /^Claude Code/).findByText('Disconnected')).toBeVisible()
    await waitFor(() => expect(rowOf(canvasElement, /^Claude Code/).getByRole('button', { name: 'Connect Claude Code' })).toHaveFocus())
    update({ agentAccounts: getState().agentAccounts!.map(a => a.id === CLAUDE.id ? { ...a, state: 'signed_out' } : a) })
    await expect(await rowOf(canvasElement, /^Claude Code/).findByText('Signed out')).toBeVisible()
  },
}

export const WorstCase: Story = {
  ...shown([
    { ...CLAUDE, state: 'changed', plan: 'enterprise_education_unlimited', label: 'Đ•••@quanlyduantruyenthongvanhoanghethuat•••.international' },
    { ...CODEX, state: 'expired', method: 'api_key_helper', label: 'API key from a script', plan: null },
  ], { name: LONG }),
  name: 'Long names and labels',
}

export const WorstCaseAt320: Story = {
  ...inFrame('pages-accounts--worst-case', 320, 'Accounts at 320'),
  name: 'At 320 long names and labels stay inside the page',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-accounts--worst-case', found => found.querySelectorAll('.setlist-row').length === 2)
    for (const el of doc.querySelectorAll('.setlist-row *')) {
      if (el.closest('.sr-only')) continue
      const row = el.closest('.setlist-row')!.getBoundingClientRect()
      await expect(el.getBoundingClientRect().right, `${el.className} ends inside its row`).toBeLessThanOrEqual(row.right + 1)
    }
    await expect(doc.querySelector('.s-panel')!.scrollWidth).toBeLessThanOrEqual(doc.querySelector('.s-panel')!.clientWidth)
  },
}

export const FixesAt320: Story = {
  ...inFrame('pages-accounts--signed-out-and-expired', 320, 'Accounts to fix at 320'),
  name: 'At 320 the state comes before the command that fixes it',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-accounts--signed-out-and-expired', found => found.querySelectorAll('.setlist-row').length === 2)
    for (const row of doc.querySelectorAll('.setlist-row')) {
      const box = (selector: string) => row.querySelector(selector)!.getBoundingClientRect()
      await expect(box('.pc-state').top).toBeGreaterThanOrEqual(box('.setlist-label').bottom)
      await expect(box('.setlist-note').top).toBeGreaterThanOrEqual(box('.pc-state').bottom)
      await expect(box('.pc-line').left).toBe(box('.setlist-label').left)
    }
  },
}

const PAID: AiSource = { id: 'asrc_paid', machine: STUDIO.id, agent: 'claude', name: 'Team gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', source: 'asrc_paid/1', state: 'ready' }
const LOCAL: AiSource = { ...PAID, id: 'asrc_local', name: 'Small model', kind: 'local', host: '127.0.0.1:11434', model: 'small-model', source: 'asrc_local/1' }

export const AddressesSayWhatTheyCost: Story = {
  ...shown([CLAUDE], {}, {}, [PAID, LOCAL]),
  name: 'An address with a key can cost money for each use',
  play: async ({ canvasElement }) => {
    const add = rowOf(canvasElement, /^Add an address or change one/)
    await expect(add.getByRole('button', { name: 'Copy ~/.legan/bin/legan source add' })).toBeVisible()
    const paid = rowOf(canvasElement, /^Team gateway/)
    await expect(paid.getByText(/^Can cost money for each use\./)).toBeVisible()
    await expect(paid.getByText(/ai\.example\.net, big-model/)).toBeVisible()
    const local = rowOf(canvasElement, /^Small model/)
    await expect(local.getByText(/^Runs on Studio Mac\./)).toBeVisible()
    await expect(local.queryByText(/cost money/i)).toBeNull()
    await expect(within(canvasElement).getByText(/Whoever runs an address can read/)).toBeVisible()
    await stacked(canvasElement)
  },
}

export const CodexOnAnAddressOrAProvider: Story = {
  ...shown([{ ...CODEX, method: 'own_provider', plan: null, label: 'Own provider in Codex’s settings' }], {}, {}, [{ ...PAID, agent: 'codex', model: 'open-models/big-model:free' }]),
  name: 'Codex with a provider of its own, and an address for Codex',
  play: async ({ canvasElement }) => {
    const own = rowOf(canvasElement, /^Codex/)
    await expect(own.getByText('Connected')).toBeVisible()
    await expect(own.getByText('Own provider in Codex’s settings')).toBeVisible()
    await expect(own.queryByText('Token set on this computer')).toBeNull()
    await expect(own.getByText(/To build with Codex, sign in to it/)).toBeVisible()
    const address = rowOf(canvasElement, /^Team gateway/)
    await expect(address.getByText('ai.example.net, open-models/big-model:free, works with Codex')).toBeVisible()
    await expect(address.getByText(/^Can cost money for each use\./)).toBeVisible()
    await expect(address.getByText(/Responses API/)).toBeVisible()
    await stacked(canvasElement)
  },
}

const turned = fn(async () => {})

export const AddressesThatCannotWork: Story = {
  ...shown([CLAUDE], {}, { setSource: turned }, [{ ...PAID, state: 'key_refused' }, { ...LOCAL, state: 'off' }, { ...PAID, id: 'asrc_long', name: LONG, state: 'company_settings' }]),
  name: 'A refused key, an address that is off, and one that company settings block',
  play: async ({ canvasElement }) => {
    turned.mockClear()
    await expect(rowOf(canvasElement, /^Team gateway/).getByText('Key refused')).toBeVisible()
    await expect(within(canvasElement).getByText(/Company settings on this computer decide/)).toBeVisible()
    await stacked(canvasElement)
    await userEvent.click(rowOf(canvasElement, /^Small model/).getByRole('button', { name: 'Actions for Small model' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Turn on' }))
    await waitFor(() => expect(turned).toHaveBeenCalledWith(STUDIO.id, 'asrc_local', true))
  },
}

const pressed = fn(async (_machine: string, _source: string) => {})
const NAS: AiSource = { ...PAID, id: 'asrc_near', name: 'Attic model', host: 'attic.kestrel-net.ts.net' }
const OPEN = 'This address is open to the whole internet. If you don’t want that, turn off Funnel for it in Tailscale.'
const placed = (text: string, more: Partial<AddressState> = {}): AddressState => ({ source: NAS.id, text, warning: null, mayCheck: true, check: null, ...more })
const MINE = 'It’s on attic, a device of yours in Tailscale.'
const ANSWERS = 'A server answers Studio Mac at attic.kestrel-net.ts.net. Legan sent it no key, so it doesn’t know if yours works.'
const checked = (text: string, state: 'fails' | 'answers' | 'late' = 'fails') => placed(MINE, { check: { state, text, at: state === 'late' ? null : STORY_NOW } })
let answers: AddressState[] = []

const withAddress = (title: string, first: AddressState, play: Story['play'], source: AiSource = NAS): Story => {
  const story = shown([CLAUDE], {}, {}, [source])
  return {
    ...story,
    name: title,
    beforeEach: [...story.beforeEach, () => {
      const before = { ...addressCalls }
      answers = [first]
      pressed.mockReset()
      Object.assign(addressCalls, { read: async () => answers, check: pressed })
      return () => { Object.assign(addressCalls, before) }
    }],
    play,
  }
}

const says = (title: string, state: AddressState, ...texts: string[]) => withAddress(title, state, async ({ canvasElement }) => {
  const row = rowOf(canvasElement, /^Attic model/)
  for (const text of [state.text ?? '', ...texts].filter(Boolean)) await expect(await row.findByText(text, { exact: false })).toBeVisible()
  if (state.mayCheck) await expect(row.getByRole('button', { name: 'Check address of Attic model' })).toBeEnabled()
  else await expect(row.queryByRole('button', { name: /^Check address/ })).toBeNull()
  await expect(pressed).not.toHaveBeenCalled()
  await stacked(canvasElement)
})
const fails = (title: string, text: string) => says(title, checked(text), text, 'Checked just now.')

export const AddressOnADevice: Story = says('An address on a device of the person', placed(MINE))
export const AddressOpenToTheInternet: Story = says('An address that Funnel opens to the internet', placed('It’s on Studio Mac.', { warning: OPEN }), OPEN)
export const AddressWhileOffline: Story = says('An address of a computer that is offline', placed(MINE, { mayCheck: false }))
export const AddressOnNoDevice: Story = says('An address on none of the person’s devices', placed('It’s on none of your own devices in Tailscale.'))
export const AddressNameFails: Story = fails('An address whose name is not found', 'Studio Mac can’t find the name attic.kestrel-net.ts.net. Check the address.')
export const AddressConnectionFails: Story = fails('An address that can’t be connected to', 'Studio Mac finds attic.kestrel-net.ts.net but can’t connect. Check that the model server runs and that no firewall blocks it.')
export const AddressCertificateFails: Story = fails('An address whose certificate isn’t valid', 'Studio Mac connects to attic.kestrel-net.ts.net, but its certificate isn’t valid there. Renew it, or use the name it was made for.')

export const AddressOfALocalModel: Story = withAddress('A local model says once where it runs, and can be checked', { ...placed(''), source: LOCAL.id, text: null, warning: OPEN }, async ({ canvasElement }) => {
  const row = rowOf(canvasElement, /^Small model/)
  await expect(await row.findByText(OPEN)).toBeVisible()
  await expect(row.getAllByText(/on Studio Mac/)).toHaveLength(1)
  await expect(row.getByRole('button', { name: 'Check address of Small model' })).toBeEnabled()
  answers = [{ ...answers[0]!, warning: null }]
  window.dispatchEvent(new Event('focus'))
  await waitFor(() => expect(row.queryByText(OPEN)).toBeNull())
  await stacked(canvasElement)
}, LOCAL)

export const AddressNoLongerInUse: Story = withAddress('A page left open drops the lines of an address that Legan no longer uses', checked(ANSWERS, 'answers'), async ({ canvasElement }) => {
  const row = rowOf(canvasElement, /^Attic model/)
  await expect(await row.findByText(MINE)).toBeVisible()
  pressed.mockImplementation(async () => {
    answers = []
    throw new Error('404')
  })
  await userEvent.click(row.getByRole('button', { name: 'Check address of Attic model' }))
  await waitFor(() => expect(row.queryByRole('button', { name: /^Check address/ })).toBeNull())
  await expect(row.queryByText(MINE)).toBeNull()
  await expect(row.queryByText(ANSWERS, { exact: false })).toBeNull()
  await stacked(canvasElement)
})

export const AddressChecked: Story = withAddress('An address is checked only after the press', placed(MINE), async ({ canvasElement }) => {
  const row = rowOf(canvasElement, /^Attic model/)
  const button = await row.findByRole('button', { name: 'Check address of Attic model' })
  await expect(pressed).not.toHaveBeenCalled()
  pressed.mockImplementation(async () => { answers = [placed(MINE, { check: { state: 'checking', text: 'Studio Mac is checking it.', at: null } })] })
  await userEvent.click(button)
  await expect(pressed.mock.calls).toEqual([[STUDIO.id, NAS.id]])
  await expect(await row.findByText('Studio Mac is checking it.')).toBeVisible()
  await expect(button).toBeDisabled()
  answers = [checked(ANSWERS, 'answers')]
  await expect(await row.findByText(ANSWERS, { exact: false }, { timeout: 5000 })).toBeVisible()
  await expect(button).toBeEnabled()
  await expect(pressed).toHaveBeenCalledOnce()
})
