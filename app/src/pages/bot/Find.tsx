import { useEffect, useRef, useState, type MouseEvent } from 'react'
import type { BotHit } from '../../../../shared/index.ts'
import { Button, Callout, Icon, IconButton, Inline, Input, Spinner, Stack, Text } from '../../design-system/index.ts'
import type { Source } from './conversation.ts'
import { channelName, dayOf, timeOf, whyOf } from './words.ts'

const PAUSE_MS = 250
const MOST = 200

type Found = { words: string; status: 'idle' | 'loading' | 'ready' | 'failed'; hits: BotHit[]; before: string | null; why?: string }

const NONE: Found = { words: '', status: 'idle', hits: [], before: null }

const countOf = ({ hits, before }: Found) => (before ? `First ${hits.length} messages` : hits.length === 1 ? '1 message' : `${hits.length} messages`)

const whoOf = ({ author, origin, channel }: BotHit) => [origin === 'outside' && author === 'person' ? 'Received' : author === 'person' ? 'You' : 'Legan', channelName(channel)].filter(Boolean).join(', ')

export function Find({ source, picked, now, open }: { source: Pick<Source, 'search'>; picked: string | null; now: Date; open: (id: string, isBeside: boolean) => void }) {
  const [text, setText] = useState('')
  const [found, setFound] = useState(NONE)
  const field = useRef<HTMLInputElement>(null)
  const asked = useRef(0)
  const words = text.trim()

  async function read(wanted: string, from: Found | null) {
    const mine = ++asked.current
    setFound(before => ({ ...(from ?? before), words: wanted, status: 'loading' }))
    const next = await source.search(wanted, from?.before ?? null).catch((error: unknown) => ({ why: whyOf(error) }))
    if (mine !== asked.current) return
    setFound(before => ('why' in next ? { ...before, status: 'failed', why: next.why } : { words: wanted, status: 'ready', hits: [...(from?.hits ?? []), ...next.hits], before: next.before }))
  }

  useEffect(() => {
    if (!words) {
      asked.current++
      setFound(NONE)
      return undefined
    }
    const timer = setTimeout(() => void read(words, null), PAUSE_MS)
    return () => clearTimeout(timer)
  }, [words, source])
  useEffect(() => () => { asked.current++ }, [])
  useEffect(() => { field.current?.focus({ preventScroll: true }) }, [])

  const clear = () => {
    setText('')
    field.current?.focus()
  }
  const pick = (event: MouseEvent<HTMLElement>, id: string) => open(id, event.currentTarget.closest('.side-pane')?.getAttribute('data-place') === 'beside')
  const { status, hits, before } = found
  const isMore = status === 'loading' && hits.length > 0 && found.words === words
  return (
    <Stack padding={3} gap={3} className="bot-find">
      <div className="bot-find-field">
        <Icon name="search" />
        <Input ref={field} role="searchbox" value={text} maxLength={MOST} aria-label="Search messages" placeholder="Search messages" autoComplete="off" spellCheck={false} onChange={event => setText(event.target.value)} />
        {text && <IconButton size="sm" icon="close" label="Clear search" onClick={clear} />}
      </div>
      <p className="sr-only" role="status">{status === 'ready' && hits.length > 0 ? countOf(found) : ''}</p>
      {status === 'failed' ? (
        <Callout role="alert" tone="error" title="Couldn’t search"><Stack align="start">{found.why}<Button size="sm" onClick={() => void read(words, hits.length && before ? found : null)}>Try again</Button></Stack></Callout>
      ) : status === 'loading' && !hits.length ? <Stack padding={4} align="center"><Spinner label="Searching" /></Stack>
        : status === 'ready' && !hits.length ? <Stack align="start" padding={2}><Text tone="muted" role="status">No messages match “{found.words}”</Text><Button size="sm" onClick={clear}>Clear search</Button></Stack>
          : hits.length > 0 && <>
            <ul className="bot-hits" aria-label="Messages found">
              {hits.map(hit => (
                <li key={hit.id}>
                  <Button variant="ghost" className="bot-hit" aria-current={hit.id === picked || undefined} onClick={event => pick(event, hit.id)}>
                    <Inline justify="between" gap={2}><Text size="xs" tone="muted">{whoOf(hit)}</Text><Text size="xs" tone="muted" tabular>{dayOf(hit.at, now)}, {timeOf(hit.at)}</Text></Inline>
                    <span className="bot-hit-text">{hit.text}</span>
                  </Button>
                </li>
              ))}
            </ul>
            {before && <Button size="sm" loading={isMore} onClick={() => void read(words, found)}>Show more</Button>}
          </>}
    </Stack>
  )
}
