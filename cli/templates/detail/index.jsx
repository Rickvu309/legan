import { useState } from 'react'
import {
  ActivityItem, ActivityTimeline, Avatar, Button, Composer, Crumbs, Divider,
  EmptyState, Menu, Panel, PriorityIcon, PropertyList, PropertyRow, PropertySection,
  Stack, StatusIcon, Text, Textarea, PRIORITIES, STATUSES, copyWithToast,
  priorityLabel, statusLabel, toast, usePopover,
} from '../../design-system'
import { uid, update, useStore } from '../../lib/store.js'
import { storeKey } from './data.js'
import feature from './feature.json'

export const routes = [
  { path: feature.to, area: 'home', layout: 'home', Component: __FEATURE__Page },
]

function __FEATURE__Page() {
  const record = useStore(state => state[storeKey])
  const meId = useStore(state => state.session.me)
  const [note, setNote] = useState('')
  const statusPop = usePopover()
  const priorityPop = usePopover()

  function patchRecord(changes) {
    update(state => ({ [storeKey]: { ...state[storeKey], ...changes, updated: 'Just now' } }))
  }

  function createStarter() {
    update({
      [storeKey]: {
        id: uid(feature.key),
        title: feature.label + ' brief',
        description: 'Capture key context, review open decisions and share updates with the team.',
        status: 'todo',
        priority: 'medium',
        updated: 'Just now',
        activity: [{ id: uid('act'), who: meId, action: 'created this brief', time: 'Just now' }],
      },
    })
    toast('Created ' + feature.label.toLowerCase() + ' brief')
  }

  function postComment(body) {
    const text = body.trim()
    if (!text) return
    update(state => ({
      [storeKey]: {
        ...state[storeKey],
        updated: 'Just now',
        activity: [...state[storeKey].activity, { id: uid('act'), who: meId, text, time: 'Just now' }],
      },
    }))
    setNote('')
    toast('Comment posted')
  }

  const headerTitle = (
    <Crumbs items={[{ label: feature.label }, ...(record ? [{ label: record.title }] : [])]} />
  )

  if (!record) {
    return (
      <Panel title={headerTitle}>
        <EmptyState illustration="documents" title={'No ' + feature.label.toLowerCase() + ' yet'}
          text="Create a brief to track properties, notes and activity in one view.">
          <Button kind="primary" onClick={createStarter}>Create brief</Button>
        </EmptyState>
      </Panel>
    )
  }

  return (
    <Panel title={headerTitle} actions={(
      <Button kind="ghost" icon="copy" onClick={() => copyWithToast(record.title, 'Title copied')}>Copy title</Button>
    )}>
      <Stack padding={6} gap={6}>
        <Stack gap={3}>
          <Text as="h1" variant="title" tone="heading" className="type-title">{record.title}</Text>
          <Textarea bare autoSize className="type-reading" rows={2} aria-label="Description"
            placeholder="Add a description…" value={record.description}
            onChange={event => patchRecord({ description: event.target.value })} />
        </Stack>
        <PropertyList>
          <PropertySection title="Properties">
            <PropertyRow ref={statusPop.ref} icon={<StatusIcon status={record.status} />} label="Status"
              aria-haspopup="menu" aria-expanded={statusPop.open} onClick={statusPop.toggle}>
              {statusLabel(record.status)}
            </PropertyRow>
            <PropertyRow ref={priorityPop.ref} icon={<PriorityIcon priority={record.priority} />} label="Priority"
              aria-haspopup="menu" aria-expanded={priorityPop.open} onClick={priorityPop.toggle}>
              {priorityLabel(record.priority)}
            </PropertyRow>
            <PropertyRow icon="calendar" label="Updated">{record.updated}</PropertyRow>
          </PropertySection>
        </PropertyList>
        <Divider />
        <ActivityTimeline title="Activity"
          footer={(
            <Composer variant="comment" value={note} onChange={setNote} onSubmit={postComment}
              placeholder="Leave a comment…" submitLabel="Post" leading={<Avatar id={meId} size={18} />} />
          )}>
          {record.activity.map(entry => (
            <ActivityItem key={entry.id} actor={entry.who} action={entry.action} time={entry.time}>
              {entry.text}
            </ActivityItem>
          ))}
        </ActivityTimeline>
      </Stack>
      {statusPop.open && (
        <Menu anchor={statusPop.anchor} onClose={statusPop.close} items={STATUSES.map(status => ({
          id: status.id,
          label: status.label,
          iconNode: <StatusIcon status={status.id} />,
          checked: record.status === status.id,
          radio: true,
          onSelect: () => { patchRecord({ status: status.id }); toast('Status set to ' + status.label) },
        }))} />
      )}
      {priorityPop.open && (
        <Menu anchor={priorityPop.anchor} onClose={priorityPop.close} items={PRIORITIES.map(priority => ({
          id: priority.id,
          label: priority.label,
          icon: priority.icon,
          checked: record.priority === priority.id,
          radio: true,
          onSelect: () => { patchRecord({ priority: priority.id }); toast('Priority set to ' + priority.label) },
        }))} />
      )}
    </Panel>
  )
}
