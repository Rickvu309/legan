import { Field, Input } from '../../src/design-system'

export default function IssueTitle() {
  return (
    <Field label="Issue title" style={{ width: 340 }}>
      <Input name="title" defaultValue="Review the Q1 launch brief" />
    </Field>
  )
}
