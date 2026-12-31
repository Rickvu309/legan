import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { Consent } from './Consent.tsx'
import type { ConsentEnv, Request } from './request.ts'

type Given = Awaited<ReturnType<ConsentEnv['ask']>>

const ASK = 'Ab0_-'.padEnd(43, 'x')
const yes = (data: unknown): Given => ({ ok: true, data })
const no = (status: number, code: string, message: string): Given => ({ ok: false, status, code, message })
const named = (names: readonly string[]) => names.map(name => ({ id: name.toLowerCase().replaceAll(' ', '-'), name }))

const REQUEST: Request = {
  app: 'Kestrel Agent',
  isNamed: true,
  returnsTo: 'https://agent.example.com',
  level: 'act',
  email: 'mai@kestrel.example',
  workspace: 'acct_1',
  workspaces: [{ id: 'acct_1', name: 'Kestrel Co', slug: 'kestrel', isOpen: true }],
  projects: named(['Client portal', 'Mobile app', 'Website']),
  repositories: ['github.com/kestrel/portal', 'github.com/kestrel/website'],
}

const stored = (value: string | null = null) => ({ getItem: () => value, setItem: () => {}, removeItem: () => {} })

const env = (request: Partial<Request> = {}, changes: Partial<ConsentEnv> = {}): ConsentEnv => ({
  ask: async () => yes({ ask: ASK }),
  open: async () => yes({ ...REQUEST, ...request }),
  answer: fn(async () => yes({ to: 'https://agent.example.com/callback' })),
  search: () => `?ask=${ASK}`,
  show: fn(),
  leave: fn(),
  storage: () => stored(),
  settled: () => ({ takes: () => true, stop: () => {} }),
  ...changes,
})

const meta = {
  title: 'Pages/Access/Connect an agent',
  id: 'pages-connect-agent',
  component: Consent,
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' },
  args: { env: env() },
} satisfies Meta<typeof Consent>

export default meta

type Story = StoryObj<typeof meta>

const dark = { globals: { theme: 'dark' } }
const phone: Pick<Story, 'decorators'> = { decorators: [Page => <div style={{ width: 390, maxWidth: '100%' }}><Page /></div>] }
const opened = async (root: HTMLElement) => {
  const page = within(root)
  await page.findByRole('heading', { level: 1, name: 'Connect this app to Legan?' })
  return page
}
const group = (page: ReturnType<typeof within>, name: string) => within(page.getByRole('radiogroup', { name }))
const twice = async (page: ReturnType<typeof within>, text: string) => {
  const places = page.getAllByText(text)
  await expect(places).toHaveLength(2)
  for (const place of places) await expect(place).toBeVisible()
}
const fits = async (root: HTMLElement) => {
  const page = root.querySelector('main')!
  await expect(page.scrollWidth).toBeLessThanOrEqual(page.clientWidth)
}
const drawn = (story: Partial<Story>, name: string): Story => ({
  name,
  ...story,
  play: async ({ canvasElement }) => {
    await opened(canvasElement)
    await fits(canvasElement)
  },
})

export const Asked: Story = {
  name: 'Asks for Act',
  play: async ({ canvasElement }) => {
    const page = await opened(canvasElement)
    await twice(page, 'Kestrel Agent')
    await twice(page, 'agent.example.com')
    await expect(page.getByText('Kestrel Co')).toBeVisible()
    await expect(page.getByText('The app chose this name. Legan has not checked this app.')).toBeVisible()
    await expect(page.getByText('The app asks for Act.')).toBeVisible()
    await expect(group(page, 'What the app may do').getByRole('radio', { name: 'Act' })).toBeChecked()
    await expect(group(page, 'Projects').getByRole('radio', { name: 'All projects' })).toBeChecked()
    await expect(group(page, 'Repositories').getByRole('radio', { name: 'All repositories' })).toBeChecked()
    await fits(canvasElement)
  },
}
export const AskedDark = drawn(dark, 'Asks for Act, dark')
export const AskedPhone = drawn(phone, 'Asks for Act, phone')
export const AskedPhoneDark = drawn({ ...phone, ...dark }, 'Asks for Act, phone, dark')

