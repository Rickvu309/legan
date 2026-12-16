import { useRef } from 'react'
import { Avatar, Badge, Icon, IconButton, Menu, Spinner, StatusIcon, usePopover } from '../../design-system'
import { useStore } from '../../lib/store.js'
import { ACCEPT, KINDS, uploadFiles } from './model.js'

// The computer's file picker for a project. Render `input` once; `choose` opens it. `onPick` runs after files are chosen.
export function useUpload(projectId, onPick) {
  const picker = useRef(null)
  const input = (
    <input ref={picker} type="file" multiple hidden accept={ACCEPT} aria-label="Choose files to upload"
      onChange={e => { if (!e.target.files.length) return; uploadFiles(projectId, e.target.files); e.target.value = ''; onPick?.() }} />
  )
  return { input, choose: () => picker.current?.click() }
}

export function MenuButton({ icon, label, items, width = 224, active }) {
  const p = usePopover()
  return (
    <>
      <IconButton ref={p.ref} icon={icon} label={label} kind="secondary" pressed={p.open || !!active} onClick={p.toggle} />
      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={items} width={width} align="end" />}
    </>
  )
}

export function FileIcon({ kind, size }) {
  return <span className="bp-kind" data-kind={kind}><Icon name={KINDS[kind]?.icon || 'file'} size={size} /></span>
}

export function Owner({ owner, size = 18 }) {
  const me = useStore(s => s.session.me)
  return <Avatar id={owner === 'legan' ? 'legan' : me} size={size} />
}

export const TASK_STATUS = {
  todo: { label: 'Todo', icon: 'todo' },
  in_progress: { label: 'In progress', icon: 'in-progress' },
  done: { label: 'Done', icon: 'done' },
}
export const TaskStatus = ({ status }) => <StatusIcon status={TASK_STATUS[status]?.icon || 'todo'} />

const RUN = {
  queued: { label: 'Queued', tone: 'neutral' },
  running: { label: 'Running', tone: 'accent' },
  done: { label: 'Completed', tone: 'neutral' },
  failed: { label: 'Failed', tone: 'error' },
  stopped: { label: 'Stopped', tone: 'neutral' },
}
// The latest run of a task Legan works on.
export function RunBadge({ runs }) {
  const run = runs?.[runs.length - 1]
  const meta = run && RUN[run.state]
  if (!meta) return null
  return (
    <Badge tone={meta.tone} className="bp-run">
      {run.state === 'running' && <Spinner size="sm" tone="inherit" label="Running" />}
      {meta.label}
    </Badge>
  )
}
