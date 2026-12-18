import { useState } from 'react'
import { Button, Icon, Input, Popover, Textarea, openDialog, toast, usePopover } from '../../../design-system'
import { available } from '../../../lib/available.js'
import { api, flushDocument, remote } from '../../../lib/remote/index.js'
import { hrefTo } from '../../../lib/router.js'
import { getState, patch, useStore } from '../../../lib/store.js'
import { WsDialog } from '../kit/WsDialog.jsx'
import { suggestionsFor } from './deckModel.js'
import { missingFields } from './documentBlocks.js'
import { documentContent } from './documentPages.js'
import { askLeganOnDocument, templateOf } from './documentWork.js'
import { fileTitle, saveFile } from './saveFile.js'

export function TemplateFields({ doc, template, readOnly, flagged }) {
  const set = (id, value) => patch('documents', doc.id, { fields: { ...doc.fields, [id]: value } })
  if (!template.fields?.length) return null
  return (
    <section className="ws-tfields" aria-label={`${template.name} fields`}>
      {template.fields.map(f => {
        const empty = !String(doc.fields?.[f.id] || '').trim()
        const id = `tf-${doc.id}-${f.id}`
        const Field = f.multiline ? Textarea : Input
        return (
          <div key={f.id} className={'ws-tfield' + (flagged && f.required && empty ? ' wx-missing' : '')}>
            <label htmlFor={id}>{f.label}{f.required && <span className="wx-req" aria-hidden="true">*</span>}</label>
            <Field bare id={id} value={doc.fields?.[f.id] || ''} placeholder={f.placeholder || (f.required ? 'Required' : 'Optional')}
              readOnly={readOnly} required={f.required} aria-invalid={flagged && f.required && empty ? true : undefined}
              {...(f.multiline ? { autoSize: true, rows: 1 } : {})} onChange={e => set(f.id, e.target.value)} />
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

const DOC_SUGGESTIONS = ['Draft the body from the fields', 'Check it against the template’s guidelines', 'Make it more formal']

export function AskLeganButton({ doc }) {
  const pop = usePopover()
  const [prompt, setPrompt] = useState('')
  const issue = useStore(s => doc.issue && s.issues.find(i => i.id === doc.issue))
  const deck = doc.kind === 'deck'
  const suggestions = deck ? suggestionsFor('deck', null, doc.slides.length) : DOC_SUGGESTIONS
  const start = text => {
    if (!text.trim()) return
    if (askLeganOnDocument(doc.id, text)) { setPrompt(''); pop.close() }
  }
  return (
    <>
      <Button ref={pop.ref} className="as-agent-trigger ws-agent" icon="agent" aria-expanded={pop.open} aria-haspopup="dialog" onClick={pop.toggle}>
        <span className="agent-label">Ask Legan</span>
      </Button>
      {pop.open && (
        <Popover anchor={pop.anchor} onClose={pop.close} align="end" width={360} label={deck ? 'Ask Legan to build or revise this deck' : 'Ask Legan about this document'}>
          <form className="ws-ask" onSubmit={e => { e.preventDefault(); start(prompt) }}>
            <div className="ws-ask-h">{deck ? 'Ask Legan to build or revise this deck' : 'Ask Legan to work on this document'}</div>
            <Textarea autoFocus autoSize rows={3} value={prompt} placeholder={deck ? 'For example, build a 6 slide storyline from the project files' : 'What should Legan write or check?'}
              aria-label="Request" onChange={e => setPrompt(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); start(prompt) } }} />
            <div className="ws-ask-suggest">
              {/* oxlint-disable-next-line outtrue/no-rebuilt-primitives */}
              {suggestions.map(s => <button key={s} type="button" className="ws-ask-chip" onClick={() => start(s)}>{s}</button>)}
            </div>
            <div className="ws-ask-foot">
              <span className="ws-ask-issue">
                <Icon name="issue" />
                {issue ? <>Runs on <a href={hrefTo('/issue/' + issue.id)}>{issue.id}</a></> : 'Creates an issue for this work'}
              </span>
              <Button kind="primary" size="sm" type="submit" kbd="⌘↵" disabled={!prompt.trim()}>Start</Button>
            </div>
          </form>
        </Popover>
      )}
    </>
  )
}