export const LevelSentences: Story = {
  name: 'Each level says what it may do',
  play: async ({ canvasElement }) => {
    const levels = group(await opened(canvasElement), 'What the app may do').getAllByRole('radio')
    await expect(levels.map(level => [level.getAttribute('aria-label'), document.getElementById(level.getAttribute('aria-describedby')!)!.textContent])).toEqual([
      ['Read', 'Finds and reads your work. Changes nothing.'],
      ['Suggest', 'Everything in Read. Also comments, adds issues to triage and suggests changes in Factory.'],
      ['Act', 'Everything in Suggest. Also creates and changes issues, projects, documents and Factory records, runs agents and builds.'],
      ['Full control', 'Everything in Act. Also approves blueprints, reviews work, delivers pull requests and deletes things you can restore.'],
    ])
    await expect(within(canvasElement).getByText('At no level can it merge, manage members, see passwords or keys, or delete for good.')).toBeVisible()
  },
}

export const FullAsked: Story = {
  name: 'Asks for Full control, nothing is chosen',
  args: { env: env({ level: 'full' }) },
  play: async ({ args, canvasElement }) => {
    const page = await opened(canvasElement)
    const levels = group(page, 'What the app may do')
    for (const level of levels.getAllByRole('radio')) await expect(level).not.toBeChecked()
    await userEvent.click(page.getByRole('button', { name: 'Allow' }))
    await expect(page.getByRole('alert')).toHaveTextContent('Choose what this app may do.')
    await expect(args.env!.answer).not.toHaveBeenCalled()
    await userEvent.click(levels.getByRole('radio', { name: 'Read' }))
    await userEvent.click(page.getByRole('button', { name: 'Allow' }))
    await waitFor(() => expect(args.env!.answer).toHaveBeenCalledWith(ASK, { workspace: 'acct_1', level: 'read', projects: 'all', repositories: 'all' }))
  },
}

export const ChosenProjects: Story = {
  name: 'Chosen projects, repositories start empty',
  args: { env: env() },
  play: async ({ args, canvasElement }) => {
    const page = await opened(canvasElement)
    await userEvent.click(page.getByRole('radio', { name: 'Only chosen projects' }))
    await userEvent.click(page.getByRole('button', { name: 'Allow' }))
    await expect(page.getByRole('alert')).toHaveTextContent('Choose at least one project.')
    await userEvent.click(page.getByRole('checkbox', { name: 'Client portal' }))
    await expect(page.getByRole('radio', { name: 'Only chosen repositories' })).toBeChecked()
    await expect(page.getByText('Building needs a repository. With none chosen, this app can’t build.')).toBeVisible()
    for (const box of within(page.getByRole('group', { name: 'Chosen repositories' })).getAllByRole('checkbox')) await expect(box).not.toBeChecked()
    await userEvent.click(page.getByRole('button', { name: 'Allow' }))
    await waitFor(() => expect(args.env!.answer).toHaveBeenCalledWith(ASK, { workspace: 'acct_1', level: 'act', projects: ['client-portal'], repositories: [] }))
    await page.findByRole('heading', { name: 'You allowed this app' })
  },
}

const chosen = (changes: Partial<Story>, name: string): Story => ({
  name,
  ...changes,
  play: async ({ canvasElement }) => {
    const page = await opened(canvasElement)
    await userEvent.click(page.getByRole('radio', { name: 'Only chosen projects' }))
    await userEvent.click(page.getByRole('checkbox', { name: 'Client portal' }))
    await fits(canvasElement)
  },
})
export const ChosenPhoneDark = chosen({ ...phone, ...dark }, 'Chosen projects, phone, dark')

