import { Button, Textarea, openDialog, toast } from '../../../design-system'
import { enterAddsNoLine, oneLine } from './tableActions.js'
import { available } from '../../../lib/available.js'
import { api, flushDocument, remote } from '../../../lib/remote/index.js'
import { AgentButton } from '../../../shell/AgentButton.jsx'
import { getState, patch } from '../../../lib/store.js'
import { WsDialog } from '../kit/WsDialog.jsx'
import { missingFields } from './documentBlocks.js'
import { documentContent } from './documentPages.js'
import { templateOf } from './documentWork.js'
import { fileTitle, saveFile } from './saveFile.js'

const placeholderOf = f => {
  const own = f.placeholder?.trim()
  if (own && !own.toLowerCase().startsWith(f.label.trim().toLowerCase())) return f.placeholder
  return f.required ? 'Required' : 'Optional'
}

export function TemplateFields({ doc, template, readOnly, flagged }) {
  const set = (id, value) => patch('documents', doc.id, { fields: { ...doc.fields, [id]: value } })
  const fieldId = f => `tf-${doc.id}-${f.id}`
  const enterMoves = next => e => {
    enterAddsNoLine(e)
    if (!(e.nativeEvent ?? e).defaultPrevented) return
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

function MissingDialog({ missing, close, onFill, onExport }) {
  return (
    <WsDialog title="Some required fields are empty" onClose={close} width={460}>
      <div className="ws-missing">
        <p>The Word file will have gaps where these go:</p>
        <ul>{missing.map(f => <li key={f.id}>{f.label}</li>)}</ul>
      </div>
      <div className="ws-dfoot">
        <Button kind="ghost" onClick={() => { close(); onExport() }}>Export anyway</Button>
        <Button kind="primary" autoFocus onClick={() => { close(); onFill() }}>Fill in fields</Button>
      </div>
    </WsDialog>
  )
}

export async function exportTemplated(docId, { onFill, force = false } = {}) {
  const state = getState()
  const doc = state.documents.find(d => d.id === docId)
  const template = templateOf(doc, state)
  const missing = missingFields(doc, template)
  const run = async () => {
    try {
      if (available('localDocuments')) return await (await import('./documentWord.js')).saveWord(documentContent(getState().documents.find(d => d.id === docId), getState()))
      await flushDocument(docId)
      await Promise.race([remote()?.idle(), new Promise(resolve => setTimeout(resolve, 5000))])
      const file = await api().documents.export(docId)
      saveFile(file.blob, file.name || fileTitle(getState().documents.find(d => d.id === docId)?.title) + '.docx')
    } catch (error) {
      toast(error?.network ? error.message : 'Could not download this document. Try again.', { tone: 'error' })
    }
  }
  if (missing.length && !force) {
    openDialog(close => <MissingDialog missing={missing} close={close} onExport={run}
      onFill={() => { onFill?.(); requestAnimationFrame(() => document.getElementById(`tf-${docId}-${missing[0].id}`)?.focus()) }} />)
    return
  }
  await run()
}

export function AskLeganButton({ doc }) {
  return <AgentButton className="ws-agent" context={{ type: 'document', id: doc.id }} />
}
