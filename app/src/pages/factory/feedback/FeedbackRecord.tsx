import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { IssueFile, MaxPictureBytes } from '../../../../../shared/index.ts'
import { ActionMenu, ActivityItem, Avatar, Button, IconButton, Input, PropertyList, toast, Tooltip } from '../../../design-system/index.ts'
import { FileRow, openFilePreview } from '../../../lib/files/FileView.tsx'
import { ACCEPT, formatSize, kindOf } from '../../../lib/files/files.ts'
import { useTime } from '../../../lib/presentation.ts'
import { useStore } from '../../../lib/store.ts'
import { useUploads } from '../../../lib/uploads/uploads.ts'
import { StillPicture } from '../../workspace/documents/index.ts'
import { RecordComments, type RecordEvent } from '../kit/RecordComments.tsx'
import { RefRow, Section, Title } from '../kit/RecordPage.tsx'
import { SaveNote, SaveProblem } from '../kit/SaveNote.tsx'
import { currentRecord, editRecord, useEdits } from '../kit/useEdits.ts'
import { rememberFile } from './restoreFile.ts'
import { setItem, setItemStatus } from './actions.ts'
import { PlaceTag, TypeTag } from './marks.tsx'
import { labelItems, sourceItems, statusItems, themeItems, typeItems } from './menus.tsx'
import { PLACE, type Item, type ThemeRow } from './model.ts'
import { whoOf } from './Quote.tsx'
import { AddWork, ArchivedNote, ConnectedWork, FactRow, Labels, PickRow, ThemeWork } from './SheetParts.tsx'
import { markedLines, oneLine, pickedQuote, wordsOf } from './words.ts'
import { openMakeWork } from './MakeWork.tsx'
import { whenText } from '../kit/clock.ts'

const MOST_BYTES: MaxPictureBytes = 10_000_000

type Props = { item: Item; themes: readonly ThemeRow[]; sources: readonly string[]; onTheme: (anchor: HTMLElement) => void; onDismiss: () => void }

export function FeedbackRecord({ item: saved, themes, sources, onTheme, onDismiss }: Props) {
  const edits = useEdits('feedback', saved)
  const item = { ...saved, ...edits.value }
  const labels = useStore(s => s.labels)
  const { place, of } = saved
  const themeButton = useRef<HTMLButtonElement>(null)
  return (
    <div className="fb-record">
      <div className="fb-main">
        <Title label="Feedback title" value={item.title} onChange={title => edits.edit({ title })} />
        <SaveNote edits={edits} />
        <SaveProblem edits={edits} recordKey={item.key} />
        <ArchivedNote kind="feedback" record={item} />
        {place === 'new' && !item.archivedAt && (
          <div className="fb-next">
            <Tooltip label="Add to a theme" keys="T"><Button ref={themeButton} kind="primary" size="sm" aria-haspopup="menu" aria-keyshortcuts="T" onClick={() => onTheme(themeButton.current!)}>Add to a theme</Button></Tooltip>
            <Button size="sm" icon="facWorkOrders" onClick={() => openMakeWork({ project: item.project, from: { kind: 'feedback', id: item.id, key: item.key }, title: item.title, make: 'workOrder', quotes: [item] })}>New work order</Button>
            <Tooltip label="Dismiss" keys="D"><Button size="sm" aria-keyshortcuts="D" onClick={onDismiss}>Dismiss</Button></Tooltip>
          </div>
        )}
        <Words item={item} />
        {of && (
          <Section title="Theme" action={<ActionMenu label="Theme options" width={320} search placeholder="Find or name a theme…" items={themeItems({ project: item.project, themes, items: () => [item] })('')} />}>
            <div className="fac-refs"><RefRow kind="theme" record={of} end={PLACE[of.status].words} /></div>
            <ThemeWork theme={of} />
          </Section>
        )}
        <Files item={item}>
          <AddWork from={{ kind: 'feedback', record: item }} quotes={[item]} />
        </Files>
        <ConnectedWork from={{ kind: 'feedback', record: item }} quotes={[item]} />
        <Activity item={item} />
      </div>
      <aside className="fb-side" aria-label="Feedback details">
        <PropertyList>
          {of && place !== 'dismissed'
            ? <Tooltip label={`Follows ${of.key}`}><div><FactRow label="Status"><PlaceTag place={place} /></FactRow></div></Tooltip>
            : <PickRow label="Status" items={statusItems(item.status, status => setItemStatus([item], status))}><PlaceTag place={place} /></PickRow>}
          {!of && <PickRow label="Theme" search="Find or name a theme…" placeholder="Add to a theme" items={themeItems({ project: item.project, themes, items: () => [item] })}>{''}</PickRow>}
          <PickRow label="Type" items={typeItems(item.type, type => setItem(item, { type }, `${item.key} has a new type`))}><TypeTag type={item.type} /></PickRow>
          <FromRow key={item.id} value={item.from} onChange={from => edits.edit({ from })} />
          <PickRow label="Source" search="Find or type a source…" placeholder="Add source" items={sourceItems(sources, item.source, source => edits.edit({ source }))}>{item.source}</PickRow>
          <PickRow label="Labels" search="Find or name a label…" placeholder="Add labels" checkboxes items={labelItems(labels, item.labels, next => editRecord('feedback', item.id, { labels: next }))}>{item.labels.length ? <Labels ids={item.labels} /> : ''}</PickRow>
          <FactRow label="Received">{whenText(item.receivedAt)}</FactRow>
        </PropertyList>
      </aside>
    </div>
  )
}