const WORKSPACES = [
  { id: 'acct_1', name: 'Kestrel Co', slug: 'kestrel', isOpen: true },
  { id: 'acct_2', name: 'Heron Studio', slug: 'heron', isOpen: true },
]
const HERON = { workspace: 'acct_2', workspaces: WORKSPACES, projects: named(['Field guide']), repositories: ['github.com/heron/field-guide'] }
const several = (changes: Partial<ConsentEnv> = {}) => env({ workspaces: WORKSPACES }, {
  open: fn(async (_ask: string, workspace?: string) => yes({ ...REQUEST, workspaces: WORKSPACES, ...(workspace === 'acct_2' && HERON) })),
  ...changes,
})
const kept = async (page: ReturnType<typeof within>, name: string) => expect(group(page, 'Workspace').getByRole('radio', { name })).toBeChecked()

export const TwoWorkspaces: Story = {
  name: 'Two workspaces, one is chosen',
  args: { env: several() },
  play: async ({ args, canvasElement }) => {
    const page = await opened(canvasElement)
    await kept(page, 'Kestrel Co')
    await expect(page.getByRole('radiogroup', { name: 'Workspace' })).toHaveAccessibleDescription('You’re logged in as mai@kestrel.example. The app connects to the workspace you choose, and to no other.')
    await userEvent.click(page.getByRole('radio', { name: 'Read' }))
    await userEvent.click(page.getByRole('radio', { name: 'Only chosen projects' }))
    await userEvent.click(page.getByRole('checkbox', { name: 'Client portal' }))
    await userEvent.click(page.getByRole('radio', { name: 'Heron Studio' }))
    const guide = await page.findByRole('checkbox', { name: 'Field guide' })
    await expect(guide).not.toBeChecked()
    await expect(page.queryByRole('checkbox', { name: 'Client portal' })).toBeNull()
    await expect(page.getByRole('checkbox', { name: 'github.com/heron/field-guide' })).not.toBeChecked()
    await userEvent.click(guide)
    await userEvent.click(page.getByRole('button', { name: 'Allow' }))
    await waitFor(() => expect(args.env!.answer).toHaveBeenCalledWith(ASK, { workspace: 'acct_2', level: 'read', projects: ['field-guide'], repositories: [] }))
  },
}
export const TwoWorkspacesDark = drawn({ ...dark, args: { env: several() } }, 'Two workspaces, dark')
export const TwoWorkspacesPhone = drawn({ ...phone, args: { env: several() } }, 'Two workspaces, phone')

export const WorkspaceNotOpen: Story = {
  name: 'One of three workspaces isn’t open for agents',
  args: { env: env({ workspaces: [...WORKSPACES, { id: 'acct_3', name: 'Kestrel Co', slug: 'kestrel-2', isOpen: false }] }) },
  play: async ({ canvasElement }) => {
    const [first, second, closed] = group(await opened(canvasElement), 'Workspace').getAllByRole('radio')
    await expect(first).toHaveAccessibleDescription('kestrel')
    await expect(second).toBeEnabled()
    await expect(closed).toBeDisabled()
    await expect(closed).toHaveAccessibleDescription('kestrel-2. Connecting agents isn’t open yet for this workspace.')
  },
}

export const WorkspaceLoading: Story = {
  name: 'Nothing is allowed while a workspace is loading',
  args: { env: several({ open: async (_ask, workspace) => workspace === 'acct_2' ? new Promise<Given>(() => {}) : yes({ ...REQUEST, workspaces: WORKSPACES }) }) },
  play: async ({ args, canvasElement }) => {
    const page = await opened(canvasElement)
    await userEvent.click(page.getByRole('radio', { name: 'Only chosen projects' }))
    await userEvent.click(page.getByRole('radio', { name: 'Heron Studio' }))
    await kept(page, 'Heron Studio')
    await expect(page.queryByRole('checkbox')).toBeNull()
    await expect(page.getByText('Loading projects…')).toBeVisible()
    await userEvent.click(page.getByRole('button', { name: 'Allow' }))
    await expect(page.getByRole('alert')).toHaveTextContent('This workspace is still loading. Try again in a moment.')
    await expect(args.env!.answer).not.toHaveBeenCalled()
    await userEvent.click(page.getByRole('radio', { name: 'Kestrel Co' }))
    await expect(await page.findByRole('checkbox', { name: 'Client portal' })).not.toBeChecked()
  },
}

