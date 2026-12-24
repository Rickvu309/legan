import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { Need } from '../../../../shared/index.ts'
import { ActionMenu, Button, Callout, Icon, Panel, SidePane, Spinner, Stack, Text } from '../../design-system/index.ts'
import { getState, subscribe } from '../../lib/store.ts'
import { createConversation, type Source } from './conversation.ts'
import { Conversation } from './Conversation.tsx'
import { removeConversation } from './removing.tsx'
import { AllWork, Now } from './Work.tsx'
import { nowRows, workChanged } from './work.ts'
import './bot.css'

const WORK_EVERY_MS = 5000
const MINUTE_MS = 60_000

function useNeeds(source: Source): { needs: Need[] | null; failed: boolean } {
  const [read, setRead] = useState<{ needs: Need[] | null; failed: boolean }>({ needs: null, failed: false })
  useEffect(() => {
    let gone = false
    let busy = false
    let wanted = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let last = getState()
    const load = async () => {
      timer = undefined
      wanted = false
      busy = true
      const needs = await source.needs().catch(() => null)
      if (gone) return
      busy = false
      setRead(before => (needs ? { needs, failed: false } : { ...before, failed: true }))
      if (wanted) soon()
    }
    const soon = () => {
      wanted = true
      if (busy || timer || document.visibilityState === 'hidden') return
      timer = setTimeout(() => void load(), WORK_EVERY_MS)
    }
    const stop = subscribe(() => {
      const now = getState()
      if (workChanged(last, now)) soon()
      last = now
    })
    const onVisible = () => { if (document.visibilityState === 'visible' && wanted) soon() }
    document.addEventListener('visibilitychange', onVisible)
    void load()
    return () => {
      gone = true
      clearTimeout(timer)
      stop()
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [source])
  return read
}

function useNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), MINUTE_MS)
    return () => clearInterval(timer)
  }, [])
  return now
}

export function Bot({ source }: { source: Source }) {
  const store = useMemo(() => createConversation(source), [source])
  const loaded = useSyncExternalStore(store.subscribe, store.get)
  const { needs, failed } = useNeeds(source)
  const [all, setAll] = useState(false)
  const now = useNow()
  const rows = useMemo(() => needs && nowRows(needs), [needs])
  useEffect(() => store.start(), [store])
  useEffect(() => {
    let computers = getState().computers
    return subscribe(() => {
      const next = getState().computers
      if (next !== computers) void store.readState()
      computers = next
    }) as () => void
  }, [store])
  return (
    <div className="bot">
      <Panel title={<><Icon name="agent" /><Text as="h1" weight="medium">Bot</Text></>} bodyClassName="bot-body"
        actions={loaded.state?.on && loaded.entries.length > 0 && <ActionMenu label="Conversation actions" align="end" items={[
          { id: 'delete', label: 'Delete conversation', icon: 'trash', danger: true, onSelect: () => void removeConversation(source, store) },
        ]} />}>
        {loaded.status === 'loading' ? <Stack padding={8} align="center"><Spinner label="Loading Bot" /></Stack>
          : loaded.status === 'failed' ? (
            <Stack className="bot-column bot-error">
              <Callout role="alert" tone="error" title="Couldn’t load Bot">
                <Stack align="start">Check your connection and try again.<Button size="sm" onClick={() => void store.retry()}>Try again</Button></Stack>
              </Callout>
            </Stack>
          ) : <>
            <Now rows={rows} failed={failed} all={() => setAll(true)} />
            <Conversation loaded={loaded} store={store} source={source} needs={needs} now={now} />
          </>}
      </Panel>
      {all && <SidePane id="bot" initial={432} title="Now" onClose={() => setAll(false)}><AllWork rows={rows ?? []} /></SidePane>}
    </div>
  )
}