function FromRow({ value, onChange }: { value: string; onChange: (from: string) => void }) {
  const [text, setText] = useState(value)
  const before = useRef<string | null>(null)
  const sent = useRef(value)
  useEffect(() => {
    if (sent.current === value) return
    sent.current = value
    if (before.current !== null) before.current = value
    setText(value)
  }, [value])
  const cleaned = (typed: string) => oneLine(typed).slice(0, 320)
  const type = (typed: string) => {
    setText(typed)
    sent.current = cleaned(typed)
    if (sent.current !== value) onChange(sent.current)
  }
  return (
    <div className="fb-prop">
      <span className="fb-prop-name" aria-hidden="true">From</span>
      <Input bare className="fb-from" aria-label="From" placeholder="Name or email" title={text} value={text} onChange={event => type(event.target.value)}
        onFocus={() => { before.current = value }}
        onBlur={() => {
          before.current = null
          setText(cleaned(text))
        }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape' && before.current !== null && text !== before.current) {
            event.preventDefault()
            event.stopPropagation()
            type(before.current)
          }
        }} />
    </div>
  )
}

function Words({ item }: { item: Item }) {
  const box = useRef<HTMLDivElement>(null)
  const [chosen, setChosen] = useState('')
  const picked = pickedQuote(item)
  const words = wordsOf(item.body)
  useEffect(() => {
    const read = () => {
      const selection = getSelection()
      const inside = selection && !selection.isCollapsed && box.current?.contains(selection.anchorNode) && box.current.contains(selection.focusNode)
      const text = inside ? oneLine(selection.toString()) : ''
      setChosen(text && oneLine(words).includes(text) ? text : '')
    }
    document.addEventListener('selectionchange', read)
    return () => document.removeEventListener('selectionchange', read)
  }, [words])
  const quote = (text: string | null) => {
    setItem(item, { quote: text }, text ? 'Quote picked' : 'The whole text is the quote')
    getSelection()?.removeAllRanges()
  }
  return (
    <section className="fb-words" aria-label="What they said">
      <div className="fb-who">
        <Avatar person={whoOf(item.from)} size={22} />
        <span className="fb-who-name">{item.from || 'No name'}</span>
        <span className="fb-who-meta">{[item.source, whenText(item.receivedAt, { day: true })].filter(Boolean).join(', ')}</span>
        <span className="spacer" />
        {chosen ? <Button size="sm" icon="quote" onMouseDown={event => event.preventDefault()} onClick={() => quote(chosen)}>Quote this part</Button>
          : picked && <Button size="sm" kind="ghost" onClick={() => quote(null)}>Quote all of it</Button>}
      </div>
      <div ref={box} className="fb-text">
        {words ? markedLines(item.body, picked).map((line, i) => <p key={i} dir="auto">{line.before}{line.marked && <mark>{line.marked}</mark>}{line.after}</p>) : <p className="fb-quiet">Only the title was sent.</p>}
      </div>
    </section>
  )
}

