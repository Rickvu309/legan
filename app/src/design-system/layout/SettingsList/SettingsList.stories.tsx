import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Dialog } from '../../overlays/Dialog/Dialog.tsx'
import { FormDialog } from '../../templates/FormDialog/FormDialog.tsx'
import { Field } from '../../components/forms/Field/Field.tsx'
import { Input } from '../../components/forms/Input/Input.tsx'
import { expect, fn, screen, userEvent, within } from 'storybook/test'
import { SettingsPage, SettingsSection, SettingsCard, SettingsRow } from './SettingsList.tsx'
import type { SettingsRowProps } from './SettingsList.tsx'
import { Icon } from '../../icons/Icon.tsx'
import { PrefixInput } from '../../components/forms/PrefixInput/PrefixInput.tsx'
import { Select } from '../../components/forms/Select/Select.tsx'
import { Toggle } from '../../components/forms/Toggle/Toggle.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'
import { WorkspaceAvatar } from '../../components/data-display/Avatar/Avatar.tsx'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  .map(m => ({ value: m, label: m }))

const Page = ({ children }: { children?: ReactNode }) => <div style={{ width: 'min(640px, 100%)', padding: '24px 0' }}>{children}</div>

const meta = {
  title: 'Organisms/Layout/Settings list',
  id: 'layout-settingslist',
  component: SettingsRow,
  subcomponents: { SettingsPage, SettingsSection, SettingsCard },
  parameters: { docs: { description: { component: 'Linear\'s settings pages, measured from live linear.app. SettingsPage is the 640px column with a 24px title, its text 16px in from the card edge; icon turns the header into an integration or device header. Each SettingsSection holds SettingsCards (radius 10, a 1px ring and a soft lift) of 64 to 66px SettingsRows: label and description on the left, the control on the right. A row can lead with a 32px icon tile, and a section heading can carry actions on its right. Use size sm for the 13px headings of Workspace General. Switches in a row take the large size; selects use the field variant aligned to the end. Use a flush card when a whole row opens something. Linked and clickable rows highlight on hover and draw keyboard focus inside the card.' } } },
  args: { label: 'Name', description: '', locked: false, disabled: false, tone: 'neutral' },
  argTypes: {
    label: { control: 'text', description: 'Row title' },
    description: { control: 'text', description: 'Muted line under the label' },
    locked: { control: 'boolean', description: 'Replace the control with a reason. Pass a string for a custom message.' },
    disabled: { control: 'boolean', description: 'Greys the row while keeping its control' },
    tone: { control: 'inline-radio', options: ['neutral', 'danger'], description: 'Use danger for destructive rows.' },
    control: { table: { disable: true } },
    children: { table: { disable: true } },
    htmlFor: { control: 'text', description: 'Ties the label to the control by id' },
  },
} satisfies Meta<typeof SettingsRow>

export default meta

type Story = StoryObj<typeof meta>

interface WorkspaceArgs extends Pick<SettingsRowProps, 'label' | 'description' | 'locked' | 'disabled' | 'tone' | 'htmlFor'> {
  onRename: (name: string) => void
}

interface DangerZoneArgs {
  onDelete: () => void
  onExport: () => void
}

interface PageWithIconArgs {
  onOpen: () => void
  onDisconnect: () => void
}

interface IconRowsArgs {
  onOpen: () => void
  onViewAll: () => void
}