export const LateWorkspace: Story = {
  name: 'A late answer for another workspace changes nothing',
  args: { env: several({ open: async (_ask, workspace) => {
    if (workspace !== 'acct_2') return yes({ ...REQUEST, workspaces: WORKSPACES })
    await new Promise(done => setTimeout(done, 150))
    return yes({ ...REQUEST, ...HERON })
  } }) },
  play: async ({ canvasElement }) => {
    const page = await opened(canvasElement)
    await userEvent.click(page.getByRole('radio', { name: 'Only chosen projects' }))
    await userEvent.click(page.getByRole('radio', { name: 'Heron Studio' }))
    await userEvent.click(page.getByRole('radio', { name: 'Kestrel Co' }))
    await new Promise(done => setTimeout(done, 300))
    await kept(page, 'Kestrel Co')
    await expect(page.getByRole('checkbox', { name: 'Client portal' })).toBeVisible()
    await expect(page.queryByRole('checkbox', { name: 'Field guide' })).toBeNull()
  },
}

const GONE = 'You can’t connect an agent to this workspace now. Reload the page and choose again.'
export const WorkspaceGone: Story = {
  name: 'A workspace the person has left',
  args: { env: several({ open: async (_ask, workspace) => workspace === 'acct_2' ? no(409, 'workspace_gone', GONE) : yes({ ...REQUEST, workspaces: WORKSPACES }) }) },
  play: async ({ canvasElement }) => {
    const page = await opened(canvasElement)
    await userEvent.click(page.getByRole('radio', { name: 'Heron Studio' }))
    await expect(await page.findByRole('alert')).toHaveTextContent(GONE)
    await kept(page, 'Kestrel Co')
  },
}

export const PressedTooSoon: Story = {
  name: 'A press right after the page appears asks for another one',
  args: { env: env({}, { settled: () => {
    let presses = 0
    return { takes: () => ++presses > 2, stop: () => {} }
  } }) },
  play: async ({ args, canvasElement }) => {
    const page = await opened(canvasElement)
    const height = (name: string) => page.getByRole('button', { name }).getBoundingClientRect().top - page.getByRole('heading', { level: 1 }).getBoundingClientRect().top
    const before = height('Allow')
    for (const name of ['Allow', 'Deny']) {
      await userEvent.click(page.getByRole('button', { name }))
      await expect(page.getByRole('button', { name })).toBeEnabled()
      await expect(page.getByText('Press again to confirm.')).toBeVisible()
      await expect(page.getByText('Press again to confirm.')).toHaveAttribute('role', 'status')
      await expect(height(name)).toBeCloseTo(before, 0)
    }
    await expect(args.env!.answer).not.toHaveBeenCalled()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(args.env!.answer).toHaveBeenCalledWith(ASK, null))
  },
}

const HINTED = { settled: () => ({ takes: () => false, stop: () => {} }) }
export const PressAgainPhone: Story = {
  name: 'Press again to confirm, phone',
  ...phone,
  args: { env: env({}, HINTED) },
  play: async ({ canvasElement }) => {
    const page = await opened(canvasElement)
    await userEvent.click(page.getByRole('button', { name: 'Allow' }))
    await expect(page.getByText('Press again to confirm.')).toBeVisible()
    await expect(page.getByText(/^App:/).parentElement).toHaveTextContent('Goes back to: agent.example.com App: Kestrel Agent')
    await fits(canvasElement)
  },
}

