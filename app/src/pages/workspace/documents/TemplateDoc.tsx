import type { KeyboardEvent } from 'react'
import type { Doc, DocumentTemplate, TemplateField } from '../../../../../shared/index.ts'
import { Button, Textarea, openDialog, toast } from '../../../design-system/index.ts'
import { bareEnter, enterAddsNoLine, oneLine } from './oneLineKeys.ts'
import { available } from '../../../lib/available.ts'
import { api, flushDocument, remote } from '../../../lib/remote/index.ts'
import { AgentButton } from '../../../shell/AgentButton.tsx'
import { getState, patch } from '../../../lib/store.ts'
import { WsDialog } from '../kit/WsDialog.tsx'
import { missingFields } from './documentBlocks.ts'
import { templateOf } from './documentWork.ts'
import { downloadRefusal, fileTitle, saveFile, type Failure } from './saveFile.ts'

type FieldsProps = {
  doc: Pick<Doc, 'id' | 'fields'>
  template: Pick<DocumentTemplate, 'name' | 'fields'>
  readOnly: boolean
  flagged: boolean
}

type MissingProps = {
  missing: TemplateField[]
  file: string
  close: () => void
  onFill: () => void
  onExport: () => void
}

type AskProps = { doc: Pick<Doc, 'id'> }

const placeholderOf = (f: TemplateField) => {
  const own = f.placeholder?.trim()
  if (own && !own.toLowerCase().startsWith(f.label.trim().toLowerCase())) return f.placeholder
  return f.required ? 'Required' : 'Optional'
}

export function TemplateFields({ doc, template, readOnly, flagged }: FieldsProps) {
  const set = (id: string, value: string) => patch('documents', doc.id, { fields: { ...doc.fields, [id]: value } })
  const fieldId = (f: TemplateField) => `tf-${doc.id}-${f.id}`
  const enterMoves = (next: TemplateField | undefined) => (e: KeyboardEvent<HTMLTextAreaElement>) => {
    enterAddsNoLine(e)
    if (!bareEnter(e)) return
    if (next) document.getElementById(fieldId(next))?.focus()
    else e.currentTarget.blur()
  }
  if (!template.fields?.length) return null
  return (
    <section className="ws-tfields" aria-label={`${template.name} fields`}>
      {template.fields.map((f, i) => {
        const empty = !String(doc.fields?.[f.id] || '').trim()
        const id = fieldId(f)
        const next = template.fields[i + 1]
        return (
          <div key={f.id} className={'ws-tfield' + (flagged && f.required && empty ? ' wx-missing' : '')}>
            <label htmlFor={id}>{f.label}{f.required && <span className="wx-req" aria-hidden="true">*</span>}</label>
            <Textarea bare autoSize rows={1} id={id} value={doc.fields?.[f.id] || ''} placeholder={placeholderOf(f)}
              readOnly={readOnly} required={f.required} aria-invalid={flagged && f.required && empty ? true : undefined}
              enterKeyHint={f.multiline ? undefined : next ? 'next' : 'done'}
              onKeyDown={f.multiline ? undefined : enterMoves(next)}
              onChange={e => set(f.id, f.multiline ? e.target.value : oneLine(e.target.value))} />
          </div>
        )
      })}
    </section>
  )
}

function MissingDialog({ missing, file, close, onFill, onExport }: MissingProps) {
  return (
    <WsDialog title="Some required fields are empty" onClose={close} width={460}>
      <div className="ws-missing">
        <p>The {file} will have gaps where these go:</p>
        <ul>{missing.map(f => <li key={f.id}>{f.label}</li>)}</ul>
      </div>
      <div className="ws-dfoot">
        <Button kind="ghost" onClick={() => { close(); onExport() }}>Export anyway</Button>
        <Button kind="primary" autoFocus onClick={() => { close(); onFill() }}>Fill in fields</Button>
      </div>
    </WsDialog>
  )
}

export async function exportTemplated(docId: string, { onFill, format, force = false }: { onFill?: (() => void) | undefined; format?: 'pdf' | undefined; force?: boolean } = {}) {
  const state = getState()
  const doc = state.documents.find(d => d.id === docId)
  const template = templateOf(doc, state)
  const missing = missingFields(doc ?? {}, template)
  const run = async () => {
    try {
      if (available('localDocuments')) {
        const { saveWord } = await import('./documentWord.ts')
        const current = getState()
        const latest = current.documents.find(d => d.id === docId)
        if (!latest) throw new Error('The document is gone')
        return await saveWord({ doc: latest, state: current, template: templateOf(latest, current) })
      }
      await flushDocument(docId)
      await Promise.race([remote()?.idle(), new Promise(resolve => setTimeout(resolve, 5000))])
      const file = await api().documents.export(docId, undefined, format && '?format=' + format)
      saveFile(file.blob, file.name || fileTitle(getState().documents.find(d => d.id === docId)?.title) + (format ? '.pdf' : '.docx'))
    } catch (caught) {
      const { message, ...button } = downloadRefusal(caught as Failure, 'document', run, format && (() => exportTemplated(docId, { onFill, force: true })))
      toast(message, { tone: 'error', ...button })
    }
  }
  if (missing.length && !force) {
    openDialog(close => <MissingDialog missing={missing} file={format ? 'PDF' : 'Word file'} close={close} onExport={run}
      onFill={() => { onFill?.(); requestAnimationFrame(() => document.getElementById(`tf-${docId}-${missing[0]!.id}`)?.focus()) }} />)
    return
  }
  await run()
}

export function AskLeganButton({ doc }: AskProps) {
  return <AgentButton className="ws-agent" context={{ type: 'document', id: doc.id }} />
}
