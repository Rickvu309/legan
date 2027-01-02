import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Feedback, FeedbackStatus } from '../../../../../shared/index.ts'
import { Button, Dialog, Field, Input, openDialog, toast } from '../../../design-system/index.ts'
import { navigate } from '../../../lib/router.ts'
import { arrived, factoryApi } from '../api.ts'
import type { DraftKey } from '../kit/edits.ts'
import { askForCriterion } from '../work-orders/askedCriterion.ts'
import { useKeptText } from '../kit/keptText.ts'
import { recordPath } from '../kit/kinds.ts'
import { sendOnce } from '../kit/sendOnce.ts'
import { recordSaved } from '../kit/useEdits.ts'
import { problemOf } from './actions.ts'
import { counted } from './model.ts'
import { oneLine, quoteOf } from './words.ts'

type TitleDialogProps = { keep: DraftKey; heading: string; label: string; initial?: string; submit: string; onSubmit: (title: string) => Promise<void>; close: () => void; children?: ReactNode }

function TitleDialog({ keep, heading, label, initial = '', submit, onSubmit, close, children }: TitleDialogProps) {
  const [title, setTitle, clear] = useKeptText(keep, initial)
  const [state, setState] = useState<'idle' | 'busy'>('idle')
  const [problem, setProblem] = useState('')
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => { field.current?.select() }, [])
  const send = async () => {
    if (state === 'busy') return
    const words = oneLine(title)
    if (!words || words.length > 300) {
      setProblem(words ? 'Keep the title under 300 characters.' : 'Give it a title.')
      field.current?.focus()
      return
    }
    setState('busy')
    setProblem('')
    try {
      await onSubmit(words)
      clear()
      close()
    } catch (error) {
      setState('idle')
      setProblem(problemOf(error, 'Your title is kept here.'))
    }
  }
  return (
    <Dialog title={heading} width={512} onClose={close} initialFocus={field} footer={<>
      <Button kind="ghost" onClick={close}>Cancel</Button>
      <Button kind="primary" loading={state === 'busy'} onClick={() => void send()}>{submit}</Button>
    </>}>
      <div className="dialog-body fb-dialog">
        <Field label={label} error={problem}>
          <Input ref={field} value={title} onChange={event => { setTitle(event.target.value); setProblem('') }}
            onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              void send()
            }} />
        </Field>
        {children}
      </div>
    </Dialog>
  )
}

type MakeWork = { project: string; from: { kind: 'feedback' | 'theme'; id: string; key: string }; title: string; make: 'requirement' | 'workOrder'; quotes: readonly Feedback[] }

const SHOWN = 3

async function drafted({ project, from, make, quotes }: Omit<MakeWork, 'title'>, title: string) {
  await Promise.all([recordSaved(from.kind === 'theme' ? 'feedbackThemes' : 'feedback', from.id), ...quotes.map(one => recordSaved('feedback', one.id))])
  const input = { project, from: { kind: from.kind, id: from.id }, make, title }
  const made = await sendOnce(['feedback-work', input], requestId => factoryApi().workFromFeedback({ requestId, ...input }))
  await arrived(make === 'requirement' ? 'requirements' : 'workOrders', made.id)
  return made
}

const making = new Set<string>()

async function openDraftedOrder(asked: Omit<MakeWork, 'title' | 'make'>, title: string): Promise<void> {
  if (making.has(asked.from.id)) return
  making.add(asked.from.id)
  const here = location.pathname
  try {
    const made = await drafted({ ...asked, make: 'workOrder' }, oneLine(title).slice(0, 300))
    if (location.pathname !== here) return void toast(`${made.key} drafted`, { action: 'Open', onAction: () => navigate(recordPath('workOrder', made.key)), replaceKey: 'feedback' })
    askForCriterion(made.id)
    navigate(recordPath('workOrder', made.key))
  } catch (error) {
    toast(problemOf(error, 'The work order may not have been created.'), { tone: 'error' })
  } finally {
    making.delete(asked.from.id)
  }
}

export function openMakeWork({ title, ...asked }: MakeWork): void {
  const { from, make, quotes } = asked
  if (make === 'workOrder') return void openDraftedOrder(asked, title)
  openDialog(close => (
    <TitleDialog keep={`factory:title:${make}:${from.id}`} heading={`New requirement from ${from.key}`} label="Title" initial={title} submit="Create requirement" close={close} onSubmit={async words => {
      const made = await drafted(asked, words)
      toast(`${made.key} drafted`, { action: 'Open', onAction: () => navigate(recordPath(make, made.key)), replaceKey: 'feedback' })
    }}>
      {quotes.length > 0 && (
        <div>
          <p className="fb-hint">{counted(quotes.length, 'quote')} {quotes.length === 1 ? 'goes' : 'go'} into its text, and {from.key} stays linked to it.</p>
          <div className="fb-quotes" data-small>
            {quotes.slice(0, SHOWN).map(one => <blockquote key={one.id} className="fb-quote-text">{quoteOf(one)}</blockquote>)}
            {quotes.length > SHOWN && <p className="fb-hint">And {quotes.length - SHOWN} more.</p>}
          </div>
        </div>
      )}
    </TitleDialog>
  ))
}

export function openNewTheme({ project, status = 'new' }: { project: string; status?: FeedbackStatus }): void {
  openDialog(close => (
    <TitleDialog keep={`factory:title:theme:${project}`} heading="New theme" label="What do people keep asking for?" submit="Create theme" close={close} onSubmit={async title => {
      const input = { project, title, status }
      const theme = await sendOnce(['theme', input], requestId => factoryApi().createTheme({ requestId, ...input }))
      await arrived('feedbackThemes', theme.id)
      navigate(recordPath('theme', theme.key))
    }} />
  ))
}