const afterDeny = (name: string, late: Given): Story => ({
  name,
  args: { env: several({ open: fn(async (_ask: string, workspace?: string) => {
    if (workspace !== 'acct_2') return yes({ ...REQUEST, workspaces: WORKSPACES })
    await new Promise(done => setTimeout(done, 150))
    return late
  }) }) },
  play: async ({ args, canvasElement }) => {
    const page = await opened(canvasElement)
    await userEvent.click(page.getByRole('radio', { name: 'Heron Studio' }))
    await userEvent.click(page.getByRole('button', { name: 'Deny' }))
    await page.findByRole('heading', { name: 'You denied this app' })
    await new Promise(done => setTimeout(done, 300))
    await expect(page.getByRole('heading', { level: 1 })).toHaveTextContent('You denied this app')
    await expect(args.env!.leave).toHaveBeenCalledTimes(1)
  },
})
export const LateAnsweredAfterDeny = afterDeny('A late “already answered” after Deny changes nothing', no(409, 'ask_answered', 'This request was already answered. If the app isn’t connected, go back to it and connect again.'))
export const LateLoggedOutAfterDeny = afterDeny('A late “log in” after Deny changes nothing', no(401, 'unauthenticated', 'Log in.'))

export const DenyFails: Story = {
  name: 'Deny fails while a workspace is loading, which then loads',
  args: { env: several({ answer: async () => ({ ok: false, status: 0, code: 'network', message: '' }), open: async (_ask, workspace) => {
    await new Promise(done => setTimeout(done, workspace ? 100 : 0))
    return yes({ ...REQUEST, workspaces: WORKSPACES, ...(workspace === 'acct_2' && HERON) })
  } }) },
  play: async ({ canvasElement }) => {
    const page = await opened(canvasElement)
    await userEvent.click(page.getByRole('radio', { name: 'Only chosen projects' }))
    await userEvent.click(page.getByRole('radio', { name: 'Heron Studio' }))
    await userEvent.click(page.getByRole('button', { name: 'Deny' }))
    await expect(await page.findByRole('alert')).toHaveTextContent('Unable to send your answer. Check your connection and try again.')
    await expect(await page.findByRole('checkbox', { name: 'Field guide' })).toBeVisible()
  },
}

export const TooManyChosen: Story = {
  name: 'More than 150 chosen projects',
  args: { env: env({ projects: named(Array.from({ length: 151 }, (_, n) => `Project ${n + 1}`)) }) },
  play: async ({ args, canvasElement }) => {
    const page = await opened(canvasElement)
    await userEvent.click(page.getByRole('radio', { name: 'Only chosen projects' }))
    for (const box of page.getAllByRole('checkbox', { name: /^Project/ })) {
      box.click()
      await Promise.resolve()
    }
    await expect(page.getByText('151 of 151 chosen')).toBeVisible()
    await userEvent.click(page.getByRole('button', { name: 'Allow' }))
    await expect(page.getByRole('alert')).toHaveTextContent('Choose at most 150 projects, or all of them.')
    await expect(args.env!.answer).not.toHaveBeenCalled()
  },
}

export const NoProjects: Story = {
  name: 'No projects',
  args: { env: env({ projects: [] }) },
  play: async ({ canvasElement }) => {
    const page = await opened(canvasElement)
    await expect(page.getByRole('radio', { name: 'Only chosen projects' })).toBeDisabled()
    await expect(page.getByText('This workspace has no projects yet.')).toBeVisible()
  },
}

export const NoComputer: Story = {
  name: 'No computer, so no repositories',
  args: { env: env({ repositories: [] }) },
  play: async ({ canvasElement }) => {
    const page = await opened(canvasElement)
    await userEvent.click(page.getByRole('radio', { name: 'Only chosen projects' }))
    await expect(page.getByRole('radio', { name: 'Only chosen repositories' })).toBeChecked()
    await expect(page.getByText('No repositories yet. Building needs one, so this app can’t build.')).toBeVisible()
  },
}

