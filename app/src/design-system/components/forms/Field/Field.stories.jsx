import { expect, within } from 'storybook/test'
import { Field } from './Field.jsx'
import { Input } from '../Input/Input.jsx'
import { Stack } from '../../primitives/Stack/Stack.jsx'

export default {
  title: 'Components/Forms/Field',
  component: Field,
}

export const Playground = {
  render: () => (
    <div style={{ width: 320 }}>
      <Stack gap={4}>
        <Field label="Workspace name" description="Shown in the sidebar and email headers." required>
          <Input defaultValue="Minh Corp" />
        </Field>
        <Field label="Work email" error="Enter a valid email address.">
          <Input invalid defaultValue="lan@" />
        </Field>
      </Stack>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByLabelText(/Workspace name/)).toHaveValue('Minh Corp')
    await expect(c.getByRole('alert')).toHaveTextContent('Enter a valid email address.')
  },
}
