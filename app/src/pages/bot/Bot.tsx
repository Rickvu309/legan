import { useEffect, useMemo, useRef, useState } from 'react'
import type { Need } from '../../../../shared/index.ts'
import { Button, Callout, Icon, IconButton, Panel, SidePane, Spinner, Stack, Text, toast, useHotkey } from '../../design-system/index.ts'
import { navigate, useRoute } from '../../lib/router.ts'
import { getState, subscribe } from '../../lib/store.ts'
import type { Source } from './conversation.ts'
import { Conversation } from './Conversation.tsx'
import { Find } from './Find.tsx'
import { removeConversation } from './removing.tsx'
import { addressOf, isPlain, paneAt, type Pane } from './pane.ts'
import { saidIn } from './controls.ts'
import { Settings } from './Settings.tsx'
import { AllWork, Now } from './Work.tsx'
import { useConversation, useNow } from './useConversation.ts'
import { nowRows, workChanged } from './work.ts'
import './bot.css'

const WORK_EVERY_MS = 5000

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

export const LoadFailed = ({ retry }: { retry: () => void }) => (
  <Stack className="bot-column bot-error">
    <Callout role="alert" tone="error" title="Couldn’t load Bot">
      <Stack align="start">Check your connection and try again.<Button size="sm" onClick={retry}>Try again</Button></Stack>
    </Callout>
  </Stack>
)

const TITLES: Record<Pane, string> = { work: 'All work', settings: 'Bot settings', search: 'Search' }

export function Bot({ source }: { source: Source }) {
  const { store, loaded } = useConversation(source)
  const { needs, failed } = useNeeds(source)
  const route = useRoute()
  const pane = paneAt(route.query)
  const setPane = (next: Pane | null) => navigate(addressOf(next), { replace: !next })
  const now = useNow()
  const rows = useMemo(() => needs && nowRows(needs), [needs])
  const isReady = loaded.status === 'ready'
  const hasArrived = useRef(false)
  useEffect(() => {
    if (!isReady || hasArrived.current) return
    hasArrived.current = true
    if (loaded.state?.on === false && isPlain(route)) navigate(addressOf('settings'), { replace: true })
  }, [isReady])
  const page = useRef<HTMLDivElement>(null)
  useHotkey('/', () => {
    const field = page.current?.querySelector<HTMLInputElement>('.bot-find input')
    if (field) field.focus()
    else setPane('search')
  }, { enabled: isReady, within: page })
  const find = async (id: string, isBeside: boolean) => {
    if (!isBeside) setPane(null)
    const done = await store.find(id)
    if (done !== 'shown') toast(done === 'gone' ? 'This message is deleted' : 'Couldn’t open this message', { tone: 'error' })
  }
  const button = (id: Pane, icon: string, label: string) => <IconButton icon={icon} label={label} aria-expanded={pane === id} onClick={() => setPane(pane === id ? null : id)} />
  return (
    <div ref={page} className="bot">
      <Panel title={<><Icon name="agent" /><Text as="h1" weight="medium">Bot</Text></>} bodyClassName="bot-body"
        actions={isReady && <>{button('search', 'search', 'Search messages')}{button('settings', 'gear', 'Bot settings')}</>}>
        {loaded.status === 'loading' ? <Stack padding={8} align="center"><Spinner label="Loading Bot" /></Stack>
          : loaded.status === 'failed' ? <LoadFailed retry={() => void store.retry()} /> : <>
            <Now rows={rows} failed={failed} all={() => setPane('work')} />
            <Conversation loaded={loaded} store={store} source={source} needs={needs} now={now} settings={() => setPane('settings')} />
          </>}
      </Panel>
      {pane && <SidePane id="bot" initial={432} title={TITLES[pane]} onClose={() => setPane(null)}>
        {pane === 'work' ? <AllWork rows={rows ?? []} />
          : pane === 'search' ? <Find source={source} picked={loaded.found?.id ?? null} now={now} open={(id, isBeside) => void find(id, isBeside)} />
            : <Settings source={source} said={saidIn(loaded.entries)} on={loaded.state?.on ?? false} back={() => setPane(null)} clear={loaded.entries.length ? () => void removeConversation(source, store) : null} />}
      </SidePane>}
    </div>
  )
}