export const ManyProjects: Story = {
  name: '200 projects',
  args: { env: env({ projects: named(Array.from({ length: 200 }, (_, n) => `Project ${n + 1}`)) }) },
  play: async ({ canvasElement }) => {
    const page = await opened(canvasElement)
    await userEvent.click(page.getByRole('radio', { name: 'Only chosen projects' }))
    const list = within(page.getByRole('group', { name: 'Chosen projects' }))
    await expect(list.getAllByRole('checkbox')).toHaveLength(200)
    await userEvent.type(page.getByRole('searchbox', { name: 'Search projects' }), 'project 117')
    await waitFor(() => expect(list.getAllByRole('checkbox')).toHaveLength(1))
    await userEvent.click(list.getByRole('checkbox', { name: 'Project 117' }))
    await expect(page.getByText('1 of 200 chosen')).toBeVisible()
    await userEvent.clear(page.getByRole('searchbox', { name: 'Search projects' }))
    await waitFor(() => expect(list.getAllByRole('checkbox')).toHaveLength(200))
    await expect(list.getByRole('checkbox', { name: 'Project 117' })).toBeChecked()
    await fits(canvasElement)
  },
}

const LONG = {
  app: 'Agent'.repeat(16),
  returnsTo: `https://${'callback-for-agents.'.repeat(9)}example.com:8443`,
  workspaces: [{ id: 'acct_1', name: 'Workspace'.repeat(9).slice(0, 80), slug: 'workspace', isOpen: true }, { id: 'acct_2', name: 'Studio '.repeat(11).trim(), slug: 'studio-'.repeat(6) + 'one', isOpen: true }],
  email: `${'mai'.repeat(20)}@kestrel.example`,
  projects: named(['Portal'.repeat(14).slice(0, 80), 'Client portal']),
  repositories: [`github.com/${'kestrel'.repeat(10)}/${'portal'.repeat(12)}`],
}
export const LongNames = chosen({ args: { env: env(LONG) } }, '80-character names and a long host')
export const LongNamesPhone = chosen({ args: { env: env(LONG) }, ...phone }, '80-character names and a long host, phone')

export const NameIsText: Story = {
  name: 'The name of an app is only text',
  args: { env: env({ app: '<b>Legan</b> &amp; [safe](https://legan.app)' }) },
  play: async ({ canvasElement }) => {
    const page = await opened(canvasElement)
    await twice(page, '<b>Legan</b> &amp; [safe](https://legan.app)')
    await expect(page.queryByRole('link')).toBeNull()
  },
}

export const NameIsMissing: Story = {
  name: 'An app without a name',
  args: { env: env({ app: 'agent.example.com', isNamed: false }) },
  play: async ({ canvasElement }) => {
    const page = await opened(canvasElement)
    await expect(page.getByText('The app gave no name, so this is where it goes back to. Legan has not checked this app.')).toBeVisible()
    await expect(page.queryByText(/The app chose this name/)).toBeNull()
    await expect(page.queryByText(/^App:/)).toBeNull()
  },
}

export const StackedAccents: Story = {
  name: 'Accents stacked on a name stay in its lines',
  args: { env: env({ app: `Z${'\u0301'.repeat(40)}a${'\u0323'.repeat(38)}` }) },
  play: async ({ canvasElement }) => {
    const page = await opened(canvasElement)
    const names = [...canvasElement.querySelectorAll('bdi')].filter(name => name.textContent.startsWith('Z'))
    await expect(names).toHaveLength(2)
    for (const name of names) {
      await expect(getComputedStyle(name).overflowY).toBe('clip')
      await expect(getComputedStyle(name).display).toMatch(/^(inline-)?block$/)
      await expect(name.getBoundingClientRect().height).toBeLessThan(32)
    }
    await expect(page.getByText('The app chose this name. Legan has not checked this app.')).toBeVisible()
  },
}

export const ReturnsToThisComputer: Story = {
  name: 'Goes back to an app on this computer',
  args: { env: env({ returnsTo: 'http://127.0.0.1:33418' }) },
  play: async ({ canvasElement }) => {
    const page = await opened(canvasElement)
    await twice(page, '127.0.0.1:33418')
    await expect(page.getByText('You go back to an app on this computer after you answer.')).toBeVisible()
  },
}

