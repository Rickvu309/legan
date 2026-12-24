import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { Need } from '../../../../shared/index.ts'
import { Button, Callout, Icon, IconButton, Panel, SidePane, Spinner, Stack, Text } from '../../design-system/index.ts'
import { getState, subscribe } from '../../lib/store.ts'
import { createConversation, type Source } from './conversation.ts'
import { Conversation } from './Conversation.tsx'
import { removeConversation } from './removing.tsx'
import { saidIn } from './controls.ts'
import { Settings } from './Settings.tsx'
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

export function Bot({ source, open = null }: { source: Source; open?: 'settings' | null }) {
  const store = useMemo(() => createConversation(source), [source])
  const loaded = useSyncExternalStore(store.subscribe, store.get)
  const { needs, failed } = useNeeds(source)
  const [pane, setPane] = useState<'now' | 'settings' | null>(open)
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
        actions={loaded.status === 'ready' && <IconButton icon="gear" label="Bot settings" aria-expanded={pane === 'settings'} onClick={() => setPane(pane === 'settings' ? null : 'settings')} />}>
        {loaded.status === 'loading' ? <Stack padding={8} align="center"><Spinner label="Loading Bot" /></Stack>
          : loaded.status === 'failed' ? (
            <Stack className="bot-column bot-error">
              <Callout role="alert" tone="error" title="Couldn’t load Bot">
                <Stack align="start">Check your connection and try again.<Button size="sm" onClick={() => void store.retry()}>Try again</Button></Stack>
              </Callout>
            </Stack>
          ) : <>
            <Now rows={rows} failed={failed} all={() => setPane('now')} />
            <Conversation loaded={loaded} store={store} source={source} needs={needs} now={now} settings={() => setPane('settings')} />
          </>}
      </Panel>
      {pane && <SidePane id="bot" initial={432} title={pane === 'now' ? 'Now' : 'Bot settings'} onClose={() => setPane(null)}>
        {pane === 'now' ? <AllWork rows={rows ?? []} /> : <Settings source={source} said={saidIn(loaded.entries)} on={loaded.state?.on ?? false} clear={loaded.state?.on && loaded.entries.length ? () => void removeConversation(source, store) : null} />}
      </SidePane>}
    </div>
  )
}
