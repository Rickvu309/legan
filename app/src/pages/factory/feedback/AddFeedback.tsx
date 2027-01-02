import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Dialog, Field, Input, SegmentedControl, Select, Tag, Textarea, Tooltip, openDialog, toast, useCut } from '../../../design-system/index.ts'
import { FileRow } from '../../../lib/files/FileView.tsx'
import { ACCEPT } from '../../../lib/files/files.ts'
import { readImport } from '../../../lib/importText/importText.ts'
import type { DraftKey } from '../kit/edits.ts'
import { cutText } from '../../../lib/cutText.ts'
import { saveDraft } from '../../../lib/drafts.ts'
import { navigate } from '../../../lib/router.ts'
import { getState, useStore } from '../../../lib/store.ts'
import { useUploads } from '../../../lib/uploads/uploads.ts'
import { arrived, factoryApi } from '../api.ts'
import { recordPath } from '../kit/kinds.ts'
import { sendOnce } from '../kit/sendOnce.ts'
import { problemOf } from './actions.ts'
import { TypeTag } from './marks.tsx'
import { SOURCES, TYPE, TYPES, counted } from './model.ts'
import { MAX_WORDS, MOST_AT_ONCE, readPasted } from './paste.ts'
import { titleFrom } from './words.ts'
import { readForm, writeForm, type FeedbackForm } from './form.ts'

type Mode = 'one' | 'many'

const MODES = [{ id: 'one', label: 'One' }, { id: 'many', label: 'Many' }]
const SOURCE_OPTIONS = SOURCES.map(name => ({ value: name, label: name }))
const TYPE_OPTIONS = TYPES.map(id => ({ value: id, label: TYPE[id].words }))
const MAX_FILE = 5_000_000
const MOST_IN_TIP = 400
const EXAMPLE = 'The export stops at 100 rows\nCan I get an email when a report is ready?'

export function openAddFeedback(project: string, mode: Mode = 'one'): void {
  openDialog(close => <AddFeedback project={project} first={mode} close={close} />)
}

function useAddDraft(key: DraftKey): [string, (text: string) => void] {
  const text = useStore(s => s.composerDrafts[key] ?? '')
  return [text, value => saveDraft(key, value)]
}

function useForm(project: string): [FeedbackForm, (change: Partial<FeedbackForm>) => void] {
  const key = `factory:feedback-form:${project}` as const
  const saved = useStore(s => s.composerDrafts[key] ?? '')
  return [readForm(saved), change => saveDraft(key, writeForm({ ...readForm(getState().composerDrafts[key] ?? ''), ...change }))]
}

function PreviewText({ text }: { text: string }) {
  const [words, cut] = useCut<HTMLSpanElement>()
  return <Tooltip label={cut ? cutText(text, MOST_IN_TIP) : ''} align="start"><span ref={words} className="fb-preview-text">{text}</span></Tooltip>
}

