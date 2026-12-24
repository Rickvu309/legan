import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { getState, subscribe, update } from '../../lib/store.ts'
import { createConversation, type Conversation, type ConversationStore, type Source } from './conversation.ts'

const MINUTE_MS = 60_000

export function useNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), MINUTE_MS)
    return () => clearInterval(timer)
  }, [])
  return now
}

export function useConversation(source: Source): { store: ConversationStore; loaded: Conversation } {
  const store = useMemo(() => createConversation(source), [source])
  const loaded = useSyncExternalStore(store.subscribe, store.get)
  useEffect(() => store.start(), [store])
  useEffect(() => {
    let computers = getState().computers
    return subscribe(() => {
      const next = getState().computers
      if (next !== computers) void store.readState()
      computers = next
    }) as () => void
  }, [store])
  const on = loaded.state?.on
  useEffect(() => { if (on !== undefined && on !== getState().conversation) update({ conversation: on }) }, [on])
  return { store, loaded }
}
