import { useState } from 'react'
import { FormDialog } from '../../templates/FormDialog/FormDialog.jsx'
import { Field } from '../../components/forms/Field/Field.jsx'
import { Input } from '../../components/forms/Input/Input.jsx'
import { expect, fn, screen, userEvent, within } from 'storybook/test'
import { SettingsSection, SettingsCard, SettingsRow } from './SettingsList.jsx'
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
  subcomponents: { SettingsSection, SettingsCard },
  parameters: { docs: { description: { component: 'Linear\'s settings pages: a titled SettingsSection holds Raised SettingsCards; each SettingsRow puts a label and description on the left and its control on the right, split by Separators.' } } },
  args: { label: 'Name', description: '', locked: false, disabled: false, danger: false },
  argTypes: {
    label: { control: 'text', description: 'Row title' },
    description: { control: 'text', description: 'Muted line under the label' },
    locked: { control: 'text', description: 'true or a reason; greys the row and shows the reason instead of the control' },
    disabled: { control: 'boolean', description: 'Greys the row while keeping its control' },
    danger: { control: 'boolean', description: 'Destructive row, used in the Danger zone' },
    control: { table: { disable: true } },
    children: { table: { disable: true } },
    htmlFor: { control: 'text', description: 'Ties the label to the control by id' },
  },
}

function Workspace({ onRename }) {
  const [name, setName] = useState('quanvm')
  const [slug, setSlug] = useState('quanvm')
  const [month, setMonth] = useState('January')
  return (
    <Page>
      <h1 style={{ fontSize: 24, fontWeight: 500, color: 'var(--heading)', margin: '0 15px 32px' }}>Workspace</h1>
      <SettingsSection>
        <SettingsCard>
          <SettingsRow label="Logo" description="Recommended size is 256x256px" control={<WorkspaceAvatar size={32} label="QU" />} />
          <SettingsRow label="Name" htmlFor="ws-name"
            control={<div style={{ width: 256 }}><PrefixInput id="ws-name" value={name} onChange={v => { setName(v); onRename(v) }} /></div>} />
          <SettingsRow label="URL" htmlFor="ws-url"
            control={<div style={{ width: 256 }}><PrefixInput id="ws-url" prefix="legan.app/" value={slug} onChange={setSlug} /></div>} />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Time & region">
        <SettingsCard>
          <SettingsRow label="First month of the fiscal year" description="Used when grouping projects and issues quarterly, half-yearly, and yearly"
            control={<Select value={month} onChange={setMonth} options={MONTHS} ariaLabel="First month of the fiscal year" />} />
          <SettingsRow label="Region" description="Set when you create the workspace." control="United States" />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Member onboarding">
        <SettingsCard>
          <SettingsRow label="Welcome message" locked />
          <SettingsRow label="Announcements" locked />
          <SettingsRow label="Default home view" locked />
        </SettingsCard>
      </SettingsSection>
    </Page>
  )
}

export const Playground = {
  args: { onRename: fn() },
  argTypes: { onRename: { table: { disable: true } } },
  render: ({ onRename }) => <Workspace onRename={onRename} />,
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
            control={<Button onClick={() => setDraft(name)}>Edit</Button>} />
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

export const DangerZone = {
  args: { onDelete: fn(), onExport: fn() },
  argTypes: { onDelete: { table: { disable: true } }, onExport: { table: { disable: true } } },
  render: ({ onDelete, onExport }) => (
    <Page>
      <SettingsSection title="Danger zone">
        <SettingsCard>
          <SettingsRow label="Export workspace data" description="Download every issue, project and document as CSV" control={<Button onClick={onExport}>Export</Button>} />
          <SettingsRow danger label="Delete workspace" description="Schedule the workspace and all of its data for permanent deletion"
            control={<Button kind="danger" onClick={onDelete}>Delete workspace…</Button>} />
        </SettingsCard>
      </SettingsSection>
    </Page>
  ),
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Delete workspace…' }))
    await expect(args.onDelete).toHaveBeenCalledTimes(1)
  },
}
