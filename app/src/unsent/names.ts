import type { textLeft } from '../lib/remote/leftText.ts'

export type LeftText = ReturnType<typeof textLeft>[number]

const FACTORY = ' in the Factory'
const FIRST: Partial<Record<string, string>> = { work: 'Message to Legan', session: 'Message to Legan', start: 'Message to Legan', attempt: 'Answer to Legan', 'factory-chat': 'Message to Legan' + FACTORY, reply: 'Reply to a comment' }
const IN_FACTORY: Partial<Record<string, string>> = { comment: 'Comment', reply: 'Reply to a comment', new: 'New item', edit: 'Edit', field: 'Edit', 'comment-edit': 'Edit to a comment', title: 'Title', review: 'Review', result: 'Test result' }

export function nameOf({ store, id }: LeftText): string {
  if (store === 'issueDrafts') return 'New issue'
  if (store === 'documents') return 'Document'
  if (store === 'changes') return id.startsWith('issues/') ? `Change to ${id.slice('issues/'.length)}` : 'Change that wasn’t saved'
  if (id.endsWith(':files:unsent')) return 'Files that weren’t sent'
  const [first = '', kind = ''] = id.split(':')
  if (first === 'comment') return `Comment on ${kind}`
  if (first === 'factory') return (IN_FACTORY[kind] ?? 'Message to Legan') + FACTORY
  if (first === 'activity') return (kind === 'comment' ? 'Comment' : 'Update') + (id.includes(':project:') ? ' on a project' : ' on an initiative')
  return FIRST[first] ?? 'Draft'
}