function Workspace({ onRename, label, description, locked, disabled, tone, htmlFor }: WorkspaceArgs) {
  const localId = useId()
  const nameId = htmlFor || localId
  const [name, setName] = useState('Kestrel Co')
  const [slug, setSlug] = useState('kestrelco')
  const [month, setMonth] = useState('January')
  return (
    <SettingsPage title="Workspace">
      <SettingsSection>
        <SettingsCard>
          <SettingsRow label="Logo" description="256 × 256 px" control={<WorkspaceAvatar size={32} label="QU" />} />
          <SettingsRow label={label} description={description} htmlFor={locked ? undefined : nameId} locked={locked} disabled={disabled} tone={tone}
            control={<div style={{ width: 256 }}><PrefixInput id={nameId} disabled={disabled} value={name} onChange={v => { setName(v); onRename(v) }} /></div>} />
          <SettingsRow label="URL" htmlFor={localId + '-url'}
            control={<div style={{ width: 256 }}><PrefixInput id={localId + '-url'} prefix="office.legan.app/" value={slug} onChange={setSlug} /></div>} />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Time & region">
        <SettingsCard>
          <SettingsRow label="First month of the fiscal year" description="Sets the start of each quarter."
            control={<Select value={month} onChange={setMonth} options={MONTHS} ariaLabel="First month of the fiscal year" />} />
          <SettingsRow label="Region" description="Set at workspace creation." control="United States" />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Member onboarding">
        <SettingsCard>
          <SettingsRow label="Welcome message" locked />
          <SettingsRow label="Announcements" locked />
          <SettingsRow label="Default home view" locked />
        </SettingsCard>
      </SettingsSection>
    </SettingsPage>
  )
}

export const Playground: StoryObj<WorkspaceArgs> = {
  args: { onRename: fn() },
  argTypes: { onRename: { table: { disable: true } } },
  render: args => <Workspace {...args} />,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(c.getByText('office.legan.app/')).toBeVisible()
    const name = c.getByLabelText('Name')
    await userEvent.clear(name)
    await userEvent.type(name, 'Legan')
    await expect(args.onRename).toHaveBeenLastCalledWith('Legan')
  },
}

export const Row: Story = {
  render: function EditName(args) {
    const [name, setName] = useState('Kestrel Co')
    const [draft, setDraft] = useState<string | null>(null)
    const close = () => setDraft(null)
    return (
      <Page>
        <SettingsCard>
          <SettingsRow {...args} description={args.description || name}
            control={<Button disabled={args.disabled} onClick={() => setDraft(name)}>Edit</Button>} />
        </SettingsCard>
        {draft !== null && (
          <FormDialog title="Workspace name" onClose={close} disabled={!draft.trim()} submitLabel="Save"
            onSubmit={() => { setName(draft.trim()); close() }}>
            <Field label="Name" required>
              <Input value={draft} onChange={event => setDraft(event.target.value)} />
            </Field>
          </FormDialog>
        )}
      </Page>
    )
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Edit' }))
    const input = await screen.findByRole('textbox', { name: 'Name' })
    await userEvent.clear(input)
    await expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    await userEvent.type(input, 'Studio{Enter}')
    await expect(await c.findByText('Studio')).toBeVisible()
  },
}

export const LockedRows: Story = {
  render: function RenderLockedRows() {
    const [on, setOn] = useState(true)
    return (
      <Page>
        <SettingsSection title="Member onboarding" description="What new members see the first time they open Legan.">
          <SettingsCard>
            <SettingsRow label="Show Work on first visit" description="Open Work instead of Home for new members" control={<Toggle checked={on} onChange={setOn} label="Show Work on first visit" />} />
            <SettingsRow label="Welcome message" locked />
            <SettingsRow label="Announcements" locked="Available on Business" />
            <SettingsRow label="Default home view" disabled control={<Button disabled>Choose…</Button>} />
          </SettingsCard>
        </SettingsSection>
      </Page>
    )
  },
}

const csv = [
  'ID,Title,Status',
  'ADV-1,Draft the launch email,In progress',
  'ADV-2,Review the pricing page,Todo',
].join('\r\n')

