import { useState } from 'react'
import { Button, Panel, SplitView, Text } from '../../src/design-system'

export default function DocumentBesideChat() {
  const [expanded, setExpanded] = useState(false)
  const [open, setOpen] = useState(true)
  return (
    <SplitView id="example" label="document" expanded={expanded}
      pane={open && (({ narrow }) => (
        <Panel as="aside" aria-label="Document"
          title={narrow ? <Button variant="ghost" size="sm" icon="arrowLeft" onClick={() => setOpen(false)}>Back to chat</Button> : 'Spring menu plan'}
          actions={<>
            {!narrow && <Button variant="ghost" size="sm" onClick={() => setExpanded(!expanded)}>{expanded ? 'Collapse' : 'Expand'}</Button>}
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Close</Button>
          </>}>
          <Text as="p" variant="reading">Three new drinks for April, with costs per cup and a tasting plan.</Text>
        </Panel>
      ))}>
      <Panel title="Spring menu plan">
        <Text as="p" variant="reading">Draft the spring menu plan for the Linden Street cafe.</Text>
      </Panel>
    </SplitView>
  )
}
