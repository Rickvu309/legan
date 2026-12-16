import { useState } from 'react'
import { Button, Composer, LeganLogo, Popover, SegmentedControl, Text } from '../../design-system'

const SUGGESTIONS = {
  selection: ['Make it more concise', 'Use formal Vietnamese'],
  document: ['Make it more concise', 'Check against guidelines', 'Add a summary table'],
  draft: [],
}

// Ask Legan to change the selection or the whole document. The result comes back as reviewable changes.
export function AskLegan({ anchor, align = 'end', onClose, selection, empty, initialScope, onSubmit }) {
  const [scope, setScope] = useState(empty ? 'draft' : initialScope === 'selection' && selection ? 'selection' : 'document')
  const [prompt, setPrompt] = useState('')
  const send = text => { if (text.trim()) { onSubmit({ scope, prompt: text.trim(), selection: scope === 'selection' ? selection : null }); onClose() } }
  return (
    <Popover anchor={anchor} onClose={onClose} width={420} align={align} label="Ask Legan" className="bd-ask">
      <div className="bd-ask-head">
        <LeganLogo size={16} />
        <Text weight="medium" tone="heading">{empty ? 'Ask Legan to draft' : 'Ask Legan to edit'}</Text>
      </div>
      {!empty && (
        <SegmentedControl label="Scope" value={scope} onChange={setScope} className="bd-ask-scope"
          options={[{ id: 'selection', label: 'Selection', disabled: !selection }, { id: 'document', label: 'Whole document' }]} />
      )}
      {scope === 'selection' && selection && <blockquote className="bd-ask-quote type-caption">{selection.text}</blockquote>}
      <Composer variant="comment" value={prompt} onChange={setPrompt} onSubmit={send} submitLabel="Ask Legan"
        placeholder={empty ? 'What should Legan draft?' : scope === 'selection' ? 'How should Legan change the selection?' : 'Describe the change'} />
      {SUGGESTIONS[scope].length > 0 && (
        <div className="bd-ask-suggest" role="group" aria-label="Suggestions">
          {SUGGESTIONS[scope].map(s => <Button key={s} kind="secondary" size="sm" onClick={() => send(s)}>{s}</Button>)}
        </div>
      )}
      <Text as="p" variant="caption" tone="muted" className="bd-ask-foot">Legan follows the applied guidelines. You review every change.</Text>
    </Popover>
  )
}