export const DangerZone: StoryObj<DangerZoneArgs> = {
  args: { onDelete: fn(), onExport: fn() },
  argTypes: { onDelete: { table: { disable: true } }, onExport: { table: { disable: true } } },
  render: function DataSettings({ onDelete, onExport }) {
    const [step, setStep] = useState('active')
    const close = () => setStep('active')
    return (
      <Page>
        <SettingsSection title="Workspace data">
          <SettingsCard>
            <SettingsRow label="Export issues" description="2 issues as CSV"
              control={<Button href={'data:text/csv;charset=utf-8,' + encodeURIComponent(csv)} download="issues.csv" onClick={onExport}>Export</Button>} />
            {step === 'scheduled'
              ? <SettingsRow label="Deletion scheduled" description="The workspace will be deleted in 7 days."
                  control={<Button onClick={close}>Cancel deletion</Button>} />
              : <SettingsRow tone="danger" label="Delete workspace" description="Remove the workspace and its data."
                  control={<Button kind="danger" onClick={() => setStep('confirm')}>Delete workspace…</Button>} />}
          </SettingsCard>
        </SettingsSection>
        {step === 'confirm' && <Dialog title="Delete this workspace?" width={400} onClose={close} footer={<>
          <Button kind="ghost" onClick={close}>Cancel</Button>
          <Button kind="danger" onClick={() => { setStep('scheduled'); onDelete() }}>Schedule deletion</Button>
        </>}>
          <p className="dialog-body">You have 7 days to cancel.</p>
        </Dialog>}
      </Page>
    )
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const link = c.getByRole<HTMLAnchorElement>('link', { name: 'Export' })
    await expect(link).toHaveAttribute('download', 'issues.csv')
    await expect(decodeURIComponent(link.href)).toContain(csv)
    const remove = c.getByRole('button', { name: 'Delete workspace…' })
    await userEvent.click(remove)
    await userEvent.keyboard('{Escape}')
    await expect(args.onDelete).not.toHaveBeenCalled()
    await userEvent.click(remove)
    await userEvent.click(await screen.findByRole('button', { name: 'Schedule deletion' }))
    await expect(args.onDelete).toHaveBeenCalledTimes(1)
    await userEvent.click(c.getByRole('button', { name: 'Cancel deletion' }))
    await expect(c.getByRole('button', { name: 'Delete workspace…' })).toBeVisible()
  },
}

const opts = (list: string[]) => list.map(v => ({ value: v, label: v }))

export const PageWithDescription: Story = {
  render: function Preferences() {
    const [home, setHome] = useState('My issues')
    const [emoji, setEmoji] = useState(true)
    const [theme, setTheme] = useState('System')
    return (
      <SettingsPage title="Preferences" description="Personal settings. They don’t affect other members.">
        <SettingsSection title="General">
          <SettingsCard>
            <SettingsRow label="Default home view" description="Where you land when you open Legan."
              control={<Select value={home} onChange={setHome} options={opts(['My issues', 'Inbox', 'Work'])} ariaLabel="Default home view" />} />
            <SettingsRow label="Convert text emoticons into emojis" description="Strings like :) turn into emoji as you type."
              control={<Toggle checked={emoji} onChange={setEmoji} label="Convert text emoticons into emojis" />} />
          </SettingsCard>
        </SettingsSection>
        <SettingsSection title="Interface and theme">
          <SettingsCard>
            <SettingsRow label="App sidebar" description="Choose which items show in the sidebar." control={<Button kind="ghost">Customize</Button>} />
          </SettingsCard>
          <SettingsCard>
            <SettingsRow label="Interface theme" description="Match your system or pick a theme."
              control={<Select value={theme} onChange={setTheme} options={opts(['System', 'Light', 'Dark'])} ariaLabel="Interface theme" />} />
          </SettingsCard>
        </SettingsSection>
      </SettingsPage>
    )
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('heading', { level: 1, name: 'Preferences' })).toBeVisible()
    const toggle = c.getByRole('switch', { name: 'Convert text emoticons into emojis' })
    await expect(toggle.getBoundingClientRect().height).toBe(20)
    await userEvent.click(toggle)
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
  },
}

