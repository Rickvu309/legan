import { useEffect, useRef, useState } from 'react'
import { Button } from '../../../../design-system/index.ts'
import { useRecords } from '../../kit/useEdits.ts'
import type { DocKind } from '../../kit/spec.ts'
import { addSpec } from './addSpec.ts'
import { SECTIONS, type SectionWords } from './sections.ts'
import './tree.css'

const WORDS: Record<DocKind, { title: string; text: string }> = {
  requirement: { title: 'No requirements yet', text: 'A requirement says what the software should do and how you will know it works.' },
  blueprint: { title: 'No blueprints yet', text: 'A blueprint says how a requirement will be built. You approve it before work starts.' },
}

const FIRST: SectionWords = { id: 'features', label: 'Requirements', add: 'New requirement', empty: '', hint: 'What the software should do, and how you will know it works.' }

export function Start({ kind, project }: { kind: DocKind; project: string }) {
  const early = useRecords('requirements', project).length === 0 && kind === 'blueprint'
  const [busy, setBusy] = useState<string | null>(null)
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => { here.current = false }
  }, [])
  const begin = async (section: string) => {
    if (busy) return
    setBusy(section)
    await addSpec({ kind: early ? 'requirement' : kind, project, section })
    if (here.current) setBusy(null)
  }
  const { title, text } = WORDS[kind]
  return (
    <div className="doc-start">
      <h2 className="doc-start-title">{title}</h2>
      <p className="doc-start-text">{early ? 'Start with a requirement. A blueprint is written for one or more of them.' : text}</p>
      <ul className="doc-start-list">
        {(early ? [FIRST] : SECTIONS[kind]).map(({ id, label, add, hint }) => (
          <li key={id} className="doc-start-row">
            <div className="doc-start-words"><h3 className="doc-start-name">{label}</h3><p className="doc-start-hint">{hint}</p></div>
            <Button icon="plus" loading={busy === id} onClick={() => void begin(id)}>{add}</Button>
          </li>
        ))}
      </ul>
    </div>
  )
}