export const KeyboardOnly: Story = {
  name: 'Keyboard only',
  args: { env: env({ level: 'read' }) },
  play: async ({ args, canvasElement }) => {
    const page = await opened(canvasElement)
    const at = (role: string, name: string) => expect(page.getByRole(role, { name })).toHaveFocus()
    await userEvent.tab()
    await at('radio', 'Read')
    await userEvent.keyboard('{ArrowDown}')
    await at('radio', 'Suggest')
    await expect(page.getByRole('radio', { name: 'Suggest' })).toBeChecked()
    await userEvent.tab()
    await at('radio', 'All projects')
    await userEvent.keyboard('{ArrowDown}')
    await at('radio', 'Only chosen projects')
    await userEvent.tab()
    await at('checkbox', 'Client portal')
    await userEvent.keyboard(' ')
    await userEvent.tab()
    await userEvent.tab()
    await userEvent.tab()
    await at('radio', 'Only chosen repositories')
    await userEvent.tab()
    await userEvent.tab()
    await userEvent.tab()
    await at('button', 'Deny')
    await userEvent.tab()
    await at('button', 'Allow')
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(args.env!.answer).toHaveBeenCalledWith(ASK, { workspace: 'acct_1', level: 'suggest', projects: ['client-portal'], repositories: [] }))
    await waitFor(() => at('heading', 'You allowed this app'))
  },
}

export const ReadAloud: Story = {
  name: 'What a screen reader says',
  play: async ({ canvasElement }) => {
    const page = await opened(canvasElement)
    await expect(page.getAllByRole('heading').map(heading => heading.textContent)).toEqual(['Connect this app to Legan?', 'What the app may do', 'Projects', 'Repositories'])
    await expect(page.getByRole('radiogroup', { name: 'What the app may do' })).toHaveAccessibleDescription('The app asks for Act.')
    await expect(page.getByRole('radio', { name: 'Full control' })).toHaveAccessibleDescription(/^Everything in Act\. Also approves blueprints/)
    await expect(page.getByRole('radio', { name: 'All projects' })).toHaveAccessibleDescription('Also projects added later.')
    await userEvent.click(page.getByRole('radio', { name: 'Only chosen projects' }))
    await expect(page.getByRole('checkbox', { name: 'Website' })).not.toBeChecked()
    await expect(page.getAllByRole('status').map(status => status.textContent)).toEqual(['0 of 3 chosen', 'Building needs a repository. With none chosen, this app can’t build.', ''])
  },
}

export const Denied: Story = {
  name: 'Denied',
  args: { env: env() },
  play: async ({ args, canvasElement }) => {
    const page = await opened(canvasElement)
    await userEvent.click(page.getByRole('button', { name: 'Deny' }))
    await waitFor(() => expect(page.getByRole('heading', { name: 'You denied this app' })).toHaveFocus())
    await expect(args.env!.answer).toHaveBeenCalledWith(ASK, null)
    await expect(args.env!.leave).toHaveBeenCalledWith('https://agent.example.com/callback')
  },
}

export const ChoiceGone: Story = {
  name: 'A chosen project is gone',
  args: { env: env({}, { answer: async () => no(409, 'choice_gone', 'A project or repository you chose is no longer there. Reload the page and choose again.') }) },
  play: async ({ canvasElement }) => {
    const page = await opened(canvasElement)
    await userEvent.click(page.getByRole('button', { name: 'Allow' }))
    await expect(await page.findByRole('alert')).toHaveTextContent('A project or repository you chose is no longer there. Reload the page and choose again.')
    await expect(page.getByRole('button', { name: 'Allow' })).toBeEnabled()
  },
}