export const PageWithIcon: StoryObj<PageWithIconArgs> = {
  args: { onOpen: fn(), onDisconnect: fn() },
  argTypes: { onOpen: { table: { disable: true } }, onDisconnect: { table: { disable: true } } },
  render: ({ onOpen, onDisconnect }) => (
    <SettingsPage icon={<Icon name="mail" />} title="Email" description="Connected as team@kestrel.example"
      actions={<Button>Send test email</Button>}>
      <SettingsSection title="Intake" description="Messages sent to this address become issues for review.">
        <SettingsCard flush>
          <SettingsRow label="Team" description="New issues land here." onClick={onOpen}>Advisory<Icon name="chevronRight" /></SettingsRow>
          <SettingsRow label="Senders" description="Who can create issues by email." onClick={onOpen}>Anyone in the workspace<Icon name="chevronRight" /></SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Connection">
        <SettingsCard>
          <SettingsRow label="Disconnect Email" description="Existing issues stay. New mail is ignored."
            control={<Button kind="danger" onClick={onDisconnect}>Disconnect</Button>} />
        </SettingsCard>
      </SettingsSection>
    </SettingsPage>
  ),
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: /Team/ }))
    await expect(args.onOpen).toHaveBeenCalledTimes(1)
    await userEvent.click(c.getByRole('button', { name: 'Disconnect' }))
    await expect(args.onDisconnect).toHaveBeenCalledTimes(1)
  },
}

export const IconRowsAndActions: StoryObj<IconRowsArgs> = {
  args: { onOpen: fn(), onViewAll: fn() },
  argTypes: { onOpen: { table: { disable: true } }, onViewAll: { table: { disable: true } } },
  render: ({ onOpen, onViewAll }) => (
    <Page>
      <SettingsSection title="Agents and connections" actions={<Button size="sm" kind="ghost" onClick={onViewAll}>View all</Button>}>
        <SettingsCard flush>
          <SettingsRow icon="bot" label="Legan" description="Reads linked items. Prepares private drafts." onClick={onOpen}>
            <span className="setlist-value">Enabled</span><Icon name="chevronRight" />
          </SettingsRow>
          <SettingsRow icon="mail" label="Email" description="Requests from approved senders become issues." onClick={onOpen}>
            <span className="setlist-value">2 senders</span><Icon name="chevronRight" />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <SettingsSection size="sm" title="Danger zone">
        <SettingsCard>
          <SettingsRow label="Delete workspace" description="Permanently removes issues and documents." control={<Button kind="danger">Delete workspace</Button>} />
        </SettingsCard>
      </SettingsSection>
    </Page>
  ),
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const row = c.getByRole('button', { name: /^Legan/ })
    const label = within(row).getByText('Legan', { exact: true })
    await expect(label.getBoundingClientRect().left - row.getBoundingClientRect().left).toBeGreaterThanOrEqual(44)
    await userEvent.click(row)
    await expect(args.onOpen).toHaveBeenCalledTimes(1)
    await userEvent.click(c.getByRole('button', { name: 'View all' }))
    await expect(args.onViewAll).toHaveBeenCalledTimes(1)
  },
}

export const RowFocus: Story = {
  name: 'Keyboard focus stays inside a flush card',
  render: () => (
    <Page>
      <SettingsCard flush>
        <SettingsRow label="Desktop" icon="computer" to="/router"><Icon name="chevronRight" /></SettingsRow>
        <SettingsRow label="Add computer" icon="computerAdd" onClick={fn()} />
      </SettingsCard>
    </Page>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const link = c.getByRole('link', { name: 'Desktop' })
    const button = c.getByRole('button', { name: 'Add computer' })
    link.focus()
    await userEvent.tab()
    await expect(button).toHaveFocus()
    await expect(parseFloat(getComputedStyle(button).outlineOffset)).toBeLessThan(0)
    await userEvent.tab({ shift: true })
    await expect(link).toHaveFocus()
    await expect(parseFloat(getComputedStyle(link).outlineOffset)).toBeLessThan(0)
  },
}