function AddFeedback({ project, first, close }: { project: string; first: Mode; close: () => void }) {
  const [mode, setMode] = useState<Mode>(first)
  const [words, setWords] = useAddDraft(`factory:new:feedback:${project}`)
  const [pasted, setPasted] = useAddDraft(`factory:new:feedback-many:${project}`)
  const [{ from, source, type }, setForm] = useForm(project)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const uploads = useUploads()
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => { here.current = false }
  }, [])
  const text = useRef<HTMLTextAreaElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const table = useRef<HTMLInputElement>(null)
  const read = useMemo(() => readPasted(pasted, source), [pasted, source])
  const good = read.rows.filter(row => !row.problem)
  const bad = read.rows.length - good.length

  const send = async () => {
    if (busy) return
    const missing = mode === 'one' ? !titleFrom(words) && 'Write what they said.' : !good.length && (bad ? 'None of these can be added yet.' : 'Paste some feedback first.')
    if (missing) {
      setProblem(missing)
      text.current?.focus()
      return
    }
    if (mode === 'one' && words.length > MAX_WORDS) return setProblem(`Keep it under ${MAX_WORDS.toLocaleString('en-US')} characters.`)
    if (mode === 'one' && uploads.uploading) return setProblem('Wait until the files are uploaded.')
    setBusy(true)
    setProblem('')
    try {
      if (mode === 'one') {
        const input = { project, title: titleFrom(words), text: words, from: from.trim(), source, type, files: uploads.ready }
        const made = await sendOnce(['feedback', input], requestId => factoryApi().createFeedback({ requestId, ...input }))
        await arrived('feedback', made.id)
        setWords('')
        setForm({ from: '', source: '', type: 'other' })
        toast(`${made.key} created`, { replaceKey: 'feedback' })
        if (here.current) navigate(recordPath('feedback', made.key))
      } else {
        const input = { project, items: good.map(({ item: { receivedAt, ...item } }) => ({ ...item, ...(receivedAt && { receivedAt }) })) }
        const made = await sendOnce(['feedback-many', input], requestId => factoryApi().addManyFeedback({ requestId, ...input }))
        const last = made.at(-1)
        if (last) await arrived('feedback', last.id)
        setPasted('')
        setForm({ source: '' })
        toast(`${counted(made.length, 'piece', 'pieces')} of feedback created`, { replaceKey: 'feedback' })
      }
      close()
    } catch (error) {
      setBusy(false)
      setProblem(problemOf(error, 'Your text is kept here.'))
    }
  }

  const readFile = async (file: File | undefined) => {
    if (!file) return
    if (file.size > MAX_FILE) return setProblem('This file is over 5 MB. Split it in parts.')
    const result = await readImport(file)
    if ('error' in result) return setProblem(result.error)
    setPasted(result.text)
    setProblem('')
  }

  return (
    <Dialog title="New feedback" width={672} className="fb-add-dialog" onClose={close} initialFocus={text} onKeyDown={event => {
      if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return
      event.preventDefault()
      void send()
    }} footer={<>
      <Button kind="ghost" onClick={close}>Cancel</Button>
      <Button kind="primary" loading={busy} onClick={() => void send()}>{mode === 'many' && good.length ? `Add ${good.length}` : 'Create feedback'}</Button>
    </>}>
      <div className="dialog-body fb-dialog">
        <SegmentedControl label="How many" options={MODES} value={mode} onChange={id => { setMode(id as Mode); setProblem('') }} />
        {mode === 'one' ? (
          <>
            <Field label="What did they say?" error={problem}>
              <Textarea bordered ref={text} rows={6} placeholder="Use their own words" value={words} onChange={event => { setWords(event.target.value); setProblem('') }} />
            </Field>
            <div className="fb-fields">
              <Field label="From"><Input placeholder="Name or email" maxLength={320} value={from} onChange={event => setForm({ from: event.target.value })} /></Field>
              <Field label="Source"><Select variant="field" ariaLabel="Source" placeholder="Choose" options={SOURCE_OPTIONS} value={source} onChange={value => setForm({ source: value })} /></Field>
              <Field label="Type"><Select variant="field" ariaLabel="Type" options={TYPE_OPTIONS} value={type} onChange={value => setForm({ type: TYPES.find(id => id === value) ?? 'other' })} /></Field>
            </div>
            <div className="fb-files">
              {uploads.files.map(file => file.state === 'ready'
                ? <FileRow key={file.key} file={{ name: file.name, fileId: file.fileId!, size: file.size! }} onRemove={() => uploads.remove(file.key)} removeLabel="Remove file" />
                : <p key={file.key} className="fb-quiet">{file.name}: {file.error ?? 'Uploading…'}</p>)}
              <input ref={files} type="file" multiple hidden accept={ACCEPT} aria-label="Files" onChange={event => { uploads.add([...event.target.files ?? []]); event.target.value = '' }} />
              <Button size="sm" icon="attach" onClick={() => files.current?.click()}>Attach files</Button>
            </div>
          </>
        ) : (
          <>
            <Field label="Feedback" description="One per line. Or a CSV with a text column, and title, from, source, type or date if you have them." error={problem}>
              <Textarea bordered ref={text} rows={6} placeholder={EXAMPLE} value={pasted} onChange={event => { setPasted(event.target.value); setProblem('') }} />
            </Field>
            <div className="fb-many-tools">
              <input ref={table} type="file" hidden accept=".csv,.tsv,.txt,text/csv" aria-label="Feedback file" onChange={event => { void readFile(event.target.files?.[0]); event.target.value = '' }} />
              <Button size="sm" icon="file" onClick={() => table.current?.click()}>Choose a file</Button>
              <Select ariaLabel="Source" placeholder="Source for all" size="sm" options={SOURCE_OPTIONS} value={source} onChange={value => setForm({ source: value })} />
            </div>
            {read.rows.length > 0 && (
              <section className="fb-preview" aria-label="Preview">
                <p className="fb-hint" role="status">
                  {counted(good.length, 'piece', 'pieces')} of feedback{read.asTable && ', read as a table'}.
                  {bad > 0 && ` ${counted(bad, 'row')} will be left out.`}
                  {read.skipped > 0 && ` Only the first ${MOST_AT_ONCE} are read. Add the other ${read.skipped.toLocaleString('en-US')} after these.`}
                </p>
                <ol className="fb-preview-list" tabIndex={0} aria-label="Feedback to add">
                  {read.rows.map(({ n, item, problem: wrong }) => (
                    <li key={n} data-wrong={!!wrong || undefined}>
                      <span className="fb-preview-n">{n}</span>
                      <PreviewText text={item.text || 'Empty'} />
                      {wrong ? <Tag tone="danger">{wrong}</Tag> : <><span className="fb-preview-from">{[item.from, item.source].filter(Boolean).join(', ')}</span>{item.type !== 'other' && <TypeTag type={item.type} />}</>}
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </>
        )}
      </div>
    </Dialog>
  )
}
