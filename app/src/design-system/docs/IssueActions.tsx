import { useState, type ReactNode, type SyntheticEvent } from 'react'
import { Button, FormDialog, Inline, Input, Stack, StatusIcon, Text, copyWithToast, useHotkey } from '../index.ts'

export interface NewIssueDialogProps {
  heading?: string
  initialTitle?: string
  close: () => void
  onCreate: (title: string) => void
}

export function NewIssueDialog({ heading = 'New issue', initialTitle = '', close, onCreate }: NewIssueDialogProps) {
  const [title, setTitle] = useState(initialTitle)
  return (
    <FormDialog title={heading} width={440} onClose={close} submitLabel="Create issue"
      disabled={!title.trim()} onSubmit={() => { onCreate(title.trim()); close() }}>
      <Input autoFocus aria-label="Issue title" placeholder="Issue title"
        value={title} onChange={e => setTitle(e.target.value)} />
    </FormDialog>
  )
}

export type IssueActionEvent = SyntheticEvent | KeyboardEvent

export type IssueDialogDraft = Pick<NewIssueDialogProps, 'heading' | 'initialTitle'>

export interface IssueActionsProps {
  onClick?: ((event: IssueActionEvent) => void) | undefined
  onMenuClick?: ((action: string) => void) | undefined
  shortcut?: string | undefined
  disabled?: boolean | undefined
  children: (create: (event: IssueActionEvent) => void, choose: (action: string) => void) => ReactNode
}

export function IssueActions({ onClick, onMenuClick, shortcut, disabled, children }: IssueActionsProps) {
  const [draft, setDraft] = useState<IssueDialogDraft | null>(null)
  const [issues, setIssues] = useState<string[]>([])
  function create(event: IssueActionEvent) {
    onClick?.(event)
    setDraft({})
  }
  function choose(action: string) {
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

export interface BriefActionsProps {
  onClick?: ((event: SyntheticEvent) => void) | undefined
  onMenuClick?: ((id: string) => void) | undefined
  children: (remove: (event: SyntheticEvent) => void, archive: (id: string) => void) => ReactNode
}

export function BriefActions({ children, onClick, onMenuClick }: BriefActionsProps) {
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
