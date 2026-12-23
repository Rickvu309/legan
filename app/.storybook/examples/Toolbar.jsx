import { useState } from 'react'
import { Toolbar, ToolbarButton, ToolbarGroup, ToolbarSelect } from '../../src/design-system'

export default function RequirementFormatting() {
  const [bold, setBold] = useState(false)
  const [style, setStyle] = useState('text')
  return (
    <Toolbar label="Formatting">
      <ToolbarGroup label="Text">
        <ToolbarButton icon="bold" label="Bold" keys="⌘B" pressed={bold} onClick={() => setBold(on => !on)} />
      </ToolbarGroup>
      <ToolbarGroup keep>
        <ToolbarSelect label="Style" value={style} onChange={setStyle} width={132}
          options={[{ value: 'text', label: 'Text' }, { value: 'heading', label: 'Heading' }]} />
      </ToolbarGroup>
    </Toolbar>
  )
}
