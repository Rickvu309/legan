import { useState } from 'react'
import { Button, FormDialog, Inline, Input, Stack, StatusIcon, Text, copyWithToast, useHotkey } from '../index.js'

export function NewIssueDialog({ heading = 'New issue', initialTitle = '', close, onCreate }) {
  const [title, setTitle] = useState(initialTitle)
  return (
    <FormDialog title={heading} width={440} onClose={close} submitLabel="Create issue"
      disabled={!title.trim()} onSubmit={() => { onCreate(title.trim()); close() }}>
      <Input autoFocus aria-label="Issue title" placeholder="Issue title"
        value={title} onChange={e => setTitle(e.target.value)} />
    </FormDialog>
  )
}

export function IssueActions({ onClick, onMenuClick, shortcut, disabled, children }) {
  const [draft, setDraft] = useState(null)
  const [issues, setIssues] = useState([])
  function create(event) {
    onClick?.(event)
    setDraft({})
  }
  function choose(action) {
    onMenuClick?.(action)
    if (action === 'copy-link') {
      copyWithToast(new URL('./?path=/story/pages--my-issues', location.href).href, 'Issues link copied')
    } else if (action === 'sub-issue') {
      setDraft({ heading: 'New sub-issue of MKT-1' })
    } else if (action === 'from-template') {
      setDraft({ heading: 'New issue from template', initialTitle: 'Review the launch checklist' })
    }
  }
  useHotkey(shortcut?.toLowerCase() || '', create, { enabled: !!shortcut && !disabled })
  useHotkey('shift+c', () => choose('sub-issue'), { enabled: !!onMenuClick && !disabled })
  return (
    <Stack align="center" gap={3}>
      {children(create, choose)}
      {draft && <NewIssueDialog {...draft} close={() => setDraft(null)}
        onCreate={title => setIssues(items => [...items, title])} />}
      {!!issues.length && (
        <Stack role="status">
          {issues.map((title, index) => (
            <Inline key={index}>
              <StatusIcon status="todo" />
              <Text variant="id" tone="muted">MKT-{index + 2}</Text>
              <Text truncate>{title}</Text>
            </Inline>
          ))}
        </Stack>
      )}
    </Stack>
  )
}

export function BriefActions({ children, onClick, onMenuClick }) {
  const [result, setResult] = useState('')
  return (
    <Inline wrap>
      <Text role="status">{result || 'Q1 launch brief'}</Text>
      {result ? <Button onClick={() => setResult('')}>Undo</Button> : children(
        event => { setResult('Brief deleted'); onClick?.(event) },
        id => { setResult('Brief archived'); onMenuClick?.(id) },
      )}
    </Inline>
  )
}
