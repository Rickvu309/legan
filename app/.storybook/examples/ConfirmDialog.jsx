import { useState } from 'react'
import { Button, Inline, Text, confirmDialog, toast } from '../../src/design-system'

export default function DeleteTemplate() {
  const [templates, setTemplates] = useState(['Engagement letter', 'Fee estimate'])
  async function remove(name) {
    const confirmed = await confirmDialog({
      title: 'Delete “' + name + '”?',
      body: 'Issues and drafts already made from it stay as they are.',
      confirm: 'Delete template',
      tone: 'danger',
      onConfirm: () => new Promise(resolve => setTimeout(resolve, 600)),
    })
    if (!confirmed) return
    setTemplates(list => list.filter(item => item !== name))
    toast('Template deleted')
  }
  return (
    <Inline wrap>
      <Text role="status">{templates.length} templates</Text>
      {templates.map(name => <Button key={name} kind="danger" onClick={() => remove(name)}>Delete {name}</Button>)}
    </Inline>
  )
}