function Files({ item, children }: { item: Item; children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null)
  const latest = useRef(item.files)
  latest.current = item.files
  const save = (files: IssueFile[]) => {
    latest.current = files
    editRecord('feedback', item.id, { files })
  }
  const remove = (file: IssueFile) => {
    const before = latest.current
    save(before.filter(one => one.fileId !== file.fileId))
    const undo = rememberFile(item.id, before, file)
    toast(`${file.name} removed`, {
      onShow: undo.onShow,
      action: 'Undo', duration: 6000,
      onAction: () => {
        const current = currentRecord('feedback', item.id)?.files
        if (!current) return
        const restored = undo.restore(current)
        if (restored !== current) save(restored)
      },
    })
  }
  const uploads = useUploads({ onReady: file => save([...latest.current, file]) })
  const add = () => input.current?.click()
  const any = item.files.length + uploads.files.length > 0
  const pictures = item.files.filter(file => kindOf(file.name) === 'img')
  const built = pictures.filter(file => file.size <= MOST_BYTES).length
  return (
    <>
      <input ref={input} type="file" multiple hidden accept={ACCEPT} aria-label="Files" onChange={event => { uploads.add([...event.target.files ?? []]); event.target.value = '' }} />
      {any && (
        <Section title="Files" count={item.files.length} action={<IconButton size="sm" icon="plus" label="Add files" onClick={add} />}>
        {pictures.length > 0 && (
          <ul className="fb-pictures">
            {pictures.map(file => (
              <li key={file.fileId}>
                <StillPicture picture={{ file: file.fileId, alt: file.name, width: 0, height: 0 }} />
                <span className="fb-picture-name"><span title={file.name}>{file.name}</span><IconButton size="sm" icon="close" label={`Remove ${file.name}`} onClick={() => remove(file)} /></span>
                <span>{[formatSize(file.size), file.size > MOST_BYTES && 'Too large for a build (over 10 MB)'].filter(Boolean).join('. ')}</span>
              </li>
            ))}
          </ul>
        )}
        {built > 0 && <p className="fb-quiet">{built === 1 ? 'A build of work made from this feedback gets the picture.' : 'A build of work made from this feedback gets the pictures.'}</p>}
        <div className="fb-files">
          {item.files.filter(file => !pictures.includes(file)).map(file => <FileRow key={file.fileId} file={file} onOpen={() => openFilePreview(file)} onRemove={() => remove(file)} removeLabel="Remove file" />)}
          {uploads.files.map(file => (
            <p key={file.key} className="fb-quiet">{file.name}: {file.error ?? 'Uploading…'} {file.error && <Button size="sm" kind="ghost" onClick={() => uploads.remove(file.key)}>Clear</Button>}</p>
          ))}
        </div>
        </Section>
      )}
      <div className="fb-more">
        {!any && <Button size="sm" kind="ghost" icon="attach" onClick={add}>Add files</Button>}
        {children}
      </div>
    </>
  )
}

function Activity({ item }: { item: Item }) {
  const time = useTime()
  const { id, project, receivedAt, createdAt, from, source } = item
  const events = useMemo((): RecordEvent[] => {
    const came = `came in${source && ` by ${source.toLowerCase()}`}`
    return [
      { id: 'received', at: receivedAt, node: <ActivityItem icon="facFeedback" action={from ? `Feedback from ${from} ${came}` : `Feedback ${came}`} time={time(whenText(receivedAt))} /> },
      ...(createdAt.slice(0, 16) !== receivedAt.slice(0, 16) ? [{ id: 'added', at: createdAt, node: <ActivityItem icon="plus" action="Added to Legan" time={time(whenText(createdAt))} /> }] : []),
    ]
  }, [receivedAt, createdAt, from, source, time])
  return <RecordComments on={{ kind: 'feedback', id }} project={project} events={events} />
}