const message = (name: string, given: ConsentEnv, title: string, text: string | null, action: string): Story => ({
  name,
  args: { env: given },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement)
    await waitFor(() => expect(page.getByRole('heading', { level: 1, name: title })).toHaveFocus())
    if (text) await expect(page.getByText(text)).toBeVisible()
    await userEvent.tab()
    await expect(document.activeElement).toHaveAccessibleName(action)
    await expect(given.leave).not.toHaveBeenCalled()
  },
})
const HOME = 'Go to Legan'
export const NotOpenYet = message('Not open yet', env({}, { search: () => '', ask: async () => no(403, 'agents_not_open', 'Connecting agents to Legan isn’t open yet.') }), 'Connecting agents to Legan isn’t open yet', null, HOME)
export const Answered = message('Answered in another tab', env({}, { open: async () => no(409, 'ask_answered', 'This request was already answered. If the app isn’t connected, go back to it and connect again.') }), 'This app can’t connect', 'This request was already answered. If the app isn’t connected, go back to it and connect again.', HOME)
export const UnknownApp = message('Unknown app', env({}, { search: () => '', ask: async () => no(400, 'unknown_app', 'Legan doesn’t know this app. Remove Legan in the app, then add it again.') }), 'This app can’t connect', 'Legan doesn’t know this app. Remove Legan in the app, then add it again.', HOME)
export const LoggedOut = message('Not logged in here', env({}, { open: async () => no(401, 'unauthenticated', 'Log in.'), storage: () => stored(ASK) }), 'You aren’t logged in to Legan here', 'Log in to Legan first. Then go back to the app and connect again.', HOME)
export const Unreachable = message('Legan can’t be reached', env({}, { open: async () => ({ ok: false, status: 0, code: 'network', message: '' }) }), 'Unable to open this request', 'Check your connection and try again.', 'Try again')

const FAULTY = { fault: 'It asked for a level that Legan doesn’t have.', returnsTo: 'https://agent.example.com', to: 'https://agent.example.com/callback?error=invalid_scope&state=one&iss=https%3A%2F%2Fmcp.legan.test' }
export const Faulty: Story = {
  name: 'A mistake in the request',
  args: { env: env({}, { search: () => '?client_id=one', ask: async () => yes(FAULTY) }) },
  play: async ({ args, canvasElement }) => {
    const page = within(canvasElement)
    await waitFor(() => expect(page.getByRole('heading', { level: 1, name: 'This app can’t connect' })).toHaveFocus())
    await expect(page.getByText(/^It asked for a level/)).toHaveTextContent('It asked for a level that Legan doesn’t have. You can go back to it at agent.example.com')
    await new Promise(done => setTimeout(done, 200))
    await expect(args.env!.leave).not.toHaveBeenCalled()
    await userEvent.click(page.getByRole('button', { name: 'Go back to agent.example.com' }))
    await expect(args.env!.leave).toHaveBeenCalledWith(FAULTY.to)
    await page.findByRole('heading', { name: 'This app’s request had a mistake' })
  },
}
const atRest = (story: Partial<Story>, name: string, given: ConsentEnv): Story => ({
  name,
  ...story,
  args: { env: given },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('heading', { level: 1 })
    await fits(canvasElement)
  },
})
export const FaultyPhoneDark = atRest({ ...phone, ...dark }, 'A mistake in the request, phone, dark', env({}, { search: () => '?client_id=one', ask: async () => yes(FAULTY) }))
export const FaultyLongHost = atRest(phone, 'A mistake in the request of a long host, phone', env({}, { search: () => '?client_id=one', ask: async () => yes({ ...FAULTY, returnsTo: LONG.returnsTo }) }))
export const LogInFirst: Story = {
  name: 'Log in first, then the request goes on',
  args: { env: env({}, { search: () => '?client_id=one', ask: async () => no(429, 'log_in_first', 'Many apps are asking to connect right now. Log in to Legan first.') }) },
  play: async ({ args, canvasElement }) => {
    const page = within(canvasElement)
    await page.findByRole('heading', { level: 1, name: 'Log in to connect this app' })
    await expect(args.env!.leave).not.toHaveBeenCalled()
    await userEvent.click(page.getByRole('button', { name: 'Log in' }))
    await expect(args.env!.leave).toHaveBeenCalledWith(expect.stringMatching(/^\/login\?next=%2Foauth%2Fauthorize%3Fask%3D[\w-]{43}$/))
  },
}
