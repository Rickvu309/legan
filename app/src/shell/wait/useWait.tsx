import { useEffect, useState, type ElementType } from 'react'
import { Button, EmptyState, Panel, Spinner, Stack } from '../../design-system/index.ts'
import { useStore } from '../../lib/store.ts'
import { LOADING_MS, UNREACHED_MS, serverAnswered, surePage, waitShows } from './waitRule.ts'

function Waiting({ as }: { as: ElementType | undefined }) {
  const [waited, setWaited] = useState(0)
  useEffect(() => {
    const timers = [LOADING_MS, UNREACHED_MS].map(ms => setTimeout(() => setWaited(ms), ms))
    return () => timers.forEach(clearTimeout)
  }, [])
  const shows = waitShows(waited)
  if (shows === 'unreached') return (
    <Panel as={as} title="">
      <EmptyState title="Legan can’t be reached" text="Check your connection, then try again.">
        <Button kind="primary" onClick={() => location.reload()}>Try again</Button>
      </EmptyState>
    </Panel>
  )
  return (
    <Panel as={as} title="" aria-busy="true">
      {shows === 'loading' && <Stack padding={8} align="center"><Spinner /></Stack>}
    </Panel>
  )
}

export function useWait(address: string | null | undefined, found: boolean, as?: ElementType) {
  const id = address ?? null
  const answered = useStore(s => serverAnswered(s.remote))
  const [sure, setSure] = useState<string | null>(null)
  const next = surePage(sure, id, found || answered)
  if (next !== sure) setSure(next)
  return found || next === id ? null : <Waiting key={id} as={as} />
}
