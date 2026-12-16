import { useId, useState } from 'react'
import { Dialog } from '../../overlays/Dialog/Dialog.jsx'
import { FormDialog } from '../../templates/FormDialog/FormDialog.jsx'
import { Field } from '../../components/forms/Field/Field.jsx'
import { Input } from '../../components/forms/Input/Input.jsx'
import { expect, fn, screen, userEvent, within } from 'storybook/test'
import { SettingsPage, SettingsSection, SettingsCard, SettingsRow } from './SettingsList.jsx'
import { Icon } from '../../icons/Icon.jsx'
import { PrefixInput } from '../../components/forms/PrefixInput/PrefixInput.jsx'
import { Select } from '../../components/forms/Select/Select.jsx'
import { Toggle } from '../../components/forms/Toggle/Toggle.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'
import { WorkspaceAvatar } from '../../components/data-display/Avatar/Avatar.jsx'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  .map(m => ({ value: m, label: m }))

const Page = ({ children }) => <div style={{ width: 'min(640px, 100%)', padding: '24px 0' }}>{children}</div>

export default {
  title: 'Organisms/Layout/Settings list',
  id: 'layout-settingslist',
  component: SettingsRow,
  subcomponents: { SettingsPage, SettingsSection, SettingsCard },
  parameters: { docs: { description: { component: 'Linear\'s settings pages, measured from live linear.app. SettingsPage is the 640px column with a 24px title, its text 16px in from the card edge; icon turns the header into an integration or device header. Each SettingsSection holds SettingsCards (radius 10, a 1px ring and a soft lift) of 64 to 66px SettingsRows: label and description on the left, the control on the right. A row can lead with a 32px icon tile, and a section heading can carry actions on its right. Use size sm for the 13px headings of Workspace General. Switches in a row take the large size; selects use the field variant aligned to the end. Use a flush card when a whole row opens something.' } } },
  args: { label: 'Name', description: '', locked: false, disabled: false, danger: false },
  argTypes: {
    label: { control: 'text', description: 'Row title' },
    description: { control: 'text', description: 'Muted line under the label' },
    locked: { control: 'boolean', description: 'Replace the control with a reason. Pass a string for a custom message.' },
    disabled: { control: 'boolean', description: 'Greys the row while keeping its control' },
    danger: { control: 'boolean', description: 'Destructive row, used in the Danger zone' },
    control: { table: { disable: true } },
    children: { table: { disable: true } },
    htmlFor: { control: 'text', description: 'Ties the label to the control by id' },
  },
}

function Workspace({ onRename, label, description, locked, disabled, danger, htmlFor }) {
  const localId = useId()
  const nameId = htmlFor || localId
  const [name, setName] = useState('quanvm')
  const [slug, setSlug] = useState('quanvm')
  const [month, setMonth] = useState('January')
  return (
    <SettingsPage title="Workspace">
      <SettingsSection>
        <SettingsCard>
          <SettingsRow label="Logo" description="256 × 256 px" control={<WorkspaceAvatar size={32} label="QU" />} />
          <SettingsRow label={label} description={description} htmlFor={locked ? undefined : nameId} locked={locked} disabled={disabled} danger={danger}
            control={<div style={{ width: 256 }}><PrefixInput id={nameId} disabled={disabled} value={name} onChange={v => { setName(v); onRename(v) }} /></div>} />
          <SettingsRow label="URL" htmlFor={localId + '-url'}
            control={<div style={{ width: 256 }}><PrefixInput id={localId + '-url'} prefix="legan.app/" value={slug} onChange={setSlug} /></div>} />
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

export const Playground = {
  args: { onRename: fn() },
  argTypes: { onRename: { table: { disable: true } } },
  render: args => <Workspace {...args} />,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(c.getByText('legan.app/')).toBeVisible()
    const name = c.getByLabelText('Name')
    await userEvent.clear(name)
    await userEvent.type(name, 'Legan')
    await expect(args.onRename).toHaveBeenLastCalledWith('Legan')
  },
}

export const Row = {
  render: function EditName(args) {
    const [name, setName] = useState('Minh Corp')
    const [draft, setDraft] = useState(null)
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

export const LockedRows = {
  render: () => {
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
  'MKT-1,Draft the launch email,In progress',
  'MKT-2,Review the pricing page,Todo',
].join('\r\n')

export const DangerZone = {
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
              : <SettingsRow danger label="Delete workspace" description="Remove the workspace and its data."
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
    const link = c.getByRole('link', { name: 'Export' })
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

const opts = list => list.map(v => ({ value: v, label: v }))

// A personal page like Preferences: sections of selects, switches and a button, with no rule under the header.
export const PageWithDescription = {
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

// An integration or device page: icon header with a status line and an action, then rows that open details.
export const PageWithIcon = {
  args: { onOpen: fn(), onDisconnect: fn() },
  argTypes: { onOpen: { table: { disable: true } }, onDisconnect: { table: { disable: true } } },
  render: ({ onOpen, onDisconnect }) => (
    <SettingsPage icon={<Icon name="mail" />} title="Email" description="Connected as team@minhcorp.vn"
      actions={<Button>Send test email</Button>}>
      <SettingsSection title="Intake" description="Messages sent to this address become issues for review.">
        <SettingsCard flush>
          <SettingsRow label="Team" description="New issues land here." onClick={onOpen}>Marketing<Icon name="chevronRight" /></SettingsRow>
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

// Linear's drill-in lists (Notifications, AI & agents, team settings): a 32px icon tile leads each row, and a
// section heading carries an action on its right. Rows never fill on hover.
export const IconRowsAndActions = {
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
    // The 32px tile and its 12px gap push the label 44px past the row's own padding.
    const label = within(row).getByText('Legan', { exact: true })
    await expect(label.getBoundingClientRect().left - row.getBoundingClientRect().left).toBeGreaterThanOrEqual(44)
    await userEvent.click(row)
    await expect(args.onOpen).toHaveBeenCalledTimes(1)
    await userEvent.click(c.getByRole('button', { name: 'View all' }))
    await expect(args.onViewAll).toHaveBeenCalledTimes(1)
  },
}
