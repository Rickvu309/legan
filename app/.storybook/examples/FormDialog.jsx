import { useState } from 'react'
import { Button, Field, FormDialog, Inline, Input, Text } from '../../src/design-system'

export default function RenameProject() {
  const [name, setName] = useState('Q1 launch')
  const [draft, setDraft] = useState(null)
  const close = () => setDraft(null)
  function save() {
    setName(draft.trim())
    close()
  }
  return (
    <Inline wrap>
      <Text role="status">{name}</Text>
      <Button onClick={() => setDraft(name)}>Rename</Button>
      {draft !== null && (
        <FormDialog title="Rename project" submitLabel="Save" onSubmit={save}
          disabled={!draft.trim() || draft.trim() === name} onClose={close}>
          <Field label="Project name" required>
            <Input value={draft} onChange={event => setDraft(event.target.value)} />
          </Field>
        </FormDialog>
      )}
    </Inline>
  )
}
