export type More = { text: string; to: 'card' | 'reply' }

export function moreOf({ replies, cut, resolved }: { replies: number; cut: boolean; resolved: boolean }): More | null {
  if (replies) return { text: replies === 1 ? 'Show 1 reply' : `Show ${replies} replies`, to: 'card' }
  if (cut) return { text: 'Show all', to: 'card' }
  return resolved ? null : { text: 'Reply', to: 'reply' }
}
